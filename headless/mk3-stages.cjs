'use strict';
/**
 * The eleven fighting stages of MK3, drawn the way the program does it. The numbers below are constants in the code of each stage
 * (setup table 0xba59c, drawing table 0xba64c, things behind the fighters 0xba5f4, things in front of them 0xba620).
 *
 * Everything is in screen pixels. A layer at [picture, divisor, x, y] is drawn at x - camera * 100 / divisor and
 * its bottom edge stands `y` below the top of the floor. Divisor 0 does not move and stands at x, y of the screen. The last layer is the background and is drawn first, then the others in turn.
 * Each row of the floor is shifted further than the one above it, which makes the floor look flat.
 *
 * `roles` says for each layer how it may be used in a picture wider than the screen: a "single" thing stands there once, a "fill" (sky, far
 * city) and a "structure" (walls, fences) may be carried on to the sides. `carry` gives the pixels at the left and right end of a layer that
 * are mirrored for that, and how many ragged pixels at each end are left out; they are chosen so that no single thing is in them. This part is ours, the program never shows it.
 */
const { composedScene } = require('./mk1-stage-export.cjs');
const { fighterPlaces } = require('./mk3-moves.cjs');
const VIEW = { width: 320, height: 200 }, LIMITS = 0xbf760, WORLD_TO_SCREEN = 0.8, HZ = 60;
const run = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const lcm = (a, b) => { const g = (x, y) => (y ? g(y, x % y) : x); return (a / g(a, b)) * b; };

const STAGES = [
  { id: 'subway', name: 'The Subway', floor: 352, at: [-100, 140], layers: [[351, 100, -10, -130], [356, 100, -10, 1], [354, 200, 0, -25]], alternative: { picture: 355, layer: 1, title: 'Dark wall', note: 'The program turns three of the five lamps off and on again at random moments.', steps: [[0, 130], [1, 14], [0, 70], [1, 28], [0, 22], [1, 11], [0, 85]] },
    rails: { picture: 353, dy: [5, 20], always: [228, 582], lit: [52, 408, 758], title: 'Light of the lamps on the rails' }, train: { picture: 357, y: -24, speed: 6 }, own: [{ picture: 483, title: 'Earth between two stages', note: 'The subway loads it; it belongs to the change of the stage after an uppercut. We found no code that draws it.' }], roles: ['structure', 'structure', 'fill'], carry: { 2: [120, 100] } },
  { id: 'street', name: 'The Street', floor: 334, at: [-100, 160], layers: [[339, 1000000, 73, -115], [336, 150, -4, -30], [338, 125, -10, -18], [337, 100, -15, 7], [335, 0, 0, -25]], moving: { 0: { frames: run(339, 350), ticks: 6, title: 'Light in the sky' } }, roles: ['single', 'structure', 'structure', 'structure', 'fill'], carry: { 1: [104, 104, 4, 4], 2: [96, 96, 8, 8], 4: [60, 60] } },
  { id: 'bank', name: 'The Bank', floor: 372, at: [-60, 170], layers: [[371, 100, -4, 5], [370, 0, 0, 40]], roles: ['structure', 'fill'], carry: { 1: [100, 60] } },
  { id: 'rooftop', name: 'The Rooftop', floor: 372, at: [0, 161], layers: [[309, 350, 103, -57], [317, 350, 166, -109], [331, 350, 50, -10], [330, 160, 250, -20], [329, 100, -2, 52], [332, 0, 0, -28]], moving: { 0: { frames: run(309, 316), ticks: 6, title: 'Moving light 1' }, 1: { frames: run(317, 328), ticks: 6, title: 'Moving light 2' } }, own: [{ picture: 333, title: 'Drawing sheet of the city', note: 'It holds the buildings and the sky of the Rooftop on one sheet. We found no code that shows it.' }], roles: ['single', 'single', 'single', 'single', 'structure', 'fill'], carry: { 5: [320, 320] } },
  { id: 'balcony', name: 'The Balcony', floor: 363, at: [-120, 138], layers: [[359, 400, 120, -52], [358, 200, 165, -15], [362, 144, 0, 0], [361, 100, -20, 69], [360, 0, -20, -21]], extras: [{ frames: run(364, 369), ticks: 4, title: 'Torch', layer: 3, places: [[154, 75], [620, 75]] }], roles: ['single', 'single', 'structure', 'single', 'fill'], carry: { 2: [60, 60, 6, 6], 4: [40, 40] } },
  { id: 'bridge', name: 'The Bridge', floor: 482, at: [-30, 162], layers: [[480, 300, 0, -40], [479, 100, -4, 2], [481, 0, 10, -14]], roles: ['single', 'structure', 'fill'], carry: { 0: [148, 0], 2: [0, 60] } },
  { id: 'soul-chamber', name: 'The Soul Chamber', floor: 539, at: [-10, 168], layers: [[537, 250, 10, -15], [540, 200, 249, -26], [536, 200, -290, -10], [535, 150, -180, -10], [534, 100, -5, 3], [538, 500, -10, -26]], moving: { 1: { frames: run(540, 551), ticks: 4, title: 'Green light' } }, roles: ['single', 'single', 'structure', 'structure', 'structure', 'fill'], carry: { 0: [100, 100], 5: [214, 214] } },
  { id: 'tower', name: 'Shao Kahn\'s Tower', floor: 409, at: [-70, 145], layers: [[404, 450, -50, 0], [406, 220, 0, 0], [408, 180, 80, 0], [407, 150, -50, 0], [403, 0, -50, -15]], posts: { picture: 405, y: -50, count: 3, first: 0, step: 370, front: false, title: 'Rope' }, shaft: { pictures: [410, 411] }, fall: { depth: 2197, speed: 19, floors: [[411, 6], [410, 1]], spikes: { object: 'pole.163', count: 28, step: 12, up: 30 }, title: 'Fall through the floors onto the spikes', note: 'In the finishing move of this stage the fighter breaks through six floors and lands on 28 spikes.' }, roles: ['structure', 'structure', 'single', 'structure', 'single'], carry: { 0: [190, 190, 3, 3], 1: [180, 180], 3: [180, 180], 4: [90, 90] } },
  { id: 'temple', name: 'The Temple', floor: 402, at: [-20, 160], layers: [[400, 220, -85, -14], [399, 120, 97, -10], [398, 100, -4, 5], [397, 350, 0, -20]], extras: [{ frames: run(385, 390), ticks: 4, title: 'Candles 1', layer: 1, places: [[-2, -44], [118, -44]] }, { frames: run(391, 396), ticks: 4, title: 'Candles 2', layer: 1, places: [[485, -38], [605, -38]] }],
    posts: { picture: 401, count: 10, first: -50, step: 125, front: true, title: 'Candle post in front', flame: { frames: run(381, 384), ticks: 7, dx: -1, dy: -38, title: 'Flame of the posts' } }, roles: ['structure', 'single', 'structure', 'single'], carry: { 0: [125, 125, 21, 21], 3: [30, 30] } },
  { id: 'graveyard', name: 'The Graveyard', floor: 418, at: [-30, 169], layers: [[419, 999999, 30, -90], [416, 260, 60, -20], [415, 200, 100, -20], [414, 130, 100, -20], [413, 120, 100, 0], [412, 100, -10, 15], [417, 0, 0, -35]], moving: { 0: { frames: run(419, 446), ticks: 5, title: 'Lightning at the moon', rest: 32 } }, roles: ['single', 'structure', 'structure', 'structure', 'structure', 'structure', 'fill'], carry: { 1: [60, 90], 2: [30, 60], 3: [110, 80], 4: [120, 60], 6: [110, 320] } },
  { id: 'pit', name: 'The Pit 3', floor: null, at: [0, 170], layers: [[376, 400, 190, -60], [374, 200, 0, 50], [375, 200, 470, 50], [373, 100, -15, 420], [377, 1200, -10, 200]], shaft: { pictures: [378, 379, 380] }, fall: { depth: 2108, speed: 16, walls: [[378, 13, 475, 285], [378, 13, 475, 556], [379, 22, 590, -20], [380, 22, 590, 843]], blades: { object: 'pit-blades.162', count: 3, step: 102 }, title: 'Fall down the shaft onto the blades', note: 'In the finishing move of this stage the fighter falls down the shaft onto three spinning blades.' }, roles: ['single', 'structure', 'structure', 'single', 'fill'], carry: { 1: [53, 0, 42, 0], 2: [0, 53, 0, 14], 4: [40, 0, 20, 0] } },
];
const CHANGES = { subway: 'street', bank: 'rooftop', 'soul-chamber': 'balcony' };

/** All frames of a moving layer, one entry per change: [number of the picture, ticks]. */
const stepsOf = m => m.steps ?? [...m.frames.map((_, i) => [i, m.ticks]), ...(m.rest ? [[0, m.rest * m.ticks]] : [])];
const lengthOf = m => stepsOf(m).reduce((n, s) => n + s[1], 0);
const frameAt = (m, t) => { let left = t % lengthOf(m); for (const [i, ticks] of stepsOf(m)) { if (left < ticks) return m.frames[i]; left -= ticks; } return m.frames[0]; };

const ROLES = { single: 'stands there once and is never repeated', fill: 'sky or far view, may be carried on to the sides', structure: 'walls, floors and fences, ends that the camera never shows may be carried on' };
/** The finishing moves darken every colour group except those of the two fighters: parts of 128, one step for two ticks (0x941c5, list 0x7b371). */
const DARK = { steps: [120, 112, 104, 96, 88, 80, 72], of: 128, ticks: 2 };

/** The pictures of a stage from back to front for one camera place: [{record, x, y, floor, name, moving}]. */
function layout(stage, record, camera, { tick = 0, still = false, train = null, dark = false } = {}) {
  const out = [], [floorX, floorY] = stage.at, places = [], n = stage.layers.length;
  const put = (number, x, y, extra) => out.push({ number, x, y, ...extra });
  for (const i of [n - 1, ...run(0, n - 2)]) {
    const [picture, divisor, x, y] = stage.layers[i], flicker = stage.alternative?.layer === i && !still && !dark ? { frames: [picture, stage.alternative.picture], steps: stage.alternative.steps, title: 'Lamps that go off and on' } : undefined;
    const move = stage.moving?.[i] ?? flicker, number = dark && stage.alternative?.layer === i ? stage.alternative.picture : move && !still ? frameAt(move, tick) : picture;
    const at = [divisor ? x - Math.trunc((camera * 100) / divisor) : x, divisor ? floorY - record(picture).height + y : y];
    places[i] = at;
    if (!(still && move)) put(number, at[0], at[1], { layer: i, moving: move, name: `layer-${i}` });
    if (train !== null && i === n - 1) put(stage.train.picture, train, floorY - record(stage.train.picture).height + stage.train.y, { name: 'train' });
  }
  let shear = 0;
  if (stage.floor !== null) {
    const f = record(stage.floor), x = floorX - camera;
    shear = Math.trunc((160 - x - Math.trunc(f.width / 2)) / 2);
    out.push({ number: stage.floor, x, y: floorY, floor: true, name: 'floor' });
  }
  if (stage.rails) {
    const { picture, dy, always, lit } = stage.rails, move = { frames: [picture, null], steps: stage.alternative.steps, title: stage.rails.title };
    for (const x of [...always, ...lit]) for (const [k, d] of dy.entries()) {
      const flickers = lit.includes(x) && !still;
      if (!(dark && lit.includes(x))) put(flickers ? frameAt(move, tick) : picture, x - camera, floorY + d, { name: `rail-${x}-${k}`, ...(flickers ? { moving: move } : {}) });
    }
  }
  if (!still) for (const [k, e] of (stage.extras ?? []).entries()) for (const [j, [dx, dy]] of e.places.entries()) put(frameAt(e, tick), places[e.layer][0] + dx, places[e.layer][1] + dy, { moving: e, name: `extra-${k}-${j}` });
  if (stage.posts) {
    const p = stage.posts, r = record(p.picture), y = p.y ?? floorY + record(stage.floor).height - r.height;
    for (let i = 0; i < p.count; i++) {
      const x = p.first + p.step * i - camera - shear;
      put(p.picture, x, y, { front: p.front, name: `post-${i}` });
      if (p.flame && !still) put(frameAt(p.flame, tick), x + p.flame.dx, y + p.flame.dy, { front: p.front, moving: p.flame, name: `flame-${i}` });
    }
  }
  return out;
}

/** Carries layers on to the sides of a wide box with mirrored pieces of their own ends. Returns the pieces and the numbers of the layers. */
function carryOn(stage, items, record, box) {
  const out = [], layers = new Set(), right = box.left + box.width;
  for (const it of items) {
    const [l, r, from = 0, to = 0] = stage.carry?.[it.layer] ?? [0, 0], w = l || r ? record(it.number).width : 0, piece = (x, crop, flip, side) => { out.push({ number: it.number, x, y: it.y, crop, flip, name: `${it.name}-${side}`, ours: true }); layers.add(it.layer); };
    out.push(it);
    if (l) for (let x = it.x + from - l, flip = true; x + l > box.left; x -= l, flip = !flip) piece(x, [from, from + l], flip, 'left');
    if (r) for (let x = it.x + w - to, flip = true; x < right; x += r, flip = !flip) piece(x, [w - to - r, w - to], flip, 'right');
  }
  return { items: out, layers: [...layers].sort((a, b) => a - b) };
}

/** The program keeps colour 0 of a stage black; the pictures store a flat green or grey there. */
const blackSky = palette => { const out = Buffer.from(palette); out.fill(0, 0, 3); return out; };

/** Draws a layout. The box is the part of the plane that is shown; colour 0 of the stage colours is the sky behind everything. */
function drawLayout(items, record, palette, box, sky = true) {
  const { left = 0, top = 0, width, height } = box, out = Buffer.alloc(width * height * 4);
  if (sky) for (let i = 0; i < width * height; i++) { palette.copy(out, i * 4, 0, 3); out[i * 4 + 3] = 255; }
  for (const it of items) {
    if (it.number === null) continue;
    const r = it.picture ?? record(it.number);
    if (r.rgba) {                                                                                     // a finished picture, for example the blades
      for (let y = Math.max(0, top - it.y); y < r.height && it.y + y < top + height; y++) for (let x = Math.max(0, left - it.x); x < r.width && it.x + x < left + width; x++) { const p = (y * r.width + x) * 4; if (r.rgba[p + 3]) r.rgba.copy(out, ((it.y + y - top) * width + it.x + x - left) * 4, p, p + 4); }
      continue;
    }
    const [c0, c1] = it.crop ?? [0, r.width], wide = c1 - c0;
    for (let y = Math.max(0, top - it.y); y < r.height && it.y + y < top + height; y++) {
      if (it.floor) {                                                                                 // the program copies a whole row without looking where the picture ends
        const from = y * r.width - it.x + Math.trunc(((160 - it.x - Math.trunc(r.width / 2)) * y) / (2 * r.height)) + left;
        for (let x = 0; x < width; x++) { const v = r.indices[from + x], to = ((it.y + y - top) * width + x) * 4; if (v !== undefined) { palette.copy(out, to, v * 3, v * 3 + 3); out[to + 3] = 255; } }
        continue;
      }
      const x0 = it.x - left;
      for (let x = Math.max(0, -x0); x < wide && x0 + x < width; x++) {
        const p = y * r.width + c0 + (it.flip ? wide - 1 - x : x);
        if (r.opaqueMask && !r.opaqueMask[p]) continue;
        const to = ((it.y + y - top) * width + x0 + x) * 4;
        palette.copy(out, to, r.indices[p] * 3, r.indices[p] * 3 + 3); out[to + 3] = 255;
      }
    }
  }
  return out;
}

/** A layered scene: still pictures that follow each other become one layer, everything that moves is a layer of its own. */
function sceneOf(items, record, palette, box, ticks) {
  const groups = [], sorted = [...items.filter(i => !i.front), ...items.filter(i => i.front)];
  for (const i of sorted) {
    const last = groups.at(-1);
    if (i.moving || i.track) groups.push({ mover: i, front: i.front });
    else if (last?.still && !last.front === !i.front) last.still.push(i);
    else groups.push({ still: [i], front: i.front });
  }
  const back = groups[0]?.still && !groups[0].front ? groups.shift().still : [], layers = [];
  for (const { mover: m, still, front } of groups) {
    if (still) {
      const x0 = Math.max(box.left, Math.min(...still.map(i => (i.floor ? box.left : i.x)))), x1 = Math.min(box.left + box.width, Math.max(...still.map(i => (i.floor ? box.left + box.width : i.x + (i.crop ? i.crop[1] - i.crop[0] : record(i.number).width))))), y0 = Math.max(box.top, Math.min(...still.map(i => i.y))), y1 = Math.min(box.top + box.height, Math.max(...still.map(i => i.y + record(i.number).height)));
      if (x1 <= x0 || y1 <= y0) continue;
      const own = { left: x0, top: y0, width: x1 - x0, height: y1 - y0 };
      layers.push({ name: still.length === 1 ? still[0].name : `${still[0].name}-to-${still.at(-1).name}`, front, frames: [{ rgba: drawLayout(still, record, palette, own, false), box: own }] });
      continue;
    }
    const frames = (m.moving?.frames ?? [m.number]).map(n => { const r = n === null ? { width: 1, height: 1 } : record(n), own = { left: m.x, top: m.y, width: r.width, height: r.height }; return { rgba: drawLayout([{ number: n, x: m.x, y: m.y }], record, palette, own, false), box: own }; });
    if (!m.track && frames.every(f => f.box.left >= box.left + box.width || f.box.left + f.box.width <= box.left)) continue;
    layers.push({ name: m.name, front, frames, ...(m.moving ? { steps: Array.from({ length: ticks / lengthOf(m.moving) }, () => stepsOf(m.moving)).flat() } : {}), ...(m.track ? { track: m.track } : {}) });
  }
  return { first: drawLayout(sorted.filter(i => !i.track), record, palette, box), ...composedScene({ back: drawLayout(back, record, palette, box), layers }, ticks, box, 'mk3-stage') };
}

/** Darkens a drawn picture the way the program does it with the colours: each part times `share` / 128. */
const darken = (rgba, share) => { const out = Buffer.from(rgba); for (let i = 0; i < out.length; i += 4) for (let k = 0; k < 3; k++) out[i + k] = (((out[i + k] >> 2) * share) >> 7) * 255 / 63; return out; };

/** What a page needs to scroll a stage as the game does, and what is known about each layer. In drawing order. */
function cameraFacts(stage, record, right) {
  const n = stage.layers.length, folder = part => `stage.${stage.id}.${part}`, still = picture => [{ folder: folder(`layer-${picture}`), frame: 0, ticks: 60 }], movers = [...Object.values(stage.moving ?? {}), ...(stage.extras ?? []), ...(stage.posts?.flame ? [stage.posts.flame] : [])];
  const film = m => stepsOf(m).map((s, k) => ({ folder: folder(`moving-${movers.indexOf(m)}`), frame: k, ticks: s[1] })), out = [], base = [];
  for (const i of [n - 1, ...run(0, n - 2)]) {
    const [picture, divisor, x, y] = stage.layers[i], r = record(picture), top = divisor ? stage.at[1] - r.height + y : y, speed = divisor ? 100 / divisor : 0, end = x - (divisor ? Math.trunc((right * 100) / divisor) : 0), move = stage.moving?.[i], dark = stage.alternative?.layer === i ? stage.alternative : null;
    base[i] = { x, y: top, divisor };
    out.push({ layer: i, picture, role: stage.roles[i], role_status: 'authored', x, y: top, divisor, scroll_speed: speed, seen: [Math.max(0, -x), Math.min(r.width, 320 - end)], carried_on_in_whole_stage: !!stage.carry?.[i], images: move ? film(move) : dark ? dark.steps.map(([k, ticks]) => ({ ...still(k ? dark.picture : picture)[0], ticks })) : still(picture) });
  }
  if (stage.floor !== null) out.push({ layer: 'floor', picture: stage.floor, role: 'structure', role_status: 'authored', x: stage.at[0], y: stage.at[1], divisor: 100, scroll_speed: 1, floor: { width: record(stage.floor).width, height: record(stage.floor).height }, images: still(stage.floor) });
  if (stage.rails) for (const x of [...stage.rails.always, ...stage.rails.lit]) for (const d of stage.rails.dy) out.push({ layer: 'light on the rails', picture: stage.rails.picture, role: 'single', x, y: stage.at[1] + d, divisor: 100, scroll_speed: 1, images: stage.rails.always.includes(x) ? still(stage.rails.picture) : stage.alternative.steps.map(([k, ticks]) => (k ? { ticks } : { ...still(stage.rails.picture)[0], ticks })) });
  for (const e of stage.extras ?? []) for (const [dx, dy] of e.places) out.push({ layer: e.title, on_layer: e.layer, picture: e.frames[0], role: 'single', x: base[e.layer].x + dx, y: base[e.layer].y + dy, divisor: base[e.layer].divisor, images: film(e) });
  if (stage.posts) { const p = stage.posts, y = p.y ?? stage.at[1] + record(stage.floor).height - record(p.picture).height; for (let i = 0; i < p.count; i++) { const at = { role: 'single', x: p.first + p.step * i, divisor: 100, follows_floor_edge: true, in_front_of_fighters: p.front }; out.push({ layer: p.title, picture: p.picture, ...at, y, images: still(p.picture) }); if (p.flame) out.push({ layer: p.flame.title, picture: p.flame.frames[0], ...at, x: at.x + p.flame.dx, y: y + p.flame.dy, images: film(p.flame) }); } }
  return { roles: ROLES, layers: out, drawing_order: 'the list of layers, from the back to the front' };
}

/** The fall in the finishing move of the Pit and the Tower: a tall picture and the fall itself. The camera speed and the places of the pictures are read from the program. */
function writeFall({ stage, record, palette, write, objects, startCamera, right }) {
  const f = stage.fall, thing = objects.get((f.blades ?? f.spikes).object);
  if (!thing) return;
  const p = f.blades ?? f.spikes, center = f.floors ? 160 : startCamera + 160, first = Math.round(center - (p.step * (p.count - 1)) / 2 - thing.width / 2), bottom = f.depth - (p.up ?? 0) - thing.height;
  const scene = (camera, tick) => [...(f.floors ? [] : layout(stage, record, 0)), ...(f.floors ?? []).reduce((l, [n, count]) => { for (let i = 0; i < count; i++) { l.list.push({ number: n, x: 0, y: l.y }); l.y += record(n).height; } return l; }, { list: [], y: 0 }).list,
    ...(f.walls ?? []).flatMap(([n, count, y, x]) => run(0, count - 1).map(i => ({ number: n, x, y: y + i * record(n).height }))),
    ...run(0, p.count - 1).map(i => ({ number: -1, picture: { width: thing.width, height: thing.height, rgba: thing.images[(Math.trunc(tick / thing.wait) + i) % thing.images.length] }, x: first + i * p.step, y: bottom }))].map(i => (i.layer !== undefined && stage.layers[i.layer][1] !== 100 && !f.floors ? { ...i, x: i.x - (stage.layers[i.layer][1] ? Math.trunc((camera * 100) / stage.layers[i.layer][1]) : 0) + camera } : i));
  const camera = f.floors ? 0 : startCamera, pictures = [...stage.shaft.pictures], end = f.depth - 200, ticks = 2, down = Math.ceil(end / ((f.speed * ticks * 200) / 256)), frames = [...run(0, down).map(i => Math.min(end, Math.trunc((i * f.speed * ticks * 200) / 256))), ...run(1, 45).map(() => end)];
  const note = `${f.note} The pictures, their places and the speed of ${f.speed} are read from the program, also the colours and the number of ${f.blades ? 'blades' : 'spikes'}. The exact place of the ${f.blades ? 'blades' : 'spikes'} is estimated: in the game it depends on where the fighter falls.`, status = { placement: 'estimated', files: pictures };
  write('09-fall', f.title, frames.map((top, i) => drawLayout(scene(camera, i * ticks), record, palette, { left: camera, top, width: 320, height: 200 })), VIEW, ticks, { ...status, note: `${note} The fighter is left out.`, extra: { camera_speed: f.speed, vertical_scale: 200 / 256 } });
  const box = f.floors ? { left: 0, top: 0, width: 320, height: f.depth } : { left: 0, top: 0, width: right + 320, height: f.depth };
  write('10-shaft', f.floors ? 'All floors in one tall picture' : 'The whole shaft in one tall picture', [drawLayout(f.floors ? scene(camera, 0) : carryOn(stage, scene(camera, 0), record, box).items, record, palette, box)], box, 60, { ...status, arrangement: 'authored', note: `${note} The game never shows all of it at once.${f.floors ? '' : ' At the top the far walls were carried on at the sides with mirrored pieces.'}` });
}

/** The views that fighters can be put into. */
const FULL_VIEWS = /^\d+-(whole|start)/;
function writeStages({ game, writeBundle, classify, used, objects = new Map() }) {
  const record = n => { used.add(n); return game.record(n); };
  STAGES.forEach((stage, index) => {
    const entry = `mk3:stage:${stage.id}`, object = stage.name, solid = stage.layers.at(-1)[0], palette = blackSky(record(stage.floor ?? solid).palette), name = `DATA.MK3 record ${stage.floor ?? solid}`;
    const right = Math.floor(game.u16(LIMITS + 4 * index) * WORLD_TO_SCREEN), start = Math.trunc((record(stage.floor ?? stage.layers[0][0]).width - 320) / 2), startCamera = stage.floor === null ? Math.trunc((record(373).width - 320) / 2) : start;
    const movers = [...Object.values(stage.moving ?? {}), ...(stage.extras ?? []), ...(stage.posts?.flame ? [stage.posts.flame] : []), ...(stage.alternative ? [{ frames: [0, 1], steps: stage.alternative.steps }] : [])], loop = movers.map(lengthOf).reduce(lcm, 1), pictures = [stage.floor, ...stage.layers.map(l => l[0])].filter(x => x !== null);
    const facts = { camera: { start: startCamera, left: 0, right, unit: 'screen pixels', status: stage.floor === null ? 'estimated' : 'proven' }, floor_line: stage.at[1], ...cameraFacts(stage, record, right), ...(CHANGES[stage.id] ? { uppercut_leads_to: `mk3:stage:${CHANGES[stage.id]}` } : {}) };
    const write = (part, title, images, box, ticks, { loops, order = 'proven', placement = 'proven', colours = 'proven', note = '', arrangement, extra = {}, scene, target = entry, own = object, files = pictures, folder } = {}) => writeBundle({ kind: 'stages', object: own, entry: target, folder: folder ?? `stage.${stage.id}.${part}`, title, images, width: box.width, height: box.height, ticks, anchor: [0, 0], palettes: [name], loop: loops ? { enabled: true, verified: true, start: 0 } : undefined, scene,
      status: { pixels: 'proven', order, colours, ...(arrangement ? { arrangement } : {}), ...(images.length > 1 || extra.composed_scene ? { timing: 'estimated' } : {}), placement, name: 'estimated' }, source: { part: 'stages', file: 'DATA.MK3', pictures: files },
      note: `Built from DATA.MK3 with the places, scroll speeds and drawing order that the program uses for this stage. ${note} It was not compared with a running game. The name of the stage is the one players use; the file has no names.`, extra: { ...facts, ...(FULL_VIEWS.test(part) ? { fighter_places: fighterPlaces(game, index, /whole/.test(part) ? -startCamera : 0) } : {}), ...extra } });
    const view = { left: 0, top: 0, ...VIEW }, at = (camera, options) => drawLayout(layout(stage, record, camera, options), record, palette, view);

    // the start view, with everything that moves as a separate layer
    const items = layout(stage, record, startCamera), alive = movers.length > 0, living = (layers, box, ticks) => ({ ...sceneOf(layers, record, palette, box, ticks) }), scened = ticks => ({ composed_scene: 'scene/scene.json', loop_ticks: ticks });
    const chance = stage.alternative ? ' The moments when the lamps go off are random in the game; the ones here are ours.' : '', movingNote = `The moving pieces are separate layers with the waits read from the program.${chance}`;
    if (alive || stage.posts) { const { first, ...scene } = living(items, view, alive ? loop : 60); write('03-start', 'Start view', [first], VIEW, 60, { scene, order: chance ? 'estimated' : 'proven', note: alive ? movingNote : 'Nothing moves in this view.', extra: scened(alive ? loop : 60) }); }
    else write('03-start', 'Start view', [at(startCamera)], VIEW, 60, { note: 'Nothing moves in this view.' });
    if (alive || stage.posts) write('04-start-still', 'Start view without the moving pieces', [drawLayout(layout(stage, record, startCamera, { still: true }).filter(i => !i.front), record, palette, view)], VIEW, 60, { note: 'The moving pieces and the things in front of the fighters are left out.' });

    // the whole stage at the start place of the camera, as wide as the camera can go; layers that are too short are carried on
    const wide = { left: -startCamera, top: 0, width: right + 320, height: 200 }, trainOver = box => ({ ticks: Math.ceil((box.width + record(stage.train.picture).width) / stage.train.speed), from: box.left - record(stage.train.picture).width });
    /** Puts the train behind the wall, from the left to the right side of the box; `wait` ticks after the start. */
    const withTrain = (list, box, ticks, wait) => { const t = stage.train, { ticks: way, from } = trainOver(box), n = list.findIndex(i => i.layer !== undefined && i.layer !== stage.layers.length - 1), train = { number: t.picture, x: from, y: stage.at[1] - record(t.picture).height + t.y, name: 'train', track: [[0, 0, 0], ...(wait ? [[wait, 0, 0]] : []), [wait + way, way * t.speed, 0], ...(wait + way < ticks ? [[ticks, way * t.speed, 0]] : [])] }; return [...list.slice(0, n), train, ...list.slice(n)]; };
    const whole = carryOn(stage, items, record, wide), stillWhole = carryOn(stage, layout(stage, record, startCamera, { still: true }).filter(i => !i.front), record, wide), ours = whole.layers.map(i => `layer ${i + 1}`).join(', ');
    const wideNote = `As wide as the camera can go. The layers stand as they do when the round starts; in the game they scroll at different speeds, so no single picture is right everywhere, and the view "Move the camera" on the page is the exact one. ${ours ? `Ours: ${ours} of this stage ${whole.layers.length > 1 ? 'are' : 'is'} too short for this width and ${whole.layers.length > 1 ? 'were' : 'was'} carried on at the sides with mirrored pieces of ${whole.layers.length > 1 ? 'their' : 'its'} own ends. ` : ''}Things that exist once, such as a moon or a building, stand there once.`, wideExtra = { added_by_us: whole.layers.map(i => ({ layer: i, how: 'mirrored pieces of its own ends', pixels: stage.carry[i] })), screen_at: [startCamera, 0] };
    const wideStatus = { placement: 'estimated', arrangement: 'authored' };
    if (alive) {
      const ticks = loop, { first, ...scene } = living(stage.train ? withTrain(whole.items, wide, ticks, ticks - trainOver(wide).ticks) : whole.items, wide, ticks);
      write('01-whole', 'Whole stage, moving', [first], wide, 60, { ...wideStatus, scene, order: chance ? 'estimated' : 'proven', note: `${wideNote} ${movingNote}${stage.train ? ' The train passes here once in every round of the loop; in the game it only comes in the finishing move of this stage.' : ''}`, extra: { ...wideExtra, ...scened(ticks) } });
    }
    write('02-whole-still', alive ? 'Whole stage without the moving pieces' : 'Whole stage', [drawLayout((alive ? stillWhole : whole).items, record, palette, wide)], wide, 60, { ...wideStatus, note: `${wideNote}${alive ? ' The moving pieces and the things in front of the fighters are left out.' : ' We found nothing that moves on this stage.'}`, extra: wideExtra });

    // a ride from the left end to the right end; the speed is ours
    const stops = run(0, Math.floor(right / 4)).map(i => i * 4);
    write('05-ride', 'Camera ride from left to right', stops.map((c, i) => at(c, { tick: i * 2 })), VIEW, 2, { order: 'estimated', note: 'The ride and its speed (2 pixels each tick) are ours, to show the scroll speeds of the layers.' });
    if (stage.alternative) { layout(stage, record, 0, { dark: true }); write('06-dark', `Start view, ${stage.alternative.title.toLowerCase()}`, [at(startCamera, { dark: true })], VIEW, 60, { note: stage.alternative.note, files: [stage.alternative.picture] }); }
    if (stage.train) {
      const once = trainOver(view).ticks, ticks = loop * Math.ceil(once / loop), { first, ...scene } = living(withTrain(items, view, ticks, 60), view, ticks);
      write('07-train', 'Start view with the train passing', [first], VIEW, 60, { scene, order: 'estimated', note: `The train moves 6 pixels each step, read from the program. In the game it comes only in the finishing move of this stage; the wait before it and the repeating are ours.${chance}`, files: [stage.train.picture], extra: scened(ticks) });
    }
    // the darkening during a finishing move goes over everything, also over the pieces that move
    const darkFrames = [...run(0, 7).map(i => [i, DARK.of]), ...DARK.steps.map((v, i) => [8 + i, v]), ...run(15, 15 + 40).map(i => [i, DARK.steps.at(-1)])];
    write('08-finisher', 'Start view going dark for a finishing move', darkFrames.map(([i, share]) => { const im = at(startCamera, { tick: i * DARK.ticks }); return share === DARK.of ? im : darken(im, share); }), VIEW, DARK.ticks, { order: chance ? 'estimated' : 'proven', note: `The program darkens all colours except those of the two fighters in seven steps to 56%. ${alive ? 'The moving pieces keep moving meanwhile. ' : ''}The length before and after the change is ours.`, extra: { colour_change: { what: 'all colours except the first two colour groups of both fighters', steps: DARK.steps, of: DARK.of, ticks_per_step: DARK.ticks, routine: '0x941c5', list: '0x7b371', status: 'proven' } } });
    if (stage.fall) writeFall({ stage, record, palette, write, objects, startCamera, right });

    // every picture on its own
    const single = (n, title, extra) => { const r = record(n), box = { width: r.width, height: r.height }; write(`layer-${n}`, title, [drawLayout([{ number: n, x: 0, y: 0 }], record, palette, box, false)], box, 60, { target: `${entry}:layers`, own: `${object}, layers`, note: 'One picture as it is stored.', files: [n], ...extra }); };
    if (stage.floor !== null) single(stage.floor, 'Floor, flat', { extra: { drawn: 'the program shifts each row of this picture more than the row above it' } });
    stage.layers.forEach((l, i) => { if (!stage.moving?.[i]) single(l[0], `Layer ${i + 1}${i === stage.layers.length - 1 ? ', background' : ''}`); });
    if (stage.alternative) single(stage.alternative.picture, stage.alternative.title);
    if (stage.train) single(stage.train.picture, 'Train');
    if (stage.posts) single(stage.posts.picture, stage.posts.title);
    if (stage.rails) single(stage.rails.picture, stage.rails.title);
    for (const n of stage.shaft?.pictures ?? []) single(n, stage.fall.floors ? (n === 410 ? 'Ground under the tower' : 'Floor of the tower, broken through') : n === 378 ? 'Chain in the shaft' : `Wall of the shaft, ${n === 379 ? 'left' : 'right'}`, { note: 'One picture as it is stored. The program repeats it downwards when a fighter falls.' });
    for (const o of stage.own ?? []) { const r = record(o.picture), box = { width: r.width, height: r.height }; write(`layer-${o.picture}`, o.title, [drawLayout([{ number: o.picture, x: 0, y: 0 }], record, blackSky(r.palette), box, false)], box, 60, { target: `${entry}:layers`, own: `${object}, layers`, colours: 'estimated', note: `One picture as it is stored, in the colours stored with it. ${o.note}`, files: [o.picture] }); }
    [...Object.values(stage.moving ?? {}), ...(stage.extras ?? []), ...(stage.posts?.flame ? [stage.posts.flame] : [])].forEach((m, i) => {
      const width = Math.max(...m.frames.map(n => record(n).width)), height = Math.max(...m.frames.map(n => record(n).height)), box = { width, height };
      write(`moving-${i}`, m.title, stepsOf(m).map(([k]) => drawLayout([{ number: m.frames[k], x: 0, y: 0 }], record, palette, box, false)), box, stepsOf(m).map(s => s[1]), { target: `${entry}:layers`, own: `${object}, layers`, loops: true, note: 'The waits are read from the program.', files: m.frames });
    });
    classify(entry, 'level', 'stage setup code of MK3.EXE'); classify(`${entry}:layers`, 'level', 'stage setup code of MK3.EXE');
  });
}
module.exports = { STAGES, CHANGES, DARK, layout, carryOn, sceneOf, darken, cameraFacts, drawLayout, writeStages, stepsOf, HZ };
