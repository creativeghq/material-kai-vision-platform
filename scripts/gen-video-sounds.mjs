#!/usr/bin/env node
/** Synthesises the Creative Studio video sounds into public/static/video-sounds. Deterministic: same code, same files. */
import { writeFileSync, mkdirSync } from 'node:fs';

const RATE = 44100;
const OUT = new URL('../public/static/video-sounds/', import.meta.url);

function noise(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2147483648 - 1;
  };
}

/** Band-passed noise whose centre moves; the shape of every air movement. */
function sweep(seconds, centre, envelope, q, seed) {
  const next = noise(seed);
  let low = 0;
  let band = 0;
  return Float64Array.from({ length: Math.round(seconds * RATE) }, (_, i) => {
    const p = i / (seconds * RATE);
    const f = 2 * Math.sin((Math.PI * centre(p)) / RATE);
    low += f * band;
    band += f * (next() - low - q * band);
    return band * envelope(p);
  });
}

function tone(seconds, freq, decay, attack = 0.002) {
  let phase = 0;
  return Float64Array.from({ length: Math.round(seconds * RATE) }, (_, i) => {
    const t = i / RATE;
    phase += (2 * Math.PI * freq(t)) / RATE;
    return Math.sin(phase) * Math.min(1, t / attack) * Math.exp(-t / decay);
  });
}

const mix = (...parts) => {
  const out = new Float64Array(Math.max(...parts.map(([s, , at = 0]) => s.length + Math.round(at * RATE))));
  for (const [s, gain, at = 0] of parts) s.forEach((v, i) => { out[i + Math.round(at * RATE)] += v * gain; });
  return out;
};

const hump = (peak) => (p) => (p < peak ? (p / peak) ** 2 : ((1 - p) / (1 - peak)) ** 2);

const SOUNDS = {
  whoosh: [sweep(0.7, (p) => 350 + 2600 * Math.sin(Math.PI * p) ** 2, hump(0.45), 0.5, 11), 0.5],
  'soft-whoosh': [sweep(0.8, (p) => 260 + 900 * Math.sin(Math.PI * p) ** 2, hump(0.5), 0.7, 23), 0.28],
  click: [mix([tone(0.09, () => 2100, 0.008, 0.0005), 0.7], [tone(0.09, () => 900, 0.014, 0.0005), 0.5]), 0.3],
  pop: [tone(0.2, (t) => 320 + 520 * Math.min(1, t / 0.05), 0.045), 0.45],
  shimmer: [mix(...[1568, 2093, 2637, 3136].map((f, i) => [tone(1.1, () => f, 0.3, 0.006), 0.3, i * 0.055])), 0.25],
  paper: [mix([sweep(0.34, (p) => 2600 + 2200 * Math.sin(Math.PI * p), (p) => hump(0.3)(p) * (0.55 + 0.45 * Math.sin(p * 46)), 0.9, 31), 1], [sweep(0.16, () => 3400, hump(0.2), 0.8, 37), 0.7, 0.22]), 0.32],
  tick: [mix([tone(0.05, () => 3200, 0.004, 0.0004), 0.6], [tone(0.05, () => 1500, 0.007, 0.0004), 0.5]), 0.26],
  ding: [mix([tone(1.0, () => 1046.5, 0.32, 0.003), 0.6], [tone(1.0, () => 1568, 0.36, 0.003), 0.6, 0.09], [tone(0.8, () => 3136, 0.16, 0.003), 0.14, 0.09]), 0.34],
  riser: [mix([sweep(1.4, (p) => 300 + 3600 * p * p, (p) => p ** 2.2 * Math.min(1, (1 - p) * 14), 0.45, 41), 1], [tone(1.4, (t) => 110 + 220 * (t / 1.4) ** 2, 60, 1.3), 0.12]), 0.36],
  clink: [mix([tone(0.35, () => 2480, 0.05, 0.0006), 0.5], [tone(0.35, () => 3910, 0.035, 0.0006), 0.35], [tone(0.2, () => 620, 0.02, 0.0006), 0.45]), 0.3],
  thud: [mix([tone(0.4, (t) => 52 + 90 * Math.exp(-t / 0.03), 0.11), 1], [sweep(0.06, () => 700, (p) => 1 - p, 0.8, 5), 0.25]), 0.6],
};

mkdirSync(OUT, { recursive: true });
for (const [name, [samples, level]] of Object.entries(SOUNDS)) {
  const peak = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const fade = Math.round(0.008 * RATE);
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + samples.length * 2, 4); buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(RATE, 24); buf.writeUInt32LE(RATE * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => {
    const tail = Math.min(1, (samples.length - 1 - i) / fade);
    buf.writeInt16LE(Math.round((v / peak) * level * tail * 32767), 44 + i * 2);
  });
  writeFileSync(new URL(`${name}.wav`, OUT), buf);
  console.log(name, `${(samples.length / RATE).toFixed(2)}s`, `${Math.round(buf.length / 1024)}KB`);
}
