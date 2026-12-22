#!/usr/bin/env node
'use strict';
/**
 * Write one MK1 fighter and the sounds the game code plays for that fighter as ScummBucketBridge bundles.
 *
 *   node headless/mk1-bridge-export.cjs --game <folder with MK1.EXE> --out <new folder> [--fighter KANO] [--replace]
 *
 * Result: <out>/bundles/<name>/{bundle.json|sound.json, ...}, <out>/bundles/classification.json, <out>/export_summary.json.
 * The game folder is only read. The output holds game art and must stay outside Git; the command refuses a folder inside one.
 */
const crypto = require('node:crypto'), fs = require('node:fs'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const { sourceFromDirectory } = require('../scripts/local-runtime.cjs');
const { executeFighterAnimationTableComparison } = require('../src/games/mk1/research/fighterAnimationTableComparison.ts');
const { enumerateMK1WatcomPermanentClasses } = require('../src/games/mk1/research/watcomPermanentClassInventory.ts');
const { decodeUgraSprite } = require('../src/games/mk1/graphics/ugraDecoder.ts');
const { replayStream, composeSteps, encodePng, dwellSites, pickDwell, soundCode } = require('./mk1-bridge.cjs');
const FIGHTERS = require('./mk1-bridge-fighters.json');

const TOOL = 'mk-dos-archive', GAME = 'Mortal Kombat', EDITION = 'MS-DOS';
const DEFAULT_DWELL = 4;                       // the most common MFRAMEW wait in the game code
const TIMER_HZ = 60;                           // AIL_set_timer_frequency(timer, 60) in main_, checked below
const SOUND_TABLE = 0xe904, SOUND_RECORDS = 0x1ee34, SOUND_RECORD_COUNT = 0x215;
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const slug = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function parseArgs(argv) {
  const out = { fighter: 'KANO', replace: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--replace') out.replace = true;
    else if (['--game', '--out', '--fighter'].includes(argv[i]) && argv[i + 1]) out[argv[i].slice(2)] = argv[++i];
    else throw new Error(`unknown or incomplete option ${argv[i]}`);
  }
  if (!out.game || !out.out) throw new Error('usage: node headless/mk1-bridge-export.cjs --game <MK1 folder> --out <new folder> [--fighter KANO] [--replace]');
  out.fighter = out.fighter.toUpperCase();
  if (!FIGHTERS[out.fighter]) throw new Error(`no export settings for ${out.fighter}; available: ${Object.keys(FIGHTERS).join(', ')}`);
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

async function main() {
  const args = parseArgs(process.argv.slice(2)), config = FIGHTERS[args.fighter];
  const target = checkOutput(args.out, args.game, args.replace);
  const source = sourceFromDirectory(args.game), files = await source.listRecursive();
  const read = async wanted => {
    const e = files.find(f => f.path.toUpperCase() === wanted.toUpperCase());
    if (!e) throw new Error(`missing game file ${wanted}`);
    return source.readSlice(e.path, 0, e.size);
  };
  const graph = await executeFighterAnimationTableComparison(source);              // also checks the exact MK1.EXE
  const exe = await read(graph.fixture.exePath), exeSha = graph.provenance.sha256;
  const { codeImageBase: codeBase, staticDataBase: dataBase } = graph.coordinateModel;
  const view = new DataView(exe.buffer, exe.byteOffset, exe.byteLength);
  const u16 = o => view.getUint16(dataBase + o, true), u32 = o => view.getUint32(dataBase + o, true);
  const symbols = (await enumerateMK1WatcomPermanentClasses(source)).result.globalSymbols.symbols.filter(s => s.valid);
  const dataNames = new Map(symbols.filter(s => s.segment === 2).map(s => [s.addressOffset, s.name]));
  const dataAt = name => { const s = symbols.find(x => x.segment === 2 && x.name === name); if (!s) throw new Error(`no data symbol ${name}`); return s.addressOffset; };
  const codeSymbols = symbols.filter(s => s.segment === 1).map(s => ({ name: s.name, offset: s.addressOffset }));
  const mainAt = codeSymbols.find(s => s.name === 'main_').offset, setHz = codeSymbols.find(s => s.name === '_AIL_set_timer_frequency').offset;
  let hzSeen = false;
  for (let p = mainAt; p < mainAt + 3000 && !hzSeen; p++) hzSeen = exe[codeBase + p] === 0xe8 && p + 5 + view.getInt32(codeBase + p + 1, true) === setHz
    && Buffer.from(exe.buffer, exe.byteOffset + codeBase + p - 8, 2).equals(Buffer.from([0x6a, TIMER_HZ]));
  if (!hzSeen) throw new Error('the 60 Hz game timer setup was not found in main_');
  let commit = 'unknown';
  try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: __dirname, encoding: 'utf8' }).trim(); } catch { /* not a checkout */ }

  const table = graph.tables.find(t => t.symbol === config.table);
  const streams = new Map(table.streams.map(s => [s.watcomOffset, s])), targets = new Map(table.frameTargets.map(f => [f.watcomOffset, f]));
  const descriptors = new Map(table.descriptors.map(d => [d.watcomOffset, d]));
  const palettes = new Map(), gra = new Map(), sprites = new Map();
  const palette = name => {
    if (!palettes.has(name)) {
      const o = dataAt(name), n = u16(o), level = (w, s) => Math.round(((((w >>> s) & 31) * 2 + 1) * 255) / 63);
      palettes.set(name, Array.from({ length: n }, (_, i) => u16(o + 2 + i * 2)).map(w => [level(w, 10), level(w, 5), level(w, 0)]));
    }
    return palettes.get(name);
  };
  for (const d of descriptors.values()) if (!gra.has(d.resourcePath)) gra.set(d.resourcePath, await read(d.resourcePath));
  const sprite = offset => {
    if (sprites.has(offset)) return sprites.get(offset);
    const d = descriptors.get(offset), decoded = decodeUgraSprite(gra.get(d.resourcePath), d.graOffset, d.width, d.height);
    if (!decoded.success) throw new Error(`cannot decode ${dataNames.get(offset)}: ${decoded.failureReason}`);
    const symbol = dataNames.get(offset) ?? d.watcomOffsetHex;
    const rule = config.palettes.find(r => new RegExp(r.symbol).test(symbol)) ?? { palette: config.palette, basis: d.resourcePath === config.resource ? 'fighter' : 'fighter-other-file' };
    const colours = palette(rule.palette);
    let max = 0;
    decoded.indices.forEach((v, i) => { if (decoded.opaqueMask[i]) { if (v < 1) throw new Error(`${symbol} uses colour 0`); max = Math.max(max, v); } });
    if (max > colours.length) throw new Error(`${symbol} needs ${max} colours but ${rule.palette} has ${colours.length}`);
    const out = { ...d, symbol, palette: rule.palette, basis: rule.basis, consumed: decoded.encodedBytesConsumed, indices: decoded.indices,
      opaqueMask: decoded.opaqueMask, colour: v => colours[v - 1] };
    sprites.set(offset, out);
    return out;
  };
  const partsOf = t => (targets.get(t)?.descriptorOffsets ?? [t]).map(sprite);
  const foreign = new RegExp(config.otherFightersCode);
  const dwell = dwellSites(exe, codeBase, codeSymbols, dataAt('A9'));

  // One sequence per different stream. Table slots with the same pictures, order and moves share it.
  const groups = new Map(), skipped = [];
  for (const entry of table.entries) {
    let replay;
    if (entry.streamWatcomOffset !== null) replay = replayStream(streams.get(entry.streamWatcomOffset));
    else if (entry.descriptorWatcomOffset !== null) replay = { steps: [{ target: entry.descriptorWatcomOffset, x: 0, y: 0, flipped: false, held: true }], loops: false, loopStart: 0, loopIsClosed: true, callbacks: [] };
    if (!replay?.steps.length) { skipped.push({ index: entry.index, reason: entry.streamWatcomOffset !== null ? 'no picture in the stream' : `no animation (${entry.classification})` }); continue; }
    const key = JSON.stringify([replay.steps.map(s => [partsOf(s.target).map(p => p.watcomOffset), s.x, s.y, s.flipped, s.held]), replay.loops, replay.loopStart, replay.callbacks]);
    if (groups.has(key)) groups.get(key).indices.push(entry.index); else groups.set(key, { indices: [entry.index], replay });
  }

  if (fs.existsSync(target)) for (const name of ['bundles', 'export_summary.json']) fs.rmSync(path.join(target, name), { recursive: true, force: true });
  const bundles = path.join(target, 'bundles');
  fs.mkdirSync(bundles, { recursive: true });
  const origin = extra => ({ tool: TOOL, tool_commit: commit, exporter: 'mk1-bridge-export', game: GAME, edition: EDITION, rom_sha256: exeSha, rom_file: 'MK1.EXE', ...extra });
  const titles = new Map(), sequences = [], classes = {};
  for (const { indices, replay } of groups.values()) {
    const names = replay.steps.map(s => partsOf(s.target).map(p => p.symbol).join('+')), used = [...new Set(replay.steps.flatMap(s => partsOf(s.target)))];
    const object = config.objects.find(o => new RegExp(o.symbol).test(names[0])) ?? { id: slug(args.fighter), name: config.name, category: 'player' };
    const first = names[0], label = indices.map(i => config.moves[i]).find(Boolean) ?? first;
    const n = (titles.get(object.id + label) ?? 0) + 1;
    titles.set(object.id + label, n);
    const title = n > 1 ? `${label} (${n})` : label;
    const sites = indices.flatMap(i => dwell[i] ?? []).filter(s => !s.near || !foreign.test(s.near));
    const wait = pickDwell(sites), ticks = wait ?? DEFAULT_DWELL;
    const timing = wait !== null ? { status: 'estimated', basis: 'wait read from the game code that starts this slot; not compared with a running game', ticks_per_frame: wait, code_sites: sites }
      : { status: 'estimated', basis: `no fixed wait found for this slot; ${DEFAULT_DWELL} ticks is the most common wait in the game code`, ticks_per_frame: ticks, code_sites: [] };
    const colourBasis = [...new Set(used.map(p => `${p.palette}: ${config.colourBasis[p.basis]}`))];
    const colourStatus = used.every(p => p.basis === 'fighter' || p.basis === 'traced') ? 'proven' : 'estimated';
    const flips = replay.steps.some(s => s.flipped);
    const { width, height, anchor, frames } = composeSteps(replay.steps, partsOf);
    const folder = `${slug(args.fighter)}.${String(indices[0]).padStart(3, '0')}`, dir = path.join(bundles, folder);
    fs.mkdirSync(path.join(dir, 'frames'), { recursive: true });
    const written = new Map();
    const rows = frames.map(rgba => {
      const png = encodePng(width, height, rgba), digest = sha(png);
      if (!written.has(digest)) { written.set(digest, `frames/${String(written.size).padStart(4, '0')}.png`); fs.writeFileSync(path.join(dir, written.get(digest)), png); }
      return { file: written.get(digest), sha256: digest, ticks, anchor };
    });
    const status = { pixels: 'proven', order: 'proven', colours: colourStatus, timing: 'estimated', placement: flips ? 'estimated' : 'proven', name: 'estimated' };
    const entryId = `mk1:${object.id}`;
    classes[entryId] = { category: object.category, basis: 'original frame names in MK1.EXE', confidence: 'name-table' };
    const doc = {
      schema: 'animbundle/1', id: `mk1:${slug(args.fighter)}:slot${String(indices[0]).padStart(3, '0')}`, name: `${object.name} - ${title}`, label: 'decoded',
      note: `Decoded from MK1.EXE ${config.table} slot ${indices.join(', ')} and its .GRA pictures. Pixels, frame order and moves are read from the game data. `
        + `Colours ${colourStatus} (${colourBasis.join('; ')}). Timing estimated (${timing.basis}). The move name is our reading of the original frame names.`,
      source: origin({ catalog_entry: entryId, table: config.table, slots: indices }),
      canvas: { width, height, transparency: 'alpha', palette: `${[...new Set(used.map(p => p.palette))].join(' + ')}, baked` },
      timebase: { hz_num: TIMER_HZ, hz_den: 1, unit: '60 Hz game timer tick' },
      frames: rows,
      playback: { direction: 'forward', loop: { enabled: replay.loops, verified: replay.loops && replay.loopIsClosed, start_frame: replay.loopStart, end_frame: rows.length - 1 }, phase_ticks: 0, flip_x: false },
      extra: {
        split: { title: `${title} (timing estimated${colourStatus === 'estimated' ? ', colours estimated' : ''})`, kind: replay.loops ? 'loop' : rows.length === 1 ? 'still' : 'one-shot' },
        status, timing, original_frames: names, colour_basis: colourBasis,
        anchor_meaning: 'the object position used by the game, near the top of a standing fighter; not the feet',
        steps: replay.steps.map(s => ({ x: s.x, y: s.y, flipped: s.flipped, no_wait: s.held })), callbacks: replay.callbacks,
        loop_returns_to_start_position: replay.loopIsClosed,
      },
    };
    fs.writeFileSync(path.join(dir, 'bundle.json'), JSON.stringify(doc, null, 2));
    sequences.push({ folder, object: object.name, title, slots: indices, steps: rows.length, distinct_pictures: written.size, status, ticks, dwell_from_code: wait !== null, original_frames: names });
  }

  const sounds = [];
  for (const group of config.sounds) for (let i = 0; i < group.count; i++) {
    const code = soundCode(u32(SOUND_TABLE + 4 * (group.first + i))), record = SOUND_RECORDS + code * 24;
    if (code >= SOUND_RECORD_COUNT || !u32(record)) throw new Error(`${group.function}: sound ${code.toString(16)} has no file record`);
    let end = u32(record);
    while (exe[dataBase + end]) end++;
    const file = Buffer.from(exe.subarray(dataBase + u32(record), dataBase + end)).toString('latin1').replace(/\\/g, '/');
    const wav = Buffer.from(await read(file)), fmt = wav.indexOf('fmt '), data = wav.indexOf('data');
    if (wav.toString('latin1', 0, 4) !== 'RIFF' || fmt < 0 || data < 0) throw new Error(`${file} is not a WAV file`);
    const seconds = Math.min(wav.readUInt32LE(data + 4), wav.length - data - 8) / wav.readUInt32LE(fmt + 16);
    const name = `${group.name}${group.count > 1 ? ` ${i + 1}` : ''}`, folder = `sound.${slug(path.basename(file, path.extname(file)))}`, entryId = `mk1:sound:${path.basename(file).toLowerCase()}`;
    const dir = path.join(bundles, folder);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'audio.wav'), wav);
    classes[entryId] = { category: 'sound-effect', basis: `original function ${group.function} in MK1.EXE`, confidence: 'name-table' };
    fs.writeFileSync(path.join(dir, 'sound.json'), JSON.stringify({
      schema: 'soundbundle/1', id: entryId, name, label: 'raw',
      note: `Original file ${file}, copied unchanged. The game function ${group.function} plays it. The English name is our reading of that function name.`,
      source: origin({ catalog_entry: entryId, part: 'audio', source_file: file, sound_code: code, called_by: group.function }),
      audio: { file: 'audio.wav', sha256: sha(wav), bytes: wav.length, seconds: Math.round(seconds * 1000) / 1000, kind: 'effect', voice: null },
      loop: null, status: { samples: 'proven', name: 'estimated' }, tags: ['audio', group.function],
    }, null, 2));
    sounds.push({ folder, name, file, seconds, function: group.function });
  }
  fs.writeFileSync(path.join(bundles, 'classification.json'), JSON.stringify({ schema: 1, rom_sha256: exeSha, entries: classes }, null, 2));

  // Coverage: distinct pictures and the share of each .GRA file's bytes that they use.
  const coverage = {};
  for (const s of sprites.values()) (coverage[s.resourcePath] ??= { file_bytes: gra.get(s.resourcePath).length, ranges: new Map(), pictures: new Set() }, coverage[s.resourcePath].ranges.set(s.graOffset, s.consumed), coverage[s.resourcePath].pictures.add(`${s.graOffset}:${s.width}x${s.height}`));
  for (const [file, c] of Object.entries(coverage)) {
    let used = 0, end = 0;
    for (const [o, n] of [...c.ranges].sort((a, b) => a[0] - b[0])) { used += Math.max(0, o + n - Math.max(o, end)); end = Math.max(end, o + n); }
    coverage[file] = { distinct_pictures: c.pictures.size, bytes_used: used, file_bytes: c.file_bytes, share: Math.round((used / c.file_bytes) * 1000) / 1000 };
  }
  const summary = { tool: TOOL, tool_commit: commit, game: GAME, edition: EDITION, rom_sha256: exeSha, fighter: args.fighter, table: config.table, table_slots: table.entryCount,
    distinct_pictures: Object.values(coverage).reduce((n, c) => n + c.distinct_pictures, 0), sequence_count: sequences.length, sequences_with_wait_from_code: sequences.filter(s => s.dwell_from_code).length,
    sound_count: sounds.length, coverage, sequences, sounds, skipped };
  fs.writeFileSync(path.join(target, 'export_summary.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ out: target, ...summary, sequences: undefined, sounds: undefined, skipped: skipped.length }, null, 2));
}
main().catch(error => { console.error(`MK1 bridge export failed: ${error.message}`); process.exitCode = 1; });
