// Pure data layer: catalog access, routine normalization, estimates,
// validation, import/export and shareable links. No DOM access here so it
// can be unit-tested in Node.
import CATALOG from './catalog-data.js';

export const catalog = CATALOG;
export const sources = CATALOG.sources;
export const exercises = CATALOG.exercises;
export const starterRoutines = CATALOG.starter_routines;

export const exerciseById = new Map(exercises.map((e) => [e.id, e]));
export const starterById = new Map(starterRoutines.map((r) => [r.id, r]));

// Deep-link aliases kept from the published app.
export const PRESET_ALIASES = {
  'hip-knee-mobility': 'starter-hip-knee-daily',
  'hip-knee-strength': 'starter-hip-knee-strength',
};

export const MODES = ['reps', 'time', 'emom'];
export const LIMITS = {
  nameLen: 80,
  sideLen: 40,
  noteLen: 2000,
  rounds: [1, 50],
  reps: [1, 500],
  work: [1, 3600],
  rest: [0, 3600],
  entries: 200,
  routines: 200,
  importBytes: 512 * 1024,
  linkChars: 6000,
};

// ---------- Source & evidence helpers ----------

export function sourceOf(ex) {
  return typeof ex.source === 'number' ? sources[ex.source] : null;
}

export function sourceKind(src) {
  if (!src) return 'none';
  if (src.type === 'article') return 'article';
  if (src.type === 'external-video') return 'external-video';
  return 'youtube';
}

export function youtubeIdFor(ex) {
  const src = sourceOf(ex);
  if (sourceKind(src) !== 'youtube') return null;
  return src.id;
}

// Sources the published app flagged as needing visual review / source-only.
export const REVIEW_FLAGGED_SOURCES = new Set([9, 18]);

// Where an exercise card's dose comes from. Labels are deliberately plain.
export const DOSE_ORIGIN_LABEL = {
  source: 'From source',
  claim: 'Source claim',
  label: 'From on-screen label',
  app: 'App suggestion',
  adapted: 'App-adapted template',
  unspecified: 'Not specified by source',
};

export function doseOrigin(ex) {
  const dose = ex.dose || '';
  if (/not (specified|stated)/i.test(dose)) return 'unspecified';
  if (/suggested/i.test(dose) || /suggested app interval/i.test(ex.note || '')) return 'app';
  switch (ex.source) {
    case 0: case 1: case 3: case 19: return 'source';
    case 2: return 'claim';
    case 20: return 'label';
    case 4: case 8: return 'unspecified';
    case 10: case 11: case 12: case 13: case 14: case 15: return 'adapted';
    default: return 'app';
  }
}

// ---------- Exercise enrichment ----------

export function equipmentTags(text) {
  const t = (text || '').toLowerCase();
  const tags = new Set();
  if (t.includes('kettlebell')) tags.add('Kettlebell');
  if (t.includes('dumbbell')) tags.add('Dumbbell');
  if (t.includes('chair')) tags.add('Chair');
  if (t.includes('band') || t.includes('strap')) tags.add('Band or strap');
  if (t.includes('pull-up bar')) tags.add('Pull-up bar');
  if (t.includes('rope')) tags.add('Rope');
  if (t.includes('towel')) tags.add('Towel (optional)');
  if (!tags.size || t.startsWith('bodyweight') || t.startsWith('none')) {
    if (!tags.has('Kettlebell') && !tags.has('Dumbbell')) tags.add('No equipment');
  }
  return [...tags];
}

const REGION_WORDS = [
  ['chest', /pec|chest/i],
  ['shoulders', /delt|shoulder|rotator|trapez|traps|serratus/i],
  ['arms', /bicep|tricep|brachial|forearm|grip/i],
  ['back', /lat|rhomboid|erector|upper back|back/i],
  ['core', /abdom|oblique|trunk|core/i],
  ['legs', /glute|hamstring|quad|adductor|calves|calf|hip|knee/i],
];

// Regions shown on the schematic muscle map. Uses the seed `regions` when
// present; otherwise infers from primary muscle labels (marked as inferred).
export function muscleRegions(ex) {
  if (Array.isArray(ex.regions)) return { regions: ex.regions, inferred: false };
  const found = new Set();
  for (const m of ex.primary || []) {
    for (const [region, re] of REGION_WORDS) if (re.test(m)) found.add(region);
  }
  return { regions: [...found], inferred: true };
}

// Group key for search results: variants of one movement share a key but
// remain separate cards.
export function variantKey(name) {
  return name
    .toLowerCase()
    .split(' · ')[0]
    .replace(/\(.*?\)/g, '')
    .replace(/^(seated|supported seated|single-arm|two-hand|close-grip|narrow-grip)\s+/, '')
    .replace(/^kettlebell\s+/, '')
    .trim();
}

export function searchExercises(query) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return exercises.slice();
  const terms = q.split(/\s+/);
  return exercises.filter((ex) => {
    const src = sourceOf(ex);
    const hay = [
      ex.id, ex.name, ex.equipment, ex.pattern, ex.dose,
      ...(ex.primary || []), ...(ex.secondary || []), ...(ex.stabilizers || []),
      ...(ex.regions || []), src?.name, src?.id,
    ].filter(Boolean).join(' ').toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
}

export function groupVariants(list) {
  const groups = new Map();
  for (const ex of list) {
    const k = variantKey(ex.name);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(ex);
  }
  return [...groups.values()];
}

// ---------- Starter metadata (app-side, never mixed into seed fields) ----------

export const STARTER_META = {
  'starter-kettlebell-emom': { group: 'train', effort: 'Conditioning', tags: ['Full body', 'Conditioning'], origin: 'source',
    originText: 'Reps, intervals and the minute-five rest come from the source video.' },
  'starter-12': { group: 'train', effort: 'Strength', tags: ['Full body', 'Strength'], origin: 'app' },
  'starter-20': { group: 'train', effort: 'Conditioning', tags: ['Full body', 'Conditioning'], origin: 'app' },
  'starter-upper': { group: 'train', effort: 'Strength', tags: ['Upper body', 'Strength'], origin: 'app' },
  'starter-back': { group: 'train', effort: 'Strength', tags: ['Lower body', 'Strength'], origin: 'app' },
  'starter-core': { group: 'train', effort: 'Core', tags: ['Core'], origin: 'app' },
  'starter-morning-mobility': { group: 'mobility', effort: 'Mobility', tags: ['Mobility', 'Full body'], origin: 'source',
    originText: 'Moves, reps and holds follow the clip’s on-screen labels. The 10-second transitions are app defaults and rep-set times are estimates.' },
  'starter-hip-knee-daily': { group: 'knee', effort: 'Gentle mobility', tags: ['Mobility', 'Lower body'], origin: 'app' },
  'starter-hip-knee-strength': { group: 'knee', effort: 'Gentle strength', tags: ['Lower body', 'Strength'], origin: 'app' },
  'starter-seated': { group: 'knee', effort: 'Gentle', tags: ['Upper body', 'Mobility'], origin: 'app', extraEquipment: ['Chair'] },
  'starter-seated-strength': { group: 'knee', effort: 'Seated strength', tags: ['Upper body', 'Strength'], origin: 'app', extraEquipment: ['Chair'] },
};

export const GROUPS = [
  { id: 'train', title: 'Strength & conditioning', blurb: 'Ready-to-run kettlebell and bodyweight sessions.' },
  { id: 'mobility', title: 'Mobility', blurb: 'Loosen up. General mobility, not rehab.' },
  { id: 'knee', title: 'Knee-friendly & PT supplements', blurb: 'Gentle and seated options. Follow your clinician’s restrictions.' },
];

export const APP_TEMPLATE_TEXT = 'App-designed starting template, not a creator protocol or rehab plan.';

// ---------- Routine normalization ----------

function clampInt(v, [lo, hi], fallback) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
}

// Historical starter entries without a mode default to reps / 10 reps, as in
// the published app. This is ONLY applied to seed starters.
export function normalizeStarterEntry(e) {
  const mode = e.mode || 'reps';
  return {
    id: e.id,
    side: e.side || '',
    mode,
    reps: e.reps ?? 10,
    work: e.work ?? (mode === 'emom' ? 60 : 30),
    rest: e.rest ?? 0,
    legacyDefault: !e.mode,
  };
}

export function starterAsRoutine(r) {
  return {
    id: r.id,
    kind: 'starter',
    name: r.name,
    focus: r.focus || '',
    rounds: r.rounds || 1,
    note: r.note || '',
    notice: r.notice || '',
    entries: r.entries.map(normalizeStarterEntry),
  };
}

export function resolvePresetId(id) {
  const key = PRESET_ALIASES[id] || id;
  return starterById.has(key) ? key : null;
}

export function getStarter(id) {
  const key = resolvePresetId(id);
  return key ? starterAsRoutine(starterById.get(key)) : null;
}

export function allStarters() {
  return starterRoutines.map(starterAsRoutine);
}

// ---------- Estimates ----------

export function entrySeconds(e) {
  if (e.mode === 'emom') return (e.work || 60) + (e.rest || 0);
  if (e.mode === 'time') return (e.work || 0) + (e.rest || 0);
  // reps: `work` holds the estimated time for the set
  const est = e.work || Math.max(10, (e.reps || 10) * 3);
  return est + (e.rest || 0);
}

export function estimate(routine) {
  const per = routine.entries.reduce((s, e) => s + entrySeconds(e), 0);
  const seconds = per * (routine.rounds || 1);
  const approximate = routine.entries.some((e) => e.mode === 'reps');
  return { seconds, approximate };
}

export function formatDuration(seconds, approximate = false) {
  const m = Math.round(seconds / 60);
  let txt;
  if (seconds < 60) txt = `${seconds} sec`;
  else if (m < 60) txt = `${m} min`;
  else txt = `${Math.floor(m / 60)} h ${m % 60} min`;
  return (approximate ? '≈ ' : '') + txt;
}

export function formatClock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatElapsed(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function doseText(e) {
  if (e.mode === 'emom') return `${e.reps} reps · ${e.work}s window`;
  if (e.mode === 'time') return `${e.work} sec`;
  return `${e.reps} reps`;
}

export function routineEquipment(routine) {
  const tags = new Set();
  for (const e of routine.entries) {
    const ex = exerciseById.get(e.id);
    if (ex) equipmentTags(ex.equipment).forEach((t) => tags.add(t));
  }
  const meta = STARTER_META[routine.id];
  (meta?.extraEquipment || []).forEach((t) => tags.add(t));
  const real = [...tags].filter((t) => t !== 'No equipment' && t !== 'Towel (optional)');
  if (real.length) return real;
  return tags.has('Towel (optional)') ? ['No equipment', 'Towel (optional)'] : ['No equipment'];
}

export function durationBucket(seconds) {
  if (seconds <= 12 * 60) return 'short';
  if (seconds <= 22 * 60) return 'medium';
  return 'long';
}

// ---------- Plan flattening ----------

export function flattenPlan(routine) {
  const sets = [];
  const rounds = routine.rounds || 1;
  for (let r = 0; r < rounds; r++) {
    routine.entries.forEach((e, idx) => {
      sets.push({
        round: r + 1,
        rounds,
        entry: idx,
        id: e.id,
        side: e.side || '',
        mode: e.mode,
        reps: e.reps,
        work: e.work,
        rest: e.rest || 0,
      });
    });
  }
  return sets;
}

// ---------- Validation, import, export ----------

export class ValidationError extends Error {
  constructor(messages) {
    super(messages.join('\n'));
    this.messages = messages;
  }
}

// Validates a user/imported routine. Does NOT infer legacy defaults: mode is
// required (unless the entry is part of a seed starter, which never flows here).
export function validateRoutine(input, where = 'Routine', { allowEmpty = false } = {}) {
  const errs = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ValidationError([`${where}: expected an object.`]);
  }
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name) errs.push(`${where}: name is required.`);
  if (name.length > LIMITS.nameLen) errs.push(`${where}: name is longer than ${LIMITS.nameLen} characters.`);
  const rounds = Number(input.rounds ?? 1);
  if (!Number.isInteger(rounds) || rounds < LIMITS.rounds[0] || rounds > LIMITS.rounds[1]) {
    errs.push(`${where}: rounds must be a whole number from ${LIMITS.rounds[0]} to ${LIMITS.rounds[1]}.`);
  }
  if (!Array.isArray(input.entries) || (input.entries.length === 0 && !allowEmpty)) errs.push(`${where}: entries must be a non-empty list.`);
  else if (input.entries.length > LIMITS.entries) errs.push(`${where}: more than ${LIMITS.entries} entries.`);
  const note = typeof input.note === 'string' ? input.note : '';
  if (note.length > LIMITS.noteLen) errs.push(`${where}: note is too long.`);
  const entries = [];
  (Array.isArray(input.entries) ? input.entries : []).slice(0, LIMITS.entries).forEach((e, i) => {
    const at = `${where}, entry ${i + 1}`;
    if (!e || typeof e !== 'object') { errs.push(`${at}: expected an object.`); return; }
    if (typeof e.id !== 'string' || !exerciseById.has(e.id)) { errs.push(`${at}: unknown exercise id “${String(e.id).slice(0, 40)}”.`); return; }
    if (!MODES.includes(e.mode)) { errs.push(`${at}: mode must be reps, time or emom.`); return; }
    const side = e.side == null ? '' : e.side;
    if (typeof side !== 'string' || side.length > LIMITS.sideLen) { errs.push(`${at}: side label must be text up to ${LIMITS.sideLen} characters.`); return; }
    const num = (k, range, required) => {
      const v = e[k];
      if (v == null) { if (required) errs.push(`${at}: ${k} is required.`); return undefined; }
      if (!Number.isInteger(v) || v < range[0] || v > range[1]) { errs.push(`${at}: ${k} must be a whole number from ${range[0]} to ${range[1]}.`); return undefined; }
      return v;
    };
    const reps = num('reps', LIMITS.reps, e.mode !== 'time');
    const work = num('work', LIMITS.work, e.mode !== 'reps');
    const rest = num('rest', LIMITS.rest, false);
    entries.push({
      id: e.id,
      side: side.trim(),
      mode: e.mode,
      reps: reps ?? (e.mode === 'time' ? undefined : 10),
      work: work ?? (e.mode === 'reps' ? Math.max(10, (reps || 10) * 3) : 30),
      rest: rest ?? 0,
    });
  });
  if (errs.length) throw new ValidationError(errs);
  return { name, rounds, entries, note };
}

export const EXPORT_FORMAT = 'workout-studio-routines';

export function exportRoutines(routines) {
  return {
    format: EXPORT_FORMAT,
    version: 1,
    exportedAt: new Date().toISOString(),
    routines: routines.map((r) => ({
      name: r.name,
      rounds: r.rounds,
      note: r.note || '',
      entries: r.entries.map((e) => {
        const out = { id: e.id, side: e.side || '', mode: e.mode };
        if (e.mode !== 'time') out.reps = e.reps;
        out.work = e.work;
        out.rest = e.rest || 0;
        return out;
      }),
    })),
  };
}

// Accepts our export envelope, a bare array of routines, or a single routine.
export function parseImport(text) {
  if (typeof text !== 'string') throw new ValidationError(['Import must be JSON text.']);
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > LIMITS.importBytes) throw new ValidationError([`File is too large (${Math.round(bytes / 1024)} KB; limit ${LIMITS.importBytes / 1024} KB).`]);
  let data;
  try { data = JSON.parse(text); } catch { throw new ValidationError(['That isn’t valid JSON.']); }
  let list;
  if (Array.isArray(data)) list = data;
  else if (data && Array.isArray(data.routines)) {
    if (data.format && data.format !== EXPORT_FORMAT) throw new ValidationError([`Unknown format “${String(data.format).slice(0, 40)}”.`]);
    list = data.routines;
  } else if (data && Array.isArray(data.entries)) list = [data];
  else throw new ValidationError(['No routines found in this file.']);
  if (!list.length) throw new ValidationError(['No routines found in this file.']);
  if (list.length > LIMITS.routines) throw new ValidationError([`Too many routines (limit ${LIMITS.routines}).`]);
  const errs = [];
  const ok = [];
  list.forEach((r, i) => {
    try { ok.push(validateRoutine(r, `Routine ${i + 1}${r && typeof r.name === 'string' ? ` (“${r.name.slice(0, 30)}”)` : ''}`)); }
    catch (e) { if (e instanceof ValidationError) errs.push(...e.messages); else throw e; }
  });
  if (errs.length) throw new ValidationError(errs);
  return ok;
}

// ---------- Shareable links ----------

function b64urlEncode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(s) {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new ValidationError(['Link data is malformed.']);
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

// Compact tuple form keeps links short: [id, side, mode(r/t/e), reps, work, rest]
const MODE_CODE = { reps: 'r', time: 't', emom: 'e' };
const CODE_MODE = { r: 'reps', t: 'time', e: 'emom' };

export function encodeRoutineLink(routine) {
  const payload = {
    v: 1,
    n: routine.name,
    r: routine.rounds,
    e: routine.entries.map((e) => [e.id, e.side || '', MODE_CODE[e.mode], e.mode === 'time' ? 0 : e.reps, e.work, e.rest || 0]),
  };
  return b64urlEncode(JSON.stringify(payload));
}

export function decodeRoutineLink(param) {
  if (typeof param !== 'string' || !param) throw new ValidationError(['Link is empty.']);
  if (param.length > LIMITS.linkChars) throw new ValidationError(['Link is too long.']);
  let p;
  try { p = JSON.parse(b64urlDecode(param)); } catch (e) {
    if (e instanceof ValidationError) throw e;
    throw new ValidationError(['Link data is malformed.']);
  }
  if (!p || p.v !== 1 || !Array.isArray(p.e)) throw new ValidationError(['Link data is malformed.']);
  const routine = {
    name: p.n,
    rounds: p.r,
    entries: p.e.map((t) => (Array.isArray(t) ? {
      id: t[0], side: t[1], mode: CODE_MODE[t[2]],
      ...(t[2] === 't' ? {} : { reps: t[3] }), work: t[4], rest: t[5],
    } : null)),
  };
  return validateRoutine(routine, 'Shared routine');
}

export function buildShareUrl(base, routine) {
  const u = new URL(base);
  u.search = '';
  u.hash = '';
  if (routine.kind === 'starter') u.searchParams.set('routine', routine.id);
  else u.searchParams.set('plan', encodeRoutineLink(routine));
  return u.toString();
}

// Parses ?routine= / ?plan= from a query string. Returns {kind, routine} or
// {error} or null when there is nothing to open.
export function routineFromQuery(search) {
  const params = new URLSearchParams(search || '');
  if (params.has('routine')) {
    const id = params.get('routine');
    const r = getStarter(id);
    return r ? { kind: 'starter', routine: r } : { error: `No starter routine called “${String(id).slice(0, 40)}”.` };
  }
  if (params.has('plan')) {
    try {
      const r = decodeRoutineLink(params.get('plan'));
      return { kind: 'link', routine: { ...r, id: 'link', kind: 'link' } };
    } catch (e) {
      return { error: e instanceof ValidationError ? e.messages.join(' ') : 'Link could not be read.' };
    }
  }
  return null;
}

// ---------- Integrity checks (used by tests and a dev self-check) ----------

export function integrityReport() {
  const problems = [];
  for (const r of starterRoutines) {
    for (const e of r.entries) {
      if (!exerciseById.has(e.id)) problems.push(`${r.id} references missing ${e.id}`);
    }
  }
  for (const ex of exercises) {
    if (typeof ex.source !== 'number' || !sources[ex.source]) problems.push(`${ex.id} has bad source index`);
  }
  return {
    exercises: exercises.length,
    sources: sources.length,
    presets: starterRoutines.length,
    problems,
  };
}
