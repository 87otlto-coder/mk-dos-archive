'use strict';
/** The two animation tables of every MK2 fighter: which streams belong to a slot, and where one slot ends. */
const { parseStream } = require('./mk2-game.cjs');

const SLOTS = 66, FLURRIES = [19, 20];
/**
 * The parts of one slot. The program plays a stream up to its end mark, waits for something, and plays on behind the mark, so
 * a part belongs to the slot when it follows an end mark and nothing else in the program points at it. A part that runs into the
 * tail of an earlier one closes the slot: the move then repeats. `through` reads past pointed-at places, for the punches: the
 * program counts their end marks and does not look where a part starts.
 */
function partsOf(reader, start, targets, through = false) {
  const parts = [];
  for (let at = start; parts.length < 16;) {
    const part = parseStream(reader, at);
    if (!part || !part.events.some(e => e.kind === 'frame')) break;
    parts.push(part);
    if (part.termination !== 'END' || (targets.has(part.next) && !through) || parts.some(p => p.start === part.next)) break;
    at = part.next;
  }
  return parts;
}

/**
 * What lies behind a stream that repeats: the program stops the loop by going on behind the next zero (0x116f6), for example to
 * the burst of a projectile or to the end of a row of punches. Empty when something else in the program points there.
 */
function partsAfterLoop(reader, parts, targets) {
  const last = parts.at(-1), repeats = last && (last.termination === 'LOOP' || parts.some(p => p.start === last.next)), jump = repeats && last.events.findLast(e => e.kind === 'jump');
  if (!jump || reader.u32(jump.watcomOffset + 8) !== 0 || targets.has(jump.watcomOffset + 12)) return [];
  return partsOf(reader, jump.watcomOffset + 12, targets);
}

/** `{table, slot, start, parts, after}` for every slot of one fighter. A table ends where its first stream begins, or at the known count. */
function slotsOf(game, fighter, { moves = SLOTS, specials = 0 } = {}) {
  const reader = game.readerFor(fighter), targets = new Set(game.pointers.values()), out = [];
  for (const [table, at, count] of [['A', game.AT.moves, moves], ['B', game.AT.specials, specials]]) for (let slot = 0; slot < count; slot++) {
    const start = game.u32(game.u32(at + 4 * fighter) + 4 * slot);
    const parts = start ? partsOf(reader, start, targets, table === 'A' && moves === SLOTS && FLURRIES.includes(slot)) : [];
    out.push({ table, slot, start, parts, after: partsAfterLoop(reader, parts, targets) });
  }
  return out;
}
module.exports = { SLOTS, FLURRIES, partsOf, partsAfterLoop, slotsOf };
