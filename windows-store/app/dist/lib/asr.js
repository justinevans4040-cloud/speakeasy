// Client for asr-worker.js with a two-lane queue: final phrases always run before previews.
export class Recognizer {
  constructor() {
    this.reqId = 1;
    this.pending = new Map();
    this.finals = [];
    this.preview = null;
    this.busy = false;
    this.busyKind = null;
    this.onProgress = () => {};
    this.onLoaded = () => {};
    this.loadedId = null;
    this._spawn();
  }

  _spawn() {
    this.worker = new Worker(new URL("../asr-worker.js", import.meta.url), { type: "module" });
    this.worker.onmessage = (e) => this._message(e.data);
    this.worker.onerror = (e) => {
      // A crashed worker must not wedge the queue: reject everything in flight or
      // waiting, reset state, and respawn so the next phrase can load fresh.
      const err = new Error(e.message || "Speech engine crashed");
      for (const [, p] of this.pending) p.reject(err);
      this.pending.clear();
      for (const job of this.finals.splice(0)) job.reject(err);
      if (this.preview) { this.preview.resolve(null); this.preview = null; }
      this.busy = false;
      this.busyKind = null;
      this.loadedId = null;
      try { this.worker.terminate(); } catch {}
      this._spawn();
    };
  }

  _message(m) {
    if (m.type === "progress") return this.onProgress(m);
    if (m.type === "loaded") { this.loadedId = m.id; this.lastLoad = m; return this.onLoaded(m); }
    const p = this.pending.get(m.reqId);
    if (!p) return;
    this.pending.delete(m.reqId);
    this.busy = false;
    this.busyKind = null;
    if (m.type === "error") p.reject(new Error(m.message)); else p.resolve(m);
    this._pump();
  }

  _post(msg) {
    return new Promise((resolve, reject) => {
      const reqId = this.reqId++;
      this.pending.set(reqId, { resolve, reject });
      this.busy = true;
      this.worker.postMessage({ ...msg, reqId }, msg.audio ? [msg.audio.buffer] : []);
    });
  }

  _pump() {
    if (this.busy) return;
    const job = this.finals.shift() || (this.preview ? (() => { const p = this.preview; this.preview = null; return p; })() : null);
    if (!job) return;
    this.busyKind = job.preview ? "preview" : "final";
    this._post(job.msg).then(job.resolve, job.reject);
  }

  // Final jobs waiting or running (preview jobs excluded).
  get backlog() { return this.finals.length + (this.busy && this.busyKind === "final" ? 1 : 0); }

  load(model) {
    return new Promise((resolve, reject) => {
      this.finals.push({ msg: { type: "load", model }, resolve, reject });
      this._pump();
    });
  }

  transcribe(audio, opts) {
    return new Promise((resolve, reject) => {
      this.finals.push({ msg: { type: "transcribe", audio, ...opts }, resolve, reject });
      this._pump();
    });
  }

  // Only the latest preview request is kept; it is dropped if a final arrives first.
  previewTranscribe(audio, opts) {
    if (this.preview) this.preview.resolve(null);
    return new Promise((resolve, reject) => {
      this.preview = { preview: true, msg: { type: "transcribe", audio, ...opts }, resolve, reject };
      this._pump();
    });
  }

  get idle() { return !this.busy && !this.finals.length; }
}
