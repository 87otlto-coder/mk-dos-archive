'use strict';
/**
 * The eleven fighting stages of MK3, drawn the way the program does it. The numbers below are constants in the code of each stage
 * (setup table 0xba59c, drawing table 0xba64c, things behind the fighters 0xba5f4, things in front of them 0xba620).
 *
 * Everything is in screen pixels. A layer at [picture, divisor, x, y] is drawn at x - camera * 100 / divisor and
 * its bottom edge stands `y` below the top of the floor. Divisor 0 does not move and stands at x, y of the screen. The last layer is the background and is drawn first, then the others in turn.
 * Each row of the floor is shifted further than the one above it, which makes the floor look flat.
 */
const { composedScene } = require('./mk1-stage-export.cjs');
const VIEW = { width: 320, height: 200 }, LIMITS = 0xbf760, WORLD_TO_SCREEN = 0.8, HZ = 60;
const run = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const lcm = (a, b) => { const g = (x, y) => (y ? g(y, x % y) : x); return (a / g(a, b)) * b; };

const STAGES = [
  { id: 'subway', name: 'The Subway', floor: 352, at: [-100, 140], layers: [[351, 100, -10, -130], [356, 100, -10, 1], [354, 200, 0, -25]], alternative: { picture: 355, layer: 1, title: 'Dark wall', note: 'The program changes between the lit and the dark wall at random moments.' }, train: { picture: 357, y: -24, speed: 6 }, loose: [353, 483] },
  { id: 'street', name: 'The Street', floor: 334, at: [-100, 160], layers: [[339, 1000000, 73, -115], [336, 150, -4, -30], [338, 125, -10, -18], [337, 100, -15, 7], [335, 0, 0, -25]], moving: { 0: { frames: run(339, 350), ticks: 6, title: 'Light in the sky' } }, loose: [333] },
  { id: 'bank', name: 'The Bank', floor: 372, at: [-60, 170], layers: [[371, 100, -4, 5], [370, 0, 0, 40]] },
  { id: 'rooftop', name: 'The Rooftop', floor: 372, at: [0, 161], layers: [[309, 350, 103, -57], [317, 350, 166, -109], [331, 350, 50, -10], [330, 160, 250, -20], [329, 100, -2, 52], [332, 0, 0, -28]], moving: { 0: { frames: run(309, 316), ticks: 6, title: 'Moving light 1' }, 1: { frames: run(317, 328), ticks: 6, title: 'Moving light 2' } } },
  { id: 'balcony', name: 'The Balcony', floor: 363, at: [-120, 138], layers: [[359, 400, 120, -52], [358, 200, 165, -15], [362, 144, 0, 0], [361, 100, -20, 69], [360, 0, -20, -21]], extras: [{ frames: run(364, 369), ticks: 4, title: 'Torch', layer: 3, places: [[154, 75], [620, 75]] }] },
  { id: 'bridge', name: 'The Bridge', floor: 482, at: [-30, 162], layers: [[480, 300, 0, -40], [479, 100, -4, 2], [481, 0, 10, -14]] },
  { id: 'soul-chamber', name: 'The Soul Chamber', floor: 539, at: [-10, 168], layers: [[537, 250, 10, -15], [540, 200, 249, -26], [536, 200, -290, -10], [535, 150, -180, -10], [534, 100, -5, 3], [538, 500, -10, -26]], moving: { 1: { frames: run(540, 551), ticks: 4, title: 'Green light' } } },
  { id: 'tower', name: 'Shao Kahn\'s Tower', floor: 409, at: [-70, 145], layers: [[404, 450, -50, 0], [406, 220, 0, 0], [408, 180, 80, 0], [407, 150, -50, 0], [403, 0, -50, -15]], posts: { picture: 405, y: -50, count: 3, first: 0, step: 370, front: false, title: 'Post' }, shaft: { pictures: [410, 411] } },
  { id: 'temple', name: 'The Temple', floor: 402, at: [-20, 160], layers: [[400, 220, -85, -14], [399, 120, 97, -10], [398, 100, -4, 5], [397, 350, 0, -20]], extras: [{ frames: run(385, 390), ticks: 4, title: 'Candles 1', layer: 1, places: [[-2, -44], [118, -44]] }, { frames: run(391, 396), ticks: 4, title: 'Candles 2', layer: 1, places: [[485, -38], [605, -38]] }],
    posts: { picture: 401, count: 10, first: -50, step: 125, front: true, title: 'Candle post in front', flame: { frames: run(381, 384), ticks: 7, dx: -1, dy: -38, title: 'Flame of the posts' } } },
  { id: 'graveyard', name: 'The Graveyard', floor: 418, at: [-30, 169], layers: [[419, 999999, 30, -90], [416, 260, 60, -20], [415, 200, 100, -20], [414, 130, 100, -20], [413, 120, 100, 0], [412, 100, -10, 15], [417, 0, 0, -35]], moving: { 0: { frames: run(419, 446), ticks: 5, title: 'Lightning at the moon', rest: 32 } } },
  { id: 'pit', name: 'The Pit 3', floor: null, at: [0, 170], layers: [[376, 400, 190, -60], [374, 200, 0, 50], [375, 200, 470, 50], [373, 100, -15, 420], [377, 1200, -10, 200]], loose: [378, 379, 380], shaft: { pictures: [378, 379, 380] } },
];
const CHANGES = { subway: 'street', bank: 'rooftop', 'soul-chamber': 'balcony' };

/** All frames of a moving layer, one entry per change: [number of the picture, ticks]. */
const stepsOf = m => [...m.frames.map((_, i) => [i, m.ticks]), ...(m.rest ? [[0, m.rest * m.ticks]] : [])];
const lengthOf = m => stepsOf(m).reduce((n, s) => n + s[1], 0);
const frameAt = (m, t) => { let left = t % lengthOf(m); for (const [i, ticks] of stepsOf(m)) { if (left < ticks) return m.frames[i]; left -= ticks; } return m.frames[0]; };

/** The pictures of a stage from back to front for one camera place: [{record, x, y, floor, name, moving}]. */
function layout(stage, record, camera, { tick = 0, still = false, train = null, dark = false } = {}) {
  const out = [], [floorX, floorY] = stage.at, places = [], n = stage.layers.length;
  const put = (number, x, y, extra) => out.push({ number, x, y, ...extra });
  for (const i of [n - 1, ...run(0, n - 2)]) {
    const [picture, divisor, x, y] = stage.layers[i], move = stage.moving?.[i], number = dark && stage.alternative?.layer === i ? stage.alternative.picture : move && !still ? frameAt(move, tick) : picture;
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

/** The program keeps colour 0 of a stage black; the pictures store a flat green or grey there. */
const blackSky = palette => { const out = Buffer.from(palette); out.fill(0, 0, 3); return out; };

/** Draws a layout. The box is the part of the plane that is shown; colour 0 of the stage colours is the sky behind everything. */
function drawLayout(items, record, palette, box, sky = true) {
  const { left = 0, top = 0, width, height } = box, out = Buffer.alloc(width * height * 4);
  if (sky) for (let i = 0; i < width * height; i++) { palette.copy(out, i * 4, 0, 3); out[i * 4 + 3] = 255; }
  for (const it of items) {
    const r = record(it.number);
    for (let y = Math.max(0, top - it.y); y < r.height && it.y + y < top + height; y++) {
      if (it.floor) {                                                                                 // the program copies a whole row without looking where the picture ends
        const from = y * r.width - it.x + Math.trunc(((160 - it.x - Math.trunc(r.width / 2)) * y) / (2 * r.height)) + left;
        for (let x = 0; x < width; x++) { const v = r.indices[from + x], to = ((it.y + y - top) * width + x) * 4; if (v !== undefined) { palette.copy(out, to, v * 3, v * 3 + 3); out[to + 3] = 255; } }
        continue;
      }
      const x0 = it.x - left;
      for (let x = Math.max(0, -x0); x < r.width && x0 + x < width; x++) {
        const p = y * r.width + x;
        if (r.opaqueMask && !r.opaqueMask[p]) continue;
        const to = ((it.y + y - top) * width + x0 + x) * 4;
        palette.copy(out, to, r.indices[p] * 3, r.indices[p] * 3 + 3); out[to + 3] = 255;
      }
    }
  }
  return out;
}

function writeStages({ game, writeBundle, classify, used }) {
  const record = n => { used.add(n); return game.record(n); };
  STAGES.forEach((stage, index) => {
    const entry = `mk3:stage:${stage.id}`, object = stage.name, solid = stage.layers.at(-1)[0], palette = blackSky(record(stage.floor ?? solid).palette), name = `DATA.MK3 record ${stage.floor ?? solid}`;
    const right = Math.floor(game.u16(LIMITS + 4 * index) * WORLD_TO_SCREEN), start = Math.trunc((record(stage.floor ?? stage.layers[0][0]).width - 320) / 2), startCamera = stage.floor === null ? Math.trunc((record(373).width - 320) / 2) : start;
    const movers = [...Object.values(stage.moving ?? {}), ...(stage.extras ?? []), ...(stage.posts?.flame ? [stage.posts.flame] : [])], loop = movers.map(lengthOf).reduce(lcm, 1), pictures = [stage.floor, ...stage.layers.map(l => l[0])].filter(x => x !== null);
    const facts = { camera: { start: startCamera, left: 0, right, unit: 'screen pixels', status: stage.floor === null ? 'estimated' : 'proven' }, floor_line: stage.at[1], scroll_speed: stage.layers.map((l, i) => ({ layer: i, picture: l[0], speed: l[1] ? 100 / l[1] : 0 })), drawing_order: [stage.layers.length - 1, ...run(0, stage.layers.length - 2), 'floor'], ...(CHANGES[stage.id] ? { uppercut_leads_to: `mk3:stage:${CHANGES[stage.id]}` } : {}) };
    const write = (part, title, images, box, ticks, { loops, order = 'proven', placement = 'proven', colours = 'proven', note = '', extra = {}, scene, target = entry, own = object, files = pictures, folder } = {}) => writeBundle({ kind: 'stages', object: own, entry: target, folder: folder ?? `stage.${stage.id}.${part}`, title, images, width: box.width, height: box.height, ticks, anchor: [0, 0], palettes: [name], loop: loops ? { enabled: true, verified: true, start: 0 } : undefined, scene,
      status: { pixels: 'proven', order, colours, ...(images.length > 1 || extra.composed_scene ? { timing: 'estimated' } : {}), placement, name: 'estimated' }, source: { part: 'stages', file: 'DATA.MK3', pictures: files },
      note: `Built from DATA.MK3 with the places, scroll speeds and drawing order that the program uses for this stage. ${note} It was not compared with a running game. The name of the stage is the one players use; the file has no names.`, extra: { ...facts, ...extra } });
    const view = { left: 0, top: 0, ...VIEW }, at = (camera, options) => drawLayout(layout(stage, record, camera, options), record, palette, view);

    // the start view, with everything that moves as a separate layer
    const items = layout(stage, record, startCamera), back = items.filter(i => !i.moving && !i.front), layered = items.filter(i => i.moving || i.front);
    let scene;
    if (layered.length) scene = composedScene({ back: drawLayout(back, record, palette, view), layers: layered.map(i => {
      const numbers = i.moving?.frames ?? [i.number];
      return { name: i.name, front: i.front, frames: numbers.map(n => { const r = record(n); return { rgba: drawLayout([{ number: n, x: 0, y: 0 }], record, palette, { width: r.width, height: r.height }, false), box: { left: i.x, top: i.y, width: r.width, height: r.height } }; }), ...(i.moving ? { steps: Array.from({ length: loop / lengthOf(i.moving) }, () => stepsOf(i.moving)).flat() } : {}) };
    }) }, loop > 1 ? loop : 60, view, 'mk3-stage');
    write('1-start', 'Start view', [at(startCamera)], VIEW, 60, { scene, note: movers.length ? 'The moving pieces are separate layers with the waits read from the program.' : 'Nothing moves in this view.', extra: scene ? { composed_scene: 'scene/scene.json', loop_ticks: loop > 1 ? loop : 60 } : {} });
    if (movers.length || stage.posts) write('2-start-still', 'Start view without the moving pieces', [drawLayout(layout(stage, record, startCamera, { still: true }).filter(i => !i.front), record, palette, view)], VIEW, 60, { note: 'The moving pieces and the things in front of the fighters are left out.' });

    // the whole stage at the start place of the camera; the sky picture is only as wide as the screen, so it is repeated here
    const left = Math.min(...items.filter(i => i.layer === undefined || i.layer !== stage.layers.length - 1).map(i => (i.floor || i.layer !== undefined ? i.x : 0))), far = Math.max(...items.filter(i => i.floor || i.layer !== undefined).map(i => i.x + record(i.number).width)), wide = { left: Math.max(left, -startCamera), top: 0, width: 0, height: 200 };
    wide.width = Math.min(far, right - startCamera + 320) - wide.left;
    const sky = items[0], w = record(sky.number).width, repeated = [];
    for (let x = sky.x; x + w > wide.left; x -= w) repeated.push({ ...sky, x: x - w });
    for (let x = sky.x + w; x < wide.left + wide.width; x += w) repeated.push({ ...sky, x });
    write('3-whole', 'Whole stage', [drawLayout([...repeated, ...items], record, palette, wide)], wide, 60, { placement: 'estimated', note: 'The layers stand as they do when the round starts. In the game they scroll at different speeds, so no single picture is right everywhere; the farthest picture is repeated to the sides by us.' });

    // a ride from the left end to the right end; the speed is ours
    const stops = run(0, Math.floor(right / 4)).map(i => i * 4);
    write('4-ride', 'Camera ride from left to right', stops.map((c, i) => at(c, { tick: i * 2 })), VIEW, 2, { order: 'estimated', note: 'The ride and its speed (2 pixels each tick) are ours, to show the scroll speeds of the layers.' });
    if (stage.alternative) { layout(stage, record, 0, { dark: true }); write('5-dark', `Start view, ${stage.alternative.title.toLowerCase()}`, [at(startCamera, { dark: true })], VIEW, 60, { note: stage.alternative.note, files: [stage.alternative.picture] }); }
    if (stage.train) {
      const t = stage.train, width = record(t.picture).width, frames = run(0, Math.ceil((320 + width) / t.speed)).map(i => at(startCamera, { train: 320 - 0 - (320 + width) + i * t.speed }));
      write('6-train', 'Start view with the train passing', frames, VIEW, 1, { note: 'The train moves 6 pixels each step, read from the program. The wait before the next train is not included.', files: [t.picture], extra: { split: { title: 'Start view with the train passing (timing estimated)', kind: 'one-shot' } } });
    }

    // every picture on its own
    const single = (n, title, extra) => { const r = record(n), box = { width: r.width, height: r.height }; write(`layer-${n}`, title, [drawLayout([{ number: n, x: 0, y: 0 }], record, palette, box, false)], box, 60, { target: `${entry}:layers`, own: `${object}, layers`, note: 'One picture as it is stored.', files: [n], ...extra }); };
    if (stage.floor !== null) single(stage.floor, 'Floor, flat', { extra: { drawn: 'the program shifts each row of this picture more than the row above it' } });
    stage.layers.forEach((l, i) => { if (!stage.moving?.[i]) single(l[0], `Layer ${i + 1}${i === stage.layers.length - 1 ? ', background' : ''}`); });
    if (stage.alternative) single(stage.alternative.picture, stage.alternative.title);
    if (stage.train) single(stage.train.picture, 'Train');
    if (stage.posts) single(stage.posts.picture, stage.posts.title);
    for (const n of [...(stage.loose ?? []), ...(stage.shaft?.pictures ?? [])].filter((x, i, l) => l.indexOf(x) === i)) single(n, stage.shaft?.pictures.includes(n) ? `Wall of the shaft ${n}` : `Loose picture ${n}`, stage.shaft?.pictures.includes(n) ? { note: 'One picture as it is stored. The program repeats it downwards when a fighter falls.' } : { colours: 'estimated', note: 'One picture as it is stored. We found no code that shows it on this stage; the stage colours are our choice.' });
    movers.forEach((m, i) => {
      const width = Math.max(...m.frames.map(n => record(n).width)), height = Math.max(...m.frames.map(n => record(n).height)), box = { width, height };
      write(`moving-${i}`, m.title, stepsOf(m).map(([k]) => drawLayout([{ number: m.frames[k], x: 0, y: 0 }], record, palette, box, false)), box, stepsOf(m).map(s => s[1]), { target: `${entry}:layers`, own: `${object}, layers`, loops: true, note: 'The waits are read from the program.', files: m.frames });
    });
    classify(entry, 'stage', 'stage setup code of MK3.EXE'); classify(`${entry}:layers`, 'stage', 'stage setup code of MK3.EXE');
  });
}
module.exports = { STAGES, CHANGES, layout, drawLayout, writeStages, stepsOf, HZ };
