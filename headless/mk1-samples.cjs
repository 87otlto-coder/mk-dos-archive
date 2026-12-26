'use strict';
/**
 * SAMPLES.DAT of the MS-DOS Mortal Kombat 1: the sound bank of an older sound system, whose Sound Blaster driver (SBLASTER.DRV) is still
 * in the game folder. The file has no index, so the places of the sounds are given from outside (mk1-leftovers.json).
 *
 * One sound: a rate byte (1,000,000 / (256 - byte) samples a second), a kind byte (SBLASTER.DRV 0x524: 8 bit, 4 bit, 2.6 bit) and the data.
 * Packed data is Creative ADPCM: the first level, then blocks of 4,096 bytes. Every block starts with a level byte that is no sound data.
 * Read as data, it shifts the level of the rest of the sound.
 */
const { pcmWav } = require('./dls-synth.cjs');
const BLOCK = 4096, KINDS = ['8 bit', '4 bit Creative ADPCM', '2.6 bit Creative ADPCM'];

/** Unpacks 4 bit Creative ADPCM; `kind` 2 is the 2.6 bit form, whose exact step sizes are estimated. */
function unpack(data, kind) {
  if (data.length < 3) throw new Error('packed sound is too short');
  const out = [], widths = kind === 1 ? [[4, 4], [0, 4]] : [[5, 3], [2, 3], [0, 2]], most = kind === 1 ? 3 : 4;
  let level = data[0], step = 0, clipped = 0;
  for (let i = 1; i < data.length; i++) {
    if ((i - 1) % BLOCK === 0) continue;                                              // the level byte of a block
    for (const [shift, bits] of widths) {
      const v = (data[i] >> shift) & ((1 << bits) - 1), sign = v >> (bits - 1), size = v & ((1 << (bits - 1)) - 1);
      const move = step ? (2 * size + 1) * 2 ** (step - 1) : size, to = level + (sign ? -move : move);
      level = Math.min(255, Math.max(0, to));
      if (level !== to) clipped++;
      if (kind === 1 ? size >= 5 : bits === 3 && size === 3) step = Math.min(most, step + 1); else if (!size) step = Math.max(0, step - 1);
      out.push(level);
    }
  }
  return { pcm: Buffer.from(out), clipped };
}

/** All sounds of the bank. `places` are the offsets of the sounds in rising order; the first must be 0, so no byte is left out. */
function readBank(file, places) {
  if (places[0] !== 0 || places.some((p, i) => i && p <= places[i - 1]) || places.at(-1) + 3 > file.length) throw new Error('the places do not fit the sound bank');
  return places.map((offset, index) => {
    const end = places[index + 1] ?? file.length, kind = file[offset + 1], data = file.subarray(offset + 2, end);
    if (!KINDS[kind]) throw new Error(`sound ${index} has the unknown kind ${kind}`);
    const rate = Math.round(1e6 / (256 - file[offset])), { pcm, clipped } = kind ? unpack(data, kind) : { pcm: data, clipped: 0 };
    return { index, offset, bytes: end - offset, rate, kind: KINDS[kind], pcm, clipped, seconds: pcm.length / rate };
  });
}
const toWav = s => pcmWav(s.pcm, { rate: s.rate, channels: 1, bits: 8 });
module.exports = { BLOCK, unpack, readBank, toWav };
