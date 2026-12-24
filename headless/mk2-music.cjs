'use strict';
/**
 * The music files of MK2 (.MID, .AWE, .GVS, .LAP, .SBL): one song per file, one variant per sound card. They are not standard MIDI
 * files. Byte 0 is 1, the word at 1 points at a list of songs, and a song is: ticks per beat, beats a minute, number of tracks,
 * one word per track. A track is a row of (delay, command); a delay is a MIDI variable-length number. What each command does is
 * read from GMI.BIN, the driver that turns them into MIDI messages: 0x95 is sent as pitch bend (0xE0) and 0x9B as pan (controller 10).
 */
const NONE = [], ONE = 1;
const ARGS = { 0x90: ONE, 0x91: 0, 0x92: ONE, 0x93: ONE, 0x95: ONE, 0x96: ONE, 0x97: ONE, 0x98: 0, 0x99: 0, 0x9b: ONE, 0x9c: 0, 0x9d: 2 };

/** `{ticksPerBeat, tempo, tracks: [{channel, events, length, loopStart, loops}]}`; events are `{tick, type, ...}`. Throws on anything unknown. */
function parseSong(bytes) {
  const list = bytes.readUInt16LE(1);
  if (bytes[0] !== 1 || list + 2 > bytes.length) throw new Error('not a song file');
  const at = bytes.readUInt16LE(list), count = bytes[at + 2], starts = Array.from({ length: count }, (_, i) => bytes.readUInt16LE(at + 3 + 2 * i));
  if (at + 3 + 2 * count !== bytes.length) throw new Error('the song list does not end at the end of the file');
  return { ticksPerBeat: bytes[at], tempo: bytes[at + 1], tracks: starts.map((from, i) => parseTrack(bytes, from, starts[i + 1] ?? list)) };
}

function parseTrack(bytes, from, to) {
  const events = [];
  let at = from, tick = 0, channel = 0, loopStart = null, loops = false, ended = false;
  while (at < to && !ended) {
    let delay = 0, b;
    do { b = bytes[at++]; delay = delay * 128 + (b & 127); } while (b & 128);
    tick += delay;
    const code = bytes[at++];
    if (code < 0x80) { events.push({ tick, type: 'note', note: code, velocity: bytes[at++] }); continue; }
    if (code < 0x90) { channel = code & 15; continue; }
    const size = ARGS[code];
    if (size === undefined) throw new Error(`unknown music command 0x${code.toString(16)} at ${at - 1}`);
    const [a, c] = size ? bytes.subarray(at, at + size) : NONE;
    at += size;
    if (code === 0x90) events.push({ tick, type: 'off', note: a });
    else if (code === 0x99) events.push({ tick, type: 'last-off' });
    else if (code === 0x92) events.push({ tick, type: 'program', value: a });
    else if (code === 0x93) events.push({ tick, type: 'tempo', value: a });
    else if (code === 0x95) events.push({ tick, type: 'bend', value: a });
    else if (code === 0x96) events.push({ tick, type: 'control', control: 7, value: a });
    else if (code === 0x97) events.push({ tick, type: 'fm-only', value: a });
    else if (code === 0x9b) events.push({ tick, type: 'control', control: 10, value: a });
    else if (code === 0x9d) events.push({ tick, type: 'control', control: a, value: c });
    else if (code === 0x9c) loopStart = tick;
    else { ended = true; loops = code === 0x98; }
  }
  if (!ended || at !== to) throw new Error(`the track at ${from} does not end where the next one starts`);
  return { channel, events, length: tick, loopStart, loops };
}

/** The song as plain events in seconds, each note with its length: `{notes, changes, seconds, loop}`. A loop is given when every looping track agrees. */
function playSong(song) {
  const tempos = [{ tick: 0, value: song.tempo }, ...song.tracks.flatMap(t => t.events.filter(e => e.type === 'tempo'))].sort((a, b) => a.tick - b.tick);
  const secondsAt = tick => { let s = 0; tempos.forEach((t, i) => { const end = Math.min(tick, tempos[i + 1]?.tick ?? Infinity); if (end > t.tick) s += (end - t.tick) * 60 / t.value / song.ticksPerBeat; }); return s; };
  const notes = [], changes = [];
  song.tracks.forEach(track => {
    const open = [];
    const close = (n, tick) => { n.end = secondsAt(tick); open.splice(open.indexOf(n), 1); };
    for (const e of track.events) {
      if (e.type === 'note') { const n = { channel: track.channel, note: e.note, velocity: e.velocity, start: secondsAt(e.tick), end: null }; open.push(n); notes.push(n); }
      else if (e.type === 'last-off') { if (open.length) close(open.at(-1), e.tick); }
      else if (e.type === 'off') { const n = open.find(x => x.note === e.note); if (n) close(n, e.tick); }
      else if (e.type !== 'tempo' && e.type !== 'fm-only') changes.push({ ...e, channel: track.channel, time: secondsAt(e.tick) });
    }
    [...open].forEach(n => close(n, track.length));
  });
  const length = Math.max(...song.tracks.map(t => t.length)), looping = song.tracks.filter(t => t.loops && t.loopStart !== null);
  const from = looping[0]?.loopStart, agree = looping.length > 0 && looping.every(t => t.length === length && t.loopStart === from);
  return { notes: notes.sort((a, b) => a.start - b.start), changes: changes.sort((a, b) => a.time - b.time), seconds: secondsAt(length), loop: agree ? { start: secondsAt(from), end: secondsAt(length) } : null };
}

/** The same song as a standard MIDI file (format 1), so that any MIDI player can open it. */
function toMidi(song) {
  const vlq = n => { const out = [n & 127]; while ((n >>= 7)) out.unshift((n & 127) | 128); return out; };
  const chunk = (id, body) => { const head = Buffer.alloc(8); head.write(id, 'latin1'); head.writeUInt32BE(body.length, 4); return Buffer.concat([head, body]); };
  const track = list => { let last = 0; const out = []; for (const [tick, ...bytes] of list) { out.push(...vlq(tick - last), ...bytes); last = tick; } return chunk('MTrk', Buffer.from([...out, 0, 0xff, 0x2f, 0])); };
  const tempo = (tick, v) => { const us = Math.round(60e6 / v); return [tick, 0xff, 0x51, 3, us >> 16, (us >> 8) & 255, us & 255]; };
  const header = Buffer.alloc(6);
  header.writeUInt16BE(1, 0); header.writeUInt16BE(song.tracks.length + 1, 2); header.writeUInt16BE(song.ticksPerBeat, 4);
  const conductor = track([tempo(0, song.tempo), ...song.tracks.flatMap(t => t.events.filter(e => e.type === 'tempo').map(e => tempo(e.tick, e.value))).sort((a, b) => a[0] - b[0])]);
  return Buffer.concat([chunk('MThd', header), conductor, ...song.tracks.map(t => {
    const open = [], c = t.channel;
    return track(t.events.flatMap(e => {
      if (e.type === 'note') { open.push(e.note); return [[e.tick, 0x90 | c, e.note, e.velocity]]; }
      if (e.type === 'last-off') { const n = open.pop(); return n === undefined ? [] : [[e.tick, 0x80 | c, n, 64]]; }
      if (e.type === 'off') { const i = open.indexOf(e.note); if (i >= 0) open.splice(i, 1); return [[e.tick, 0x80 | c, e.note, 64]]; }
      if (e.type === 'program') return [[e.tick, 0xc0 | c, e.value]];
      if (e.type === 'control') return [[e.tick, 0xb0 | c, e.control, e.value]];
      return e.type === 'bend' ? [[e.tick, 0xe0 | c, 0, e.value]] : [];
    }).concat(open.map(n => [t.length, 0x80 | c, n, 64])));
  })]);
}
module.exports = { parseSong, playSong, toMidi };
