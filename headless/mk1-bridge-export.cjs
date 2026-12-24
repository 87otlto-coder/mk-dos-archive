#!/usr/bin/env node
'use strict';
/**
 * Write everything that can be decoded from the original MS-DOS Mortal Kombat 1 as ScummBucketBridge bundles.
 *
 *   node headless/mk1-bridge-export.cjs --game <folder with MK1.EXE> --out <new folder> [--fighter KANO | --grouped] [--replace]
 *
 * Result: <out>/bundles/<name>/{bundle.json|sound.json, ...}, <out>/bundles/classification.json, <out>/export_summary.json
 * and <out>/COVERAGE.md. With --fighter only that fighter's own sequences are written, with --grouped only the assets that
 * mk1-classification.json already puts in a group.
 * The game folder is only read. The output holds game art and must stay outside Git; the command refuses a folder inside one.
 */
const crypto = require('node:crypto'), fs = require('node:fs'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const { replayStream, joinParts, playUntil, composeSteps, encodePng, dwellSites, pickDwell, soundCode } = require('./mk1-bridge.cjs');
const { composeBlocks, stack, literalCalls, coverageOf } = require('./mk1-formats.cjs');
const { loadGame } = require('./mk1-game.cjs');
const { readStage } = require('./mk1-stages.cjs');
const { writeStage, writeStagePieces, layerNote } = require('./mk1-stage-export.cjs');
const { moveFacts, groundOf, groundRule, drawnFacing, groupOf, orderOf } = require('./mk1-facts.cjs');
const LIB = require('./mk1-bridge-library.json');

const TOOL = 'mk-dos-archive', GAME = 'Mortal Kombat', EDITION = 'MS-DOS';
const DEFAULT_DWELL = 4;                       // the most common MFRAMEW wait in the game code
const TIMER_HZ = 60;                           // AIL_set_timer_frequency(timer, 60) in main_, checked below
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const slug = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const base = file => path.posix.basename(file).replace(/\.[^.]+$/, '');
const uniq = list => [...new Set(list)];

function parseArgs(argv) {
  const out = { fighter: null, replace: false, grouped: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--replace') out.replace = true;
    else if (argv[i] === '--grouped') out.grouped = true;
    else if (['--game', '--out', '--fighter'].includes(argv[i]) && argv[i + 1]) out[argv[i].slice(2)] = argv[++i];
    else throw new Error(`unknown or incomplete option ${argv[i]}`);
  }
  if (!out.game || !out.out) throw new Error('usage: node headless/mk1-bridge-export.cjs --game <MK1 folder> --out <new folder> [--fighter KANO | --grouped] [--replace]');
  if (out.fighter && out.grouped) throw new Error('--fighter and --grouped cannot be used together');
  if (out.fighter) {
    out.fighter = out.fighter.toUpperCase();
    if (!LIB.fighters[out.fighter]) throw new Error(`no fighter ${out.fighter}; available: ${Object.keys(LIB.fighters).join(', ')}`);
  }
  return out;
}

function checkOutput(out, game, replace) {
  const target = path.resolve(out), inGame = path.relative(path.resolve(game), target);
  if (!inGame.startsWith('..') && !path.isAbsolute(inGame)) throw new Error('--out must not be inside the game folder');
  for (let dir = target; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) throw new Error(`--out is inside the Git checkout ${dir}; extracted art must stay out of Git`);
    if (path.dirname(dir) === dir) break;
  }
  if (fs.existsSync(target) && fs.readdirSync(target).length) {
    let ours = false;
    try { ours = JSON.parse(fs.readFileSync(path.join(target, 'export_summary.json'), 'utf8')).tool === TOOL; } catch { /* not ours */ }
    if (!replace || !ours) throw new Error(`${target} is not empty${ours ? '; pass --replace to rebuild it' : ' and was not written by this command'}`);
  }
  return target;
}

function checkTimer(game) {
  const { exe, codeBase } = game, main = game.codeAt('main_'), setHz = game.codeAt('_AIL_set_timer_frequency');
  for (let p = main; p < main + 3000; p++) if (exe[codeBase + p] === 0xe8 && p + 5 + exe.readInt32LE(codeBase + p + 1) === setHz && exe[codeBase + p - 8] === 0x6a && exe[codeBase + p - 7] === TIMER_HZ) return;
  throw new Error('the 60 Hz game timer setup was not found in main_');
}

async function main() {
  const args = parseArgs(process.argv.slice(2)), target = checkOutput(args.out, args.game, args.replace);
  const game = await loadGame(args.game);
  checkTimer(game);
  let commit = 'unknown';
  try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: __dirname, encoding: 'utf8' }).trim(); } catch { /* not a checkout */ }

  // ---- colours -------------------------------------------------------------------------------------------------------
  const rules = LIB.palettes.map(r => ({ ...r, test: new RegExp(r.symbol) })), tables = new Map();
  const table = name => {
    if (!tables.has(name)) tables.set(name, name === 'white' ? Array(255).fill([255, 255, 255]) : game.palette(name).colours);
    return tables.get(name);
  };
  // A rule is proven when the game data attaches the same colour table to at least one picture that the rule covers.
  for (const r of rules) r.basis ??= r.palette === 'white' ? 'white' : 'name';
  const ruleFor = name => rules.find(r => r.test.test(name));
  for (const s of game.sprites.values()) {
    const r = s.ownPalette !== null && ruleFor(s.name);
    if (r && r.basis === 'name' && game.dataAt(r.palette) === s.ownPalette) r.basis = 'run';
  }
  /** One picture as a drawable part; `swap` gives ninja pictures the colours of the fighter that uses them. */
  const part = (offset, swap) => {
    const s = game.sprites.get(offset), rule = ruleFor(s.name);
    let name, colours, basis;
    if (s.ownPalette !== null) { ({ name, colours } = game.paletteAt(s.ownPalette)); basis = 'attached'; } else {
      if (!rule) throw new Error(`no colour rule for ${s.name}`);
      name = rule.palette; colours = table(name); basis = rule.basis;
    }
    if (swap?.recolour?.includes(name)) { name = swap.palette; colours = table(name); }
    const missing = s.top > colours.length;
    return { ...s, palette: name, basis, missing, colour: v => colours[v - 1] ?? [0, 0, 0] };
  };

  // ---- output --------------------------------------------------------------------------------------------------------
  if (fs.existsSync(target)) for (const name of ['bundles', 'export_summary.json', 'COVERAGE.md']) fs.rmSync(path.join(target, name), { recursive: true, force: true });
  const bundles = path.join(target, 'bundles');
  fs.mkdirSync(bundles, { recursive: true });
  fs.writeFileSync(path.join(target, 'export_summary.json'), JSON.stringify({ tool: TOOL, complete: false }));   // so --replace works after a failed run
  const origin = extra => ({ tool: TOOL, tool_commit: commit, exporter: 'mk1-bridge-export', game: GAME, edition: EDITION, rom_sha256: game.sha, rom_file: 'MK1.EXE', ...extra });
  const classes = {}, titles = new Map(), sequences = [], shown = new Set(), folders = new Set();
  const wanted = (entry, code = null) => !args.grouped || groupOf(entry, code) !== null, drawnIn = new Set();
  const classify = (entry, category, basis, code = null, named = true) => { const group = groupOf(entry, code); if (wanted(entry, code)) classes[entry] = { category, basis, confidence: 'name-table', ...(group ? { group, order: orderOf(entry, code, undefined, named) } : {}) }; };

  /** Write one picture bundle. `images` are RGBA frames of one size. */
  const writeBundle = b => {
    if (folders.has(b.folder)) throw new Error(`two bundles want the folder ${b.folder}`);
    folders.add(b.folder);
    if (!wanted(b.entry)) return;
    const n = (titles.get(b.entry + b.title) ?? 0) + 1;
    titles.set(b.entry + b.title, n);
    const title = n > 1 ? `${b.title} (${n})` : b.title, dir = path.join(bundles, b.folder), written = new Map();
    fs.mkdirSync(path.join(dir, 'frames'), { recursive: true });
    const frames = b.images.map((rgba, i) => {
      const png = encodePng(b.width, b.height, rgba), digest = sha(png);
      if (!written.has(digest)) { written.set(digest, `frames/${String(written.size).padStart(4, '0')}.png`); fs.writeFileSync(path.join(dir, written.get(digest)), png); }
      return { file: written.get(digest), sha256: digest, ticks: b.ticks[i] ?? b.ticks, anchor: b.anchor };
    });
    if (b.scene) {
      fs.mkdirSync(path.join(dir, 'scene', 'data'), { recursive: true });
      for (const [name, data] of b.scene.files) fs.writeFileSync(path.join(dir, 'scene', name), data);
      fs.writeFileSync(path.join(dir, 'scene', 'scene.json'), JSON.stringify(b.scene.scene, null, 1));
    }
    const loop = b.loop ?? { enabled: false, verified: false, start: 0 }, weak = Object.entries(b.status).filter(([k, v]) => v !== 'proven' && k !== 'name').map(([k, v]) => `${k} ${v}`);
    fs.writeFileSync(path.join(dir, 'bundle.json'), JSON.stringify({
      schema: 'animbundle/1', id: `mk1:${b.folder.replace(/\./g, ':')}`, name: `${b.object} - ${title}`, label: 'decoded', note: b.note,
      source: origin({ catalog_entry: b.entry, ...b.source }),
      canvas: { width: b.width, height: b.height, transparency: 'alpha', palette: `${b.palettes.join(' + ')}, baked` },
      timebase: { hz_num: TIMER_HZ, hz_den: 1, unit: '60 Hz game timer tick' }, frames,
      playback: { direction: 'forward', loop: { enabled: loop.enabled, verified: loop.verified, start_frame: loop.start, end_frame: frames.length - 1 }, phase_ticks: 0, flip_x: false },
      extra: { split: { title: weak.length ? `${title} (${weak.join(', ')})` : title, kind: loop.enabled ? 'loop' : frames.length === 1 ? 'still' : 'one-shot' }, status: b.status, ...b.extra },
    }, null, 2));
    sequences.push({ folder: b.folder, kind: b.kind, object: b.object, title, frames: frames.length, distinct_pictures: written.size, status: b.status, ticks: b.ticks, joined_parts: b.extra.parts?.length ?? 1, wait_read: !!b.status.timing && !/not traced|is a guess|most common wait|reuse the last/.test(b.extra.timing?.basis ?? '') && b.kind !== 'pictures' });
  };

  /** A sequence of steps, each made of one or more pictures. */
  const writeSteps = ({ object, folder, title, steps, replay, swap, order, timing, table: tableName, slots, spans, note = '', placement, home = object.body, facts = home && object.body ? moveFacts({ fighter: home.fighter, slots: [null], steps, ticks: timing.ticks }) : null }) => {
    const pieces = steps.map(s => s.parts.map(o => part(o, swap))), used = uniq(pieces.flat());
    used.forEach(p => { shown.add(p.offset); if (wanted(`mk1:${object.id}`)) drawnIn.add(p.offset); });
    const byStep = new Map(steps.map((s, i) => [i, pieces[i]]));
    const c = composeSteps(steps.map((s, i) => ({ target: i, x: s.x ?? 0, y: s.y ?? 0, flipped: s.flipped ?? false })), i => byStep.get(i));
    const ground = groundOf(c), facing = drawnFacing(home?.id ?? object.id);
    const colours = used.some(p => p.missing || !['attached', 'run', 'traced'].includes(p.basis)) ? 'estimated' : 'proven';
    const basis = uniq(used.map(p => `${p.palette}: ${LIB.paletteBasis[p.basis]}`));
    if (used.some(p => p.missing)) basis.push('some pixels use a colour number past the end of the colour table; shown in black');
    const status = { pixels: 'proven', order, colours, timing: steps.length > 1 ? 'estimated' : 'unknown', placement: placement ?? (steps.some(s => s.flipped) ? 'estimated' : 'proven'), name: 'estimated' };
    if (steps.length === 1) delete status.timing;
    writeBundle({ kind: 'sprites', object: object.name, entry: `mk1:${object.id}`, folder, title, width: c.width, height: c.height, anchor: c.anchor, images: c.frames, ticks: steps.some(s => s.ticks) ? steps.map(s => s.ticks ?? timing.ticks) : timing.ticks, palettes: uniq(used.map(p => p.palette)), status,
      loop: replay ? { enabled: replay.loops, verified: replay.loops && replay.loopIsClosed, start: replay.loopStart } : undefined,
      source: { part: 'sprites', ...(tableName ? { table: tableName, slots } : {}) },
      note: `Decoded from MK1.EXE${tableName ? ` ${tableName} slot ${slots.join(', ')}` : ''} and its .GRA pictures. Pixels proven. Frame order ${order === 'proven' ? 'read from the game data' : 'estimated from the numbers in the original frame names'}. `
        + `Colours ${colours} (${basis.join('; ')}). ${steps.length > 1 ? `Timing estimated (${timing.basis}). ` : ''}The English name is our reading of the original names.${note ? ` ${note}` : ''}`,
      extra: { timing: { status: 'estimated', basis: timing.basis, ticks_per_frame: timing.ticks, code_sites: timing.sites ?? [] }, ...(spans ? { parts: spans } : {}), original_frames: pieces.map(l => l.map(p => p.name).join('+')), colour_basis: basis,
        anchor_meaning: 'the object position used by the game, near the top of a standing fighter; not the feet',
        ...(facts ? { move: facts.move, events: facts.events } : {}), ...(facing ? { facing: { ...facing, mirror: true } } : {}),
        ...(home?.ground ? { position: { placement_offset: [0, home.ground.offset], ground_contact: ground, moves_object_by: [replay?.end?.x ?? 0, replay?.end?.y ?? 0],
          status: { origin: 'proven', placement_offset: home.ground.status, ground_contact: 'proven', moves_object_by: 'proven' },
          basis: `placement_offset goes from the object position to the floor line: ${home.ground.basis}. One value serves every move, so changing moves does not shift the fighter. ground_contact is the lowest visible row of each frame; the game does not line it up per picture.` } } : {}),
        steps: steps.map(s => ({ x: s.x ?? 0, y: s.y ?? 0, flipped: !!s.flipped, no_wait: !!s.held, ...(s.ticks ? { ticks: s.ticks } : {}) })), ...(replay ? { callbacks: replay.callbacks, loop_returns_to_start_position: replay.loopIsClosed } : {}) } });
    classify(`mk1:${object.id}`, object.category, 'original frame names in MK1.EXE');
  };
  const fragmentsOf = body => ({ ...body, id: `${body.id}-fragments`, name: `${body.name}, animation fragments` });
  const guess = why => ({ ticks: DEFAULT_DWELL, basis: `${why}; ${DEFAULT_DWELL} ticks is the most common wait in the game code` });
  const soundEntry = code => { const file = game.sounds.get(code); if (!file) throw new Error(`the game lists no file for sound ${code}`); return `mk1:sound:${slug(base(file))}`; };
  const objects = LIB.objects.map(o => ({ ...o, test: new RegExp(o.symbol) }));
  const nameOf = o => game.sprites.get(o).name;
  const setOf = o => (/\d[a-z]$/.test(nameOf(o)) ? nameOf(o).slice(0, -1) : nameOf(o).replace(/\d.*$/, ''));     // torch1a -> torch1, KSTANCE3 -> KSTANCE

  // ---- fighters: every slot of the game's own animation tables ----------------------------------------------------------
  const dwell = dwellSites(game.exe, game.codeBase, game.code, game.dataAt('A9')), skipped = [], bodies = new Map(), done = new Set();
  const chosen = args.fighter ? [args.fighter] : Object.keys(LIB.fighters);
  for (const id of chosen) {
    const f = LIB.fighters[id], body = { fighter: id, id: slug(id), name: f.name, category: f.category, ground: groundRule(id) }, swap = f.recolour ? f : null, groups = new Map();
    bodies.set(id, body);
    const twins = new Map(), others = new RegExp(Object.entries(LIB.codeNames).filter(([k]) => k !== id).map(([, v]) => v).join('|'));
    for (const entry of game.tables.find(t => t.symbol === f.table).entries) {
      if (f.skip?.includes(entry.index)) continue;
      const replays = entry.parts.map(p => replayStream(p)).filter(r => r.steps.some(s => game.frameParts(s.target).length));
      if (!replays.length && entry.picture !== null) replays.push({ steps: [{ target: entry.picture, x: 0, y: 0, flipped: false, held: true }], loops: false, loopStart: 0, loopIsClosed: true, callbacks: [] });
      if (!replays.length) { skipped.push({ fighter: id, slot: entry.index, reason: entry.parts.length ? 'no picture in the stream' : `no animation (${entry.kind})` }); continue; }
      // Several parts are one move: the code plays a part, waits for a hit, a button or the landing, and plays on.
      const usable = entry.parts.filter(p => replayStream(p).steps.some(s => game.frameParts(s.target).length)), many = usable.length > 1;
      // A slot without readings of its own takes those of an earlier slot that holds the same streams.
      const read = i => LIB.joins[`${id}:${i}`] ?? (f.ownMoves ? undefined : LIB.joins[i]), content = JSON.stringify(entry.parts.map(p => p.start));
      if (!twins.has(content)) twins.set(content, []);
      twins.get(content).push(entry.index);
      const twin = !entry.parts.length ? undefined : twins.get(content).find(i => read(i) || LIB.slotWaits[id]?.[i]), source = read(entry.index) || LIB.slotWaits[id]?.[entry.index] ? entry.index : twin;
      const plan = read(source) ?? {};
      const near = pickDwell((dwell[entry.index] ?? []).filter(s => !s.near || !others.test(s.near)));
      // A wait traced for this slot wins; the second number is for the part that repeats.
      const waits = many ? null : LIB.slotWaits[id]?.[source], timed = waits?.until ? waits : null, traced = timed ? null : waits;
      const replay = many ? joinParts(usable, plan, near ?? DEFAULT_DWELL) : timed ? playUntil(replays[0], timed) : replays[0];
      const steps = replay.steps.map((s, i) => ({ ...s, parts: game.frameParts(s.target), ...(traced ? { ticks: traced.length > 1 && i >= replay.loopStart ? traced[1] : traced[0] } : {}) }));
      const key = JSON.stringify([steps.map(s => [s.parts, s.x, s.y, s.flipped, s.held, s.ticks]), replay.loops, replay.loopStart, replay.callbacks]);
      if (groups.has(key)) groups.get(key).slots.push(entry.index); else groups.set(key, { slots: [entry.index], plan: many ? plan : null, steps, replay });
    }
    for (const { slots, plan, steps, replay } of groups.values()) {
      const first = nameOf(steps.find(s => s.parts.length).parts[0]), found = objects.find(o => o.test.test(first));
      const object = !found ? body : found.perFighter ? { ...found, id: `${body.id}-${found.id}`, name: `${f.name} ${found.name}` } : found;
      const isBody = !found || found.id === 'shang-tsung', key = found && !found.perFighter && !isBody ? JSON.stringify([steps.map(s => s.parts)]) : null;
      if (key) { if (done.has(key)) continue; done.add(key); }
      const label = isBody ? slots.map(i => f.moves[i] ?? (f.ownMoves ? undefined : LIB.moves[i])).find(Boolean) ?? first.replace(/^.*ST(?:AN|ND|ANC|ANCE)(\d)$/, 'Stance still $1') : found.title ?? slots.map(i => LIB.slotTitles[i]).find(Boolean) ?? first;
      const sites = slots.flatMap(i => dwell[i] ?? []).filter(s => !s.near || !others.test(s.near)), wait = pickDwell(sites), parts = replay.spans?.length;
      const folderOf = slot => { const g = [...groups.values()].find(x => x.slots.includes(slot)); return g ? `${body.id}.${String(g.slots[0]).padStart(3, '0')}` : null; };
      const facts = isBody ? moveFacts({ fighter: id, slots, steps, ticks: wait ?? DEFAULT_DWELL, replay, folderOf }) : null;
      for (const e of facts?.events ?? []) if (e.sound_code !== undefined) e.sound = soundEntry(e.sound_code);
      const joined = plan && { ticks: wait ?? DEFAULT_DWELL, basis: plan.waits?.length >= parts ? `waits of all ${parts} parts read from the game code (${plan.code}); not compared with a running game`
        : plan.waits ? `waits of ${plan.waits.length} of ${parts} parts read from the game code (${plan.code}); the rest reuse the last one` : `${wait !== null ? 'the wait of the first part was read from the game code' : `${DEFAULT_DWELL} ticks is the most common wait in the game code`}; the waits of the other parts are not traced` };
      writeSteps({ object: facts?.fragment ? fragmentsOf(body) : isBody ? body : object, home: isBody ? body : undefined, facts, folder: `${body.id}.${String(slots[0]).padStart(3, '0')}`, title: label, steps, replay, swap, order: 'proven', table: f.table, slots, spans: replay.spans,
        note: [f.note, plan && `This move is stored in ${parts} parts that the game plays one after another${replay.loops ? '; it repeats from the loop point' : ''}. They are joined here.`, plan?.note].filter(Boolean).join(' '),
        timing: joined ?? (steps[0].ticks ? { ticks: steps[0].ticks, basis: 'wait read from the game code that plays this slot; not compared with a running game', sites } : wait !== null ? { ticks: wait, basis: 'wait read from the game code that starts this slot; not compared with a running game', sites } : guess('no fixed wait found for this slot')) });
    }
  }

  // ---- everything else that the data lists or names ------------------------------------------------------------------------
  if (!args.fighter) {
    const counts = new Map(), next = id => { counts.set(id, (counts.get(id) ?? 0) + 1); return `${id}.x${String(counts.get(id)).padStart(2, '0')}`; };
    const natural = (a, b) => nameOf(a).localeCompare(nameOf(b), 'en', { numeric: true });
    const objectOf = offset => {
      const name = nameOf(offset), hit = objects.find(o => o.test.test(name));
      const owner = Object.entries(LIB.fighters).find(([, f]) => f.frames && new RegExp(f.frames).test(name));
      if (hit?.perFighter) { const [, f] = Object.entries(LIB.fighters).find(([, x]) => x.palette === ruleFor(name).palette); const b = [...bodies.values()].find(x => x.name === f.name); return { ...hit, id: `${b.id}-${hit.id}`, name: `${f.name} ${hit.name}` }; }
      if (hit) return hit;
      if (owner) { const b = bodies.get(owner[0]); return { ...fragmentsOf(b), body: b }; }      // a fighter's picture in no slot
      throw new Error(`no object for ${name}`);
    };
    const titleOf = o => Object.entries(LIB.titles).find(([k]) => new RegExp(k).test(nameOf(o)))?.[1];
    // Rows that mix sets, such as digits followed by portraits, are cut where the set changes.
    const writeRuns = items => {
      const runs = [];
      for (const o of items) { const id = objectOf(o).id, set = id.startsWith('font-') ? id : setOf(o); if (runs.at(-1)?.id === id && runs.at(-1).set === set) runs.at(-1).items.push(o); else runs.push({ id, set, items: [o] }); }
      for (const run of runs) if (uniq(run.items).length > 1 && !run.items.every(o => shown.has(o))) writeSteps({ object: objectOf(run.items[0]), folder: next(run.id), title: titleOf(run.items[0]) ?? (run.set === run.id ? 'Letters, numbers and signs' : run.set), steps: run.items.map(o => ({ parts: [o] })), order: 'estimated', timing: guess('the wait is not traced') });
    };
    writeStagePieces({ game, writeSteps, objectOf, next });
    for (const stream of game.streams) {
      const hex = o => `0x${o.toString(16)}`, join = LIB.effectJoins[hex(stream.start)], waits = LIB.effectWaits[hex(stream.start)];
      if (Object.values(LIB.effectJoins).some(j => j.parts.indexOf(hex(stream.start)) > 0)) continue;           // shown with its first part
      const partsOf = join?.parts.map(h => game.streams.find(s => hex(s.start) === h));
      const replay = join ? joinParts(partsOf, join, DEFAULT_DWELL) : replayStream(stream), steps = replay.steps.map(s => ({ ...s, parts: game.frameParts(s.target) })), all = steps.flatMap(s => s.parts), first = all[0];
      if (uniq(all.map(o => objectOf(o).id)).length > 1) { if (steps.every(s => s.parts.length < 2)) writeRuns(all); continue; }
      const key = JSON.stringify([steps.map(s => s.parts)]);
      if (done.has(key) || all.every(o => shown.has(o) && !objectOf(o).id.startsWith('raiden-body'))) continue;
      done.add(key);
      writeSteps({ object: objectOf(first), folder: next(objectOf(first).id), title: titleOf(first) ?? setOf(first), steps, replay, order: 'proven', spans: replay.spans,
        timing: join || waits ? { ticks: join ? join.waits[0] : waits[0], basis: `wait read from the game code (${join ? join.code : waits[1]}); not compared with a running game` } : guess('the wait is not traced') });
    }
    for (const o of game.stills) { const pieces = game.frameParts(o); if (!pieces.every(p => shown.has(p))) writeSteps({ object: objectOf(pieces[0]), folder: next(objectOf(pieces[0]).id), title: `${titleOf(pieces[0]) ?? setOf(pieces[0])}, first picture`, steps: [{ parts: pieces }], order: 'proven', timing: guess('still picture') }); }
    for (const list of game.lists) writeRuns(list.items);
    // The rest: pictures no list or table names, grouped by the first part of their name.
    const rest = new Map();
    for (const o of game.sprites.keys()) if (!shown.has(o)) { const object = objectOf(o), key = object.id.startsWith('font-') ? object.id : `${object.id}|${setOf(o)}`; rest.set(key, [...(rest.get(key) ?? []), o]); }
    for (const items of rest.values()) {
      items.sort(natural);
      const object = objectOf(items[0]), isFont = object.id.startsWith('font-'), together = items.length > 1 && (isFont || object.category !== 'prop');
      const note = 'No animation list for these pictures was found in the game data.';
      if (together) writeSteps({ object, folder: next(object.id), title: isFont ? 'Letters, numbers and signs' : titleOf(items[0]) ?? `${setOf(items[0])} pictures`, steps: items.map(o => ({ parts: [o] })), order: 'estimated', timing: guess('no animation list found'), note });
      else for (const o of items) writeSteps({ object, folder: next(object.id), title: titleOf(o) ?? nameOf(o), steps: [{ parts: [o] }], order: 'proven', timing: guess('still picture') });
    }

    // ---- stages and screens ------------------------------------------------------------------------------------------------
    const still = { ticks: TIMER_HZ, anchor: [0, 0] };
    for (const m of game.modules) if (LIB.fightStages[m.name]) writeStage({ game, module: m.name, writeBundle, classify });
    for (const m of game.modules) {
      if (LIB.sameStage[m.name]) continue;
      const [name, category] = LIB.stages[m.name] ?? [m.name, 'screen'], id = slug(m.name.replace(/_MOD$/, '')), entry = `mk1:stage:${id}`, isLevel = category === 'level';
      const same = Object.entries(LIB.sameStage).filter(([, v]) => v === m.name).map(([k]) => k);
      const drawn = m.items.map(i => { const c = composeBlocks(game.layers.get(i.layer).blocks); return { ...c, layer: i.layer, x: i.x + c.left, y: i.y + c.top, px: i.x, py: i.y }; });
      const source = extra => ({ part: isLevel ? 'stages' : 'screens', module: m.name, same_layers_as: same, ...extra });
      const palettes = l => uniq(game.layers.get(l).blocks.map(b => b.palette.name));
      const stage = LIB.fightStages[m.name] ? readStage(game, m.name) : null;
      if (drawn.length > 1 && !stage) {
        const all = stack([...drawn].reverse());
        writeBundle({ kind: 'stages', object: name, entry, folder: `stage.${id}.00`, title: 'All layers together', width: all.width, height: all.height, images: [all.rgba], ...still, palettes: uniq(m.items.flatMap(i => palettes(i.layer))),
          status: { pixels: 'proven', colours: 'proven', placement: 'estimated', name: 'estimated' }, source: source({ layers: m.items }),
          note: `Decoded from ${m.name} in MK1.EXE. Every layer at full width, at the position the game data gives it. In the game each layer scrolls at its own speed, so how they line up here is estimated. Moving pieces such as clouds and torches are separate objects. The stage name is our reading.`, extra: {} });
      }
      drawn.forEach((d, i) => writeBundle({ kind: 'stages', object: name, entry, folder: `stage.${id}.${String(i + 1).padStart(2, '0')}`, title: drawn.length > 1 ? `Layer ${i + 1} of ${drawn.length}, ${i ? i === drawn.length - 1 ? 'back' : 'between' : 'front'}` : 'Screen', width: d.width, height: d.height, images: [d.rgba], ...still, palettes: palettes(d.layer),
        status: { pixels: 'proven', colours: 'proven', placement: 'proven', name: 'estimated' }, source: source({ layer: d.layer, x: d.px, y: d.py }),
        note: `Decoded from ${d.layer} in MK1.EXE: ${game.layers.get(d.layer).blocks.length} blocks placed and coloured as the game data says. The name is our reading.${stage ? ` ${layerNote(stage, d.layer)}` : ''}`, extra: { blocks: game.layers.get(d.layer).blocks.length, ...(stage ? { scroll_speed: stage.speed[stage.layers.find(l => l.name === d.layer).list] } : {}) } }));
      classify(entry, isLevel ? 'level' : 'world-map', `${m.name} in MK1.EXE`);
    }
    const grey = Array.from({ length: 255 }, (_, v) => [v * 4 + 3, v * 4 + 3, v * 4 + 3].map(c => Math.min(255, c)));
    [...game.tiles.values()].filter(t => !game.placed.has(t.offset)).forEach((t, i) => {
      const c = composeBlocks([{ picture: t, x: 0, y: 0, flipX: false, flipY: false, depth: 0, order: 0, palette: { colours: grey } }]);
      writeBundle({ kind: 'stages', object: 'Unused stage blocks', entry: 'mk1:unused-stage-blocks', folder: `unused-stage-blocks.${String(i).padStart(2, '0')}`, title: `${base(t.file)} block at ${t.at}`, width: c.width, height: c.height, images: [c.rgba], ...still, palettes: ['grey'],
        status: { pixels: 'proven', colours: 'unknown', name: 'unknown' }, source: { part: 'sprites', file: t.file, offset: t.at }, note: 'A stage block that no stage layer places. Its colour table is unknown, so it is shown in grey.', extra: {} });
      classify('mk1:unused-stage-blocks', 'prop', 'stage block tables in MK1.EXE');
    });

    // ---- title, biography and ending pictures ---------------------------------------------------------------------------------
    for (const p of game.pictures) {
      const id = base(p.path), name = LIB.pictures[id] ?? id, { width, height } = p.frames[0], entry = `mk1:picture:${slug(id)}`, moving = p.frames.length > 1;
      if (p.frames.some(f => f.width !== width || f.height !== height)) throw new Error(`${id} has frames of different sizes`);
      const images = p.frames.map(f => { const rgba = Buffer.alloc(width * height * 4, 255); f.pixels.forEach((v, i) => rgba.set(p.colours[v], i * 4)); return rgba; });
      writeBundle({ kind: 'pictures', object: name, entry, folder: `picture.${slug(id)}`, title: moving ? 'Animation' : 'Picture', width, height, images, ticks: moving ? DEFAULT_DWELL : TIMER_HZ, anchor: [0, 0], palettes: ['own colours'],
        status: { pixels: 'proven', colours: 'proven', ...(moving ? { order: 'estimated', timing: 'estimated' } : {}), name: 'estimated' }, source: { part: 'pictures', file: p.path },
        note: `Decoded from ${p.path} with the colours stored in that file.${moving ? ' The frames are shown in file order; the order and speed the game uses are estimated.' : ''} The name is our reading of the file name and the picture.`, extra: {} });
      classify(entry, 'world-map', `original file name ${p.path}`);
    }
  }

  // ---- music and sounds --------------------------------------------------------------------------------------------------------
  const sounds = [];
  if (!args.fighter) {
    const { player, boon } = game.soundTables, end = game.code.at(-1).offset, callers = new Map(), names = new Map(), at = (t, i) => soundCode(game.u32(t.at + 4 * i));
    for (const [fn, t] of [['PLAYER_SOUND', player], ['BOONSND', boon]]) for (const c of literalCalls(game.exe, game.codeBase, end, game.codeAt(fn))) if (c.value < t.count) callers.set(at(t, c.value), uniq([...(callers.get(at(t, c.value)) ?? []), game.codeNear(c.at)]));
    for (const g of LIB.sounds) for (let i = 0; i < g.count; i++) { const c = at(player, g.first + i); if (!names.has(c)) names.set(c, [`${g.name}${g.count > 1 ? ` ${i + 1}` : ''}`, g.function]); }
    for (const [c, v] of Object.entries(LIB.soundNames)) if (!names.has(Number(c))) names.set(Number(c), v);
    const files = new Map([...game.sounds].map(([c, f]) => [f.toUpperCase(), c]));
    for (const f of game.listing.filter(x => /\.WAV$/i.test(x.path)).sort((a, b) => a.path.localeCompare(b.path))) {
      const code = files.get(f.path.toUpperCase()) ?? null, id = base(f.path), music = code !== null && code >= LIB.musicCodes[0] && code <= LIB.musicCodes[1], known = names.get(code), who = callers.get(code) ?? [];
      const wav = await game.read(f.path), fmt = wav.indexOf('fmt '), data = wav.indexOf('data');
      if (wav.toString('latin1', 0, 4) !== 'RIFF' || fmt < 0 || data < 0) throw new Error(`${f.path} is not a WAV file`);
      const seconds = Math.min(wav.readUInt32LE(data + 4), wav.length - data - 8) / wav.readUInt32LE(fmt + 16);
      if (!wanted(`mk1:sound:${slug(id)}`, code)) continue;
      const name = known?.[0] ?? `${music ? 'Music' : 'Sound'} ${id}`, folder = `${music ? 'music' : 'sound'}.${slug(id)}`, entry = `mk1:sound:${slug(id)}`, dir = path.join(bundles, folder);
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'audio.wav'), wav);
      classify(entry, music ? 'music' : 'sound-effect', known ? `original function ${known[1]} in MK1.EXE` : music ? 'sound number and length' : 'sound table in MK1.EXE', code, !!known);
      const why = known ? `The game function ${known[1]} plays it, and the English name is our reading of that function name.` : music ? 'Listed as music because of its number and length. That is estimated and was not checked by ear.' : `What it is used for is unknown, so it keeps its file name.${who.length ? ` Played by ${who.join(', ')}.` : ''}`;
      fs.writeFileSync(path.join(dir, 'sound.json'), JSON.stringify({
        schema: 'soundbundle/1', id: entry, name, label: 'raw', note: `Original file ${f.path}, copied unchanged. ${why}${code === null ? ' The game program does not list this file.' : ''}`,
        source: origin({ catalog_entry: entry, part: 'audio', source_file: f.path, sound_code: code, called_by: known ? uniq([known[1], ...who]) : who }),
        audio: { file: 'audio.wav', sha256: sha(wav), bytes: wav.length, seconds: Math.round(seconds * 1000) / 1000, kind: music ? 'music' : 'effect', voice: null },
        loop: null, status: { samples: 'proven', name: known || music ? 'estimated' : 'unknown' }, tags: ['audio', ...(music ? ['music'] : []), ...who],
      }, null, 2));
      sounds.push({ folder, name, file: f.path, seconds, music, named: !!known });
    }
  }
  fs.writeFileSync(path.join(bundles, 'classification.json'), JSON.stringify({ schema: 1, rom_sha256: game.sha, asset_ids: 'stable', entries: classes }, null, 2));

  // ---- coverage: distinct pictures and the share of each file's bytes ------------------------------------------------------------
  const ranges = new Map(), add = (file, at, used) => { if (!ranges.has(file)) ranges.set(file, new Map()); ranges.get(file).set(at, used); };
  for (const o of drawnIn) { const s = game.sprites.get(o); add(s.file, s.at, s.used); }
  if (!args.fighter && !args.grouped) for (const t of game.tiles.values()) add(t.file, t.at, t.used);
  const files = {};
  for (const g of game.graphics.filter(g => g?.bytes)) {
    const p = !args.fighter && !args.grouped && game.pictures.find(x => x.path === g.path);
    if (p) files[g.path] = { distinct_pictures: p.frames.length, bytes_used: g.bytes.length, file_bytes: g.bytes.length, gaps: [] };
    else { const c = coverageOf(ranges.get(g.path) ?? new Map(), g.bytes); files[g.path] = { distinct_pictures: ranges.get(g.path)?.size ?? 0, ...c }; }
  }
  const total = k => Object.values(files).reduce((n, f) => n + f[k], 0), kinds = k => sequences.filter(s => s.kind === k);
  const label = (k, v) => sequences.filter(s => s.status[k] === v).length;
  const summary = { tool: TOOL, complete: true, tool_commit: commit, game: GAME, edition: EDITION, rom_sha256: game.sha, fighter: args.fighter, grouped_only: args.grouped, distinct_pictures: total('distinct_pictures'), bytes_used: total('bytes_used'), file_bytes: total('file_bytes'),
    bundles: sequences.length + sounds.length, assets: Object.keys(classes).length, sprite_sequences: kinds('sprites').length, stage_pictures: kinds('stages').length, picture_files: kinds('pictures').length,
    colours: { proven: label('colours', 'proven'), estimated: label('colours', 'estimated'), unknown: label('colours', 'unknown') }, frame_order_estimated: label('order', 'estimated'), moves_joined_from_parts: sequences.filter(s => s.joined_parts > 1).length,
    waits_read: sequences.filter(s => s.wait_read).length, waits_guessed: sequences.filter(s => s.status.timing && !s.wait_read).length,
    sound_files: sounds.length, music_files: sounds.filter(s => s.music).length, sounds_without_a_known_use: sounds.filter(s => !s.named && !s.music).length, files, sequences, sounds, skipped };
  fs.writeFileSync(path.join(target, 'export_summary.json'), JSON.stringify(summary, null, 2));
  if (!args.fighter && !args.grouped) fs.writeFileSync(path.join(target, 'COVERAGE.md'), coverageText(summary, game));
  console.log(JSON.stringify({ out: target, ...summary, files: undefined, sequences: undefined, sounds: undefined, skipped: skipped.length }, null, 2));
}

function coverageText(s, game) {
  const pct = (a, b) => (b ? `${(Math.floor((a / b) * 1000) / 10).toFixed(1)}%` : '-');
  const samples = game.listing.find(f => /SAMPLES\.DAT$/i.test(f.path)), gaps = Object.entries(s.files).flatMap(([f, c]) => c.gaps.map(g => `${g.bytes} bytes at ${g.at} in ${base(f)}.GRA`));
  return `# Mortal Kombat 1 (MS-DOS): what the export covers

Written by ${TOOL} ${s.tool_commit.slice(0, 7)}. Each picture is counted once. Colour variants are not counted as extra pictures.

| | |
|---|---|
| Distinct pictures | ${s.distinct_pictures} |
| Picture file data decoded | ${pct(s.bytes_used, s.file_bytes)} (${s.bytes_used} of ${s.file_bytes} bytes) |
| Sprite sequences and stills | ${s.sprite_sequences} |
| Stage and screen pictures, with layers | ${s.stage_pictures} |
| Title, biography and ending files | ${s.picture_files} |
| Sound files | ${s.sound_files}, ${s.music_files} of them listed as music |

Colours: ${s.colours.proven} pictures or sequences proven, ${s.colours.estimated} estimated, ${s.colours.unknown} unknown.

## Still missing or not certain

- Picture data not decoded: ${gaps.length ? gaps.join('; ') : 'none'}.
- ${[...game.tiles.values()].length - game.placed.size} stage blocks that no stage uses have unknown colours. They are shown in grey.
- ${samples ? `SAMPLES.DAT (${samples.size} bytes) is not decoded. Its format and use are unknown.` : 'SAMPLES.DAT was not in the game folder.'}
- Speed: ${s.waits_read} sequences use waits read from the game program and ${s.waits_guessed} use a guess. None was compared with a running game.
- Frame order: ${s.frame_order_estimated} sequences are ordered by the numbers in the original names, because no list for them was found.
- Stages: the sky, scroll speeds, camera limits and moving pieces come from the game program. The speed of the camera ride is ours, and the camera's up and down movement is left out.
- Sounds: ${s.sounds_without_a_known_use} sound files have no known use and keep their file names. Music is listed by number and length only.
- English names are our reading of the original names.

## By picture file

| File | Pictures | Decoded |
|---|---|---|
${Object.entries(s.files).sort().map(([f, c]) => `| ${base(f)}.GRA | ${c.distinct_pictures} | ${pct(c.bytes_used, c.file_bytes)} |`).join('\n')}
`;
}
main().catch(error => { console.error(`MK1 bridge export failed: ${error.stack}`); process.exitCode = 1; });
