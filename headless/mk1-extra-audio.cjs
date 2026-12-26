'use strict';
/**
 * MK1 sounds and music that MK1.EXE does not use: the bank SAMPLES.DAT and the ten songs inside the drivers ADLIB.DRV and ROLAND.DRV.
 * The bank only gives assets for sounds that are not already in the game as WAV files; the copies are listed in the coverage report.
 * A song is a list of notes for a sound card, so what can be heard here is our own rendering, never a recording of the game.
 */
const fs = require('node:fs'), path = require('node:path');
const { sha } = require('./bundle-writer.cjs');
const { readBank, toWav: bankWav } = require('./mk1-samples.cjs');
const SONGS = require('./mk1-driver-songs.cjs');
const { RATE, render, toWav } = require('./dls-synth.cjs');
const FACTS = require('./mk1-leftovers.json');

const two = n => String(n).padStart(2, '0');

async function writeExtraAudio({ game, bundles, origin, classify, wanted, set }, facts = FACTS) {
  const find = name => game.listing.find(f => path.posix.basename(f.path).toUpperCase() === name)?.path, sounds = [], report = { bank: null, songs: null };
  const write = ({ folder, entry, name, label, note, source, wav, seconds, kind, loop = null, status, tags, category, basis, files = [] }) => {
    if (!wanted(entry)) return;
    const dir = path.join(bundles, folder);
    fs.mkdirSync(dir);
    for (const [file, data] of [['audio.wav', wav], ...files]) { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), data); }
    classify(entry, category, basis, null, false);
    fs.writeFileSync(path.join(dir, 'sound.json'), JSON.stringify({ schema: 'soundbundle/1', id: entry, name, label, note, source: origin({ catalog_entry: entry, part: 'audio', ...source }),
      audio: { file: 'audio.wav', sha256: sha(wav), bytes: wav.length, seconds: Math.round(seconds * 1000) / 1000, kind, voice: null }, loop, status, tags }, null, 2));
    sounds.push({ folder, name, file: source.source_file, seconds, music: kind === 'music', named: false, listed: false });
  };

  const bankAt = find('SAMPLES.DAT');
  if (bankAt) {
    const bytes = await game.read(bankAt);
    if (sha(bytes) !== facts.samples.sha256) report.bank = { file: bankAt, bytes: bytes.length, reason: 'another version of the file, whose sounds are at other places' };
    else {
      const read = readBank(bytes, facts.samples.sounds.map(s => s.at));
      report.bank = { file: bankAt, bytes: bytes.length, sounds: read.map((s, i) => ({ number: i, at: s.offset, bytes: s.bytes, kind: s.kind, rate: s.rate, seconds: Math.round(s.seconds * 100) / 100, clipped: s.clipped, ...facts.samples.sounds[i] })) };
      read.forEach((s, i) => {
        if (facts.samples.sounds[i].wav) return;
        write({ folder: `sound.samples-${two(i)}`, entry: `mk1:sound:samples-${two(i)}`, name: `Unlisted sound ${two(i)} (SAMPLES.DAT)`, label: 'decoded', wav: bankWav(s), seconds: s.seconds, kind: 'effect', category: 'sound-effect', basis: 'position in SAMPLES.DAT',
          note: `Sound ${i} of the ${read.length} in ${bankAt}, unpacked from ${s.kind} at ${s.rate} Hz. MK1.EXE never names that file. The other sounds in it are also in the game as WAV files; this one matches none of them, so its purpose is unknown and it only has a number. How it is unpacked is proven by the other sounds. Nobody has listened to it to name it.`,
          source: { source_file: bankAt, source_sha256: facts.samples.sha256, offset: s.offset, bytes: s.bytes, sound_code: null, called_by: [] }, status: { samples: 'proven', name: 'unknown' }, tags: ['audio', 'unlisted'] });
      });
    }
  }

  const at = { adlib: find('ADLIB.DRV'), roland: find('ROLAND.DRV') };
  if (at.adlib && at.roland) {
    const data = { adlib: await game.read(at.adlib), roland: await game.read(at.roland) };
    if (sha(data.adlib) !== facts.drivers.adlib || sha(data.roland) !== facts.drivers.roland) report.songs = { reason: 'another version of the drivers' };
    else if (!set) report.songs = { reason: 'left out with --no-music' };
    else {
      const adlib = SONGS.readSongs(data.adlib, 'adlib'), roland = SONGS.readSongs(data.roland, 'roland');
      report.songs = roland.map((song, i) => {
        const same = SONGS.compareVersions(adlib[i], song), rate = SONGS.stepsPerSecond(adlib[i]), played = SONGS.playSong(song, rate), wav = toWav(render(set.sounds, played, played.loop ? played.loop.end : played.seconds + 2)), frames = (wav.length - 44) / 4;
        const used = [...new Set(song.notes.filter(n => n.channel !== SONGS.DRUMS && n.instrument !== null).map(n => n.instrument))].sort((a, b) => a - b);
        write({ folder: `music.driver-song-${i}`, entry: `mk1:music:driver-song-${i}`, name: `Music: driver song ${i} (our rendering)`, label: 'rendered', wav, seconds: frames / RATE, kind: 'music', category: 'music', basis: 'song list inside ADLIB.DRV and ROLAND.DRV',
          loop: played.loop && { sample_rate: RATE, record: { loop: { enabled: true, start_sample: Math.round(played.loop.start * RATE), end_sample: frames, source: 'engine-loop-marker' } } },
          note: `This is not a recording and not the original sound. The notes come from song ${i} inside ${at.roland}, the Roland MT-32 driver, and were played by our own small synthesizer with the sound set ${set.name}. MK1.EXE does not name this driver or ADLIB.DRV: they are left over from another edition, so this version of the game cannot play the song. `
            + `The notes, their lengths, their loudness and the order are proven. ${same.same === same.total ? `The AdLib driver holds the same melody notes (${same.total} of ${same.total}, written one octave lower); only the drums differ.` : `The AdLib driver holds ${same.same} of the ${same.total} melody notes.`} `
            + `The speed is estimated: no driver sets a timer, so ${SONGS.CALLS} calls a second is our figure (${SONGS.TEMPO}). The instruments are estimated: ${used.map(p => `${SONGS.PATCHES[p][0]} became General MIDI program ${SONGS.PATCHES[p][1] + 1}`).join(', ')}.${facts.songs[i] ? ` ${facts.songs[i]}` : ''} `
            + `A standard MIDI file made from the notes and both untouched driver files are in this folder. The song has no name in the files, and nobody has listened to it to check.`,
          source: { source_file: at.roland, source_sha256: facts.drivers.roland, song: i, tempo_byte: song.tempo, steps: song.steps, played_with: set.name, sound_set_sha256: set.sha, versions: [at.roland, at.adlib], sound_code: null, called_by: [] },
          status: { notes: 'proven', timing: 'estimated', instruments: 'estimated', samples: 'estimated', name: 'unknown' }, tags: ['audio', 'music', 'rendered', 'unlisted'],
          files: [['song.mid', SONGS.toMidi(song, rate)], ['original/ROLAND.DRV', data.roland], ['original/ADLIB.DRV', data.adlib]] });
        return { song: i, notes: song.notes.length, seconds: Math.round(played.seconds * 10) / 10, loops: !!played.loop, same };
      });
    }
  }
  return { sounds, report };
}

/** The lines about these files in COVERAGE.md. */
function extraAudioText({ bank, songs }) {
  const out = [];
  if (!bank) out.push('- SAMPLES.DAT was not in the game folder.');
  else if (!bank.sounds) out.push(`- SAMPLES.DAT (${bank.bytes} bytes) was not read: ${bank.reason}.`);
  else {
    const copies = bank.sounds.filter(s => s.wav), sure = copies.filter(s => s.status === 'proven').length;
    out.push(`- SAMPLES.DAT (${bank.bytes} bytes) is read completely: ${bank.sounds.length} sounds that MK1.EXE never names. ${copies.length} are copies of WAV files of the game (${sure} proven, ${copies.length - sure} estimated) and are listed below, not counted as extra sounds. ${bank.sounds.length - copies.length} match nothing and are assets of their own with an unknown purpose.`);
  }
  out.push(Array.isArray(songs) ? `- ADLIB.DRV and ROLAND.DRV hold ${songs.length} songs as notes. MK1.EXE names neither file. The notes are proven; the speed, the instruments and the sound are our rendering.` : `- The songs in ADLIB.DRV and ROLAND.DRV were not read: ${songs?.reason ?? 'the files were not in the game folder'}.`);
  return out.join('\n');
}
function copiesText({ bank }, facts = FACTS) {
  if (!bank?.sounds) return '';
  return `\n## Copies in SAMPLES.DAT\n\nThe match is the ${facts.samples.match}. The copies run about 3% slower or faster than the WAV files and are packed, so none is identical byte for byte.\n\n| Sound | Place | Packed as | Seconds | WAV file | Match | Certainty |\n|---|---|---|---|---|---|---|\n`
    + bank.sounds.map(s => `| ${two(s.number)} | ${s.at} | ${s.kind} | ${s.seconds} | ${s.wav ? `${s.wav}${s.or ? ` (or ${s.or.join(', ')}, which sound alike)` : ''}` : 'none, exported'} | ${s.match ?? '-'} | ${s.status ?? 'unknown'}${s.note ? `: ${s.note}` : ''} |`).join('\n') + '\n';
}
module.exports = { writeExtraAudio, extraAudioText, copiesText, FACTS };
