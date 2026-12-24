'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { clockOf, moveFacts, groundOf, groupOf, orderOf, drawnFacing, FACTS } = require('./mk1-facts.cjs');
const LIB = require('./mk1-bridge-library.json');

const facts = { families: ['Move', 'Hit'], fragmentsName: 'Bits', fragments: [2], facings: { ann: { drawn: 'right' } },
  moves: { 0: { family: 'Move', from: 'standing', to: 'standing' }, 1: { family: 'Hit', from: 'standing', to: 'floor', next: 0 }, 2: { family: 'Move', from: 'standing', to: 'standing' } },
  groups: { ann: { name: 'Ann', entries: ['x:ann'], sounds: ['0x0a'], evidence: 'Seen' } },
  fighters: { ANN: { ground: { offset: 9 }, moves: {}, events: { 1: [{ name: 'Ball appears', part: 2, sound: '0x0a' }, { name: 'Ball leaves', tick: 7 }] } } } };
const steps = n => Array.from({ length: n }, () => ({}));

test('a move carries its family, states, playback, follow-up and timed events', () => {
  const m = moveFacts({ fighter: 'ANN', slots: [1], ticks: 3, steps: [{}, {}, { ticks: 5 }], replay: { loops: false, spans: [{ first_frame: 0 }, { first_frame: 1 }], callbacks: [{ beforeStep: 2, symbol: 'WHOOSH' }] }, folderOf: s => `ann.${s}` }, facts);
  assert.deepEqual([m.fragment, m.move.family, m.move.starts, m.move.ends, m.move.playback, m.move.next, m.move.length_ticks], [false, 'Hit', 'standing', 'floor', 'hold', 'ann.0', 11]);
  assert.deepEqual(m.events.map(e => [e.name, e.step, e.tick, e.sound_code]), [['Part 2 starts', 1, 3, undefined], ['Ball appears', 1, 3, 10], ['Game calls WHOOSH', 2, 6, undefined], ['Ball leaves', 2, 7, undefined]]);
  assert.ok(m.events.every(e => e.time_status === 'estimated'));
  assert.deepEqual(clockOf([{}, { ticks: 1 }], 4), [0, 4, 5]);
});
test('a move can stay on its last picture or end facing the other way', () => {
  const own = { ...facts, moves: { ...facts.moves, 1: { family: 'Move', from: 'standing', to: 'ducking', stays: true, turns: true } } }, m = moveFacts({ fighter: 'ANN', slots: [1], ticks: 4, steps: steps(2), replay: { spans: [{ first_frame: 0 }, { first_frame: 1 }] } }, own).move;
  assert.deepEqual([m.playback, m.turns], ['hold', true]);
  assert.equal(moveFacts({ fighter: 'ANN', slots: [0], ticks: 4, steps: steps(2) }, own).move.turns, undefined);
});
test('partial and unknown sequences are kept as fragments, and unclassified fighters are left alone', () => {
  assert.equal(moveFacts({ fighter: 'ANN', slots: [2], ticks: 4, steps: steps(1) }, facts).fragment, true);
  const unknown = moveFacts({ fighter: 'ANN', slots: [77], ticks: 4, steps: steps(2), replay: { loops: true } }, facts);
  assert.deepEqual([unknown.move.family, unknown.move.status.purpose, unknown.move.playback, unknown.move.starts], ['Bits', 'unknown', 'loop', undefined]);
  assert.equal(moveFacts({ fighter: 'BOB', slots: [1], ticks: 4, steps: steps(1) }, facts), null);
  assert.throws(() => moveFacts({ fighter: 'ANN', slots: [1], ticks: 3, steps: steps(1), replay: { spans: [{ first_frame: 0 }] } }, facts), /no part 2/);
});
test('a fighter can have an own voice, an own rest slot and an own slot list', () => {
  const shared = { ...facts, events: { 1: [{ name: 'Voice', tick: 0, sound: '0x01' }] } }, fighters = own => ({ ...shared, fighters: { ANN: { moves: {}, ...own } } });
  const run = own => moveFacts({ fighter: 'ANN', slots: [1], ticks: 3, steps: steps(2), folderOf: s => `ann.${s}` }, fighters(own));
  assert.equal(run({}).events[0].sound_code, 1);
  assert.equal(run({ voices: { '0x01': '0x02' } }).events[0].sound_code, 2);
  assert.deepEqual([run({}).move.next, run({ stance: 9 }).move.next], ['ann.0', 'ann.9']);
  assert.deepEqual([run({ ownMoves: true }).fragment, run({ ownMoves: true }).events.length], [true, 0]);
  assert.equal(groupOf('mk1:sound:any', 99999).name, 'Sounds');
});
test('a known call gets its name and sound, and an event never points past the last picture', () => {
  const m = moveFacts({ fighter: 'ANN', slots: [0], ticks: 2, steps: steps(3), replay: { callbacks: [{ beforeStep: 1, symbol: 'YELL' }, { beforeStep: 3, symbol: null }] } }, { ...facts, calls: { YELL: { name: 'Voice', sound: '0x0b' } } });
  assert.deepEqual(m.events.map(e => [e.name, e.step, e.tick, e.sound_code]), [['Voice', 1, 2, 11], ['Game calls an unnamed routine', 2, 6, undefined]]);
});
test('ground contact is the lowest visible row from the object position', () => {
  const frame = row => { const b = Buffer.alloc(2 * 4 * 4); if (row !== null) b[(row * 2 + 1) * 4 + 3] = 255; return b; };
  assert.deepEqual(groundOf({ width: 2, height: 4, anchor: [0, 1], frames: [frame(3), frame(0), frame(null)] }), [3, 0, null]);
});
test('groups and facings come from the list alone', () => {
  assert.deepEqual([groupOf('x:ann', null, facts).name, groupOf('x:sound', 10, facts).id, groupOf('x:bob', null, facts)], ['Ann', 'mk1-ann', null]);
  assert.deepEqual([drawnFacing('ann', facts).drawn, drawnFacing('bob', facts)], ['right', null]);
});
test('lists follow the groups, with animation fragments last, and the walk and rest pose are named', () => {
  assert.equal(orderOf('mk1:kano'), 0);
  assert.ok(orderOf('mk1:kano-fragments') > orderOf('mk1:stage:arena') && orderOf('sound', 0x88) < orderOf('mk1:monks'));
  assert.equal(orderOf('mk1:unlisted'), null);
  assert.ok(orderOf('mk1:sound:b', 0x39) > orderOf('mk1:sound:a', 0x38) && orderOf('mk1:sound:c', 1, undefined, false) > 0);
  assert.ok(orderOf('mk1:sound:c', 0x30, undefined, false) > orderOf('mk1:sound:a', 0x170) && orderOf('mk1:sound:c', null, undefined, false) < orderOf('mk1:kano-fragments'));
  assert.deepEqual([FACTS.moves[0].action, FACTS.moves[1].action, FACTS.fighters.KANO.moves[1].action], ['idle', 'walk', 'walk']);
});
test('the MK1 list is consistent', () => {
  const all = Object.values(FACTS.groups).flatMap(g => [...g.entries, ...(g.sounds ?? []).map(Number)]);
  assert.equal(new Set(all).size, all.length);
  for (const family of FACTS.families) assert.ok(Object.values(FACTS.moves).filter(m => m.family === family && m.first).length < 2, `${family} opens with one move`);
  for (const [id, f] of Object.entries(FACTS.fighters)) {
    assert.ok(LIB.fighters[id]);
    const rules = f.ownMoves ? f.moves : { ...FACTS.moves, ...f.moves };
    for (const m of Object.values(rules)) {
      assert.ok(FACTS.families.includes(m.family) && FACTS.states.includes(m.from) && FACTS.states.includes(m.to), JSON.stringify(m));
      assert.ok(m.next === undefined || m.cuts || rules[m.next === 0 ? f.stance ?? 0 : m.next]?.from === m.to, `the move after ${JSON.stringify(m)} starts in another state`);
    }
  }
});
