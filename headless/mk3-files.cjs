'use strict';
/**
 * The files of the MS-DOS Mortal Kombat 3: MFIL containers (*.FTR), their packed pictures and their animation tables.
 * Nothing here opens a file, so the tests run on made-up data. Facts and addresses: docs/MK3_BRIDGE_EXPORT.md.
 */
const text = (b, o, n) => b.toString('latin1', o, o + n).replace(/\0.*$/s, '').trimEnd();

/** The chunks of an MFIL file. Every checksum and the directory at the end are checked. */
function readContainer(file) {
  if (file.length < 12 || text(file, 0, 4) !== 'MFIL') throw new Error('not an MFIL file');
  const count = file.readUInt16LE(4), directory = file.readUInt32LE(8), chunks = [];
  for (let p = 12; p < file.length;) {
    if (p + 32 > file.length) throw new Error('MFIL: a chunk header is cut off');
    const size = file.readUInt32LE(p + 16), plain = file.readUInt32LE(p + 20), packed = file.readUInt32LE(p + 24), sum = file.readUInt32LE(p + 28);
    if (size > file.length - p - 32) throw new Error('MFIL: a chunk is cut off');
    if (packed || plain !== size) throw new Error('MFIL: packed chunks are not known');
    const data = file.subarray(p + 32, p + 32 + size);
    let real = 0;
    for (const v of data) real = (real + v) >>> 0;
    if (real !== sum) throw new Error(`MFIL: wrong checksum of ${text(file, p + 6, 8)}`);
    chunks.push({ tag: text(file, p, 4), name: text(file, p + 6, 8), offset: p, at: p + 32, size, data });
    p += 32 + size;
  }
  const last = chunks.pop();
  if (last?.tag !== 'CDIR' || last.offset !== directory || chunks.length !== count || last.size !== count * 32) throw new Error('MFIL: the directory does not fit');
  chunks.forEach((c, i) => { if (text(last.data, i * 32, 4) !== c.tag || last.data.readUInt32LE(i * 32 + 16) !== c.offset || last.data.readUInt32LE(i * 32 + 20) !== c.size) throw new Error(`MFIL: directory entry ${i} is wrong`); });
  return { chunks, directory: last };
}

/** Bits per colour of the 21 picture types (first colours: 0x407f8 in the program). */
const DEPTH = [5, 4, 4, 3, 3, 7, 7, 3, 2, 2, 2, 3, 4, 4, 6, 3, 7, 2, 6, 4, 6];

/** Unpacks one picture: runs of (skip, count, colours) per row, each row closed by a run of 0 colours. */
function unpackPicture({ data, plain, width, height, type }) {
  const depth = DEPTH[type], out = Buffer.alloc(plain), longs = data.length >> 2;
  if (!depth || !width || !height) throw new Error('picture: unknown type');
  let bit = 0, n = 0;
  const bits = k => {
    let v = 0;
    for (; k > 0; k--, bit++) {
      const w = bit >>> 5;
      if (w >= longs) throw new Error('picture: data is cut off');
      v = (v << 1) | ((data[w * 4 + 3 - ((bit & 31) >> 3)] >> (7 - (bit & 7))) & 1);
    }
    return v;
  };
  const put = v => { if (n >= plain) throw new Error('picture: too much data'); out[n++] = v; };
  while (n < plain) {
    put(!bits(1) ? bits(5) : !bits(1) ? bits(3) : !bits(1) ? bits(6) : !bits(1) ? bits(7) : bits(8));
    const count = !bits(1) ? 0 : !bits(1) ? bits(4) : bits(8);
    put(count);
    if (!count) continue;
    let colour = bits(depth);
    put(colour);
    for (let i = 1; i < count; i++) {
      if (depth === 2) colour = bits(2);
      else if (bits(1)) colour = bits(1) ? bits(depth) : (colour + (bits(1) ? 1 : -1)) & 255;
      put(colour);
    }
  }
  const indices = Buffer.alloc(width * height), opaqueMask = Buffer.alloc(width * height);
  let p = 0;
  for (let y = 0; y < height; y++) for (let x = 0; ;) {
    if (p + 2 > plain) throw new Error('picture: a row has no end');
    x += out[p]; const count = out[p + 1]; p += 2;
    if (!count) break;
    if (x + count > width || p + count > plain) throw new Error('picture: a row is too wide');
    out.copy(indices, y * width + x, p, p + count); opaqueMask.fill(1, y * width + x, y * width + x + count);
    p += count; x += count;
  }
  if (p !== plain) throw new Error('picture: rows are left over');
  if (data.length - Math.ceil(bit / 32) * 4 > 4) throw new Error('picture: packed data is left over');
  return { indices, opaqueMask };
}

const HEADER = 36;
/** One fighter file: `frames` in the order the animation table counts them, `table` with the kind of every entry. */
function readFighter(file) {
  const { chunks, directory } = readContainer(file), by = new Map(chunks.map(c => [c.name, c])), frames = [], extra = [];
  if (by.size !== chunks.length) throw new Error('MFIL: a chunk name is used twice');
  const readHeaders = (model, into) => {
    const c = by.get(`FrmHdrs${model}`);
    for (let p = 0; c && p < c.size; p += HEADER) {
      const d = c.data, group = d.readUInt16LE(p + 34), name = `FrDt${String(group - 1).padStart(2, '0')}0${model}`, from = by.get(name), offset = d.readUInt32LE(p + 20), length = d.readUInt32LE(p + 28);
      if (!from || offset + length > from.size || d.readUInt32LE(p + 24) !== 1) throw new Error(`frame ${p / HEADER} of ${c.name} has no data`);
      into.push({ model, index: p / HEADER, width: d.readUInt16LE(p), height: d.readUInt16LE(p + 2), x: d.readInt16LE(p + 4), y: d.readInt16LE(p + 6), plain: d.readUInt32LE(p + 12), type: d.readUInt16LE(p + 32), group, chunk: name, at: from.at + offset, length, data: from.data.subarray(offset, offset + length) });
    }
  };
  readHeaders(0, frames); readHeaders(4, frames); readHeaders(3, extra);                 // 3: the versions for computers with little memory
  const words = by.get('Anitab2').data, kinds = by.get('Atabtyp2').data, table = [];
  if (!words.equals(by.get('Anitab1').data) || words.length !== kinds.length * 4) throw new Error('the animation tables do not fit');
  for (let i = 0; i < kinds.length; i++) {
    const value = words.readUInt32LE(i * 4), kind = ['number', 'pointer', 'frame'][kinds[i]];
    if (kind === 'frame' && (value % HEADER || value / HEADER >= frames.length)) throw new Error(`table entry ${i} points at no frame`);
    if (kind === 'pointer' && (value & 3 || value >= words.length)) throw new Error(`table entry ${i} points outside the table`);
    table.push({ kind, value: kind === 'frame' ? value / HEADER : value });
  }
  return { chunks, directory, frames, extra, table };
}

module.exports = { DEPTH, HEADER, readContainer, unpackPicture, readFighter };
