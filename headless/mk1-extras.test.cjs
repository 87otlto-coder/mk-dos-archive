'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { BLOCK, unpack, readBank, toWav } = require('./mk1-samples.cjs');
const { DRIVERS, PATCHES, DRUMS, readSong, compareVersions, playSong, toMidi } = require('./mk1-driver-songs.cjs');
const { extraAudioText, copiesText, FACTS } = require('./mk1-extra-audio.cjs');
const LIB = require('./mk1-bridge-library.json');

test('4 bit sound follows its steps, and the level byte in front of every block is no sound data', () => {
  // level 128, a level byte, then +1 -1 and +5 (which makes the steps larger), +1 at the larger step
  assert.deepEqual([...unpack(Buffer.from([128, 128, 0x19, 0x51]), 1).pcm], [129, 128, 133, 136]);
  const long = Buffer.alloc(2 + BLOCK + 1, 0);
  long[0] = 100; long[1] = 100; long[1 + BLOCK] = 0x77;                                  // 0x77 would be two large steps
  const { pcm, clipped } = unpack(long, 1);
  assert.equal(pcm.length, 2 * BLOCK);
  assert.ok(pcm.every(v => v === 100), 'the stray byte moved the level');
  assert.equal(clipped, 0);
});
test('a sound bank is read from its places, and no byte is left over', () => {
  const file = Buffer.from([131, 0, 10, 20, 30, 131, 1, 128, 128, 0x10]), [a, b] = readBank(file, [0, 5]);
  assert.deepEqual([a.rate, a.kind, [...a.pcm], a.bytes], [8000, '8 bit', [10, 20, 30], 5]);
  assert.deepEqual([[...b.pcm], b.offset], [[129, 129], 5]);
  assert.equal(toWav(a).readUInt32LE(24), 8000);
  assert.throws(() => readBank(file, [1, 5]), /places/);
  assert.throws(() => readBank(Buffer.from([131, 9, 1, 2]), [0]), /unknown kind/);
});

/** A made-up driver with one song. Every track is a list of patterns; a pattern is a row of bytes, commands by name. */
function driver(kind, tempo, tracks) {
  const d = DRIVERS[kind], file = Buffer.alloc(0x3000), names = Object.values(d.routines), code = n => 0x80 + names.indexOf(n);
  Object.keys(d.routines).forEach((at, i) => file.writeUInt16LE(Number(at), d.commands + 2 * i));
  file[d.songs] = tempo;
  let at = 0x2800;
  const put = bytes => { const start = at; bytes.forEach(b => { file[at++] = typeof b === 'string' ? code(b) : b & 255; }); return start; };
  const silent = [[0xff, 'rest', 'next']];
  for (let i = 0; i < d.tracks; i++) { const patterns = (tracks[i] ?? silent).map(put), list = at; patterns.forEach(p => { file.writeUInt16LE(p, at); at += 2; }); at += 2; file.writeUInt16LE(list, d.songs + 1 + 2 * i); }
  return file;
}
test('a driver song is played step by step until it comes round', () => {
  // track 0: two patterns of 4 steps; track 1: one pattern of 2 steps, so it repeats inside the song. The silent tracks repeat after 32 steps and do not count.
  const song = readSong(driver('roland', 32, [[['transposeAll', -24, 'instrument', 5, 'velocity', 100, 0xe1, 84, 86, 'next'], [0xe0, 88, 'tie', 'rest', 90, 'next']], [['transpose', 12, 0xe0, 60, 'rest', 'next']]]), 'roland', 0);
  assert.deepEqual(song.notes.filter(n => n.track === 0).slice(0, 4).map(n => [n.start, n.end, n.note]), [[0, 2, 60], [2, 4, 62], [4, 6, 64], [7, 8, 66]]);
  assert.deepEqual(song.notes.filter(n => n.track === 1).slice(0, 2).map(n => [n.start, n.end, n.note, n.channel]), [[0, 1, 48, 2], [2, 3, 48, 2]]);
  assert.equal(song.loop.end - song.loop.start, 8);
  assert.ok(song.notes.every(n => n.end > n.start && n.end <= song.steps), 'a note is stuck');
});
test('the end command of one track stops the whole song', () => {
  const song = readSong(driver('roland', 32, [[[0xe3, 60, 'end']], [[0xe7, 72, 'next']]]), 'roland', 0);
  assert.deepEqual([song.loop, song.steps, song.notes.map(n => n.end)], [null, 4, [4, 4]]);
});
test('the two versions are compared by their melody, an octave apart', () => {
  const tracks = shift => [[[0xe0, 60 + shift, 64 + shift, 'next']]], high = readSong(driver('roland', 32, tracks(12)), 'roland', 0);
  assert.deepEqual(compareVersions(readSong(driver('adlib', 40, tracks(0)), 'adlib', 0), high), { total: high.notes.length, same: high.notes.length });
  assert.equal(compareVersions(readSong(driver('adlib', 40, tracks(1)), 'adlib', 0), high).same, 0);
});
test('a driver that is not the known one is refused', () => {
  assert.throws(() => readSong(Buffer.alloc(0x3000), 'adlib', 0), /not the known/);
});
test('a driver song becomes seconds and a MIDI file, with our instruments in place of the Roland ones', () => {
  const song = readSong(driver('roland', 32, [[['instrument', 5, 'bend', 255, 0xe1, 60, 62, 'end']]]), 'roland', 0), played = playSong(song, 4), midi = toMidi(song, 4);
  assert.deepEqual(played.notes.map(n => [n.start, n.end]), [[0, 0.5], [0.5, 1]]);
  assert.equal(played.changes.find(c => c.type === 'program').value, PATCHES[5][1]);
  assert.equal(played.changes.find(c => c.type === 'bend').value, 58);
  assert.equal(midi.toString('latin1', 0, 4), 'MThd');
  assert.ok(midi.includes(Buffer.from([0xff, 0x51, 3, 0x0f, 0x42, 0x40])), 'one beat of four steps at 4 steps a second is one second');
  const count = code => { let n = 0; for (let i = 22; i < midi.length - 1; i++) if (midi[i] === (code | song.notes[0].channel) && [60, 62].includes(midi[i + 1])) n++; return n; };
  assert.deepEqual([count(0x90), count(0x80)], [2, 2]);
  assert.equal(DRUMS, 9);
});

test('every sound of the bank is a copy with a match and a label, or is exported', () => {
  const list = FACTS.samples.sounds, copies = list.filter(s => s.wav);
  assert.deepEqual([list.length, copies.length], [53, 51]);
  for (const s of copies) assert.ok(s.match > 0.4 && ['proven', 'estimated'].includes(s.status), `sound at ${s.at}`);
  assert.ok(copies.filter(s => s.status === 'proven').every(s => s.match >= 0.7));
});
test('all music that MK1.EXE has a file for says where it plays and how sure that is', () => {
  const codes = Array.from({ length: LIB.musicCodes[1] }, (_, i) => (i + 1).toString(16).toUpperCase().padStart(3, '0')).filter(c => c !== '015');
  assert.deepEqual(Object.keys(FACTS.music).sort(), codes.sort());
  for (const m of Object.values(FACTS.music)) assert.ok(m.where && ['proven', 'estimated'].includes(m.status));
});
test('the coverage report lists copies apart from the assets', () => {
  const report = { bank: { bytes: 9, sounds: [{ number: 0, at: 0, kind: '8 bit', seconds: 1, wav: '0E0', match: 0.8, status: 'proven' }, { number: 1, at: 5, kind: '8 bit', seconds: 1 }] }, songs: { reason: 'left out' } };
  assert.match(extraAudioText(report), /1 are copies.*1 proven, 0 estimated/);
  assert.match(copiesText(report), /none, exported/);
  assert.match(extraAudioText({ bank: null, songs: null }), /not in the game folder/);
});
