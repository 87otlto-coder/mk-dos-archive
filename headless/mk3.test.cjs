'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { readContainer, readFighter, unpackPicture } = require('./mk3-files.cjs');
const { OFFSETS, readIff, readMovie, readRecord, readRuns, recordOffsets } = require('./mk3-data.cjs');

const u16 = (...v) => { const b = Buffer.alloc(2 * v.length); v.forEach((x, i) => b.writeInt16LE((x << 16) >> 16, 2 * i)); return b; };
const u32 = (...v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeUInt32LE(x >>> 0, 4 * i)); return b; };
const be32 = v => { const b = Buffer.alloc(4); b.writeUInt32BE(v); return b; };
const label = (s, n) => Buffer.from(s.padEnd(n, '\0'), 'latin1');

/** An MFIL file from [tag, name, data]. */
function container(list) {
  const parts = [], entries = [];
  let at = 12;
  const chunk = (tag, name, data) => {
    const sum = data.reduce((n, v) => n + v, 0), size = data.length;
    parts.push(label(tag, 4), u16(0), label(name, 10), u32(size, size, 0, sum), data);
    entries.push(Buffer.concat([label(tag, 4), u16(0), label(name, 10), u32(at, size, 0, sum)]));
    at += 32 + size;
  };
  for (const c of list) chunk(...c);
  const directory = at;
  chunk('CDIR', '', Buffer.concat(entries));
  return Buffer.concat([label('MFIL', 4), u16(list.length, 0), u32(directory), ...parts]);
}
/** Packs bits, highest bit of each little-endian dword first. */
function bits(text) {
  const s = text.replace(/ /g, ''), out = Buffer.alloc(4 * Math.ceil(s.length / 32));
  [...s].forEach((c, i) => { if (c === '1') out[(i >> 5) * 4 + 3 - ((i & 31) >> 3)] |= 128 >> (i & 7); });
  return out;
}
// one row: skip 1, two colours 5 and 6 (the second as "one more"), then the end of the row
const PICTURE = bits('0 00001 10 0010 00101 1 0 1  0 00000 0');

test('a container is checked against its directory and checksums', () => {
  const file = container([['ATHD', 'A', Buffer.from([1, 2])]]);
  assert.deepEqual(readContainer(file).chunks.map(c => [c.tag, c.name, c.size]), [['ATHD', 'A', 2]]);
  const bad = Buffer.from(file);
  bad[44] += 1;
  assert.throws(() => readContainer(bad), /checksum/);
});
test('a packed picture gives colours and transparent pixels', () => {
  const p = unpackPicture({ data: PICTURE, plain: 6, width: 4, height: 1, type: 0 });
  assert.deepEqual([...p.indices], [0, 5, 6, 0]);
  assert.deepEqual([...p.opaqueMask], [0, 1, 1, 0]);
  assert.throws(() => unpackPicture({ data: PICTURE, plain: 6, width: 2, height: 1, type: 0 }), /too wide/);
});
test('a fighter file links its table to pictures', () => {
  const header = Buffer.concat([u16(4, 1, -3, -9), u32(0, 6, 0, 0, 1, PICTURE.length), u16(0, 1)]);
  const words = u32(4, 0, 0), kinds = Buffer.from([1, 2, 0]);
  const f = readFighter(container([['FHDS', 'FrmHdrs0', header], ['FDAT', 'FrDt0000', PICTURE],
    ['ATAB', 'Anitab1', words], ['ATAB', 'Anitab2', words], ['ATYP', 'Atabtyp2', kinds]]));
  assert.deepEqual(f.table, [{ kind: 'pointer', value: 4 }, { kind: 'frame', value: 0 }, { kind: 'number', value: 0 }]);
  assert.deepEqual([f.frames[0].x, f.frames[0].y], [-3, -9]);
});

test('record offsets end at the size of the file', () => {
  const image = Buffer.alloc(OFFSETS + 12);
  u32(0, 5, 9).copy(image, OFFSETS);
  assert.deepEqual(recordOffsets(image, 9), [0, 5, 9]);
  assert.throws(() => recordOffsets(image, 7), /does not fit/);
});
const iff = (type, head, body) => {
  const chunk = (name, data) => Buffer.concat([label(name, 4), be32(data.length), data, Buffer.alloc(data.length & 1)]);
  const inner = Buffer.concat([label(type, 4), chunk('BMHD', head), chunk('CMAP', Buffer.from([0, 0, 0, 9, 8, 7])), chunk('BODY', body)]);
  return Buffer.concat([label('FORM', 4), be32(inner.length), inner]);
};
const bmhd = (w, h, planes, packed) => { const b = Buffer.alloc(20); b.writeUInt16BE(w, 0); b.writeUInt16BE(h, 2); b[8] = planes; b[10] = packed; return b; };
test('IFF pictures: bytes without row padding, planes in whole bytes', () => {
  const p = readIff(iff('PBM ', bmhd(3, 2, 8, 1), Buffer.from([254, 1, 2, 4, 5, 6])));
  assert.deepEqual([...p.indices], [1, 1, 1, 4, 5, 6]);
  assert.deepEqual([...p.palette.subarray(3, 6)], [9, 8, 7]);
  const q = readIff(iff('ILBM', bmhd(3, 1, 2, 0), Buffer.from([0b10100000, 0b01100000])));
  assert.deepEqual([...q.indices], [1, 2, 3]);
});
test('run pictures start each row at its first opaque column', () => {
  const runs = Buffer.concat([u16(1), Buffer.from([7]), u16(-1, 1), Buffer.from([8]), u16(0)]);
  const data = Buffer.concat([u16(5, 2), Buffer.alloc(16), u32(runs.length), Buffer.alloc(768), runs, u32(-1, 1), u32(0, 0)]);
  const p = readRecord(data);
  assert.equal(p.kind, 'runs');
  assert.deepEqual([...p.indices], [0, 0, 0, 0, 0, 0, 7, 0, 8, 0]);
  assert.equal(readRuns(data).used, runs.length);
});
test('a movie repeats earlier bytes and changes only its window', () => {
  const block = Buffer.from([0x40 | 0x3e, 3, 4, 0x80 | 0x7f, 1, 0, 0x20, 0]);       // 3 4, three bytes from 2 back, the last byte
  const data = Buffer.concat([u16(1, 3, 2), Buffer.alloc(768), u16(0), u16(0), u32(6), Buffer.from([1, 1, 1, 1, 1, 1]), u16(3), u32(1, 3, block.length), block]);
  const m = readMovie(data);
  assert.equal(m.frames.length, 1);
  assert.deepEqual([...m.closing], [1, 4, 3, 1, 1, 1]);
});

// ---- animations, stages, sounds and the page, all on made-up data ----------------------------------------------------------------------
{
  const { slotsOf, partsOf, playParts, drawSteps } = require('./mk3-animations.cjs');
  const { drawLayout, layout, stepsOf } = require('./mk3-stages.cjs'), { splitWaves, samplesOf, oggSeconds } = require('./mk3-sounds.cjs'), { groupFor } = require('./mk3-bridge-export.cjs'), { FAMILIES, familyOf, moveFacts, groundOf, fighterPlaces } = require('./mk3-moves.cjs'), LIB = require('./mk3-library.json'), { clothes } = require('./mk3-game.cjs'), { checkSecondColours } = require('./mk3-sprite-export.cjs');
  const n = value => ({ kind: 'number', value }), p = entry => ({ kind: 'pointer', value: entry * 4 }), f = value => ({ kind: 'frame', value }), move = (x, y) => n(((y << 16) | (x & 0xffff)) >> 0);

  test('an animation table gives its starts, pieces, loop and places', () => {
    const table = [p(4), n(0), p(10), n(0), f(1), f(2), n(1), p(4), n(0), n(0), f(3), n(4), move(10, -100), f(4), n(2), n(3), n(10), f(5), n(0), f(6), n(0)];
    assert.deepEqual(slotsOf(table).slice(0, 3), [4, null, 10]);
    const walk = partsOf(table, 4, 10).parts, one = playParts(table, walk, { waits: [6] });
    assert.deepEqual(one.steps.map(s => [s.main, s.ticks]), [[1, 6], [2, 6]]);
    assert.deepEqual(one.loop, { start: 0 });
    const jump = partsOf(table, 10, table.length).parts, two = playParts(table, jump, { waits: [3, 2] });
    assert.equal(jump.length, 2);
    assert.deepEqual(two.steps.map(s => [s.main, s.x, s.y, s.flipped, s.ticks]), [[3, 0, 0, false, 3], [4, 8, -78, false, 3], [5, 0, -78, true, 3], [6, 0, -78, true, 2]]);
    assert.equal(two.loop, null);
  });

  test('a jump for one fighter is only followed for that fighter', () => {
    const table = [p(1), f(1), n(8), n(14), p(6), f(2), f(3), n(0)];
    assert.deepEqual(partsOf(table, 1, 8, 14).parts[0].ops.map(o => o.frame), [1, 3]);
    assert.deepEqual(partsOf(table, 1, 8, 7).parts[0].ops.map(o => o.frame), [1, 2, 3]);
  });

  test('pictures are placed by the object position, also when mirrored', () => {
    const dot = { width: 2, height: 1, x: 1, y: -3, rgba: Buffer.from([9, 0, 0, 255, 0, 9, 0, 255]) }, step = { main: 0, second: null, x: 0, y: 0, flipped: false, upsideDown: false };
    const c = drawSteps([step, { ...step, flipped: true }], () => dot);
    assert.deepEqual([c.width, c.height, c.anchor], [6, 4, [3, 3]]);
    assert.equal(c.images[0][4 * 4], 9);
    assert.equal(c.images[1][0 * 4 + 1], 9);
  });

  test('a stage is drawn from the back to the front with its scroll speeds', () => {
    const picture = (width, height, v) => ({ width, height, indices: Buffer.alloc(width * height, v) }), records = [picture(400, 4, 1), picture(20, 2, 2), picture(320, 10, 3)], palette = Buffer.from([0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0]);
    const stage = { floor: 0, at: [-10, 6], layers: [[1, 200, 30, 0], [2, 0, 0, 0]] }, items = layout(stage, i => records[i], 10);
    assert.deepEqual(items.map(i => i.number), [2, 1, 0]);
    assert.equal(items[1].x, 25);
    const out = drawLayout(items, i => records[i], palette, { width: 320, height: 10 }), at = (x, y) => out[(y * 320 + x) * 4];
    assert.deepEqual([at(0, 0), at(25, 4), at(24, 4), at(100, 7)], [3, 2, 3, 1]);
    assert.deepEqual(stepsOf({ frames: [5, 6], ticks: 3, rest: 2 }), [[0, 3], [1, 3], [0, 6]]);
  });

  test('samples are matched to their numbers and lengths are read', () => {
    const wave = size => { const b = Buffer.alloc(44 + size); b.write('RIFF', 0); b.writeUInt32LE(36 + size, 4); b.writeUInt32LE(11025, 24); b.writeUInt32LE(11025, 28); b.writeUInt32LE(size, 40); return b; }, data = Buffer.concat([wave(11025), wave(10)]);
    assert.deepEqual(splitWaves(data).map(w => [w.at, w.rate, w.wave.length]), [[0, 11025, 11069], [11069, 11025, 54]]);
    const chunks = [{ tag: 'SSMP', name: 'XSmp', size: 4, data: Buffer.from([7, 0, 9, 0]) }, { tag: 'SPEC', name: 'Xpec', size: data.length, data }];
    assert.deepEqual([...samplesOf(chunks).keys()], [7, 9]);
    assert.throws(() => samplesOf([{ ...chunks[0], size: 6 }, chunks[1]]), /2 samples for 3 numbers/);
    const ogg = Buffer.alloc(80); ogg.write('OggS', 0); ogg.write('\x01vorbis', 28, 'latin1'); ogg.writeUInt32LE(100, 40); ogg.write('OggS', 60); ogg.writeBigInt64LE(250n, 66);
    assert.equal(oggSeconds(ogg), 2.5);
  });

  test('the second colours go into the bank of the first ones, whatever their record says', () => {
    const list = [{ name: 'A', bank: 0, start: 0, count: 32 }, { name: 'B', bank: 2, start: 0, count: 32 }];
    assert.deepEqual(clothes(list, false), list[0]);
    assert.deepEqual(clothes(list, true), { name: 'B', bank: 0, start: 0, count: 32 });
    assert.equal(list[1].bank, 2);
  });

  test('an export stops at a second set of colours that is black or not filled', () => {
    const first = { pixels: 1000, dark: 150, unknown: 0 };
    assert.doesNotThrow(() => checkSecondColours('Made-up', first, { pixels: 900, dark: 200, unknown: 0 }));
    assert.throws(() => checkSecondColours('Made-up', first, { pixels: 900, dark: 900, unknown: 0 }), /player 2: 100% of the pixels are black/);
    assert.throws(() => checkSecondColours('Made-up', first, { pixels: 900, dark: 200, unknown: 600 }), /67% of the pixels are without a colour/);
  });

  test('assets are put into groups', () => {
    assert.equal(groupFor('mk3:kano-p2').group.id, 'mk3-kano');
    assert.equal(groupFor('mk3:stage:bank').group.name, 'Stages');
    assert.equal(groupFor('mk3:music:5', 'music').group.name, 'Music');
    assert.equal(groupFor('mk3:words').order, 400);
  });

  test('a move gets its family from the library, its title or its number', () => {
    assert.equal(familyOf(8, 'Uppercut'), 'Punches');
    assert.equal(familyOf(88, 'Fatality 2: giant boot'), 'Win and fatality');
    assert.equal(familyOf(40, 'Thrown by Jax'), 'Thrown and held');
    assert.equal(familyOf(4, 'Grab and punch', 'Block and throw'), 'Block and throw');
    assert.equal(familyOf(90, 'Something new'), 'Special moves');
    assert.throws(() => familyOf(4, 'Grab', 'Grabs'), /no family is called Grabs/);
    assert.deepEqual([0, 1, 8].map(slot => moveFacts({ slot, title: '', loops: slot < 2 }).action), ['idle', 'walk', undefined]);
    assert.equal(moveFacts({ slot: 0, title: '', loops: false, rest: -1 }).action, undefined);
    for (const list of [LIB.common, ...Object.values(LIB.own)]) for (const [slot, plan] of Object.entries(list)) if (plan && plan.title) assert.ok(FAMILIES.includes(familyOf(Number(slot), plan.title, plan.family)));
  });

  test('fighters start at the sides of the view, on the ground line of the stage', () => {
    const game = { u32: at => (at === 0xd1c60 + 8 ? 0x5000 : assert.fail()), u16: at => ({ 0x5002: 0, 0x5004: 247, [0x4b443 + 6]: 144 })[at] };
    assert.deepEqual(fighterPlaces(game, 2, -100).map(p => [p.who, p.position, p.facing]), [['Player 1', [177, 193], 'right'], ['Player 2', [342, 193], 'left']]);
    assert.equal(groundOf(game, 3), 112);
  });
}

const { partsOf, playParts, drawSteps } = require('./mk3-animations.cjs'), { bloodPlaces, wearerOfChange } = require('./mk3-game.cjs');
test('a second object is placed away from the fighter, hidden and taken away', () => {
  const frame = value => ({ kind: 'frame', value }), number = value => ({ kind: 'number', value });
  const table = [frame(0), number(12), frame(9), number(6), number(16), frame(1), number(6), number(8), frame(1), number(6), number(9), number(12), frame(9), frame(1), number(6), number(6), frame(0), number(0)];
  const { steps } = playParts(table, partsOf(table, 0, table.length, 0).parts, { waits: [2] });
  assert.deepEqual(steps.map(s => [s.main, s.second, s.sx ?? 0, s.sy ?? 0]), [[0, null, 0, 0], [1, 9, 23, 37], [1, null, 0, 0], [1, 9, 0, 0], [0, null, 0, 0]]);
  const picture = { width: 1, height: 1, x: 0, y: 0, rgba: Buffer.from([1, 2, 3, 255]) }, drawn = drawSteps([steps[1]], () => picture);
  assert.deepEqual([drawn.width, drawn.height], [24, 38]);
});

test('blood goes to the places of both players and a change swaps the clothes with its last picture', () => {
  assert.deepEqual(bloodPlaces({ at: 0x100, bank: 4, start: 0, count: 4 }).map(b => [b.bank, b.start, b.count, b.at]), [[4, 8, 4, 0x100], [4, 12, 4, 0x100]]);
  assert.deepEqual([0, 1, 2, 3].map(place => wearerOfChange(place, 5)), [12, 12, 12, 5]);
});

const { carryOn, sceneOf, layout, drawLayout, darken, STAGES } = require('./mk3-stages.cjs');
const strip = (width, height, value, mask) => ({ width, height, indices: Buffer.from(Array.from({ length: width * height }, (_, i) => value(i % width))), ...(mask ? { opaqueMask: Array.from({ length: width * height }, (_, i) => mask(i % width)) } : {}) });
test('a layer that is too short is carried on with mirrored ends, and a single thing is not', () => {
  const records = [strip(10, 1, x => x + 1), strip(2, 1, () => 50)], stage = { carry: { 0: [3, 2, 1, 0] } }, items = [{ number: 0, x: 0, y: 0, layer: 0, name: 'sky' }, { number: 1, x: 4, y: 0, layer: 1, name: 'moon' }];
  const palette = Buffer.from(Array.from({ length: 768 }, (_, i) => Math.floor(i / 3))), box = { left: -6, top: 0, width: 21, height: 1 }, made = carryOn(stage, items, i => records[i], box), out = drawLayout(made.items, i => records[i], palette, box);
  assert.deepEqual([...Array(21).keys()].map(x => out[x * 4]), [2, 2, 3, 4, 4, 3, 2, 2, 3, 4, 50, 50, 7, 8, 9, 10, 10, 9, 9, 10, 10]);
  assert.deepEqual(made.layers, [0]);
});
test('a moving piece stays between the layers it stands between', () => {
  const records = [strip(4, 1, () => 1), strip(2, 1, () => 2), strip(1, 1, () => 3)], palette = Buffer.from(Array.from({ length: 768 }, (_, i) => Math.floor(i / 3)));
  const { scene, first } = sceneOf([{ number: 0, x: 0, y: 0, name: 'back' }, { number: 1, x: 0, y: 0, name: 'light', moving: { frames: [1, null], ticks: 3 } }, { number: 2, x: 1, y: 0, name: 'wall' }], i => records[i], palette, { left: 0, top: 0, width: 4, height: 1 }, 6);
  assert.deepEqual([...Array(4).keys()].map(x => first[x * 4]), [2, 3, 1, 1]);
  assert.deepEqual(scene.entities.map(e => e.id.slice(14)), ['light', 'wall']);
  assert.deepEqual(scene.sequences[scene.entities[0].id].frames.map(f => f.duration_ms), [50, 50]);
});
test('the light on the rails goes off with the lamps, and every stage says what each layer is', () => {
  const subway = STAGES[0], records = n => (n === 353 ? strip(128, 1, () => 1) : strip(400, 50, () => 1)), rails = t => layout(subway, records, 0, t).filter(i => /^rail/.test(i.name) && i.number !== null).length;
  assert.deepEqual([rails({ tick: 0 }), rails({ tick: 131 }), rails({ dark: true })], [10, 4, 4]);
  for (const s of STAGES) { assert.equal(s.roles.length, s.layers.length, s.id); for (const i of Object.keys(s.carry ?? {})) assert.ok(['fill', 'structure', 'single'].includes(s.roles[i])); }
  assert.deepEqual([...darken(Buffer.from([255, 255, 0, 255]), 64)], [125, 125, 0, 255]);
});

const { FACTS, ruleOf, tickOf, travelOf, finishersOf, movedBy, factsOf } = require('./mk3-facts.cjs'), { chainsOf } = require('./mk3-chains.cjs'), { playFor } = require('./mk3-animations.cjs');

test('the last picture of a part stays longer, a loop is written out, and the parts keep their first step', () => {
  const play = { steps: [{ ticks: 3, n: 1 }, { ticks: 3, n: 2 }], loop: { start: 0, end: 1 } };
  assert.deepEqual(playFor(play, 10).steps.map(s => [s.n, s.ticks]), [[1, 3], [2, 3], [1, 3], [2, 1]]);
  assert.deepEqual(playFor({ ...play, loop: null }, 10).steps.map(s => s.ticks), [3, 7]);
  assert.equal(playFor(play, 10).loop, null);
  assert.equal(play.steps[1].ticks, 3);                                                                // the sequence itself is not changed
});

test('times are ticks, starts of a part or the end', () => {
  const clock = [0, 3, 6, 10], spans = [0, 2];
  assert.deepEqual(['0', '4', 'p1', 'p2', 'p2-4', 'e', 'e-3', 'p3'].map(w => tickOf(w, { clock, spans })), [0, 4, 0, 6, 2, 10, 7, null]);
  assert.throws(() => tickOf('soon', { clock, spans }), /not a time/);
  assert.throws(() => tickOf('11', { clock, spans }), /outside/);
});

test('speeds become pixels, and a jump gives its height and time in the air', () => {
  const about = { game: { u16: () => 0x3800 }, fighter: 0, clock: [0, 40], spans: [0] };
  const jump = travelOf({ code: '0x1', travel: { direction: 'forwards', speed: 4, up: 10, gravity: 0.5 } }, about);
  assert.deepEqual([jump.pixels_per_tick, jump.upwards, jump.height, jump.air_ticks, jump.distance, jump.status], [3.2, 7.8, 78, 40, 128, 'estimated']);
  assert.equal(travelOf({ travel: { direction: 'forwards', table: '0x10' } }, about).pixels_per_tick, 2.8);
  const leap = travelOf({ travel: { direction: 'upwards', up: 8, gravity: -1, ticks: 15 } }, about);     // it gets faster on the way up
  assert.deepEqual([leap.air_ticks, leap.height], [undefined, 181]);
  assert.equal(travelOf({}, about), null);
});

test('a combination list gives the ways from strike to strike and the waits', () => {
  const lists = { 0x9855b: 0x40000, 0x985a7: 0x40100 }, words = {}, links = {};
  const entry = (at, last, slot, part, wait, button, next) => { [last ? 0x8009 : 9, slot << 8 | part, wait << 8 | button, slot << 8 | part + 1, 0].forEach((v, i) => { words[at + 2 * i] = v; }); links[at + 10] = next; };
  entry(0x40000, false, 16, 2, 2, 0, 0x40200);
  entry(0x4000e, true, 0x11, 0x11, 0, 0, 0);
  entry(0x40100, true, 19, 3, 5, 3, 12);
  entry(0x40200, true, 11, 1, 3, 1, 30);
  const game = { u16: at => words[at], u32: at => lists[at] ?? links[at] }, chains = chainsOf(game, 0);
  assert.deepEqual(chains.links.map(l => [l.from.slot, l.from.part, l.slot, l.part, l.button, l.hold]), [[16, 1, 16, 2, 'high punch', null], [16, 2, 11, 1, 'low punch', 30], [19, 1, 19, 3, 'high kick', 12]]);
  assert.deepEqual([chains.waitOf(16, 2), chains.waitOf(16, 3), chains.waitOf(16, 9)], [2, 4, undefined]);
  assert.deepEqual(chainsOf(game, 16).links, []);
});

test('a move knows its start, end, follow-up, sounds and projectile', () => {
  const steps = [3, 3, 4].map(ticks => ({ ticks })), rule = { from: 'standing', to: 'standing', next: '0', code: '0x1', events: [['0', 'own:4'], ['p2', 'launch']] };
  const x = factsOf({ rule, fighter: 0, slot: 36, parts: [1, 2], spans: [0, 2], steps, calls: [{ step: 1, sound: 7 }], loops: false, chains: { links: [] }, folderOf: () => null, slotFolder: s => `kano.${String(s).padStart(3, '0')}`, id: 'kano', folder: 'kano.036', game: {}, own: i => ({ sound_number: 500 + i }), soundOf: n => (n === 504 ? { entry: 'mk3:sound:504', name: 'x' } : null) });
  assert.deepEqual([x.move.starts, x.move.ends, x.move.next, x.move.playback, x.move.length_ticks], ['standing', 'standing', 'kano.000', 'once', 10]);
  assert.deepEqual(x.events.map(e => [e.tick, e.name, e.sound_code, e.sound]), [[0, 'Sound of the move', 504, 'mk3:sound:504'], [3, 'Sound of the move', 507, undefined], [6, 'Projectile starts', undefined, undefined]]);
  assert.equal(x.status.states, 'estimated');
});

test('a fighter stands on the ground again when another move follows', () => {
  assert.deepEqual(movedBy({ x: 12, y: 23 }, 'sonya.000'), { by: [12, 0], status: 'estimated', height_of_the_table: 23 });
  assert.deepEqual(movedBy({ x: 12, y: 23 }, undefined), { by: [12, 23], status: 'proven' });
  assert.deepEqual(movedBy(undefined, 'x'), { by: [0, 0], status: 'proven' });
});

test('the readings are well formed', () => {
  const states = new Set(['standing', 'ducking', 'air', 'floor', 'held', null, undefined]), what = /^(launch|swing2?|floor|(own|sound|group):\d+)$/, when = /^(p\d+|e)?([+-]?\d+)?$/;
  for (const list of [FACTS.common, ...Object.values(FACTS.own)]) for (const [slot, rule] of Object.entries(list)) {
    assert.match(slot, /^(\d+(-\d+|-landing)?|special|finisher)$/);
    assert.ok(states.has(rule.from) && states.has(rule.to), slot);
    for (const [t, w] of rule.events ?? []) { assert.match(t, when); assert.match(w, what); if (w.startsWith('group:')) assert.ok(FACTS.voices[w.slice(6)]); }
    if (rule.travel || rule.events?.length) assert.match(rule.code, /^0x[0-9a-f]+/, `${slot} says where it was read`);
    if (rule.travel && rule.travel.gravity > 0 && !rule.travel.up) assert.fail(`${slot} falls without having risen`);
  }
  assert.equal(ruleOf({ id: 'kano', slot: 0, tail: '' }).to, 'standing');
  assert.equal(ruleOf({ id: 'kano', slot: 40, tail: '' }).to, 'held');
  assert.equal(ruleOf({ id: 'sonya', slot: 82, tail: '', title: 'Fatality 1: kiss' }).next, '13');
  assert.equal(ruleOf({ id: 'nightwolf', slot: 36, tail: '-3' }).from, undefined);
  assert.equal(ruleOf({ id: 'sub-zero', slot: 36, tail: '-3' }).next, '0');
  assert.equal(ruleOf({ id: 'kano', slot: 55, tail: '', object: true }).from, undefined);
  assert.deepEqual(finishersOf({ id: 'kano', folder: 'kano.083', stepFolder: n => `kano.0${n}` })[0].steps.map(s => s.who), ['the winner', 'the other fighter']);
});
