'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { lzw, decodePictureFile, parseStream, continuedStreams, composeBlocks, stack, literalCalls, coverageOf } = require('./mk1-formats.cjs');
const LIB = require('./mk1-bridge-library.json');

/** Pack 9-bit codes, least significant bit first. */
const pack = codes => { const out = []; let v = 0, n = 0; for (const c of codes) { v |= c << n; n += 9; while (n >= 8) { out.push(v & 255); v >>>= 8; n -= 8; } } if (n) out.push(v & 255); return Buffer.from(out); };
const u16 = (...v) => Buffer.concat(v.map(x => Buffer.from([x & 255, x >> 8])));

test('LZW repeats strings, including the one that is being built', () => {
  assert.deepEqual(lzw(pack([256, 1, 258, 2, 257])), [1, 1, 1, 2]);
  assert.throws(() => lzw(pack([256, 1])), /ends early/);
});
test('a picture file uses every byte and counts colours from 0', () => {
  const block = pack([256, 0, 1, 257]), frame = Buffer.concat([u16(2, 1), Buffer.from([8, block.length]), block, Buffer.from([0])]);
  const file = Buffer.concat([u16(1, 2, 0x7c00, 0x001f), frame, Buffer.from([0]), frame]), p = decodePictureFile(file);
  assert.deepEqual(p.colours, [[255, 4, 4], [4, 4, 255]]);
  assert.deepEqual(p.frames.map(f => f.pixels), [[0, 1], [0, 1]]);
  assert.equal(p.frames.reduce((n, f) => n + f.used, 0), 2 * frame.length + 1);
  assert.throws(() => decodePictureFile(Buffer.concat([u16(1, 1, 0x7c00), frame])), /colour that does not exist/);
});

/** A little data segment: dwords at the given offsets, pictures at 1000 and up, piece list at 500. */
const reader = words => ({ u32: o => words[o] ?? null, i16: o => words[`s${o}`] ?? 0, frameParts: t => (t >= 1000 ? [t] : t === 500 ? [1001, 1002] : null), callback: () => null });
test('a stream goes on after its end mark until another known stream or a jump', () => {
  const words = { 100: 1001, 104: 0, 108: 1002, 112: 1003, 116: 0, 120: 1004, 124: 0 };
  assert.deepEqual(continuedStreams(reader(words), 100, new Set([100, 120])).map(p => p.events.filter(e => e.kind === 'frame').map(e => e.frameTargetWatcomOffset)), [[1001], [1002, 1003]]);
  const shared = { 100: 1001, 104: 1, 108: 80, 80: 1002, 84: 0, 88: 1003, 92: 0 };          // ends in a tail stored before it
  assert.equal(continuedStreams(reader(shared), 100, new Set([100])).length, 1);
});
test('loops are found, and a stream without an end mark stops at its own piece list', () => {
  assert.equal(parseStream(reader({ 100: 1001, 104: 1, 108: 100 }), 100).loopTargetWatcomOffset, 100);
  const run = parseStream(reader({ 492: 1001, 496: 500, 500: 1001, 504: 1002, 508: 0 }), 492);
  assert.deepEqual([run.termination, run.events.length], ['END', 2]);
  assert.equal(parseStream(reader({ 100: 7 }), 100), null);
});
test('blocks are drawn by depth, then list order, with mirrored blocks', () => {
  const picture = v => ({ width: 2, height: 1, indices: Uint8Array.of(v, v + 1), opaqueMask: Uint8Array.of(1, 1) }), palette = { colours: [[1, 0, 0], [2, 0, 0], [3, 0, 0], [4, 0, 0]] };
  const c = composeBlocks([{ picture: picture(1), x: 5, y: 0, depth: 9, order: 0, flipX: true, palette }, { picture: picture(3), x: 6, y: 0, depth: 1, order: 1, palette }]);
  assert.deepEqual([c.width, c.height, c.left, [c.rgba[0], c.rgba[4], c.rgba[8]]], [3, 1, 5, [2, 1, 4]]);
  assert.throws(() => composeBlocks([{ picture: picture(4), x: 0, y: 0, depth: 0, order: 0, palette }]), /colour that does not exist/);
});
test('stacked layers keep their places and see-through parts', () => {
  const s = stack([{ x: 0, y: 0, width: 2, height: 1, rgba: Buffer.from([1, 1, 1, 255, 1, 1, 1, 255]) }, { x: 1, y: 0, width: 2, height: 1, rgba: Buffer.from([0, 0, 0, 0, 9, 9, 9, 255]) }]);
  assert.deepEqual([s.width, s.rgba[0], s.rgba[4], s.rgba[8]], [3, 1, 1, 9]);
});
test('calls count only with a literal number just before', () => {
  const exe = Buffer.alloc(80);
  exe[20] = 0xb8; exe.writeUInt32LE(7, 21); exe[25] = 0xe8; exe.writeInt32LE(60 - 30, 26);
  exe[40] = 0xe8; exe.writeInt32LE(60 - 45, 41);
  assert.deepEqual(literalCalls(exe, 0, 70, 60), [{ at: 25, value: 7 }]);
});
test('coverage counts overlaps once and reports real gaps, not padding', () => {
  const c = coverageOf(new Map([[0, 4], [2, 4], [8, 1]]), Buffer.from([1, 1, 1, 1, 1, 1, 0, 0, 1, 5, 5]));
  assert.deepEqual(c, { bytes_used: 9, file_bytes: 11, gaps: [{ at: 9, bytes: 2 }] });
});
test('the library settings are consistent', () => {
  for (const r of [...LIB.palettes, ...LIB.objects]) new RegExp(r.symbol);
  for (const f of Object.values(LIB.fighters)) assert.ok(f.name && /_ANITAB$/.test(f.table) && /_P$/.test(f.palette));
  assert.equal(new Set(LIB.objects.map(o => o.id)).size, LIB.objects.length);
});
