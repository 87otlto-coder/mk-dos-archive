'use strict';
/**
 * A small synthesizer for DLS level 1 sound sets, such as the General MIDI set that Windows keeps in gm.dls. It plays pitch, volume,
 * pan, pitch bend, loops, envelopes and vibrato. Reverb, chorus and filters are left out.
 */
const RATE = 44100, DRUMS = 9;

function chunks(b, from, to) {
  const out = [];
  for (let at = from; at + 8 <= to;) { const id = b.toString('latin1', at, at + 4), size = b.readUInt32LE(at + 4), list = id === 'LIST' || id === 'RIFF'; out.push({ id: list ? b.toString('latin1', at + 8, at + 12) : id, at, from: at + (list ? 12 : 8), to: at + 8 + size }); at += 8 + size + (size & 1); }
  return out;
}
const wsmp = (b, c) => { const n = b.readUInt32LE(c.from + 16), l = c.from + b.readUInt32LE(c.from); return { unity: b.readUInt16LE(c.from + 4), fine: b.readInt16LE(c.from + 6), gain: b.readInt32LE(c.from + 8) / 655360, loop: n ? { start: b.readUInt32LE(l + 8), length: b.readUInt32LE(l + 12) } : null }; };
const connections = (b, list) => list.flatMap(c => { const n = b.readUInt32LE(c.from + 4), at = c.from + b.readUInt32LE(c.from); return Array.from({ length: n }, (_, i) => ({ source: b.readUInt16LE(at + 12 * i), control: b.readUInt16LE(at + 12 * i + 2), to: b.readUInt16LE(at + 12 * i + 4), scale: b.readInt32LE(at + 12 * i + 8) })); });

/** Reads the instruments and wave data of a DLS file. */
function loadSoundSet(b) {
  const top = chunks(b, 0, b.length)[0], find = (l, id) => l.find(c => c.id === id), inside = c => (c ? chunks(b, c.from, c.to) : []);
  if (top?.id !== 'DLS ') throw new Error('not a DLS sound set');
  const parts = inside(top), pool = find(parts, 'wvpl'), table = find(parts, 'ptbl'), cues = b.readUInt32LE(table.from + 4), first = table.from + b.readUInt32LE(table.from), waves = new Map();
  const wave = index => {
    if (index >= cues) throw new Error('wave number outside the pool');
    if (!waves.has(index)) {
      const list = inside(chunks(b, pool.from + b.readUInt32LE(first + 4 * index), pool.to)[0]), fmt = find(list, 'fmt ').from, data = find(list, 'data'), bits = b.readUInt16LE(fmt + 14), s = find(list, 'wsmp'), n = Math.floor((data.to - data.from) / (bits / 8)), pcm = new Float32Array(n + 1);
      for (let i = 0; i < n; i++) pcm[i] = bits === 16 ? b.readInt16LE(data.from + 2 * i) / 32768 : (b[data.from + i] - 128) / 128;
      waves.set(index, { rate: b.readUInt32LE(fmt + 4), pcm, length: n, sample: s ? wsmp(b, s) : { unity: 60, fine: 0, gain: 0, loop: null } });
    }
    return waves.get(index);
  };
  const instruments = inside(find(parts, 'lins')).map(c => {
    const list = inside(c), head = find(list, 'insh').from, art = l => connections(b, inside(find(l, 'lart')).filter(x => x.id === 'art1'));
    const regions = inside(find(list, 'lrgn')).map(r => { const l = inside(r), h = find(l, 'rgnh').from, w = find(l, 'wsmp'), own = art(l); return { low: b.readUInt16LE(h), high: b.readUInt16LE(h + 2), group: b.readUInt16LE(h + 10), sample: w ? wsmp(b, w) : null, wave: b.readUInt32LE(find(l, 'wlnk').from + 8), art: own.length ? own : null }; });
    return { bank: b.readUInt32LE(head + 4), program: b.readUInt32LE(head + 8), regions, art: art(list) };
  });
  return { instruments, wave };
}

const cents = v => 2 ** (v / 65536 / 1200);
/** The settings one key press gets from the articulation list. */
function articulation(list, note, velocity) {
  const sum = (to, none) => { let v = null; for (const c of list) if (c.to === to && c.control === 0) { const f = c.source === 0 ? 1 : c.source === 2 ? velocity / 128 : c.source === 3 ? note / 128 : null; if (f !== null) v = (v ?? 0) + c.scale * f; } return v ?? none; };
  const time = (to, none) => { const v = sum(to, null); return v === null || v <= -0x7fffffff ? none : Math.min(cents(v), 40); }, from = (source, to) => list.filter(c => c.source === source && c.to === to && c.control === 0).reduce((n, c) => n + c.scale, 0) / 65536;
  return { attack: time(0x206, 0.001), decay: time(0x207, 0.001), release: time(0x209, 0.001), sustain: Math.min(1, Math.max(0, sum(0x20a, 65536000) / 65536000)),
    attack2: time(0x30a, 0.001), decay2: time(0x30b, 0.001), release2: time(0x30d, 0.001), sustain2: Math.min(1, Math.max(0, sum(0x30e, 65536000) / 65536000)), pitch2: from(5, 3), pitch: from(0, 3),
    lfo: list.some(c => c.to === 0x104) ? 440 * cents(sum(0x104, 0) - 6900 * 65536) : 5, lfoDelay: time(0x105, 0.01), vibrato: from(1, 3), tremolo: from(1, 1) / 10, pan: sum(4, 0) / 65536 / 1000 };
}

/** Plays `{notes, changes}` (times in seconds) and returns interleaved stereo floats. `seconds` is the length to render. */
function render(set, { notes, changes }, seconds) {
  const total = Math.ceil(seconds * RATE), out = new Float32Array(total * 2), byChannel = Array.from({ length: 16 }, (_, c) => changes.filter(e => e.channel === c));
  const valueAt = (c, t, test, none) => { let v = none; for (const e of byChannel[c]) { if (e.time > t + 1e-9) break; if (test(e)) v = e.value; } return v; }, control = n => e => e.type === 'control' && e.control === n;
  notes.forEach((n, index) => {
    const drums = n.channel === DRUMS, program = valueAt(n.channel, n.start, e => e.type === 'program', 0), fits = i => (drums ? i.bank >= 0x80000000 : i.bank === 0);
    const instrument = set.instruments.find(i => fits(i) && i.program === program) ?? set.instruments.find(i => fits(i) && i.program === 0), region = instrument?.regions.find(r => n.note >= r.low && n.note <= r.high);
    if (!region || !n.velocity) return;
    const wave = set.wave(region.wave), sample = region.sample ?? wave.sample, loop = sample.loop, a = articulation(region.art ?? instrument.art, n.note, n.velocity);
    let end = drums && !loop ? Infinity : Math.max(n.end, n.start + 0.002);
    const cut = region.group ? notes.slice(index + 1).find(x => x.channel === n.channel && x.start > n.start && instrument.regions.some(r => r.group === region.group && x.note >= r.low && x.note <= r.high)) : null;
    const choke = cut?.start ?? Infinity, first = Math.round(n.start * RATE), loud = (n.velocity / 127) ** 2 * 10 ** (sample.gain / 20), baseCents = (n.note - sample.unity) * 100 + sample.fine + a.pitch;
    let at = 0, gainL = 0, gainR = 0, step = 0, held = 1, relAt = null;
    for (let i = first; i < total; i++) {
      const t = (i - first) / RATE, now = i / RATE, rel = now - end;
      const db = t < a.attack ? null : Math.max(-96 * (1 - a.sustain), -96 * (t - a.attack) / a.decay);
      let env = db === null ? t / a.attack : 10 ** (db / 20);
      if (rel >= 0) { if (relAt === null) relAt = held; env = relAt * 10 ** (-96 * rel / a.release / 20); } else held = env;
      if (now > choke) env *= Math.max(0, 1 - (now - choke) / 0.01);
      if ((rel >= 0 || t > a.attack) && env < 2e-5) break;
      if ((i - first) % 64 === 0) {
        const wobble = t > a.lfoDelay ? Math.sin(2 * Math.PI * a.lfo * (t - a.lfoDelay)) : 0, env2 = t < a.attack2 ? t / a.attack2 : Math.max(a.sustain2, 1 - (t - a.attack2) / a.decay2) * (rel > 0 ? Math.max(0, 1 - rel / a.release2) : 1);
        const bend = (valueAt(n.channel, now, e => e.type === 'bend', 64) - 64) / 64 * 200;
        step = wave.rate / RATE * 2 ** ((baseCents + bend + a.vibrato * wobble + a.pitch2 * env2) / 1200);
        const volume = (valueAt(n.channel, now, control(7), 100) / 127) ** 2 * (valueAt(n.channel, now, control(11), 127) / 127) ** 2 * 10 ** (a.tremolo * wobble / 20), side = Math.min(1, Math.max(0, valueAt(n.channel, now, control(10), 64) / 127 + a.pan));
        gainL = volume * loud * Math.cos(side * Math.PI / 2); gainR = volume * loud * Math.sin(side * Math.PI / 2);
      }
      if (loop) { while (at >= loop.start + loop.length) at -= loop.length; } else if (at >= wave.length) break;
      const k = Math.floor(at), next = loop && k + 1 >= loop.start + loop.length ? loop.start : k + 1, v = (wave.pcm[k] + (wave.pcm[next] - wave.pcm[k]) * (at - k)) * env;
      out[2 * i] += v * gainL; out[2 * i + 1] += v * gainR;
      at += step;
    }
  });
  return out;
}

/** 16-bit stereo WAV at `peak` of full scale. */
function toWav(samples, peak = 0.89) {
  let top = 0;
  for (const v of samples) if (Math.abs(v) > top) top = Math.abs(v);
  const scale = top ? peak / top * 32767 : 0, data = Buffer.alloc(samples.length * 2);
  samples.forEach((v, i) => data.writeInt16LE(Math.round(v * scale), i * 2));
  return pcmWav(data, { rate: RATE, channels: 2, bits: 16 });
}
function pcmWav(data, { rate, channels, bits }) {
  const h = Buffer.alloc(44), block = channels * bits / 8;
  h.write('RIFF', 0, 'latin1'); h.writeUInt32LE(36 + data.length + (data.length & 1), 4); h.write('WAVEfmt ', 8, 'latin1'); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * block, 28); h.writeUInt16LE(block, 32); h.writeUInt16LE(bits, 34); h.write('data', 36, 'latin1'); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data, Buffer.alloc(data.length & 1)]);
}
module.exports = { RATE, loadSoundSet, render, toWav, pcmWav };
