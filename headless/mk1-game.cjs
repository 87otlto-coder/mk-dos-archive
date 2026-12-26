'use strict';
/**
 * Read-only access to the original MK1 files: every named picture with its colours, full-width stage layers, the 27 title,
 * biography and ending picture files, animation streams and the sound tables.
 *
 * The exact MK1.EXE is required (its hash is checked by the fighter table reader), because offsets below belong to that build.
 */
const { sourceFromDirectory } = require('../scripts/local-runtime.cjs');
const { executeFighterAnimationTableComparison } = require('../src/games/mk1/research/fighterAnimationTableComparison.ts');
const { enumerateMK1WatcomPermanentClasses } = require('../src/games/mk1/research/watcomPermanentClassInventory.ts');
const { reconstructMK1HandleTable } = require('../src/games/mk1/research/handleTableProbe.ts');
const { decodeUgraSprite } = require('../src/games/mk1/graphics/ugraDecoder.ts');
const { decodePictureFile, parseStream, continuedStreams, level } = require('./mk1-formats.cjs');

const SHORT_HEADERS = ['ICON'];
const PALETTE_AREA = [0xf3a4, 0x10900];                      // colour tables sit together in this part of the data segment
const PLAYER_SOUNDS = 0xe904, BOON_SOUNDS = 0xed0a, BOON_COUNT = 64, SOUND_RECORDS = 0x1ee34, SOUND_RECORD_COUNT = 0x215;

async function loadGame(folder) {
  const source = sourceFromDirectory(folder), listing = await source.listRecursive(), cache = new Map();
  const read = async wanted => {
    const e = listing.find(f => f.path.toUpperCase() === wanted.replace(/\\/g, '/').toUpperCase());
    if (!e) throw new Error(`missing game file ${wanted}`);
    if (!cache.has(e.path)) cache.set(e.path, Buffer.from(await source.readSlice(e.path, 0, e.size)));
    return cache.get(e.path);
  };
  const graph = await executeFighterAnimationTableComparison(source);       // also checks the exact MK1.EXE
  const exe = await read(graph.fixture.exePath), { codeImageBase: codeBase, staticDataBase: dataBase, fileBackedStaticDataEndWatcomOffset: dataEnd } = graph.coordinateModel;
  const inData = (o, n) => o >= 0 && o + n <= dataEnd;
  const u16 = o => exe.readUInt16LE(dataBase + o), i16 = o => exe.readInt16LE(dataBase + o), u32 = o => exe.readUInt32LE(dataBase + o);
  const symbols = (await enumerateMK1WatcomPermanentClasses(source)).result.globalSymbols.symbols.filter(s => s.valid);
  const data = symbols.filter(s => s.segment === 2).map(s => ({ name: s.name, offset: s.addressOffset })).sort((a, b) => a.offset - b.offset);
  const code = symbols.filter(s => s.segment === 1).map(s => ({ name: s.name, offset: s.addressOffset })).sort((a, b) => a.offset - b.offset);
  const nameAt = new Map(); for (const s of data) if (!nameAt.has(s.offset)) nameAt.set(s.offset, s.name);
  const dataAt = name => { const s = data.find(x => x.name === name); if (!s) throw new Error(`no data symbol ${name}`); return s.offset; };
  const codeAt = name => { const s = code.find(x => x.name === name); if (!s) throw new Error(`no code symbol ${name}`); return s.offset; };
  const codeNear = offset => { let best = null; for (const s of code) { if (s.offset > offset) break; best = s.name; } return best; };

  const graphics = [];
  for (const h of (await reconstructMK1HandleTable(source)).entries) {
    let bytes = null;
    if (h.resolvedPath) bytes = await read(h.resolvedPath);
    graphics[h.fileId] = { id: h.fileId, path: (h.resolvedPath ?? h.exeFilenameString ?? '').replace(/\\/g, '/').toUpperCase(), bytes };
  }

  const palettes = new Map();
  const paletteCount = o => { if (o < PALETTE_AREA[0] || o >= PALETTE_AREA[1]) return 0; const n = u16(o); if (n < 1 || n > 63) return 0; for (let i = 0; i < n; i++) if (u16(o + 2 + 2 * i) & 0x8000) return 0; return n; };
  const paletteAt = (o, name) => {
    if (!palettes.has(o)) {
      if (!paletteCount(o)) throw new Error(`no colour table at 0x${o.toString(16)}`);
      palettes.set(o, { name: name ?? nameAt.get(o) ?? `colours_${o.toString(16)}`, colours: Array.from({ length: u16(o) }, (_, i) => u16(o + 2 + 2 * i)).map(w => [level(w, 10), level(w, 5), level(w, 0)]) });
    }
    return palettes.get(o);
  };
  const palette = name => {                                  // by name, wherever it is stored
    const o = dataAt(name), n = u16(o);
    if (n < 1 || n > 63) throw new Error(`${name} is not a colour table`);
    return { name, colours: Array.from({ length: n }, (_, i) => u16(o + 2 + 2 * i)).map(w => [level(w, 10), level(w, 5), level(w, 0)]) };
  };

  // Every picture header {w, h, x, y, file << 24 | offset} that carries a developer name or an own colour table, whether or not an animation uses it.
  // A header without a name counts when it directly follows another one.
  const sprites = new Map();
  let follows = -1;
  for (let o = 0; inData(o, 16); o++) {
    const width = u16(o), height = u16(o + 2), ref = u32(o + 8), file = graphics[ref >>> 24];
    if (!width || !height || width > 640 || height > 400 || !file?.bytes || (ref & 0xffffff) >= file.bytes.length) continue;
    const own = paletteCount(u32(o + 12)) ? u32(o + 12) : null;
    if (!nameAt.has(o) && own === null && o !== follows) continue;
    const d = decodeUgraSprite(file.bytes, ref & 0xffffff, width, height);
    if (!d.success) continue;
    let top = 0;
    d.indices.forEach((v, i) => { if (d.opaqueMask[i]) top = Math.max(top, v); });
    follows = o + (own === null ? 12 : 16);
    sprites.set(o, { offset: o, name: nameAt.get(o) ?? `unnamed_${o.toString(16)}`, width, height, x: i16(o + 4), y: i16(o + 6), file: file.path, at: ref & 0xffffff, used: d.encodedBytesConsumed,
      indices: d.indices, opaqueMask: d.opaqueMask, top, ownPalette: own });
  }

  // Streams keep going after their end mark: the code plays the next part later (the way back from a kick, a second victory part).
  // A frame is one picture or a zero-terminated list of pieces. NULL_IMAGE is the game's empty piece, NULL_FRAME its empty frame.
  const empty = new Set(['NULL_IMAGE', 'NULL_FRAME'].map(dataAt));
  const frameParts = t => {
    if (sprites.has(t)) return [t];
    if (empty.has(t)) return [];
    const list = [];
    for (let o = t, n = 0; inData(o, 4) && n < 32; o += 4, n++) { const v = u32(o); if (!v) return list.length ? list : null; if (sprites.has(v)) list.push(v); else if (!empty.has(v)) return null; }
    return null;
  };
  const reader = { u32: o => (inData(o, 4) ? u32(o) : null), i16, frameParts, callback: v => (v < dataBase - codeBase ? code.find(s => s.offset === v)?.name ?? null : undefined) };
  // A part ends where a table names another stream, or where the piece lists of its own frames begin.
  // The fighter table reader does not know such lists, so slots it could not name are tried again here.
  const startOf = (t, e) => e.streamWatcomOffset ?? (e.classification === 'DATA_POINTER_LIKE_AUXILIARY_UNKNOWN' ? u32(dataAt(t.symbol) + 4 * e.index) : null);
  const known = new Set(graph.tables.flatMap(t => t.entries.map(e => startOf(t, e))).filter(v => v !== null));
  const parts = new Map();
  for (let size = -1; size !== known.size;) {
    size = known.size;
    for (const t of graph.tables) for (const e of t.entries) {
      if (startOf(t, e) === null) continue;
      parts.set(e, continuedStreams(reader, startOf(t, e), known));
      for (const p of parts.get(e)) for (const v of p.events) if (v.kind === 'frame' && !sprites.has(v.frameTargetWatcomOffset)) known.add(v.frameTargetWatcomOffset);
    }
  }
  const tables = graph.tables.map(t => ({ symbol: t.symbol, entries: t.entries.map(e => ({ index: e.index, kind: e.classification, parts: parts.get(e) ?? [], picture: e.descriptorWatcomOffset ?? (parts.get(e)?.length === 0 && frameParts(startOf(t, e)) ? startOf(t, e) : null) })) }));

  // Streams outside the fighter tables: effects, blood, stage pieces, the throne. A piece list `A B 0` looks like a stream of two
  // pictures, so streams that point at piece lists are read first and what they point at is left out afterwards.
  const covered = new Set(), pieceLists = new Set(), streams = [], stills = [];
  const cover = part => part.events.forEach(e => covered.add(e.watcomOffset));
  for (const t of graph.tables) { const at = dataAt(t.symbol); for (const e of t.entries) { covered.add(at + 4 * e.index); (parts.get(e) ?? []).forEach(cover); } }
  const coverPieces = t => { if (!sprites.has(t) && !empty.has(t)) for (let o = t; ; o += 4) { pieceLists.add(o); if (!u32(o)) break; } };
  for (const list of parts.values()) for (const p of list) for (const e of p.events) if (e.kind === 'frame') coverPieces(e.frameTargetWatcomOffset);
  for (const s of data) if (/^MSU_/.test(s.name) && frameParts(s.offset)) coverPieces(s.offset);          // the picture each object starts with
  covered.add(dataAt('RIPPED_HEADS'));                                                                    // a table of streams, one per victim
  for (let o = dataAt('RIPPED_HEADS'); u32(o) && !sprites.has(u32(o)); o += 4) covered.add(o);
  for (const direct of [false, true]) for (let o = 0; inData(o, 8); o++) {
    if (covered.has(o) || pieceLists.has(o)) continue;
    const v = u32(o);
    if (v <= 6 || sprites.has(v) !== direct || !frameParts(v)) continue;
    const part = parseStream(reader, o), targets = part?.events.filter(e => e.kind === 'frame' && frameParts(e.frameTargetWatcomOffset).length).map(e => e.frameTargetWatcomOffset) ?? [];
    if (part?.events.filter(e => e.frameTargetWatcomOffset === dataAt('NULL_IMAGE')).length > 1 && frameParts(o)?.length) { coverPieces(o); stills.push(o); continue; }      // one empty picture at the end makes an effect vanish; several are unused pieces
    if (new Set(targets).size < 2 || part.events.some(e => covered.has(e.watcomOffset))) continue;
    cover(part);
    targets.forEach(coverPieces);
    streams.push(part);
  }
  streams.sort((a, b) => a.start - b.start);

  // Rows of pictures without an end mark, such as the digits: tables that the code picks from by number.
  const lists = [];
  for (let o = 0; inData(o, 4); o++) {
    if (covered.has(o) || pieceLists.has(o) || !sprites.has(u32(o))) continue;
    const items = []; let q = o;
    while (inData(q, 4) && !covered.has(q) && sprites.has(u32(q))) { items.push(u32(q)); covered.add(q); q += 4; }
    lists.push({ offset: o, items });
  }

  // Stage layers: {width, height, count, placement list, picture table, colour table list}, all at the PC's own scale.
  const layers = new Map(), tiles = new Map(), placed = new Set();
  const tile = o => {
    if (!tiles.has(o)) {
      const width = u16(o), height = u16(o + 2), ref = u32(o + 4), file = graphics[ref >>> 24];
      if (!width || !height || width > 400 || height > 300 || !file?.bytes || (ref & 0xffffff) >= file.bytes.length) return null;
      const d = decodeUgraSprite(file.bytes, ref & 0xffffff, width, height);
      if (!d.success) return null;
      tiles.set(o, { offset: o, width, height, file: file.path, at: ref & 0xffffff, used: d.encodedBytesConsumed, indices: d.indices, opaqueMask: d.opaqueMask });
    }
    return tiles.get(o);
  };
  for (const { name, offset } of data.filter(s => /BMOD$/.test(s.name))) {
    const count = u16(offset + 4), at = u32(offset + 6), pictures = u32(offset + 10), colours = u32(offset + 14), blocks = [];
    for (let k = 0; k < count; k++) {
      const r = at + 8 * k, control = u16(r), word = u16(r + 6), t = tile(pictures + ((word & 0xfff) >>> 1) * 8);
      if (!t) throw new Error(`${name} block ${k} has no picture`);
      placed.add(t.offset);
      blocks.push({ picture: t, x: i16(r + 2), y: i16(r + 4), flipX: !!(control & 16), flipY: !!(control & 32), depth: control >>> 8, order: k,
        palette: paletteAt(u32(colours + 4 * (((word >>> 8) & 0xf0) | (control & 15)))) });
    }
    for (let o = pictures, id = u32(pictures + 4) >>> 24; u32(o + 4) >>> 24 === id && tile(o); o += 8);      // also tiles no layer uses
    layers.set(name, { name, blocks });
  }
  const modules = data.filter(s => /_MOD$/.test(s.name)).map(({ name, offset }) => {
    const items = [];
    for (let q = offset + 28; u32(q) !== 0xffffffff && items.length < 40;) { if (u32(q) === 1) { q += 4; continue; } items.push({ layer: nameAt.get(u32(q)), x: i16(q + 4), y: i16(q + 6) }); q += 8; }
    return { name, items };
  }).filter(m => m.items.length && m.items.every(i => layers.has(i.layer)));

  // Pictures with a short header {w, h, file << 24 | offset}. Nothing points at them, so they join after the lists above are read.
  for (const name of SHORT_HEADERS) {
    const o = dataAt(name), width = u16(o), height = u16(o + 2), ref = u32(o + 4), file = graphics[ref >>> 24], d = decodeUgraSprite(file.bytes, ref & 0xffffff, width, height);
    if (!d.success) throw new Error(`${name} cannot be read`);
    sprites.set(o, { offset: o, name, width, height, x: 0, y: 0, file: file.path, at: ref & 0xffffff, used: d.encodedBytesConsumed, indices: d.indices, opaqueMask: d.opaqueMask, top: d.indices.reduce((n, v, i) => (d.opaqueMask[i] ? Math.max(n, v) : n), 0), ownPalette: null });
  }

  const pictures = [];
  for (const g of [...graphics].filter(g => g?.bytes)) {
    try { pictures.push({ path: g.path, bytes: g.bytes.length, ...decodePictureFile(g.bytes) }); } catch { /* a file of sprites or tiles, read above */ }
  }

  const sounds = new Map();
  for (let c = 0; c < SOUND_RECORD_COUNT; c++) {
    const p = u32(SOUND_RECORDS + 24 * c);
    if (!p) continue;
    let end = p; while (exe[dataBase + end]) end++;
    sounds.set(c, exe.toString('latin1', dataBase + p, dataBase + end).replace(/\\/g, '/'));
  }
  return { source, listing, read, graph, exe, sha: graph.provenance.sha256, codeBase, dataBase, u16, u32, data, code, dataAt, codeAt, codeNear, nameAt, graphics, palette, paletteAt, sprites, frameParts, tables,
    streams, stills, lists, layers, tiles, placed, modules, pictures, sounds,
    soundTables: { player: { at: PLAYER_SOUNDS, count: (BOON_SOUNDS - PLAYER_SOUNDS) >> 2 }, boon: { at: BOON_SOUNDS, count: BOON_COUNT } } };
}
module.exports = { loadGame, parseStream };
