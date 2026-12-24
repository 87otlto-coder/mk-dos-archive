'use strict';
/**
 * Pure helpers for the MK1 bridge export: stream replay, frame composition, dwell lookup, sound table, PNG writing.
 * Nothing here reads files or names a game path, so the tests run on synthetic data.
 */
const zlib = require('node:zlib');

/**
 * Walk one decoded ANITAB stream the way DO_NEXT_A9_FRAME / MFRAMEW do and return the pictures it shows.
 *
 * - adjust-x / adjust-xy move the object. MULTI_ADJUST_XY negates x while the object is flipped.
 * - flip-multi toggles the flip, flip-y (MK2 only) turns the object upside down.
 * - opcode 5 (noSleep) sets a frame and does not wait: it is visible only when nothing replaces it, i.e. as the last frame.
 *
 * `from` is where an earlier part of the same move left the object; `end` is where this one leaves it.
 */
function replayStream(stream, from = { x: 0, y: 0, flipped: false }) {
  const steps = [], stepAtEvent = [], callbacks = [];
  let { x, y, flipped, upsideDown } = from;
  const stateAt = [];
  stream.events.forEach((event, i) => {
    stepAtEvent[i] = steps.length;
    stateAt[i] = { x, y, flipped, upsideDown };
    if (event.kind === 'adjust-x' || event.kind === 'adjust-xy') {
      x += flipped ? -event.x : event.x;
      y += event.y ?? 0;
    } else if (event.kind === 'flip-multi') flipped = !flipped;
    else if (event.kind === 'flip-y') upsideDown = !upsideDown;
    else if (event.kind === 'callback') callbacks.push({ beforeStep: steps.length, symbol: event.exactCodeSymbol ?? null });
    else if (event.kind === 'frame') {
      const next = stream.events.slice(i + 1).find(e => e.kind === 'frame' || e.kind === 'end');
      if (event.noSleep && next?.kind === 'frame') return;
      steps.push({ target: event.frameTargetWatcomOffset, x, y, flipped, ...(upsideDown ? { upsideDown } : {}), held: event.noSleep });
    }
  });
  const loops = stream.termination === 'LOOP';
  let loopStart = 0, loopIsClosed = true;
  if (loops) {
    const at = stream.events.findIndex(e => e.watcomOffset === stream.loopTargetWatcomOffset);
    if (at < 0) throw new Error('loop target is not an event of its own stream');
    loopStart = stepAtEvent[at];
    const s = stateAt[at];
    loopIsClosed = s.x === x && s.y === y && s.flipped === flipped && !s.upsideDown === !upsideDown;
  }
  return { steps, loops, loopStart, loopIsClosed, callbacks, end: { x, y, flipped, ...(upsideDown ? { upsideDown } : {}) } };
}

/**
 * One whole move from the parts of a slot. MFRAMEW plays up to an end mark and leaves the pointer behind it; the code then waits for
 * something (a hit, a button, the landing) and plays on. `plan` gives what the code does: `waits` per part (ticks per frame), `holds`
 * per part (extra ticks on its last frame) and `air` (ticks the first part lasts in the air, its last frame filling the rest).
 */
function joinParts(parts, plan, fallback) {
  const steps = [], spans = [], callbacks = [], starts = [];
  let state = { x: 0, y: 0, flipped: false }, last = null, wait = fallback;
  parts.forEach((part, k) => {
    starts.push(state);
    const r = replayStream(part, state), first = steps.length, n = r.steps.length;
    wait = plan.waits?.[k] ?? wait;
    const extra = (plan.holds?.[k] ?? 0) + (k === 0 && plan.air ? Math.max(0, plan.air - wait * n) : 0);
    const each = i => (Array.isArray(wait) ? wait[Math.min(i, wait.length - 1)] : wait);          // a list gives the waits picture by picture
    r.steps.forEach((s, i) => steps.push({ ...s, ticks: i < n - 1 || !extra ? each(i) : s.held ? extra : each(i) + extra }));
    callbacks.push(...r.callbacks.map(c => ({ ...c, beforeStep: c.beforeStep + first })));
    spans.push({ first_frame: first, frames: n, ticks_per_frame: wait, extra_ticks_on_last_frame: extra });
    state = r.end; last = r;
  });
  if (last.loops) return { steps, spans, callbacks, loops: true, loopStart: spans.at(-1).first_frame + last.loopStart, loopIsClosed: last.loopIsClosed, end: state };
  // A last part that ends in the tail of an earlier part runs on into the part stored behind that tail: a flurry of punches.
  const back = parts.findIndex((p, k) => k > 0 && p.start === parts.at(-1).next);
  if (back < 0) return { steps, spans, callbacks, loops: false, loopStart: 0, loopIsClosed: true, end: state };
  return { steps, spans, callbacks, loops: true, loopStart: spans[back].first_frame, loopIsClosed: ['x', 'y', 'flipped'].every(v => starts[back][v] === state[v]), end: state };
}

/**
 * A move that ends after a fixed time and not with its pictures, such as a jump: every picture stays `each` ticks, a loop goes
 * round, and the picture shown at `until` ticks is the last one.
 */
function playUntil(replay, { each, until }) {
  if (replay.loops && !replay.loopIsClosed) throw new Error('a loop that moves the object cannot be written out');
  const steps = [];
  for (let i = 0, left = until; left > 0; i++) {
    const more = i < replay.steps.length || replay.loops, again = replay.steps.length - replay.loopStart;
    if (!more) { steps[steps.length - 1].ticks += left; break; }
    const s = replay.steps[i < replay.steps.length ? i : replay.loopStart + (i - replay.loopStart) % again], ticks = Math.min(each, left);
    steps.push({ ...s, ticks }); left -= ticks;
  }
  return { ...replay, steps, loops: false, loopStart: 0 };
}

/** Box of one descriptor relative to the object position. The descriptor's x,y is the object position inside the picture. */
function placePart(part, step) {
  const left = step.x - (step.flipped ? part.width - 1 - part.x : part.x);          // GANIOF: a mirrored picture keeps its object pixel in place
  const top = step.y - (step.upsideDown ? part.height - 1 - part.y : part.y);
  return { left, top, right: left + part.width, bottom: top + part.height };
}

/**
 * Compose all steps on one shared canvas. `parts(target)` gives [{width,height,x,y,indices,opaqueMask,colour}] in list order;
 * `colour(index)` gives [r,g,b]. The canvas always contains the object position, which becomes the anchor.
 */
function composeSteps(steps, parts) {
  let l = 0, t = 0, r = 1, b = 1;
  const placed = steps.map(step => parts(step.target).map(part => {
    const box = placePart(part, step);
    l = Math.min(l, box.left); t = Math.min(t, box.top); r = Math.max(r, box.right); b = Math.max(b, box.bottom);
    return { part, box, flipped: step.flipped, upsideDown: step.upsideDown };
  }));
  const width = r - l, height = b - t;
  const frames = placed.map(list => {
    const rgba = Buffer.alloc(width * height * 4);
    for (const { part, box, flipped, upsideDown } of list) for (let py = 0; py < part.height; py++) for (let px = 0; px < part.width; px++) {
      const i = py * part.width + px;
      if (!part.opaqueMask[i]) continue;
      const cx = box.left - l + (flipped ? part.width - 1 - px : px), o = ((box.top - t + (upsideDown ? part.height - 1 - py : py)) * width + cx) * 4;
      const [cr, cg, cb] = part.colour(part.indices[i]);
      rgba[o] = cr; rgba[o + 1] = cg; rgba[o + 2] = cb; rgba[o + 3] = 255;
    }
    return rgba;
  });
  return { width, height, anchor: [0 - l, 0 - t], frames };
}

const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(body.length + 8);
  let c = 0xffffffff;
  for (const v of body) c = CRC[(c ^ v) & 255] ^ (c >>> 8);
  out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE((c ^ 0xffffffff) >>> 0, body.length + 4);
  return out;
}
/** Deterministic 8-bit RGBA PNG. */
function encodePng(width, height, rgba) {
  const head = Buffer.alloc(13), raw = Buffer.alloc((width * 4 + 1) * height);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 6;
  for (let y = 0; y < height; y++) rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * Waits passed to MFRAMEW straight after a GET_CHAR_ANI call with a literal index: { index: [{ dwell, near }] }.
 * Only the first transfer after the call counts, and only when no other wait or table lookup comes between.
 */
function dwellSites(exe, codeBase, codeSymbols, a9) {
  const at = new Map(codeSymbols.map(s => [s.name, s.offset])), sorted = [...codeSymbols].sort((a, b) => a.offset - b.offset);
  const lookup = at.get('GET_CHAR_ANI'), waits = new Set(['MFRAMEW', 'ACT_MFRAMEW', 'ACT_MFRAMEW_Z'].map(n => at.get(n)));
  const stops = new Set([lookup, at.get('PRCSLP'), at.get('DOUBLE_MFRAMEW'), at.get('MFRAMEW_EAX')]);
  const view = new DataView(exe.buffer, exe.byteOffset, exe.byteLength), found = {};
  const target = p => p + 5 + view.getInt32(codeBase + p + 1, true);
  const near = p => { let best = null; for (const s of sorted) { if (s.offset > p) break; best = s; } return best; };
  for (let p = 10; p + 60 < sorted.at(-1).offset; p++) {
    if (exe[codeBase + p] !== 0xe8 || target(p) !== lookup) continue;
    if (exe[codeBase + p - 10] !== 0xc7 || exe[codeBase + p - 9] !== 0x05 || view.getUint32(codeBase + p - 8, true) !== a9) continue;
    const index = view.getUint32(codeBase + p - 4, true);
    let dwell = null;
    for (let q = p + 5; q < p + 45; q++) {
      const op = exe[codeBase + q];
      if (op === 0xb8 && view.getUint32(codeBase + q + 1, true) >= 1 && view.getUint32(codeBase + q + 1, true) <= 64) { dwell = view.getUint32(codeBase + q + 1, true); q += 4; continue; }
      if (op !== 0xe8 && op !== 0xe9) continue;
      if (stops.has(target(q))) break;
      if (!waits.has(target(q))) continue;
      if (dwell !== null) (found[index] ??= []).push({ dwell, near: near(p)?.name ?? null });
      break;
    }
  }
  return found;
}

/** The most common wait among `sites`; the shorter one on a tie. */
function pickDwell(sites) {
  const count = new Map();
  for (const s of sites) count.set(s.dwell, (count.get(s.dwell) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null;
}

/** A sound-call word: low byte is the code, bit 31 picks the 0x100 bank. */
const soundCode = word => (word & 0xff) | (word >>> 31 ? 0x100 : 0);

module.exports = { playUntil, replayStream, joinParts, placePart, composeSteps, encodePng, dwellSites, pickDwell, soundCode };
