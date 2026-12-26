'use strict';
/**
 * What a sequence of MK3 is for, as plain data beside the pictures, in the form that MK1 and MK2 use: start and end, what follows, how far the
 * fighter moves, and when sounds and projectiles start. The readings live in mk3-facts.json. Nothing here decides how a scene must use a move.
 */
const { clockOf, playOf } = require('./mk1-facts.cjs');
const { SCALE_X, SCALE_Y } = require('./mk3-animations.cjs');
const FACTS = require('./mk3-facts.json');

const ENDS = /^(Fatality|Animality|Friendship)/, SWING = [[165, 170, 175, 150], [145, 155]], FLOOR = [185, 190, 195, 200], GROUPS = 0x70b72, VOICE_OF = 0x70dae, SOUND_LIST = 0x70818, SILENT = 0xffff;
const round = n => Math.round(n * 1000) / 1000;
const pick = (list, slot) => list?.[slot] ?? Object.entries(list ?? {}).find(([k]) => { const [a, b] = k.split('-').map(Number); return b > a && slot >= a && slot <= b; })?.[1];

/** The rule for one piece: the common one, or the one for special or finishing moves, with what is different for this fighter. */
function ruleOf({ id, slot, tail = '', title = '', object, boss }, facts = FACTS) {
  const own = facts.own[id], exact = own?.[`${slot}${tail}`] ?? facts.common[`${slot}${tail}`];
  const kind = object ? {} : slot >= 80 || (boss && slot > 35) ? facts.common[ENDS.test(title) ? 'finisher' : 'special'] : pick(facts.common, slot) ?? {};
  const base = object && !boss ? {} : { ...kind, ...pick(own, slot) };
  if (!tail) return object ? { ...pick(own, slot), from: undefined, to: undefined, next: undefined } : base;
  if (exact) return exact;
  if (slot === 36) return { code: base.code, part: true };                                              // the other parts of a throw show the projectile
  const { from, to, next, stays, turns, keeps, code } = base;                                          // another part of the same slot: only what is true for all of it
  return { from, to, next, stays, turns, keeps, code, part: true };
}

/** Sounds of a voice: the group of the program, then the row for this kind of voice, then one or more takes. */
function voiceOf(game, fighter, group) {
  const kind = game.u16(VOICE_OF + 2 * fighter), at = game.u32(GROUPS + 4 * group), takes = game.u16(at);
  if (kind === SILENT) return [];
  return Array.from({ length: takes }, (_, i) => game.u16(at + 2 + 4 * (kind * takes + i) + 2)).filter(Boolean);
}

/** When something happens: a tick, the start of a part (p2), the end (e), or some ticks from there (p2-4). */
function tickOf(when, { clock, spans }) {
  const m = /^(?:p(\d+)|(e))?([+-]?\d+)?$/.exec(when), end = clock.at(-1);
  if (!m || when === '') throw new Error(`"${when}" is not a time`);
  if (m[1] && spans[m[1] - 1] === undefined) return null;
  const tick = (m[1] ? clock[spans[m[1] - 1]] : m[2] ? end : 0) + Number(m[3] ?? 0);
  if (tick < 0 || tick > end) throw new Error(`"${when}" is outside the sequence of ${end} ticks`);
  return tick;
}

/** One event of the readings. `soundOf(number)` gives { entry, name } of a sound of the export. */
function eventOf([when, what], { game, fighter, own, clock, spans, steps, soundOf, facts }) {
  const tick = tickOf(when, { clock, spans });
  if (tick === null) return null;
  const [kind, value] = what.split(':');
  let name, numbers = [], named = 'estimated';
  if (kind === 'launch') { name = 'Projectile starts'; named = 'proven'; }
  else if (kind === 'swing') { name = 'Swing'; numbers = SWING[0]; }
  else if (kind === 'swing2') { name = 'Swing'; numbers = SWING[1]; }
  else if (kind === 'floor') { name = 'Hits the floor'; numbers = FLOOR; }
  else if (kind === 'group') { name = facts.voices[value]; numbers = voiceOf(game, fighter, Number(value)); if (!numbers.length) return null; }
  else if (kind === 'sound') { name = facts.sounds[value] ?? 'Sound of the move'; numbers = [game.u16(SOUND_LIST + 4 * Number(value) + 2)]; }
  else if (kind === 'own') { numbers = [own(Number(value)).sound_number]; name = 'Sound of the move'; }
  else throw new Error(`"${what}" is not an event`);
  const known = numbers.map(n => soundOf(n)).find(Boolean), step = Math.min(clock.findLastIndex(t => t <= tick), steps.length - 1);
  return { name: numbers.length > 1 ? `${name}, one of ${numbers.length}` : name, step, tick, ...(numbers.length ? { sound_code: numbers[0] } : {}), ...(known ? { sound: known.entry } : {}), ...(numbers.length > 1 ? { sound_codes: numbers } : {}),
    status: 'proven', name_status: named, time_status: 'estimated', basis: `read from the program; the time follows from its waits and was not compared with a running game${numbers.length > 1 ? '. The program takes one of these sounds at random, and the first one stands here' : ''}` };
}

/** Speed of a move in screen pixels. The game counts 400 units for a screen that is 320 pixels wide. */
function travelOf(rule, { game, fighter, clock, spans }) {
  const t = rule.travel;
  if (!t) return null;
  const speed = t.table ? game.u16(Number(t.table) + 4 * fighter + 2) / 4096 : t.speed, starts = t.starts === undefined ? 0 : tickOf(String(t.starts), { clock, spans }) ?? 0, up = t.up ?? 0, gravity = t.gravity ?? 0;
  const air = up > 0 && gravity > 0 ? Math.round(2 * up / gravity) : null, ticks = t.ticks ?? air;
  return { direction: t.direction, ...(speed === undefined ? { pixels_per_tick: round(up * SCALE_Y) } : { pixels_per_tick: round(speed * SCALE_X), ...(up ? { upwards: round(up * SCALE_Y) } : {}) }), ...(gravity ? { gravity: round(gravity * SCALE_Y) } : {}),
    ...(air ? { height: Math.round(up * up / (2 * gravity) * SCALE_Y), air_ticks: air } : up > 0 && ticks ? { height: Math.round((up * ticks - gravity * ticks * ticks / 2) * SCALE_Y) } : {}), ...(starts ? { start_tick: starts } : {}), ...(ticks ? { ticks } : {}), ...(speed && ticks ? { distance: Math.round(speed * SCALE_X * ticks) } : {}),
    ...(t.slows ? { slows_down: true } : {}), ...(t.gains ? { grows_to: round(t.gains * SCALE_X) } : {}), units_per_tick: speed ?? up,
    status: 'estimated', basis: `speed read from the routine at ${rule.code}, in pixels of a screen that is 320 wide; the pictures do not include this movement. Not compared with a running game` };
}

/** The strikes that can follow the strikes of this piece, as the lists of the program give them. `folderOf(slot, part)` names the bundle. */
function followUps({ chains, slot, parts, folderOf }) {
  return chains.links.filter(l => l.from.slot === slot && parts.includes(l.from.part)).map(l => ({ after_part: l.from.part, bundle: folderOf(l.slot, l.part), part: l.part, input: `${l.direction ? `${l.direction} + ` : ''}${l.button}`, ticks_to_press: l.ticksToPress, ...(l.hold ? { hold_at_the_end: l.hold } : {}) }));
}

/** Where a bundle stands in the finishing moves of its fighter. */
function finishersOf({ id, folder, stepFolder }, facts = FACTS) {
  return Object.entries(facts.finishers[id] ?? {}).map(([name, [code, ...steps]]) => ({ name, code, steps: steps.map(s => (s.startsWith('mk3:') ? { asset: s, who: 'the other fighter' } : s.startsWith('victim ') ? { animation: Number(s.slice(7)), who: 'the other fighter' } : { bundle: stepFolder(Number(s)), who: 'the winner' })) }))
    .filter(f => f.steps.some(s => s.bundle === folder)).map(f => ({ ...f, status: 'estimated', basis: `order in which the routine at ${f.code} starts the animations; the other fighter plays the animation with this number from the own file` }));
}

/** How far a piece leaves the fighter from where they stood. When another move follows, the program puts the fighter on the ground again, so the height does not stay. */
function movedBy(end, next) {
  const { x = 0, y = 0 } = end ?? {};
  return next && y ? { by: [x, 0], status: 'estimated', height_of_the_table: y } : { by: [x, y], status: 'proven' };
}

/** Everything about one piece: what goes into `move`, and the events. */
function factsOf({ rule, fighter, slot, parts, spans, steps, calls = [], loops, chains, folderOf, slotFolder, stepFolder = slotFolder, id, folder, game, own, soundOf, thing, waitsRead }, facts = FACTS) {
  const clock = clockOf(steps, 0), about = { game, fighter, own, clock, spans, steps, soundOf, facts }, events = (rule.events ?? []).map(e => eventOf(e, about)).filter(Boolean);
  for (const c of calls.filter(x => x.sound !== undefined)) { const number = own(c.sound).sound_number, known = soundOf(number), step = Math.min(c.step, steps.length - 1); events.push({ name: 'Sound of the move', step, tick: clock[c.step] ?? clock.at(-1), sound_code: number, ...(known ? { sound: known.entry } : {}), status: 'proven', name_status: 'estimated', time_status: 'estimated', basis: 'sound command in the animation table of the file' }); }
  const travel = travelOf(rule, about), follow = thing || !chains ? [] : followUps({ chains, slot, parts, folderOf }), away = follow.find(x => x.bundle && x.bundle !== folder), next = away ? away.bundle : rule.next ? slotFolder(rule.next) : null, finishers = thing ? [] : finishersOf({ id, folder, stepFolder }, facts);
  const move = { ...(rule.from && rule.to ? { starts: rule.from, ends: rule.to } : {}), ...(thing ? {} : { playback: playOf(rule, steps, loops) }), ...(next && next !== folder ? { next } : {}), ...(rule.turns ? { turns: true } : {}), ...(rule.first ? { first: true } : {}), ...(travel ? { travel } : {}), ...(steps.length > 1 || (next && waitsRead) ? { length_ticks: clock.at(-1) } : {}),                          // a picture that stands alone has no length
    ...(rule.keeps ? { keeps_speed: 'of the jump that it starts from' } : {}), ...(rule.flies ? { flies: { pixels_per_tick: round(8 * SCALE_X), status: 'estimated', basis: `highest speed that the player reaches with the stick, read at ${rule.code}` } } : {}),
    ...(follow.length ? { follow_ups: follow, follow_ups_status: 'proven', follow_ups_basis: 'the combination lists of the program (0x9855b and 0x985a7)' } : {}), ...(finishers.length ? { finishers } : {}),
    ...(rule.throw ? { other_side: { animation: 38 + fighter, title: `Being thrown ${fighter + 1}`, status: 'proven', basis: 'table at 0x98283: the other fighter plays this animation from the own file' } } : {}), ...(rule.code ? { code: rule.code } : {}) };
  return { move, status: { states: move.starts ? 'estimated' : 'unknown', next: move.next ? 'estimated' : 'unknown', purpose: move.starts ? 'estimated' : 'unknown' }, events: events.sort((a, b) => a.tick - b.tick) };
}
module.exports = { FACTS, ruleOf, voiceOf, tickOf, travelOf, followUps, finishersOf, movedBy, factsOf };
