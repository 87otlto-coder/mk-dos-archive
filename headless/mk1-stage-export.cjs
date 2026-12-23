'use strict';
/** Writes the fighting stages and their moving pieces as bundles: what the player sees, a camera ride, and the whole stage. */
const { VIEW, readStage, piecesOf, sceneAt, paint, boxOf } = require('./mk1-stages.cjs');
const LIB = require('./mk1-bridge-library.json');

const RIDE = { step: 2, pixels: 4 };            // our choice: 2 pixels a tick, about the speed of a walking fighter
const ORDER = ['whole', 'view', 'ride'];         // ScummBucket opens the first scene of a room, so the full width comes first
const slug = module => module.replace(/_MOD$/, '').toLowerCase();
const range = (from, to, by) => Array.from({ length: Math.max(1, Math.ceil((to - from) / by)) }, (_, i) => from + i * by);

function layerNote(stage, name) {
  const speed = stage.speed[stage.layers.find(l => l.name === name).list];
  return speed === 1 ? 'It scrolls together with the floor.' : speed === 0 ? 'It does not scroll.' : `It scrolls at ${Math.round(speed * 1000) / 10}% of the speed of the floor.`;
}

function writeStage({ game, module, writeBundle, classify }) {
  const { under = module, prefix = '' } = LIB.fightStages[module], stage = readStage(game, module), pieces = piecesOf(game, stage.setup), [name] = LIB.stages[under];
  const entry = `mk1:stage:${slug(under)}`, title = text => (prefix ? `${prefix}, ${text}` : text[0].toUpperCase() + text.slice(1));
  const palettes = items => [...new Set(items.map(i => i.palette.name))];
  const write = (part, text, frames, box, ticks, loop, status, note, extra) => writeBundle({
    kind: 'stages', object: name, entry, folder: `stage.${slug(under)}.${prefix ? '90' : '00'}-${ORDER.indexOf(part) + 1}-${part}`, title: title(text), width: box.width, height: box.height, ticks, anchor: [0, 0],
    images: frames.map(items => paint(items, { ...box, sky: stage.sky })), palettes: palettes(frames[0]), loop,
    status: { pixels: 'proven', colours: 'proven', placement: 'proven', ...(frames.length > 1 ? { timing: 'estimated' } : {}), name: 'estimated', ...status },
    source: { part: 'stages', module, layers: stage.layers },
    note: `Built from ${module} in MK1.EXE the way the game does: sky colour, layers, scroll speeds and moving pieces are read from the game data and program. ${note}${pieces.note ? ` ${pieces.note}` : ''} It was not compared with a running game. The stage name is our reading.`,
    extra: { sky: stage.sky, camera: { start: stage.start, left: stage.left, right: stage.right, y: stage.y }, floor: stage.floor, scroll_speed: stage.layers.map(l => ({ layer: l.name, speed: stage.speed[l.list] })), ...extra } });

  const read = { timing: { status: 'estimated', basis: 'waits read from the game code; not compared with a running game' } };
  const view = range(0, pieces.ticks, pieces.step).map(t => sceneAt(game, stage, pieces, t, stage.start));
  write('view', prefix ? 'starting view' : 'as on screen when a fight starts', view, { left: 0, top: 0, ...VIEW }, pieces.step, view.length > 1 ? { enabled: true, verified: pieces.loops, start: 0 } : undefined, {},
    `The 320 by 200 screen with the camera at its starting place, without the fighters.${view.length > 1 ? ` The waits come from the program.${pieces.loops ? '' : ' The moving things in the sky do not repeat exactly, so there is a small jump where it starts again.'}` : ''}`, read);

  const stops = range(stage.left, stage.right + 1, RIDE.pixels), ride = stops.map((x, i) => sceneAt(game, stage, pieces, i * RIDE.step, x));
  write('ride', 'camera ride from left to right', ride, { left: 0, top: 0, ...VIEW }, RIDE.step, undefined, {},
    'The camera moves from the left limit to the right limit, and each layer scrolls at its own speed. How fast the camera moves here is our choice.', { timing: { status: 'estimated', basis: 'the camera speed is a guess; the moving pieces keep the waits read from the program' }, camera_positions: stops });

  classify(entry, 'level', `${under} in MK1.EXE`);
  if (prefix) return;                           // its layers are those of the stage above
  const whole = pieces.whole ?? { ticks: pieces.loops ? pieces.ticks : 1, step: pieces.step };
  const frames = range(0, whole.ticks, whole.step).map(t => sceneAt(game, stage, pieces, t, stage.start, null, whole.clouds)), box = boxOf(frames.flat());
  write('whole', 'whole stage lined up as at the start of a fight', frames, box, whole.step, frames.length > 1 ? { enabled: true, verified: pieces.loops || !!pieces.whole, start: 0 } : undefined, {},
    'Every layer at full width, lined up as it is when a fight starts. The layers shift against each other as the camera moves. Clouds, moon and mountains belong to the screen, so they stand only where the starting screen is.', { ...read, screen_at: [-box.left, -box.top] });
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
  write(single(at(0xf22, 6)), 'Clap, not used by the game', null, 'proven', 'The table is in the game data and its address is loaded, but no code that plays it was found.', { corner: true });
  at(0xca6, 8).forEach((o, i) => write([[o]], `Silhouette ${i + 1}`, 1, 'proven', 'The game picks one of eight silhouettes at random and slides it past the moon at 1.6 pixels a tick, twice. It is one picture, not an animation. The Pit shows it moving.'));
  for (const [table, title] of [[0xde6, 'Day cloud 1'], [0xdf6, 'Day cloud 2'], [0xcc6, 'Night cloud 1'], [0xcda, 'Night cloud 2'], [0xce2, 'Night cloud 3'], [0xcf2, 'Night cloud 5'], [0xcea, 'Night cloud 6']])
    write([game.frameParts(table)], title, 1, 'proven', 'Put together from its pieces as the game does. Clouds drift to the right.');
  write([at(0xc6a, 6)], 'Mountains behind the Pit', 1, 'proven', 'Six pieces side by side.');
  for (const [table, title] of [[0xe4a, 'Large torch, in front of the fighters'], [0xe2a, 'Small torch'], [0xe0a, 'Fire bowl']]) write(single(at(table, 8)), title, 4, 'proven', '', { where: 'MULTI_PLANE+5a0' });
  write(single(at(0xa36, 28)), 'Look around and blink', 8, 'proven', '', { where: 'MULTI_PLANE+141' });
  write(at(0x1283a, 7).map(o => game.frameParts(o)), 'Head positions, picked by the camera', 8, 'proven', 'This is not an animation: the game picks one of these seven pictures so that he watches the fighters, and checks every 8 ticks.', { loops: false, where: 'BIGEMP_PROC' });
}
module.exports = { writeStage, writeStagePieces, layerNote };
