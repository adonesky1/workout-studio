// Browser-storage persistence for saved routines, recents, favorites,
// settings and an in-progress workout. Storage is injectable for tests, and
// every access is guarded: private mode or a full quota never breaks the app.
import { validateRoutine } from './model.js';

const KEYS = {
  routines: 'ws.routines.v1',
  recents: 'ws.recents.v1',
  favorites: 'ws.favorites.v1',
  settings: 'ws.settings.v1',
  session: 'ws.session.v1',
};

export const DEFAULT_SETTINGS = { sound: true, wakeLock: true, leadIn: 5 };

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}

export function uid() {
  return 'r' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
}

export function createStore(storage) {
  let backend = storage;
  let persistent = true;
  if (!backend) {
    try { backend = globalThis.localStorage; backend.setItem('ws.probe', '1'); backend.removeItem('ws.probe'); }
    catch { backend = memoryStorage(); persistent = false; }
  }

  const read = (k, fallback) => {
    try { const v = backend.getItem(k); return v == null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  };
  const write = (k, v) => {
    try { backend.setItem(k, JSON.stringify(v)); return true; }
    catch { persistent = false; return false; }
  };

  function listRoutines() {
    const raw = read(KEYS.routines, []);
    if (!Array.isArray(raw)) return [];
    // Defensive: drop anything that no longer validates (e.g. hand-edited storage).
    return raw.filter((r) => {
      try { validateRoutine(r, 'Routine', { allowEmpty: true }); return typeof r.id === 'string'; } catch { return false; }
    }).map((r) => ({ ...r, kind: 'mine' }));
  }

  function saveAll(list) {
    return write(KEYS.routines, list.map(({ kind, ...r }) => r));
  }

  function getRoutine(id) {
    return listRoutines().find((r) => r.id === id) || null;
  }

  function upsertRoutine(r) {
    const list = listRoutines();
    const now = Date.now();
    const { kind, ...clean } = r;
    const i = list.findIndex((x) => x.id === clean.id);
    if (i >= 0) {
      list[i] = { ...list[i], ...clean, updatedAt: now };
    } else {
      clean.id = clean.id || uid();
      list.unshift({ ...clean, createdAt: now, updatedAt: now });
    }
    saveAll(list);
    return clean.id;
  }

  function createRoutine(fields) {
    const id = uid();
    const routine = {
      id,
      name: fields.name || 'New routine',
      rounds: fields.rounds || 1,
      note: fields.note || '',
      entries: (fields.entries || []).map((e) => ({ ...e })),
      basedOn: fields.basedOn || null,
    };
    const list = listRoutines();
    const now = Date.now();
    list.unshift({ ...routine, createdAt: now, updatedAt: now });
    saveAll(list);
    return id;
  }

  function uniqueName(name) {
    const names = new Set(listRoutines().map((r) => r.name));
    if (!names.has(name)) return name;
    let n = 2;
    while (names.has(`${name} (${n})`)) n++;
    return `${name} (${n})`;
  }

  function deleteRoutine(id) {
    const list = listRoutines();
    const idx = list.findIndex((r) => r.id === id);
    if (idx < 0) return null;
    const [removed] = list.splice(idx, 1);
    saveAll(list);
    setFavorite(`m:${id}`, false);
    return { routine: removed, index: idx };
  }

  function restoreRoutine({ routine, index }) {
    const list = listRoutines();
    list.splice(Math.min(index, list.length), 0, routine);
    saveAll(list);
  }

  // Imports never touch existing routines: each gets a new id and a unique name.
  function importRoutines(validated) {
    const ids = [];
    for (const r of validated.slice().reverse()) {
      ids.unshift(createRoutine({ ...r, name: uniqueName(r.name) }));
    }
    return ids;
  }

  function recents() { const v = read(KEYS.recents, []); return Array.isArray(v) ? v : []; }
  function addRecent(ref) {
    const list = recents().filter((x) => x.ref !== ref);
    list.unshift({ ref, at: Date.now() });
    write(KEYS.recents, list.slice(0, 12));
  }

  function favorites() { const v = read(KEYS.favorites, []); return Array.isArray(v) ? v : []; }
  function isFavorite(ref) { return favorites().includes(ref); }
  function setFavorite(ref, on) {
    const set = new Set(favorites());
    if (on) set.add(ref); else set.delete(ref);
    write(KEYS.favorites, [...set]);
  }

  function settings() { return { ...DEFAULT_SETTINGS, ...read(KEYS.settings, {}) }; }
  function setSettings(patch) { write(KEYS.settings, { ...settings(), ...patch }); }

  function saveSession(data) { write(KEYS.session, data); }
  function loadSession() { return read(KEYS.session, null); }
  function clearSession() { try { backend.removeItem(KEYS.session); } catch { /* ignore */ } }

  return {
    get persistent() { return persistent; },
    listRoutines, getRoutine, upsertRoutine, createRoutine, deleteRoutine, restoreRoutine,
    importRoutines, uniqueName,
    recents, addRecent, favorites, isFavorite, setFavorite,
    settings, setSettings, saveSession, loadSession, clearSession,
  };
}
