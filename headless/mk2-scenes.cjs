'use strict';
/**
 * Moves that MK2 draws with two objects at the same place: a body and, for example, the head that comes out of the mask.
 *
 * Each object has its own list of pictures. The routine at 0x34c5a shows the next picture of both, waits, and stops when the list
 * of the second object reaches an end mark. A body list that is shorter then runs on into its next part, as it does in the game.
 *
 * `play` is that routine written down as a list:
 *   ['body', t]        next picture of the body, t ticks       ['body part', t]   the body up to its next end mark, t ticks each
 *   ['with', part]     the second object appears at that part  ['pair', t]        both, up to the end mark of the second
 *   ['pair one', t]    both, one picture                       ['skip']           both lists move on by one entry
 *   ['restart', part]  the body goes on at that part           ['alone', part, t] first picture of that part, second object hidden
 *   ['wait', t]        everything stands still                 ['gone']           the second object flies off and is a move of its own
 *   ['repeat', n, ...] the same entries n times from the same place
 */
const { replayStream } = require('./mk1-bridge.cjs');

/** One list of entries: the pictures of every part, with null for each end mark, and where each part starts. */
function listOf(parts) {
  const list = [], starts = [];
  let state = { x: 0, y: 0, flipped: false };
  for (const part of parts) {
    const r = replayStream(part, state);
    starts.push(list.length);
    r.steps.forEach((s, i) => list.push({ ...s, calls: r.callbacks.filter(c => c.beforeStep === i) }));
    list.push(null);
    state = r.end;
  }
  return { list, starts };
}

function playScene(bodyParts, overParts, play) {
  const body = { ...listOf(bodyParts), at: 0, shown: null }, over = { ...listOf(overParts), at: 0, shown: null, there: false };
  const steps = [], callbacks = [];
  const from = (o, part) => { if (o.starts[part] === undefined) throw new Error(`a scene asks for part ${part}, and there are only ${o.starts.length}`); return o.starts[part]; };
  const next = o => { const e = o.list[o.at]; if (e === undefined) return false; o.at++; if (!e) return false; o.shown = e; callbacks.push(...e.calls.map(c => ({ ...c, beforeStep: steps.length }))); return true; };
  const emit = (ticks, hidden) => {
    if (!body.shown) throw new Error('a scene waits before the body has a picture');
    const { calls, ...now } = body.shown, second = over.there && !hidden ? over.shown : null, last = steps.at(-1);
    if (last && last.from === body.shown && last.second === second) { last.ticks += ticks; return; }
    steps.push({ ...now, held: false, ticks, from: body.shown, second });
  };
  const run = ([op, a, ...rest]) => {
    if (op === 'body') { next(body); emit(a); }
    else if (op === 'body part') while (next(body)) emit(a);
    else if (op === 'with') { over.at = from(over, a); over.there = true; over.shown = over.list[over.at]; }
    else if (op === 'gone') over.there = false;
    else if (op === 'pair') for (;;) { next(body); if (!next(over)) break; emit(a); }
    else if (op === 'pair one') { next(body); next(over); emit(a); }
    else if (op === 'skip') { body.at++; over.at++; }
    else if (op === 'restart') body.at = from(body, a);
    else if (op === 'alone') { const kept = body.shown; body.shown = body.list[from(body, a)]; emit(rest[0], true); body.shown = kept; }
    else if (op === 'wait') emit(a);
    else if (op === 'repeat') { const kept = [body.at, over.at]; for (let i = 0; i < a; i++) { [body.at, over.at] = kept; rest.forEach(run); } }
    else throw new Error(`unknown scene entry ${op}`);
  };
  play.forEach(run);
  const end = steps.at(-1);
  return { steps: steps.map(({ from: _, ...s }) => s), spans: [], callbacks, loops: false, loopStart: 0, loopIsClosed: true, end: { x: end.x, y: end.y, flipped: end.flipped } };
}
module.exports = { playScene };
