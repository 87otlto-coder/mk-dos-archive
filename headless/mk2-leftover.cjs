'use strict';
/**
 * Splits a run of picture data that no list of the program describes into pictures. The data is a chain of commands (skip, repeat,
 * literal) and no command crosses the end of a row, so a width is possible only when every row ends on a command. Of all ways to cut
 * the chain, the one with the fewest pictures wins, and a picture with an empty edge costs extra, because the known ones are cut tightly.
 */
require('../scripts/local-runtime.cjs');
const { decodeUgraSprite } = require('../src/games/mk1/graphics/ugraDecoder.ts');
const { paint } = require('./mk1-stages.cjs');

const MIN = 4, MAX = 400, LOOSE = 2;

function chainOf(bytes, from, to) {
  const list = [];
  for (let at = from, sum = 0; at < to;) {
    const c = bytes.readUInt32LE(at), start = at;
    let n; at += 4;
    if (c & 1) n = c >>> 1; else if (c & 2) n = c >>> 10; else { n = c >>> 2; at += (n + 3) & ~3; }
    if (n < 1 || n > MAX || at > to) return null;
    list.push({ at: start, next: at, sum, n, skip: !!(c & 1) }); sum += n;
  }
  return list;
}

/** `[{at, width, height}]` that cover `from` to `to` without a rest, or null. */
function splitPictures(bytes, from, to) {
  const chain = chainOf(bytes, from, to);
  if (!chain) return null;
  const count = chain.length, best = Array(count + 1).fill(null);
  best[count] = { cost: 0 };
  for (let i = count - 1; i >= 0; i--) {
    for (let first = i, width = 0; first < count && (width += chain[first].n) <= MAX; first++) {
      if (width < MIN) continue;
      let k = i, height = 0, left = false, right = false, top = false;
      while (k < count) {
        let filled = 0, row = false, start = k;
        while (k < count && filled < width) { row ||= !chain[k].skip; filled += chain[k++].n; }
        if (filled !== width) break;
        left ||= !chain[start].skip; right ||= !chain[k - 1].skip; height++;
        if (height === 1) top = row;
        if (height < MIN || !best[k]) continue;
        const cost = 1 + (left && right && top && row ? 0 : LOOSE) + best[k].cost;
        if (!best[i] || cost < best[i].cost) best[i] = { cost, width, height, next: k };
      }
    }
  }
  if (!best[0]) return null;
  const out = [];
  for (let i = 0; i < count; i = best[i].next) out.push(...cut(rowsOf(chain, i, best[i])));
  return out;
}

/** The rows of a picture: where each starts and which pixels are filled. */
function rowsOf(chain, from, { width, height }) {
  const rows = [];
  for (let i = from; rows.length < height;) {
    const row = { at: chain[i].at, filled: [] };
    while (row.filled.length < width) { if (row.filled.length === width / 2) row.half = chain[i].at; for (let n = 0; n < chain[i].n; n++) row.filled.push(!chain[i].skip); i++; }
    rows.push(row);
  }
  return rows;
}

/** Halves a picture whose left and right half look alike (two rows were read as one), then cuts it where one row has nothing under the last. */
function cut(rows) {
  const width = rows[0].filled.length, half = width / 2;
  if (Number.isInteger(half) && half >= 2 * MIN && rows.every(r => r.half)) {
    let both = 0, any = 0;
    for (const r of rows) for (let x = 0; x < half; x++) { both += r.filled[x] && r.filled[x + half]; any += r.filled[x] || r.filled[x + half]; }
    if (both > 0.6 * any) return cut(rows.flatMap(r => [{ at: r.at, filled: r.filled.slice(0, half) }, { at: r.half, filled: r.filled.slice(half) }]));
  }
  const out = [], span = r => r.filled.reduce((s, v, x) => (v ? [Math.min(s[0], x), Math.max(s[1], x)] : s), [Infinity, -1]);
  let first = 0;
  rows.forEach((r, i) => {
    if (i - first < 2 * MIN || rows.length - i < 2 * MIN) return;
    const over = rows[i - 1].filled.some((v, x) => v && [-2, -1, 0, 1, 2].some(d => r.filled[x + d]));
    if (!over && span(r)[1] >= 0) { out.push({ at: rows[first].at, width, height: i - first }); first = i; }
  });
  out.push({ at: rows[first].at, width, height: rows.length - first });
  return out;
}
/** Forest ground tiles that no layer uses, and the first part of FONTS.GRA, which nothing in the program points at. Returns what was read of each file. */
function writeLeftovers({ game, writeBundle, classify }) {
  const FOREST_TILES = 0x66d8c, FOREST_COLOURS = 0x376d0, FONTS_END = 103840, entry = 'mk2:unlisted', used = [];
  const grey = { name: 'greys', colours: Array.from({ length: 256 }, (_, i) => Array(3).fill(48 + Math.floor((i * 207) / 255))) };
  const put = (file, at, picture, palette, title, note, status) => {
    used.push([file, at, picture.used]);
    writeBundle({ kind: 'sprites', object: 'Pictures that the game does not list', entry, folder: `unlisted.${file.replace('.GRA', '').toLowerCase()}-${at}`, title, width: picture.width, height: picture.height, anchor: [0, 0], ticks: 60, palettes: [palette.name],
      images: [paint([{ picture, x: 0, y: 0, palette }], { width: picture.width, height: picture.height })], status: { pixels: 'proven', name: 'unknown', ...status }, source: { part: 'sprites', file, offset: at }, note, extra: {} });
  };
  for (let i = 0; i < 6; i++) { const t = game.tile(FOREST_TILES + 8 * i); put(t.file, t.at, t, game.paletteAt(FOREST_COLOURS), `Forest ground, tile ${i + 1}`, 'Decoded from the tile list of the Living Forest. No layer of the stage uses this tile. The colours are the ones of the stage, chosen by looking at the result.', { colours: 'estimated' }); }
  const fonts = game.files.find(f => f.name === 'FONTS.GRA');
  splitPictures(fonts.bytes, 0, FONTS_END).forEach((p, i) => {
    const d = decodeUgraSprite(fonts.bytes, p.at, p.width, p.height);
    if (!d.success) throw new Error(`unlisted picture at ${p.at} does not decode`);
    put(fonts.name, p.at, { width: p.width, height: p.height, indices: d.indices.map(v => v + 1), opaqueMask: d.opaqueMask, used: d.encodedBytesConsumed }, grey, `Unlisted picture ${i + 1}`,
      'Found at the start of FONTS.GRA, where nothing in the program points. The pixels are read from the file. The size was worked out from the rows, so a few of these may be cut wrongly. The colours are unknown and shown as greys. The game may never show it.', { size: 'estimated', colours: 'unknown' });
  });
  classify(entry, 'effect', 'picture data that no list of MK2.EXE names');
  return used;
}
module.exports = { splitPictures, writeLeftovers };
