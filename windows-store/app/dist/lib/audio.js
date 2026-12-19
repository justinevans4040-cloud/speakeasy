// Microphone capture at 16 kHz plus a voice-activity segmenter that cuts speech into phrases.
export const SAMPLE_RATE = 16000;
export const FRAME = 512;
export const FRAME_MS = (FRAME / SAMPLE_RATE) * 1000;

export class Microphone {
  constructor() {
    this.ctx = null;
    this.stream = null;
    this.node = null;
    this.source = null;
    this.onFrame = () => {};
  }

  async start({ deviceId = "default", noiseSuppression = true, echoCancellation = true, autoGainControl = true } = {}) {
    // Build the audio graph first so the very first syllable after the click is captured.
    this.ctx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: "interactive" });
    await this.ctx.audioWorklet.addModule("./audio-processor.js");
    if (this.ctx.state === "suspended") await this.ctx.resume().catch(() => {});
    const audio = { channelCount: 1, noiseSuppression, echoCancellation, autoGainControl };
    if (deviceId && deviceId !== "default") audio.deviceId = { exact: deviceId };
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
    } catch (err) {
      if (err.name === "OverconstrainedError" && audio.deviceId) {
        delete audio.deviceId; // the chosen microphone was unplugged; fall back to the default one
        this.stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
        this.fellBack = true;
      } else {
        try { await this.ctx.close(); } catch {}
        this.ctx = null;
        throw err;
      }
    }
    try {
      this.source = this.ctx.createMediaStreamSource(this.stream);
      this.node = new AudioWorkletNode(this.ctx, "speakeasy-capture", { numberOfInputs: 1, numberOfOutputs: 0 });
    } catch (err) {
      this.stream.getTracks().forEach((t) => t.stop());
      try { await this.ctx.close(); } catch {}
      this.ctx = this.stream = null;
      throw err;
    }
    this.node.port.onmessage = (e) => this.onFrame(e.data.frame, e.data.rms);
    this.source.connect(this.node);
    const track = this.stream.getAudioTracks()[0];
    this.label = track?.label || "Microphone";
    track?.addEventListener("ended", () => this.onEnded && this.onEnded());
    return this;
  }

  async stop() {
    try { this.source?.disconnect(); } catch {}
    try { this.node?.disconnect(); } catch {}
    if (this.node) this.node.port.onmessage = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    try { await this.ctx?.close(); } catch {}
    this.ctx = this.stream = this.node = this.source = null;
  }
}

// Adaptive energy VAD. Sensitivity 1..10 (10 = picks up the quietest speech).
export class Segmenter {
  constructor({ sensitivity = 5, pauseMs = 800, maxSegmentMs = 24000, onStart, onEnd, onProgress, onSettle }) {
    this.configure({ sensitivity, pauseMs, maxSegmentMs });
    this.onStart = onStart || (() => {});
    this.onEnd = onEnd || (() => {});
    this.onProgress = onProgress || (() => {});
    // Fires when the silence after a short-breath cut grows into a full pause (a real sentence end).
    this.onSettle = onSettle || (() => {});
    this.afterBreath = false;
    this.quietRun = 0;
    this.noise = 0.004;
    this.ring = []; // pre-roll frames
    this.preRoll = Math.round(320 / FRAME_MS);
    this.frames = [];
    this.inSpeech = false;
    this.loudRun = 0;
    this.silentRun = 0;
    this.t = 0;
    this.segStart = 0;
    this.rmsSum = 0;
    this.voicedFrames = 0;
    this.speechMs = 0;
  }

  configure({ sensitivity, pauseMs, maxSegmentMs }) {
    const s = Math.min(10, Math.max(1, Number(sensitivity) || 5));
    this.factor = 3.3 - 0.23 * (s - 1);
    this.minAbs = 0.0035 + (10 - s) * 0.0011;
    this.pauseFrames = Math.max(6, Math.round((Number(pauseMs) || 800) / FRAME_MS));
    this.maxFrames = Math.round((maxSegmentMs || this.maxSegmentMs || 24000) / FRAME_MS);
    if (maxSegmentMs) this.maxSegmentMs = maxSegmentMs;
  }

  threshold() { return Math.max(this.minAbs, this.noise * this.factor); }

  push(frame, rms) {
    const thr = this.threshold();
    const loud = rms > thr;
    this.t += FRAME_MS;
    if (!this.inSpeech) {
      this.noise = Math.min(0.05, Math.max(0.0008, this.noise * 0.96 + rms * 0.04));
      this.ring.push(frame);
      if (this.ring.length > this.preRoll) this.ring.shift();
      this.loudRun = loud ? this.loudRun + 1 : 0;
      this.quietRun = loud ? 0 : this.quietRun + 1;
      if (this.afterBreath && this.quietRun >= this.pauseFrames) { this.afterBreath = false; this.onSettle(); }
      if (this.loudRun >= 3) {
        this.afterBreath = false;
        this.inSpeech = true;
        this.frames = this.ring.slice();
        this.ring = [];
        this.segStart = this.t - this.frames.length * FRAME_MS;
        this.silentRun = 0;
        this.rmsSum = 0;
        this.voicedFrames = 0;
        this.onStart({ start: this.segStart });
      }
      return;
    }
    this.frames.push(frame);
    if (loud) { this.silentRun = 0; this.rmsSum += rms; this.voicedFrames++; } else this.silentRun++;
    this.onProgress({ frames: this.frames.length });
    // Long phrases are cut at shorter breaths so text keeps landing while someone talks
    // continuously: the full pause up to 9 s, ~290 ms after 9 s, ~190 ms after 15 s.
    const segMs = this.frames.length * FRAME_MS;
    const needed = segMs > 15000 ? Math.min(this.pauseFrames, 6) : segMs > 9000 ? Math.min(this.pauseFrames, 9) : this.pauseFrames;
    if (this.silentRun >= needed || this.frames.length >= this.maxFrames) {
      this.finish(this.frames.length >= this.maxFrames ? "max" : this.silentRun >= this.pauseFrames ? "pause" : "breath");
    }
  }

  // Current in-progress audio (for live preview).
  current() {
    return this.inSpeech ? concat(this.frames) : null;
  }

  finish(reason = "stop") {
    if (!this.inSpeech) return;
    // Trim most of the trailing silence but keep ~200 ms so the last word isn't clipped.
    const keepTail = Math.round(200 / FRAME_MS);
    const trim = Math.max(0, this.silentRun - keepTail);
    const frames = trim ? this.frames.slice(0, this.frames.length - trim) : this.frames;
    const audio = concat(frames);
    const end = this.segStart + frames.length * FRAME_MS;
    const meanRms = this.voicedFrames ? this.rmsSum / this.voicedFrames : 0;
    this.speechMs += this.voicedFrames * FRAME_MS;
    const silentBeforeReset = this.silentRun;
    this.inSpeech = false;
    this.frames = [];
    this.loudRun = 0;
    this.silentRun = 0;
    this.afterBreath = reason === "breath" || reason === "max";
    this.quietRun = silentBeforeReset;
    if (reason === "stop") this.afterBreath = false;
    if (this.voicedFrames >= 4) this.onEnd({ audio, start: this.segStart, end, meanRms, reason, voicedMs: this.voicedFrames * FRAME_MS });
  }
}

export function concat(frames) {
  const len = frames.reduce((n, f) => n + f.length, 0);
  const out = new Float32Array(len);
  let o = 0;
  for (const f of frames) { out.set(f, o); o += f.length; }
  return out;
}
