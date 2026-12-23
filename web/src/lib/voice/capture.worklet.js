/** Forwards microphone samples in 20 ms blocks to the main thread. */
const BLOCK = Math.round(sampleRate / 50);

class Capture extends AudioWorkletProcessor {
  #block = new Float32Array(BLOCK);
  #filled = 0;

  process([input]) {
    const samples = input?.[0];
    if (!samples) return true;
    let offset = 0;
    while (offset < samples.length) {
      const count = Math.min(BLOCK - this.#filled, samples.length - offset);
      this.#block.set(samples.subarray(offset, offset + count), this.#filled);
      this.#filled += count;
      offset += count;
      if (this.#filled === BLOCK) {
        const full = this.#block;
        this.#block = new Float32Array(BLOCK);
        this.#filled = 0;
        this.port.postMessage(full, [full.buffer]);
      }
    }
    return true;
  }
}

registerProcessor('fire-moss-capture', Capture);
