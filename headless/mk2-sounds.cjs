'use strict';
/**
 * The MK2 sounds and songs as `soundbundle/1` folders. Sound files are 8-bit samples with a 32-byte header. Songs are lists of notes for
 * a sound card, so what can be heard here is our own rendering, never a recording of the game.
 */
const fs = require('node:fs'), path = require('node:path');
const { sha, slug } = require('./bundle-writer.cjs');
const { parseSong, playSong, toMidi } = require('./mk2-music.cjs');
const { RATE, render, toWav, pcmWav } = require('./dls-synth.cjs');
const NAMES = require('./mk2-sound-names.json');
const EFFECTS = 0x803be, VOICES = 0x644eb, VOICE_COUNT = 86;
const KINDS = { announcer: 'Announcer', speech: 'Speech', 'shao-kahn': 'Shao Kahn', kintaro: 'Kintaro', voice: 'Voice', effect: 'Sound' };
const CARDS = { mid: 'General MIDI', awe: 'Sound Blaster AWE32', gvs: 'Gravis UltraSound', lap: 'Roland LAPC-1', sbl: 'Sound Blaster FM' };

/** Header: 32 (its own size), length of the data, zeros, sample rate at 16. The samples are signed; WAV wants them unsigned. */
function decodeSample(bytes) {
  const from = bytes.readUInt32LE(0), rate = bytes.readUInt16LE(16);
  if (from !== 32 || rate < 4000 || rate > 48000) throw new Error('not a sound file');
  const data = Buffer.from(bytes.subarray(from));
  for (let i = 0; i < data.length; i++) data[i] ^= 0x80;
  return { rate, samples: data.length, stated: bytes.readUInt32LE(4), wav: pcmWav(data, { rate, channels: 1, bits: 8 }) };
}

/** File name of every sound number and voice number of the program. */
function soundLists(game) {
  const text = (at, max = 32) => { let s = ''; for (; s.length < max && game.image[at]; at++) s += String.fromCharCode(game.image[at]); return s.trim(); };
  return { effects: Array.from({ length: 256 }, (_, i) => text(EFFECTS + 16 * i, 8)), voices: Array.from({ length: VOICE_COUNT }, (_, i) => text(game.u32(VOICES + 4 * i))) };
}
const known = file => { const found = Object.entries(NAMES.sounds).find(([, l]) => l[file]); return found ? { kind: found[0], name: `${KINDS[found[0]]}: ${found[1][file]}` } : { kind: 'effect', name: `Sound ${file}` }; };
const entryOf = file => `mk2:sound:${slug(file)}`;

/** Looks up a sound number of an animation stream. Numbers above 255 only occur in streams and were not worked out. */
const soundFinder = game => { const { effects } = soundLists(game); return code => (code < 256 && effects[code] ? { name: known(effects[code]).name, entry: entryOf(effects[code]) } : null); };

function writeSounds({ game, bundles, origin, classify, set }) {
  const { effects, voices } = soundLists(game), sounds = [], numbers = (list, name) => list.flatMap((n, i) => (n === name ? [i] : []));
  const write = ({ folder, entry, name, note, source, wav, seconds, kind, loop = null, status, tags, category, basis, order, files = [] }) => {
    const dir = path.join(bundles, folder);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'audio.wav'), wav);
    for (const [file, data] of files) { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), data); }
    classify(entry, category, basis, order);
    fs.writeFileSync(path.join(dir, 'sound.json'), JSON.stringify({ schema: 'soundbundle/1', id: entry, name, label: status.samples === 'proven' ? 'decoded' : 'rendered', note, source: origin({ catalog_entry: entry, part: 'audio', ...source }),
      audio: { file: 'audio.wav', sha256: sha(wav), bytes: wav.length, seconds: Math.round(seconds * 1000) / 1000, kind, voice: null }, loop, status, tags }, null, 2));
    sounds.push({ folder, name, file: source.source_file, seconds, music: kind === 'music', named: status.name === 'estimated', listed: source.listed !== false });
  };
  for (const f of game.listing.filter(x => /^fx\/.*\.u8$/i.test(x.path)).sort((a, b) => a.path.localeCompare(b.path))) {
    const file = path.posix.basename(f.path).replace(/\.u8$/i, '').toUpperCase(), bytes = game.read(f.path), s = decodeSample(bytes), who = known(file), e = numbers(effects, file), v = numbers(voices, file), listed = e.length + v.length > 0;
    write({ folder: `sound.${slug(file)}`, entry: entryOf(file), name: who.name, wav: s.wav, seconds: s.samples / s.rate, kind: 'effect', category: 'sound-effect', basis: 'file name and sound lists of MK2.EXE', order: who.kind,
      note: `Decoded from ${f.path}: signed 8-bit samples at ${s.rate} Hz, written as a WAV file without any other change. ${listed ? `The program lists it as ${[e.length && `sound ${e.join(', ')}`, v.length && `voice ${v.join(', ')}`].filter(Boolean).join(' and ')}.` : 'The program does not list this file, so the game may never play it.'} The English name is our reading of the file name; it was not checked by ear.`,
      source: { source_file: f.path, source_sha256: sha(bytes), sound_numbers: e, voice_numbers: v, listed }, status: { samples: 'proven', name: / Sound | sound [A-Z]|^Sound: Sound/.test(who.name) ? 'unknown' : 'estimated' }, tags: ['audio', who.kind] });
  }
  const songs = new Map();
  for (const f of game.listing.filter(x => /^sound\/.*\.(mid|awe|gvs|lap|sbl)$/i.test(x.path))) { const [name, card] = path.posix.basename(f.path).toLowerCase().split('.'); if (f.size) songs.set(name, { ...songs.get(name), [card]: f.path }); }
  const skipped = [];
  for (const [id, cards] of [...songs].sort()) {
    const bytes = cards.mid && game.read(cards.mid), song = bytes && parseSong(bytes);
    for (const p of Object.values(cards)) parseSong(game.read(p));                       // every version has to be readable
    if (!song || !set) { skipped.push({ file: cards.mid ?? id, reason: song ? 'no General MIDI sound set was given to play it with' : 'no General MIDI version' }); continue; }
    const played = playSong(song), seconds = played.loop ? played.loop.end : played.seconds + 2, wav = toWav(render(set.sounds, played, seconds)), frames = (wav.length - 44) / 4, name = NAMES.songs[id.toUpperCase()] ?? `Song ${id.toUpperCase()}`;
    const loop = played.loop && { sample_rate: RATE, record: { loop: { enabled: true, start_sample: Math.round(played.loop.start * RATE), end_sample: frames, source: 'engine-loop-marker' } } };
    write({ folder: `music.${slug(id)}`, entry: `mk2:music:${slug(id)}`, name: `Music: ${name}`, wav, seconds: frames / RATE, kind: 'music', loop, category: 'music', basis: 'music file of the game', order: 'music',
      note: `This is not a recording of the game. The notes, timing, loudness and instruments numbers come from ${cards.mid}, the ${CARDS.mid} version of the song, and were played by our own small synthesizer with the sound set ${set.name}. A real sound card of the time sounds different, and reverb and chorus are left out. ${loop ? 'The loop comes from the marks in the file.' : 'The file has no loop that all its tracks share.'} The untouched original files for ${Object.keys(cards).map(c => CARDS[c]).join(', ')} and a standard MIDI file made from the notes are in this folder. The name is our reading of the file name, and nobody has listened to it to check.`,
      source: { source_file: cards.mid, source_sha256: sha(bytes), device_version: CARDS.mid, played_with: set.name, sound_set_sha256: set.sha, versions: Object.values(cards) }, status: { notes: 'proven', samples: 'estimated', name: /^Song /.test(name) ? 'unknown' : 'estimated' }, tags: ['audio', 'music', 'rendered'],
      files: [['song.mid', toMidi(song)], ...Object.values(cards).map(p => [`original/${path.posix.basename(p)}`, game.read(p)])] });
  }
  return { sounds, skipped, songs: songs.size };
}
module.exports = { decodeSample, soundLists, soundFinder, writeSounds };
