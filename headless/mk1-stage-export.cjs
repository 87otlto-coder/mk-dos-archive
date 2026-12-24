'use strict';
/** Writes the fighting stages and their moving pieces as bundles: what the player sees, a camera ride, and the whole stage. */
const crypto = require('node:crypto');
const { encodePng } = require('./mk1-bridge.cjs');
const { VIEW, cameraOf, livingScene, readStage, piecesOf, sceneAt, paint, boxOf } = require('./mk1-stages.cjs');
const LIB = require('./mk1-bridge-library.json');
const FACTS = require('./mk1-classification.json');

const EDGE = 'It ends where the lowest screen of the game ends; the separate layers show what lies below that.';
const RIDE = { step: 2, pixels: 4 };            // our choice: 2 pixels a tick, about the speed of a walking fighter
const ORDER = ['whole', 'view', 'ride'];         // ScummBucket opens the first scene of a room, so the full width comes first
const slug = module => module.replace(/_MOD$/, '').toLowerCase().replace(/ /g, '-');
const range = (from, to, by) => Array.from({ length: Math.max(1, Math.ceil((to - from) / by)) }, (_, i) => from + i * by);

function layerNote(stage, name) {
  const speed = stage.speed[stage.layers.find(l => l.name === name).list];
  return speed === 1 ? 'It scrolls together with the floor.' : speed === 0 ? 'It does not scroll.' : `It scrolls at ${Math.round(speed * 1000) / 10}% of the speed of the floor.`;
}

/** The same as a ScummBucket scene (format 5) and its data files: every piece keeps its own picture and moves by itself. */
function composedScene({ back, layers }, ticks, box, kind = 'mk1-stage') {
  const files = new Map(), ms = t => Math.round(t * 1000 / 60), duration = ms(ticks);
  const ref = (width, height, rgba) => { const png = encodePng(width, height, rgba), sha256 = crypto.createHash('sha256').update(png).digest('hex'); files.set(`data/${sha256}`, png); return { path: `data/${sha256}`, sha256 }; };
  const scene = { version: 5, size: [box.width, box.height], camera: [0, 0], source: { kind }, palettes: {}, sequences: {}, entities: [], occlusion_masks: {}, motion: {}, duration_ms: duration, background: ref(box.width, box.height, back) };
  const front = layers.findIndex(l => l.front), under = front < 0 ? layers.length : front;       // a new layer in ScummBucket has depth 0
  layers.forEach((l, i) => {
    const id = `foreground-${String(i).padStart(2, '0')}-${l.name}`, steps = l.steps ?? [[0, ticks]];
    let clock = 0;
    const pictures = new Map(l.frames.map(f => [f, ref(f.box.width, f.box.height, f.rgba)]));
    scene.sequences[id] = { provenance: { kind, piece: l.name }, frames: steps.map(([n, length]) => { const f = l.frames[n], from = clock; clock += length; return { ...pictures.get(f), offset: [f.box.left - box.left, f.box.top - box.top], duration_ms: ms(clock) - ms(from) }; }) };
    const state = (at, visible) => ({ at_ms: at, sequence: id, position: [0, 0], depth: l.depth ?? (i < under ? i - under : i - under + 1), scale_percent: 100, phase_ms: 0, loop: true, visible, draw_order: 0 });
    scene.entities.push({ id, states: l.shown ? [state(0, false), state(ms(l.shown[0]), true), state(ms(l.shown[1]), false)] : [state(0, true)] });
    if (l.path) { const x0 = l.frames[0].box.left; scene.motion[id] = { times: [0, ...l.path.map(p => ms(p[0]))], positions: [[Math.round(l.path[0][1]) - x0, 0], ...l.path.map(p => [Math.round(p[1]) - x0, 0])] }; }
    if (l.track) scene.motion[id] = { times: l.track.map(p => ms(p[0])), positions: l.track.map(p => [p[1], p[2]]), ...(l.jumps?.length ? { jumps: l.jumps.map(ms) } : {}) };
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

  const fighterPlaces = box => ({ fighter_places: FACTS.fighterStarts.fromCamera.map((x, i) => ({ who: `Player ${i + 1}`, position: [x - box.left, stage.floor - stage.y - box.top], facing: i ? 'left' : 'right', status: 'proven', basis: FACTS.fighterStarts.basis })) });
  const lively = (part, text, box, note, extra) => {
    const ticks = pieces.living.ticks[part], items = sceneAt(game, stage, pieces, 0, stage.start), view = Object.assign(i => ({ ...i, x: i.x - cameraOf(stage, i.list, stage.start), y: i.y - stage.y }), { stage }), made = livingScene(items, pieces.living, ticks, box, stage.sky, view);
    if (!pieces.living.speeds.length && !made.first.equals(paint(items, { ...box, sky: stage.sky }))) throw new Error(`${module}: the separate pieces do not add up to the stage`);
    const speed = pieces.living.flyers || !pieces.living.speeds.length ? '' : ' The clouds move 0.4% slower than in the game, so that the scene can repeat without a jump.';
    const flying = pieces.living.flyers ? ' In the game one silhouette, picked at random, flies past twice; here all eight take a turn.' : '';
    write(part, text, [items], box, 60, undefined, { timing: 'estimated' }, `${note} Every moving piece is a separate layer with the speed and waits read from the program.${flying}${speed}${pieces.living.about ?? ''}`,
      { ...extra, split: { title: title(`${text} (timing estimated)`), kind: 'loop' }, composed_scene: 'scene/scene.json', loop_ticks: ticks }, { first: made.first, ...composedScene(made, ticks, box) });
    if (pieces.living.people && part === 'whole') writePeople(items, made.layers, box);
  };
  /** The people of a stage as assets of their own, the scenery in layers, and the stage without its people. All share the places of the full-width picture. */
  const writePeople = (items, layers, box) => {
    const from = `${module} in MK1.EXE`, home = entry, proven = { pixels: 'proven', colours: 'proven', placement: 'proven', name: 'estimated' };
    const actors = pieces.living.actors(items, Object.assign(i => i, { stage })), rank = new Map([...new Set(items.map(i => actors.find(a => a.items.includes(i))?.name ?? `list-${i.list}`))].map((n, i) => [n, i]));
    const place = (own, name) => ({ stage: home, position: [own.left - box.left + Math.round(own.width / 2), own.top - box.top + own.height], order: rank.get(name), of: rank.size, status: 'proven', basis: `read from ${from}: the place in the full-width picture as it is lined up when a fight starts, given for the middle of the bottom edge` });
    const clip = b => { const left = Math.max(b.left, box.left), top = Math.max(b.top, box.top); return { left, top, width: Math.min(b.left + b.width, box.left + box.width) - left, height: Math.min(b.top + b.height, box.top + box.height) - top }; };
    const seen = new Map(), fighters = fighterPlaces(box);
    for (const { layer: only, id, object: called, palettes: colours = ['DRAGP'], sequences = [{ title: 'Still' }] } of pieces.living.people) {
      const person = `mk1:${id}`;
      sequences.forEach(({ layer = only, title: text, pictures = [0, 1], ticks = 60, note = 'The game has one picture for it and no animation was found.', drawn }, n) => {
        const { frames } = layers.find(l => l.name === layer), own = boxOf(frames.map(f => ({ x: f.box.left, y: f.box.top, picture: f.box }))), homes = [{ ...place(own, layer), ...(only ? {} : { which: text }) }];
        const images = frames.slice(...pictures).map(f => { const out = Buffer.alloc(own.width * own.height * 4); for (let y = 0; y < f.box.height; y++) f.rgba.copy(out, ((y + f.box.top - own.top) * own.width + f.box.left - own.left) * 4, y * f.box.width * 4, (y + 1) * f.box.width * 4); return out; });
        writeBundle({ kind: 'sprites', object: called, entry: person, folder: `${id}.${String(n).padStart(3, '0')}`, title: text, width: own.width, height: own.height, ticks, anchor: [Math.round(own.width / 2), own.height], images, palettes: colours,
          loop: images.length > 1 ? { enabled: true, verified: true, start: 0 } : undefined, status: { ...proven, ...(images.length > 1 ? { order: 'proven', timing: 'estimated' } : {}) }, source: { part: 'sprites', module },
          note: `Taken from ${from}, where it is part of the scenery. ${note}`,
          extra: { homes, ...(drawn ? { facing: { drawn, mirror: false, status: 'proven', basis: 'looked at' } } : {}), anchor_meaning: 'the middle of the bottom edge, chosen by us so that it can stand on a floor', position: { placement_offset: [0, 0], status: { origin: 'estimated' } }, ...(images.length > 1 ? { timing: { status: 'estimated', basis: 'wait read from the game code; not compared with a running game', ticks_per_frame: ticks } } : {}) } });
        seen.set(layer, person);
      });
      classify(person, 'npc', `scenery of ${from}`);
    }
    const people = new Set(actors.flatMap(a => a.items)), scenery = items.filter(i => !people.has(i)), lists = [...new Set(scenery.map(i => i.list))];
    lists.forEach((list, n) => {
      const drawn = scenery.filter(i => i.list === list), own = clip(boxOf(drawn)), names = stage.layers.filter(l => l.list === list).map(l => l.name);
      if (own.width < 1 || own.height < 1) return;
      writeBundle({ kind: 'sprites', object: `${name} scenery`, entry: `mk1:${slug(name)}-scenery`, folder: `${slug(name)}-scenery.${String(list).padStart(3, '0')}`, title: `Layer ${n + 1} of ${lists.length} from the back${list === 0 ? ', in front of the fighters' : ''}`, width: own.width, height: own.height, ticks: 60, anchor: [Math.round(own.width / 2), own.height], images: [paint(drawn, own)], palettes: palettes(drawn),
        status: proven, source: { part: 'sprites', module, layers: names }, note: `Scenery of ${from} (${names.join(', ')}) without the people, at full width and see-through where nothing is drawn.`, extra: { homes: [place(own, `list-${list}`)], scroll_speed: stage.speed[list], anchor_meaning: 'the middle of the bottom edge, chosen by us' } });
    });
    classify(`mk1:${slug(name)}-scenery`, 'scenery', from);
    // Scenery that belongs in front of a person stays a layer of its own, so that a person put back goes behind it as in the game.
    const sheet = { ...box, sky: stage.sky }, full = paint(scenery, sheet), firstPerson = Math.min(...actors.map(a => rank.get(a.name)));
    const behind = scenery.filter(i => rank.get(`list-${i.list}`) < firstPerson), over = lists.filter(l => rank.get(`list-${l}`) > firstPerson).map(l => ({ l, drawn: scenery.filter(i => i.list === l) })).map(({ l, drawn }) => ({ drawn, own: clip(boxOf(drawn)), depth: rank.get(`list-${l}`) - rank.size, name: `scenery-${l}` })).filter(o => o.own.width > 0 && o.own.height > 0);
    if (!paint([...behind, ...over.flatMap(o => o.drawn)], sheet).equals(full)) throw new Error(`${module}: the scenery layers do not add up to the empty stage`);
    const composed = composedScene({ back: paint(behind, sheet), layers: over.map(o => ({ name: o.name, depth: o.depth, frames: [{ rgba: paint(o.drawn, o.own), box: o.own }] })) }, 60, box);
    writeBundle({ kind: 'stages', scene: { first: full, ...composed }, object: `${name}, empty`, entry: `${entry}-empty`, folder: `stage.${slug(under)}-empty.00`, title: 'Whole stage without its people', width: box.width, height: box.height, ticks: 60, anchor: [0, 0], images: [full], palettes: palettes(scenery),
      status: { ...proven, arrangement: 'authored' }, source: { part: 'stages', module, layers: stage.layers }, note: `Built from ${from} like the full stage, with its ${actors.length} people or rows of people left out. The game never shows it empty: leaving them out is our choice, and every remaining piece stands where the game has it. The people are separate assets with their places. Where they hid a gap in the scenery, the sky colour shows, as nothing is drawn there in the game's data.${pieces.living.emptyNote ? ` ${pieces.living.emptyNote}` : ''}`,
      extra: { same_places_as: entry, sky: stage.sky, floor: stage.floor, screen_at: [-box.left, -box.top], floor_in_picture: stage.floor - stage.y - box.top, ...fighters, people: [...new Set(seen.values())], composed_scene: 'scene/scene.json' } });
    classify(`${entry}-empty`, 'level', from);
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
    lively('whole', 'whole stage lined up as at the start of a fight', all, `Every layer at full width, lined up as it is when a fight starts. ${EDGE}${pieces.living.speeds.length ? ' The game draws the sky only as wide as the screen; here the clouds go on over the full width.' : ''}`, { ...read, screen_at: [-all.left, -all.top], ...fighterPlaces(all) });
    return;
  }
  const whole = { ticks: pieces.loops ? pieces.ticks : 1, step: pieces.step };
  const frames = range(0, whole.ticks, whole.step).map(t => sceneAt(game, stage, pieces, t, stage.start)), box = boxOf(frames.flat());
  box.height = bottom - box.top;
  write('whole', 'whole stage lined up as at the start of a fight', frames, box, whole.step, frames.length > 1 ? { enabled: true, verified: pieces.loops, start: 0 } : undefined, {},
    'Every layer at full width, lined up as it is when a fight starts. The layers shift against each other as the camera moves. Moon and mountains belong to the screen, so they stand only where the starting screen is. ' + EDGE, { ...read, screen_at: [-box.left, -box.top], ...fighterPlaces(box) });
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
module.exports = { writeStage, writeStagePieces, layerNote, composedScene };
