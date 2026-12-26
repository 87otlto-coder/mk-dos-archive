'use strict';
/**
 * The animation table of an MK3 fighter file as pictures with places and times. The commands were read from the program at 0x6e550 and
 * around it. Nothing here opens a file, so the tests run on made-up tables.
 *
 * An entry is a picture, a place in the table or a number. A number between two pictures is a command:
 *   0 end, 1 go to, 2 turn round, 3 move x, 4 move x and y, 5 the next picture does not wait, 6 call a routine, 7 a value for a routine,
 *   8 go there if the fighter is number n, 9 turn upside down, 10 place relative to the other fighter, 11 start a second object,
 *   12 next picture of the second object, 13 nothing, 14 next picture of the second object and wait, 15 own sound of the fighter.
 */
const ARGUMENTS = { 1: 1, 3: 1, 4: 1, 6: 1, 7: 1, 8: 2, 10: 1, 11: 1, 15: 1 }, LAST_COMMAND = 15;
/** The program counts places in pixels of a 400 wide screen (tables 0xba6b0 and 0xbb010). */
const SCALE_X = 320 / 400, SCALE_Y = 0.78;
/** Routines (0xf10d8) that move the second object away from the first one, in pixels of the program: right and down. */
const SECOND_MOVES = { 4: [-26, -37], 16: [29, 48], 17: [40, -40] }, SECOND_GONE = 6, SECOND_HIDDEN = 8, SECOND_SHOWN = 9;
const low = v => (v << 16) >> 16, high = v => v >> 16;

/** Where every animation of the file starts: the pointers at the front of the table. An empty number is null. */
function slotsOf(table) {
  const starts = [];
  let first = Infinity;
  for (let i = 0; i < table.length && i < first && table[i].kind !== 'frame'; i++) {
    const at = table[i].kind === 'pointer' ? table[i].value / 4 : null;
    if (at !== null) first = Math.min(first, at);
    starts.push(at);
  }
  return starts;
}

/** The pieces of one animation. A piece ends with an end mark or a jump; `next` is where the following animation starts. */
function partsOf(table, from, next, fighter) {
  const parts = [];
  let ops = [], at = from, to = next;
  const close = jump => { if (ops.some(o => o.frame !== undefined)) parts.push({ ops, jump }); ops = []; };
  while (at < to && at < table.length) {
    const e = table[at], here = at;
    if (e.kind === 'frame') { ops.push({ at: here, frame: e.value }); at++; continue; }
    if (e.kind === 'pointer' || e.value > LAST_COMMAND) return { parts, list: true };                 // a list of places and no animation
    const args = table.slice(at + 1, at + 1 + (ARGUMENTS[e.value] ?? 0));
    at += 1 + args.length;
    if (e.value === 0) { close(null); if (to !== next) break; continue; }
    if (e.value === 1) { close(args[0].value / 4); if (to !== next) break; continue; }
    if (e.value === 8) {
      if (args[0].value === fighter) at = args[1].value / 4;
      if (at >= next || at < from) to = table.length;                                                  // it goes on in another place, up to the next end mark
      continue;
    }
    ops.push({ at: here, command: e.value, value: args[0]?.value });
  }
  close(null);
  return { parts, list: false };
}

/**
 * Plays some pieces one after the other. `waits` holds one wait per piece; the last one also counts for the pieces after it.
 * `holds` are ticks for which the last picture of a piece stays longer.
 * Returns steps with every picture on the screen, its place seen from the object, what the animation calls, and the first step of each piece.
 */
function playParts(table, parts, { waits = [], holds = [], fallback = 4 } = {}) {
  const spans = [], steps = [], calls = [], where = new Map(), s = { x: 0, y: 0, flipped: false, upsideDown: false, main: null, second: null, sx: 0, sy: 0, hidden: false };
  let loop = null, guessed = false;
  const show = (wait, held) => {
    if (steps.at(-1)?.held) steps.pop();
    steps.push({ main: s.main, second: s.hidden ? null : s.second, ...(s.second !== null && !s.hidden && (s.sx || s.sy) ? { sx: Math.round(s.sx), sy: Math.round(s.sy) } : {}), x: Math.round(s.x), y: Math.round(s.y), flipped: s.flipped, upsideDown: s.upsideDown, ticks: wait, ...(held ? { held } : {}) });
  };
  parts.forEach((part, n) => {
    const wait = waits[Math.min(n, waits.length - 1)] ?? fallback, own = new Map();
    if (waits[n] === undefined) guessed = true;
    spans.push(steps.length);
    let held = false, into = null;
    const run = ops => ops.forEach((o, i) => {
      if (o.frame !== undefined) {
        if (into) { s.second = o.frame; s.sx = s.sy = 0; if (into === 14) { own.set(o.at, steps.length); show(wait); } into = null; return; }
        s.main = o.frame;
        own.set(o.at, steps.length - (steps.at(-1)?.held ? 1 : 0)); show(wait, held); held = false;
        return;
      }
      const v = o.value, way = s.flipped ? -1 : 1;
      if (!own.has(o.at)) own.set(o.at, steps.length);
      if (o.command === 2) s.flipped = !s.flipped;
      else if (o.command === 3) s.x += low(v) * SCALE_X * way;
      else if (o.command === 4) { s.x += low(v) * SCALE_X * way; s.y += high(v) * SCALE_Y; }
      else if (o.command === 5) held = true;
      else if (o.command === 9) s.upsideDown = !s.upsideDown;
      else if (o.command === 10) { s.x = low(v) * SCALE_X; s.y = high(v) * SCALE_Y; }
      else if (o.command === 11) { s.second = v; s.sx = s.sy = 0; s.hidden = false; if (steps.length && ops[i + 1]?.command === 14) steps.at(-1).second = v; }
      else if (o.command === 12 || o.command === 14) into = o.command;
      else if (o.command === 6) {
        calls.push({ step: steps.length, routine: v });
        if (SECOND_MOVES[v]) { s.sx += SECOND_MOVES[v][0] * SCALE_X * way; s.sy += SECOND_MOVES[v][1] * SCALE_Y; }
        else if (v === SECOND_GONE) { s.second = null; s.sx = s.sy = 0; }
        else if (v === SECOND_HIDDEN || v === SECOND_SHOWN) s.hidden = v === SECOND_HIDDEN;
      }
      else if (o.command === 15) calls.push({ step: steps.length, sound: v });
    });
    run(part.ops);
    for (const [k, v] of own) where.set(k, v);
    loop = null;
    if (part.jump !== null) {
      if (where.has(part.jump) && where.get(part.jump) < steps.length) loop = where.get(part.jump);
      else {                                                                                            // it goes on in another animation
        const more = [];
        for (let i = part.jump; i < table.length && table[i].kind === 'frame' && more.length < 64; i++) more.push({ at: i, frame: table[i].value });
        run(more);
      }
    }
    if (holds[n] && steps.length) steps.at(-1).ticks += holds[n];
  });
  steps.forEach(x => delete x.held);
  return { steps, calls, spans, loop: loop === null ? null : { start: loop }, guessed: guessed && !waits.length, end: { x: Math.round(s.x), y: Math.round(s.y) } };
}

/** Lets a sequence run for exactly `ticks`: a loop goes round again, and otherwise the last picture stays. For a fighter in the air. */
function playFor(play, ticks) {
  const steps = [];
  let left = ticks;
  for (let i = 0; left > 0; i++) {
    if (i === play.steps.length) { if (!play.loop) { steps.at(-1).ticks += left; break; } i = play.loop.start; }
    const s = { ...play.steps[i], ticks: Math.min(play.steps[i].ticks, left) };
    steps.push(s);
    left -= s.ticks;
  }
  return { ...play, steps, loop: null };
}

/** Draws steps on one canvas. `pictureOf(frame)` gives {width, height, x, y, rgba}; the anchor is the place of the object. */
function drawSteps(steps, pictureOf) {
  const placed = steps.map(s => [[s.main, 0, 0], [s.second, s.sx ?? 0, s.sy ?? 0]].filter(([f]) => f !== null).map(([f, dx, dy]) => {
    const p = pictureOf(f);
    return { p, flipped: s.flipped, upsideDown: s.upsideDown, left: s.x + dx + (s.flipped ? -p.x - p.width : p.x), top: s.y + dy + (s.upsideDown ? -p.y - p.height : p.y) };
  }));
  const all = placed.flat(), left = Math.min(0, ...all.map(q => q.left)), top = Math.min(0, ...all.map(q => q.top));
  const width = Math.max(1, ...all.map(q => q.left + q.p.width)) - left, height = Math.max(1, ...all.map(q => q.top + q.p.height)) - top;
  const images = placed.map(list => {
    const out = Buffer.alloc(width * height * 4);
    for (const { p, flipped, upsideDown, left: x0, top: y0 } of list) for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) {
      const from = ((upsideDown ? p.height - 1 - y : y) * p.width + (flipped ? p.width - 1 - x : x)) * 4;
      if (p.rgba[from + 3]) p.rgba.copy(out, ((y0 - top + y) * width + x0 - left + x) * 4, from, from + 4);
    }
    return out;
  });
  return { width, height, images, anchor: [-left, -top] };
}
module.exports = { slotsOf, partsOf, playParts, playFor, drawSteps, SCALE_X, SCALE_Y };
