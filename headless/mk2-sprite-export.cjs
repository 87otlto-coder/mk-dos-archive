'use strict';
/** Writes the MK2 fighters, move by move, then every other animation stream of the program, then the pictures that no stream shows. */
const { joinParts, playUntil, composeSteps } = require('./mk1-bridge.cjs');
const { moveFacts, groundOf } = require('./mk1-facts.cjs');
const { parseStream, hex } = require('./mk2-game.cjs');
const { SLOTS, slotsOf, partsOf } = require('./mk2-fighters.cjs');

const DEFAULT_WAIT = 4, COMMON = 0x36cc4, OWN_COLOURS = '0x129d2', TORN = 0x52014;
const uniq = list => [...new Set(list)];
const same = { 14: 10, 15: 10, 16: 4 };                  // the throw routine at 0x40b63 treats Smoke and Noob Saibot as Scorpion, and Jade as Kitana
const BASIS = {
  attached: 'the colour table that the game data attaches to the picture that starts this sequence', fighter: "the fighter's colour table in the program (0x6c1b8)",
  table: 'a table in the program with one colour table per fighter', file: 'the colour table that the game data attaches to other pictures of the same file', guess: 'chosen by looking at the result',
};
const PROVEN = ['attached', 'fighter', 'table'];

/** A number, or 'address:stride' for a table in the program with one 16-bit number per fighter. */
const numberOf = (game, v, fighter) => (typeof v !== 'string' ? v : game.u16(Number(v.split(':')[0]) + Number(v.split(':')[1]) * fighter));

/** Sound commands inside a stream become callbacks, so that they are kept as events. */
const withSounds = part => ({ ...part, events: part.events.map(e => (e.kind === 'sound' ? { ...e, kind: 'callback', exactCodeSymbol: `sound ${hex(e.code)}` } : e)) });

function spriteExport({ game, lib, writeBundle, classify, shown, soundOf = () => null }) {
  const calls = { ...lib.calls }, colour = (at, basis) => ({ at, basis });
  const fighterColours = f => colour(game.u32(game.AT.coloursOne + 4 * f), 'fighter');
  const tornColours = f => colour(game.u32(TORN + 8 * (same[f] ?? f)), 'table');
  const named = (name, f) => (name === 'torn' ? tornColours(f) : name === 'common' ? colour(COMMON, 'guess') : null);
  const facts = { ...lib, fragments: [], fragmentsName: 'Animation fragments', fighters: Object.fromEntries(lib.fighters.map(f => [f.key, f])), calls };

  /** Gives every step its pieces and colours. A call to 0x129d2 switches to the colours that belong to the next picture. */
  const dress = (replay, start) => {
    let now = start;
    return replay.steps.map((s, i) => {
      const parts = game.frameParts(s.target), own = parts.length ? game.sprites.get(parts[0]).ownPalette : null;
      if (own && replay.callbacks.some(c => c.beforeStep === i && c.symbol === OWN_COLOURS)) now = colour(own, 'attached');
      return { ...s, parts, colours: s.colours ?? now };
    });
  };
  const joinedOf = (parts, plan, f) => {
    const waits = plan.waits?.map(w => numberOf(game, w, f)), holds = plan.holds?.map(w => numberOf(game, w, f));
    const r = joinParts(parts.map(withSounds), { waits, holds, air: plan.air }, DEFAULT_WAIT);
    return plan.until ? playUntil(r, { each: waits[0], until: plan.until }) : r;
  };
  const timingOf = (plan, n) => (!plan.waits ? `no fixed wait found; ${DEFAULT_WAIT} ticks is a guess` : plan.waits.length >= n ? `waits read from the program (${plan.code}); not compared with a running game` : `the first ${plan.waits.length > 1 ? `${plan.waits.length} waits were` : 'wait was'} read from the program (${plan.code}); the other parts reuse the last one`);

  const write = ({ object, entry, folder, title, steps, replay, order, timing, source, category, body, move, note = '' }) => {
    const pictures = steps.map(s => s.parts.map(o => { const table = game.paletteAt(s.colours.at); return { ...game.sprites.get(o), palette: table, basis: s.colours.basis, colour: v => table.colours[v - 1] }; })), used = pictures.flat();
    used.forEach(p => shown.add(p.offset));
    const c = composeSteps(steps.map((s, i) => ({ target: i, x: s.x ?? 0, y: s.y ?? 0, flipped: !!s.flipped, upsideDown: !!s.upsideDown })), i => pictures[i]), short = used.some(p => p.top > p.palette.count);
    const colours = used.every(p => PROVEN.includes(p.basis)) && !short ? 'proven' : 'estimated', basis = uniq(used.map(p => `${p.palette.name}: ${BASIS[p.basis]}`));
    if (short) basis.push('some pixels use a colour number past the end of the colour table; shown in black');
    const many = steps.length > 1, status = { pixels: 'proven', order, colours, ...(many ? { timing: 'estimated' } : {}), placement: 'proven', name: 'estimated' }, spans = replay?.spans?.length > 1 ? replay.spans : null;
    writeBundle({ kind: 'sprites', object, entry, folder, title, width: c.width, height: c.height, anchor: c.anchor, images: c.frames, ticks: steps.map(s => s.ticks ?? DEFAULT_WAIT), palettes: uniq(used.map(p => p.palette.name)), status,
      loop: replay ? { enabled: replay.loops, verified: replay.loops && replay.loopIsClosed, start: replay.loopStart } : undefined, source: { part: 'sprites', ...source },
      note: `Decoded from MK2.EXE and its .GRA pictures. Frame order ${order === 'proven' ? 'read from the game data' : 'estimated from the order of the pictures in the game files'}. Colours ${colours} (${basis.join('; ')}). ${many ? `Timing estimated (${timing}). ` : ''}${spans ? `The game keeps this in ${spans.length} parts that it plays one after another; they are joined here. ` : ''}MK2.EXE holds no developer names, so the English name is our reading of the pictures.${note ? ` ${note}` : ''}`,
      extra: { ...(many ? { timing: { status: 'estimated', basis: timing } } : {}), ...(spans ? { parts: spans } : {}), original_frames: pictures.map(l => l.map(p => p.name).join('+')), colour_basis: basis, anchor_meaning: 'the object position used by the game; for a fighter it is near the top and not at the feet',
        ...(move ? { move: move.move, events: move.events } : {}), ...(body || move ? { facing: { drawn: 'right', status: 'estimated', basis: 'seen in the pictures', mirror: true } } : {}),
        ...(body ? { position: { placement_offset: [0, body.ground], ground_contact: groundOf(c), moves_object_by: [replay?.end?.x ?? 0, replay?.end?.y ?? 0], status: { origin: 'proven', placement_offset: 'proven', ground_contact: 'proven', moves_object_by: 'proven' },
          basis: 'placement_offset goes from the object position to the floor line and was read from the table at 0x6c240. One value serves every move, so changing moves does not shift the fighter.' } } : {}),
        steps: steps.map(s => ({ x: s.x ?? 0, y: s.y ?? 0, flipped: !!s.flipped, ...(s.upsideDown ? { upside_down: true } : {}), no_wait: !!s.held, ticks: s.ticks ?? DEFAULT_WAIT })), ...(replay ? { callbacks: replay.callbacks, loop_returns_to_start_position: replay.loopIsClosed } : {}) } });
    classify(entry, category, 'pictures and tables in MK2.EXE');
  };

  // ---- fighters ---------------------------------------------------------------------------------------------------------
  const claimed = new Set();
  const writeFighter = (own, f) => {
    const [moves, specials] = own.slots, groups = new Map(), body = { ground: game.i16(0x6c240 + 2 * f) }, entry = `mk2:${own.id}`, key = s => (s.table === 'A' ? String(s.slot) : `B${s.slot}`);
    const ruleOf = k => own.moves[k] ?? (own.ownMoves ? undefined : lib.moves[k]);
    for (const s of slotsOf(game, f, { moves, specials })) {
      s.parts.forEach(p => claimed.add(p.start)); claimed.add(s.start);
      if (!s.parts.length) continue;
      const slot = key(s), rule = ruleOf(slot) ?? { title: `Move ${slot}`, family: lib.families[0], from: 'standing', to: 'standing' };
      (rule.split ?? [{}]).forEach((piece, n) => {
        const parts = piece.parts ? piece.parts.map(i => s.parts[i]).filter(Boolean) : s.parts, plan = { ...rule, ...rule.waitsFor?.[f], ...piece }, waits = rule.waitsFor?.[f] ?? plan.waits;
        const replay = joinedOf(parts, { ...plan, waits }, f), first = game.frameParts(replay.steps[0].target)[0], attached = game.sprites.get(first).ownPalette;
        const start = named(plan.colours, f) ?? (plan.object && attached === COMMON ? colour(COMMON, 'attached') : attached === COMMON ? colour(COMMON, 'attached') : fighterColours(f)), steps = dress(replay, start);
        if (rule.becomes !== undefined) steps.at(-1).colours = fighterColours(rule.becomes);
        const id = JSON.stringify([n && slot, plan.object, steps.map(x => [x.parts, x.x, x.y, x.flipped, x.upsideDown, x.held, x.ticks, x.colours.at]), replay.loops, replay.loopStart, replay.callbacks]);
        if (groups.has(id)) groups.get(id).slots.push(slot); else groups.set(id, { slots: [slot], rule: plan, waits, parts, steps, replay, tail: n ? `-${n + 1}` : '' });
      });
    }
    const nameOf = slot => (/^B/.test(slot) ? `s${slot.slice(1).padStart(2, '0')}` : slot.padStart(3, '0')), folderOf = slot => { const g = slot === null ? null : [...groups.values()].find(x => x.slots.includes(String(slot)) && !x.rule.object); return g ? `${own.id}.${nameOf(g.slots[0])}` : null; };
    for (const { slots, rule, waits, parts, steps, replay, tail } of groups.values()) {
      const slot = slots[0], thing = rule.object, order = 'proven', timing = timingOf({ ...rule, waits }, parts.length);
      let travel = rule.travel;
      if (travel?.speedTable) travel = { direction: travel.direction, pixels_per_tick: game.u16(Number(travel.speedTable) + 4 * f + 2) / 4096 };
      for (const c of replay.callbacks) if (c.symbol?.startsWith('sound ')) { const known = soundOf(Number(c.symbol.slice(6))); calls[c.symbol] = known ? { name: `Plays ${known.name}`, sound: Number(c.symbol.slice(6)) } : { name: `Plays sound ${c.symbol.slice(6)}` }; }
      const readings = { ...facts, fighters: { [own.key]: { ownMoves: true, moves: { [slot]: { ...rule, next: rule.next ?? undefined, travel } } } } };
      const move = thing ? null : moveFacts({ fighter: own.key, slots: [slot], steps, ticks: DEFAULT_WAIT, replay, folderOf }, readings);
      if (move) for (const e of move.events) if (e.sound_code !== undefined) { const known = soundOf(e.sound_code); if (known) e.sound = known.entry; }
      write({ object: thing ? `${own.name} ${rule.objectName ?? thing.replace(/-/g, ' ')}` : own.name, entry: thing ? `${entry}-${thing}` : entry, folder: `${own.id}.${nameOf(slot)}${tail}`, title: rule.title, steps, replay, order, timing,
        source: { table: `0x${game.u32((/^B/.test(slot) ? game.AT.specials : game.AT.moves) + 4 * f).toString(16)}`, slots }, category: thing ? 'effect' : own.category, body: thing ? null : body, move, note: [own.note, rule.note].filter(Boolean).join(' ') });
    }
  };

  // ---- everything else ----------------------------------------------------------------------------------------------------
  const counts = new Map(), next = id => { counts.set(id, (counts.get(id) ?? 0) + 1); return `${id}.x${String(counts.get(id)).padStart(2, '0')}`; };
  const fileOf = o => game.sprites.get(o).file.replace('.GRA', ''), fighterOf = file => lib.fighters.findIndex(f => f.pictures && new RegExp(f.pictures).test(file));
  const common = new Map();                                  // the table that most coloured pictures of a file use
  for (const s of game.sprites.values()) if (s.ownPalette) { const m = common.get(s.file) ?? new Map(); m.set(s.ownPalette, (m.get(s.ownPalette) ?? 0) + 1); common.set(s.file, m); }
  const colourOf = (pictures, forced) => {
    const own = pictures.map(o => game.sprites.get(o).ownPalette).find(Boolean), file = fileOf(pictures[0]), f = fighterOf(file), most = common.get(`${file}.GRA`);
    if (forced) return forced;
    if (own) return colour(own, 'attached');
    if (f >= 0) return { ...fighterColours(f), basis: 'fighter' };
    if (lib.effects[file]?.colours) return colour(Number(lib.effects[file].colours), 'guess');
    if (most) return colour([...most].sort((a, b) => b[1] - a[1])[0][0], 'file');
    return colour(COMMON, 'guess');
  };
  const homeOf = (file, given) => {
    const f = given ?? fighterOf(file), effect = lib.effects[file];
    if (effect && given !== undefined) return { id: `${effect.id}`, name: effect.name, category: effect.category ?? 'effect' };
    if (f >= 0) return { id: `${lib.fighters[f].id}-fragments`, name: `${lib.fighters[f].name}, animation fragments`, category: lib.fighters[f].category };
    return effect ? { id: effect.id, name: effect.name, category: effect.category ?? 'effect' } : { id: file.toLowerCase(), name: `Pictures of ${file}`, category: 'effect' };
  };
  const writeRest = () => {
    const targets = new Set(game.pointers.values()), done = new Set();
    const emit = (start, { fighter, title, forced, code } = {}) => {
      const parts = partsOf(game.readerFor(fighter ?? -1), start, targets);
      if (!parts.length) return;
      const plan = lib.effectWaits?.[hex(start)] ?? {}, replay = joinedOf(parts, plan, fighter ?? 0), pictures = replay.steps.flatMap(s => game.frameParts(s.target));
      const steps = dress(replay, colourOf(pictures, forced)), file = fileOf(pictures[0]), home = homeOf(file, fighter), name = lib.effectTitles?.[hex(start)] ?? title ?? `Animation at ${hex(start)}`;
      if (fighter === undefined && pictures.every(p => shown.has(p)) && !lib.effectTitles?.[hex(start)]) return;
      parts.forEach(p => { claimed.add(p.start); p.events.forEach(e => claimed.add(e.watcomOffset)); });
      write({ object: home.name, entry: `mk2:${home.id}`, folder: next(home.id), title: fighter === undefined ? name : `${title}: ${lib.fighters[fighter].name}`, steps, replay, order: 'proven', timing: timingOf(plan, parts.length), source: { stream: hex(start), ...(code ? { read_with: code } : {}) }, category: home.category });
    };
    for (const t of lib.tables) for (let f = 0; f < t.count; f++) {
      const start = game.u32(Number(t.at) + 4 * f), forced = t.colours === 'fighter' ? fighterColours(f) : t.colours === 'torn' ? tornColours(f) : colour(game.u32(Number(t.colours) + 4 * f), 'table');
      claimed.add(start);
      const twin = `${start}|${forced.at}`; if (done.has(twin)) continue; done.add(twin);
      emit(start, { fighter: f, title: t.title, forced, code: t.code });
    }
    const starts = [...targets].filter(t => t >= game.data.from && t < game.data.to).sort((a, b) => a - b), reader = game.readerFor(-1);
    // A row of pictures that ends in zero is either a stream or the pieces of one picture. It is a stream when the code names it.
    const fromCode = new Set([...game.pointers].filter(([at]) => at < game.data.from).map(([, to]) => to));
    for (const t of starts) {
      if (claimed.has(t) || game.sprites.has(t)) continue;
      const s = parseStream(reader, t);
      if (!s || s.events.filter(e => e.kind === 'frame').length < 2 || (game.frameParts(t) && !fromCode.has(t))) continue;
      emit(t);
    }
    // Pictures that no stream shows: rows of pointers first, then what is left of each file.
    const rest = new Map();
    for (const [o] of game.sprites) if (!shown.has(o)) { const file = fileOf(o); rest.set(file, [...(rest.get(file) ?? []), o]); }
    return rest;
  };
  const writeStills = (offsets, { title, order = 'estimated', forced, id, note = 'No animation stream for these pictures was found in the program.' }) => {
    const file = fileOf(offsets[0]), home = id ?? homeOf(file), table = colourOf(offsets, forced);
    write({ object: home.name, entry: `mk2:${home.id}`, folder: next(home.id), title, steps: offsets.map(o => ({ target: o, parts: [o], x: 0, y: 0, colours: table })), order: offsets.length > 1 ? order : 'proven', timing: `no fixed wait found; ${DEFAULT_WAIT} ticks is a guess`, source: { pictures: offsets.map(hex) }, category: home.category, note });
  };
  return { writeFighter, writeRest, writeStills, claimed, fighterColours, tornColours, homeOf, SLOTS };
}
module.exports = { spriteExport, DEFAULT_WAIT };
