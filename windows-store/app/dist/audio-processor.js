// Runs on the audio thread. The AudioContext runs at 16 kHz, so frames arrive ready for Whisper.
// Posts 512-sample frames (32 ms) with their RMS level.
class SpeakEasyCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 512;
    this.buf = new Float32Array(this.size);
    this.n = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    let i = 0;
    while (i < ch.length) {
      const take = Math.min(this.size - this.n, ch.length - i);
      this.buf.set(ch.subarray(i, i + take), this.n);
      this.n += take;
      i += take;
      if (this.n === this.size) {
        let sum = 0;
        for (let k = 0; k < this.size; k++) sum += this.buf[k] * this.buf[k];
        const frame = this.buf.slice(0);
        this.port.postMessage({ frame, rms: Math.sqrt(sum / this.size) }, [frame.buffer]);
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor("speakeasy-capture", SpeakEasyCapture);
