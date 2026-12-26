'use strict';
/** Screens, portraits, letters and the logo film of MK3: every record of DATA.MK3 that belongs to no stage. */
const LIB = require('./mk3-library.json');
const run = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const FULL = [320, 200], NAMES = LIB.fighters.map(f => f.name);
/** Record numbers by fighter: portraits of the versus screen (0xbc854), ending pictures (0xc01ac), figures (0xc01d8), story pictures (0xc02c0). */
const TABLES = { versus: [0xbc854, 15], figures: [0xc01d8, 14], stories: [0xc02c0, 15], endings: [0xc01ac, 11] };

/** [asset, its name, title, records, options]. `film` plays the records in order, `list` keeps them as separate pictures. */
const SCREENS = [
  ['title', 'Title and company screens', 'Title: MK3', [0]], ['title', 'Title and company screens', 'Williams', [4]], ['title', 'Title and company screens', 'GT Interactive Software', [5]], ['title', 'Title and company screens', 'Dragon and legal notice', [6]], ['title', 'Title and company screens', 'Sculptured Software', [24]], ['title', 'Title and company screens', 'Game over', [22]],
  ['menu', 'Menu and options', 'Options background with heading', [1]], ['menu', 'Menu and options', 'Options background', [2]], ['menu', 'Menu and options', 'Options background, dark left side', [7]], ['menu', 'Menu and options', 'Tick mark', [3]], ['menu', 'Menu and options', 'Menu doors', [25]], ['menu', 'Menu and options', 'Door edge, upper', [26]], ['menu', 'Menu and options', 'Door edge, lower', [27]], ['menu', 'Menu and options', 'Door with the MK3 sign', [28]], ['menu', 'Menu and options', 'Door with two fields', [29]], ['menu', 'Menu and options', 'Menu with the MK III sign', [30]], ['menu', 'Menu and options', 'Round metal plate', [31]], ['menu', 'Menu and options', 'Small dragon sign', [611]],
  ['letters', 'Letters', 'Small letters', run(32, 77), { list: true }], ['letters', 'Letters', 'Large letters', run(78, 123), { list: true }], ['letters', 'Letters', 'Tiny letters', run(124, 150), { list: true }], ['letters', 'Letters', 'Gold digits', run(612, 621), { list: true }],
  ['hidden-game', 'Pictures of a small space shooting game', 'Large explosions', run(151, 154), { film: 4 }], ['hidden-game', 'Pictures of a small space shooting game', 'Small explosions', run(155, 158), { film: 4 }], ['hidden-game', 'Pictures of a small space shooting game', 'Player ship', run(159, 160), { film: 4 }], ['hidden-game', 'Pictures of a small space shooting game', 'Enemy ship', run(161, 162), { film: 4 }], ['hidden-game', 'Pictures of a small space shooting game', 'Enemies', run(163, 166), { list: true }],
  ['versus', 'Versus screen', 'Background', [188]], ['versus', 'Versus screen', 'Kombat Kode icons', run(167, 176), { list: true }], ['versus', 'Versus screen', 'BATTLE', [177]], ['versus', 'Versus screen', 'Battle digits', run(178, 187), { list: true }], ['versus', 'Versus screen', 'Shining dragon sign in the corners', run(219, 238), { film: 3, read: true, loop: true }], ['versus', 'Versus screen', 'VS, written in fire', run(239, 264), { film: 3 }], ['versus', 'Versus screen', 'VS, last picture', [265]],
  ['tournament', 'Tournament grid', 'Grid', [266]], ['tournament', 'Tournament grid', 'Lightning in a field', run(267, 281), { film: 4, loop: true }], ['tournament', 'Tournament grid', 'VS, written in fire, large', run(282, 308), { film: 3 }],
  ['select', 'Select screen', 'Select your fighter', [447]], ['select', 'Select screen', 'Portrait of Motaro', [448]], ['select', 'Select screen', 'Portrait of Shao Kahn', [449]], ['select', 'Select screen', 'CHAMPION', [450]], ['select', 'Select screen', 'RANDOM SELECT', [451]], ['select', 'Select screen', 'Number of player 1', [452]], ['select', 'Select screen', 'Number of player 2', [453]], ['select', 'Select screen', 'Turning coin', run(454, 462), { film: 4, loop: true }], ['select', 'Select screen', 'Tile that turns to Smoke', run(463, 467), { film: 4 }], ['select', 'Select screen', 'WINS', [468]], ['select', 'Select screen', 'Digits', run(469, 478), { list: true }],
  ['battle-plan', 'Battle plan', 'CHOOSE YOUR DESTINY', [484]], ['battle-plan', 'Battle plan', 'NOVICE', [485]], ['battle-plan', 'Battle plan', 'WARRIOR', [486]], ['battle-plan', 'Battle plan', 'MASTER', [487]], ['battle-plan', 'Battle plan', 'Stone field', [488]], ['battle-plan', 'Battle plan', 'Sky', [489]], ['battle-plan', 'Battle plan', 'Turning coin', run(490, 498), { film: 4, loop: true }], ['battle-plan', 'Battle plan', 'Mountain', [499]], ['battle-plan', 'Battle plan', 'Portraits', run(500, 516), { names: true }], ['battle-plan', 'Battle plan', 'Small fields', run(517, 533), { names: true }],
  ['shao-kahn-ending', 'End of Shao Kahn', 'Earth', [552]], ['shao-kahn-ending', 'End of Shao Kahn', 'Earth in red light', [553]], ['shao-kahn-ending', 'End of Shao Kahn', 'Hall', [554]], ['shao-kahn-ending', 'End of Shao Kahn', 'City with the tower', [555]], ['shao-kahn-ending', 'End of Shao Kahn', 'City without the tower', [556]], ['shao-kahn-ending', 'End of Shao Kahn', 'Shao Kahn', run(557, 561), { film: 4 }], ['shao-kahn-ending', 'End of Shao Kahn', 'Green rays', run(562, 575), { film: 4 }], ['shao-kahn-ending', 'End of Shao Kahn', 'Green light', run(576, 583), { film: 4 }], ['shao-kahn-ending', 'End of Shao Kahn', 'Red whirl', run(584, 595), { film: 4, loop: true }],
];
const FILM = 23;
/** Lists of small pictures: things to pick one by one and to put into a scene, and not screens. */
const LOOSE = { letters: 'font', figures: 'title' };

function writeScreens({ game, writeBundle, classify, used }) {
  const record = n => { used.add(n); return game.record(n); }, tables = Object.fromEntries(Object.entries(TABLES).map(([k, [at, n]]) => [k, run(0, n - 1).map(i => game.u32(at + 4 * i))]));
  /** RGBA. Small pictures leave out colour 0, which holds a flat green or grey that the program does not draw. */
  const paint = r => {
    const out = Buffer.alloc(r.width * r.height * 4), whole = r.width >= 320 || r.width === 120;
    for (let i = 0; i < r.width * r.height; i++) { const v = r.indices[i]; if (r.opaqueMask ? !r.opaqueMask[i] : !whole && v === 0) continue; r.palette.copy(out, i * 4, v * 3, v * 3 + 3); out[i * 4 + 3] = 255; }
    return { width: r.width, height: r.height, rgba: out };
  };
  const onto = (list, width, height, align = 'top') => { const out = Buffer.alloc(width * height * 4); for (const [p, x0, y0, mirror] of list) for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) { const from = (y * p.width + (mirror ? p.width - 1 - x : x)) * 4, X = x0 + x, Y = y0 + y; if (p.rgba[from + 3] && X >= 0 && Y >= 0 && X < width && Y < height) p.rgba.copy(out, (Y * width + X) * 4, from, from + 4); } return out; };
  let count = 0;
  const seen = new Map();
  const write = (id, object, title, numbers, { film, read, loop, images, width, height, note = '', placement = 'proven', order, ticks, loopStart = 0, extra = {} } = {}) => {
    const entry = `mk3:screen:${id}`, pictures = images ? null : numbers.map(n => paint(record(n))), w = width ?? Math.max(...pictures.map(p => p.width)), h = height ?? Math.max(...pictures.map(p => p.height));
    images ??= pictures.map(p => onto([[p, 0, 0]], w, h));
    const many = images.length > 1, n = seen.get(id) ?? 0;
    seen.set(id, n + 1); count++;
    writeBundle({ kind: 'pictures', object, entry, folder: `screen.${id}.${String(n).padStart(3, '0')}`, title, images, width: w, height: h, ticks: ticks ?? (many ? film ?? 4 : 60), anchor: [0, 0], palettes: ['own colours of each picture'], loop: loop ? { enabled: true, verified: false, start: loopStart } : undefined,
      status: { pixels: 'proven', colours: 'proven', order: order ?? (many && !read ? 'estimated' : 'proven'), ...(many ? { timing: 'estimated' } : {}), placement, name: 'estimated' }, source: { part: LOOSE[id] ? 'sprites' : 'screens', file: 'DATA.MK3', pictures: numbers },
      note: `Decoded from DATA.MK3, ${numbers.length > 1 ? `records ${numbers[0]} to ${numbers.at(-1)}` : `record ${numbers[0]}`}, with the colours stored in it. ${note}${many && !read && !ticks ? ' The pictures follow each other in the file; the speed is a guess.' : ''}${read ? ' The speed is read from the program.' : ''} The name is our reading.`, extra: { ...(many ? { timing: { status: 'estimated', basis: read ? 'waits read from the program; not compared with a running game' : 'a guess' } } : {}), ...extra } });
    classify(entry, LOOSE[id] ?? 'title', 'records of DATA.MK3 by the code that loads them');
  };
  for (const [id, object, title, numbers, o = {}] of SCREENS) {
    if (o.list || o.names) numbers.forEach((n, i) => write(id, object, `${title}, ${o.names ? NAMES[i] : i + 1}`, [n]));
    else write(id, object, title, numbers, { ...o, note: id === 'hidden-game' ? 'That these belong to a small shooting game is our reading of the pictures.' : '' });
  }
  tables.versus.forEach((n, f) => { const r = record(n), alternate = n + 15; write('versus', 'Versus screen', `Portrait, ${NAMES[f]}`, [n]); if (alternate <= 218) write('versus', 'Versus screen', `Portrait, ${NAMES[f]}, player 2`, [alternate]); return r; });
  tables.figures.forEach((n, f) => write('figures', 'Full figures', NAMES[f], [n]));
  tables.stories.forEach((n, f) => write('stories', 'Story pictures', NAMES[f], [n], { note: 'The program writes the story of the fighter into the empty part; the text is left out here.' }));
  tables.endings.forEach((n, f) => write('endings', 'Ending pictures', `Ending picture ${f + 1}`, [n], { note: 'The program writes text into the empty part; it is left out here.' }));

  // the versus screen the way the code at 0x25938 puts it together, once for each fighter against the next one
  const [backdrop, battle, digits] = [188, 177, 178].map(n => paint(record(n))), corner = run(219, 238).map(n => paint(record(n))), middle = run(239, 264).map(n => paint(record(n))), icon = paint(record(167));
  LIB.fighters.slice(0, 15).forEach((f, i) => {
    const j = (i + 1) % 15, a = paint(record(tables.versus[i])), b = paint(record(tables.versus[j])), one = paint(record(179));
    const images = run(0, 45).map(k => onto([[backdrop, 0, 0], [corner[k % 20], 0, 0], [corner[k % 20], 256, 0], [a, -20, 200 - a.height], [b, 320 - b.width + 20, 200 - b.height, true], [middle[Math.min(k, 25)], 134, 40], [battle, 90, 10], [one, 0x98, 0x1d], ...run(0, 5).map(q => [icon, 97 + 22 * q, 180])], ...FULL));
    write('versus-examples', 'Versus screen, examples', `${f.name} against ${NAMES[j]}`, [188], { images, width: 320, height: 200, ticks: 3, loop: true, loopStart: 26, read: true, placement: 'proven', note: 'Put together by us from the pictures and places in the program. The pair and battle number 1 are only an example.', extra: { example: true } });
  });
  const film = record(FILM), first = seen.size;
  write('logo-film', 'Logo film', 'Midway over the dragon', [FILM], { images: film.frames.map(p => paint({ width: film.width, height: film.height, indices: p, palette: film.palette }).rgba), width: film.width, height: film.height, ticks: 4, order: 'proven', note: `${film.frames.length} pictures stored as changes from one to the next: the word MIDWAY flies past in front of the dragon and comes back below it. The program sets no speed: it shows one picture after another as fast as the computer can (0x2de34). 15 pictures a second is our choice.` });
  return { count, groups: first };
}
module.exports = { SCREENS, writeScreens };
