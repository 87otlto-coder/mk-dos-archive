'use strict';
/**
 * Read-only access to the original MK2 files: the program as it sits in memory, every picture and stage tile with its colours,
 * animation streams, the fighters' tables, stage records, sounds and music.
 *
 * The exact MK2.EXE is required, because the addresses below belong to that build. The program has no developer names in it, so
 * a picture is known by its file and the address of its header.
 */
const crypto = require('node:crypto'), fs = require('node:fs'), path = require('node:path');
require('../scripts/local-runtime.cjs');
const { decodeUgraSprite } = require('../src/games/mk1/graphics/ugraDecoder.ts');
const { level } = require('./mk1-formats.cjs');
const { loadProgram } = require('./mk2-program.cjs');

const EXE_SHA256 = 'fa93afdc74160ef7bccf1454cd951bdf6008fb418d9c97f9e8c44a36f29f2c65';
const AT = {
  selectStreams: [0x2fa18, 0x2feac],
  fileNames: [0x5029d, 0x50753], palettes: [0x10000, 0x81779],
  moves: 0x6d544, specials: 0x6d588, coloursOne: 0x6c1b8, coloursTwo: 0x6c1fc, fighters: 17,
  stages: 0x65bec, stageCount: 31, floors: 0x7ef54, caveColours: 0x6ce44,
};
const hex = v => `0x${v.toString(16)}`;

/**
 * One animation stream up to its end mark or loop, or null when there is no stream. The words 0 to 9 are commands, anything else
 * is a picture or a list of pieces. `reader` gives u32, u16, i16, pointer (is this place a real address?) and frameParts.
 */
function parseStream(reader, start) {
  const events = [], seen = new Set(), pointed = new Set();
  for (let at = start; events.length < 512;) {
    if (pointed.has(at)) return { start, events, termination: 'END', loopTargetWatcomOffset: null, next: at };
    if (seen.has(at)) return { start, events, termination: 'LOOP', loopTargetWatcomOffset: at };
    const op = reader.u32(at), event = { watcomOffset: at };
    if (op === null) return null;
    seen.add(at);
    if (reader.pointer(at)) {
      if (!reader.frameParts(op)) return null;
      pointed.add(op);
      events.push({ ...event, kind: 'frame', frameTargetWatcomOffset: op, noSleep: false }); at += 4;
      continue;
    }
    if (op === 0) { events.push({ ...event, kind: 'end' }); return { start, events, termination: 'END', loopTargetWatcomOffset: null, next: at + 4 }; }
    if ([1, 5, 6].includes(op) && !reader.pointer(at + 4)) return null;
    if (op === 1) { events.push({ ...event, kind: 'jump' }); at = reader.u32(at + 4); }
    else if (op === 2) { events.push({ ...event, kind: 'flip-multi' }); at += 4; }
    else if (op === 3) { events.push({ ...event, kind: 'adjust-x', x: reader.i16(at + 4) }); at += 6; }
    else if (op === 4) { events.push({ ...event, kind: 'adjust-xy', x: reader.i16(at + 4), y: reader.i16(at + 6) }); at += 8; }
    else if (op === 5) {
      const target = reader.u32(at + 4);
      if (!reader.frameParts(target)) return null;
      pointed.add(target);
      events.push({ ...event, kind: 'frame', frameTargetWatcomOffset: target, noSleep: true }); at += 8;
    } else if (op === 6) { events.push({ ...event, kind: 'callback', exactCodeSymbol: hex(reader.u32(at + 4)) }); at += 8; }
    else if (op === 7) { events.push({ ...event, kind: 'sound', code: reader.u32(at + 4) }); at += 8; }
    else if (op === 8) {                                             // "if the fighter is number n, go on there"
      if (!reader.pointer(at + 6)) return null;
      const fighter = reader.u16(at + 4);
      events.push({ ...event, kind: 'branch', fighter, target: reader.u32(at + 6) });
      if (fighter === reader.fighter) at = reader.u32(at + 6); else at += 10;
    } else if (op === 9) { events.push({ ...event, kind: 'flip-y' }); at += 4; }
    else return null;
  }
  return null;
}

function loadGame(folder) {
  const listing = [];
  (function walk(dir, rel) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name), r = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) walk(p, r); else if (e.isFile()) listing.push({ path: r, size: fs.statSync(p).size, full: p }); } })(folder, '');
  const cache = new Map();
  const read = wanted => {
    const e = listing.find(f => f.path.toUpperCase() === wanted.replace(/\\/g, '/').toUpperCase());
    if (!e) throw new Error(`missing game file ${wanted}`);
    if (!cache.has(e.path)) cache.set(e.path, fs.readFileSync(e.full));
    return cache.get(e.path);
  };
  const exe = read('MK2.EXE'), sha = crypto.createHash('sha256').update(exe).digest('hex');
  if (sha !== EXE_SHA256) throw new Error('this MK2.EXE is not the build that the addresses belong to');
  const program = loadProgram(exe), { image, pointers, data } = program;
  const u16 = o => image.readUInt16LE(o), i16 = o => image.readInt16LE(o), u32 = o => image.readUInt32LE(o), i32 = o => image.readInt32LE(o);
  const inData = (o, n) => o >= data.from && o + n <= data.to;
  const files = image.toString('latin1', ...AT.fileNames).split('\0').filter(Boolean).map((name, id) => ({ id, name: name.toUpperCase(), bytes: read(name) }));

  const palettes = new Map();
  const isPalette = o => {
    if (o < AT.palettes[0] || o >= AT.palettes[1]) return false;
    const n = u16(o);
    if (n < 1 || n > 255) return false;
    for (let i = 0; i < n; i++) if (u16(o + 2 + 2 * i) & 0x8000) return false;
    return true;
  };
  const paletteAt = o => {
    if (!palettes.has(o)) {
      if (!isPalette(o)) throw new Error(`no colour table at ${hex(o)}`);
      // The cave's table holds one colour more than it counts, and its tiles use it. A few stray pixels elsewhere point past
      // their table; they are shown in black.
      const stored = u16(o) + (o === AT.caveColours ? 1 : 0), colours = Array.from({ length: stored }, (_, i) => u16(o + 2 + 2 * i)).map(w => [level(w, 10), level(w, 5), level(w, 0)]);
      while (colours.length < 256) colours.push([0, 0, 0]);
      palettes.set(o, { name: `colours ${hex(o)}`, at: o, count: stored, colours });
    }
    return palettes.get(o);
  };

  const picture = (o, header) => {
    if (!inData(o, header + 4) || [0, 4, header].some(k => pointers.has(o + k))) return null;
    const width = u16(o), height = u16(o + 2), ref = u32(o + header), file = files[ref >>> 24], at = ref & 0xffffff;
    if (!width || !height || width > 640 || height > 480 || !file?.name.endsWith('.GRA') || at >= file.bytes.length) return null;
    const d = decodeUgraSprite(file.bytes, at, width, height);
    if (!d.success) return null;
    let top = 0;
    d.indices.forEach((v, i) => { if (d.opaqueMask[i] && v > top) top = v; });
    return { offset: o, width, height, file: file.name, at, used: d.encodedBytesConsumed, indices: d.indices, opaqueMask: d.opaqueMask, top };
  };
  // Every sprite header {w, h, x, y, file << 24 | offset, [colour table]} that something in the program points at, or that follows one.
  const targets = new Set(pointers.values()), sprites = new Map();
  let follows = -1;
  for (let o = data.from; o + 12 <= data.to; o++) {
    if (!targets.has(o) && o !== follows) continue;
    const p = picture(o, 8);
    if (!p) continue;
    const own = pointers.has(o + 12) && u32(o + 12) < data.from && isPalette(u32(o + 12)) ? u32(o + 12) : null;
    follows = o + (own === null ? 12 : 16);
    sprites.set(o, { ...p, name: `${p.file.replace('.GRA', '')} ${hex(o)}`, x: i16(o + 4), y: i16(o + 6), ownPalette: own });
  }
  const tiles = new Map(), tile = o => { if (!tiles.has(o)) { const t = picture(o, 4); if (!t) return null; tiles.set(o, t); } return tiles.get(o); };

  // The select screen keeps its twelve streams between the instructions, in the code object.
  const listed = (o, n) => inData(o, n) || (o >= AT.selectStreams[0] && o + n <= AT.selectStreams[1]);
  const frameParts = t => {
    if (sprites.has(t)) return [t];
    const list = [];
    for (let o = t, n = 0; listed(o, 4) && n < 48; o += 4, n++) { const v = u32(o); if (!v) return list.length ? list : null; if (!pointers.has(o) || !sprites.has(v)) return null; list.push(v); }
    return null;
  };
  const readerFor = fighter => ({ fighter, u32: o => (listed(o, 4) ? u32(o) : null), u16, i16, frameParts, pointer: o => pointers.has(o) });

  /** One picture layer of a stage or screen: tiles placed on their own plane. */
  const layers = new Map();
  const layer = o => {
    if (layers.has(o)) return layers.get(o);
    const width = u16(o), height = u16(o + 2), count = u16(o + 4), at = u32(o + 6), pictures = u32(o + 10), colours = u32(o + 14), blocks = [];
    for (let k = 0; k < count; k++) {
      const r = at + 8 * k, control = u16(r), word = u16(r + 6);
      if (control === 0xffff) break;                                  // the Dead Pool names more tiles than its list holds
      const t = tile(pictures + (word & 0xfff) * 4);
      if (!t) throw new Error(`layer ${hex(o)} block ${k} has no picture`);
      blocks.push({ picture: t, x: i16(r + 2), y: i16(r + 4), flipX: !!(control & 16), flipY: !!(control & 32), depth: control >>> 8, order: k, palette: paletteAt(u32(colours + 4 * (((word >>> 8) & 0xf0) | (control & 15)))) });
    }
    layers.set(o, { at: o, name: `layer ${hex(o)}`, width, height, blocks });
    return layers.get(o);
  };
  return { listing, read, exe, sha, program, image, pointers, data, u16, i16, u32, i32, files, paletteAt, isPalette, sprites, tile, tiles, frameParts, readerFor, layer, layers, AT };
}
module.exports = { loadGame, parseStream, hex, AT };
