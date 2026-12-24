'use strict';
// DATA.MK3: 633 numbered records with every picture of the stages, screens, menus and fonts. The file has no
// directory of its own; the program holds the offsets (see OFFSETS) and always asks for a record by its number.
const OFFSETS = 0xb87b0;

/** Offsets of the records, read from the program image. The last one is the length of the file. */
function recordOffsets(image, fileSize) {
  const offsets = [];
  for (let at = OFFSETS; ; at += 4) {
    const value = image.readUInt32LE(at);
    if (value > fileSize || (offsets.length && value < offsets[offsets.length - 1])) throw new Error('DATA.MK3 does not fit the offsets in MK3.EXE');
    offsets.push(value);
    if (value === fileSize) return offsets;
  }
}

function unpackBits(source, size) {
  const out = Buffer.alloc(size);
  let from = 0, to = 0;
  while (to < size) {
    if (from >= source.length) throw new Error('Packed picture ends too early');
    const code = source.readInt8(from++);
    if (code >= 0) {
      source.copy(out, to, from, from + code + 1);
      from += code + 1; to += code + 1;
    } else if (code !== -128) {
      out.fill(source[from++], to, to + 1 - code);
      to += 1 - code;
    }
  }
  if (to !== size) throw new Error('Packed picture does not end on its last pixel');
  return { out, used: from };
}

/** An IFF picture (PBM: a byte per pixel, ILBM: bit planes). Colours are returned as 0-255 RGB. */
function readIff(data) {
  if (data.toString('latin1', 0, 4) !== 'FORM') throw new Error('Not an IFF picture');
  const type = data.toString('latin1', 8, 12), chunks = {};
  for (let at = 12; at + 8 <= data.length;) {
    const size = data.readUInt32BE(at + 4);
    if (at + 8 + size > data.length) throw new Error('IFF chunk runs over the end');
    chunks[data.toString('latin1', at, at + 4)] = data.subarray(at + 8, at + 8 + size);
    at += 8 + size + (size & 1);
  }
  const head = chunks.BMHD, width = head.readUInt16BE(0), height = head.readUInt16BE(2);
  const planes = head[8], masking = head[9], packed = head[10], transparent = head.readUInt16BE(12);
  const plane = Math.ceil(width / 8), chunky = type === 'PBM ';
  if (!chunky && type !== 'ILBM') throw new Error(`Unknown IFF picture ${type}`);
  const row = chunky ? width : plane * (planes + (masking === 1 ? 1 : 0));
  const pixels = packed ? unpackBits(chunks.BODY, row * height).out : chunks.BODY;
  const indices = Buffer.alloc(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (chunky) indices[y * width + x] = pixels[y * row + x];
    else for (let bit = 0; bit < planes; bit += 1) {
      if (pixels[y * row + bit * plane + (x >> 3)] & (0x80 >> (x & 7))) indices[y * width + x] |= 1 << bit;
    }
  }
  const palette = Buffer.alloc(768);
  chunks.CMAP.copy(palette, 0, 0, Math.min(768, chunks.CMAP.length));
  return { kind: chunky ? 'pbm' : 'ilbm', width, height, indices, palette, colours: Math.floor(chunks.CMAP.length / 3), masking, transparent };
}

const HEADER = 24, PALETTE = 768;
/**
 * A run picture: 24 bytes of header, a palette, the runs, the first opaque column of each row (-1: the row is
 * empty) and the offset of each row. A run is a signed word: positive copies that many pixels, negative skips, zero
 * ends the row.
 */
function readRuns(data) {
  const width = data.readUInt16LE(0), height = data.readUInt16LE(2), size = data.readUInt32LE(20);
  if (HEADER + PALETTE + size + 8 * height !== data.length) throw new Error('Not a run picture');
  const runs = data.subarray(HEADER + PALETTE, HEADER + PALETTE + size), starts = HEADER + PALETTE + size;
  const indices = Buffer.alloc(width * height), opaqueMask = Buffer.alloc(width * height);
  let used = 0;
  for (let y = 0; y < height; y += 1) {
    let x = data.readInt32LE(starts + 4 * y), at = data.readUInt32LE(starts + 4 * height + 4 * y);
    if (x < 0) continue;
    for (let length = runs.readInt16LE(at); ; length = runs.readInt16LE(at)) {
      at += 2; used += 2;
      if (!length) break;
      if (length < 0) x -= length;
      else {
        if (x + length > width) throw new Error('Run leaves the picture');
        runs.copy(indices, y * width + x, at, at + length);
        opaqueMask.fill(1, y * width + x, y * width + x + length);
        at += length; used += length; x += length;
      }
    }
  }
  const palette = data.subarray(HEADER, HEADER + PALETTE);
  return { kind: 'runs', width, height, indices, opaqueMask, palette, used, size };
}

/**
 * The opening animation: number of pictures, size, palette, then one block per picture. The first is stored
 * whole; each later one repeats parts of itself and of the picture before it and changes only the bytes start-end.
 * One extra block after the last picture leads back to the first; the program does not play it.
 */
function readMovie(data) {
  const count = data.readUInt16LE(0), width = data.readUInt16LE(2), height = data.readUInt16LE(4), size = width * height;
  const palette = data.subarray(6, 6 + PALETTE);
  let at = 6 + PALETTE;
  if (data.readUInt16LE(at)) throw new Error('Movie with a pair table is not supported');
  at += 2;
  const work = Buffer.alloc(2 * size), frames = [];
  while (at < data.length) {
    const type = data.readUInt16LE(at);
    at += 2;
    let start = 0, end = size;
    if (type === 3) { start = data.readUInt32LE(at); end = data.readUInt32LE(at + 4); at += 8; }
    const length = data.readUInt32LE(at), block = data.subarray(at + 4, at + 4 + length);
    at += 4 + length;
    if (type === 0) block.copy(work, 0, 0, size);
    else if (type === 3 && length) {
      let from = 0, to = size;
      for (let code = block[from++]; code; code = block[from++]) {
        if (code & 0x80) {
          const back = block.readUInt16LE(from) + 1, run = 0x82 - (code & 0x7f);
          from += 2;
          for (let left = run; left; left -= 1, to += 1) work[to] = work[to - back];
        } else if (code & 0x40) {
          const run = 0x40 - (code & 0x3f);
          block.copy(work, to, from, from + run);
          from += run; to += run;
        } else if (code & 0x20) { work[to] = work[to - 1 - (code & 0x1f)]; to += 1; } else {
          const run = 0x22 - (code & 0x1f);
          work.fill(block[from++], to, to + run);
          to += run;
        }
      }
      if (to !== 2 * size || from !== length) throw new Error('Movie picture does not end where it should');
      work.copy(work, start, size + start, size + end);
    } else if (type !== 3) throw new Error(`Movie block type ${type} is not supported`);
    frames.push(Buffer.from(work.subarray(0, size)));
  }
  if (at !== data.length || frames.length !== count + 1) throw new Error('Movie does not fill its record');
  return { kind: 'movie', width, height, palette, frames: frames.slice(0, count), closing: frames[count] };
}

function readRecord(data) {
  if (data.toString('latin1', 0, 4) === 'FORM') return readIff(data);
  if (data.length >= HEADER + PALETTE && HEADER + PALETTE + data.readUInt32LE(20) + 8 * data.readUInt16LE(2) === data.length) return readRuns(data);
  return readMovie(data);
}

module.exports = { OFFSETS, readIff, readMovie, readRecord, readRuns, recordOffsets };
