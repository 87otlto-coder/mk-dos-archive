'use strict';
/** Writes the fighting stages and their moving pieces as bundles: what the player sees, a camera ride, and the whole stage. */
const crypto = require('node:crypto');
const { encodePng } = require('./mk1-bridge.cjs');
const { VIEW, cameraOf, livingScene, readStage, piecesOf, sceneAt, paint, boxOf } = require('./mk1-stages.cjs');
const LIB = require('./mk1-bridge-library.json');

const EDGE = 'It ends where the lowest screen of the game ends; the separate layers show what lies below that.';
const RIDE = { step: 2, pixels: 4 };            // our choice: 2 pixels a tick, about the speed of a walking fighter
const ORDER = ['whole', 'view', 'ride'];         // ScummBucket opens the first scene of a room, so the full width comes first
const slug = module => module.replace(/_MOD$/, '').toLowerCase();
const range = (from, to, by) => Array.from({ length: Math.max(1, Math.ceil((to - from) / by)) }, (_, i) => from + i * by);

function layerNote(stage, name) {
  const speed = stage.speed[stage.layers.find(l => l.name === name).list];
  return speed === 1 ? 'It scrolls together with the floor.' : speed === 0 ? 'It does not scroll.' : `It scrolls at ${Math.round(speed * 1000) / 10}% of the speed of the floor.`;
}

/** The same as a ScummBucket scene (format 5) and its data files: every piece keeps its own picture and moves by itself. */
function composedScene({ back, layers }, ticks, box) {
  const files = new Map(), ms = t => Math.round(t * 1000 / 60), duration = ms(ticks);
  const ref = (width, height, rgba) => { const png = encodePng(width, height, rgba), sha256 = crypto.createHash('sha256').update(png).digest('hex'); files.set(`data/${sha256}`, png); return { path: `data/${sha256}`, sha256 }; };
  const scene = { version: 5, size: [box.width, box.height], camera: [0, 0], source: { kind: 'mk1-stage' }, palettes: {}, sequences: {}, entities: [], occlusion_masks: {}, motion: {}, duration_ms: duration, background: ref(box.width, box.height, back) };
  layers.forEach((l, i) => {
    const id = `foreground-${String(i).padStart(2, '0')}-${l.name}`, steps = l.steps ?? [[0, ticks]];
    let clock = 0;
    const pictures = new Map(l.frames.map(f => [f, ref(f.box.width, f.box.height, f.rgba)]));
    scene.sequences[id] = { provenance: { kind: 'mk1-stage', piece: l.name }, frames: steps.map(([n, length]) => { const f = l.frames[n], from = clock; clock += length; return { ...pictures.get(f), offset: [f.box.left - box.left, f.box.top - box.top], duration_ms: ms(clock) - ms(from) }; }) };
    const state = (at, visible) => ({ at_ms: at, sequence: id, position: [0, 0], depth: i, scale_percent: 100, phase_ms: 0, loop: true, visible, draw_order: 0 });
    scene.entities.push({ id, states: l.shown ? [state(0, false), state(ms(l.shown[0]), true), state(ms(l.shown[1]), false)] : [state(0, true)] });
    if (l.path) { const x0 = l.frames[0].box.left; scene.motion[id] = { times: [0, ...l.path.map(p => ms(p[0]))], positions: [[Math.round(l.path[0][1]) - x0, 0], ...l.path.map(p => [Math.round(p[1]) - x0, 0])] }; }
    if (l.period) {
      const times = [], positions = [], jumps = [];
      for (let t = 0; t < ticks - 0.5; t += l.period) { if (t) jumps.push(ms(t)); times.push(ms(t), ms(t + l.period) - 1); positions.push([l.shift, 0], [l.shift + l.gap, 0]); }
      scene.motion[id] = { times, positions, jumps };
    }
  });
  return { scene, files };
}

function writeStage({ game, module, writeBundle, classify }) {
  const { under = module, prefix = '' } = LIB.fightStages[module], stage = readStage(game, module), pieces = piecesOf(game, stage.setup), [name] = LIB.stages[under];
  const entry = `mk1:stage:${slug(under)}`, title = text => (prefix ? `${prefix}, ${text}` : text[0].toUpperCase() + text.slice(1));
  const palettes = items => [...new Set(items.map(i => i.palette.name))];
  const write = (part, text, frames, box, ticks, loop, status, note, extra, scene) => writeBundle({ scene,
    kind: 'stages', object: name, entry, folder: `stage.${slug(under)}.${prefix ? '90' : '00'}-${ORDER.indexOf(part) + 1}-${part}`, title: title(text), width: box.width, height: box.height, ticks, anchor: [0, 0],
    images: scene ? [scene.first] : frames.map(items => paint(items, { ...box, sky: stage.sky })), palettes: palettes(frames[0]), loop,
    status: { pixels: 'proven', colours: 'proven', placement: 'proven', ...(frames.length > 1 ? { timing: 'estimated' } : {}), name: 'estimated', ...status },
    source: { part: 'stages', module, layers: stage.layers },
    note: `Built from ${module} in MK1.EXE the way the game does: sky colour, layers, scroll speeds and moving pieces are read from the game data and program. ${note}${pieces.note ? ` ${pieces.note}` : ''} It was not compared with a running game. The stage name is our reading.`,
    extra: { sky: stage.sky, camera: { start: stage.start, left: stage.left, right: stage.right, y: stage.y }, floor: stage.floor, scroll_speed: stage.layers.map(l => ({ layer: l.name, speed: stage.speed[l.list] })), ...extra } });

  const lively = (part, text, box, note, extra) => {
    const ticks = pieces.living.ticks[part], items = sceneAt(game, stage, pieces, 0, stage.start), view = Object.assign(i => ({ ...i, x: i.x - cameraOf(stage, i.list, stage.start), y: i.y - stage.y }), { stage }), made = livingScene(items, pieces.living, ticks, box, stage.sky, view);
    if (!pieces.living.speeds.length && !made.first.equals(paint(items, { ...box, sky: stage.sky }))) throw new Error(`${module}: the separate pieces do not add up to the stage`);
    const speed = pieces.living.flyers || !pieces.living.speeds.length ? '' : ' The clouds move 0.4% slower than in the game, so that the scene can repeat without a jump.';
    const flying = pieces.living.flyers ? ' In the game one silhouette, picked at random, flies past twice; here all eight take a turn.' : '';
    write(part, text, [items], box, 60, undefined, { timing: 'estimated' }, `${note} Every moving piece is a separate layer with the speed and waits read from the program.${flying}${speed}${pieces.living.about ?? ''}`,
      { ...extra, split: { title: title(`${text} (timing estimated)`), kind: 'loop' }, composed_scene: 'scene/scene.json', loop_ticks: ticks }, { first: made.first, ...composedScene(made, ticks, box) });
    // People who are part of the scenery and have no other pictures also get an asset of their own.
    for (const [layer, id, object] of pieces.living.people ?? []) {
      const { rgba, box: own } = made.layers.find(l => l.name === layer).frames[0], from = `mk1:${id}`;
      writeBundle({ kind: 'sprites', object, entry: from, folder: `${id}.000`, title: 'Still', width: own.width, height: own.height, ticks: 60, anchor: [0, 0], images: [rgba], palettes: ['DRAGP'], status: { pixels: 'proven', colours: 'proven', placement: 'proven', name: 'estimated' },
        source: { part: 'sprites', module }, note: `Cut out of ${module} in MK1.EXE, where it is part of the scenery. The game has one picture for it and no animation was found.`, extra: {} });
      classify(from, 'npc', `scenery of ${module} in MK1.EXE`);
    }
  };
  const read = { timing: { status: 'estimated', basis: 'waits read from the game code; not compared with a running game' } };
  const view = range(0, pieces.ticks, pieces.step).map(t => sceneAt(game, stage, pieces, t, stage.start));
  if (pieces.living?.ticks.view) lively('view', 'as on screen when a fight starts', { left: 0, top: 0, ...VIEW }, 'The 320 by 200 screen with the camera at its starting place, without the fighters.', read);
  else write('view', prefix ? 'starting view' : 'as on screen when a fight starts', view, { left: 0, top: 0, ...VIEW }, pieces.step, view.length > 1 ? { enabled: true, verified: pieces.loops, start: 0 } : undefined, {},
    `The 320 by 200 screen with the camera at its starting place, without the fighters.${view.length > 1 ? ` The waits come from the program.${pieces.loops ? '' : ' The moving things in the sky do not repeat exactly, so there is a small jump where it starts again.'}` : ''}`, read);

  const stops = range(stage.left, stage.right + 1, RIDE.pixels), ride = stops.map((x, i) => sceneAt(game, stage, pieces, i * RIDE.step, x));
  write('ride', 'camera ride from left to right', ride, { left: 0, top: 0, ...VIEW }, RIDE.step, undefined, {},
    'The camera moves from the left limit to the right limit, and each layer scrolls at its own speed. How fast the camera moves here is our choice.', { timing: { status: 'estimated', basis: 'the camera speed is a guess; the moving pieces keep the waits read from the program' }, camera_positions: stops });

  classify(entry, 'level', `${under} in MK1.EXE`);
  // The camera starts at its lowest place, so nothing below the bottom of that screen is ever seen. The Pit goes on to its floor.
  const below = Object.keys(LIB.fightStages).find(m => m !== module && LIB.fightStages[m].under === module), bottom = VIEW.height + (below ? readStage(game, below).y - stage.y : 0);
  if (prefix) return;                           // its layers are those of the stage above
  if (pieces.living) {
    const all = boxOf(range(0, 32, 4).flatMap(t => sceneAt(game, stage, { ...pieces, draw: (...a) => pieces.draw(...a).filter(i => i.drift === undefined) }, t, stage.start)));   // flames change height
    all.height = bottom - all.top;
    lively('whole', 'whole stage lined up as at the start of a fight', all, `Every layer at full width, lined up as it is when a fight starts. ${EDGE}${pieces.living.speeds.length ? ' The game draws the sky only as wide as the screen; here the clouds go on over the full width.' : ''}`, { ...read, screen_at: [-all.left, -all.top] });
    return;
  }
  const whole = { ticks: pieces.loops ? pieces.ticks : 1, step: pieces.step };
  const frames = range(0, whole.ticks, whole.step).map(t => sceneAt(game, stage, pieces, t, stage.start)), box = boxOf(frames.flat());
  box.height = bottom - box.top;
  write('whole', 'whole stage lined up as at the start of a fight', frames, box, whole.step, frames.length > 1 ? { enabled: true, verified: pieces.loops, start: 0 } : undefined, {},
    'Every layer at full width, lined up as it is when a fight starts. The layers shift against each other as the camera moves. Moon and mountains belong to the screen, so they stand only where the starting screen is. ' + EDGE, { ...read, screen_at: [-box.left, -box.top] });
}

/** Pieces that stand on their own: each with the frame table, the wait and the way of lining up that the program uses. */
function writeStagePieces({ game, writeSteps, objectOf, next }) {
  const pic = o => game.sprites.get(o), at = (table, n) => Array.from({ length: n }, (_, i) => game.u32(table + 4 * i));
  const write = (pictures, title, wait, order, note, { corner = false, loops = true, where } = {}) => writeSteps({
    object: objectOf(pictures[0][0]), folder: next(objectOf(pictures[0][0]).id), title, order, note,
    steps: pictures.map(parts => ({ parts, ...(corner ? { x: pic(parts[0]).x, y: pic(parts[0]).y } : {}) })),
    replay: pictures.length > 1 ? { loops, loopIsClosed: true, loopStart: 0, callbacks: [] } : undefined,
    timing: { ticks: wait ?? 4, basis: where ? `wait read from the game code (${where}); not compared with a running game` : 'the program never plays these, so 4 ticks is a guess' } });
  const single = l => l.map(o => [o]);
  write(single(at(0xf0a, 6)), 'Sway', 8, 'proven', 'The game keeps the top left corner of each group in place.', { corner: true, where: 'MULTI_PLANE+696' });
  write(single(at(0xf22, 6)), 'Clap when a fighter wins', 8, 'proven', 'Once a fighter has won the round, the program swaps the table of sways for this one until the stage goes away.', { corner: true, where: 'DO_A11_BACKGROUND+847' });
  at(0xca6, 8).forEach((o, i) => write([[o]], `Silhouette ${i + 1}`, 1, 'proven', 'The game picks one of eight silhouettes at random and slides it past the moon at 1.6 pixels a tick, twice. It is one picture, not an animation. The Pit shows it moving.'));
  for (const [table, title] of [[0xde6, 'Day cloud 1'], [0xdf6, 'Day cloud 2'], [0xcc6, 'Night cloud 1'], [0xcda, 'Night cloud 2'], [0xce2, 'Night cloud 3'], [0xcf2, 'Night cloud 5'], [0xcea, 'Night cloud 6']])
    write([game.frameParts(table)], title, 1, 'proven', 'Put together from its pieces as the game does. Clouds drift to the right.');
  write([at(0xc6a, 6)], 'Mountains behind the Pit', 1, 'proven', 'Six pieces side by side.');
  for (const [table, title] of [[0xe4a, 'Large torch, in front of the fighters'], [0xe2a, 'Small torch'], [0xe0a, 'Fire bowl']]) write(single(at(table, 8)), title, 4, 'proven', '', { where: 'MULTI_PLANE+5a0' });
  write(single(at(0xa36, 28)), 'Look around and blink', 8, 'proven', '', { where: 'MULTI_PLANE+141' });
  write(at(0x1283a, 7).map(o => game.frameParts(o)), 'Head positions, picked by the camera', 8, 'proven', 'This is not an animation: the game picks one of these seven pictures so that he watches the fighters, and checks every 8 ticks.', { loops: false, where: 'BIGEMP_PROC' });
}
module.exports = { writeStage, writeStagePieces, layerNote };
