'use strict';
/**
 * The combinations of MK3: which strike can follow which. The program has a list for each fighter that starts from the high punch (0x9855b) and
 * one that starts from the high kick (0x985a7). An entry has 14 bytes: the ticks to press the next button (the high bit marks the last choice), slot and
 * part of the strike, the wait for each of its pictures with the button, slot and part of the way back, the strike with a direction, and the entry that comes
 * next or the ticks that the fighter waits at the end. This is what the program allows; nothing here plays a combination.
 */
const FROM_PUNCH = 0x9855b, FROM_KICK = 0x985a7, SIZE = 14, WITH_COMBOS = 15, BACK_WAIT = 4, ADDRESSES = 0x38000, CODE_ENTRY = 0x11;
const BUTTONS = ['high punch', 'low punch', 'block', 'high kick', 'low kick', 'run'], DIRECTIONS = { 1: 'back', 3: 'forward', 4: 'down' };
const STARTS = [[FROM_PUNCH, 16, 1], [FROM_KICK, 19, 1]];

/** The choices at one address. */
function choicesAt(game, at) {
  const out = [];
  for (let n = 0; n < 16; n++, at += SIZE) {
    const w = i => game.u16(at + 2 * i), next = game.u32(at + 10);
    out.push({ at, ticksToPress: w(0) & 0xff, slot: w(1) >> 8, part: w(1) & 0xff, wait: w(2) >> 8, button: BUTTONS[w(2) & 0xff], back: { slot: w(3) >> 8, part: w(3) & 0xff }, direction: DIRECTIONS[w(4) & 0xff], next: next > ADDRESSES ? next : null, hold: next > ADDRESSES ? null : next });
    if (w(0) & 0x8000) return out;
  }
  throw new Error(`the combination list at 0x${at.toString(16)} has no end`);
}

/** All combinations of one fighter: the ways from one strike to the next, and the wait of each part that was met. */
function chainsOf(game, fighter) {
  const links = [], waits = new Map(), done = new Set(), key = (slot, part) => `${slot}.${part}`;
  const walk = (at, slot, part) => {
    if (done.has(`${at} ${slot}.${part}`)) return;
    done.add(`${at} ${slot}.${part}`);
    for (const c of choicesAt(game, at)) {
      if (c.slot === CODE_ENTRY && c.part === CODE_ENTRY) continue;                                    // it goes to a routine instead of a strike
      links.push({ from: { slot, part }, ...c });
      if (!waits.has(key(c.slot, c.part))) waits.set(key(c.slot, c.part), c.wait);
      if (!waits.has(key(c.back.slot, c.back.part))) waits.set(key(c.back.slot, c.back.part), BACK_WAIT);
      if (c.next) walk(c.next, c.slot, c.part);
    }
  };
  if (fighter < WITH_COMBOS) for (const [table, slot, part] of STARTS) walk(game.u32(table + 4 * fighter), slot, part);
  return { links, waitOf: (slot, part) => waits.get(key(slot, part)) };
}
module.exports = { choicesAt, chainsOf };
