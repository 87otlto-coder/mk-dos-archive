'use strict';
/**
 * The ten songs inside ADLIB.DRV and ROLAND.DRV of MK1. MK1.EXE never names these two files. A song is a tempo byte and one word per
 * track; a track is a list of patterns that ends with 0. In a pattern a byte below 0x80 is a note, from 0xe0 on a length (0xe0 = one step)
 * and in between a command. The words behind `commands` are the routines of the driver itself, so a driver that differs is refused.
 *
 * On every call the driver adds the tempo to a byte and moves on one step when that overflows. It never sets a timer, so the number of calls
 * a second had to come from its caller. CALLS is our estimate for the AdLib version: see TEMPO.
 */
const CALLS = 50.2, STEPS_PER_BEAT = 4, DRUMS = 9, MAX_STEPS = 20000, LISTEN = 3000;
const TEMPO = 'song 0 laid over the same tune in 012.WAV gives 50.2, song 1 over 006.WAV gives 52.5';
const DRIVERS = {
  adlib: { songs: 0x1235, tracks: 7, commands: 0xb2, routines: { 0x96c: 'rest', 0x9b5: 'tie', 0x84c: 'next', 0x9bf: 'end', 0x861: 'transpose', 0x868: 'transposeAll', 0x86f: 'instrument', 0x91b: 'velocity', 0x840: 'jump', 0x836: 'tempo', 0x82f: 'detune', 0x825: 'fade' } },
  roland: { songs: 0x8ee, tracks: 8, commands: 0x96, routines: { 0x43b: 'rest', 0x486: 'tie', 0x39e: 'next', 0x490: 'end', 0x3b2: 'transpose', 0x3b8: 'transposeAll', 0x3be: 'channel', 0x3c4: 'instrument', 0x3da: 'velocity', 0x3e2: 'volume', 0x3fd: 'bend', 0x392: 'jump', 0x388: 'tempo', 0x37e: 'fade' } },
};
const PLAIN = new Set(['rest', 'tie', 'next', 'end', 'jump']);
/** The sounds the Roland driver puts on patch 0 to 7, and the General MIDI program (from 0) we play instead. The choice is ours: estimated. */
const PATCHES = [['Echo Pan', 102], ['Elec Bass 2', 34], ['BottleBlow', 76], ['Timpani', 47], ['Atmosphere', 99], ['Syn Brass2', 63], ['Panpipes', 75], ['Syn Bass 4', 39]];
/** The patches set the bend range to 12 half tones; General MIDI has 2. */
const BEND = 6, VOLUME = 0x46, OCTAVE = 12;

/** Plays song `index` the way the driver does, one step at a time. A track without a note repeats on its own, so it does not count for the loop. Notes are `{track, channel, note, velocity, program, start, end}` in steps. */
function readSong(data, kind, index, silent = null) {
  const d = DRIVERS[kind], u16 = at => data.readUInt16LE(at), names = [];
  for (let i = 0; d.routines[u16(d.commands + 2 * i)]; i++) names.push(d.routines[u16(d.commands + 2 * i)]);
  if (names.length < Object.keys(d.routines).length) throw new Error(`not the known ${kind} driver`);
  const at = d.songs + index * (1 + 2 * d.tracks), song = { index, tempo: data[at], notes: [], changes: [], steps: 0, loop: null };
  let all = 0, ended = false;
  const tracks = Array.from({ length: d.tracks }, (_, i) => { const list = u16(at + 1 + 2 * i); return { i, list, pos: list, p: u16(list), wait: 1, length: 0, transpose: 0, channel: i + 1, velocity: 0x7f, instrument: null, bend: 0, open: null }; });
  const close = (t, step) => { if (t.open) { t.open.end = step; t.open = null; } };
  const run = (t, step) => {
    for (let guard = 0; guard < 1000; guard++) {
      if (t.p >= data.length) throw new Error('a track leaves the file');
      const b = data[t.p++];
      if (b >= 0xe0) { t.length = b - 0xdf; continue; }
      if (b < 0x80) { close(t, step); t.open = { track: t.i, channel: t.channel, raw: b, note: b + all + t.transpose, velocity: t.velocity & 0x7f, instrument: t.instrument, start: step, end: null }; song.notes.push(t.open); t.wait = t.length; return; }
      const name = names[b - 0x80];
      if (!name) throw new Error(`unknown music command 0x${b.toString(16)} at 0x${(t.p - 1).toString(16)}`);
      if (name === 'rest' || name === 'tie') { if (name === 'rest') close(t, step); t.wait = t.length; return; }
      if (name === 'end') { ended = true; return; }
      if (name === 'next') { t.pos += 2; if (!u16(t.pos)) t.pos = t.list; t.p = u16(t.pos); continue; }
      if (name === 'jump') { t.list = t.pos = u16(t.p); t.p = u16(t.pos); continue; }
      const signed = data.readInt8(t.p), value = data[t.p++];
      if (name === 'tempo' || name === 'fade') throw new Error(`the ${name} command is not used by any known song`);
      if (name === 'transposeAll') all = signed;
      else if (name === 'transpose') t.transpose = signed;
      else { t[name] = value; if (name === 'instrument' || name === 'bend' || name === 'volume') song.changes.push({ step, track: t.i, channel: t.channel, type: name, value: name === 'bend' ? signed : value }); }
    }
    throw new Error('a track never reaches a note');
  };
  const seen = new Map();
  for (let step = 0; ; step++) {
    if (step > MAX_STEPS) throw new Error('the song does not come round');
    const state = JSON.stringify([all, tracks.map(({ open, ...t }) => (silent?.has(t.i) ? null : t))]);
    if (!silent && step === LISTEN) { const heard = new Set(song.notes.map(n => n.track)); return readSong(data, kind, index, new Set(tracks.map(t => t.i).filter(i => !heard.has(i)))); }
    if (silent && seen.has(state)) { song.loop = { start: seen.get(state), end: step }; song.steps = step; break; }
    seen.set(state, step);
    for (const t of tracks) { if (--t.wait <= 0) run(t, step); if (ended) break; }
    if (ended) { song.steps = step; break; }
  }
  tracks.forEach(t => close(t, song.steps));
  song.notes = song.notes.filter(n => n.end > n.start);
  return song;
}
const readSongs = (data, kind) => Array.from({ length: 10 }, (_, i) => readSong(data, kind, i));

/**
 * How many melody notes of the Roland version the AdLib version has too: same start, same end, and OCTAVE half tones lower. A track that
 * only one version has is left out, and so are the drums, which the two write down in different ways.
 */
function compareVersions(adlib, roland) {
  const key = n => `${n.track} ${n.start} ${n.end} `, low = new Set(adlib.notes.map(n => key(n) + n.note)), melody = roland.notes.filter(n => n.channel !== DRUMS);
  return { total: melody.length, same: melody.filter(n => low.has(key(n) + (n.note - OCTAVE))).length };
}

const stepsPerSecond = (adlib, calls = CALLS) => adlib.tempo * calls / 256;
/** The song in seconds for the synthesizer. The loop is the part that repeats when every track is taken together. */
function playSong(song, rate) {
  const s = step => step / rate, channels = [...new Set(song.notes.map(n => n.channel))];
  return { seconds: s(song.steps), loop: song.loop && { start: s(song.loop.start), end: s(song.loop.end) },
    notes: song.notes.map(n => ({ channel: n.channel, note: n.note, velocity: n.velocity, start: s(n.start), end: s(n.end) })).sort((a, b) => a.start - b.start),
    changes: [...channels.map(channel => ({ time: 0, channel, type: 'control', control: 7, value: VOLUME })), ...song.changes.filter(c => c.type === 'instrument').map(c => ({ time: s(c.step), channel: c.channel, type: 'program', value: PATCHES[c.value]?.[1] ?? 0 })),
      ...song.changes.filter(c => c.type === 'bend').map(c => ({ time: s(c.step), channel: c.channel, type: 'bend', value: 64 + BEND * c.value })), ...song.changes.filter(c => c.type === 'volume').map(c => ({ time: s(c.step), channel: c.channel, type: 'control', control: 7, value: c.value & 0x7f }))].sort((a, b) => a.time - b.time) };
}

/** A standard MIDI file (format 1) with one track per track of the driver, General MIDI programs and the estimated tempo. */
function toMidi(song, rate) {
  const vlq = n => { const out = [n & 127]; while ((n >>= 7)) out.unshift((n & 127) | 128); return out; };
  const chunk = (id, body) => { const head = Buffer.alloc(8); head.write(id, 'latin1'); head.writeUInt32BE(body.length, 4); return Buffer.concat([head, Buffer.from(body)]); };
  const track = (list, end) => { let last = 0; const out = []; for (const [tick, , bytes] of [...list].sort((a, b) => a[0] - b[0] || a[1] - b[1])) { out.push(...vlq(tick - last), ...bytes); last = tick; } return chunk('MTrk', [...out, ...vlq(Math.max(0, end - last)), 0xff, 0x2f, 0]); };
  const us = Math.round(STEPS_PER_BEAT * 1e6 / rate), ids = [...new Set(song.notes.map(n => n.track))].sort((a, b) => a - b), head = Buffer.alloc(6);
  head.writeUInt16BE(1, 0); head.writeUInt16BE(ids.length + 1, 2); head.writeUInt16BE(STEPS_PER_BEAT, 4);
  return Buffer.concat([chunk('MThd', head), track([[0, 0, [0xff, 0x51, 3, us >> 16, (us >> 8) & 255, us & 255]]], song.steps), ...ids.map(id => {
    const notes = song.notes.filter(n => n.track === id);
    return track([[0, 0, [0xb0 | notes[0].channel, 7, VOLUME]],
      ...song.changes.filter(c => c.track === id).map(c => [c.step, 1, c.type === 'instrument' ? [0xc0 | c.channel, PATCHES[c.value]?.[1] ?? 0] : c.type === 'bend' ? [0xe0 | c.channel, 0, 64 + BEND * c.value] : [0xb0 | c.channel, 7, c.value & 0x7f]]),
      ...notes.flatMap(n => [[n.start, 2, [0x90 | n.channel, n.note, n.velocity]], [n.end, 0, [0x80 | n.channel, n.note, 64]]])], song.steps);
  })]);
}

module.exports = { CALLS, TEMPO, DRUMS, PATCHES, DRIVERS, readSong, readSongs, compareVersions, stepsPerSecond, playSong, toMidi };
