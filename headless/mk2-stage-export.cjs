'use strict';
/** Writes the ten fighting stages of MK2 and their moving pieces as bundles: the whole stage, the starting view, a camera ride and the layers. */
const { composedScene } = require('./mk1-stage-export.cjs');
const { VIEW, readStage, widened, piecesOf, sceneAt, floorPicture, cameraOf, paint, boxOf, pieceAt, stepAt, range } = require('./mk2-stages.cjs');

const RIDE = { step: 2, pixels: 4 };            // our choice, as for MK1: 2 pixels a tick
const START = { offsets: [0x53, 0xec], basis: 'read from the program: the routines at 0x33ec7 and 0x33f4c put the fighters 83 and 236 pixels right of the camera; the height is the floor line of the stage' };
const STAGES = {
  0: ['dead-pool', 'The Dead Pool'], 1: ['kombat-tomb', 'Kombat Tomb'], 2: ['wasteland', 'The Wasteland'], 3: ['tower', 'The Tower'], 4: ['living-forest', 'The Living Forest'],
  5: ['armory', 'The Armory'], 6: ['pit', 'The Pit II'], 7: ['portal', 'The Portal'], 8: ['arena', "Kahn's Arena"], 9: ['goros-lair', "Goro's Lair"],
};
/** Layers to carry on at the sides of the full-width picture, by stage and list; see `widened`. Our choice: the game never shows more of them. */
const WIDE = {
  0: { 0: true }, 1: { 5: true, 3: true, 2: { below: 100, strip: 85, plain: true } }, 2: { 7: true, 6: true, 4: true }, 3: {}, 4: { 7: true, 6: true, 5: true, 3: true }, 5: { 4: true, 3: { cut: [2, 2] } },
  6: { 6: { strip: 64 }, 5: true, 2: true }, 7: { 5: { strip: 80, other: true } }, 8: { 7: true, 6: true, 3: true, 2: { cut: [12, 12] } }, 9: { 5: { cut: [12, 82] }, 4: true, 1: true, 2: true, 0: true },
};
/** People and things that a stage shows, as assets of their own: piece names -> [entry, object, kind, titles of its pictures]. */
const ACTORS = {
  'floating-monk': ['floating-monk', 'Floating monk', 'npc', 'Float'], 'walking-monk': ['portal-monk', 'Small monk in the Portal', 'npc', 'Robe moves'],
  smoke: ['smoke-in-the-forest', 'Smoke behind a tree', 'npc', 'Looks round the tree'], jade: ['jade-in-the-forest', 'Jade behind a tree', 'npc', 'Looks round the tree'],
  'tree-face': ['tree-face', 'Face in a tree', 'npc', 'Roar'], sonya: ['sonya-prisoner', 'Sonya in chains', 'npc', 'Move in the chains'], kano: ['kano-prisoner', 'Kano in chains', 'npc', 'Move in the chains'],
  'shao-kahn': ['shao-kahn-on-his-throne', 'Shao Kahn on his throne', 'npc', 'Sits'], 'bridge-fighter': ['bridge-fighter', 'Fighter on the far bridge', 'npc', 'Fight'], 'burning-fighter': ['burning-fighter', 'Burning fighter on the far bridge', 'npc', 'Fight'],
  'bird-to-the-right': ['tomb-birds', 'Birds over the Tomb', 'npc', 'Fly to the right'], 'bird-to-the-left': ['tomb-birds', 'Birds over the Tomb', 'npc', 'Fly to the left'],
  crowd: ['arena-crowd', 'Crowd in the Arena', 'prop', 'Cheer'], 'pouring-metal': ['pouring-metal', 'Pouring metal in the Armory', 'prop', 'Pour'], 'far-cloud': ['tower-clouds', 'Clouds behind the Tower', 'scenery', 'Cloud'], 'near-cloud': ['tower-clouds', 'Clouds behind the Tower', 'scenery', 'Cloud'],
};
const actorOf = name => ACTORS[name] ?? ACTORS[name.replace(/-\d+$/, '')];
const span = (from, to, by) => Array.from({ length: Math.max(1, Math.ceil((to - from) / by)) }, (_, i) => from + i * by);

/** The pictures of a run of scenery while part of its colours turn round: only the pixels that change, one picture per step. */
function glow(runs, box) {
  const shots = runs.map(items => paint(items, box)), out = shots.map(s => Buffer.alloc(s.length));
  let any = false;
  for (let o = 0; o < shots[0].length; o += 4) {
    const first = shots[0].readUInt32LE(o);
    if (!shots.some(s => s.readUInt32LE(o) !== first)) continue;
    any = true; shots.forEach((s, i) => s.copy(out[i], o, o, o + 4));
  }
  return any ? out : null;
}
/** A picture without its see-through edges. */
function trimmed({ rgba, box }) {
  let l = box.width, t = box.height, r = -1, b = -1;
  for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) if (rgba[(y * box.width + x) * 4 + 3]) { l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); }
  if (r < 0) return null;
  const width = r - l + 1, height = b - t + 1, out = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) rgba.copy(out, y * width * 4, ((y + t) * box.width + l) * 4, ((y + t) * box.width + l + width) * 4);
  return { rgba: out, box: { left: box.left + l, top: box.top + t, width, height } };
}

/** The scene as a still back picture and layers that move by themselves, from back to front, with the camera at rest. */
function layersOf(game, stage, pieces, box, keep = () => true) {
  const everything = sceneAt(game, stage, pieces, 0, stage.start), items = everything.filter(keep), cycle = pieces.cycle, still = { ...pieces, draw: () => [] };
  const turned = cycle ? range(cycle.count).map(k => sceneAt(game, stage, still, k * cycle.ticks, stage.start).filter(keep)) : null, layers = [], done = new Set();
  let run = [], from = 0, back = null, rank = 0;        // the rank counts runs of scenery and pieces from back to front, left out or not
  const flush = () => {
    if (back === null) back = paint(run, { ...box, sky: stage.sky });
    else if (run.length) { const s = trimmed({ rgba: paint(run, box), box }); if (s) layers.push({ name: 'scenery', rank, front: run[0].front, frames: [s] }); }
    const g = turned && run.length ? glow(turned.map(t => t.slice(from, from + run.length)), box) : null;
    if (g) layers.push({ name: 'glow', rank, front: run[0].front, frames: g.map(rgba => ({ rgba, box })), steps: g.map((_, k) => [k, cycle.ticks]) });
    if (run.length) rank++;
    from += run.length; run = [];
  };
  for (const i of everything) {
    if (!i.piece) { if (run.length && run[0].front !== i.front) flush(); run.push(i); continue; }
    const p = i.piece;
    if (done.has(p)) continue;
    done.add(p); flush();
    const own = rank++;
    if (!keep(i)) continue;
    const c = cameraOf(stage, stage.order.find(o => o.list === p.list).camera, stage.start), at = t => { const [x, y] = p.at(t); return [x - c, y - stage.y]; }, zero = at(0), track = [[0, 0, 0]];
    for (let t = 1; t < pieces.ticks; t++) { const [x, y] = at(t), last = track.at(-1); if (x - zero[0] !== last[1] || y - zero[1] !== last[2]) track.push([t, x - zero[0], y - zero[1]]); }
    const frames = p.frames.map(parts => { const drawn = parts.map(s => ({ picture: s, palette: game.paletteAt(s.ownPalette ?? pieces.floorColours), ...pieceAt(p, s, ...zero), flipX: p.flipX })), b = boxOf(drawn); return { rgba: paint(drawn, b), box: b }; });
    // Steps up to the length of the scene, so that a piece starts again together with it.
    const length = p.steps.reduce((n, s) => n + s[1], 0), steps = p.steps.length > 1 ? [...Array(Math.ceil(pieces.ticks / length))].flatMap(() => p.steps) : undefined;
    if (steps) { let over = steps.reduce((n, s) => n + s[1], 0) - pieces.ticks; while (over > 0) { const s = steps.pop(); if (s[1] > over) { steps.push([s[0], s[1] - over]); over = 0; } else over -= s[1]; } }
    layers.push({ name: p.name, rank: own, piece: p, frames, steps, ...(track.length > 1 ? { track, jumps: track.slice(1).map(k => k[0]) } : {}) });
  }
  flush();
  return { items, back, layers: layers.map(l => ({ ...l, depth: l.front ? l.rank + 1 : l.rank - rank })), of: rank };
}

function writeStage({ game, index, writeBundle, classify, actors }) {
  const [id, name] = STAGES[index], stage = readStage(game, index), pieces = piecesOf(game, stage), entry = `mk2:stage:${id}`, record = `stage record ${index} (0x${stage.at.toString(16)}) in MK2.EXE`;
  const lively = pieces.ticks > 1, status = { pixels: 'proven', colours: 'proven', placement: 'proven', name: 'estimated' }, palettes = items => [...new Set(items.map(i => i.palette.name))];
  const extras = { sky: stage.sky, camera: { start: stage.start, left: stage.left, right: stage.right, y: stage.y }, floor: stage.floor };
  const home = box => ({ screen_at: [-box.left, -box.top], fighter_places: START.offsets.map((x, i) => ({ who: `Player ${i + 1}`, position: [x - box.left, stage.floor - stage.y - box.top], facing: i ? 'left' : 'right', status: 'proven', basis: START.basis })) });
  const note = (text, more = '') => `Built from ${record} the way the game does: sky colour, layers, floor, scroll speeds, places and moving pieces are read from the program. ${text} ${pieces.about}${pieces.random ? ` ${pieces.random}` : ''}${more} It was not compared with a running game. The stage name is our reading.`;
  const source = { part: 'stages', record: index, layers: stage.layers.map(l => ({ name: l.name, x: l.x, y: l.y, list: l.list, starts_in_the_middle: stage.centred.includes(l.name) })) };
  const timing = { timing: { status: 'estimated', basis: 'waits and speeds read from the program; not compared with a running game' } };

  const scene = (part, title, box, text, keep, more = {}, on = stage, living = pieces) => {
    const made = layersOf(game, on, living, box, keep), first = paint(made.items, { ...box, sky: stage.sky }), moving = made.layers.length > 0;
    writeBundle({ kind: 'stages', object: more.object ?? name, entry: more.entry ?? entry, folder: `stage.${more.folder ?? id}.${part}`, title, width: box.width, height: box.height, ticks: 60, anchor: [0, 0], images: [first], palettes: palettes(made.items),
      status: { ...status, ...(lively && moving ? { timing: 'estimated' } : {}), ...more.status }, source, note: note(text, more.note),
      ...(moving ? { scene: composedScene({ back: made.back, layers: made.layers }, lively ? pieces.ticks : 60, box, 'mk2-stage') } : {}),
      extra: { ...extras, scroll_speed: stage.order.filter(o => o.camera !== undefined).map(o => ({ what: o.kind === 'floor' ? 'floor, first row' : `list ${o.list}`, speed: stage.speed[o.camera] })), ...home(box), ...timing, ...(moving ? { composed_scene: 'scene/scene.json', loop_ticks: lively ? pieces.ticks : 60, ...(lively && !more.object ? { split: { title: `${title} (timing estimated)`, kind: 'loop' } } : {}) } : {}), ...more.extra } });
    return made;
  };

  // The whole stage: as wide as the camera can go, as high as the screen, lined up as at the start of a fight. The slow back layers end
  // inside that width, because the game never shows more of them there; they are carried on, and that part is our choice.
  const ground = stage.order.find(o => o.kind === 'floor'), from = Math.max(stage.left - stage.start, ground ? 1 - cameraOf(stage, ground.camera, stage.start) : -Infinity), to = Math.min(stage.right - stage.start + VIEW.width, ground ? 895 - cameraOf(stage, ground.camera, stage.start) : Infinity);
  const box = { left: from, top: 0, width: to - from, height: VIEW.height }, wide = widened(stage, box.left, box.left + box.width, WIDE[index]);
  const added = wide.layers.length > stage.layers.length, extra = (pieces.carriedOn ?? []);
  const wideText = `As wide as the camera can go and as high as the screen, lined up as it is when a fight starts. ${added ? 'The far layers scroll more slowly and are too short for this width, so at the sides they are carried on with mirrored copies of themselves; that part is our choice, and the game never shows it. The layers as they are in the game are separate pictures.' : 'Nothing had to be added at the sides.'}`;
  const authored = added ? { status: { arrangement: 'authored' } } : {};
  const whole = scene('00-1-whole', 'Whole stage', box, wideText, undefined, { ...authored, extra: { carried_on: wide.layers.slice(stage.layers.length).map(l => l.name) } }, wide, extra.length ? pieces.plus(extra) : pieces);
  scene('00-2-view', 'As on screen when a fight starts', { left: 0, top: 0, ...VIEW }, 'The 320 by 200 screen with the camera at its starting place, without the fighters.');
  const stops = span(stage.left, stage.right + 1, RIDE.pixels), ride = stops.map((x, i) => sceneAt(game, stage, pieces, i * RIDE.step, x));
  writeBundle({ kind: 'stages', object: name, entry, folder: `stage.${id}.00-3-ride`, title: 'Camera ride from left to right', width: VIEW.width, height: VIEW.height, ticks: RIDE.step, anchor: [0, 0], images: ride.map(i => paint(i, { ...VIEW, sky: stage.sky })), palettes: palettes(ride[0]),
    status: { ...status, timing: 'estimated' }, source, note: note('The camera moves from the left limit to the right limit, and each layer scrolls at its own speed. How fast the camera moves here is our choice.'),
    extra: { ...extras, timing: { status: 'estimated', basis: 'the camera speed is a guess; the moving pieces keep the waits read from the program' }, camera_positions: stops } });
  classify(entry, 'level', record);

  // The layers one by one, back to front, each with everything the record puts in it.
  const planes = stage.order.filter(o => o.kind === 'floor' || (o.kind === 'list' && stage.layers.some(l => l.list === o.list))), front = stage.order.findIndex(o => o.kind === 'fighters');
  planes.forEach((o, n) => {
    const items = o.kind === 'floor' ? (() => { const f = floorPicture(game, { ...o, rows: Math.min(64, Math.floor((game.files[o.file].bytes.length - o.at) / 896)) }, 0x120); return [{ picture: f.picture, palette: game.paletteAt(pieces.floorColours), x: 0, y: 0, depth: 0, order: 0 }]; })()
      : stage.layers.filter(l => l.list === o.list).flatMap(l => [...l.blocks].sort((a, b) => a.depth - b.depth || a.y - b.y || b.order - a.order).map(b => ({ ...b, x: b.x + l.x, y: b.y + l.y })));
    const b = boxOf(items), speed = stage.speed[o.camera] / stage.speed[0], infront = stage.order.indexOf(o) > front;
    writeBundle({ kind: 'stages', object: name, entry, folder: `stage.${id}.${String(n + 1).padStart(2, '0')}`, title: `Layer ${n + 1} of ${planes.length} from the back${o.kind === 'floor' ? ', the floor' : ''}${infront ? ', in front of the fighters' : ''}`, width: b.width, height: b.height, ticks: 60, anchor: [0, 0], images: [paint(items, b)], palettes: palettes(items), status, source: { ...source, layers: undefined, layer: o.kind === 'floor' ? 'floor' : stage.layers.filter(l => l.list === o.list).map(l => l.name) },
      note: `Decoded from ${record}. ${o.kind === 'floor' ? 'The floor is one raw picture, 896 pixels wide. The game shifts every row a little more than the one above it when the camera leaves the middle, so the floor seems to lie flat.' : `${items.length} tiles placed and coloured as the record says.`} ${speed ? `It scrolls at ${Math.round(speed * 1000) / 10}% of the speed of the plane the fighters stand on.` : 'It does not scroll.'} The stage name is our reading.`, extra: { scroll_speed: speed } });
  });

  // People and moving things as assets of their own, with their place in the whole picture.
  const place = (b, order) => ({ stage: entry, position: [b.left - box.left + Math.round(b.width / 2), b.top - box.top + b.height], order, of: whole.of, status: 'proven', basis: `read from ${record}: the place in the picture of the whole stage as it is lined up when a fight starts, given for the middle of the bottom edge` });
  for (const layer of whole.layers.filter(l => l.piece && !l.piece.carriedOn)) {
    const p = layer.piece, [actor, object, category, title] = actorOf(p.name), own = boxOf(layer.frames.map(f => ({ x: f.box.left, y: f.box.top, picture: f.box })));
    actors.add({ actor, object, category, title, piece: p, own, frames: layer.frames, home: { ...place(own, layer.rank), which: p.name.replace(/-/g, ' ') }, record, palettes: [...new Set(p.frames.flat().map(s => game.paletteAt(s.ownPalette ?? pieces.floorColours).name))], pictures: p.frames.flat() });
  }
  if (!pieces.pieces.some(p => p.person)) return;
  scene('00', 'Whole stage without its people', box, `${wideText} Its people are left out. The game never shows it like this: leaving them out is our choice, and every other piece stands where the game has it.`, i => !i.piece?.person,
    { entry: `${entry}-empty`, object: `${name}, empty`, folder: `${id}-empty`, status: { arrangement: 'authored' }, extra: { same_places_as: entry, people: [...new Set(pieces.pieces.filter(p => p.person).map(p => `mk2:${actorOf(p.name)[0]}`))] } }, wide, extra.length ? pieces.plus(extra) : pieces);
  classify(`${entry}-empty`, 'level', record);
}

/** Collects the people and things of all stages, so that one that stands in several places is one asset with several homes. */
function actorBook({ writeBundle, classify, shown }) {
  const book = new Map();
  return {
    add(a) { const key = `${a.actor}|${a.title}|${a.pictures.map(p => p.offset)}`; if (book.has(key)) book.get(key).homes.push(a.home); else book.set(key, { ...a, homes: [a.home] }); },
    write() {
      const count = new Map();
      for (const a of book.values()) {
        const n = count.get(a.actor) ?? 0; count.set(a.actor, n + 1);
        const { own, piece: p } = a, sized = a.frames.map(f => { const out = Buffer.alloc(own.width * own.height * 4); for (let y = 0; y < f.box.height; y++) f.rgba.copy(out, ((y + f.box.top - own.top) * own.width + f.box.left - own.left) * 4, y * f.box.width * 4, (y + 1) * f.box.width * 4); return out; });
        const steps = p.steps, moving = steps.length > 1;
        a.pictures.forEach(s => shown.add(s.offset));
        writeBundle({ kind: 'sprites', object: a.object, entry: `mk2:${a.actor}`, folder: `${a.actor}.${String(n).padStart(3, '0')}`, title: a.title, width: own.width, height: own.height, ticks: steps.map(s => s[1] === 1 ? 60 : s[1]), anchor: [Math.round(own.width / 2), own.height], images: steps.map(s => sized[s[0]]), palettes: a.palettes,
          loop: moving ? { enabled: true, verified: true, start: 0 } : undefined, status: { pixels: 'proven', colours: 'proven', placement: 'proven', ...(moving ? { order: 'proven', timing: 'estimated' } : {}), name: 'estimated' }, source: { part: 'sprites', pictures: a.pictures.map(s => s.name) },
          note: `Taken from ${a.record}, where its set-up routine places it.${p.at(0).join() !== p.at(40).join() ? ' In the game it also moves about; the stage shows that, and here it stays in place.' : ''} The name is our reading of the picture.`,
          extra: { homes: a.homes, anchor_meaning: 'the middle of the bottom edge, chosen by us so that it can stand on a floor', position: { placement_offset: [0, 0], status: { origin: 'estimated' } }, ...(moving ? { timing: { status: 'estimated', basis: 'waits read from the game code; not compared with a running game', ticks_per_frame: steps[0][1] } } : {}) } });
        classify(`mk2:${a.actor}`, a.category, `scenery of ${a.record}`);
      }
    },
  };
}
module.exports = { STAGES, writeStage, actorBook, layersOf, trimmed, stepAt };
