// Junta el audio del micrófono en bloques de 2048 muestras y los envía a la página.
class MicBlocks extends AudioWorkletProcessor {
  block = new Float32Array(2048);
  filled = 0;
  process([input]) {
    const x = input[0];
    if (!x) return true;
    this.block.set(x, this.filled);
    this.filled += x.length;
    if (this.filled === this.block.length) {
      this.port.postMessage(this.block);
      this.filled = 0;
    }
    return true;
  }
}
registerProcessor('mic-blocks', MicBlocks);
