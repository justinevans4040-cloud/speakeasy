// Speech recognition worker: loads a Whisper model from SpeakEasy's local model store and transcribes 16 kHz audio.
import { env, pipeline } from "./vendor/transformers/transformers.min.js";

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = "/models/";
env.useBrowserCache = false;
env.backends.onnx.wasm.wasmPaths = "/vendor/transformers/";
const cores = self.navigator?.hardwareConcurrency || 2;
env.backends.onnx.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(8, cores - 1)) : 1;

let asr = null;
let loadedId = null;
let loading = null;

async function load(id) {
  if (asr && loadedId === id) return;
  if (loading && loading.id === id) return loading.promise;
  const started = performance.now();
  const promise = (async () => {
    if (asr) { try { await asr.dispose?.(); } catch {} }
    asr = null;
    loadedId = null;
    asr = await pipeline("automatic-speech-recognition", id, {
      quantized: true,
      progress_callback: (p) => {
        if (p?.status === "progress") self.postMessage({ type: "progress", id, file: p.file, pct: p.progress });
      },
    });
    loadedId = id;
    const pipelineMs = Math.round(performance.now() - started);
    // Warm-up pass so the first real phrase is fast. Silence makes Whisper ramble, so cap it hard.
    await asr(new Float32Array(16000), { chunk_length_s: 30, max_new_tokens: 4 });
    self.postMessage({ type: "loaded", id, pipelineMs, ms: Math.round(performance.now() - started), threads: env.backends.onnx.wasm.numThreads, isolated: self.crossOriginIsolated });
  })();
  loading = { id, promise };
  try { await promise; } finally { loading = null; }
}

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    if (msg.type === "load") {
      await load(msg.model);
      self.postMessage({ type: "ready", reqId: msg.reqId, id: msg.model });
    } else if (msg.type === "transcribe") {
      await load(msg.model);
      const t0 = performance.now();
      const seconds = msg.audio.length / 16000;
      // Cap decoding to what a person can say in this much audio (fast talkers ~4 words/s,
      // ~1.6 tokens/word) so a runaway repetition loop can't stall the queue.
      const opts = { chunk_length_s: 30, stride_length_s: 5, return_timestamps: false, max_new_tokens: Math.min(440, Math.ceil(seconds * 7) + 16) };
      if (msg.multilingual) {
        opts.task = msg.translate ? "translate" : "transcribe";
        if (msg.language && !msg.translate) opts.language = msg.language;
      }
      const out = await asr(msg.audio, opts);
      self.postMessage({ type: "result", reqId: msg.reqId, text: (out?.text || "").trim(), ms: Math.round(performance.now() - t0) });
    }
  } catch (err) {
    self.postMessage({ type: "error", reqId: msg.reqId, message: String(err?.message || err) });
  }
};
