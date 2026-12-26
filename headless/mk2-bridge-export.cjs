#!/usr/bin/env node
'use strict';
/**
 * Write everything that can be decoded from the original MS-DOS Mortal Kombat 2 as ScummBucketBridge bundles.
 *
 *   node headless/mk2-bridge-export.cjs --game <folder with MK2.EXE> --out <new folder> [--sound-set <gm.dls>] [--no-music] [--replace]
 *
 * Result: <out>/bundles/<name>/{bundle.json|sound.json, ...}, <out>/bundles/classification.json, <out>/export_summary.json
 * and <out>/COVERAGE.md. The songs are played with a DLS sound set, by default the General MIDI set of Windows.
 * The game folder is only read. The output holds game art and must stay outside Git; the command refuses a folder inside one.
 */
const fs = require('node:fs'), path = require('node:path');
const { TOOL, sha, checkOutput, commitOf, startOutput, pictureWriter } = require('./bundle-writer.cjs');
const { coverageOf } = require('./mk1-formats.cjs');
const { loadGame } = require('./mk2-game.cjs');
const { readStage } = require('./mk2-stages.cjs');
const { STAGES, writeStage, actorBook } = require('./mk2-stage-export.cjs');
const { spriteExport } = require('./mk2-sprite-export.cjs');
const { writeScreens } = require('./mk2-screens.cjs');
const { writeLeftovers, isBlank, FACTS: { blank: BLANK } } = require('./mk2-leftover.cjs');
const { soundFinder, writeSounds } = require('./mk2-sounds.cjs');
const { loadSoundSet } = require('./dls-synth.cjs');
const LIB = require('./mk2-library.json');

const GAME = 'Mortal Kombat II', EDITION = 'MS-DOS', TIMER_HZ = 60, FLOOR_WIDTH = 896, FLOOR_ROWS = 64;

function parseArgs(argv) {
  const out = { replace: false, music: true, 'sound-set': path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/drivers/gm.dls') };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--replace') out.replace = true;
    else if (argv[i] === '--no-music') out.music = false;
    else if (['--game', '--out', '--sound-set'].includes(argv[i]) && argv[i + 1]) out[argv[i].slice(2)] = argv[++i];
    else throw new Error(`unknown or incomplete option ${argv[i]}`);
  }
  if (!out.game || !out.out) throw new Error('usage: node headless/mk2-bridge-export.cjs --game <MK2 folder> --out <new folder> [--sound-set <gm.dls>] [--no-music] [--replace]');
  return out;
}

/** Group and place in lists of an asset: fighters one by one, stages, people of the stages, screens, effects, then the sounds. */
const SOUND_GROUPS = [['announcer', 'Announcer'], ['speech', 'Speech'], ['shao-kahn', 'Shao Kahn, voice'], ['kintaro', 'Kintaro, voice'], ['voice', 'Cries of the fighters'], ['effect', 'Sound effects'], ['unknown', 'Sounds that are not identified'], ['music', 'Music']];
/** Living people and creatures of the stages that belong to no fighter. */
const STAGE_PEOPLE = ['floating-monk', 'portal-monk', 'bridge-fighter', 'burning-fighter', 'sonya-prisoner', 'kano-prisoner', 'arena-crowd', 'tree-face', 'tomb-birds'];
function groupFor(entry, kind, fighters) {
  const id = entry.slice('mk2:'.length), group = (key, name, evidence, order) => ({ order, group: { id: `mk2-${key}`, name, verification: 'suggested', evidence: [`${evidence}.`] } });
  if (kind) { const n = SOUND_GROUPS.findIndex(g => g[0] === kind); return group(`sounds-${kind}`, SOUND_GROUPS[n][1], kind === 'music' ? 'music files of the game' : 'where the program plays them, and file names', 700 + n); }
  if (id.startsWith('stage:')) return group('stages', 'Stages', 'stage records in MK2.EXE', 300);
  if (STAGE_PEOPLE.includes(id)) return group('stage-people', 'Stage people', 'stage records in MK2.EXE; that they are people is seen by eye', 310);
  if (id.startsWith('screen:')) return group('screens', 'Screens', 'screen records in MK2.EXE', 500);
  const f = fighters.findIndex(x => id === x.id || id.startsWith(`${x.id}-`));
  if (f >= 0) return group(fighters[f].id, fighters[f].name, 'fighter tables in MK2.EXE and file names', 10 * f + (id === fighters[f].id ? 0 : id === `${fighters[f].id}-p2` ? 1 : (id.endsWith('-fragments') ? 8 : 5) + (/-p2(-|$)/.test(id) ? 1 : 0)));
  return group('effects', 'Effects, fatalities and other pictures', 'file names and pictures', 400);
}

function main() {
  const args = parseArgs(process.argv.slice(2)), target = checkOutput(args.out, args.game, args.replace), game = loadGame(args.game), commit = commitOf();
  let set = null;
  if (args.music) {
    if (!fs.existsSync(args['sound-set'])) throw new Error(`no sound set at ${args['sound-set']}; give one with --sound-set or leave the music out with --no-music`);
    const bytes = fs.readFileSync(args['sound-set']);
    set = { sounds: loadSoundSet(bytes), sha: sha(bytes), name: `${path.basename(args['sound-set'])}${/gm\.dls$/i.test(args['sound-set']) ? ', the General MIDI set that comes with Windows' : ''}` };
  }
  const bundles = startOutput(target), shown = new Set(), classes = {}, byEye = new Map(), guessed = {};
  const origin = extra => ({ tool: TOOL, tool_commit: commit, exporter: 'mk2-bridge-export', game: GAME, edition: EDITION, rom_sha256: game.sha, rom_file: 'MK2.EXE', ...extra });
  const classify = (entry, category, basis, kind) => { classes[entry] = { category, basis, confidence: 'name-table', ...groupFor(entry, kind, LIB.fighters) }; };
  const writer = pictureWriter({ bundles, prefix: 'mk2', origin, hz: TIMER_HZ }), { sequences } = writer;
  const variants = new Set();
  const writeBundle = b => {
    writer.writeBundle(b);
    if (b.extra.colour_variant) { variants.add(b.folder); return; }                     // the same pictures in other colours: no part of any count
    if ((b.extra.colour_basis ?? []).some(t => t.includes('chosen by looking'))) byEye.set(b.folder, b.object);
    const s = sequences.at(-1);
    if (s.status.timing && !s.wait_read && b.kind === 'sprites') (guessed[b.object] ??= []).push(`${b.folder} ${s.title}`);
  };

  const sprites = spriteExport({ game, lib: LIB, writeBundle, classify, shown, soundOf: soundFinder(game) }), actors = actorBook({ writeBundle, classify, shown });
  LIB.fighters.forEach((own, f) => { sprites.writeFighter(own, f); if (sprites.hasSecond(f)) sprites.writeFighter(own, f, true); });
  Object.keys(STAGES).map(Number).forEach(index => writeStage({ game, index, writeBundle, classify, actors }));
  actors.write();
  const { files } = writeScreens({ game, lib: LIB, writeBundle, classify, shown });
  sprites.writeRest();
  const leftovers = writeLeftovers({ game, writeBundle, classify });
  const { sounds, skipped, songs } = writeSounds({ game, bundles, origin, classify, set });
  fs.writeFileSync(path.join(bundles, 'classification.json'), JSON.stringify({ schema: 1, rom_sha256: game.sha, asset_ids: 'stable', entries: classes }, null, 2));

  // ---- coverage: distinct pictures and the share of each file's bytes ------------------------------------------------------------
  const ranges = new Map(), add = (file, at, used) => { if (!ranges.has(file)) ranges.set(file, new Map()); ranges.get(file).set(at, used); };
  for (const o of shown) { const s = game.sprites.get(o); add(s.file, s.at, s.used); }
  for (const t of game.tiles.values()) add(t.file, t.at, t.used);
  for (const [file, at, used] of [...leftovers.own, ...leftovers.mk1]) add(file, at, used);
  Object.keys(STAGES).map(Number).forEach(index => { for (const o of readStage(game, index).order) if (o.kind === 'floor') { const f = game.files[o.file]; add(f.name, o.at, FLOOR_WIDTH * Math.min(FLOOR_ROWS, Math.floor((f.bytes.length - o.at) / FLOOR_WIDTH))); } });
  const listed = new Set(game.files.map(f => f.name)), notRead = game.listing.filter(f => /\.gra$/i.test(f.path) && !listed.has(path.basename(f.path).toUpperCase()));
  for (const f of game.files.filter(x => /\.GRA$/.test(x.name))) files[f.name] ??= { distinct_pictures: ranges.get(f.name)?.size ?? 0, ...coverageOf(ranges.get(f.name) ?? new Map(), f.bytes) };
  for (const f of notRead) if (path.basename(f.path).toUpperCase() === BLANK.file && isBlank(game.read(f.path), BLANK.sizes)) files[BLANK.file] = { distinct_pictures: 0, bytes_used: f.size, file_bytes: f.size, gaps: [], blank_pictures: BLANK.sizes.length };
  else files[path.basename(f.path).toUpperCase()] = { distinct_pictures: 0, bytes_used: 0, file_bytes: f.size, gaps: [{ at: 0, bytes: f.size }], not_listed: true };
  for (const [file] of leftovers.mk1) files[file].distinct_pictures--;                    // they are pictures of MK1
  const total = k => Object.values(files).reduce((n, f) => n + f[k], 0), counted = sequences.filter(s => !variants.has(s.folder)), variantAssets = Object.keys(classes).filter(k => /-p2(-|$)/.test(k)).length, label = (k, v) => counted.filter(s => s.status[k] === v).length, kinds = k => counted.filter(s => s.kind === k).length;
  const summary = { tool: TOOL, complete: true, tool_commit: commit, game: GAME, edition: EDITION, rom_sha256: game.sha, distinct_pictures: total('distinct_pictures'), bytes_used: total('bytes_used'), file_bytes: total('file_bytes'),
    sprites_listed: game.sprites.size, sprites_shown: shown.size, bundles: counted.length + sounds.length, assets: Object.keys(classes).length - variantAssets, player_2_colours: { fighters: LIB.fighters.filter((_, f) => sprites.hasSecond(f)).length, bundles: variants.size, assets: variantAssets }, sprite_sequences: kinds('sprites'), stage_pictures: kinds('stages'), screens: kinds('pictures'),
    colours: { proven: label('colours', 'proven'), estimated: label('colours', 'estimated'), unknown: label('colours', 'unknown') }, colours_chosen_by_eye: byEye.size, frame_order_estimated: label('order', 'estimated'), waits_read: counted.filter(s => s.wait_read).length, waits_guessed: Object.values(guessed).reduce((n, l) => n + l.length, 0),
    sound_files: sounds.filter(s => !s.music).length, sounds_named_from_the_program: sounds.filter(s => !s.music && s.status === 'proven').length, sounds_without_a_name: sounds.filter(s => !s.music && !s.named).length, sounds_not_in_the_program: sounds.filter(s => !s.listed).length, songs, songs_rendered: sounds.filter(s => s.music).length, music_played_with: set?.name ?? null,
    mk1_leftovers: leftovers.mk1.length, files, waits_guessed_by: guessed, by_eye: Object.fromEntries(byEye), sequences, sounds, skipped };
  fs.writeFileSync(path.join(target, 'export_summary.json'), JSON.stringify(summary, null, 2));
  fs.writeFileSync(path.join(target, 'COVERAGE.md'), coverageText(summary));
  console.log(JSON.stringify({ out: target, ...summary, files: undefined, waits_guessed_by: undefined, by_eye: undefined, sequences: undefined, sounds: undefined, skipped: skipped.length }, null, 2));
}

function coverageText(s) {
  const pct = (a, b) => (b ? `${(Math.floor((a / b) * 1000) / 10).toFixed(1)}%` : '-'), files = Object.entries(s.files).sort();
  const gaps = files.filter(([, c]) => c.bytes_used < c.file_bytes && !c.not_listed).sort((a, b) => (b[1].file_bytes - b[1].bytes_used) - (a[1].file_bytes - a[1].bytes_used)).map(([f, c]) => `${c.file_bytes - c.bytes_used} bytes in ${f}`);
  const eye = new Map(); for (const o of Object.values(s.by_eye)) eye.set(o, (eye.get(o) ?? 0) + 1);
  return `# Mortal Kombat 2 (MS-DOS): what the export covers

Written by ${TOOL} ${s.tool_commit.slice(0, 7)}. Each picture is counted once. Colour variants are not counted as extra pictures.

| | |
|---|---|
| Distinct pictures | ${s.distinct_pictures} |
| Picture file data decoded | ${pct(s.bytes_used, s.file_bytes)} (${s.bytes_used} of ${s.file_bytes} bytes) |
| Sprites that the program lists | ${s.sprites_listed}, ${s.sprites_shown} of them in at least one asset |
| Sprite sequences and stills | ${s.sprite_sequences} |
| Stage pictures, with layers | ${s.stage_pictures} |
| Screens | ${s.screens} |
| Sound files | ${s.sound_files}, ${s.sounds_not_in_the_program} of them not listed by the program |
| Songs | ${s.songs}, ${s.songs_rendered} of them made audible |

Player 2: ${s.player_2_colours.fighters} fighters have a second set of colours in the program. They are written as ${s.player_2_colours.assets} more assets with ${s.player_2_colours.bundles} sequences and stills. These show pictures that are already counted, so no number above includes them.

Colours: ${s.colours.proven} pictures or sequences proven, ${s.colours.estimated} estimated, ${s.colours.unknown} unknown.

## Still missing or not certain

- Picture data not decoded: ${gaps.length ? gaps.join('; ') : 'none'}.
${files.filter(([, c]) => c.not_listed).map(([f, c]) => `- ${f} (${c.file_bytes} bytes) is not named by the program, and its format is unknown.\n`).join('')}${s.files[BLANK.file]?.blank_pictures ? `- ${BLANK.file} is decoded: ${BLANK.sizes.length} empty pictures without a single visible pixel. ${BLANK.note} There is nothing in it to put into an asset.\n` : ''}- ${s.mk1_leftovers} pictures in FONTS.GRA and CAVE.GRA are left over from Mortal Kombat 1 and never shown. They are in the asset of unlisted pictures under their MK1 names and are not counted above.
- Speed: ${s.waits_read} sequences use waits read from the game program and ${s.waits_guessed} use a guess for all or some of their parts. None was compared with a running game.
- Colours chosen by looking at the result: ${s.colours_chosen_by_eye} sequences or pictures. Each says so in its own notes.
- Music: ${s.music_played_with ? `the notes were played by our own small synthesizer with ${s.music_played_with}. It is not a recording of the game and nobody has listened to it to check.` : 'not made audible in this export.'}
- Sounds were decoded but not listened to. ${s.sounds_without_a_name} keep a neutral name, because nothing shows what they are. ${s.sounds_named_from_the_program} names are proven by the moment at which MK2.EXE plays the file; the others are our reading of the file names.
- The words that the program writes on its screens are left out. The letters are there as pictures.
- MK2.EXE holds no developer names, so all English names are our reading of the pictures and of the code.

## Guessed waits

| Asset | Sequences with a guessed wait |
|---|---|
${Object.entries(s.waits_guessed_by).sort().map(([o, l]) => `| ${o} | ${l.length} |`).join('\n')}

## Colours chosen by eye

| Asset | Sequences or pictures |
|---|---|
${[...eye].sort().map(([o, n]) => `| ${o} | ${n} |`).join('\n')}

## By picture file

| File | Pictures | Decoded |
|---|---|---|
${files.map(([f, c]) => `| ${f} | ${c.distinct_pictures} | ${pct(c.bytes_used, c.file_bytes)} |`).join('\n')}
`;
}
module.exports = { groupFor };
if (require.main === module) { try { main(); } catch (error) { console.error(`MK2 bridge export failed: ${error.stack}`); process.exitCode = 1; } }
