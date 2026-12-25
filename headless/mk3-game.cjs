'use strict';
/**
 * Read-only access to the original MK3 files: the program as it sits in memory, the fighter files, the records of DATA.MK3 and the
 * colour tables with the rule that picks them. The exact MK3.EXE is required, because the addresses belong to that build.
 */
const crypto = require('node:crypto'), fs = require('node:fs'), path = require('node:path');
const { loadProgram } = require('./mk2-program.cjs');
const { readFighter, unpackPicture } = require('./mk3-files.cjs');
const { readRecord, recordOffsets } = require('./mk3-data.cjs');

const EXE_SHA256 = '8aa7f3d45a086e7373afc120dc88378bda3d7766d5b69badbc707bb4570bdef0';
/** First place of the eight banks in the 256 colours of the screen (0xd18e8). */
const BANKS = [0x80, 0xa0, 0xb0, 0xd0, 0xe0, 0xf0, 0x00, 0x70];
/** First colour of each picture type for player 1 (0x407f8), and for objects that belong to neither player. */
const FIRST = { 0: 0x80, 1: 0xa0, 2: 0x70, 3: 0xa0, 4: 0xa8, 5: 0, 6: 0xa0, 7: 0x80, 8: 0xe8, 9: 0x8c, 10: 0xa0, 11: 0xe8, 12: 0xa0, 13: 0xd0, 14: 0x80, 15: 0xa0, 16: 0xa0, 17: 0xac, 18: 0xd0, 19: 0xa4, 20: 0x80 };
const FIRST_NEITHER = { ...FIRST, 0: 0xe0, 1: 0xf0, 3: 0xf0, 4: 0xf8, 7: 0xe0, 9: 0xec, 10: 0xf0, 14: 0xe0, 20: 0xe0 };
const AT = { lists: 0xd176c, blood: 0xd17b4, morph: 0xd17fc, victim: 0xd1834, bloodRecord: 0xd04bc };
const hex = v => `0x${v.toString(16)}`;

/**
 * The clothes from a fighter's list: entry 0, or entry 1 for two players with the same fighter. The bank in the record (0xB0 in entry 1) is only a
 * default: the program loads either entry into the bank of the player who wears it (0x42a00, 0x42a37). We draw everybody as player 1.
 */
const clothes = (list, alternate) => (alternate ? { ...list[1], bank: list[0].bank } : list[0]);

/** The colour record of a blood at the places of both players: the program writes 8 or 12 into the record before it loads the colours. */
const bloodPlaces = record => [8, 12].map(start => ({ ...record, name: `BLOOD_${record.at.toString(16).toUpperCase()}`, start }));

/**
 * Who wears the clothes in the pictures of a change, by the place of the picture in the table (0x7e0e0, 0x5d4c1): Shang Tsung in the first three, and the
 * other fighter in the last. The second table is the one of 0xd17fc for the other fighter all the time.
 */
const wearerOfChange = (place, other, shang = 12) => (place < 3 ? shang : other);

function loadGame(folder) {
  const names = fs.readdirSync(folder), read = name => { const real = names.find(n => n.toUpperCase() === name.toUpperCase()); if (!real) throw new Error(`${name} is missing in ${folder}`); return fs.readFileSync(path.join(folder, real)); };
  const exe = read('MK3.EXE'), sha = crypto.createHash('sha256').update(exe).digest('hex');
  if (sha !== EXE_SHA256) throw new Error(`this MK3.EXE is another build (${sha})`);
  const { image } = loadProgram(exe), u16 = o => image.readUInt16LE(o), u32 = o => image.readUInt32LE(o), data = read('DATA.MK3'), offsets = recordOffsets(image, data.length), records = new Map(), fighters = new Map();
  const record = n => { if (!records.has(n)) records.set(n, readRecord(data.subarray(offsets[n], offsets[n + 1]))); return records.get(n); };
  const file = name => {
    if (!fighters.has(name)) { const bytes = read(`${name}.FTR`); const f = readFighter(bytes); fighters.set(name, { name, bytes, ...f, frames: [...f.frames, ...f.extra] }); }   // the extra pictures come last, so the numbers in the tables stay right
    return fighters.get(name);
  };
  const pixels = new Map();
  /** Colour numbers of a picture, unpacked once, with a key that is the same for equal pictures. */
  const unpacked = f => {
    if (!pixels.has(f)) { const p = unpackPicture(f); pixels.set(f, { ...p, key: crypto.createHash('sha1').update(`${f.width}x${f.height}`).update(p.indices).update(p.opaqueMask).digest('hex') }); }
    return pixels.get(f);
  };

  /** A colour record: bank and flag, first colour, number of colours, address of the colours (6 bits each). */
  const table = at => (at ? { name: `COLOURS_${at.toString(16).toUpperCase()}`, bank: u16(at) & 0x7fff, start: u16(at + 2), count: u16(at + 4), at: u32(at + 8) } : null);
  /** The colour records of a fighter, in the fixed order that the program uses (see docs/MK3_BRIDGE_EXPORT.md). */
  const listOf = fighter => { const out = []; for (let p = u32(AT.lists + 4 * fighter); u32(p) !== 0xffffffff; p += 4) out.push(table(u32(p))); return out; };
  /** The 256 colours of the screen after some colour records and, if given, the colours of a DATA.MK3 picture were loaded. */
  const screen = (loads, recordNumber) => {
    const rgb = Buffer.alloc(768), known = new Uint8Array(256);
    if (recordNumber !== undefined) { record(recordNumber).palette.copy(rgb, 0, 0, 384); known.fill(1, 0, 128); }
    for (const t of loads) if (t) for (let i = 0; i < t.count; i++) {
      const to = BANKS[t.bank] + t.start + i;
      for (let k = 0; k < 3; k++) rgb[to * 3 + k] = Math.round(((image[t.at + 3 * i + k] & 63) * 255) / 63);
      known[to] = 1;
    }
    return { rgb, known, names: [...loads.filter(Boolean).map(t => t.name), ...(recordNumber === undefined ? [] : [`DATA.MK3 record ${recordNumber}`])] };
  };
  /** The blood of a fighter (0x44ff0): four colours for player 1, and the same four for player 2 right behind them. */
  const bloodOf = fighter => bloodPlaces(table(u32(AT.blood + 4 * fighter)));
  /**
   * The colours for a picture of a fighter: main and second table, blood, and what the picture group and the animation add. `alternate`
   * gives the clothes for two players with the same fighter.
   */
  const fighterScreen = (fighter, { group, type, slot, alternate, morph, wearer = fighter, gore, extra } = {}) => {
    const l = listOf(fighter), loads = [{ name: 'FIXED', bank: 4, start: 0, count: 8, at: AT.bloodRecord }, clothes(listOf(wearer), alternate), l[3], ...bloodOf(fighter)];
    if (group === 2) loads.push(l[4], l[5]); else if (group === 4) loads.push(l[6], l[7]); else if (group === 8) loads.push(type === 15 ? l[9] : l[10]);
    if (morph !== undefined && morph < 14 && morph !== 12) loads.push(table(u32(AT.morph + 4 * morph)));
    if (slot === 13) loads.push(l[8]);                                                                 // the victory pose (0x7a50d)
    if (extra) loads.push(l[extra]);
    if (gore) loads.push(table(gore));
    if (slot === 74) loads.push(table(u32(AT.victim + 4 * fighter)));
    return screen(loads);
  };
  /** RGBA of a picture. Colours that no table filled come out black and are counted in `unknown`. */
  const paint = (f, s, neither = false) => {
    const p = unpacked(f), first = (neither ? FIRST_NEITHER : FIRST)[f.type], rgba = Buffer.alloc(f.width * f.height * 4), used = new Uint8Array(256);
    let unknown = 0;
    p.indices.forEach((v, i) => {
      if (!p.opaqueMask[i]) return;
      const c = f.type === 20 && v >= 32 ? 0xe8 + v - 32 : (first + v) & 255;
      used[c] = 1;
      if (!s.known[c]) unknown++;
      rgba[4 * i] = s.rgb[3 * c]; rgba[4 * i + 1] = s.rgb[3 * c + 1]; rgba[4 * i + 2] = s.rgb[3 * c + 2]; rgba[4 * i + 3] = 255;
    });
    return { width: f.width, height: f.height, x: f.x, y: f.y, rgba, unknown, used };
  };
  return { sha, image, u16, u32, read, names, data, offsets, record, file, unpacked, table, listOf, screen, fighterScreen, paint, AT };
}
module.exports = { loadGame, wearerOfChange, clothes, bloodPlaces, hex, BANKS, FIRST, FIRST_NEITHER };
