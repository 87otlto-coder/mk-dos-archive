'use strict';
/** The fighters of MK3 with every move, and the pictures of MISC.FTR and STANCES.FTR that all fighters share. */
const { slotsOf, partsOf, playParts, playFor, drawSteps } = require('./mk3-animations.cjs');
const { hex, wearerOfChange } = require('./mk3-game.cjs');
const { moveFacts, groundOf } = require('./mk3-moves.cjs');
const { ruleOf, factsOf, movedBy } = require('./mk3-facts.cjs');
const { chainsOf } = require('./mk3-chains.cjs');
const { groundOf: contactOf } = require('./mk1-facts.cjs');
const LIB = require('./mk3-library.json');

const STANCE_WAITS = 0x4aeda, WALK = 0x4af88, WALK_BACK = 0x4afd0, GUESS = 4, PLAYABLE = 15;
/** Pictures of a jump that the program shows again on the ground (0x7e628 and 0x7e49c). They are no pictures of their own. */
const LANDINGS = { 22: { title: 'Landing after a jump', pictures: [1, 0], wait: 3 }, 26: { title: 'Landing after a flip', pictures: [0], wait: 3 } };
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i), uniq = l => [...new Set(l)];
/** Looks up `38` in a list with keys like "38" and "38-54". */
const pick = (list, slot) => list?.[slot] ?? Object.entries(list ?? {}).find(([k]) => { const [a, b] = k.split('-').map(Number); return b && slot >= a && slot <= b; })?.[1];
const upper = text => text[0].toUpperCase() + text.slice(1);

const CLOTHES = [0, 7, 14, 20];                                                                          // picture types that use the clothes
/** Stops the export when a second set of colours is mostly black or not filled while the first set is fine. */
function checkSecondColours(name, first, second) {
  const share = (s, k) => (s.pixels ? s[k] / s.pixels : 1), percent = n => `${Math.round(n * 100)}%`;
  for (const [k, word, limit] of [['unknown', 'without a colour', 0.01], ['dark', 'black', 0.2]]) if (share(second, k) > share(first, k) + limit)
    throw new Error(`${name}, player 2: ${percent(share(second, k))} of the pixels are ${word}, but only ${percent(share(first, k))} in the first colours`);
}

function spriteExport({ game, writeBundle, classify, shown, voiceOf, soundOf = () => null }) {
  const waitsOf = (w, f, slot) => (w === 'throw' ? LIB.throws.waits[f] ?? [] : w === 'thrown' ? LIB.throws.waits[slot - 38]?.slice(1, 2) ?? [] : w === 'stance' ? [game.u16(STANCE_WAITS + 2 * f)] : w === 'walk' ? [game.u16(WALK + 4 * f)] : w === 'back' ? [game.u16(WALK_BACK + 4 * f)] : w ?? []);
  const seenBy = new Map();                                                                            // picture key -> files, to find copies in STANCES.FTR
  const seenColours = new Map();                                                                       // fighter and set -> pixels, black pixels and pixels without a colour
  const measure = (key, p) => {
    if (!seenColours.has(key)) seenColours.set(key, { pixels: 0, dark: 0, unknown: 0 });
    const s = seenColours.get(key);
    s.unknown += p.unknown;
    for (let i = 0; i < p.rgba.length; i += 4) if (p.rgba[i + 3]) { s.pixels++; if (p.rgba[i] + p.rgba[i + 1] + p.rgba[i + 2] < 24) s.dark++; }
  };
  const claim = (file, frames) => frames.forEach(n => { shown.add(`${file.name}:${n}`); const k = game.unpacked(file.frames[n]).key; if (!seenBy.has(k)) seenBy.set(k, file.name); });
  const usedBy = steps => uniq(steps.flatMap(s => [s.main, s.second]).filter(n => n !== null));

  /** Writes some steps. `screenOf(frame)` gives the colours for a picture, `colours` says how sure they are. */
  const write = ({ file, steps, calls = [], loop, screenOf, neither, colours = 'proven', colourBasis, order = 'proven', waitsRead, object, entry, folder, title, note = '', category, slots, fighter, home, body, input, projectile, nameBasis, variantOf, separate, flash, family, rest, facts }) => {
    const names = new Set(), cache = new Map();
    let unknown = 0;
    const pictureOf = n => {
      if (!cache.has(n)) { const s = screenOf(file.frames[n]), p = game.paint(file.frames[n], s, neither); unknown += p.unknown; if (body && CLOTHES.includes(file.frames[n].type)) measure(`${fighter}${variantOf && entry.includes('-p2') ? '/2' : ''}`, p); s.names.forEach(x => names.add(x)); cache.set(n, p); }
      return cache.get(n);
    };
    const c = drawSteps(steps, pictureOf), many = steps.length > 1, timed = many || !!(waitsRead && facts?.move.next), sure = unknown ? 'estimated' : colours;
    if (!variantOf) claim(file, usedBy(steps));
    if (flash) { c.images = [drawSteps(steps, n => game.paint(file.frames[n], flash.screen, neither)).images[0], c.images[0]]; flash.screen.names.forEach(x => names.add(x)); }
    const basis = separate ? 'this is a list of pictures, so the speed has no meaning' : waitsRead ? 'waits read from the program; not compared with a running game' : `no wait was found for this animation; ${GUESS} ticks is a guess`;
    writeBundle({ kind: 'sprites', object, entry, folder, title, width: c.width, height: c.height, images: c.images, anchor: c.anchor, ticks: flash ? flash.ticks : timed ? steps.map(s => s.ticks) : 60, palettes: [...names],
      loop: flash ? { enabled: true, verified: true, start: 0 } : loop && many && !separate ? { enabled: true, verified: true, start: loop.start } : undefined,
      status: { pixels: 'proven', order: separate ? 'unknown' : order, colours: sure, ...(timed || flash ? { timing: 'estimated' } : {}), placement: 'proven', name: 'estimated' }, source: { part: 'sprites', file: `${file.name}.FTR`, animations: slots, pictures: usedBy(steps) },
      note: `Decoded from ${file.name}.FTR. ${separate ? 'These are separate pictures and not an animation: the program picks one of them.' : `The frame order is ${order === 'proven' ? 'read from the animation table of the file' : 'the order in the file, because no animation shows these pictures'}.`} Colours ${sure}: ${colourBasis ?? 'the program loads these colour tables for this fighter and this kind of picture'}.${unknown ? ` ${unknown} pixels use a colour that none of these tables fills; they are black here.` : ''}${timed ? ` Timing: ${basis}.` : ''}${note ? ` ${note}` : ''} The name is our reading${nameBasis ? `: ${nameBasis}` : ''}.`,
      extra: { ...(unknown ? { unfilled_pixels: unknown } : {}), ...(variantOf ? { colour_variant: { of: variantOf, colours: 'player 2', status: 'proven', basis: 'second entry of the colour lists at 0xd176c; the program loads it for one of the players when both choose the same fighter' } } : {}), ...(flash ? { timing: { status: 'estimated', basis: 'waits read from the program; not compared with a running game' }, colour_change: { what: 'the colours of the word', tables: flash.tables, ticks_per_step: flash.ticks, times: flash.times, routine: flash.routine, status: 'proven' } } : timed ? { timing: { status: 'estimated', basis } } : {}), ...(home ?? {}),
        ...(fighter !== undefined ? { move: { fighter: LIB.fighters[fighter].name, animations: slots, ...(body ? moveFacts({ slot: slots[0], title, own: family, loops: !!loop && many, rest, facts }) : facts ? { ...(facts.move.travel ? { travel: facts.move.travel } : {}), ...(facts.move.code ? { code: facts.move.code } : {}) } : {}), ...(input ? { input, input_status: 'proven', input_basis: 'button table of the program; the names of the buttons are the ones of the game' } : {}), ...(projectile ? { projectile_start: { offset: [Math.round(projectile[0] * 0.8), Math.round(projectile[1] * 0.78)], status: 'proven', basis: 'distance between the fighter and the projectile object in the program, both seen from their own anchor' } } : {}) } } : {}),
        ...(body ? { facing: { drawn: 'right', status: 'estimated', basis: 'seen in the pictures', mirror: true }, position: { placement_offset: [0, body.ground], ground_contact: contactOf({ width: c.width, height: c.height, anchor: c.anchor, frames: c.images }), ...(facts ? { moves_object_by: facts.moved.by, ...(facts.moved.height_of_the_table ? { height_of_the_table: facts.moved.height_of_the_table } : {}) } : {}), status: { origin: 'proven', placement_offset: 'proven', ground_contact: 'proven', ...(facts ? { moves_object_by: facts.moved.status } : {}) }, basis: 'the anchor is the object position of the game; placement_offset goes from there to the ground line and was read from the table at 0x4b443. One value serves every move.' } } : {}),
        ...(facts?.events.length ? { events: facts.events } : {}),
        steps: steps.map(s => ({ x: s.x, y: s.y, flipped: s.flipped, ...(s.upsideDown ? { upside_down: true } : {}), ticks: s.ticks, ...(s.sx || s.sy ? { second_object: { x: s.sx, y: s.sy } } : {}) })),
        sounds: calls.filter(x => x.sound !== undefined).map(x => ({ step: Math.min(x.step, steps.length - 1), ...(fighter !== undefined ? voiceOf(fighter, x.sound) : { own_sound: x.sound }) })), routines: calls.filter(x => x.routine !== undefined).map(x => ({ step: Math.min(x.step, steps.length - 1), number: x.routine })) } });
    classify(entry, category, `animation tables of ${file.name}.FTR`);
  };

  /** One animation of a table as one or more sequences: `plan.groups` says which pieces belong together. */
  const pieces = (file, starts, slot, fighter, plan, { ruleFor = () => ({}), waitOf = () => undefined } = {}) => {
    const from = starts[slot], next = [...starts].filter(x => x !== null && x > from).sort((a, b) => a - b)[0] ?? file.table.length, { parts, list } = partsOf(file.table, from, next, fighter);
    if (list || !parts.length) return [];
    const all = parts.map((_, i) => i), groups = plan.separate ? all.map(i => [i]) : (plan.groups ?? [all]).map(g => g.filter(i => i < parts.length)).filter(g => g.length);
    if (plan.else && !groups.length) groups.push(...plan.else);
    const rest = all.filter(i => !groups.flat().includes(i)), out = groups.map((g, n) => ({ g, n, rest: false }));
    if (rest.length && !plan.else) rest.forEach(i => out.push({ g: [i], n: out.length, rest: true }));
    return out.map(({ g, n, rest: left }) => {
      const rule = ruleFor(n ? `-${n + 1}` : ''), known = waitsOf(plan.waits, fighter, slot), late = plan.read !== undefined && n >= plan.read;
      // the combination lists give the waits of the parts for which the move itself has none
      const own = g.map((i, k) => { const w = known[plan.groups || plan.separate ? i : k], chained = waitOf(slot, i + 1); return (late ? undefined : w) ?? chained ?? (late ? undefined : known.at(-1)); });
      const waits = own.every(w => w !== undefined) ? own : [], play = playParts(file.table, g.map(i => parts[i]), { waits, holds: rule.holds, fallback: GUESS });
      return { n, left, count: out.length, parts: g.map(i => i + 1), rule, ...(rule.until ? playFor(play, rule.until) : play), waitsRead: waits.length > 0 };
    });
  };
  /** Pictures that are alternatives: each stands for itself. */
  const single = (steps, i) => [{ ...steps[i], x: 0, y: 0, flipped: false, upsideDown: false }];

  const writeFighter = (own, alternate = false) => {
    const file = game.file(own.file), f = own.n, starts = slotsOf(file.table), base = `mk3:${own.id}`, entry = alternate ? `${base}-p2` : base, id = alternate ? `${own.id}-p2` : own.id, name = alternate ? `${own.name}, player 2` : own.name;
    const variantOf = alternate ? base : own.colour_variant_of, category = own.boss ? 'boss' : 'player', taken = new Map();
    const body = { ground: groundOf(game, f) }, speaker = own.colour_variant_of ? LIB.fighters.find(x => `mk3:${x.id}` === own.colour_variant_of) : own;   // whose moves and voice these are
    const chains = chainsOf(game, own.boss ? Infinity : speaker.n), partFolders = new Map(), folderFor = (slot, tail = '') => `${id}.${String(slot).padStart(3, '0')}${tail}`;
    const slotFolder = key => { const [, slot, tail] = /^(\d+)(.*)$/.exec(key); return starts[slot] === null || starts[slot] === undefined ? null : folderFor(slot, tail); };
    /** Pictures without clothes are only written once, so a step of a finishing move may stand with the first colours. */
    const stepFolder = slot => { const plan = { ...pick(LIB.common, slot), ...pick(LIB.own[own.id], slot) }, shown = !alternate || pieces(file, starts, slot, f, plan).some(p => usedBy(p.steps).some(n => CLOTHES.includes(file.frames[n].type))); return shown ? slotFolder(slot) : `${own.id}.${String(slot).padStart(3, '0')}`; };
    const factsFor = ({ rule, slot, p, thing, folder }) => { const x = factsOf({ rule, fighter: speaker.n, slot, parts: p.parts ?? [], spans: p.spans ?? [0], steps: p.steps, calls: p.calls, loops: !!p.loop, chains, folderOf: (s, part) => partFolders.get(`${s}.${part}`) ?? null, slotFolder, stepFolder, id: speaker.id, folder, game, own: i => voiceOf(speaker.n, i), soundOf, thing, waitsRead: p.waitsRead }); return { ...x, moved: movedBy(p.end, x.move.next) }; };
    starts.forEach((at, slot) => { if (at !== null && !own.boss) for (const p of pieces(file, starts, slot, f, pick(LIB.common, slot) ?? {})) for (const part of p.parts) partFolders.set(`${slot}.${part}`, folderFor(slot, p.n ? `-${p.n + 1}` : '')); });
    starts.forEach((at, slot) => {
      if (at === null || slot > (own.last ?? Infinity)) return;
      if (slot && at === starts[0]) return;                                                            // a filler: the same animation as the stance
      const special = pick(LIB.own[own.id], slot);
      if (own.own && slot >= 78 && slot !== 79 && !own.own.includes(slot)) return;                       // a move of another robot in the same file
      if (special?.skip) return;
      const plan = { ...(own.boss && slot > 35 && !special ? {} : pick(LIB.common, slot)), ...special };
      if (own.boss && special && special.waits === undefined) delete plan.waits;                         // the bosses have their own moves here, so the waits of the others say nothing
      if (taken.has(at) && !plan.again) return;
      taken.set(at, slot);
      const title = plan.title ?? `Animation ${slot}`, morph = plan.morph ? slot - 80 : slot === 72 ? f : undefined, gore = plan.gore && parseInt(plan.gore, 16);
      const ruleFor = tail => ruleOf({ id: speaker.id, slot, tail, title: plan.title, object: !!(plan.objects?.[tail ? -tail - 1 : 0] ?? plan.object), boss: own.boss });
      for (const p of pieces(file, starts, slot, f, plan, { ruleFor, waitOf: chains.waitOf })) {
        const objectName = plan.objects?.[p.n] ?? plan.object, frames = usedBy(p.steps), screenOf = fr => {
          if (morph === undefined) return game.fighterScreen(f, { group: fr.group, type: fr.type, slot, alternate, gore, extra: plan.table });
          const wearer = wearerOfChange(changing.indexOf(file.frames.indexOf(fr)), morph);
          return game.fighterScreen(f, { group: fr.group, type: fr.type, slot, alternate: alternate && wearer === f, morph, wearer });
        }, changing = frames.slice();
        if (slot === 72) p.steps.reverse();                                                              // the program plays the change back from the end of the table (0x5d4c1)
        if (alternate && !frames.some(n => CLOTHES.includes(file.frames[n].type))) continue;      // these pictures do not use the clothes
        const shared = { file, screenOf, waitsRead: p.waitsRead, colours: plan.colours ?? 'proven', colourBasis: plan.colour_basis, category: objectName ? 'effect' : category, slots: [slot], fighter: f, body: objectName ? undefined : body, input: plan.input, family: plan.family, rest: p.n ? -1 : slot, projectile: plan.projectile, note: alternate && morph !== undefined ? 'The program has only one set of change colours for each fighter, made for the first clothes, so a few parts do not fit the second clothes. That is how the game data is.' : '', nameBasis: plan.name_basis, variantOf,
          object: objectName ? `${name} ${objectName.replace(/-/g, ' ')}` : name, entry: objectName ? `${entry}-${objectName}` : entry };
        const number = `${id}.${String(slot).padStart(3, '0')}`, full = `${title}${plan.morph ? ` ${LIB.fighters[morph].name}` : ''}${/^Being thrown$/.test(title) ? ` ${slot - 37}` : ''}`;
        if (plan.alternatives) { p.steps.forEach((_, i) => write({ ...shared, steps: single(p.steps, i), folder: `${number}-${p.n + 1}-${i + 1}`, title: `${full}, picture ${i + 1}` })); continue; }
        const folder = p.n ? `${number}-${p.n + 1}` : number, landing = LANDINGS[slot];
        write({ ...shared, steps: p.steps, calls: p.calls, loop: p.loop, folder, title: plan.part_titles?.[p.n] ?? (p.n ? `${full}, part ${p.n + 1}` : full), facts: factsFor({ rule: p.rule, slot, p, thing: !!objectName, folder }) });
        if (landing && !p.n && !own.boss) {                                                               // the program shows these pictures again when the fighter comes down
          const steps = landing.pictures.map(i => ({ ...p.steps[i], ticks: landing.wait })), rule = ruleOf({ id: speaker.id, slot, tail: '-landing' });
          write({ ...shared, steps, rest: -1, waitsRead: true, folder: `${number}-landing`, title: landing.title, nameBasis: `the program plays it when the fighter comes down (${rule.code})`, facts: factsFor({ rule, slot, p: { steps, waitsRead: true }, folder: `${number}-landing` }) });
        }
      }
    });
    if (alternate) checkSecondColours(own.name, seenColours.get(`${f}`), seenColours.get(`${f}/2`));
    return body;
  };

  /** STANCES.FTR holds stances, victory poses and runs of all fighters by number (0x4ad11). Only pictures that the fighter's own file lacks are written. */
  const writeStances = bodies => {
    const file = game.file('STANCES'), starts = slotsOf(file.table), kinds = [[0, 13, 0, 'Stance of the select screen or ending', 'stance'], [14, 28, 14, 'Victory pose, second version', [5]], [31, 45, 31, 'Crouching to jump, second version', [3]], [48, 62, 48, 'Running, second version', [3]]], taken = new Set();
    starts.forEach((at, slot) => {
      if (at === null || taken.has(at)) return;
      taken.add(at);
      const kind = kinds.find(k => slot >= k[0] && slot <= k[1]), f = kind ? slot - kind[2] : 16, own = LIB.fighters[f];
      for (const p of pieces(file, starts, slot, f, { waits: kind?.[4] })) {
        const frames = usedBy(p.steps), copy = frames.every(n => seenBy.get(game.unpacked(file.frames[n]).key) !== undefined && seenBy.get(game.unpacked(file.frames[n]).key) !== 'STANCES');
        if (copy) { claim(file, frames); continue; }
        write({ file, steps: p.steps, calls: p.calls, loop: p.loop, waitsRead: false, screenOf: fr => game.fighterScreen(f, { group: 15, type: fr.type, slot: kind?.[2] === 14 ? 13 : 0 }), object: own.name, entry: `mk3:${own.id}`, folder: `${own.id}.stances-${String(slot).padStart(3, '0')}${p.n ? `-${p.n + 1}` : ''}`,
          title: `${kind?.[3] ?? `Ending pose ${slot}`}${p.n ? `, part ${p.n + 1}` : ''}`, category: own.boss ? 'boss' : 'player', slots: [slot], fighter: f, body: bodies.get(f), rest: -1, family: kind ? (kind[2] === 31 || kind[2] === 48 ? 'Stand and move' : 'Win and fatality') : 'Win and fatality', note: 'This version comes from the file with stances, victory poses and runs of all fighters.' });
      }
    });
  };

  const writeShared = () => {
    const file = game.file('MISC'), starts = slotsOf(file.table);
    for (const s of LIB.shared) {
      const slots = s.slots.filter(n => starts[n] !== null), seen = new Set(), entry = `mk3:${s.id}`;
      const loads = s.palettes[0] === 'blood' ? [{ name: 'BLOOD_D04EC', bank: 4, start: 8, count: 4, at: 0xd04ec }, { name: 'BLOOD_D04EC', bank: 4, start: 12, count: 4, at: 0xd04ec }] : s.palettes[0] === 'victim' ? [game.table(game.u32(game.AT.victim))] : s.palettes.map(p => game.table(parseInt(p, 16)));
      const screen = game.screen(loads, s.record), basis = s.record !== undefined ? `the colours of DATA.MK3 record ${s.record}; of all stage colours only these fit the pictures` : s.colours === 'estimated' ? 'this table was chosen by looking at the result; the program loads it for other pictures of this kind' : 'the program loads these tables just before it shows the pictures';
      slots.forEach((slot, i) => {
        if (seen.has(starts[slot])) return;
        seen.add(starts[slot]);
        for (const p of pieces(file, starts, slot, -1, { waits: s.waits })) write({ file, steps: p.steps, calls: p.calls, loop: p.loop, waitsRead: p.waitsRead, screenOf: () => screen, neither: true, colours: s.colours ?? 'proven', colourBasis: basis, separate: s.list && p.steps.length > 1,
          object: s.object, entry, folder: `${s.id}.${String(slot).padStart(3, '0')}${p.n ? `-${p.n + 1}` : ''}`, title: `${s.title}${s.numbered ? ` ${i + 1}` : ''}${p.n ? `, part ${p.n + 1}` : ''}`, category: /^(words|cast|kode)/.test(s.id) ? 'title' : 'effect', slots: [slot] });
        const f = s.flash, still = f && pieces(file, starts, slot, -1, { waits: s.waits })[0];
        if (f) write({ file, steps: still.steps.slice(0, 1), screenOf: () => screen, neither: true, colourBasis: basis, object: s.object, entry, folder: `${s.id}.${String(slot).padStart(3, '0')}-flash`, title: `${s.title}, flashing`, category: 'title', slots: [slot], flash: { ...f, screen: game.screen(f.tables.map(t => game.table(parseInt(t, 16)))) }, note: `When the word has reached its size, the program swaps these colours with its normal ones ${f.times} times, before the word turns and goes away.` });
      });
    }
  };

  /** Pictures that no animation above shows. Pictures that follow each other in one group are put into one row. */
  const writeRest = () => {
    for (const name of uniq([...LIB.fighters.map(f => f.file), 'STANCES', 'MISC'])) {
      const file = game.file(name), own = LIB.fighters.find(f => f.file === name), missing = file.frames.map((_, i) => i).filter(i => !shown.has(`${name}:${i}`)), rows = [];
      for (const n of missing) {
        const last = rows.at(-1), f = file.frames[n];
        if (last && last.at(-1) === n - 1 && file.frames[last.at(-1)].group === f.group && file.frames[last.at(-1)].type === f.type && file.frames[last.at(-1)].model === f.model) last.push(n); else rows.push([n]);
      }
      const id = own ? `${own.id}-fragments` : `${name.toLowerCase()}-fragments`, neither = !own;
      for (const row of rows) write({ file, steps: row.map(main => ({ main, second: null, x: 0, y: 0, flipped: false, upsideDown: false, ticks: GUESS })), screenOf: fr => (own ? game.fighterScreen(own.n, { group: fr.group, type: fr.type }) : game.screen([game.table(0xd1748)], 334)), neither, colours: 'estimated', colourBasis: own ? 'the tables of this fighter for this kind of picture' : 'a table of the shared pictures, chosen by us',
        order: 'estimated', waitsRead: false, object: own ? `${own.name}, animation fragments` : `${upper(name.toLowerCase())}, animation fragments`, entry: `mk3:${id}`, folder: `${id}.${String(row[0]).padStart(4, '0')}`, title: row.length > 1 ? `Pictures ${row[0]} to ${row.at(-1)}` : `Picture ${row[0]}`, category: 'effect', slots: [], note: file.frames[row[0]].model === 3 ? 'A smaller version of a picture, stored for computers with little memory.' : 'No animation that we could follow shows these pictures.' });
    }
  };
  return { writeFighter, writeStances, writeShared, writeRest, PLAYABLE, hex, range };
}
module.exports = { spriteExport, checkSecondColours };
