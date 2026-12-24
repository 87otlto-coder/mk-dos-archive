'use strict';
/**
 * MK1 stages the way the game builds them, read from the code of BACKGROUND, INIT_BAKMODS, MULTI_PLANE and DISPLAY_ALL.
 *
 * A `*_MOD` record holds: sky colour, floor line, camera start, camera limits, a set-up routine, a table of scroll speeds and the
 * layers. Every layer is drawn in one of ten lists, each with its own camera. All cameras start at the same place, so the layer
 * positions in the record line up exactly when a fight starts and drift apart as the camera moves. The set-up routine adds the
 * moving pieces (monks, torches, clouds, moon, eyes, Shang Tsung). Offsets below belong to the one MK1.EXE that `loadGame` accepts.
 */
const VIEW = { width: 320, height: 200 };
const DRAW_ORDER = [9, 8, 7, 6, 5, 4, 3, 2, 1, 0];           // DISPLAY_ALL; the fighters come between 1 and 0
const level = (word, shift) => Math.round((((word >>> shift) & 31) * 2 + 1) * 255 / 63);

/** The record of one stage. `lists` gives the draw list of every layer; `speed` is relative to the camera that follows the fighters. */
function readStage(game, name) {
  const at = game.dataAt(name), i16 = o => (game.u16(o) << 16) >> 16, i32 = o => game.u32(o) | 0;
  const table = game.u32(at + 20), step = Array.from({ length: 9 }, (_, i) => i32(table + 4 * (8 - i)));     // stored for list 8 first
  const first = (game.u32(at + 24) - game.dataAt('BAK0MODS')) / 4, layers = [];
  if (first !== 0 && first !== 1) throw new Error(`${name} starts at an unexpected layer list`);
  for (let q = at + 28, list = first; game.u32(q) !== 0xffffffff; list++) {
    if (game.u32(q) === 1) { q += 4; continue; }                                                             // a list left free for objects
    layers.push({ name: game.nameAt.get(game.u32(q)), x: i16(q + 4), y: i16(q + 6), list });
    q += 8;
  }
  const word = game.u16(at + 4);
  return { name, sky: [level(word, 10), level(word, 5), level(word, 0)], floor: i16(at + 6), y: i16(at + 8), start: i16(at + 10), left: i16(at + 12), right: i16(at + 14), setup: game.u32(at + 16), layers,
    speed: [...step, step[8]].map(v => (step[1] ? v / step[1] : 0)) };                                        // list 9 uses the camera of list 8
}

/** The camera of one list when the fighters' camera is at `x`. */
const cameraOf = (stage, list, x) => stage.start + Math.trunc((x - stage.start) * stage.speed[list]);

/** Order of drawing inside a list (INSOBJ): depth, then height on the screen; of two equal ones the later one is drawn first. */
const byDepth = (a, b) => a.depth - b.depth || a.y - b.y || b.order - a.order;

/** Where a picture goes when its object point is at x, y (GANIOF). */
const placed = (s, x, y, flipX) => ({ x: x - (flipX ? s.width - 1 - s.x : s.x), y: y - s.y });

/**
 * The moving pieces of a stage. Each returns drawable things {list, picture, palette, x, y, depth, flipX, fixed} for a time in
 * ticks and a camera position; `fixed` things ignore the camera. `replaces(block, list)` hides a layer block they stand in for.
 */
const range = n => Array.from({ length: n }, (_, i) => i);
const IDLE = 576;                // our choice: ticks of rest before the clapping in a full-width scene
const CLAPS = who => ` ${who} here every now and then; in the game that happens when a fighter wins the round, and lasts until the stage goes away.`;
function piecesOf(game, setup) {
  const routine = game.codeAt('MULTI_PLANE'), sprite = o => { const s = game.sprites.get(o); if (!s) throw new Error('no stage picture'); return s; };
  const named = n => sprite(game.dataAt(n)), i16 = o => (game.u16(o) << 16) >> 16, at = (table, i) => sprite(game.u32(table + 4 * i));
  const part = (s, x, y, more) => ({ picture: s, palette: s.ownPalette === null ? undefined : game.paletteAt(s.ownPalette), ...placed(s, x, y, more.flipX), depth: 0, order: 0, ...more });
  const cloud = (table, x, y, speed, list) => ({ table, x, y, speed, list });
  /** Clouds move by themselves and jump back 459 pixels once past the right edge, which is looked at every 8 ticks. */
  const drawClouds = (clouds, palette) => t => clouds.flatMap((c, n) => {
    const pics = game.frameParts(c.table).map(sprite), lead = placed(pics[0], c.x, c.y).x;
    let shift = 0;
    for (let k = 0; k <= t; k += 8) if (lead + Math.floor(c.speed * k) + shift > 319) shift -= 459;
    return pics.map((s, i) => part(s, c.x + Math.floor(c.speed * t) + shift, c.y, { list: c.list, fixed: true, order: n * 10 + i, palette, drift: n }));
  });
  const moon = () => [part(named('MOON'), 72, 15, { list: 4, fixed: true, palette: game.palette('MOON_p') })];
  /** Layer blocks that the game swaps for the pictures of a table. */
  const swap = (rows, dwell) => ({
    replaces: (b, list) => rows.some(r => r.list === list && (r.depth === undefined || r.depth === b.depth)),
    draw: (t, blocks) => blocks.map(({ block: b, list }) => {
      const r = rows.find(q => q.list === list && (q.depth === undefined || q.depth === b.depth)), s = at(r.table, Math.floor(t / dwell) % r.count);
      // Monks keep the top left corner of their block; flames hang on their object point, which is the corner of the block.
      return { ...b, picture: s, ...(r.corner ? {} : placed(s, b.x, b.y, b.flipX)), list, cycle: { block: b, dwell, pictures: Array.from({ length: r.count }, (_, i) => at(r.table, i)) } };
    }) });
  switch (setup - routine) {
    case 0x6b: {                                                      // Goro's Lair: six pairs of eyes behind the wall
      const table = 0xa36, first = named('eyeturn1'), spots = []; for (let q = 0xa0c; game.u16(q); q += 4) spots.push([i16(q), i16(q + 2)]);
      const eyes = (t, stage) => spots.map(([x, y], i) => part(at(table, (Math.floor(t / 8) + i * 5) % 28), stage.start + x + first.x, stage.y + y + first.y, { list: 9, order: i, palette: game.palette('eyez2') }));
      const actors = (items, view) => items.filter(i => i.list === 9 && i.palette.name === 'eyez2').map((i, n) => ({ name: `eyes-${n + 1}`, items: [i], frames: range(28).map(k => [view(eyes(k * 8, view.stage)[i.order])]), steps: range(28).map(k => [k, 8]) }));
      return { ticks: 224, step: 8, loops: true, living: { ticks: { whole: 224 }, speeds: [], actors }, note: 'The eyes start at a random point of their cycle in the game; the starting points here are ours.',
        draw: eyes };
    }
    case 0x174: {                                                     // Throne Room: Shang Tsung turns his head after the camera
      // EMPEROR_CLAP: once a fighter has won the round he claps, 5 ticks a picture, until the stage goes away.
      const body = o => game.frameParts(o).map((q, i) => part(sprite(q), 0x22e, 0x2a, { list: 4, depth: 1, order: i, palette: game.palette('YANG_P') })), claps = range(4).map(i => game.u32(0x12822 + 4 * i));
      const actors = (items, view) => { const own = items.filter(i => i.list === 4 && i.palette.name === 'YANG_P'); return [{ name: 'shang-tsung', items: own, frames: [own, ...claps.map(o => body(o).map(view))], steps: [[0, IDLE], ...range(14).flatMap(() => range(4).map(k => [k + 1, 5]))] }]; };
      return { ticks: 8, step: 8, loops: false, living: { ticks: { whole: IDLE + 280 }, speeds: [], actors, about: CLAPS('Shang Tsung claps'),
        emptyNote: 'The throne has no seat in the data, because he always sits in front of it; the golden ball and the wall show through there.',
        people: [{ layer: 'shang-tsung', id: 'shang-tsung-throne-room', object: 'Shang Tsung in the Throne Room', palettes: ['YANG_P'], sequences: [
          { title: 'Sits', note: 'His head turns after the camera; this is how he looks when a fight starts. The other head positions are in "Shang Tsung on the throne".' },
          { title: 'Claps when a fighter wins', pictures: [1, 5], ticks: 5, note: 'Four pictures of the routine EMPEROR_CLAP, which runs once a fighter has won the round, until the stage goes away.' }] }] }, draw: (t, stage, camera) => {
        const turn = camera <= 0xa9 ? 3 : Math.min(6, Math.floor(Math.abs(0x24d - camera) / 60));
        return game.frameParts(game.u32(0x1283a + 4 * turn)).map((o, i) => part(sprite(o), 0x22e, 0x2a, { list: 4, depth: 1, order: i, palette: game.palette('YANG_P') }));
      } };
    }
    case 0x184: {                                                     // The Pit: moon, mountains, clouds, now and then a silhouette
      const clouds = [], first = named('MOON'); let v = 0xd4e;
      for (let q = 0xcfa; game.u32(q); q += 8, v += 2) clouds.push(cloud(game.u32(q), i16(q + 4), i16(q + 6), game.u16(v) / 65536, 2));
      const sky = drawClouds(clouds, game.palette('MOON_p'));
      const mountains = Array.from({ length: 6 }, (_, i) => part(at(0xc6a, i), first.x, 0x94 + first.y, { list: 4, fixed: true, order: i, palette: game.palette('MOUNT2P') }));
      // MULTI_PLANE+26b: wait 32 ticks, slide until past the right edge, wait 288 ticks, slide once more.
      const flyers = { pictures: Array.from({ length: 8 }, (_, i) => at(0xca6, i)), from: -80, y: 37, speed: 1.6, first: 32, pause: 288, palette: game.palette('MOON_p') };
      return { ticks: 288, step: 3, loops: false, living: { ticks: { view: 4590, whole: 9180 }, speeds: clouds.map(c => c.speed), flyers }, note: 'The game picks one of eight silhouettes at random each time; this one is number 1.',
        draw: t => [...moon(), ...mountains, ...sky(t), ...(t < 32 ? [] : [part(at(0xca6, 0), -80 + Math.floor((t - 32) * 1.6), 37, { list: 3, fixed: true, palette: game.palette('MOON_p') })])] };
    }
    case 0x23b: return { ticks: 1, step: 1, loops: false, draw: moon };           // Warrior Shrine: the moon alone
    case 0x3e6: {                                                     // Palace Gates: three clouds, burning torches
      const clouds = drawClouds([[0xde6, 0x10], [0xdf6, 0x9d], [0xde6, 0x137]].map(([table, x]) => cloud(table, x, 0x1c, 0x6666 / 65536, 6)), game.palette('cloud_p'));
      const flames = swap([{ list: 0, depth: 4, table: 0xe4a, count: 8 }, { list: 1, depth: 3, table: 0xe2a, count: 8 }, { list: 1, depth: 2, table: 0xe0a, count: 8 }], 4);
      return { ticks: 288, step: 4, loops: false, living: { ticks: { view: 1152, whole: 1152 }, speeds: [0.4, 0.4, 0.4] }, replaces: flames.replaces, draw: (t, stage, camera, blocks) => [...clouds(t), ...flames.draw(t, blocks)] };
    }
    case 0x686: {                                                     // Courtyard: two rows of monks
      const monks = swap([{ list: 3, table: 0xf0a, count: 6, corner: true }, { list: 4, table: 0xf0a, count: 6, corner: true }], 8);
      // DO_A11_BACKGROUND+847: once a fighter has won the round the table of sways makes way for the table of claps.
      const actors = items => {
        const row = (list, name) => { const own = items.filter(i => i.list === list && i.cycle), as = table => range(6).map(k => own.map(i => ({ ...i, picture: at(table, k) }))); return { name, items: own, frames: [...as(0xf0a), ...as(0xf22)], steps: [...range(IDLE / 8).map(k => [k % 6, 8]), ...range(36).map(k => [6 + k % 6, 8])] }; };
        const guards = new Map(), side = i => Math.floor((i.x + 125) / 140);
        for (const i of items) if (i.list === 2 && i.palette.name === 'DRAGP') guards.set(side(i), [...(guards.get(side(i)) ?? []), i]);
        const still = (name, own) => ({ name, items: own, frames: [own], steps: [[0, 1]] });
        return [still('shang-tsung', items.filter(i => i.list === 6 && i.palette.name === 'DRAGP')), row(4, 'monks-back-row'), row(3, 'monks-front-row'), ...[...guards.values()].map((own, n) => still(`guard-${n + 1}`, own))];
      };
      return { ticks: 48, step: 8, loops: true, living: { ticks: { whole: IDLE + 288 }, speeds: [], actors, about: CLAPS('The monks clap'), people: [
        { layer: 'shang-tsung', id: 'shang-tsung-courtyard', object: 'Shang Tsung in the Courtyard', sequences: [{ title: 'Still', note: 'The game has one picture for him, and his throne is part of it.' }] }, { id: 'courtyard-guard', object: 'Courtyard guard', sequences: [['guard-1', 'Right, outer', 'left'], ['guard-2', 'Right, inner', 'left'], ['guard-3', 'Left, inner', 'right'], ['guard-4', 'Left, outer', 'right']].map(([layer, title, drawn]) => ({ layer, title, drawn, note: 'The game puts each of the four guards together a little differently, so each has its own picture.' })) },
        ...['back', 'front'].map(r => ({ layer: `monks-${r}-row`, id: `courtyard-monks-${r}-row`, object: `Courtyard monks, ${r} row`, sequences: [
          { title: 'Sway', pictures: [0, 6], ticks: 8, note: 'Six pictures from the table at 0xf0a.' },
          { title: 'Clap when a fighter wins', pictures: [6, 12], ticks: 8, note: 'Six pictures from the table at 0xf22. The program swaps the tables once a fighter has won the round, until the stage goes away.' }] }))] }, replaces: monks.replaces, draw: (t, stage, camera, blocks) => monks.draw(t, blocks) };
    }
    case 0x695: return { ticks: 1, step: 1, loops: false, draw: () => [] };       // nothing moves
    default: throw new Error(`unknown stage set-up routine ${game.codeNear(setup)}`);
  }
}

/** Everything to draw at tick `t` with the fighters' camera at `camera`, in drawing order and in screen coordinates. */
function sceneAt(game, stage, pieces, t, camera, only = null) {
  const all = [], swapped = [];
  for (const layer of stage.layers) for (const b of game.layers.get(layer.name).blocks) {
    const block = { ...b, x: b.x + layer.x, y: b.y + layer.y, list: layer.list };
    if (pieces.replaces?.(block, layer.list)) swapped.push({ block, list: layer.list }); else all.push(block);
  }
  all.push(...pieces.draw(t, stage, camera, swapped));
  return DRAW_ORDER.filter(l => only === null || l === only).flatMap(list => all.filter(i => i.list === list).sort(byDepth)
    .map(i => (i.fixed ? i : { ...i, x: i.x - cameraOf(stage, list, camera), y: i.y - stage.y })));
}

/** Paint a scene on a box of the screen. `sky` null leaves the background see-through. */
function paint(items, { left = 0, top = 0, width = VIEW.width, height = VIEW.height, sky = null } = {}) {
  const rgba = Buffer.alloc(width * height * 4);
  if (sky) for (let o = 0; o < rgba.length; o += 4) { rgba[o] = sky[0]; rgba[o + 1] = sky[1]; rgba[o + 2] = sky[2]; rgba[o + 3] = 255; }
  for (const i of items) {
    const { width: w, height: h, indices, opaqueMask } = i.picture;
    for (let y = 0; y < h; y++) {
      const oy = i.y - top + (i.flipY ? h - 1 - y : y);
      if (oy < 0 || oy >= height) continue;
      for (let x = 0; x < w; x++) {
        const ox = i.x - left + (i.flipX ? w - 1 - x : x);
        if (ox < 0 || ox >= width || !opaqueMask[y * w + x]) continue;
        const c = i.palette.colours[indices[y * w + x] - 1], o = (oy * width + ox) * 4;
        if (!c) throw new Error('a stage picture uses a colour that does not exist');
        rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; rgba[o + 3] = 255;
      }
    }
  }
  return rgba;
}
/** The smallest box around drawn things. */
function boxOf(items) {
  const left = Math.min(...items.map(i => i.x)), top = Math.min(...items.map(i => i.y));
  return { left, top, width: Math.max(...items.map(i => i.x + i.picture.width)) - left, height: Math.max(...items.map(i => i.y + i.picture.height)) - top };
}

/**
 * A stage as separate pieces that move by themselves, for a scene that repeats without a jump. Things that stand still are merged.
 * Clouds come back every 459 pixels, so copies that far apart fill any width. Returns the still back picture and, from back to
 * front, layers with `frames` ({rgba, box}) and `steps` ([frame, ticks]), `period` (ticks to drift one gap) or a `path`.
 */
const CLOUD_GAP = 459;
function livingScene(items, living, ticks, box, sky, view = null) {
  const actors = living.actors?.(items, view) ?? [], actorOf = new Map(actors.flatMap(a => a.items.map(i => [i, a]))), seen = new Set();
  const layers = [], clouds = new Map(), shot = (list, b = boxOf(list)) => ({ rgba: paint(list, b), box: b });
  let run = [], back = null, flown = false;
  const flush = () => {
    if (back === null) back = paint(run, { ...box, sky });
    else if (run.length) layers.push({ name: 'scenery', front: run[0].list === 0, frames: [shot(run, box)] });
    run = [];
  };
  const fly = () => {
    const f = living.flyers, right = box.left + box.width, wide = Math.max(...f.pictures.map(p => p.width)), from = Math.min(f.from, box.left - wide), slide = Math.ceil((right - from) / f.speed);
    const every = Math.floor((ticks - f.first) / f.pictures.length);
    if (every < slide + f.pause) throw new Error('the silhouettes do not fit in the loop');
    f.pictures.forEach((p, i) => { const start = f.first + i * every; layers.push({ name: `silhouette-${i + 1}`, frames: [shot([{ picture: p, palette: f.palette, x: 0, y: f.y }])], shown: [start, start + slide], path: [[start, from], [start + slide, from + slide * f.speed]] }); });
  };
  for (const i of items) {
    if (actorOf.has(i)) {
      const a = actorOf.get(i);
      if (!seen.has(a)) { seen.add(a); flush(); layers.push({ name: a.name, frames: a.frames.map(f => shot(f)), steps: a.steps }); }
      continue;
    }
    if (i.drift === undefined && !i.cycle) { if (run.length && (i.list === 0) !== (run[0].list === 0)) flush(); run.push(i); continue; }   // list 0 is drawn over the fighters
    if (i.drift !== undefined) {
      if (clouds.has(i.drift)) { clouds.get(i.drift).push(i); continue; }
      flush();
      if (living.flyers && !flown) { flown = true; fly(); }
      const parts = [i], layer = { name: `cloud-${i.drift + 1}`, parts };
      clouds.set(i.drift, parts); layers.push(layer);
      continue;
    }
    flush();
    const { block: b, pictures, dwell } = i.cycle, dx = i.x - placed(i.picture, b.x, b.y, b.flipX).x, dy = i.y - placed(i.picture, b.x, b.y, b.flipX).y;
    layers.push({ name: 'flame', front: i.list === 0, steps: range(24).map(k => [k % 8, dwell]), frames: pictures.map(p => { const o = placed(p, b.x, b.y, b.flipX); return shot([{ ...i, picture: p, x: o.x + dx, y: o.y + dy }]); }) });
  }
  flush();
  const all = layers.flatMap(l => {
    if (!l.parts) return [l];
    const frame = shot(l.parts), b = frame.box, turns = Math.max(1, Math.round(ticks * living.speeds[+l.name.slice(6) - 1] / CLOUD_GAP)), copies = [];
    for (let x = b.left - CLOUD_GAP * Math.ceil((b.left + CLOUD_GAP - box.left) / CLOUD_GAP + 1); x < box.left + box.width; x += CLOUD_GAP) if (x + CLOUD_GAP + b.width > box.left) copies.push(x - b.left);
    return copies.map((shift, n) => ({ name: `${l.name}-copy-${n + 1}`, frames: [frame], shift, period: ticks / turns, gap: CLOUD_GAP }));
  });
  return { back, layers: all, first: flatten(back, all, box) };
}
/** The picture of a living scene at its first moment. */
function flatten(back, layers, box) {
  const out = Buffer.from(back);
  for (const l of layers) {
    if (l.shown) continue;                      // silhouettes come later
    const { rgba, box: b } = l.frames[0], left = b.left + (l.shift ?? 0) - box.left, top = b.top - box.top;
    for (let y = Math.max(0, -top); y < b.height && y + top < box.height; y++) for (let x = Math.max(0, -left); x < b.width && x + left < box.width; x++) {
      const o = (y * b.width + x) * 4;
      if (rgba[o + 3]) rgba.copy(out, ((y + top) * box.width + x + left) * 4, o, o + 4);
    }
  }
  return out;
}
module.exports = { livingScene, VIEW, readStage, cameraOf, byDepth, placed, piecesOf, sceneAt, paint, boxOf };
