#!/usr/bin/env node
'use strict';
/**
 * Write everything that can be decoded from the original MS-DOS Mortal Kombat 3 as ScummBucketBridge bundles, with a page to look at it.
 *
 *   node headless/mk3-bridge-export.cjs --game <folder with MK3.EXE> --out <new folder> [--replace]
 *
 * Result: <out>/bundles/<name>/{bundle.json|sound.json, ...}, <out>/bundles/classification.json, <out>/export_summary.json,
 * <out>/COVERAGE.md and <out>/index.html, which opens without a server. The game folder is only read. The output holds game art and must
 * stay outside Git; the command refuses a folder inside one.
 */
const fs = require('node:fs'), path = require('node:path');
const { TOOL, sha, checkOutput, commitOf, startOutput, pictureWriter } = require('./bundle-writer.cjs');
const { loadGame } = require('./mk3-game.cjs');
const { spriteExport } = require('./mk3-sprite-export.cjs');
const { writeStages } = require('./mk3-stages.cjs');
const { writeScreens } = require('./mk3-screens.cjs');
const { voiceFinder, soundFinder, writeSounds } = require('./mk3-sounds.cjs');
const { writeViewer } = require('./mk3-viewer.cjs');
const LIB = require('./mk3-library.json');

const GAME = 'Mortal Kombat 3', EDITION = 'MS-DOS', TIMER_HZ = 60, FILM = 23;
const UNREAD = /^(Anitab0|Atabhdr0|Atabtyp0)$/;                                                       // a first copy of the animation tables that differs; what it is for is not known
const SOUND_GROUPS = [['announcer', 'Announcer'], ['screen', 'Sounds of the screens'], ['finisher', 'Sounds of finishing moves'], ['hit', 'Hits'], ['stage', 'Sounds of the stages'], ['unknown', 'Sounds that are not identified'], ['smaller', 'Versions of sounds for less memory'], ['music', 'Music']];

function parseArgs(argv) {
  const out = { replace: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--replace') out.replace = true;
    else if (['--game', '--out'].includes(argv[i]) && argv[i + 1]) out[argv[i].slice(2)] = argv[++i];
    else throw new Error(`unknown or incomplete option ${argv[i]}`);
  }
  if (!out.game || !out.out) throw new Error('usage: node headless/mk3-bridge-export.cjs --game <MK3 folder> --out <new folder> [--replace]');
  return out;
}

/** Slots of a fighter that show what happens to them, not a move of their own. */
const SUFFERED = new Set([7, 28, 29, 30, 31, 32, 37, 56, 57, 58, 63, 65, 66, 67, 68, 69, 70, 71, 72, 74, 75, 76, 77, 79, ...Array.from({ length: 17 }, (_, i) => 38 + i)]);
/** What a sequence with a guessed wait is: a move, what a fighter suffers, or something else. */
const kindOfGuess = b => (b.extra.move && !/fragments|stances/.test(b.folder) ? (b.extra.move.animations.every(n => SUFFERED.has(n)) ? 'suffered' : 'moves') : 'other');

/** Group and place in lists of an asset: fighters one by one, stages, screens, effects, then the sounds. */
function groupFor(entry, kind) {
  const id = entry.slice('mk3:'.length), group = (key, name, evidence, order) => ({ order, group: { id: `mk3-${key}`, name, verification: 'suggested', evidence: [`${evidence}.`] } });
  if (kind) { const n = SOUND_GROUPS.findIndex(g => g[0] === kind); return group(`sounds-${kind}`, SOUND_GROUPS[n][1], kind === 'music' ? 'music tracks of the CD image' : 'where the program plays them', 700 + n); }
  if (id.startsWith('stage:')) return group('stages', 'Stages', 'stage setup code of MK3.EXE', 300);
  if (id.startsWith('screen:')) return group('screens', 'Screens', 'code of MK3.EXE that loads the records', 500);
  const f = LIB.fighters.findIndex(x => id === x.id || id.startsWith(`${x.id}-`));
  if (f >= 0) { const own = LIB.fighters[f]; return group(own.id, own.name, 'fighter tables in MK3.EXE and file names', 10 * f + (id === own.id ? 0 : id === `${own.id}-p2` ? 1 : id.endsWith('-fragments') ? 8 : /-p2(-|$)/.test(id) ? 6 : 5)); }
  return group('effects', 'Words, effects and other shared pictures', 'pictures and the code that shows them', 400);
}

function main() {
  const args = parseArgs(process.argv.slice(2)), target = checkOutput(args.out, args.game, args.replace), game = loadGame(args.game), commit = commitOf();
  const bundles = startOutput(target), shown = new Set(), used = new Set(), classes = {}, variants = new Set(), copies = new Set(), guessed = {}, unfilled = [];
  const origin = extra => ({ tool: TOOL, tool_commit: commit, exporter: 'mk3-bridge-export', game: GAME, edition: EDITION, rom_sha256: game.sha, rom_file: 'MK3.EXE', ...extra });
  const places = new Map();                                                                           // assets of one group stand in the order in which they are written
  const classify = (entry, category, basis, kind) => { const g = groupFor(entry, kind), n = classes[entry] ? classes[entry].order % 1000 : places.get(g.order) ?? 0; if (!classes[entry]) places.set(g.order, n + 1); classes[entry] = { category, basis, confidence: 'name-table', ...g, order: g.order * 1000 + n }; };
  const writer = pictureWriter({ bundles, prefix: 'mk3', origin, hz: TIMER_HZ }), { sequences } = writer;
  const objects = new Map();                                                                          // the blades and spikes that also stand in a stage
  const writeBundle = b => {
    if (/^(pit-blades|pole)\./.test(b.folder)) objects.set(b.folder, { images: b.images, width: b.width, height: b.height, wait: b.images.length > 1 ? 1 : 60 });
    writer.writeBundle(b);
    const s = sequences.at(-1);
    s.entry = b.entry;
    if (b.extra.unfilled_pixels) unfilled.push({ folder: b.folder, pixels: b.extra.unfilled_pixels });
    if (b.extra.example) copies.add(b.folder);
    if (b.extra.colour_variant) { variants.add(b.folder); return; }                                  // the same pictures in other colours: no part of any count
    if (s.status.timing && /is a guess/.test(b.extra.timing?.basis ?? '')) { const own = b.extra.move?.fighter ?? b.object, g = guessed[own] ??= { moves: [], suffered: [], other: [] }; g[kindOfGuess(b)].push(`${b.folder} ${s.title}`); }
  };

  const sprites = spriteExport({ game, writeBundle, classify, shown, voiceOf: voiceFinder(game), soundOf: soundFinder(game) }), bodies = new Map();
  for (const f of LIB.fighters) { bodies.set(f.n, sprites.writeFighter(f)); if (f.n < sprites.PLAYABLE) sprites.writeFighter(f, true); }
  sprites.writeStances(bodies);
  sprites.writeShared();
  sprites.writeRest();
  writeStages({ game, writeBundle, classify, used, objects });
  writeScreens({ game, writeBundle, classify, used });
  const audio = writeSounds({ game, gameFolder: args.game, bundles, origin, classify });
  fs.writeFileSync(path.join(bundles, 'classification.json'), JSON.stringify({ schema: 1, rom_sha256: game.sha, asset_ids: 'stable', entries: classes }, null, 2));

  // ---- coverage: distinct pictures and the share of the picture data ------------------------------------------------------------------
  const files = {}, keys = new Set();
  for (const name of new Set([...LIB.fighters.map(f => f.file), 'STANCES', 'MISC'])) {
    const f = game.file(name), own = new Set(f.frames.map(p => game.unpacked(p).key));
    own.forEach(k => keys.add(k));
    files[`${name}.FTR`] = { pictures: f.frames.length, distinct_pictures: own.size, in_an_asset: f.frames.filter((_, i) => shown.has(`${name}:${i}`)).length, bytes_used: f.frames.reduce((n, p) => n + p.length, 0), file_bytes: f.chunks.filter(c => c.tag === 'FDAT').reduce((n, c) => n + c.size, 0),
      whole: game.read(`${name}.FTR`).length, whole_used: game.read(`${name}.FTR`).length - f.chunks.filter(c => c.tag === 'FDAT' || UNREAD.test(c.name)).reduce((n, c) => n + c.size, 0) + f.frames.reduce((n, p) => n + p.length, 0), sound_bytes: f.chunks.filter(c => c.tag === 'SPEC' || c.tag === 'CLAS').reduce((n, c) => n + c.size, 0) };
  }
  const records = new Set(), missing = game.offsets.slice(0, -1).map((_, i) => i).filter(i => !used.has(i));
  for (const i of used) { const r = game.record(i); for (const p of r.frames ?? [r.indices]) records.add(sha(Buffer.concat([Buffer.from([r.width & 255, r.width >> 8]), r.palette, r.opaqueMask ? Buffer.from(r.opaqueMask) : Buffer.alloc(0), p]))); }
  files['DATA.MK3'] = { pictures: game.offsets.length - 2 + game.record(FILM).frames.length, distinct_pictures: records.size, in_an_asset: used.size - 1 + game.record(FILM).frames.length, bytes_used: [...used].reduce((n, i) => n + game.offsets[i + 1] - game.offsets[i], 0), file_bytes: game.data.length, whole: game.data.length, sound_bytes: 0 };
  files['DATA.MK3'].whole_used = files['DATA.MK3'].bytes_used;
  const asg = game.read('MK3.ASG').length;
  files['MK3.ASG'] = { pictures: 0, distinct_pictures: 0, in_an_asset: 0, bytes_used: 0, file_bytes: 0, whole: asg, whole_used: asg, sound_bytes: asg };
  const twice = new Set([...LIB.fighters.map(f => f.file), 'STANCES', 'MISC'].flatMap(n => game.file(n).frames.map(p => `${game.unpacked(p).key}/${p.type}`))).size - keys.size;
  const total = k => Object.values(files).reduce((n, f) => n + f[k], 0), counted = sequences.filter(s => !variants.has(s.folder)), variantAssets = Object.keys(classes).filter(k => /-p2(-|$)/.test(k)).length, label = (k, v) => counted.filter(s => s.status[k] === v).length, kinds = k => counted.filter(s => s.kind === k).length, animated = counted.filter(s => s.status.timing).length, guessOf = k => Object.values(guessed).reduce((n, g) => n + g[k].length, 0), guesses = guessOf('moves') + guessOf('suffered') + guessOf('other');
  const summary = { tool: TOOL, complete: true, tool_commit: commit, game: GAME, edition: EDITION, rom_sha256: game.sha, distinct_pictures: keys.size + records.size, distinct_sprites: keys.size, distinct_screen_and_stage_pictures: records.size, bytes_used: total('bytes_used'), file_bytes: total('file_bytes'), records_not_used: missing, pictures_not_shown: Object.fromEntries(Object.entries(files).filter(([, f]) => f.in_an_asset < f.pictures).map(([n, f]) => [n, f.pictures - f.in_an_asset])),
    bundles: counted.length + audio.sounds.length, assets: Object.keys(classes).length - variantAssets, player_2_colours: { fighters: sprites.PLAYABLE, bundles: variants.size, assets: variantAssets }, sprite_sequences: kinds('sprites'), stage_pictures: kinds('stages'), screens: kinds('pictures'), examples: copies.size,
    colours: { proven: label('colours', 'proven'), estimated: label('colours', 'estimated'), unknown: label('colours', 'unknown') }, frame_order: { proven: label('order', 'proven'), estimated: label('order', 'estimated'), unknown: label('order', 'unknown') }, waits_read: animated - guesses, waits_guessed: guesses, waits_guessed_moves: guessOf('moves'), waits_guessed_suffered: guessOf('suffered'), waits_guessed_other: guessOf('other'), pictures_with_unfilled_colours: unfilled.sort((a, b) => b.pixels - a.pixels), pictures_stored: total('pictures'), whole_bytes: total('whole'), whole_used: total('whole_used'), same_pixels_other_colours: twice,
    sound_files_smaller: audio.sounds.filter(s => s.group === 'smaller').length, sound_samples_distinct: new Set(audio.sounds.filter(s => s.kind !== 'music').map(s => s.sha)).size, sound_files: audio.sounds.filter(s => s.kind !== 'music').length, sounds_named: audio.sounds.filter(s => s.kind !== 'music' && s.named !== 'unknown').length, samples_stored: audio.stored, sounds_without_sample: audio.missing, samples_without_sound: audio.loose, music_tracks: audio.tracks, music_named: audio.sounds.filter(s => s.kind === 'music' && s.named === 'proven').length,
    files, waits_guessed_by: guessed, sequences, sounds: audio.sounds };
  fs.writeFileSync(path.join(target, 'export_summary.json'), JSON.stringify(summary, null, 2));
  fs.writeFileSync(path.join(target, 'COVERAGE.md'), coverageText(summary));
  writeViewer({ target, summary, classes });
  console.log(JSON.stringify({ out: target, ...summary, files: undefined, waits_guessed_by: undefined, pictures_with_unfilled_colours: undefined, sequences: undefined, sounds: undefined }, null, 1));
}

function coverageText(s) {
  const pct = (a, b) => (b ? `${(Math.floor((a / b) * 1000) / 10).toFixed(1)}%` : '-');
  return `# Mortal Kombat 3 (MS-DOS): what the export covers

Written by ${TOOL} ${s.tool_commit.slice(0, 7)}. Each picture is counted once. Colour variants are not counted as extra pictures.

| | |
|---|---|
| Distinct pictures | ${s.distinct_pictures}: ${s.distinct_sprites} of the fighters and effects, ${s.distinct_screen_and_stage_pictures} of stages and screens |
| Picture data decoded | ${pct(s.bytes_used, s.file_bytes)} (${s.bytes_used} of ${s.file_bytes} bytes) |
| All data of these files read | ${pct(s.whole_used, s.whole_bytes)} (${s.whole_used} of ${s.whole_bytes} bytes) |
| Sprite sequences and stills | ${s.sprite_sequences} |
| Stage pictures, with layers | ${s.stage_pictures} |
| Screens | ${s.screens}, ${s.examples} of them examples that we put together |
| Sounds | ${s.sound_files}: ${s.sound_files - s.sound_files_smaller} sounds and ${s.sound_files_smaller} versions of them for less memory |
| Music tracks | ${s.music_tracks}, for ${s.music_named} of them we know where the game plays them |

Why the pictures are ${s.distinct_sprites} and not ${s.distinct_sprites + s.same_pixels_other_colours}: ${s.same_pixels_other_colours} fighter and effect pictures are stored a second time with exactly the same pixels, but for another range of colours. They count once. The files store ${s.pictures_stored} pictures in all, with every repeat.

Why the sounds are ${s.sound_files}: the game files hold ${s.sound_samples_distinct} different recordings, and each one is one file here. The program has several recordings for many sounds and takes a rougher or shorter one when there is less memory. Those are in the group "Versions of sounds for less memory".

Two sets in DATA.MK3 have 216 parts, and they are not the same:

- The logo film is one record (23) with 216 pictures of the dragon logo while the word MIDWAY flies past. The program sets no speed for it; 15 pictures a second is our choice.
- The chained pictures are 216 separate records, for example "VS" written in fire, the ending of Shao Kahn and layers of the stages.

Player 2: the program has a second set of colours for ${s.player_2_colours.fighters} fighters, for two players with the same fighter. They are written as ${s.player_2_colours.assets} more assets with ${s.player_2_colours.bundles} sequences and stills. These show pictures that are already counted, so no number above includes them.

Colours: ${s.colours.proven} pictures or sequences proven, ${s.colours.estimated} estimated, ${s.colours.unknown} unknown.
Order of the pictures: ${s.frame_order.proven} proven, ${s.frame_order.estimated} estimated, ${s.frame_order.unknown} unknown (these are separate pictures).

"Proven" means that the program or the game files say so and that the result was made from the real files. Nothing was compared with a running game.

## Still missing or not certain

- Speed: ${s.waits_read} sequences use waits read from the program and ${s.waits_guessed} use a guess. Of the guesses, ${s.waits_guessed_moves} are moves of a fighter, ${s.waits_guessed_suffered} show a fighter who is hit, thrown or killed, and ${s.waits_guessed_other} are effects, single words and fragments. Where only the wait of the first part of a move was found, the same wait is used for the rest.
- Three small chunks in each fighter file (Anitab0, Atabhdr0, Atabtyp0) hold another copy of the animation tables that is not the same as the one that we use. We did not find out what it is for.
- ${Object.keys(s.pictures_not_shown).length || s.records_not_used.length ? `Pictures in no asset: ${JSON.stringify(s.pictures_not_shown)}, records ${s.records_not_used.join(', ')}.` : 'Every stored picture is in at least one asset.'}
- ${s.pictures_with_unfilled_colours.length ? `Pictures with pixels for which we found no colour (black here): ${s.pictures_with_unfilled_colours.slice(0, 40).map(x => `${x.folder} (${x.pixels} pixels)`).join(', ')}${s.pictures_with_unfilled_colours.length > 40 ? ` and ${s.pictures_with_unfilled_colours.length - 40} more` : ''}.` : 'Every pixel of a fighter has a colour from the program.'}
- Sounds were decoded but nobody has listened to them. The names come from the code that plays them.
- The program can also play ${s.sounds_without_sample.length} sounds for which the files hold no sample: ${s.sounds_without_sample.join(', ')}.
- The texts of the stories and endings are left out.
- MK3.EXE holds no names for its animations, so all names are our reading of the pictures and of the code.

## Guessed waits

| Fighter or asset | Moves | Hit, thrown or killed | Other |
|---|---|---|---|
${Object.entries(s.waits_guessed_by).sort().map(([o, l]) => `| ${o} | ${l.moves.length} | ${l.suffered.length} | ${l.other.length} |`).join('\n')}

Moves with a guessed wait:

${Object.entries(s.waits_guessed_by).filter(([, l]) => l.moves.length).sort().map(([o, l]) => `- ${o}: ${l.moves.map(x => x.slice(x.indexOf(' ') + 1)).join('; ')}`).join('\n')}

## By file

| File | Pictures | Distinct | Picture data decoded | Sound data, all decoded | Whole file read |
|---|---|---|---|---|---|
${Object.entries(s.files).sort().map(([f, c]) => `| ${f} | ${c.pictures} | ${c.distinct_pictures} | ${pct(c.bytes_used, c.file_bytes)} | ${c.sound_bytes} bytes | ${pct(c.whole_used, c.whole)} |`).join('\n')}
`;
}
module.exports = { groupFor };
if (require.main === module) { try { main(); } catch (error) { console.error(`MK3 bridge export failed: ${error.stack}`); process.exitCode = 1; } }
