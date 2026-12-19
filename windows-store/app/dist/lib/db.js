// Session library in IndexedDB (SpeakEasy's private storage on this PC).
const DB_NAME = "speakeasy";
const VERSION = 1;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("sessions")) db.createObjectStore("sessions", { keyPath: "id" }).createIndex("updatedAt", "updatedAt");
      if (!db.objectStoreNames.contains("audio")) db.createObjectStore("audio", { keyPath: "id" }).createIndex("sessionId", "sessionId");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    let fnResult;
    try { fnResult = fn(s); } catch (e) { try { t.abort(); } catch {} return reject(e); }
    Promise.resolve(fnResult).then((v) => { out = v; }, (e) => { try { t.abort(); } catch {} reject(e); });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const sessions = {
  put: (s) => tx("sessions", "readwrite", (st) => reqP(st.put(s))),
  get: (id) => tx("sessions", "readonly", (st) => reqP(st.get(id))),
  all: async () => (await tx("sessions", "readonly", (st) => reqP(st.getAll()))).sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""))),
  remove: async (id) => {
    await tx("sessions", "readwrite", (st) => reqP(st.delete(id)));
    const clips = await audio.forSession(id);
    await Promise.all(clips.map((c) => audio.remove(c.id)));
  },
  clear: async () => { await tx("sessions", "readwrite", (st) => reqP(st.clear())); await tx("audio", "readwrite", (st) => reqP(st.clear())); },
};

export const audio = {
  put: (clip) => tx("audio", "readwrite", (st) => reqP(st.put(clip))),
  forSession: (sessionId) => tx("audio", "readonly", (st) => reqP(st.index("sessionId").getAll(sessionId))),
  remove: (id) => tx("audio", "readwrite", (st) => reqP(st.delete(id))),
};

export function newId() {
  return `${Date.now().toString(36)}-${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`;
}
