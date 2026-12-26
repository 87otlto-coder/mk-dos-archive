'use strict';
/**
 * Picture data that MK2.EXE does not use: forest tiles that no layer places, pictures of MK1 that stayed behind in two files, and a file
 * of empty pictures. MK2 says nothing about the MK1 pictures, so their names, sizes and colours are facts recorded from MK1.EXE.
 */
require('../scripts/local-runtime.cjs');
const { decodeUgraSprite } = require('../src/games/mk1/graphics/ugraDecoder.ts');
const { paint } = require('./mk1-stages.cjs');
const { level } = require('./mk1-formats.cjs');
const FACTS = require('./mk2-mk1-pictures.json');

/** A colour table from its recorded words. */
const coloursOf = (name, words) => ({ name, colours: words.match(/.{4}/g).map(h => parseInt(h, 16)).map(w => [level(w, 10), level(w, 5), level(w, 0)]) });

/** Decodes the recorded pictures of one file. They have to follow each other without a hole, so a wrong size cannot stay hidden. */
function readRecorded(bytes, list) {
  let end = 0;
  return list.map(p => {
    const d = p.at === end ? decodeUgraSprite(bytes, p.at, ...p.size) : null;
    if (!d?.success) throw new Error(`the recorded picture ${p.name} at ${p.at} does not fit the file`);
    end += d.encodedBytesConsumed;
    return { ...p, width: p.size[0], height: p.size[1], indices: d.indices, opaqueMask: d.opaqueMask, used: d.encodedBytesConsumed };
  });
}

/** True when the file is exactly a chain of empty pictures of these sizes: every row is one command that skips the whole width. */
function isBlank(bytes, sizes) {
  const rows = sizes.flatMap(([width, height]) => Array(height).fill(width));
  return bytes.length === 4 * rows.length && rows.every((width, i) => bytes.readUInt32LE(4 * i) === 2 * width + 1);
}

/** Returns what was read of each file, as `[file, offset, bytes]`; `mk1` holds the MK1 pictures, which are not new ones. */
function writeLeftovers({ game, writeBundle, classify }, facts = FACTS) {
  const FOREST_TILES = 0x66d8c, FOREST_COLOURS = 0x376d0, entry = 'mk2:unlisted', own = [], mk1 = [];
  const put = (list, file, at, picture, palette, title, note, status, extra = {}) => {
    list.push([file, at, picture.used]);
    writeBundle({ kind: 'sprites', object: 'Pictures that the game does not list', entry, folder: `unlisted.${file.replace('.GRA', '').toLowerCase()}-${at}`, title, width: picture.width, height: picture.height, anchor: [0, 0], ticks: 60, palettes: [palette.name],
      images: [paint([{ picture, x: 0, y: 0, palette }], { width: picture.width, height: picture.height })], status: { pixels: 'proven', name: 'unknown', ...status }, source: { part: 'sprites', file, offset: at }, note, extra });
  };
  for (let i = 0; i < 6; i++) { const t = game.tile(FOREST_TILES + 8 * i); put(own, t.file, t.at, t, game.paletteAt(FOREST_COLOURS), `Forest ground, tile ${i + 1}`, 'Decoded from the tile list of the Living Forest. No layer of the stage uses this tile. The colours are the ones of the stage, chosen by looking at the result.', { colours: 'estimated' }); }
  for (const [file, { mk1: source }] of Object.entries(facts.files)) {
    const { name, bytes } = game.files.find(f => f.name === file);
    for (const p of readRecorded(bytes, facts.pictures.filter(x => x.file === file)))
      put(mk1, name, p.at, p, coloursOf(p.colours, facts.colours[p.colours]), `MK1 leftover: ${p.title} (${p.name})`,
        `A picture of Mortal Kombat 1. ${file} is byte for byte ${source} of that game, and MK2.EXE does not point at this part, so MK2 never shows it. The name ${p.name}, the size and the colours (${p.colours}) were read from MK1.EXE. It is also in the MK1 library and is not counted as a picture of MK2. The English title is our reading.`,
        { size: 'proven', colours: 'proven', name: 'estimated' }, { mk1_name: p.name, also_in: 'Mortal Kombat (MS-DOS)' });
  }
  classify(entry, 'effect', 'picture data that no list of MK2.EXE names');
  return { own, mk1 };
}
module.exports = { readRecorded, isBlank, coloursOf, writeLeftovers, FACTS };
