'use strict';
/**
 * MK2 stages the way the game builds them, read from MK2.EXE (addresses belong to that build).
 *
 * A stage record holds: picture file, sky colour, floor line, camera height, camera start and limits, a set-up routine, nine scroll
 * speeds, the order of drawing and the layers. Every layer sits in one of eight lists with its own camera. All cameras start at the
 * same place, except those of the layers that the record names again at its end: these start in the middle of their layer. Some
 * stages have a floor stored as one raw picture, 896 pixels wide, whose rows scroll at different speeds.
 */
const { level } = require('./mk1-formats.cjs');
const { VIEW, byDepth, placed, paint, boxOf } = require('./mk1-stages.cjs');
const LIST_ZERO = 0xd4350, CAMERA_ZERO = 0xd432c, FIGHTERS = 0xd4358, FLOOR_WIDTH = 896, FLOOR_CENTRE = 0x120;
const range = n => Array.from({ length: n }, (_, i) => i);
/** The game places objects in arcade coordinates and takes a quarter off both. */
const scaled = v => v - (v >> 2);

function readStage(game, index, at = game.u32(game.AT.stages + 4 * index)) {
  const { u16, i16, u32, i32 } = game, speeds = u32(at + 20), word = u16(at + 4), layers = [], start = i16(at + 10);
  const list = head => { const n = (LIST_ZERO - head) / 4; return Number.isInteger(n) && n >= 0 && n < 8 ? n : null; }, camera = a => (CAMERA_ZERO + 2 - a) / 4;
  let q = at + 32;
  for (let n = 0; ![0xffffffff, 0xfffffffe].includes(u32(q)); n++) {
    if (u32(q) === 1) { q += 4; continue; }
    layers.push({ ...game.layer(u32(q)), x: i16(q + 4), y: i16(q + 6), list: n });
    q += 8;
  }
  const starts = Array(8).fill(start), centred = [];
  if (u32(q) === 0xfffffffe) for (q += 4; u32(q); q += 8) { const n = (CAMERA_ZERO - u32(q + 4)) / 4, l = layers.find(x => x.at === u32(q)); starts[n] = (u16(u32(q)) >> 1) - 0x9f; centred.push(l?.name ?? null); }
  const order = [];
  for (let d = u32(at + 24); u32(d);) {
    const v = i32(d);
    if (v === -1) { const ref = u32(game.AT.floors + 4 * index); order.push({ kind: 'floor', camera: camera(u32(d + 4)), y: u32(d + 8), rows: Math.min(u32(d + 12), VIEW.height - u32(d + 8) + i16(at + 8)), file: ref >>> 24, at: ref & 0xffffff }); d += 16; }        // rows below the screen are never drawn
    else if (v < 0) { order.push({ kind: 'shadows' }); d += 4; }
    else { const n = list(v); order.push(v === FIGHTERS ? { kind: 'fighters' } : n === null ? { kind: 'other', head: v } : { kind: 'list', list: n, camera: camera(u32(d + 4)) }); d += 8; }
  }
  return { index, at, sky: [level(word, 10), level(word, 5), level(word, 0)], floor: i16(at + 6), y: i16(at + 8), start: starts[0], left: i16(at + 12), right: i16(at + 14), setup: u32(at + 16), layers, starts, centred, order,
    speed: range(8).map(n => i32(speeds + 4 * (7 - n)) / (i32(speeds + 28) || 1)) };
}

/** The camera of one list when the fighters' camera is at `x`. */
const cameraOf = (stage, n, x) => stage.starts[n] + Math.trunc((x - stage.start) * stage.speed[n]);

/**
 * The floor for a camera position, as a picture on the plane of its own camera. Each row is shifted a little more than the one above.
 * The game copies every row in one go from the shifted place (0x13d72), so where a row ends its neighbour in the file goes on.
 */
function floorPicture(game, floor, camera) {
  const bytes = game.files[floor.file].bytes, skew = Math.trunc((FLOOR_CENTRE - camera) * 65536 / 0x70), shift = range(floor.rows).map(r => (skew * r) >> 16);
  const left = Math.min(...shift), width = FLOOR_WIDTH + Math.max(...shift) - left, indices = new Uint8Array(width * floor.rows), opaqueMask = new Uint8Array(width * floor.rows);
  for (let r = 0; r < floor.rows; r++) {
    const from = floor.at + r * FLOOR_WIDTH - shift[r] + left;
    for (let x = 0; x < width; x++) if (from + x >= floor.at && from + x < bytes.length) { indices[r * width + x] = bytes[from + x]; opaqueMask[r * width + x] = bytes[from + x] ? 1 : 0; }
  }
  return { left, picture: { width, height: floor.rows, indices, opaqueMask } };
}

/**
 * The stage with its short back layers carried on to both sides, for a picture as wide as the camera can go. Slow layers are only as wide as
 * the game needs them; lined up at full width they end in the middle of the picture. `wide` names the lists to carry on: `true` mirrors the whole
 * layer again and again, or { strip: width of the mirrored part, cut: [left, right] pixels where the ends are ragged, below: only blocks from
 * this height on the screen, other: true to take the left strip from the right end,
 * plain: true to repeat without mirroring }.
 */
function widened(stage, from, to, wide) {
  const layers = [...stage.layers];
  for (const [key, how] of Object.entries(wide)) {
    const { strip: part, cut = [0, 0], below = -Infinity, other, plain } = how === true ? {} : how;
    const list = Number(key), order = stage.order.find(o => o.kind === 'list' && o.list === list), c = stage.starts[order.camera], own = stage.layers.filter(l => l.list === list);
    const blocks = own.flatMap(l => l.blocks.map(b => ({ ...b, x: b.x + l.x, y: b.y + l.y, right: b.x + l.x + b.picture.width }))).filter(b => b.y - stage.y >= below);
    const left = Math.min(...blocks.map(b => b.x)), right = Math.max(...blocks.map(b => b.right)), more = [], first = left + cut[0], last = right - cut[1], width = Math.min(part ?? Infinity, last - first);
    const carry = (edge, side, end) => {        // side -1: to the left of `edge`, 1: to the right
      const near = side < 0 && !other ? first : last - width, strip = blocks.filter(b => (part ? b.x >= near && b.right <= near + width : b.x < near + width && b.right > near));
      if (!strip.length) throw new Error(`no blocks to carry on in list ${list}`);
      for (let k = 0; side < 0 ? edge - k * width > end : edge + k * width < end; k++) {
        const to = side < 0 ? edge - (k + 1) * width : edge + k * width, turn = !plain && k % 2 === 0;
        more.push(...strip.map(({ right: r, ...b }) => ({ ...b, x: turn ? to + near + width - r : to + b.x - near, flipX: turn ? !b.flipX : b.flipX })));
      }
    };
    if (first - c > from) carry(first, -1, from + c);
    if (last - c < to) carry(last, 1, to + c);
    if (more.length) layers.push({ ...own[0], name: `${own[0].name}, carried on`, x: 0, y: 0, blocks: more });
  }
  return { ...stage, layers };
}

/** The colours of a table while the game turns part of them round: `first` and `count` colours, one step every `ticks`. */
function cycled(palette, { first, count, ticks, forward }, t) {
  const k = Math.floor(t / ticks) % count, colours = [...palette.colours];
  for (let i = 0; i < count; i++) colours[first + i] = palette.colours[first + (forward ? i + k : i - k + count) % count];
  return { ...palette, colours };
}

/** Everything to draw at tick `t` with the fighters' camera at `camera`, in drawing order and in screen coordinates. */
function sceneAt(game, stage, pieces, t, camera, keep = () => true) {
  const extra = pieces.draw(t, stage, camera), out = [];
  for (const o of stage.order) {
    if (o.kind === 'floor') {
      const c = cameraOf(stage, o.camera, camera), f = floorPicture(game, o, c);
      out.push({ picture: f.picture, palette: game.paletteAt(pieces.floorColours), x: f.left - c, y: o.y - stage.y, list: 'floor', depth: 0, order: 0 });
    } else if (o.kind === 'fighters') out.push({ fighters: true });
    else if (o.kind === 'list') {
      const c = cameraOf(stage, o.camera, camera), items = extra.filter(i => i.list === o.list);
      for (const l of stage.layers.filter(x => x.list === o.list)) for (const b of l.blocks) items.push({ ...b, x: b.x + l.x, y: b.y + l.y, list: l.list, layer: l.name });
      out.push(...items.sort(byDepth).map(i => ({ ...i, x: i.x - c, y: i.y - stage.y })));
    }
  }
  const front = out.findIndex(i => i.fighters);
  const cycle = pieces.cycle, table = cycle && game.paletteAt(cycle.table), turned = cycle && cycled(table, cycle, t);
  return out.map((i, n) => (i.fighters ? i : { ...i, front: front >= 0 && n > front, palette: i.palette === table ? turned : i.palette })).filter(i => !i.fighters && keep(i));
}

/** Which picture of a list of [picture, ticks] steps is up at tick `t`; the list repeats. */
function stepAt(steps, t) {
  let left = t % steps.reduce((n, s) => n + s[1], 0);
  return steps.find(s => (left -= s[1]) < 0)[0];
}
const even = (n, ticks) => range(n).map(i => [i, ticks]);
/** Up and down of the floating monks: the speed runs between 0.375 pixels a tick down and up, 768/65536 more or less every tick. */
const BOB = (() => { const out = [0]; let v = 0x3000, y = 0, add = 0x300; while (out.length <= 128) { v += add; y += v; if (v >= 0x6000) add = -0x300; else if (v <= -0x6000) add = 0x300; out.push(y / 65536); } return out; })();
const bob = t => Math.floor(BOB[t % 128]);

/**
 * Where a picture of a piece goes. The program gives the top left corner of the first picture (0x12dc5), and keeps the object point of the
 * pictures in place when it changes them (0x41b28).
 */
const pieceAt = (p, s, x, y) => {
  const first = p.frames.find(f => f.length)[0];
  return placed(s, x + (p.flipX ? first.width - 1 - first.x : first.x), y + first.y, p.flipX);
};

/**
 * The moving pieces of a stage: { name, list, frames (each a list of parts), steps, at(t) => [x, y], ... }. Places and waits are read
 * from the set-up routine of the stage; `person` marks people, `random` what the game leaves to chance and we had to choose.
 */
function piecesOf(game, stage) {
  const sprite = o => { const s = game.sprites.get(o); if (!s) throw new Error(`no stage picture at ${o.toString(16)}`); return s; };
  const pictures = (at, n) => range(n).map(i => game.frameParts(game.u32(at + 4 * i)).map(sprite)), one = o => [[sprite(o)]], start = stage.start;
  const parked = (x, y) => () => [scaled(x), scaled(y)];
  const monk = (name, x, y, script) => ({ name, list: 0, frames: pictures(script, 7), steps: even(7, 6), at: t => [scaled(x), scaled(y) + bob(t)], period: 128, person: true });
  const cycle = (table, first, count, ticks, forward) => ({ table, first, count, ticks, forward });
  const make = (floorColours, ticks, pieces, more = {}) => {
    const colour = game.paletteAt(floorColours);
    const placedParts = (p, t) => { const [x, y] = p.at(t); return p.frames[stepAt(p.steps, t)].map((s, i) => ({ picture: s, palette: s.ownPalette ? game.paletteAt(s.ownPalette) : colour, ...pieceAt(p, s, x, y), flipX: p.flipX, list: p.list, depth: p.depth ?? 0, order: 1000 + i, piece: p })); };
    return { floorColours, ticks, pieces, draw: t => pieces.filter(p => !p.shown || p.shown(t)).flatMap(p => placedParts(p, t)), plus: extra => make(floorColours, ticks, [...pieces, ...extra], more), ...more };
  };
  switch (stage.index) {
    case 0: return make(0x374ea, 78, [], { cycle: cycle(0x374ea, 0x43, 13, 6, true), about: 'The acid moves by turning 13 of its colours round, one step every 6 ticks.' });
    case 1: {
      // Both birds start outside the picture, cross it once, wait 96 ticks and start again; looked at every 6 ticks.
      const flight = (from, speed, passed) => { let n = 0; do n += 6; while (!passed(from + speed * n)); return { from, speed, crossing: n, period: n + 96 }; };
      const cam = stage.starts[4], right = flight(scaled(cam - 0x40), 0.75, x => x - (cam + 0x13f) >= 0x30), left = flight(scaled(cam + 0x290), -1.5, x => cam - x >= 0x6c);
      const bird = (name, f, y, table, flipX) => ({ name, list: 4, frames: pictures(table, 8), steps: even(8, 6), flipX, period: f.period, at: t => [Math.floor(f.from + f.speed * Math.min(t % f.period, f.crossing)), scaled(y)] });
      return make(0x37772, right.period * 3, [bird('bird-to-the-right', right, 0x60, 0x67814, true), bird('bird-to-the-left', left, 0x4f, 0x677ec, false)], { about: 'Two birds cross the sky again and again.' });
    }
    case 2: return make(0x379fc, 40, [], { cycle: cycle(0x379fc, 0x4a, 5, 8, true), about: 'Five colours turn round, one step every 8 ticks.' });
    case 3: {
      const drift = (x, speed) => t => { let v = x; for (let k = 0; k <= t; k += 2) { v += speed; if (v >= 0x220) v -= 0x120; } return v; };
      const row = (list, name, x, y, speed) => [[0x679a0, 0, 0, true], [0x679a0, 0x60, 0, false], [0x679b0, 0xc0, 0x2c, false], [0x679b0, 0x120, 0x2c, true]].map(([o, dx, dy, flipX], i) => ({ name: `${name}-${i + 1}`, cloud: true, list, frames: one(o), steps: [[0, 1]], flipX, period: 0x240 / speed, at: t => [drift(scaled(x + dx), speed)(t), scaled(y + dy)] }));
      return make(0x37814, 1152, [...row(7, 'far-cloud', 0x200, 0x1b, 2), ...row(6, 'near-cloud', 0x170, 0x50, 4), { ...monk('floating-monk', 0x240, 0x63, 0x66490), list: 4 }], { about: 'Clouds pass behind the windows in two rows, 1 and 2 pixels a tick, and a monk floats up and down.' });
    }
    case 4: {
      const wait = 224, faces = [0x106, 0x232, 0x352].map((x, i) => ({ name: `tree-face-${i + 1}`, list: 0, frames: pictures(0x66d38, 20), steps: [[0, wait], ...even(20, 5)], at: parked(x, 0x65) }));
      // SETUP+0xc0: one of the two looks round a tree in one fight out of ten, up to three times: 12 ticks out, 64 of rest, 12 back.
      const peek = (name, o, x, speed, from) => ({ name, person: true, list: 4, frames: one(o), steps: [[0, 1]], shown: () => true, hold: from, at: t => { const k = t % 1944 - from; return [start + x + Math.trunc(speed * (k < 0 ? 0 : k < 12 ? k : k < 76 ? 12 : k < 88 ? 88 - k : 0)), stage.y + 0x50]; } });
      return make(0x376d0, 1944, [...faces, peek('smoke', 0x66f7c, 0x54, -1.5, 480), peek('jade', 0x66f6c, 0x66, 1.5, 1452)], { random: 'In the game Smoke or Jade, never both, looks round a tree in about one fight out of ten; here both do so in turn. The faces roar after a random wait of 129 to 320 ticks, here always 224.', about: 'The faces in the trees roar together.' });
    }
    case 5: return make(0x3762e, 360, [[0x46, true], [0xc7, false], [0x348, true]].map(([x, flipX], i) => ({ name: `pouring-metal-${i + 1}`, list: 2, frames: pictures(0x668d4, 12), steps: even(12, 6), flipX, at: parked(x, 0x66) })), { cycle: cycle(0x3762e, 0x4a, 5, 6, false), about: 'Molten metal pours down, and its glow is five colours that turn round, one step every 6 ticks.' });
    case 6: return make(0x37958, 420, [['bridge-fighter', 0x68afc, 0x18e, 0x7c], ['burning-fighter', 0x68b20, 0x1ae, 0x73]].map(([name, table, x, y]) => ({ name, person: true, list: 3, frames: pictures(table, 7), steps: even(7, 6), at: parked(x, y) })), { about: 'Two small figures fight on the far bridge.' });
    case 7: {
      const small = (name, x) => ({ name, person: true, list: 3, depth: 2, frames: range(7).map(i => [sprite(game.u32(0x664d8 + 4 * i))]), steps: range(7).map(i => [i, i === 6 ? 12 : 6]), at: parked(x + stage.starts[4], 0x85) });
      const bolt = { name: 'lightning', list: 6, frames: [[], ...pictures(0x664f8, 6)], steps: [[0, 112], ...range(2).flatMap(() => range(6).map(i => [i + 1, i === 5 ? 6 : 3]))], at: parked(0xca, 0x86) };
      return make(0x3758c, 2688, [{ ...monk('floating-monk-1', 0x230, 0x5e, 0x664b4), list: 3 }, { ...monk('floating-monk-2', 0x318, 0x5e, 0x664b4), list: 3 }, small('walking-monk-1', 0x125), small('walking-monk-2', 0x165)], { bolt, about: 'Two large monks float up and down and two small ones stand on the steps. The program also starts a flash of lightning in the portal, but it puts it on a plane where no camera position shows it, so it is left out here.' });
    }
    case 8: {
      const prisoner = (name, table, n, x, y, wait) => ({ name, person: true, list: 0, frames: pictures(table, n), steps: [[0, wait], ...even(n, 8)], at: () => [start + x, stage.y + y] });
      const people = (x, i) => ({ name: `crowd-${i + 1}`, crowd: true, list: 5, frames: [[sprite(0x68688)], [sprite(0x68698)]], steps: [[0, 8], [1, 8], [0, 8]], at: parked(x, 0x85) });
      return make(0x378b6, 480, [...[0x12b, 0x1a4, 0x21d, 0x296, 0x30f, 0x388].map(people),
        prisoner('sonya', 0x68578, 9, 0x147, 0x44, 48), prisoner('kano', 0x685c8, 7, -0x66, 0x45, 40), { name: 'shao-kahn', person: true, list: 0, frames: one(0x686b8), steps: [[0, 1]], at: () => [start + 0x7b, stage.y + 0x2b] }],
      { carriedOn: [-4, -3, -2, -1, 6, 7, 8].map(k => ({ ...people(0x12b + 0x79 * k, k + 10), carriedOn: true })), random: 'The prisoners move after a random wait of 33 to 52 ticks, here always 48 for Sonya and 40 for Kano.', about: 'The crowd changes between two pictures. Shao Kahn sits on his throne unless he is one of the two fighters.' });
    }
    case 9: return make(0x374ea, 1, [], { about: 'Nothing moves here.' });
    default: throw new Error(`stage ${stage.index} is not a place to fight`);
  }
}
module.exports = { VIEW, LIST_ZERO, scaled, readStage, cameraOf, floorPicture, cycled, widened, sceneAt, piecesOf, stepAt, bob, paint, boxOf, pieceAt, range };
