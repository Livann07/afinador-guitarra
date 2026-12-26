import { CHORDS, ChordFeatures, Downsampler, LiveRecognizer, PitchDetector, STRINGS } from './dsp.js';
import * as mic from './mic.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}) => Object.assign(document.createElement(tag), props);
/** Solo escribe si cambia, para que los lectores de pantalla no lo repitan. */
const say = (node, text) => { if (node.textContent !== text) node.textContent = text; };

let wakeLock;
async function stayAwake(on) {
  if (!on) { wakeLock?.release(); wakeLock = undefined; return; }
  try { wakeLock ??= await navigator.wakeLock?.request('screen'); } catch { /* batería baja: no pasa nada */ }
}

// ---------- Afinador

const IN_TUNE = 5;
const cents = (a, b) => 1200 * Math.log2(a / b);
const tuner = { on: false, locked: null, tuned: new Set(), recent: [], heard: 0, steady: 0 };

$('gauge').innerHTML = Array.from({ length: 21 }, (_, i) => {
  const c = i * 5 - 50, length = c === 0 ? 28 : c % 25 === 0 ? 20 : 13;
  return `<line class="${Math.abs(c) <= 5 ? 'mid' : ''}" y1="-145" y2="${length - 145}" transform="rotate(${c * 1.3})"/>`;
}).join('') + '<g id="needle"><line y1="0" y2="-108"/><circle r="8"/></g>';

const stringButtons = STRINGS.map((s) => {
  const b = el('button', { onclick: () => {
    tuner.locked = tuner.locked === s ? null : s;
    if (tuner.on) idle(); else paintStrings(null);
  } });
  $('strings').append(b);
  return b;
});

async function startTuner() {
  let detector;
  tuner.on = true;
  $('tuner-start').hidden = true;
  idle();
  try {
    const rate = await mic.start((block) => { if (detector) onPitch(detector.process(block)); });
    if (rate) { detector = new PitchDetector(rate); stayAwake(true); }
  } catch (e) {
    mic.stop();
    tuner.on = false;
    clearTuner();
    say($('tuner-status'), mic.explain(e));
    $('tuner-start').hidden = false;
  }
}

function onPitch(hz) {
  const now = performance.now();
  const { recent } = tuner;
  if (hz === null) {
    if (recent.length && now - tuner.heard > 1500) idle();
    return;
  }
  tuner.heard = now;
  // Cuerda nueva: se descarta lo anterior. Si no, la mediana elimina saltos sueltos.
  if (recent.length && Math.abs(cents(hz, recent.at(-1))) > 80) { recent.length = 0; tuner.steady = 0; }
  recent.push(hz);
  if (recent.length > 5) recent.shift();
  if (recent.length < 3) return;
  const pitch = [...recent].sort((a, b) => a - b)[recent.length >> 1];

  const near = (s) => Math.abs(cents(pitch, s.hz));
  const string = tuner.locked ?? STRINGS.reduce((a, b) => (near(b) < near(a) ? b : a));
  const off = cents(pitch, string.hz), good = Math.abs(off) <= IN_TUNE, rounded = Math.round(off);
  tuner.steady = good ? tuner.steady + 1 : 0;
  if (tuner.steady >= 8) tuner.tuned.add(string);
  else if (Math.abs(off) > 2 * IN_TUNE) tuner.tuned.delete(string);

  $('note').textContent = string.name;
  $('note').style.color = good ? 'var(--good)' : 'var(--text)';
  $('detail').textContent = `${string.number}ª cuerda (${string.letter})  ·  ${rounded > 0 ? '+' : ''}${rounded} cents`;
  $('gauge').setAttribute('class', good ? 'on good' : 'on');
  $('needle').style.transform = `rotate(${Math.max(-50, Math.min(50, off)) * 1.3}deg)`;
  say($('tuner-status'), good ? '¡Afinada!' : off < 0 ? 'Está baja: aprieta la cuerda' : 'Está alta: afloja la cuerda');
  $('tuner-status').style.color = good ? 'var(--good)' : '';
  paintStrings(string);
}

function clearTuner() {
  tuner.recent.length = 0;
  tuner.steady = 0;
  const s = tuner.locked;
  $('note').textContent = s?.name ?? '–';
  $('note').style.color = '';
  $('detail').textContent = s ? `${s.number}ª cuerda (${s.letter})` : '';
  $('gauge').setAttribute('class', '');
  $('needle').style.transform = '';
  $('tuner-status').style.color = '';
  paintStrings(null);
}

function idle() {
  clearTuner();
  say($('tuner-status'), tuner.locked ? `Toca la ${tuner.locked.number}ª cuerda` : 'Toca una cuerda');
}

function paintStrings(sounding) {
  STRINGS.forEach((s, i) => {
    const b = stringButtons[i], tuned = tuner.tuned.has(s);
    say(b, `${s.name}\n${s.number}ª${tuned ? ' ✓' : ''}`);
    b.className = tuned ? 'tuned' : s === sounding ? 'sounding' : '';
    b.setAttribute('aria-pressed', s === tuner.locked);
    b.setAttribute('aria-label', `${s.number}ª cuerda, ${s.name}${tuned ? ', afinada' : ''}`);
  });
  say($('hint'), tuner.locked ? 'Cuerda fijada. Toca el botón otra vez para volver al modo automático.'
    : 'Detecto la cuerda sola. Toca un botón para fijar una.');
}

// ---------- Acordes

const HELP = 'Busca los acordes por el nombre, o deja que los saque del sonido: escuchando la canción o abriendo un archivo de audio.';
const audio = $('audio');
let mode = 'ready'; // ready | listening | analyzing
let segments = [], chips = [], used = new Set(), current = -1, live = null, candidate = null, job = 0, worker = null;

/** Dibuja dónde poner los dedos. La 6ª cuerda (grave) queda a la izquierda. */
function diagram({ frets, spoken }) {
  const pressed = frets.filter((f) => f > 0), low = Math.min(...pressed);
  const first = Math.max(...pressed) <= 4 ? 1 : low;
  const x = (s) => 28 + s * 17, y = (f) => 19 + (f - first + 0.5) * 30;
  let out = '';
  for (let s = 0; s < 6; s++) out += `<path d="M${x(s)} 19V139" stroke="var(--line)" stroke-width="1.5"/>`;
  for (let f = 0; f <= 4; f++) out += `<path d="M28 ${19 + f * 30}H113" stroke="var(--line)" stroke-width="1.5"/>`;
  out += first === 1 ? '<path d="M27 19H114" stroke="var(--muted)" stroke-width="4"/>'
    : `<text x="13" y="38" fill="var(--text)" font-size="13" text-anchor="middle">${first}</text>`;
  const played = frets.map((f, s) => s).filter((s) => frets[s] >= 0);
  if (played.every((s) => frets[s] > 0) && frets[played[0]] === low && frets[played.at(-1)] === low)
    out += `<path d="M${x(played[0])} ${y(low)}H${x(played.at(-1))}" stroke="var(--accent)" stroke-width="14" stroke-linecap="round"/>`;
  frets.forEach((f, s) => {
    out += f > 0 ? `<circle cx="${x(s)}" cy="${y(f)}" r="7" fill="var(--accent)"/>`
      : f === 0 ? `<circle cx="${x(s)}" cy="9" r="3.5" fill="none" stroke="var(--muted)" stroke-width="1.5"/>`
        : `<path d="M${x(s) - 3} 6l6 6m0-6l-6 6" stroke="var(--muted)" stroke-width="1.5"/>`;
  });
  const label = `${spoken}. Trastes de la sexta a la primera cuerda: ${frets.map((f) => (f < 0 ? 'no tocar' : f || 'al aire')).join(', ')}`;
  return `<svg viewBox="0 0 126 146" role="img" aria-label="${label}">${out}</svg>`;
}

function show(chord) {
  $('diagram').innerHTML = diagram(chord);
  $('symbol').textContent = chord.symbol;
  $('spoken').textContent = chord.spoken;
}

function mark(i) {
  chips[current]?.removeAttribute('aria-current');
  current = i;
  chips[i]?.setAttribute('aria-current', 'true');
}

function addChip(chord, start) {
  const i = chips.length;
  const time = start === undefined ? '' : `${Math.floor(start / 60)}:${String(Math.floor(start % 60)).padStart(2, '0')}  `;
  const chip = el('button', { textContent: time + chord.symbol, onclick: () => {
    if (mode === 'listening') return;
    if (segments[i]) audio.currentTime = segments[i].start;
    show(chord);
    mark(i);
  } });
  chip.setAttribute('aria-label', `${chord.spoken}${time && `, ${time.trim()}`}`);
  chips.push(chip);
  $('timeline').append(chip);
  if (!used.has(chord)) {
    used.add(chord);
    const card = el('figure');
    card.innerHTML = chord.symbol + diagram(chord);
    $('used').append(card);
  }
}

function render() {
  $('listen').textContent = mode === 'listening' ? 'Detener' : 'Escuchar';
  $('listen').disabled = mode === 'analyzing';
  $('open').textContent = mode === 'analyzing' ? 'Cancelar' : 'Abrir archivo';
  $('results').hidden = !chips.length;
  $('play').hidden = !audio.src;
  $('play').textContent = audio.paused ? 'Reproducir' : 'Pausar';
}

function reset() {
  job++;
  worker?.terminate();
  worker = null;
  audio.pause();
  if (audio.src) { URL.revokeObjectURL(audio.src); audio.removeAttribute('src'); audio.load(); }
  segments = [];
  chips = [];
  used = new Set();
  current = -1;
  live = candidate = null;
  $('timeline').replaceChildren();
  $('used').replaceChildren();
}

async function startListening() {
  reset();
  mode = 'listening';
  say($('chords-status'), 'Escuchando… Pon la canción cerca del dispositivo');
  render();
  let down;
  const features = new ChordFeatures(), recognizer = new LiveRecognizer();
  try {
    const rate = await mic.start((block) => {
      if (down) features.push(down.process(block), (f) => onLive(recognizer.next(f)));
    });
    if (rate) { down = new Downsampler(rate); stayAwake(true); }
  } catch (e) {
    stopListening();
    say($('chords-status'), mic.explain(e));
  }
}

/** Un acorde cuenta cuando se repite en dos instantes seguidos. */
function onLive(c) {
  const confirmed = c !== null && c === candidate && c !== live;
  candidate = c;
  if (!confirmed) return;
  live = c;
  show(CHORDS[c]);
  addChip(CHORDS[c]);
  mark(chips.length - 1);
  render();
  $('scroll').scrollTop = $('scroll').scrollHeight;
}

function stopListening() {
  mic.stop();
  stayAwake(false);
  mode = 'ready';
  say($('chords-status'), chips.length ? 'Toca un acorde para ver cómo se hace'
    : 'No he reconocido ningún acorde. Sube el volumen o acerca el dispositivo.');
  render();
}

/** Descodifica a mono. A baja frecuencia si se puede, para gastar menos memoria. */
async function decode(file) {
  const bytes = await file.arrayBuffer();
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  let context;
  try { context = new Offline(1, 1, 11025); } catch { context = new Offline(1, 1, 44100); }
  const buffer = await context.decodeAudioData(bytes);
  const mono = new Float32Array(buffer.length);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const x = buffer.getChannelData(c);
    for (let i = 0; i < x.length; i++) mono[i] += x[i] / buffer.numberOfChannels;
  }
  return { samples: mono, rate: buffer.sampleRate };
}

async function analyze(file) {
  if (mode === 'listening') stopListening();
  reset();
  const mine = job;
  mode = 'analyzing';
  say($('chords-status'), 'Analizando la canción…');
  render();
  let found = null;
  try {
    const song = await decode(file);
    if (mine !== job) return;
    found = await new Promise((resolve, reject) => {
      worker = new Worker('analyze-worker.js', { type: 'module' });
      worker.onerror = reject;
      worker.onmessage = ({ data }) => {
        if (data.segments) resolve(data.segments);
        else say($('chords-status'), `Analizando la canción… ${Math.round(data.progress * 100)} %`);
      };
      worker.postMessage(song, [song.samples.buffer]);
    });
  } catch (e) { // formato no compatible, archivo dañado o protegido
    console.warn(e);
  }
  if (mine !== job) return;
  worker?.terminate();
  worker = null;
  mode = 'ready';
  if (!found?.length) {
    say($('chords-status'), found ? 'No he encontrado acordes en este archivo'
      : 'No puedo leer este archivo. Prueba con un MP3, M4A o WAV.');
    render();
    return;
  }
  segments = found;
  for (const s of segments) addChip(CHORDS[s.chord], s.start);
  audio.src = URL.createObjectURL(file);
  show(CHORDS[segments[0].chord]);
  mark(0);
  say($('chords-status'), 'Reproduce la canción y sigue los acordes. Toca uno para saltar a él.');
  render();
}

function follow() {
  if (audio.paused) return;
  const i = segments.findLastIndex((s) => s.start <= audio.currentTime);
  if (i >= 0 && i !== current) {
    show(CHORDS[segments[i].chord]);
    mark(i);
    const box = $('scroll'), chip = chips[i];
    if (chip.offsetTop < box.scrollTop || chip.offsetTop + chip.offsetHeight > box.scrollTop + box.clientHeight)
      box.scrollTo({ top: chip.offsetTop - 8, behavior: 'smooth' });
  }
  requestAnimationFrame(follow);
}

$('search').onsubmit = (e) => {
  e.preventDefault();
  const q = $('query').value.trim();
  if (q) window.open(`https://www.google.com/search?q=${encodeURIComponent(`${q} acordes guitarra`)}`, '_blank', 'noopener');
};
$('listen').onclick = () => (mode === 'listening' ? stopListening() : startListening());
$('open').onclick = () => {
  if (mode !== 'analyzing') { $('file').click(); return; }
  reset();
  mode = 'ready';
  say($('chords-status'), HELP);
  render();
};
$('file').onchange = () => {
  const [file] = $('file').files;
  $('file').value = '';
  if (file) analyze(file);
};
$('play').onclick = () => {
  if (audio.paused) audio.play().catch(() => say($('chords-status'), 'No puedo reproducir este archivo'));
  else audio.pause();
};
audio.onplay = () => { render(); stayAwake(true); follow(); };
audio.onpause = () => { render(); stayAwake(false); };

// ---------- Pestañas e instalación

function select(name) {
  if ($('tuner').hidden === (name !== 'tuner')) return;
  for (const n of ['tuner', 'chords']) {
    $(n).hidden = n !== name;
    $(`tab-${n}`).setAttribute('aria-selected', n === name);
  }
  if (name === 'tuner') {
    if (mode === 'listening') stopListening();
    audio.pause();
    if (tuner.on) startTuner();
  } else {
    mic.stop();
    stayAwake(false);
  }
}
$('tuner-start').onclick = startTuner;
$('tab-tuner').onclick = () => select('tuner');
$('tab-chords').onclick = () => select('chords');

// En segundo plano no se escucha nada.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (mode === 'listening') stopListening();
    else mic.stop();
    stayAwake(false);
  } else if (tuner.on && !$('tuner').hidden) startTuner();
  else if (!audio.paused) stayAwake(true);
});

let installPrompt;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  $('install').hidden = false;
});
$('install').onclick = () => { installPrompt.prompt(); $('install').hidden = true; };
window.addEventListener('appinstalled', () => { $('install').hidden = true; });

paintStrings(null);
say($('chords-status'), HELP);
render();
navigator.serviceWorker?.register('sw.js');
