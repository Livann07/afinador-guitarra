// node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { CHORDS, ChordFeatures, Downsampler, PitchDetector, STRINGS, recognize } from '../dsp.js';

const pluck = (notes, seconds, rate) => new Float32Array(Math.floor(rate * seconds)).map((_, i) => {
  const t = i / rate;
  let y = 0;
  for (const hz of notes) for (let h = 1; h <= 6; h++) y += Math.sin(2 * Math.PI * hz * h * t + h) / h * Math.exp(-t * h * 0.4);
  return y * 0.05;
});

test('cada diagrama contiene solo las notas de su acorde', () => {
  for (const c of CHORDS) {
    const sounding = c.frets.flatMap((f, s) => (f < 0 ? [] : [([4, 9, 2, 7, 11, 4][s] + f) % 12]));
    assert.ok(sounding.every((n) => c.notes.includes(n)), c.symbol);
    // La quinta se puede omitir, como en el C7 abierto de siempre.
    assert.ok(c.notes.every((n) => sounding.includes(n) || n === (c.root + 7) % 12), c.symbol);
    assert.equal(sounding[0], c.root, c.symbol);
  }
});

for (const rate of [44100, 48000]) {
  test(`el afinador falla menos de un cent a ${rate} Hz`, () => {
    for (const s of STRINGS) for (const off of [-80, -7, 0, 12]) {
      const hz = s.hz * 2 ** (off / 1200), d = new PitchDetector(rate), x = pluck([hz], 1, rate);
      let n = 0;
      for (let i = 0; i + 2048 <= x.length; i += 2048) {
        const f = d.process(x.subarray(i, i + 2048));
        if (f !== null) { n++; assert.ok(Math.abs(1200 * Math.log2(f / hz)) < 1); }
      }
      assert.ok(n > 8);
    }
  });

  test(`reconoce una progresión a ${rate} Hz`, () => {
    const names = ['G', 'Em', 'C', 'D', 'Am', 'E7'];
    const down = new Downsampler(rate), features = new ChordFeatures(), frames = [];
    for (const name of names) {
      const { frets } = CHORDS.find((c) => c.symbol === name);
      const x = pluck(STRINGS.flatMap((s, i) => (frets[i] < 0 ? [] : [s.hz * 2 ** (frets[i] / 12)])), 2, rate);
      for (let i = 0; i < x.length; i += 3000) features.push(down.process(x.subarray(i, i + 3000)), (f) => frames.push(f));
    }
    assert.deepEqual(recognize(frames).map((s) => CHORDS[s.chord].symbol), names);
  });
}

test('el silencio no da nota ni acordes', () => {
  const d = new PitchDetector(44100);
  for (let i = 0; i < 10; i++) assert.equal(d.process(new Float32Array(2048)), null);
  assert.deepEqual(recognize([]), []);
});
