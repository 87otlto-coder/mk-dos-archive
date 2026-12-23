'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { joinParts } = require('./mk1-bridge.cjs');
const { livingScene, readStage, cameraOf, sceneAt, paint, boxOf } = require('./mk1-stages.cjs');
const { layerNote } = require('./mk1-stage-export.cjs');
const LIB = require('./mk1-bridge-library.json');

const frame = (target, noSleep = false) => ({ kind: 'frame', frameTargetWatcomOffset: target, noSleep });
const part = (start, next, events, termination = 'END') => ({ start, next, events: [...events, { kind: 'end' }], termination });

test('parts become one move with its waits, holds and moved position', () => {
  const m = joinParts([part(0, 10, [frame(1), { kind: 'adjust-xy', x: 5, y: -2 }, frame(2)]), part(10, 20, [frame(3)])], { waits: [3, 4], holds: [32] }, 9);
  assert.deepEqual(m.steps.map(s => [s.target, s.x, s.y, s.ticks]), [[1, 0, 0, 3], [2, 5, -2, 35], [3, 5, -2, 4]]);
  assert.deepEqual([m.loops, m.spans.map(s => s.first_frame)], [false, [0, 2]]);
});
test('a frame without a wait lasts only as long as the hold, and air time fills the last frame', () => {
  assert.deepEqual(joinParts([part(0, 10, [frame(1), frame(2, true)]), part(10, 20, [frame(3)])], { waits: [3, 4], holds: [7] }, 9).steps.map(s => s.ticks), [3, 7, 4]);
  assert.deepEqual(joinParts([part(0, 10, [frame(1), frame(2)]), part(10, 20, [frame(3)])], { waits: [3], air: 16 }, 9).steps.map(s => s.ticks), [3, 13, 3]);
});
test('a last part that runs on into an earlier part makes a loop', () => {
  const m = joinParts([part(0, 10, [frame(1)]), part(10, 20, [frame(2)]), part(20, 10, [frame(3)])], {}, 4);
  assert.deepEqual([m.loops, m.loopStart, m.loopIsClosed], [true, 1, true]);
});

/** A stage record at 0: list 1 and list 3 used, list 2 left free. The scroll table is at 100, first list pointer 504. */
const words = Buffer.alloc(200);
[[4, 0], [6, 200], [8, 10], [10, 50], [12, 0], [14, 100]].forEach(([o, v]) => words.writeInt16LE(v, o));
[[16, 777], [20, 100], [24, 504], [28, 60], [36, 1], [40, 70]].forEach(([o, v]) => words.writeUInt32LE(v, o));
[[32, 0], [34, 0], [44, 48], [46, 10]].forEach(([o, v]) => words.writeInt16LE(v, o));
words.writeUInt32LE(0xffffffff, 48);
words.writeInt32LE(0x20000, 100 + 4 * 7); words.writeInt32LE(0x10000, 100 + 4 * 5);
const picture = v => ({ width: 1, height: 1, indices: Uint8Array.of(v), opaqueMask: Uint8Array.of(1) }), palette = { name: 'p', colours: [[1, 1, 1], [2, 2, 2]] };
const block = (v, x, y, depth, order = 0) => ({ picture: picture(v), palette, x, y, depth, order, flipX: false, flipY: false });
const game = { dataAt: n => ({ T_MOD: 0, BAK0MODS: 500 })[n], u16: o => words.readUInt16LE(o), u32: o => words.readUInt32LE(o), nameAt: new Map([[60, 'near'], [70, 'far']]),
  layers: new Map([['near', { blocks: [block(1, 60, 20, 5)] }], ['far', { blocks: [block(2, 12, 10, 5)] }]]) };

test('layers get their lists and scroll at their own speed around the starting camera', () => {
  const stage = readStage(game, 'T_MOD'), still = { draw: () => [] };
  assert.deepEqual(stage.layers.map(l => [l.name, l.list]), [['near', 1], ['far', 3]]);
  assert.deepEqual([cameraOf(stage, 1, 70), cameraOf(stage, 3, 70), cameraOf(stage, 2, 70)], [70, 60, 50]);
  assert.match(layerNote(stage, 'far'), /50%/);
  assert.deepEqual(sceneAt(game, stage, still, 0, 50).map(i => [i.x, i.y]), [[10, 10], [10, 10]]);              // far first, then near
  assert.deepEqual(sceneAt(game, stage, still, 0, 54).map(i => i.x), [8, 6]);
  const items = sceneAt(game, stage, still, 0, 50), box = boxOf(items);
  assert.deepEqual([box.left, box.width, paint(items, box)[0], paint([], { width: 1, height: 1, sky: [9, 8, 7] })[1]], [10, 1, 1, 8]);
});
test('things fixed to the screen ignore the camera, and swapped blocks are not drawn twice', () => {
  const stage = readStage(game, 'T_MOD');
  const pieces = { replaces: b => b.list === 1, draw: (t, s, camera, blocks) => [{ ...block(2, 3, 4, 0), list: 9, fixed: true }, ...blocks.map(({ block: b, list }) => ({ ...b, list, picture: picture(2) }))] };
  const items = sceneAt(game, stage, pieces, 0, 90);
  assert.deepEqual(items.map(i => [i.x, i.picture.indices[0]]), [[3, 2], [-10, 2], [-30, 2]]);
});
test('a living scene keeps moving pieces apart, repeats clouds over the width, and starts with the right picture', () => {
  const cloud = { ...block(1, 5, 0, 0), fixed: true, drift: 0 }, back = block(2, 0, 0, 0), front = block(2, 9, 1, 0), wing = { ...picture(1), x: 0, y: 0 };
  const flyers = { pictures: [wing, wing], from: -80, y: 0, speed: 1.6, first: 32, pause: 288, palette };
  const box = { left: 0, top: 0, width: 600, height: 2 }, s = livingScene([back, cloud, front], { speeds: [0.4], flyers }, 4590, box, [9, 9, 9]);
  assert.deepEqual(s.layers.map(l => l.name), ['silhouette-1', 'silhouette-2', 'cloud-1-copy-1', 'cloud-1-copy-2', 'cloud-1-copy-3', 'scenery']);
  const clouds = s.layers.filter(l => l.period);
  assert.deepEqual(clouds.map(l => [l.shift, l.period, l.gap]), [[-459, 1147.5, 459], [0, 1147.5, 459], [459, 1147.5, 459]]);
  assert.deepEqual([s.first[5 * 4], s.first[464 * 4], s.first[0], s.first[4], s.first[(600 + 9) * 4]], [1, 1, 2, 9, 2]);
  assert.throws(() => livingScene([cloud], { speeds: [0.4], flyers }, 1000, box, [9, 9, 9]), /do not fit/);
});
test('people in a stage are kept as their own pieces with their own steps', () => {
  const man = { ...block(1, 5, 0, 0), list: 1 }, floor = { ...block(2, 0, 0, 0), list: 1 }, box = { left: 0, top: 0, width: 9, height: 1 };
  const actors = items => [{ name: 'man', items: items.filter(i => i === man), frames: [[man], [{ ...man, x: 6 }]], steps: [[0, 8], [1, 5]] }];
  const s = livingScene([floor, man], { speeds: [], actors }, 13, box, [9, 9, 9]);
  assert.deepEqual(s.layers.map(l => [l.name, l.steps, l.frames.map(f => f.box.left)]), [['man', [[0, 8], [1, 5]], [5, 6]]]);
  assert.ok(s.first.equals(paint([floor, man], { ...box, sky: [9, 9, 9] })));
});
test('scenery in front of the fighters is a layer of its own', () => {
  const box = { left: 0, top: 0, width: 9, height: 1 }, at = (list, x) => ({ ...block(1, x, 0, 0), list });
  const s = livingScene([at(2, 0), at(1, 1), at(0, 2)], { speeds: [] }, 9, box, [9, 9, 9]);
  assert.deepEqual(s.layers.map(l => [l.name, l.front]), [['scenery', true]]);
});
test('the join settings name waits that fit together', () => {
  for (const j of [...Object.values(LIB.joins), ...Object.values(LIB.effectJoins)]) { assert.ok(!j.waits || (j.code && j.waits.every(w => w > 0))); assert.ok((j.holds?.length ?? 0) <= (j.waits?.length ?? 0)); }
});
