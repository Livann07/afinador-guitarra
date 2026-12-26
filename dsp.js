// Motor de audio: el mismo que la app Android (tono con YIN, acordes con picos del espectro + Viterbi).

export const LETTERS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const NAMES = ['Do', 'Do♯', 'Re', 'Mi♭', 'Mi', 'Fa', 'Fa♯', 'Sol', 'La♭', 'La', 'Si♭', 'Si'];
const mod12 = (n) => ((n % 12) + 12) % 12;

const QUALITIES = [
  { suffix: '', spoken: 'mayor', intervals: [0, 4, 7], sixth: [0, 2, 2, 1, 0, 0], fifth: [-1, 0, 2, 2, 2, 0] },
  { suffix: 'm', spoken: 'menor', intervals: [0, 3, 7], sixth: [0, 2, 2, 0, 0, 0], fifth: [-1, 0, 2, 2, 1, 0] },
  { suffix: '7', spoken: 'séptima', intervals: [0, 4, 7, 10], sixth: [0, 2, 0, 1, 0, 0], fifth: [-1, 0, 2, 0, 2, 0] },
];

const OPEN = {
  C: [-1, 3, 2, 0, 1, 0], D: [-1, -1, 0, 2, 3, 2], E: [0, 2, 2, 1, 0, 0], G: [3, 2, 0, 0, 0, 3], A: [-1, 0, 2, 2, 2, 0],
  Dm: [-1, -1, 0, 2, 3, 1], Em: [0, 2, 2, 0, 0, 0], Am: [-1, 0, 2, 2, 1, 0],
  C7: [-1, 3, 2, 3, 1, 0], D7: [-1, -1, 0, 2, 1, 2], E7: [0, 2, 0, 1, 0, 0],
  G7: [3, 2, 0, 0, 0, 1], A7: [-1, 0, 2, 0, 2, 0], B7: [-1, 2, 1, 2, 0, 2],
};

function barre(root, q) {
  const onSixth = mod12(root - 4), onFifth = mod12(root - 9);
  const useSixth = onFifth === 0 || (onSixth >= 1 && onSixth <= onFifth);
  const fret = useSixth ? onSixth : onFifth;
  return (useSixth ? q.sixth : q.fifth).map((f) => (f < 0 ? -1 : f + fret));
}

/** Los 36 acordes. `frets` va de la 6ª a la 1ª cuerda; -1 = no se toca. */
export const CHORDS = QUALITIES.flatMap((q, qi) => LETTERS.map((letter, root) => {
  const symbol = letter + q.suffix;
  return {
    symbol, root, minor: qi === 1, seventh: qi === 2,
    spoken: `${NAMES[root]} ${q.spoken}`,
    notes: q.intervals.map((i) => (root + i) % 12),
    frets: OPEN[symbol] ?? barre(root, q),
  };
}));

export const STRINGS = [
  { number: 6, name: 'Mi', letter: 'E', hz: 82.407 },
  { number: 5, name: 'La', letter: 'A', hz: 110 },
  { number: 4, name: 'Re', letter: 'D', hz: 146.832 },
  { number: 3, name: 'Sol', letter: 'G', hz: 195.998 },
  { number: 2, name: 'Si', letter: 'B', hz: 246.942 },
  { number: 1, name: 'Mi', letter: 'E', hz: 329.628 },
];

class LowPass {
  constructor(hz, rate, q) {
    const w = 2 * Math.PI * hz / rate, alpha = Math.sin(w) / (2 * q), a0 = 1 + alpha;
    this.b1 = (1 - Math.cos(w)) / a0;
    this.b0 = this.b1 / 2;
    this.a1 = -2 * Math.cos(w) / a0;
    this.a2 = (1 - alpha) / a0;
    this.z1 = this.z2 = 0;
  }
  apply(x) {
    for (let i = 0; i < x.length; i++) {
      const v = x[i], y = this.b0 * v + this.z1;
      this.z1 = this.b1 * v - this.a1 * y + this.z2;
      this.z2 = this.b0 * v - this.a2 * y;
      x[i] = y;
    }
  }
}

/** Añade `block` al final de `buffer`, desplazando lo anterior. */
function slide(buffer, block) {
  const n = Math.min(block.length, buffer.length);
  buffer.copyWithin(0, n);
  buffer.set(block.subarray(block.length - n), buffer.length - n);
}

/** Tono de una sola cuerda. `process` devuelve Hz, o null si no hay una nota clara. */
export class PitchDetector {
  constructor(rate) {
    this.rate = rate;
    this.maxLag = Math.floor(rate / 60);
    this.minLag = Math.floor(rate / 500);
    this.window = Math.floor(rate / 15);
    this.buffer = new Float32Array(this.window + 2 * this.maxLag + 2);
    this.diff = new Float32Array(this.maxLag + 2);
    this.lowPass = new LowPass(1500, rate, Math.SQRT1_2);
    this.filled = 0;
  }

  process(block) {
    const clean = Float32Array.from(block);
    this.lowPass.apply(clean);
    slide(this.buffer, clean);
    this.filled += clean.length;
    return this.filled < this.buffer.length ? null : this.detect();
  }

  detect() {
    const { buffer, diff, maxLag } = this;
    let energy = 0;
    for (const v of buffer) energy += v * v;
    if (Math.sqrt(energy / buffer.length) < 0.002) return null;

    let running = 0;
    diff[0] = 1;
    for (let lag = 1; lag <= maxLag; lag++) {
      const sum = this.difference(lag);
      running += sum;
      diff[lag] = running > 0 ? sum * lag / running : 1;
    }
    let lag = this.minLag;
    while (lag < maxLag && diff[lag] >= 0.15) lag++;
    if (lag >= maxLag) return null;
    while (lag + 1 < maxLag && diff[lag + 1] < diff[lag]) lag++;
    const period = lag + vertex(diff[lag - 1], diff[lag], diff[lag + 1]);

    // Mide otra vez a varios ciclos de distancia: el error se reparte entre todos ellos.
    const cycles = Math.floor(2 * maxLag / period);
    const far = Math.min(Math.round(cycles * period), 2 * maxLag);
    const shift = vertex(this.difference(far - 1), this.difference(far), this.difference(far + 1));
    return this.rate * cycles / (far + shift);
  }

  difference(lag) {
    const { buffer, window } = this;
    let sum = 0;
    for (let i = 0; i < window; i++) {
      const d = buffer[i] - buffer[i + lag];
      sum += d * d;
    }
    return sum;
  }
}

/** Posición del mínimo de la parábola que pasa por tres puntos vecinos. */
function vertex(a, b, c) {
  const den = a - 2 * b + c;
  return den > 0 ? Math.max(-1, Math.min(1, 0.5 * (a - c) / den)) : 0;
}

export const RATE = 11025;
const SIZE = 8192;
const HOP = 2048;
export const SECONDS_PER_FRAME = HOP / RATE;

/** Pasa audio mono de cualquier frecuencia a RATE, bloque a bloque. */
export class Downsampler {
  constructor(inputRate) {
    this.step = inputRate / RATE;
    this.filters = inputRate > RATE ? [0.5176, 0.7071, 1.9319].map((q) => new LowPass(3200, inputRate, q)) : [];
    this.next = 0;
    this.last = 0;
  }
  process(block) {
    const x = Float32Array.from(block);
    for (const f of this.filters) f.apply(x);
    const out = new Float32Array(Math.floor(x.length / this.step) + 2);
    let n = 0;
    while (this.next < x.length) {
      const i = Math.floor(this.next), prev = i === 0 ? this.last : x[i - 1];
      out[n++] = prev + (x[i] - prev) * (this.next - i);
      this.next += this.step;
    }
    this.next -= x.length;
    if (x.length) this.last = x[x.length - 1];
    return out.subarray(0, n);
  }
}

const COS = new Float32Array(SIZE / 2).map((_, i) => Math.cos(2 * Math.PI * i / SIZE));
const SIN = new Float32Array(SIZE / 2).map((_, i) => Math.sin(2 * Math.PI * i / SIZE));

function fft(re, im) {
  const n = SIZE;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) { j ^= bit; bit >>= 1; }
    j |= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len / 2, step = n / len;
    for (let start = 0; start < n; start += len) {
      for (let k = 0; k < half; k++) {
        const c = COS[k * step], s = -SIN[k * step], a = start + k, b = a + half;
        const xr = re[b] * c - im[b] * s, xi = re[b] * s + im[b] * c;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
}

/** Corta el audio en ventanas y extrae de cada una sus picos: tono (semitonos MIDI) y peso. */
export class ChordFeatures {
  constructor() {
    this.ring = new Float32Array(SIZE);
    this.hann = new Float32Array(SIZE).map((_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / SIZE));
    this.re = new Float32Array(SIZE);
    this.im = new Float32Array(SIZE);
    this.mag = new Float32Array(SIZE / 2);
    this.sums = new Float64Array(SIZE / 2 + 1);
    this.pending = SIZE / 2; // la primera ventana queda centrada en t = 0
  }

  push(samples, onFrame) {
    let pos = 0;
    while (pos < samples.length) {
      const n = Math.min(this.pending, samples.length - pos);
      slide(this.ring, samples.subarray(pos, pos + n));
      pos += n;
      this.pending -= n;
      if (this.pending === 0) {
        this.pending = HOP;
        onFrame(this.analyze());
      }
    }
  }

  analyze() {
    const { ring, hann, re, im, mag, sums } = this;
    let energy = 0;
    for (const v of ring) energy += v * v;
    if (Math.sqrt(energy / SIZE) < 0.001) return [];

    for (let i = 0; i < SIZE; i++) { re[i] = ring[i] * hann[i]; im[i] = 0; }
    fft(re, im);
    const lo = Math.floor(62 * SIZE / RATE), hi = Math.floor(2000 * SIZE / RATE), near = 30;
    let top = 0;
    for (let i = 0; i <= hi + near; i++) {
      mag[i] = Math.hypot(re[i], im[i]);
      sums[i + 1] = sums[i] + mag[i];
      if (i >= lo && i <= hi && mag[i] > top) top = mag[i];
    }
    const peaks = [];
    for (let i = lo; i <= hi; i++) {
      const a = mag[i - 1], b = mag[i], c = mag[i + 1];
      if (b < top * 0.01 || b <= a || b < c) continue;
      // Un pico de verdad sobresale de lo que lo rodea; el ruido no.
      const from = Math.max(0, i - near), to = i + near + 1;
      if (b < 4 * (sums[to] - sums[from]) / (to - from)) continue;
      const den = a - 2 * b + c, shift = den ? 0.5 * (a - c) / den : 0;
      peaks.push({ pitch: 69 + 12 * Math.log2((i + shift) * RATE / SIZE / 440), weight: Math.sqrt(b / top) });
    }
    return peaks;
  }
}

/** Cuánto se desvía una grabación de La = 440 Hz, en semitonos (-0,5 a 0,5). */
class Tuning {
  x = 0;
  y = 0;
  add(frame) {
    for (const { pitch, weight } of frame) {
      const angle = 2 * Math.PI * (pitch - Math.round(pitch));
      this.x += weight * Math.cos(angle);
      this.y += weight * Math.sin(angle);
    }
  }
  get offset() { return Math.atan2(this.y, this.x) / (2 * Math.PI); }
}

const NONE = CHORDS.length;
const STATES = NONE + 1;
const SWITCH_COST = 0.5;

function normalize(v) {
  const len = Math.hypot(...v);
  return len > 0 ? v.map((x) => x / len) : v;
}

// Cada nota del acorde aporta también sus armónicos (quinta y tercera de la propia nota).
const TEMPLATES = CHORDS.map((chord) => {
  const t = new Array(12).fill(0);
  for (const n of chord.notes) { t[n] += 1; t[(n + 7) % 12] += 0.25; t[(n + 4) % 12] += 0.1; }
  return normalize(t);
});

function scores(frame, tuning) {
  const out = new Float32Array(STATES);
  if (!frame.length) { out[NONE] = 1; return out; }
  let chroma = new Array(12).fill(0);
  const bass = new Array(12).fill(0);
  for (const { pitch, weight } of frame) {
    const p = pitch - tuning, note = Math.round(p), pc = mod12(note);
    const w = weight * Math.cos(Math.PI * Math.abs(p - note));
    if (note < 52) bass[pc] += w;
    if (note >= 40) chroma[pc] += w;
  }
  chroma = normalize(chroma);
  const bassMax = Math.max(...bass);
  CHORDS.forEach((chord, c) => {
    let dot = 0;
    for (let k = 0; k < 12; k++) dot += chroma[k] * TEMPLATES[c][k];
    if (bassMax > 0) dot += 0.06 * bass[chord.root] / bassMax;
    out[c] = dot - (chord.seventh ? 0.03 : 0);
  });
  out[NONE] = 0.62;
  return out;
}

function best(v) {
  let b = 0;
  for (let i = 1; i < v.length; i++) if (v[i] > v[b]) b = i;
  return b;
}

function step(delta, score, back) {
  const top = best(delta), jump = delta[top] - SWITCH_COST;
  for (let s = 0; s < STATES; s++) {
    const stay = delta[s] >= jump;
    if (back) back[s] = stay ? s : top;
    delta[s] = (stay ? delta[s] : jump) + score[s];
  }
  const max = delta[best(delta)]; // evita que los números crezcan sin fin
  for (let s = 0; s < STATES; s++) delta[s] -= max;
}

function viterbi(all) {
  const delta = new Float32Array(STATES);
  const back = all.map((s) => { const b = new Uint8Array(STATES); step(delta, s, b); return b; });
  const path = new Uint8Array(all.length);
  path[path.length - 1] = best(delta);
  for (let i = path.length - 1; i > 0; i--) path[i - 1] = back[i][path[i]];
  return path;
}

/** Acordes propios de una tonalidad mayor y su relativa menor (4 = dominante de la menor). */
function belongs(chord, key) {
  const degree = mod12(chord.root - key);
  return (chord.minor ? [2, 4, 9] : [0, 4, 5, 7]).includes(degree);
}

/** Analiza una canción completa: [{ chord (índice en CHORDS), start, end }] en segundos, sin silencios. */
export function recognize(frames) {
  if (!frames.length) return [];
  const tuning = new Tuning();
  frames.forEach((f) => tuning.add(f));
  const all = frames.map((f) => scores(f, tuning.offset));

  // Primera pasada para deducir la tonalidad; la segunda favorece un poco sus acordes.
  const first = viterbi(all);
  const fit = LETTERS.map((_, key) => first.reduce((n, c) => n + (c !== NONE && belongs(CHORDS[c], key)), 0));
  const key = best(fit);
  CHORDS.forEach((chord, c) => { if (belongs(chord, key)) for (const s of all) s[c] += 0.03; });
  const path = viterbi(all);

  const out = [];
  let from = 0;
  for (let i = 1; i <= path.length; i++) {
    if (i < path.length && path[i] === path[from]) continue;
    // La ventana i está centrada en su instante: el cambio cae a medio camino entre dos.
    if (path[from] !== NONE) out.push({
      chord: path[from],
      start: Math.max(0, (from - 0.5) * SECONDS_PER_FRAME),
      end: (i - 0.5) * SECONDS_PER_FRAME,
    });
    from = i;
  }
  return out;
}

/** Versión en directo: índice del acorde más probable hasta el momento, o null. */
export class LiveRecognizer {
  delta = new Float32Array(STATES);
  tuning = new Tuning();
  next(frame) {
    this.tuning.add(frame);
    step(this.delta, scores(frame, this.tuning.offset), null);
    const c = best(this.delta);
    return c === NONE ? null : c;
  }
}
