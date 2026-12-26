'use strict';
/** The MK2 readers on made-up data; no game files are needed. */
const test = require('node:test'), assert = require('node:assert/strict');
const { parseStream } = require('./mk2-game.cjs');
const { partsOf, partsAfterLoop } = require('./mk2-fighters.cjs');
const { parseSong, playSong, toMidi } = require('./mk2-music.cjs');
const { decodeSample } = require('./mk2-sounds.cjs');
const { pcmWav, render, RATE } = require('./dls-synth.cjs');
const { readRecorded, isBlank, coloursOf, FACTS: MK1_FACTS } = require('./mk2-leftover.cjs');
const { gapsOf } = require('./mk2-screens.cjs');
const { cameraOf, cycled, stepAt, pieceAt } = require('./mk2-stages.cjs');
const { groupFor } = require('./mk2-bridge-export.cjs');
const { spriteExport, timedEvents, VOICES_FROM } = require('./mk2-sprite-export.cjs');
const { playScene } = require('./mk2-scenes.cjs'), { joinParts } = require('./mk1-bridge.cjs');
const LIB = require('./mk2-library.json'), NAMES = require('./mk2-sound-names.json');

/** A reader over a list of `[value]` words of 4 bytes; values from 1000 on are pictures, `{to: n}` points at word n. */
const readerOf = (words, fighter = 0) => {
  const at = o => words[(o - 100) / 4], value = w => (w && typeof w === 'object' ? 100 + 4 * w.to : w);
  return { fighter, u32: o => { const w = at(o); return w === undefined ? null : value(w); }, pointer: o => { const w = at(o); return typeof w === 'object' || w >= 1000; }, frameParts: v => (v >= 1000 ? [v] : null), u16: o => value(at(o)) & 0xffff, i16: o => value(at(o)) };
};
const pictures = part => part.events.filter(e => e.kind === 'frame').map(e => e.frameTargetWatcomOffset);

test('a stream ends at its end mark, and the next part follows it', () => {
  const reader = readerOf([1000, 1001, 0, 1002, 0]), parts = partsOf(reader, 100, new Set());
  assert.deepEqual(parts.map(pictures), [[1000, 1001], [1002]]);
  assert.deepEqual(partsOf(reader, 100, new Set([112])).map(pictures), [[1000, 1001]], 'a place that something points at starts a new stream');
});
test('a jump back is a loop, and what lies behind it is the ending', () => {
  const reader = readerOf([1000, 1001, 1, { to: 0 }, 0, 1002, 0]), parts = partsOf(reader, 100, new Set());
  assert.equal(parts[0].termination, 'LOOP');
  assert.equal(parts[0].loopTargetWatcomOffset, 100);
  assert.deepEqual(partsAfterLoop(reader, parts, new Set()).map(pictures), [[1002]]);
});
test('data that is not a stream gives null', () => assert.equal(parseStream(readerOf([77, 1000, 0]), 100), null));

/** One song with the given tracks (byte lists). */
function songFile(tracks, { ticks = 96, tempo = 120 } = {}) {
  const starts = []; let at = 3; for (const t of tracks) { starts.push(at); at += t.length; }
  const word = n => [n & 255, n >> 8];
  return Buffer.from([1, ...word(at), ...tracks.flat(), ...word(at + 2), ticks, tempo, tracks.length, ...starts.flatMap(word)]);
}
test('a song gives notes in seconds, and a loop only when all tracks share it', () => {
  const a = [0, 0x80, 0, 0x92, 5, 0, 0x9c, 0, 60, 100, 96, 0x99, 96, 0x98], b = [0, 0x89, 0, 0x9c, 48, 36, 90, 48, 0x90, 36, 96, 0x98];
  const song = parseSong(songFile([a, b])), played = playSong(song);
  assert.deepEqual(played.notes.map(n => [n.channel, n.note, n.start, n.end]), [[0, 60, 0, 0.5], [9, 36, 0.25, 0.5]]);
  assert.deepEqual(played.loop, { start: 0, end: 1 });
  assert.equal(playSong(parseSong(songFile([a, [0, 0x89, 48, 36, 90, 48, 0x91]]))).loop !== null, true, 'a track that just ends does not spoil the loop');
  assert.equal(playSong(parseSong(songFile([a, [96, 0x9c, 96, 0x98]]))).loop, null);
  const midi = toMidi(song);
  assert.equal(midi.toString('latin1', 0, 4), 'MThd');
  assert.deepEqual([midi.readUInt16BE(8), midi.readUInt16BE(10), midi.readUInt16BE(12)], [1, 3, 96]);
});
test('songs with unknown commands or left-over bytes are refused', () => {
  assert.throws(() => parseSong(songFile([[0, 0xa5, 0, 0x91]])), /unknown music command/);
  assert.throws(() => parseSong(songFile([[0, 0x91, 0, 0]])), /does not end/);
});
test('sound samples are signed in the game and unsigned in the WAV', () => {
  const head = Buffer.alloc(32); head.writeUInt32LE(32, 0); head.writeUInt32LE(3, 4); head.writeUInt16LE(11025, 16);
  const s = decodeSample(Buffer.concat([head, Buffer.from([0, 127, 128])]));
  assert.deepEqual([s.rate, s.samples, ...s.wav.subarray(44, 47)], [11025, 3, 128, 255, 0]);
  assert.throws(() => decodeSample(Buffer.alloc(40)), /not a sound file/);
  assert.equal(pcmWav(Buffer.alloc(4), { rate: 22050, channels: 2, bits: 16 }).readUInt32LE(28), 88200);
});
test('the synthesizer plays a note at its pitch and stops after it', () => {
  const n = 100, pcm = Float32Array.from({ length: n + 1 }, (_, i) => Math.sin(2 * Math.PI * i / n)), wave = { rate: RATE, pcm, length: n, sample: { unity: 60, fine: 0, gain: 0, loop: { start: 0, length: n } } };
  const set = { instruments: [{ bank: 0, program: 0, regions: [{ low: 0, high: 127, group: 0, sample: null, wave: 0, art: null }], art: [] }], wave: () => wave };
  const out = render(set, { notes: [{ channel: 0, note: 72, velocity: 127, start: 0, end: 0.1 }], changes: [] }, 0.2);
  let crossings = 0; for (let i = 1; i < 0.09 * RATE; i++) if (out[2 * i - 2] < 0 && out[2 * i] >= 0) crossings++;
  assert.ok(Math.abs(crossings - 0.09 * RATE / 50) <= 2, 'an octave up is twice as fast');
  assert.equal(out[2 * Math.floor(0.15 * RATE)], 0);
});

const literal = v => { const b = Buffer.alloc(4 + ((v.length + 3) & ~3)); b.writeUInt32LE(v.length << 2, 0); Buffer.from(v).copy(b, 4); return b; };
test('recorded pictures have to fill the file without a hole', () => {
  // a row of two pixels, then a row that skips two
  const row = literal([5, 6]), empty = Buffer.from([2 * 2 + 1, 0, 0, 0]), bytes = Buffer.concat([row, empty, row]);
  const list = [{ name: 'A', at: 0, size: [2, 2] }, { name: 'B', at: 12, size: [2, 1] }], [a, b] = readRecorded(bytes, list);
  assert.deepEqual([[...a.opaqueMask], a.used, b.used], [[1, 1, 0, 0], 12, 8]);
  assert.throws(() => readRecorded(bytes, [list[0], { ...list[1], at: 16 }]), /B at 16 does not fit/);
});
test('a file of empty pictures is only accepted when every row skips its whole width', () => {
  const rows = (...widths) => Buffer.concat(widths.map(w => Buffer.from([2 * w + 1, 0, 0, 0])));
  assert.ok(isBlank(rows(5, 5, 7), [[5, 2], [7, 1]]));
  assert.ok(!isBlank(rows(5, 6, 7), [[5, 2], [7, 1]]) && !isBlank(rows(5, 5), [[5, 2], [7, 1]]));
});
test('the pictures left over from MK1 have a name, a size and colours of their own', () => {
  assert.equal(MK1_FACTS.pictures.length, 51);
  assert.equal(new Set(MK1_FACTS.pictures.map(p => p.name)).size, 51);
  for (const p of MK1_FACTS.pictures) assert.ok(MK1_FACTS.files[p.file] && MK1_FACTS.colours[p.colours], p.name);
  assert.deepEqual(coloursOf('x', '7c00001f').colours, [[255, 4, 4], [4, 4, 255]]);
});
test('only full rectangles count as gaps of a screen', () => {
  const w = 80, h = 50, rgba = Buffer.alloc(w * h * 4, 255), clear = (x, y) => { rgba[(y * w + x) * 4 + 3] = 0; };
  for (let y = 5; y < 40; y++) for (let x = 3; x < 35; x++) clear(x, y);
  for (let y = 5; y < 40; y++) for (let x = 40; x < 75; x++) if (x + y > 50) clear(x, y);
  assert.deepEqual(gapsOf(rgba, w, h), [[3, 5, 32, 35]]);
});
test('layers scroll at their own speed, colours turn, and pictures keep their waits', () => {
  assert.equal(cameraOf({ starts: [100, 40], start: 100, speed: [1, 0.5] }, 1, 121), 50);
  const table = { colours: [0, 1, 2, 3, 4] };
  assert.deepEqual(cycled(table, { first: 1, count: 3, ticks: 6, forward: true }, 6).colours, [0, 2, 3, 1, 4]);
  assert.deepEqual(cycled(table, { first: 1, count: 3, ticks: 6, forward: false }, 6).colours, [0, 3, 1, 2, 4]);
  assert.deepEqual([0, 3, 4, 9, 10].map(t => stepAt([['a', 4], ['b', 6]], t)), ['a', 'a', 'b', 'b', 'a']);
});
test('every fighter has a group of its own, and names are not used twice', () => {
  const ids = LIB.fighters.map(f => f.id);
  assert.equal(new Set(ids).size, 17);
  for (const id of ids) assert.equal(groupFor(`mk2:${id}`, null, LIB.fighters).group.id, `mk2-${id}`);
  assert.equal(groupFor('mk2:stage:pit', null, LIB.fighters).group.id, 'mk2-stages');
  assert.equal(groupFor('mk2:sound:gong', 'effect', LIB.fighters).group.name, 'Sound effects');
  const files = Object.keys(NAMES.sounds);
  assert.equal(new Set(files).size, files.length);
});
test('a moving piece is placed by the corner of its first picture, and its object point then stays', () => {
  const a = { width: 40, height: 60, x: 20, y: 30 }, b = { width: 30, height: 50, x: 12, y: 25 };
  assert.deepEqual([a, b].map(s => pieceAt({ frames: [[], [a], [b]] }, s, 100, 10)), [{ x: 100, y: 10 }, { x: 108, y: 15 }]);
  assert.deepEqual([a, b].map(s => pieceAt({ frames: [[a], [b]], flipX: true }, s, 100, 10)), [{ x: 100, y: 10 }, { x: 102, y: 15 }]);
});
/** Parts for a scene: every number is a picture. */
const partsFor = lists => { const words = lists.flatMap(l => [...l, 0]); return partsOf(readerOf(words), 100, new Set()); };

test('a second object is drawn with the body from the moment it appears until its own pictures end', () => {
  const body = partsFor([[1000, 1001], [1002, 1003], [1004, 1005]]), head = partsFor([[2000, 2001, 2002]]);
  const steps = playScene(body, head, [['body part', 3], ['with', 0], ['pair', 5]]).steps;
  assert.deepEqual(steps.map(s => s.ticks), [3, 3, 5, 5, 5]);
  assert.deepEqual(steps.map(s => !!s.second), [false, false, true, true, true], 'no head before the mask is off, and one in every picture after it');
});
test('a scene that asks for a part that is not there is refused', () => {
  const body = partsFor([[1000]]), head = partsFor([[2000]]);
  assert.throws(() => playScene(body, head, [['with', 3]]), /only 1/);
  assert.throws(() => playScene(body, head, [['wait', 3]]), /no|before/);
  assert.throws(() => playScene(body, head, [['dance', 3]]), /unknown/);
});
test('hidden fighters have no victim of a finishing move, and slots that nothing starts are left out', () => {
  const rules = JSON.stringify(LIB);
  assert.ok(rules.includes('"needs":"victim"') && rules.includes('"unused":true'));
});
test('command 0x95 bends the pitch and 0x9b sets left and right, as the MIDI driver of the game sends them', () => {
  // one track: note, bend 80, pan 34, end
  const track = [0, 0x81, 0, 60, 100, 0, 0x95, 80, 0, 0x9b, 34, 4, 0x91], at = 3 + track.length;
  const song = parseSong(Buffer.from([1, at, 0, ...track, at + 2, 0, 24, 120, 1, 3, 0]));
  assert.deepEqual(song.tracks[0].events.slice(1).map(e => [e.type, e.control, e.value]), [['bend', undefined, 80], ['control', 10, 34]]);
  assert.ok(toMidi(song).includes(Buffer.from([0xe1, 0, 80])) && toMidi(song).includes(Buffer.from([0xb1, 10, 34])));
});
test('every sound name says how sure it is, and a proven one says when the game plays it', () => {
  for (const [file, n] of Object.entries(NAMES.sounds)) {
    assert.ok(['proven', 'estimated'].includes(n.status), file);
    if (n.status === 'proven') assert.ok(n.when, file);
  }
});

test('a short back layer is carried on to both sides, mirrored or repeated, and the layers of the game stay as they are', () => {
  const { widened } = require('./mk2-stages.cjs');
  const block = (x, width, flipX = false) => ({ x, y: 0, flipX, picture: { width, height: 8 } });
  const stage = { y: 0, starts: [10], order: [{ kind: 'list', list: 7, camera: 0 }], layers: [{ name: 'sky', list: 7, x: 10, y: 0, blocks: [block(0, 20), block(20, 10)] }] };
  const covered = s => { const seen = new Set(); s.layers.forEach(l => l.blocks.forEach(b => { for (let x = 0; x < b.picture.width; x++) seen.add(b.x + l.x - 10 + x); })); return seen; };
  const wide = widened(stage, -50, 90, { 7: true }), seen = covered(wide);
  for (let x = -50; x < 90; x++) assert.ok(seen.has(x), `nothing at ${x}`);
  assert.equal(wide.layers[0], stage.layers[0]);
  const added = wide.layers[1].blocks.map(b => [b.x - 10, b.picture.width, b.flipX]);
  assert.ok(added.some(b => b.join() === '30,10,true') && added.some(b => b.join() === '40,20,true') && added.some(b => b.join() === '60,20,false'));
  const plain = widened(stage, 0, 60, { 7: { strip: 10, plain: true } }).layers[1].blocks;
  assert.deepEqual(plain.map(b => [b.x - 10, b.flipX]), [[30, false], [40, false], [50, false]]);
  assert.equal(widened(stage, 0, 30, { 7: true }).layers.length, 1);
});

test('a floor row that is shifted goes on with the row that follows it in the file', () => {
  const { floorPicture } = require('./mk2-stages.cjs');
  const bytes = Buffer.concat([Buffer.alloc(896, 1), Buffer.alloc(896, 2)]);
  const { left, picture } = floorPicture({ files: { 0: { bytes } } }, { file: 0, at: 0, rows: 2 }, 0x120 - 0x70), at = (x, y) => picture.indices[y * picture.width + x];
  assert.deepEqual([left, picture.width, at(895, 0), at(896, 0), at(0, 1), at(1, 1)], [0, 897, 1, 2, 1, 2]);
});
test('an event starts with a part, before or after it, with a long wait, or at the end', () => {
  const steps = [4, 4, 30, 5, 5].map(ticks => ({ ticks })), spans = [{ first_frame: 0 }, { first_frame: 3 }], cries = { hurt: ['0x23', '0x26', '0x29', '0x2c'] };
  const at = (list, voice = 0) => timedEvents(list, { spans, steps, cries, voice }).map(e => [e.tick, e.sound]);
  assert.deepEqual(at([{ name: 'a', sound: '0x00' }, { name: 'b', part: 2 }, { name: 'c', part: 2, before: 26 }, { name: 'd', part: 2, after: 3 }, { name: 'e', end: true }, { name: 'f', hold: 20 }]), [[0, '0'], [38, undefined], [12, undefined], [41, undefined], [48, undefined], [18, undefined]]);
  assert.deepEqual([0, 1, 2, 3].map(v => at([{ name: 'cry', cry: 'hurt' }], v)[0][1]), ['35', '38', '41', '44'], 'each voice has a cry of its own');
  assert.deepEqual(at([{ name: 'call', voice: '0x1b' }])[0][1], String(VOICES_FROM + 0x1b));
  assert.throws(() => at([{ name: 'x', part: 3 }]), /no part 3/);
  assert.throws(() => at([{ name: 'x', hold: 90 }]), /no wait of 90/);
});
test('player 2 has colours of its own only where the program has a second table', () => {
  const AT = { coloursOne: 0x100, coloursTwo: 0x200 }, table = at => (at >= 0x200 && at < 0x300 && at !== 0x204 ? 9000 + at : at >= 0x100 && at < 0x200 ? 5000 + at : at === 0x204 ? 5000 + 0x104 : 1);
  const s = spriteExport({ game: { AT, u32: table, sprites: new Map(), pointers: new Map() }, lib: LIB, writeBundle() {}, classify() {}, shown: new Set() });
  assert.deepEqual([0, 1, 12].map(s.hasSecond), [true, false, false], 'the same table twice is no second set');
  assert.equal(s.fighterColours(0, 1).at, 9000 + 0x200);
  assert.equal(s.fighterColours(1, 1).at, s.fighterColours(1).at);
});
test('player 2 stands behind player 1 in the group of the fighter, and fragments come last', () => {
  const order = ['kitana', 'kitana-p2', 'kitana-fan', 'kitana-severed-head-p2', 'kitana-fragments', 'kitana-p2-fragments'].map(id => groupFor(`mk2:${id}`, null, LIB.fighters));
  assert.ok(order.every(o => o.group.id === 'mk2-kitana'));
  assert.deepEqual(order.map(o => o.order), order.map(o => o.order).sort((a, b) => a - b));
  assert.equal(groupFor('mk2:floating-monk', null, LIB.fighters).group.name, 'Stage people');
});
test('flips and attacks in the air are followed by the landing, and every follow-up exists', () => {
  for (const slot of [7, 8, 29, 30, 31]) assert.equal(LIB.moves[slot].next, '6-2');
  assert.equal(LIB.moves[6].split[1].title, 'Landing');
  for (const m of Object.values(LIB.moves)) for (const e of m.events ?? []) assert.ok(!e.cry || LIB.cries[e.cry]);
});
