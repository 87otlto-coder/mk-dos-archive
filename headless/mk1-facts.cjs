'use strict';
/**
 * What a sequence is for, as plain data beside the pictures: family, start and end state, how it plays, what usually follows, when
 * things happen in it, which way it was drawn and where its feet are. The readings live in mk1-classification.json. Nothing here
 * decides how a game or a scene must use a move. No files are read, so the tests run on made-up data.
 */
const FACTS = require('./mk1-classification.json');

/** Ticks before each step starts, and the total at the end. */
function clockOf(steps, ticks) {
  const at = [0];
  for (const s of steps) at.push(at.at(-1) + (s.ticks ?? ticks));
  return at;
}

/** `loop`, `once` or `hold` (stays on its last picture, such as a block or a body on the floor). */
const playOf = (rule, steps, loops) => (loops ? 'loop' : steps.length === 1 || (rule && (rule.stays || rule.to === 'floor' || rule.to === 'air' || rule.to === 'held')) ? 'hold' : 'once');

/**
 * Facts of one fighter sequence, or null when the fighter is not classified yet. `slots` are the table slots that hold it;
 * `folderOf(slot)` gives the bundle that shows a slot, so `next` names a bundle and not a number.
 */
function moveFacts({ fighter, slots, steps, ticks, replay, folderOf = () => null }, facts = FACTS) {
  const own = facts.fighters[fighter];
  if (!own) return null;
  const rules = own.ownMoves ? own.moves : { ...facts.moves, ...own.moves }, partial = own.fragments ?? facts.fragments, slot = slots.find(s => rules[s]) ?? slots[0], rule = rules[slot], fragment = !rule || slots.every(s => partial.includes(s));
  const clock = clockOf(steps, ticks), events = [], loops = !!replay?.loops;
  (replay?.spans ?? []).forEach((span, i) => { if (i) events.push({ name: `Part ${i + 1} starts`, step: span.first_frame, tick: clock[span.first_frame], status: 'proven', time_status: 'estimated', basis: 'the parts of the slot in the game data' }); });
  const voiced = s => (own.ownMoves ? [] : facts.events?.[s] ?? []).map(e => ({ ...e, sound: own.voices?.[e.sound] ?? e.sound }));
  for (const s of slots) for (const e of own.events?.[s] ?? voiced(s)) {
    const span = e.part ? replay?.spans?.[e.part - 1] : null;
    if (e.part && !span) throw new Error(`${fighter} slot ${s} has no part ${e.part} for "${e.name}"`);
    const tick = span ? clock[span.first_frame] : e.tick, step = span ? span.first_frame : clock.findLastIndex(t => t <= tick);
    if (tick > clock.at(-1)) throw new Error(`${fighter} slot ${s} ends before "${e.name}"`);
    events.push({ name: e.name, step: Math.min(step, steps.length - 1), tick, ...(e.sound ? { sound_code: Number(e.sound) } : {}), status: 'proven', time_status: 'estimated', basis: 'read from the program; the time follows from its waits and was not compared with a running game' });
  }
  for (const c of replay?.callbacks ?? []) { const known = facts.calls?.[c.symbol]; events.push({ name: known?.name ?? `Game calls ${c.symbol ?? 'an unnamed routine'}`, ...(known ? { sound_code: Number(known.sound) } : {}), step: Math.min(c.beforeStep, steps.length - 1), tick: clock[c.beforeStep], status: 'proven', time_status: 'estimated', basis: 'callback in the animation stream' }); }
  const next = rule?.next === undefined ? null : folderOf(rule.next === 0 ? own.stance ?? 0 : rule.next);
  return { fragment, move: { family: fragment ? facts.fragmentsName : rule.family, order: fragment ? facts.families.length : facts.families.indexOf(rule.family), slot,
    ...(rule ? { starts: rule.from, ends: rule.to } : {}), playback: playOf(rule, steps, loops), ...(next ? { next } : {}), ...(rule?.turns ? { turns: true } : {}), ...(rule?.first ? { first: true } : {}), ...(rule?.action ? { action: rule.action } : {}), ...(rule?.travel ? { travel: { ...rule.travel, status: 'estimated', basis: 'speed read from the routine that plays this move; not part of the pictures' } } : {}), length_ticks: clock.at(-1),
    status: { family: 'estimated', states: rule ? 'estimated' : 'unknown', playback: loops ? 'proven' : 'estimated', next: next ? 'estimated' : 'unknown', purpose: rule ? 'estimated' : 'unknown' },
    basis: 'our reading of the original names and pictures; not a rule of the game' }, events: events.sort((a, b) => a.tick - b.tick) };
}

/** Lowest visible row of every frame, counted from the object position. Empty frames give null. */
function groundOf({ width, height, anchor, frames }) {
  return frames.map(rgba => {
    for (let y = height - 1; y >= 0; y--) for (let x = 0; x < width; x++) if (rgba[(y * width + x) * 4 + 3]) return y + 1 - anchor[1];
    return null;
  });
}

const groundRule = (fighter, facts = FACTS) => facts.fighters[fighter]?.ground ?? null;
const drawnFacing = (object, facts = FACTS) => facts.facings[object] ?? null;

function groupOf(entry, soundCode = null, facts = FACTS) {
  let found = Object.entries(facts.groups).filter(([, g]) => g.entries.includes(entry) || (soundCode !== null && (g.sounds ?? []).some(c => Number(c) === soundCode)));
  if (!found.length && entry.startsWith('mk1:sound:')) found = Object.entries(facts.groups).filter(([, g]) => g.restOfSounds);
  if (found.length > 1) throw new Error(`${entry} is in more than one group`);
  if (!found.length) return null;
  const [id, g] = found[0];
  return { id: `mk1-${id}`, name: g.name, verification: 'suggested', evidence: [`${g.evidence}.`] };
}
/**
 * Place in asset lists: the order of the groups and of what they hold, with the leftover sounds after everything that is listed
 * and all animation fragments at the very end. `named` puts sounds with a known use before the ones that only have a number.
 */
function orderOf(entry, soundCode = null, facts = FACTS, named = true) {
  const all = Object.values(facts.groups).flatMap(g => [...g.entries, ...(g.sounds ?? []).map(Number)]), at = all.findIndex(x => x === entry || (soundCode !== null && x === soundCode));
  if (at >= 0) return (entry.endsWith('-fragments') ? all.length + 1 + at : at) * 10000;
  if (!entry.startsWith('mk1:sound:') || !Object.values(facts.groups).some(g => g.restOfSounds)) return null;
  return all.length * 10000 + (named ? 0 : 1000) + (soundCode ?? 999);
}
module.exports = { orderOf, clockOf, playOf, moveFacts, groundOf, groundRule, drawnFacing, groupOf, FACTS };
