'use strict';
/** MK1 file formats that do not need the game files to test: LZW picture files, animation streams, tile layers, sound callers. */

/** 5-bit colour channel to 8 bits, the way the game widens it to 6 bits first. */
const level = (word, shift) => Math.round((((word >>> shift) & 31) * 2 + 1) * 255 / 63);

/** GIF-style 8-bit LZW, 9 to 12 bits, least significant bit first. */
function lzw(data) {
  const out = [];
  let dict, width, next, prev, at = 0, buffer = 0, bits = 0;
  const reset = () => { dict = Array.from({ length: 258 }, (_, i) => (i < 256 ? [i] : null)); width = 9; next = 258; prev = null; };
  reset();
  for (;;) {
    while (bits < width) { if (at >= data.length) throw new Error('picture data ends early'); buffer |= data[at++] << bits; bits += 8; }
    const code = buffer & ((1 << width) - 1);
    buffer >>>= width; bits -= width;
    if (code === 256) { reset(); continue; }
    if (code === 257) return out;
    const entry = dict[code] ?? (code === next && prev ? [...prev, prev[0]] : null);
    if (!entry) throw new Error(`bad picture code ${code}`);
    for (const v of entry) out.push(v);
    if (prev && next < 4096) { dict[next++] = [...prev, entry[0]]; if (next === 1 << width && width < 12) width++; }
    prev = entry;
  }
}

/**
 * Title, biography and ending files: colour groups, then one or more LZW pictures {width, height, 8, blocks...}.
 * Pixel values count from 0 into the joined colour groups (sprites count from 1). Every byte must be used.
 */
function decodePictureFile(bytes) {
  const u16 = p => { if (p + 2 > bytes.length) throw new Error('file ends early'); return bytes[p] | (bytes[p + 1] << 8); };
  const groups = u16(0), colours = [], frames = [];
  if (groups < 1 || groups > 4) throw new Error('not a picture file');
  let p = 2;
  for (let g = 0; g < groups; g++) {
    const n = u16(p); p += 2;
    if (n < 1 || n > 64) throw new Error('not a picture file');
    for (let i = 0; i < n; i++, p += 2) { const w = u16(p); if (w & 0x8000) throw new Error('not a picture file'); colours.push([level(w, 10), level(w, 5), level(w, 0)]); }
  }
  while (p < bytes.length) {
    const start = p, width = u16(p), height = u16(p + 2), parts = [];
    if (bytes[p + 4] !== 8 || !width || !height || width > 320 || height > 200) throw new Error('not a picture file');
    p += 5;
    while (p < bytes.length) { const n = bytes[p++]; if (!n) break; if (p + n > bytes.length) throw new Error('block ends early'); parts.push(Buffer.from(bytes.subarray(p, p + n))); p += n; }
    const pixels = lzw(Buffer.concat(parts)), extra = pixels.length - width * height;
    if (extra < 0 || extra > 1) throw new Error('picture size does not match');
    pixels.length = width * height;
    if (pixels.some(v => v >= colours.length)) throw new Error('picture uses a colour that does not exist');
    while (p < bytes.length && bytes[p] === 0) p++;                      // padding between pictures
    frames.push({ width, height, pixels, at: start, used: p - start });
  }
  if (!frames.length) throw new Error('not a picture file');
  return { colours, frames };
}

/** One animation stream up to its end mark or loop, or null when the data there is not a stream. */
function parseStream(reader, start) {
  const events = [], seen = new Set(), pointed = new Set();
  for (let at = start; events.length < 512;) {
    // Some streams have no end mark: what follows is the piece list of one of their own frames.
    if (pointed.has(at)) return { start, events, termination: 'END', loopTargetWatcomOffset: null, next: at };
    if (seen.has(at)) return { start, events, termination: 'LOOP', loopTargetWatcomOffset: at };
    const op = reader.u32(at), event = { watcomOffset: at };
    if (op === null) return null;
    seen.add(at);
    if (op === 0) { events.push({ ...event, kind: 'end' }); return { start, events, termination: 'END', loopTargetWatcomOffset: null, next: at + 4 }; }
    const arg = op > 6 || op === 2 ? null : reader.u32(at + 4);
    if (op <= 6 && op !== 2 && arg === null) return null;
    if (op > 6 || op === 5) {
      const target = op > 6 ? op : arg;
      if (!reader.frameParts(target)) return null;
      pointed.add(target);
      events.push({ ...event, kind: 'frame', frameTargetWatcomOffset: target, noSleep: op === 5 });
      at += op === 5 ? 8 : 4;
    } else if (op === 1) { events.push({ ...event, kind: 'jump' }); at = arg; }
    else if (op === 2) { events.push({ ...event, kind: 'flip-multi' }); at += 4; }
    else if (op === 3) { events.push({ ...event, kind: 'adjust-x', x: reader.i16(at + 4) }); at += 6; }
    else if (op === 4) { events.push({ ...event, kind: 'adjust-xy', x: reader.i16(at + 4), y: reader.i16(at + 6) }); at += 8; }
    else { const symbol = reader.callback(arg); if (symbol === undefined) return null; events.push({ ...event, kind: 'callback', exactCodeSymbol: symbol }); at += 8; }
  }
  return null;
}

/** The stream at `start` and the parts stored straight after each end mark, up to the next stream that a table names. */
function continuedStreams(reader, start, known) {
  const parts = [];
  for (let at = start; at === start || !known.has(at);) {
    const part = parseStream(reader, at), frames = part?.events.filter(e => e.kind === 'frame').length ?? 0;
    if (!part || (parts.length && !frames)) break;
    // A loop back into an earlier part shows that part again; keep the new frames and say that it does not close here.
    if (part.termination === 'LOOP' && part.loopTargetWatcomOffset < at && parts.length) break;
    parts.push(part);
    // After a jump the end mark belongs to a shared tail, so what follows it is not this stream's next part.
    if (part.termination !== 'END' || part.events.some(e => e.kind === 'jump')) break;
    at = part.next;
  }
  return parts;
}

/** Draw blocks on one canvas, lowest depth first and list order within a depth. Pixel value v is colour v - 1. */
function composeBlocks(blocks) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const b of blocks) { left = Math.min(left, b.x); top = Math.min(top, b.y); right = Math.max(right, b.x + b.picture.width); bottom = Math.max(bottom, b.y + b.picture.height); }
  const width = right - left, height = bottom - top, rgba = Buffer.alloc(width * height * 4);
  for (const b of [...blocks].sort((p, q) => p.depth - q.depth || p.order - q.order)) {
    const { width: w, height: h, indices, opaqueMask } = b.picture;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!opaqueMask[y * w + x]) continue;
      const c = b.palette.colours[indices[y * w + x] - 1];
      if (!c) throw new Error('a stage block uses a colour that does not exist');
      const o = ((b.y - top + (b.flipY ? h - 1 - y : y)) * width + b.x - left + (b.flipX ? w - 1 - x : x)) * 4;
      rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; rgba[o + 3] = 255;
    }
  }
  return { width, height, left, top, rgba };
}

/** Paint finished pictures over each other, first one at the back. */
function stack(items) {
  const left = Math.min(...items.map(i => i.x)), top = Math.min(...items.map(i => i.y));
  const width = Math.max(...items.map(i => i.x + i.width)) - left, height = Math.max(...items.map(i => i.y + i.height)) - top, rgba = Buffer.alloc(width * height * 4);
  for (const i of items) for (let y = 0; y < i.height; y++) for (let x = 0; x < i.width; x++) {
    const s = (y * i.width + x) * 4;
    if (i.rgba[s + 3]) i.rgba.copy(rgba, ((i.y - top + y) * width + i.x - left + x) * 4, s, s + 4);
  }
  return { width, height, rgba };
}

/** Calls (or jumps) to `target` with a literal number in EAX just before: [{ at, value }]. */
function literalCalls(exe, codeBase, codeEnd, target) {
  const found = [];
  for (let p = 14; p + 5 < codeEnd; p++) {
    if ((exe[codeBase + p] !== 0xe8 && exe[codeBase + p] !== 0xe9) || p + 5 + exe.readInt32LE(codeBase + p + 1) !== target) continue;
    if (exe[codeBase + p - 5] === 0xb8) found.push({ at: p, value: exe.readUInt32LE(codeBase + p - 4) });
  }
  return found;
}
/** How much of a file a map of {offset: length} covers. Zero bytes between pictures are padding, not a gap. */
function coverageOf(ranges, bytes) {
  const gaps = [];
  let used = 0, end = 0;
  const gap = (from, to) => { if (to <= from) return; if (bytes.subarray(from, to).every(v => v === 0)) used += to - from; else gaps.push({ at: from, bytes: to - from }); };
  for (const [at, n] of [...ranges].sort((a, b) => a[0] - b[0])) { gap(end, at); used += Math.max(0, at + n - Math.max(at, end)); end = Math.max(end, at + n); }
  gap(end, bytes.length);
  return { bytes_used: used, file_bytes: bytes.length, gaps };
}
module.exports = { level, lzw, decodePictureFile, parseStream, continuedStreams, composeBlocks, stack, literalCalls, coverageOf };
