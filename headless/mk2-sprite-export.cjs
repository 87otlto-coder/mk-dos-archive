'use strict';
/** Writes the MK2 fighters, move by move, then every other animation stream of the program, then the pictures that no stream shows. */
const { joinParts, playUntil, composeSteps } = require('./mk1-bridge.cjs');
const { moveFacts, groundOf, clockOf } = require('./mk1-facts.cjs');
const { parseStream, hex } = require('./mk2-game.cjs');
const { playScene } = require('./mk2-scenes.cjs');
const { SLOTS, FLURRIES, slotsOf, partsOf, partsAfterLoop } = require('./mk2-fighters.cjs');

const DEFAULT_WAIT = 4, COMMON = 0x36cc4, OWN_COLOURS = '0x129d2', TORN_COLOURS = '0x22a3c', TORN = 0x52014;
const uniq = list => [...new Set(list)];
const WOMEN = [4, 5, 16], LIU_KANG = 1;                   // they have cries of their own; everyone else has the cries of the first or second player
const PLAYABLE = 12;                                      // the colour tables for the victims of fatalities have a row for each of these and for nobody else
const BASIS = {
  attached: 'the colour table that the game data attaches to the picture that starts this sequence', fighter: "the fighter's colour table in the program (0x6c1b8)", second: "the fighter's second colour table in the program (0x6c1fc)",
  table: 'a table in the program with one colour table per fighter', file: 'the colour table that the game data attaches to other pictures of the same file', code: 'the colour table that the program sets for these pictures', guess: 'chosen by looking at the result',
};
const PROVEN = ['attached', 'fighter', 'second', 'table', 'code'];

/** A number, a list with one number per picture, null when the program was not understood there, or 'address:stride' for a table in the program with one 16-bit number per fighter. */
const numberOf = (game, v, fighter) => (Array.isArray(v) ? v.map(x => numberOf(game, x, fighter)) : typeof v !== 'string' ? v : game.u16(Number(v.split(':')[0]) + Number(v.split(':')[1]) * fighter));

const VOICES_FROM = 0x10000;                              // sound numbers from here on count the second sound list of the program, the voices
/**
 * The events of a move, with their time. An event starts at a `tick`, with a `part` (`after` or `before` it by some ticks), at the `end`, or
 * together with the first wait of at least `hold` ticks. `sound` is a sound number, `voice` one of the voices, and `cry` a row of `cries`
 * with one number per voice.
 */
function timedEvents(list, { spans, steps, cries, voice }) {
  const clock = clockOf(steps, DEFAULT_WAIT);
  return (list ?? []).map(e => {
    let tick = e.tick ?? 0;
    if (e.part) { const span = spans?.[e.part - 1]; if (!span) throw new Error(`there is no part ${e.part} for "${e.name}"`); tick = clock[span.first_frame] + (e.after ?? 0) - (e.before ?? 0); }
    if (e.end) tick = clock.at(-1);
    if (e.hold) { const i = steps.findIndex(s => s.ticks >= e.hold); if (i < 0) throw new Error(`there is no wait of ${e.hold} ticks for "${e.name}"`); tick = clock[i + 1] - e.hold; }
    const sound = e.cry ? Number(cries[e.cry][voice]) : e.voice ? VOICES_FROM + Number(e.voice) : e.sound ? Number(e.sound) : null;
    return { name: e.name, tick, ...(sound === null ? {} : { sound: String(sound) }) };
  });
}

/** Sound commands inside a stream become callbacks, so that they are kept as events. */
const withSounds = part => ({ ...part, events: part.events.map(e => (e.kind === 'sound' ? { ...e, kind: 'callback', exactCodeSymbol: `sound ${hex(e.code)}` } : e)) });

function spriteExport({ game, lib, writeBundle, classify, shown, soundOf = () => null }) {
  const calls = { ...lib.calls }, colour = (at, basis) => ({ at, basis });
  // Two players can pick the same fighter. The second one then gets a second set of colours; the pictures are the same. While `side` is 1 every
  // table that has a second set gives that one.
  let side = 0;
  const two = f => game.u32(game.AT.coloursTwo + 4 * f), hasSecond = f => f < PLAYABLE && two(f) !== game.u32(game.AT.coloursOne + 4 * f);
  const fighterColours = (f, which = side) => (which && hasSecond(f) ? colour(two(f), 'second') : colour(game.u32(game.AT.coloursOne + 4 * f), 'fighter'));
  const tableColours = (at, f) => colour(game.u32(Number((side && lib.secondColours[at]) || at) + 4 * f), 'table');
  const onSide = (which, work) => { side = which; try { return work(); } finally { side = 0; } };
  const secondTables = new Set(Array.from({ length: PLAYABLE }, (_, f) => [two(f), game.u32(TORN + 8 * f + 4), ...Object.values(lib.secondColours).map(at => game.u32(Number(at) + 4 * f))]).flat());
  /** The same asset in the second colours: an entry of its own beside the first. */
  const asSecond = home => (side ? { ...home, id: home.id.endsWith('-fragments') ? home.id.replace(/-fragments$/, '-p2-fragments') : `${home.id}-p2`, name: home.name.endsWith(', animation fragments') ? home.name.replace(/, animation fragments$/, ', player 2, animation fragments') : `${home.name}, player 2` } : home);
  const tornColours = f => { if (f >= PLAYABLE) throw new Error(`the program has no torn colours for fighter ${f}`); return colour(game.u32(TORN + 8 * f + 4 * side), 'table'); };
  const named = (name, f) => (name === 'torn' ? tornColours(f) : name === 'common' ? colour(COMMON, 'guess') : null);
  const facts = { ...lib, fragments: [], fragmentsName: 'Animation fragments', fighters: Object.fromEntries(lib.fighters.map(f => [f.key, f])), calls };

  /** Gives every step its pieces and colours. A call to 0x129d2 switches to the colours that belong to the next picture, one to 0x22a3c to the colours for
   *  torn bodies, and one to 0x129c8 to the green table 0x3de88. */
  const dress = (replay, start, f, plan = {}) => {
    let now = start;
    return replay.steps.map((s, i) => {
      const parts = game.frameParts(s.target), own = parts.length ? game.sprites.get(parts[0]).ownPalette : null;
      if (own && replay.callbacks.some(c => c.beforeStep === i && c.symbol === OWN_COLOURS)) now = colour(own, 'attached');
      if (f !== undefined && replay.callbacks.some(c => c.beforeStep === i && c.symbol === TORN_COLOURS)) now = tornColours(f);
      if (replay.callbacks.some(c => c.beforeStep === i && c.symbol === '0x129c8')) now = colour(0x3de88, 'code');
      if (i === plan.tornFrom) now = tableColours(plan.tornTable, f);
      return { ...s, parts, colours: s.colours ?? now };
    });
  };
  const joinedOf = (parts, plan, f) => {
    const waits = plan.waits?.map(w => numberOf(game, w, f)), holds = plan.holds?.map(w => numberOf(game, w, f));
    const r = joinParts(parts.map(withSounds), { waits, holds, air: plan.air }, DEFAULT_WAIT);
    return plan.until ? playUntil(r, { each: waits[0], until: plan.until }) : r;
  };
  const timingOf = (plan, n) => (plan.scene ? `the waits of this routine were read from the program (${plan.code}); not compared with a running game` : plan.like ? `no fixed wait found; ${plan.like} is a guess` : plan.waits?.includes(null) ? `some waits were read from the program (${plan.code}); the other parts are a guess` : plan.reuses && plan.waits ? `these pictures reuse the last wait read from the program (${plan.code})` : !plan.waits ? `no fixed wait found; ${DEFAULT_WAIT} ticks is a guess` : plan.waits.length >= n ? `waits read from the program (${plan.code}); not compared with a running game` : `the first ${plan.waits.length > 1 ? `${plan.waits.length} waits were` : 'wait was'} read from the program (${plan.code}); the other parts reuse the last one`);

  const write = ({ object, entry, folder, title, steps, replay, order, timing, source, category, body, move, note = '' }) => {
    const dressed = (o, c, [dx, dy] = [0, 0]) => { const table = game.paletteAt(c.at), p = game.sprites.get(o); return { ...p, x: p.x - dx, y: p.y - dy, palette: table, basis: c.basis, colour: v => table.colours[(c.flat ?? v) - 1] }; };
    const pictures = steps.map(s => [...s.parts.map(o => dressed(o, s.colours)), ...(s.over?.parts ?? []).map(o => dressed(o, s.over.colours, s.over.at))]), used = pictures.flat();
    if (side && !body && !steps.some(s => secondTables.has(s.colours.at) || secondTables.has(s.over?.colours.at))) return;       // the same in both colour sets
    used.forEach(p => shown.add(p.offset));
    const c = composeSteps(steps.map((s, i) => ({ target: i, x: s.x ?? 0, y: s.y ?? 0, flipped: !!s.flipped, upsideDown: !!s.upsideDown })), i => pictures[i]), short = steps.some((s, i) => !s.colours.flat && pictures[i].some(p => p.top > p.palette.count));
    const colours = used.every(p => PROVEN.includes(p.basis)) && !short ? 'proven' : 'estimated', basis = uniq(used.map(p => `${p.palette.name}: ${BASIS[p.basis]}`));
    if (short) basis.push('some pixels use a colour number past the end of the colour table; shown in black');
    const many = steps.length > 1, status = { pixels: 'proven', order, colours, ...(many ? { timing: 'estimated' } : {}), placement: 'proven', name: 'estimated' }, spans = replay?.spans?.length > 1 ? replay.spans : null;
    writeBundle({ kind: 'sprites', object, entry, folder, title, width: c.width, height: c.height, anchor: c.anchor, images: c.frames, ticks: steps.map(s => s.ticks ?? DEFAULT_WAIT), palettes: uniq(used.map(p => p.palette.name)), status,
      loop: replay ? { enabled: replay.loops, verified: replay.loops && replay.loopIsClosed, start: replay.loopStart } : undefined, source: { part: 'sprites', ...source },
      note: `Decoded from MK2.EXE and its .GRA pictures. Frame order ${order === 'proven' ? 'read from the game data' : 'estimated from the order of the pictures in the game files'}. Colours ${colours} (${basis.join('; ')}). ${many ? `Timing estimated (${timing}). ` : ''}${spans ? `The game keeps this in ${spans.length} parts that it plays one after another; they are joined here. ` : ''}MK2.EXE holds no developer names, so the English name is our reading of the pictures.${side ? ' The game uses these colours for the second player when both have picked the same fighter. The pictures are the ones of the first player.' : ''}${note ? ` ${note}` : ''}`,
      extra: { ...(side ? { colour_variant: { of: entry.replace(/-p2(?=-|$)/, ''), colours: 'player 2', status: 'proven', basis: 'second colour tables of the program: 0x6c1fc, 0x6dbd8 and every other entry of 0x52014' } } : {}), ...(many ? { timing: { status: 'estimated', basis: timing } } : {}), ...(spans ? { parts: spans } : {}), original_frames: pictures.map(l => l.map(p => p.name).join('+')), colour_basis: basis, anchor_meaning: 'the object position used by the game; for a fighter it is near the top and not at the feet',
        ...(move ? { move: move.move, events: move.events } : {}), ...(body || move ? { facing: { drawn: 'right', status: 'estimated', basis: 'seen in the pictures', mirror: true } } : {}),
        ...(body ? { position: { placement_offset: [0, body.ground], ground_contact: groundOf(c), moves_object_by: [replay?.end?.x ?? 0, replay?.end?.y ?? 0], status: { origin: 'proven', placement_offset: 'proven', ground_contact: 'proven', moves_object_by: 'proven' },
          basis: 'placement_offset goes from the object position to the floor line and was read from the table at 0x6c240. One value serves every move, so changing moves does not shift the fighter.' } } : {}),
        steps: steps.map(s => ({ x: s.x ?? 0, y: s.y ?? 0, flipped: !!s.flipped, ...(s.upsideDown ? { upside_down: true } : {}), no_wait: !!s.held, ticks: s.ticks ?? DEFAULT_WAIT })), ...(replay ? { callbacks: replay.callbacks, loop_returns_to_start_position: replay.loopIsClosed } : {}) } });
    classify(entry, category, 'pictures and tables in MK2.EXE');
  };

  // ---- fighters ---------------------------------------------------------------------------------------------------------
  const claimed = new Set();
  /** The steps of a move with a second object, which has its own pictures and colours. */
  const sceneOf = (body, all, plan, f) => {
    const other = all.find(s => (s.table === 'A' ? String(s.slot) : `B${s.slot}`) === plan.scene.with), play = plan.scene.play.some(([op]) => op === 'with') ? plan.scene.play : [['with', 0], ...plan.scene.play];
    const replay = playScene(body.map(withSounds), other.parts.map(withSounds), play), seconds = replay.steps.filter(s => s.second).map(s => s.second), attached = game.sprites.get(game.frameParts(seconds[0].target)[0]).ownPalette;
    const colours = attached === COMMON ? colour(COMMON, 'attached') : plan.scene.colours ? named(plan.scene.colours, f) : fighterColours(f), [dx, dy] = plan.scene.at ?? [0, 0];
    return { ...replay, steps: replay.steps.map(({ second, ...s }) => ({ ...s, ...(second ? { over: { parts: game.frameParts(second.target), colours, at: [dx + second.x, dy + second.y] } } : {}) })) };
  };
  const writeFighter = (fighter, f, second = false) => onSide(second ? 1 : 0, () => {
    const own = asSecond(fighter);
    const [moves, specials] = own.slots, groups = new Map(), body = { ground: game.i16(0x6c240 + 2 * f) }, entry = `mk2:${own.id}`, key = s => (s.table === 'A' ? String(s.slot) : `B${s.slot}`);
    const ruleOf = k => own.moves[k] ?? (own.ownMoves ? undefined : lib.moves[k]);
    const all = slotsOf(game, f, { moves, specials });
    for (const s of all) {
      [...s.parts, ...s.after].forEach(p => claimed.add(p.start)); claimed.add(s.start);
      if (!s.parts.length) continue;
      const slot = key(s), rule = ruleOf(slot) ?? { title: `Move ${slot}`, family: lib.families[0], from: 'standing', to: 'standing' };
      if (rule.unused || (rule.needs === 'victim' && f >= PLAYABLE)) continue;       // nothing in the program starts this slot for this fighter
      // Behind a row of punches lie several short ends, one for each arm and height; the program picks one of them.
      const ends = !s.after.length ? [] : FLURRIES.includes(s.slot) && !own.ownMoves && s.table === 'A' ? s.after.map(p => [p]) : [s.after];
      const ending = ends.map((list, i) => ({ list, title: `${rule.title}, ${rule.object ? 'when it hits' : 'ending'}${ends.length > 1 ? ` ${i + 1}` : ''}`, waits: rule.waits && [rule.waits.at(-1)], holds: undefined, reuses: true, action: undefined, stays: undefined, travel: undefined, first: undefined, tail: `-end${i ? i + 1 : ''}` }));
      let last = null;
      [...(rule.split ?? [{}]), ...ending].forEach((piece, n) => {
        const parts = piece.list ?? (piece.parts ? piece.parts.map(i => s.parts[i]).filter(Boolean) : s.parts), plan = { ...rule, ...rule.per?.[f], ...(n ? { events: undefined } : {}), ...piece, ...(piece.list ? { scene: undefined } : {}) }, waits = plan.waits;
        const replay = plan.scene ? sceneOf(parts, all, plan, f) : joinedOf(parts, plan, f), first = game.frameParts(replay.steps[0].target)[0], attached = game.sprites.get(first).ownPalette;
        const start = (piece.list && last) ?? (plan.colours === 'common' && attached === COMMON ? colour(COMMON, 'attached') : plan.sameObject ? colour(COMMON, 'code') : named(plan.colours, f)) ?? (plan.object && attached === COMMON ? colour(COMMON, 'attached') : attached === COMMON ? colour(COMMON, 'attached') : fighterColours(f)), steps = dress(replay, start, f, plan);
        last = steps.at(-1).colours;
        if (rule.becomes !== undefined) steps.at(-1).colours = fighterColours(rule.becomes, 0);
        const id = JSON.stringify([n && slot, plan.object, steps.map(x => [x.parts, x.x, x.y, x.flipped, x.upsideDown, x.held, x.ticks, x.colours.at, x.over]), replay.loops, replay.loopStart, replay.callbacks]);
        if (groups.has(id)) groups.get(id).slots.push(slot); else groups.set(id, { slots: [slot], rule: plan, waits, parts, steps, replay, tail: piece.tail ?? (n ? `-${n + 1}` : '') });
      });
    }
    const nameOf = slot => (/^B/.test(slot) ? `s${slot.slice(1).padStart(2, '0')}` : slot.padStart(3, '0')), folderOf = slot => { const [, base, tail] = /^(.*?)(-\d+)?$/.exec(String(slot)), g = slot === null ? null : [...groups.values()].find(x => x.slots.includes(base) && !x.rule.object && (!tail || x.tail === tail)); return g ? `${own.id}.${nameOf(g.slots[0])}${tail ?? ''}` : null; };
    for (const { slots, rule, waits, parts, steps, replay, tail } of groups.values()) {
      const slot = slots[0], thing = rule.object, order = 'proven', timing = timingOf({ ...rule, waits }, parts.length);
      let travel = rule.travel;
      if (travel?.speedTable) travel = { direction: travel.direction, pixels_per_tick: game.u16(Number(travel.speedTable) + 4 * f + 2) / 4096 };
      for (const c of replay.callbacks) if (c.symbol?.startsWith('sound ')) { const known = soundOf(Number(c.symbol.slice(6))); calls[c.symbol] = known ? { name: `Plays ${known.name}`, sound: Number(c.symbol.slice(6)) } : { name: `Plays sound ${c.symbol.slice(6)}` }; }
      const voice = WOMEN.includes(f) ? 3 : f === LIU_KANG ? 2 : side;
      for (const at of lib.cryCalls) calls[at] = { ...lib.calls[at], sound: lib.cries.attack[voice] };
      const readings = { ...facts, fighters: { [own.key]: { ownMoves: true, moves: { [slot]: { ...rule, next: rule.next ?? undefined, travel } }, events: { [slot]: timedEvents(rule.events, { spans: replay.spans, steps, cries: lib.cries, voice }) } } } };
      const move = thing ? null : moveFacts({ fighter: own.key, slots: [slot], steps, ticks: DEFAULT_WAIT, replay, folderOf }, readings);
      if (move) for (const e of move.events) if (e.sound_code !== undefined) { const known = soundOf(e.sound_code); if (known) e.sound = known.entry; }
      write({ object: thing ? `${own.name} ${rule.objectName ?? thing.replace(/-/g, ' ')}` : own.name, entry: thing ? `${entry}-${thing}` : entry, folder: `${own.id}.${nameOf(slot)}${tail}`, title: rule.title, steps, replay, order, timing,
        source: { table: `0x${game.u32((/^B/.test(slot) ? game.AT.specials : game.AT.moves) + 4 * f).toString(16)}`, slots }, category: thing ? 'effect' : own.category, body: thing ? null : body, move, note: [own.note, rule.scene && `The game draws two objects here, and they are joined in these pictures: ${rule.scene.title}.`, rule.note].filter(Boolean).join(' ') });
    }
  });

  // ---- everything else ----------------------------------------------------------------------------------------------------
  // Folder names hold the address of the stream or picture, so that they stay the same when more is found later.
  const counts = new Map(), next = (id, at) => { const name = `${id}.${at.toString(16)}`, n = (counts.get(name) ?? 0) + 1; counts.set(name, n); return n > 1 ? `${name}-${n}` : name; };
  const fileOf = o => game.sprites.get(o).file.replace('.GRA', ''), fighterOf = file => lib.fighters.findIndex(f => f.pictures && new RegExp(f.pictures).test(file));
  const common = new Map();                                  // the table that most coloured pictures of a file use
  for (const s of game.sprites.values()) if (s.ownPalette) { const m = common.get(s.file) ?? new Map(); m.set(s.ownPalette, (m.get(s.ownPalette) ?? 0) + 1); common.set(s.file, m); }
  const colourOf = (pictures, forced) => {
    const own = pictures.map(o => game.sprites.get(o).ownPalette).find(Boolean), file = fileOf(pictures[0]), f = fighterOf(file), most = common.get(`${file}.GRA`);
    if (forced) return forced;
    if (own) return colour(own, 'attached');
    if (lib.pictureColours[hex(pictures[0])]) return colour(Number(lib.pictureColours[hex(pictures[0])]), 'file');
    if (f >= 0) return { ...fighterColours(f), basis: 'fighter' };
    if (lib.effects[file]?.fighter !== undefined) return colour(fighterColours(lib.effects[file].fighter).at, 'guess');
    if (lib.effects[file]?.colours) return colour(Number(lib.effects[file].colours), lib.effects[file].basis ?? 'guess');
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
    const emit = (start, { fighter, title, forced, code, waits, ending } = {}) => {
      const reader = game.readerFor(fighter ?? -1), parts = ending ?? partsOf(reader, start, targets);
      if (!parts.length) return;
      const known = lib.streams[hex(start)], plan = known ?? { waits, code, reuses: !!ending }, replay = joinedOf(parts, plan, fighter ?? 0), pictures = replay.steps.flatMap(s => game.frameParts(s.target));
      const steps = dress(replay, colourOf(pictures, forced), fighter), file = fileOf(pictures[0]), home = asSecond(homeOf(file, fighter)), label = fighter !== undefined ? `${title}: ${lib.fighters[fighter].name}` : known?.title ?? `Animation at ${hex(start)}`;
      if (fighter === undefined && pictures.every(p => shown.has(p))) return;
      parts.forEach(p => { claimed.add(p.start); p.events.forEach(e => claimed.add(e.watcomOffset)); });
      write({ object: home.name, entry: `mk2:${home.id}`, folder: next(home.id, start), title: ending ? `${label}, ending` : label, steps, replay, order: 'proven', timing: timingOf(plan, parts.length), source: { stream: hex(start), ...(code ? { read_with: code } : {}) }, category: home.category, note: known?.note });
      const after = ending ? [] : partsAfterLoop(reader, parts, targets);
      if (after.length) emit(after[0].start, { fighter, title: label.replace(/: .*/, ''), forced, code, waits: plan.waits && [plan.waits.at(-1)], ending: after });
    };
    const sides = t => (['fighter', 'torn'].includes(t.colours) || lib.secondColours[t.colours] ? [0, 1] : [0]);
    for (const t of lib.tables) for (const which of sides(t)) for (let f = 0; f < t.count; f++) onSide(which, () => {
      const start = game.u32(Number(t.at) + 4 * f), forced = t.colours === 'fighter' ? fighterColours(f) : t.colours === 'torn' ? tornColours(f) : tableColours(t.colours, f);
      claimed.add(start);
      const twin = `${start}|${forced.at}`; if (done.has(twin)) return; done.add(twin);
      emit(start, { fighter: f, title: t.title, forced, code: t.code, waits: t.waits });
    });
    // Lists with one picture per fighter, and the letters. Neither is an animation.
    for (const t of lib.choices) {
      claimed.add(Number(t.at));
      const seen = new Map();
      for (const which of sides(t)) for (let f = 0; f < t.count; f++) onSide(which, () => {
        const at = game.u32(Number(t.at) + 4 * f), forced = t.colours === 'fighter' ? { ...fighterColours(f), basis: t.basis } : t.colours === 'torn' ? { ...tornColours(f), basis: t.basis } : t.colours ? colour(Number(t.colours), t.basis) : undefined, key = `${at}|${forced?.at}`;
        if (seen.has(key)) return;
        seen.set(key, f);
        writeStills([at], { title: `${t.title}: ${lib.fighters[f].name}`, forced, note: 'The program picks one of these by fighter.' });
      });
    }
    for (const t of lib.fonts) {
      claimed.add(Number(t.at));
      const letters = Array.from({ length: t.count }, (_, i) => ({ at: game.u32(Number(t.at) + 4 * i), sign: String.fromCharCode(33 + i) })), blank = letters.filter(l => letters.filter(x => x.at === l.at).length > 2)[0]?.at;
      const used = letters.filter((l, i) => game.sprites.has(l.at) && (l.at !== blank || i === 0));
      writeStills(used.map(l => l.at), { title: t.title, forced: { at: COMMON, basis: 'code', flat: t.colour }, order: 'proven', note: `These are separate letters and not an animation: ${used.map(l => l.sign).join(' ')}. The game fills each letter with one colour, and which one depends on the text; colour ${t.colour} is one that it uses.` });
    }
    const starts = [...targets].filter(t => t >= game.data.from && t < game.data.to).sort((a, b) => a - b), reader = game.readerFor(-1);
    // A row of pictures that ends in zero is either a stream or the pieces of one picture. It is a stream when the code names it.
    const fromCode = new Set([...game.pointers].filter(([at]) => at < game.data.from).map(([, to]) => to));
    for (const t of [...lib.extraStreams.map(Number), ...starts]) {
      if (claimed.has(t) || game.sprites.has(t)) continue;
      const s = parseStream(reader, t);
      if (!s || s.events.filter(e => e.kind === 'frame').length < 2 || (game.frameParts(t) && !fromCode.has(t))) continue;
      emit(t);
    }
    // Pictures that no stream shows: rows of pointers first, then what is left of each file.
    const rest = new Map();
    for (const [o] of game.sprites) if (!shown.has(o)) { const file = fileOf(o); rest.set(file, [...(rest.get(file) ?? []), o]); }
    for (const [file, list] of rest) {
      const titles = lib.stills[file];
      list.forEach((o, i) => writeStills([o], { title: titles?.[i] ?? lib.pictures[hex(o)] ?? `${targets.has(o) ? 'Picture' : 'Picture that nothing in the program points at'} ${hex(o)}` }));
    }
  };
  function writeStills(offsets, { title, order = 'estimated', forced, id, note = 'No animation stream for this picture was found in the program.' }) {
    const lists = offsets.map(o => game.frameParts(o)), file = fileOf(lists[0][0]), home = id ?? asSecond(homeOf(file)), table = colourOf(lists.flat(), forced);
    write({ object: home.name, entry: `mk2:${home.id}`, folder: next(home.id, offsets[0]), title, steps: offsets.map((o, i) => ({ target: o, parts: lists[i], x: 0, y: 0, colours: table })), order: offsets.length > 1 ? order : 'proven', timing: 'this is a list of pictures, so the speed has no meaning', source: { pictures: offsets.map(hex) }, category: home.category, note });
  }
  return { writeFighter, writeRest, writeStills, claimed, fighterColours, tornColours, hasSecond, homeOf, SLOTS };
}
module.exports = { spriteExport, timedEvents, DEFAULT_WAIT, VOICES_FROM };
