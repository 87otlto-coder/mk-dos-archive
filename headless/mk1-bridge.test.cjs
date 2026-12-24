'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), zlib = require('node:zlib');
const { replayStream, composeSteps, encodePng, dwellSites, pickDwell, soundCode } = require('./mk1-bridge.cjs');
const at = events => events.map((e, i) => ({ watcomOffset: 100 + i, ...e }));
const frame = (t, noSleep = false) => ({ kind: 'frame', frameTargetWatcomOffset: t, noSleep });

test('moves add up, and a flipped object moves the other way', () => {
  const r = replayStream({ termination: 'END', events: at([frame(1), { kind: 'adjust-x', x: 12 }, { kind: 'flip-multi' }, frame(2), { kind: 'adjust-xy', x: 5, y: -3 }, frame(3), { kind: 'end' }]) });
  assert.deepEqual(r.steps.map(s => [s.target, s.x, s.y, s.flipped]), [[1, 0, 0, false], [2, 12, 0, true], [3, 7, -3, true]]);
  assert.equal(r.loops, false);
});
test('a frame that is not waited for shows only when it is the last one', () => {
  const run = events => replayStream({ termination: 'END', events: at(events) }).steps.map(s => [s.target, s.held]);
  assert.deepEqual(run([frame(1), frame(2, true), { kind: 'end' }]), [[1, false], [2, true]]);
  assert.deepEqual(run([frame(1, true), frame(2), { kind: 'end' }]), [[2, false]]);
});
test('loop start is a step number, and drifting loops are reported', () => {
  const events = at([frame(1), { kind: 'adjust-x', x: 2 }, frame(2), { kind: 'jump' }]);
  const r = replayStream({ termination: 'LOOP', loopTargetWatcomOffset: 101, events });
  assert.equal(r.loopStart, 1);
  assert.equal(r.loopIsClosed, false);
  assert.equal(replayStream({ termination: 'LOOP', loopTargetWatcomOffset: 100, events: at([frame(1), { kind: 'jump' }]) }).loopIsClosed, true);
});
test('parts are placed by the object position inside each picture', () => {
  const part = (x, y, v) => ({ width: 2, height: 1, x, y, indices: Uint8Array.of(v, v + 1), opaqueMask: Uint8Array.of(1, 1), colour: n => [n, 0, 0] });
  const steps = [{ target: 1, x: 0, y: 0, flipped: false }, { target: 1, x: 0, y: 0, flipped: true }];
  const c = composeSteps(steps, () => [part(2, 0, 1), part(0, -1, 3)]);
  assert.deepEqual([c.width, c.height, c.anchor], [5, 2, [2, 0]]);
  const reds = c.frames.map(f => Array.from({ length: 10 }, (_, i) => f[i * 4]));
  assert.deepEqual(reds[0], [1, 2, 0, 0, 0, 0, 0, 3, 4, 0]);
  assert.deepEqual(reds[1], [0, 0, 0, 2, 1, 0, 4, 3, 0, 0]);      // mirrored around the object pixel, which stays in its column
});
test('PNG output holds the exact pixels', () => {
  const rgba = Buffer.from([1, 2, 3, 255, 0, 0, 0, 0]), png = encodePng(2, 1, rgba), at = png.indexOf('IDAT');
  assert.deepEqual(zlib.inflateSync(png.subarray(at + 4, at + 4 + png.readUInt32BE(at - 4))), Buffer.concat([Buffer.from([0]), rgba]));
});
test('waits are read only from the transfer that follows a table lookup', () => {
  const exe = new Uint8Array(400), v = new DataView(exe.buffer), names = { GET_CHAR_ANI: 200, MFRAMEW: 210, PRCSLP: 220, HERE: 0, END: 399 };
  const call = (p, op, to) => { exe[p] = op; v.setInt32(p + 1, to - p - 5, true); };
  const lookup = (p, index) => { exe[p] = 0xc7; exe[p + 1] = 5; v.setUint32(p + 2, 0x999, true); v.setUint32(p + 6, index, true); call(p + 10, 0xe8, 200); };
  lookup(10, 7); exe[25] = 0xb8; v.setUint32(26, 3, true); call(30, 0xe9, 210);
  lookup(80, 8); exe[95] = 0xb8; v.setUint32(96, 9, true); call(100, 0xe8, 220); call(105, 0xe9, 210);
  assert.deepEqual(dwellSites(exe, 0, Object.entries(names).map(([name, offset]) => ({ name, offset })), 0x999), { 7: [{ dwell: 3, near: 'HERE' }] });
  assert.equal(pickDwell([{ dwell: 4 }, { dwell: 2 }, { dwell: 4 }]), 4);
  assert.equal(pickDwell([]), null);
});
test('sound words pick a bank with the top bit', () => {
  assert.equal(soundCode(0x020610c0), 0xc0);
  assert.equal(soundCode(0x820c307e), 0x17e);
});
test('a jump lasts as long as it is in the air, whatever its pictures do', () => {
  const { playUntil } = require('./mk1-bridge.cjs'), run = (n, loops, loopStart = 0) => playUntil({ steps: Array.from({ length: n }, (_, target) => ({ target })), loops, loopStart, loopIsClosed: true, callbacks: [] }, { each: 3, until: 10 });
  assert.deepEqual(run(3, false).steps.map(s => [s.target, s.ticks]), [[0, 3], [1, 3], [2, 4]]);
  assert.deepEqual(run(1, false).steps.map(s => s.ticks), [10]);
  assert.deepEqual(run(3, true, 1).steps.map(s => [s.target, s.ticks]), [[0, 3], [1, 3], [2, 3], [1, 1]]);
  assert.equal(run(3, true).loops, false);
});
