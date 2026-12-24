'use strict';
/**
 * The MK2 screens that are not fights: title, select screen, versus, battle plan, biographies, story, endings, tournament and so on.
 * Each has a record like a stage. Pictures that the program puts into a gap of a screen (portraits, endings) are placed there.
 */
const { decodePictureFile } = require('./mk1-formats.cjs');
const { readStage, paint, boxOf } = require('./mk2-stages.cjs');
const range = n => Array.from({ length: n }, (_, i) => i);
const SELECT = 0x6bfd0, PORTRAITS = 0x6c92c, ENDINGS = 0x6c96c, INTRO_WAIT = 4;

/** Record address or number in the list at 0x65bec, id, title. */
const SCREENS = [
  [0x69614, 'dragon-logo', 'Dragon logo'], [0x6a180, 'title', 'Title screen'], [0x7ec04, 'copyright', 'Copyright notice'], [0x6adf4, 'select', 'Select screen without fighters'],
  [12, 'versus', 'Versus screen without fighters'], [13, 'battle-plan', 'Battle plan without fighters'],
  [14, 'story-1', 'Story, picture 1'], [15, 'story-2', 'Story, picture 2'], [16, 'story-3', 'Story, picture 3'], [17, 'story-4', 'Story, picture 4'],
  [20, 'biography', 'Biography screen without a fighter'], [18, 'ending-wide', 'Ending screen with a wide frame'], [19, 'ending-tall', 'Ending screen with a tall frame'], [0x65db4, 'stone', 'Stone tablet'],
  [0x69e14, 'continue', 'Continue screen'], [0x6a224, 'tournament-1', 'Tournament screen, frame on the left'], [0x6a250, 'tournament-2', 'Tournament screen, frame on the right'],
  ...range(9).map(i => [22 + i, `small-stage-${22 + i}`, `Small stage picture ${i + 1}`]),
];

/** The see-through rectangles of a painted screen that are at least 30 pixels wide and high: `[x, y, width, height]`. */
function gapsOf(rgba, width, height) {
  const seen = new Uint8Array(width * height), gaps = [];
  for (let s = 0; s < seen.length; s++) {
    if (seen[s] || rgba[4 * s + 3]) continue;
    let x0 = width, y0 = height, x1 = 0, y1 = 0, n = 0;
    const todo = [s];
    seen[s] = 1;
    while (todo.length) {
      const p = todo.pop(), x = p % width, y = (p - x) / width;
      n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (const [q, ok] of [[p - 1, x > 0], [p + 1, x < width - 1], [p - width, y > 0], [p + width, y < height - 1]]) if (ok && !seen[q] && !rgba[4 * q + 3]) { seen[q] = 1; todo.push(q); }
    }
    if (x1 - x0 >= 29 && y1 - y0 >= 29 && n === (x1 - x0 + 1) * (y1 - y0 + 1)) gaps.push([x0, y0, x1 - x0 + 1, y1 - y0 + 1]);
  }
  return gaps;
}

function writeScreens({ game, lib, writeBundle, classify, shown }) {
  const made = new Map(), sprite = o => game.sprites.get(o), at = key => `0x${(key < 32 ? game.u32(game.AT.stages + 4 * key) : key).toString(16)}`;
  const load = key => {
    const stage = key < 32 ? readStage(game, key) : readStage(game, null, key), layers = [...stage.layers].sort((a, b) => b.list - a.list);
    const items = layers.flatMap(l => [...l.blocks].sort((a, b) => a.depth - b.depth || a.y - b.y || b.order - a.order).map(b => ({ ...b, x: b.x + l.x, y: b.y + l.y })));
    return { stage, items, box: boxOf(items) };
  };
  const write = ({ folder, title, box, images, palettes, note, source, status = {}, ticks = 60, extra = {} }) => {
    const entry = `mk2:screen:${folder}`;
    writeBundle({ kind: 'pictures', object: title, entry, folder: `screen.${folder}`, title: images.length > 1 ? 'Animation' : 'Picture', width: box.width, height: box.height, images, ticks, anchor: [0, 0], palettes, status: { pixels: 'proven', colours: 'proven', placement: 'proven', name: 'estimated', ...status }, source: { part: 'pictures', ...source }, note, extra });
    classify(entry, 'title', source.file ? `original file ${source.file}` : 'screen record in MK2.EXE');
  };
  for (const [key, id, title] of SCREENS) {
    const s = load(key), gaps = gapsOf(paint(s.items, s.box), s.box.width, s.box.height);
    made.set(id, { ...s, gaps, key });
    write({ folder: id, title, box: s.box, images: [paint(s.items, { ...s.box, sky: s.stage.sky })], palettes: [...new Set(s.items.map(i => i.palette.name))], source: { record: at(key) }, extra: { gaps },
      note: `Built from the screen record at ${at(key)} in MK2.EXE: tiles, places and colours are as stored, and gaps show the background colour of the record. Words and pictures that the program puts on top are left out.${id === 'battle-plan' ? ' The two planes of this screen scroll at different speeds in the game; here both lie at their starting place.' : ''} The name is our reading.` });
  }
  /** A screen with pictures in its gaps. The program's places are used where they were read; every picture has to fit its gap. */
  const filled = (id, folder, title, pictures, basis) => {
    const s = made.get(id), items = [...s.items];
    for (const [o, x, y] of pictures) {
      const p = sprite(o);
      if (!s.gaps.some(g => g[0] === x - s.box.left && g[1] === y - s.box.top && Math.abs(g[2] - p.width) <= 1 && Math.abs(g[3] - p.height) <= 1)) throw new Error(`${folder}: the picture does not fit a gap of the screen`);
      shown.add(o); items.push({ picture: p, x, y, palette: game.paletteAt(p.ownPalette) });
    }
    write({ folder, title, box: s.box, images: [paint(items, { ...s.box, sky: s.stage.sky })], palettes: [...new Set(items.map(i => i.palette.name))], source: { record: at(s.key), pictures: pictures.map(([o]) => sprite(o).name) },
      note: `The screen of the record at ${at(s.key)} in MK2.EXE with what belongs in its gap${pictures.length > 1 ? 's' : ''}. ${basis} The words that the program writes on it are left out. The name is our reading.` });
  };
  // The two halves of the title fly in from the sides: 20 steps of 8 pixels from -142 and 324 (0x43183 to 0x43208).
  const title = made.get('title'), words = [[0x6d7e8, 18, 80], [0x6d7f8, 164, 80]].map(([o, x, y]) => { shown.add(o); return { picture: sprite(o), x, y, palette: game.paletteAt(sprite(o).ownPalette) }; });
  write({ folder: 'title-words', title: 'Title screen with its words', box: title.box, images: [paint([...title.items, ...words], { ...title.box, sky: title.stage.sky })], palettes: [...new Set(title.items.map(i => i.palette.name))], source: { record: at(title.key), pictures: words.map(w => w.picture.name) },
    note: 'The title screen of the record at 0x6a180 in MK2.EXE when its words have arrived. Pictures and places are read from the code at 0x43183. The flash of lightning that comes before it is a separate asset. The name is our reading.' });
  for (const l of [0x6738e, 0x681a0, 0x681b2]) {
    const layer = game.layer(l), box = boxOf(layer.blocks);
    write({ folder: `unused-layer-${l.toString(16)}`, title: `Layer that no screen uses, ${layer.blocks[0].picture.file} 0x${l.toString(16)}`, box, images: [paint(layer.blocks, box)], palettes: [...new Set(layer.blocks.map(b => b.palette.name))], source: { layer: layer.name }, note: `Decoded from the layer record at 0x${l.toString(16)} in MK2.EXE. No stage or screen record names it, so the game may never show it. What it was for is unknown.` });
  }
  const fits = (id, o) => { const s = made.get(id), p = sprite(o), g = s.gaps.find(x => Math.abs(x[2] - p.width) <= 1 && Math.abs(x[3] - p.height) <= 1); if (!g) throw new Error(`no gap for picture ${o.toString(16)}`); return [o, g[0] + s.box.left, g[1] + s.box.top]; };
  filled('select', 'select-fighters', 'Select screen', range(12).map(i => [game.u32(SELECT + 8 * i), game.u16(SELECT + 8 * i + 4), game.u16(SELECT + 8 * i + 6)]), 'Pictures and places come from the list at 0x6bfd0.');
  for (const f of range(12)) {
    const own = lib.fighters[f], tall = game.u32(ENDINGS + 8 * f), wide = game.u32(ENDINGS + 8 * f + 4), size = 'The picture comes from a list in the program, and the gap has its size.';
    filled('biography', `biography-${own.id}`, `Biography: ${own.name}`, [fits('biography', game.u32(PORTRAITS + 4 * f))], size);
    filled('ending-tall', `ending-${own.id}-tall`, `Ending: ${own.name}, tall picture`, [fits('ending-tall', tall)], size);
    filled('ending-wide', `ending-${own.id}-wide`, `Ending: ${own.name}, wide picture`, [fits('ending-wide', wide)], size);
  }
  // PROBE and ACCLAIM hold whole pictures in the format of the first game.
  const files = {};
  for (const [name, title] of [['ACCLAIM.GRA', 'Acclaim'], ['PROBE.GRA', 'Probe']]) {
    const bytes = game.read(name), p = decodePictureFile(bytes), box = { width: p.frames[0].width, height: p.frames[0].height }, moving = p.frames.length > 1;
    const images = p.frames.map(f => { const rgba = Buffer.alloc(box.width * box.height * 4, 255); f.pixels.forEach((v, i) => rgba.set(p.colours[v], i * 4)); return rgba; });
    files[name] = { distinct_pictures: new Set(images.map(i => i.toString('latin1'))).size, bytes_used: bytes.length, file_bytes: bytes.length, gaps: [] };
    write({ folder: `company-${title.toLowerCase()}`, title: `${title} company sign${moving ? ', animation' : ''}`, box, images, palettes: ['own colours'], ticks: moving ? INTRO_WAIT : 60, status: moving ? { order: 'estimated', timing: 'estimated' } : {}, source: { file: name },
      note: `Decoded from ${name} with the colours stored in that file.${moving ? ` The ${p.frames.length} pictures are shown in file order, and ${INTRO_WAIT} ticks for each is a guess: the code that plays them was not found.` : ''} The name is our reading.`, extra: moving ? { timing: { status: 'estimated', basis: `${INTRO_WAIT} ticks is a guess` } } : {} });
  }
  return { files };
}
module.exports = { SCREENS, gapsOf, writeScreens };
