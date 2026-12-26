// Analiza una canción entera sin congelar la pantalla.
import { ChordFeatures, Downsampler, recognize } from './dsp.js';

onmessage = ({ data: { samples, rate } }) => {
  const down = new Downsampler(rate);
  const features = new ChordFeatures();
  const frames = [];
  const block = rate; // un segundo
  for (let i = 0; i < samples.length; i += block) {
    features.push(down.process(samples.subarray(i, i + block)), (f) => frames.push(f));
    if (i % (block * 5) === 0) postMessage({ progress: i / samples.length });
  }
  features.push(new Float32Array(4096), (f) => frames.push(f)); // para analizar también el final
  postMessage({ segments: recognize(frames) });
};
