'use strict';
/**
 * Sounds and music of MK3. A sample has a number; the fighter files store the numbers of their samples (SSMP, CSMP) next to the samples
 * (SPEC, CLAS). The table at 0xd1eb0 gives the samples of each sound that the program can play: up to three takes, each in three qualities.
 */
const fs = require('node:fs'), path = require('node:path');
const { sha, slug } = require('./bundle-writer.cjs');
const NAMES = require('./mk3-sound-names.json'), LIB = require('./mk3-library.json');
const SOUNDS = 0xd1eb0, SOUND_COUNT = 435, SOUND_SIZE = 26, VOICES = 0x71300, STAGE_MUSIC = 0xc7d50, NONE = 0xffff;

/** Splits a run of RIFF files that lie behind each other. */
function splitWaves(data) {
  const out = [];
  for (let p = 0; p < data.length;) {
    if (data.toString('latin1', p, p + 4) !== 'RIFF') throw new Error(`no sound at ${p}`);
    const length = data.readUInt32LE(p + 4) + 8, wave = data.subarray(p, p + length);
    out.push({ at: p, wave, rate: wave.readUInt32LE(24), seconds: wave.readUInt32LE(40) / wave.readUInt32LE(28) });
    p += length;
  }
  return out;
}
/** Sample number -> stored versions, from the pairs of chunks in one fighter file. */
function samplesOf(chunks) {
  const out = new Map();
  for (const list of chunks.filter(c => c.tag === 'SSMP' || c.tag === 'CSMP')) {
    const [tag, from, to] = list.tag === 'SSMP' ? ['SPEC', 'Smp', 'pec'] : ['CLAS', 'Smp', 'las'], store = chunks.find(c => c.tag === tag && c.name === list.name.replace(from, to));
    if (!store) throw new Error(`${list.name} has no samples`);
    const waves = splitWaves(store.data);
    if (waves.length !== list.size / 2) throw new Error(`${list.name}: ${waves.length} samples for ${list.size / 2} numbers`);
    waves.forEach((w, i) => out.set(list.data.readUInt16LE(2 * i), w));
  }
  return out;
}
/** Length of an Ogg Vorbis file in seconds, from its first and last page. */
function oggSeconds(data) {
  const id = data.indexOf('\x01vorbis', 0, 'latin1'), last = data.lastIndexOf('OggS', data.length, 'latin1');
  if (id < 0 || last < 0) throw new Error('not an Ogg Vorbis file');
  return Number(data.readBigInt64LE(last + 6)) / data.readUInt32LE(id + 12);
}

const voiceFinder = game => (fighter, index) => { const list = game.u32(VOICES + 4 * fighter), number = game.u32(list + 4 * index) >>> 16; return { own_sound: index, sound_number: number }; };

/** The stored samples by number, and the takes of every sound that the program can play. */
function readSounds(game) {
  const versions = new Map(), of = new Map();
  for (const name of new Set([...LIB.fighters.map(f => f.file), 'STANCES', 'MISC'])) for (const [n, w] of samplesOf(game.file(name).chunks)) { if (!versions.has(n)) versions.set(n, { ...w, files: [] }); versions.get(n).files.push(`${name}.FTR`); }
  for (let i = 0; i < SOUND_COUNT; i++) { const at = SOUNDS + SOUND_SIZE * i, number = game.u16(at), takes = [0, 1, 2].map(k => [0, 1, 2].map(q => { const n = game.u16(at + 8 + 6 * q + 2 * k); return n === NONE ? null : n; })).filter(t => t.some(n => n !== null)); of.set(number, takes); }
  return { versions, of };
}
/** The stored version of a take that is written: the best one. */
const bestOf = (quality, versions) => quality.map((n, q) => ({ n, q, v: n === null ? null : versions.get(n) })).filter(x => x.v).sort((a, b) => b.v.rate - a.v.rate || b.v.wave.length - a.v.wave.length)[0];

/** Gives { entry, name } for a sound number: the asset that holds its first take, also when another number has the same sample. */
function soundFinder(game) {
  const { versions, of } = readSounds(game), first = new Map(), found = new Map();
  for (const [number, takes] of [...of].sort((a, b) => a[0] - b[0])) for (const [take, quality] of takes.entries()) {
    const best = bestOf(quality, versions);
    if (!best) continue;
    if (!first.has(best.n)) first.set(best.n, { entry: `mk3:sound:${number}${takes.length > 1 ? `-${take + 1}` : ''}`, name: NAMES.sounds[number]?.name ?? `Sound ${number}` });
    if (!found.has(number)) found.set(number, first.get(best.n));
  }
  return number => found.get(number) ?? null;
}

function writeSounds({ game, gameFolder, bundles, origin, classify }) {
  const sounds = [], { versions, of } = readSounds(game), bytesUsed = {};
  const write = ({ folder, entry, name, note, source, file, data, seconds, kind, status, tags, category, order, basis }) => {
    const dir = path.join(bundles, folder);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, file), data);
    classify(entry, category, basis, order);
    fs.writeFileSync(path.join(dir, 'sound.json'), JSON.stringify({ schema: 'soundbundle/1', id: entry, name, label: 'decoded', note, source: origin({ catalog_entry: entry, part: 'audio', ...source }), audio: { file, sha256: sha(data), bytes: data.length, seconds: Math.round(seconds * 1000) / 1000, kind, voice: null }, loop: null, status, tags }, null, 2));
    sounds.push({ folder, file: `${folder}/${file}`, name, seconds, kind, group: order, named: status.name, sha: sha(data) });
  };
  const missing = [], done = new Map(), later = [];
  for (const [number, takes] of [...of].sort((a, b) => a[0] - b[0])) for (const [take, quality] of takes.entries()) {
    const stored = quality.map((n, q) => ({ n, q, v: n === null ? null : versions.get(n) })).filter(x => x.v), best = bestOf(quality, versions);
    if (!best) { if (!missing.includes(number)) missing.push(number); continue; }
    if (done.has(best.n)) { done.get(best.n).push(number); continue; }                                  // two numbers play the same sample
    done.set(best.n, [number]);
    later.push({ number, take, takes, stored, best });
  }
  const others = (n, number) => done.get(n)?.filter(x => x !== number) ?? [];
  for (const { number, take, takes, stored, best } of later) {
    const same = others(best.n, number), known = NAMES.sounds[number] ?? same.map(x => NAMES.sounds[x]).find(Boolean), many = takes.length > 1, id = many ? `-${take + 1}` : '', name = `${known?.name ?? `Sound ${number}`}${many ? `, take ${take + 1}` : ''}`;
    write({ folder: `sound.${String(number).padStart(5, '0')}${id}`, entry: `mk3:sound:${number}${id}`, name, file: 'audio.wav', data: best.v.wave, seconds: best.v.seconds, kind: 'effect', category: 'sound-effect', order: known?.group ?? 'unknown', basis: 'sound table of MK3.EXE',
      note: `The sample as it is stored in ${best.v.files.join(', ')}, ${best.v.rate} Hz. ${stored.length > 1 ? `The game stores ${new Set(stored.map(x => x.n)).size} versions of different quality or length for more or less memory; this is the best one. ` : ''}${many ? `The program has ${takes.length} takes of this sound. ` : ''}${known ? `${known.basis}. ` : 'We found no code that says what it is, so it only has its number. '}${same.length ? `The sound numbers ${same.join(', ')} play the same sample. ` : ''}Nobody has listened to it.`,
      source: { source_file: best.v.files[0], sound_number: number, same_sample: same, sample: best.n, versions: stored.map(x => ({ sample: x.n, hz: x.v.rate, seconds: Math.round(x.v.seconds * 1000) / 1000, files: x.v.files })) }, status: { samples: 'proven', name: known?.status ?? 'unknown' }, tags: ['audio', known?.group ?? 'unknown'] });
  }
  // every other stored sample: a version for less memory, often shorter or rougher
  const loose = [];
  for (const [n, v] of [...versions].filter(x => !done.has(x[0])).sort((a, b) => a[0] - b[0])) {
    const of1 = later.find(x => x.stored.some(y => y.n === n)), from = of1 ? of1.number : [...of].find(([, takes]) => takes.some(t => t.includes(n)))?.[0], known = NAMES.sounds[from];
    if (from === undefined) loose.push(n);
    write({ folder: `sound-small.${String(n).padStart(5, '0')}`, entry: `mk3:sample:${n}`, name: from === undefined ? `Sample ${n}` : `${known?.name ?? `Sound ${from}`}, version for less memory (${v.rate} Hz, sample ${n})`, file: 'audio.wav', data: v.wave, seconds: v.seconds, kind: 'effect', category: 'sound-effect', order: 'smaller', basis: 'sound table of MK3.EXE',
      note: `${from === undefined ? 'No entry of the sound table names this sample. ' : `A second version of sound ${from} that the program can use when there is less memory. `}Stored in ${v.files.join(', ')}. Nobody has listened to it.`, source: { source_file: v.files[0], sound_number: from ?? null, sample: n }, status: { samples: 'proven', name: from === undefined ? 'unknown' : known?.status ?? 'unknown' }, tags: ['audio', 'smaller'] });
  }
  splitWaves(game.read('MK3.ASG')).forEach((w, i) => {
    const known = NAMES.stage_sounds?.[i];
    write({ folder: `ambience.${String(i).padStart(2, '0')}`, entry: `mk3:ambience:${i}`, name: known?.name ?? `Stage sound ${i}`, file: 'audio.wav', data: w.wave, seconds: w.seconds, kind: 'effect', category: 'sound-effect', order: 'stage', basis: 'MK3.ASG', note: `Sound ${i} of MK3.ASG, ${w.rate} Hz. ${known ? `${known.basis}. ` : 'We did not find where it is used. '}Nobody has listened to it.`, source: { source_file: 'MK3.ASG', sound_number: i, offset: w.at }, status: { samples: 'proven', name: known?.status ?? 'unknown' }, tags: ['audio', 'stage'] });
  });
  const folder = path.join(gameFolder, 'IMAGE'), tracks = fs.existsSync(folder) ? fs.readdirSync(folder).filter(f => /^track\d+\.ogg$/i.test(f)).sort() : [], stageOf = new Map(), stages = require('./mk3-stages.cjs').STAGES;
  stages.forEach((s, i) => [0, 1, 2].forEach(k => { const t = game.u32(STAGE_MUSIC + 12 * i + 4 * k); if (!stageOf.has(t)) stageOf.set(t, []); stageOf.get(t).push([s.name, k]); }));
  for (const f of tracks) {
    const n = Number(f.match(/\d+/)[0]), data = fs.readFileSync(path.join(folder, f)), fixed = NAMES.music[n], places = stageOf.get(n) ?? [], first = places.filter(p => p[1] === 0).map(p => p[0]), other = places.filter(p => p[1] > 0).map(p => p[0]);
    const name = first.length ? `Music: ${first.join(' and ')}` : fixed ? `Music: ${fixed.name}` : other.length ? `Music: listed with ${[...new Set(other)].join(' and ')} (track ${n})` : `Music: track ${n}`;
    write({ folder: `music.${String(n).padStart(2, '0')}`, entry: `mk3:music:${n}`, name, file: 'audio.ogg', data, seconds: oggSeconds(data), kind: 'music', category: 'music', order: 'music', basis: 'music track of the CD image', note: `CD track ${n} as the file ${f}, copied without any change. ${first.length ? 'The stage table of the program (0xc7d50) names this track first for the stage.' : fixed ? `${fixed.basis}.` : other.length ? 'The stage table lists it as second or third track of the stage; we found no code that plays it.' : 'We did not find where the program plays it.'} Nobody has listened to it.`,
      source: { source_file: `IMAGE/${f}`, cd_track: n }, status: { samples: 'proven', name: first.length || fixed ? 'proven' : other.length ? 'estimated' : 'unknown' }, tags: ['audio', 'music'] });
  }
  return { sounds, missing, loose, stored: versions.size, tracks: tracks.length, bytesUsed };
}
module.exports = { splitWaves, samplesOf, oggSeconds, voiceFinder, soundFinder, writeSounds, slug };
