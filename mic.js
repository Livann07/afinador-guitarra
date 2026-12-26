// Micrófono sin filtros de voz, que deforman la música.
let context, stream, node, source, turn = 0;

export async function start(onBlock) {
  stop();
  const mine = ++turn;
  context ??= new (window.AudioContext || window.webkitAudioContext)();
  // Se reanuda ya, dentro del toque del usuario: iOS lo exige.
  const resumed = context.resume();
  context.loaded ??= context.audioWorklet.addModule('mic-worklet.js');
  const got = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
  });
  if (mine !== turn) { got.getTracks().forEach((t) => t.stop()); return null; }
  stream = got;
  await Promise.all([resumed, context.loaded]);
  if (mine !== turn) return null;
  source = context.createMediaStreamSource(stream);
  node = new AudioWorkletNode(context, 'mic-blocks', { numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
  node.port.onmessage = (e) => { if (mine === turn) onBlock(e.data); };
  source.connect(node).connect(context.destination); // la salida es silencio; mantiene vivo el nodo
  return context.sampleRate;
}

export function stop() {
  turn++;
  node?.disconnect();
  source?.disconnect();
  stream?.getTracks().forEach((t) => t.stop());
  node = source = stream = undefined;
}

export function explain(error) {
  if (!window.isSecureContext) return 'El micrófono solo funciona si abres la app con una dirección https.';
  if (error?.name === 'NotAllowedError') return 'El micrófono está bloqueado. Permítelo en los ajustes del navegador para esta página.';
  if (error?.name === 'NotFoundError') return 'No encuentro ningún micrófono en este dispositivo.';
  return 'No puedo usar el micrófono. Cierra otras apps que lo estén usando.';
}
