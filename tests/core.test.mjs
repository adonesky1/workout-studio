import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../js/model.js';
import * as E from '../js/engine.js';
import { createStore } from '../js/store.js';

const S = 1000;

// ---------- Catalog integrity ----------

test('catalog: 68 exercise cards, 21 sources, 11 presets', () => {
  const r = M.integrityReport();
  assert.equal(r.exercises, 68);
  assert.equal(r.sources, 21);
  assert.equal(r.presets, 11);
});

test('catalog: every preset entry references a real exercise and every card a real source', () => {
  assert.deepEqual(M.integrityReport().problems, []);
  for (const r of M.starterRoutines) for (const e of r.entries) assert.ok(M.exerciseById.has(e.id), e.id);
  assert.equal(new Set(M.exercises.map((e) => e.id)).size, 68, 'exercise ids unique');
});

test('catalog: preset shapes match the published app', () => {
  const shape = Object.fromEntries(M.starterRoutines.map((r) => [r.id, [r.rounds, r.entries.length]]));
  assert.deepEqual(shape, {
    'starter-seated-strength': [2, 5], 'starter-seated': [1, 4], 'starter-12': [3, 5], 'starter-upper': [3, 5],
    'starter-20': [4, 5], 'starter-back': [3, 5], 'starter-core': [2, 5], 'starter-hip-knee-daily': [1, 10],
    'starter-hip-knee-strength': [2, 5], 'starter-kettlebell-emom': [6, 4], 'starter-morning-mobility': [1, 21],
  });
});

test('catalog: every starter has app metadata', () => {
  for (const r of M.starterRoutines) assert.ok(M.STARTER_META[r.id], r.id);
});

test('legacy defaults: entries with no mode become reps / 10 reps (starters only)', () => {
  const r = M.getStarter('starter-12');
  assert.equal(r.entries[0].mode, 'reps');
  assert.equal(r.entries[0].reps, 10);
  assert.equal(r.entries[0].legacyDefault, true);
  assert.equal(r.entries[1].legacyDefault, false); // WS-028 has explicit reps mode
  assert.throws(() => M.validateRoutine({ name: 'x', rounds: 1, entries: [{ id: 'WS-003', work: 30 }] }), /mode/);
});

// ---------- Links ----------

test('links: ?routine= opens presets, including hip/knee aliases', () => {
  assert.equal(M.routineFromQuery('?routine=starter-kettlebell-emom').routine.id, 'starter-kettlebell-emom');
  assert.equal(M.routineFromQuery('?routine=hip-knee-mobility').routine.id, 'starter-hip-knee-daily');
  assert.equal(M.routineFromQuery('?routine=hip-knee-strength').routine.id, 'starter-hip-knee-strength');
  assert.equal(M.routineFromQuery('?routine=starter-hip-knee-daily').routine.id, 'starter-hip-knee-daily');
  assert.ok(M.routineFromQuery('?routine=nope').error);
  assert.equal(M.routineFromQuery(''), null);
});

test('links: custom plan round-trips reps, time and EMOM entries', () => {
  const routine = {
    name: 'Mixed <b>test</b> & “quotes”', rounds: 3, kind: 'mine',
    entries: [
      { id: 'WS-003', side: '', mode: 'reps', reps: 12, work: 36, rest: 30 },
      { id: 'WS-029', side: 'Left', mode: 'time', work: 30, rest: 15 },
      { id: 'EMOM-01', side: '', mode: 'emom', reps: 20, work: 60, rest: 0 },
    ],
  };
  const url = M.buildShareUrl('https://example.com/app/#/mine', routine);
  assert.match(url, /^https:\/\/example\.com\/app\/\?plan=/);
  const got = M.routineFromQuery(new URL(url).search);
  assert.equal(got.kind, 'link');
  assert.equal(got.routine.name, routine.name);
  assert.equal(got.routine.rounds, 3);
  assert.deepEqual(got.routine.entries, routine.entries.map((e) => ({ ...e, reps: e.mode === 'time' ? undefined : e.reps })));
  assert.equal(M.buildShareUrl('https://example.com/', { kind: 'starter', id: 'starter-12' }), 'https://example.com/?routine=starter-12');
});

test('links: malformed, unknown-id and oversized plans are rejected', () => {
  assert.ok(M.routineFromQuery('?plan=%%%').error);
  assert.ok(M.routineFromQuery('?plan=' + 'A'.repeat(7000)).error);
  const bad = Buffer.from(JSON.stringify({ v: 1, n: 'x', r: 1, e: [['EVIL-1', '', 'r', 10, 30, 0]] })).toString('base64url');
  assert.match(M.routineFromQuery('?plan=' + bad).error, /unknown exercise/);
  const range = Buffer.from(JSON.stringify({ v: 1, n: 'x', r: 999, e: [['WS-003', '', 'r', 10, 30, 0]] })).toString('base64url');
  assert.match(M.routineFromQuery('?plan=' + range).error, /rounds/);
});

// ---------- Import / export ----------

test('import/export: mixed-mode round trip is lossless', () => {
  const routines = [
    { name: 'A', rounds: 2, note: 'n', entries: [
      { id: 'WS-001', side: '', mode: 'reps', reps: 10, work: 30, rest: 30 },
      { id: 'HM-02', side: 'Right', mode: 'time', work: 40, rest: 10 },
      { id: 'EMOM-04', side: '', mode: 'emom', reps: 20, work: 60, rest: 60 },
    ] },
    M.getStarter('starter-morning-mobility'),
  ];
  const text = JSON.stringify(M.exportRoutines(routines));
  const back = M.parseImport(text);
  assert.equal(back.length, 2);
  assert.deepEqual(back[0].entries, routines[0].entries.map((e) => ({ ...e, reps: e.mode === 'time' ? undefined : e.reps })));
  assert.equal(back[1].entries.length, 21);
  // And again: export(import(x)) === x
  assert.deepEqual(M.exportRoutines(back).routines, JSON.parse(text).routines);
});

test('import: validates ids, modes, ranges and size; accepts single routine and arrays', () => {
  const one = { name: 'Solo', rounds: 1, entries: [{ id: 'WS-003', mode: 'time', work: 30, rest: 0 }] };
  assert.equal(M.parseImport(JSON.stringify(one)).length, 1);
  assert.equal(M.parseImport(JSON.stringify([one, one])).length, 2);
  assert.throws(() => M.parseImport('{oops'), /valid JSON/);
  assert.throws(() => M.parseImport(JSON.stringify({ ...one, entries: [{ id: 'ZZ', mode: 'time', work: 5 }] })), /unknown exercise/);
  assert.throws(() => M.parseImport(JSON.stringify({ ...one, entries: [{ id: 'WS-003', mode: 'sprint', work: 5 }] })), /mode/);
  assert.throws(() => M.parseImport(JSON.stringify({ ...one, entries: [{ id: 'WS-003', mode: 'time', work: 99999 }] })), /work/);
  assert.throws(() => M.parseImport(JSON.stringify({ ...one, entries: [{ id: 'WS-003', mode: 'reps', reps: 2.5 }] })), /reps/);
  assert.throws(() => M.parseImport(JSON.stringify({ ...one, name: 'x'.repeat(200) })), /name/);
  assert.throws(() => M.parseImport(' '.repeat(600 * 1024)), /too large/);
  assert.throws(() => M.parseImport(JSON.stringify({ format: 'other', routines: [one] })), /Unknown format/);
});

// ---------- Estimates ----------

test('estimates: EMOM preset is exactly 30 minutes; rep-based routines are marked approximate', () => {
  const emom = M.estimate(M.getStarter('starter-kettlebell-emom'));
  assert.deepEqual(emom, { seconds: 1800, approximate: false });
  assert.equal(M.estimate(M.getStarter('starter-12')).approximate, true);
  assert.equal(M.estimate(M.getStarter('starter-hip-knee-daily')).approximate, false);
});

// ---------- Engine: basic transitions ----------

const timeSet = (work, rest, extra = {}) => ({ id: 'WS-003', side: '', mode: 'time', work, rest, round: 1, rounds: 1, ...extra });
const repSet = (reps, rest, extra = {}) => ({ id: 'WS-001', side: '', mode: 'reps', reps, work: 30, rest, round: 1, rounds: 1, ...extra });

test('engine: timed set advances at zero into rest, then the next set', () => {
  let s = E.createSession([timeSet(30, 10), timeSet(20, 0)]);
  s = E.start(s, 0);
  assert.equal(s.phase, 'work');
  assert.equal(E.phaseRemaining(s, 29 * S), 1 * S);
  s = E.tick(s, 30 * S);
  assert.equal(s.phase, 'rest');
  assert.equal(s.statuses[0], 'done');
  s = E.tick(s, 40 * S);
  assert.equal(s.phase, 'work');
  assert.equal(s.i, 1);
  s = E.tick(s, 60 * S);
  assert.equal(s.phase, 'done');
  assert.deepEqual(E.summary(s), { done: 2, skipped: 0, partial: 0, unfinished: 0, total: 2, activeMs: 60 * S });
});

test('engine: rep set waits for Set complete, which starts the configured rest', () => {
  let s = E.start(E.createSession([repSet(10, 45), timeSet(30, 0)]), 0);
  s = E.tick(s, 500 * S);
  assert.equal(s.phase, 'work'); // open-ended
  assert.equal(E.phaseRemaining(s, 500 * S), null);
  s = E.setComplete(s, 500 * S);
  assert.equal(s.phase, 'rest');
  assert.equal(E.phaseRemaining(s, 500 * S), 45 * S);
  s = E.tick(s, 545 * S);
  assert.equal(s.phase, 'work');
  assert.equal(s.i, 1);
});

test('engine: lead-in counts down before the first set', () => {
  let s = E.start(E.createSession([timeSet(30, 0)], { leadIn: 5 }), 0);
  assert.equal(s.phase, 'lead');
  s = E.tick(s, 5 * S);
  assert.equal(s.phase, 'work');
  assert.equal(E.phaseRemaining(s, 5 * S), 30 * S);
});

test('engine: background gap is reconciled across several phases', () => {
  let s = E.start(E.createSession([timeSet(30, 10), timeSet(30, 10), timeSet(30, 10)]), 0);
  s = E.tick(s, 85 * S); // 30+10+30+10 = 80 → 5s into set 3
  assert.equal(s.i, 2);
  assert.equal(s.phase, 'work');
  assert.equal(E.phaseRemaining(s, 85 * S), 25 * S);
});

test('engine: pause freezes the clock; resume continues exactly', () => {
  let s = E.start(E.createSession([timeSet(30, 0)]), 0);
  s = E.pause(s, 10 * S);
  s = E.tick(s, 500 * S);
  assert.equal(E.phaseRemaining(s, 500 * S), 20 * S);
  s = E.resume(s, 500 * S);
  assert.equal(E.phaseRemaining(s, 505 * S), 15 * S);
  s = E.tick(s, 520 * S);
  assert.equal(s.phase, 'done');
  assert.equal(E.summary(s).activeMs, 30 * S);
});

// ---------- Engine: EMOM ----------

function emomSession() {
  return E.createSession(M.flattenPlan(M.getStarter('starter-kettlebell-emom')));
}

test('EMOM: preset has exactly six rounds of four sets', () => {
  const s = emomSession();
  assert.equal(s.sets.length, 24);
  assert.equal(Math.max(...s.sets.map((x) => x.round)), 6);
});

test('EMOM: Reps done rests for the remainder of the same interval', () => {
  let s = E.start(emomSession(), 0);
  s = E.repsDone(s, 22 * S);
  assert.equal(s.phase, 'emomRest');
  assert.equal(s.statuses[0], 'done');
  assert.equal(E.phaseRemaining(s, 22 * S), 38 * S);
  s = E.tick(s, 60 * S);
  assert.equal(s.phase, 'work');
  assert.equal(s.i, 1);
  assert.equal(E.phaseRemaining(s, 60 * S), 60 * S);
});

test('EMOM: window expiring without Reps done marks the set partial', () => {
  let s = E.start(emomSession(), 0);
  s = E.tick(s, 60 * S);
  assert.equal(s.statuses[0], 'partial');
  assert.equal(s.i, 1);
});

test('EMOM: minute five is a separate 60-second rest, including in round six; total is 30:00', () => {
  let s = E.start(emomSession(), 0);
  let t = 0;
  for (let k = 0; k < 24; k++) {
    s = E.repsDone(s, t + 15 * S);
    s = E.tick(s, t + 60 * S);
    t += 60 * S;
    if (s.sets[k].id === 'EMOM-04') {
      assert.equal(s.phase, 'rest', `rest after set ${k}`);
      assert.equal(E.phaseRemaining(s, t), 60 * S);
      s = E.tick(s, t + 60 * S);
      t += 60 * S;
    }
  }
  assert.equal(s.phase, 'done');
  assert.equal(t, 1800 * S);
  assert.equal(s.endedAt, 1800 * S);
  assert.equal(E.summary(s).done, 24);
});

test('EMOM: Reps done while paused does nothing until resumed', () => {
  let s = E.start(emomSession(), 0);
  s = E.pause(s, 10 * S);
  const p = E.primary(s, 20 * S); // primary while paused = resume
  assert.equal(p.paused, false);
  assert.equal(p.phase, 'work');
});

// ---------- Engine: skip / previous / jump ----------

test('Next skips directly to the next work set (rest skipped) and marks skipped', () => {
  let s = E.start(E.createSession([timeSet(30, 30), timeSet(30, 30), timeSet(30, 30)]), 0);
  s = E.next(s, 5 * S);
  assert.equal(s.phase, 'work');
  assert.equal(s.i, 1);
  assert.equal(s.statuses[0], 'skipped');
  assert.equal(E.phaseRemaining(s, 5 * S), 30 * S);
  s = E.tick(s, 35 * S); // set 2 done → rest
  assert.equal(s.phase, 'rest');
  s = E.next(s, 40 * S); // from rest → straight to work of set 3
  assert.equal(s.phase, 'work');
  assert.equal(s.i, 2);
  assert.equal(s.statuses[1], 'done');
});

test('Next and Previous while paused keep the pause and give a full target', () => {
  let s = E.start(E.createSession([timeSet(30, 10), timeSet(45, 10), timeSet(20, 10)]), 0);
  s = E.tick(s, 12 * S);
  s = E.pause(s, 12 * S);
  s = E.next(s, 100 * S);
  assert.equal(s.paused, true);
  assert.equal(s.i, 1);
  assert.equal(E.phaseRemaining(s, 999 * S), 45 * S);
  s = E.previous(s, 200 * S);
  assert.equal(s.paused, true);
  assert.equal(s.i, 0);
  assert.equal(s.phase, 'work');
  assert.equal(E.phaseRemaining(s, 999 * S), 30 * S);
  assert.equal(s.statuses[0], 'pending');
  s = E.resume(s, 300 * S);
  assert.equal(E.phaseRemaining(s, 310 * S), 20 * S);
});

test('Previous during rest restarts the set just finished; during work restarts the earlier set', () => {
  let s = E.start(E.createSession([timeSet(30, 10), timeSet(30, 10)]), 0);
  s = E.tick(s, 31 * S);
  assert.equal(s.phase, 'rest');
  s = E.previous(s, 32 * S);
  assert.equal(s.phase, 'work');
  assert.equal(s.i, 0);
  assert.equal(E.phaseRemaining(s, 32 * S), 30 * S);
  s = E.next(s, 33 * S);
  s = E.previous(s, 34 * S);
  assert.equal(s.i, 0);
  s = E.previous(s, 35 * S); // first set: restarts itself
  assert.equal(s.i, 0);
  assert.equal(E.phaseRemaining(s, 35 * S), 30 * S);
});

test('skip / previous across rounds (EMOM, paused)', () => {
  let s = E.start(emomSession(), 0);
  for (let k = 0; k < 3; k++) s = E.next(s, 1 * S); // now set 3 (EMOM-04, round 1)
  assert.equal(s.i, 3);
  s = E.pause(s, 2 * S);
  s = E.next(s, 3 * S); // into round 2, set 4, rest skipped
  assert.equal(s.i, 4);
  assert.equal(s.sets[s.i].round, 2);
  assert.equal(s.paused, true);
  assert.equal(E.phaseRemaining(s, 50 * S), 60 * S);
  s = E.previous(s, 4 * S); // back to round 1 last set
  assert.equal(s.i, 3);
  assert.equal(s.sets[s.i].round, 1);
  assert.equal(s.paused, true);
  // Previous from the rest after a round-6 final set
  let t = E.start(emomSession(), 0);
  t = E.jumpTo(t, 23, 0);
  t = E.repsDone(t, 10 * S);
  t = E.tick(t, 60 * S);
  assert.equal(t.phase, 'rest');
  assert.equal(t.sets[t.i].round, 6);
  t = E.previous(t, 61 * S);
  assert.equal(t.i, 23);
  assert.equal(t.phase, 'work');
  assert.equal(t.statuses[23], 'pending');
});

test('Next on the last set finishes; unfinished and skipped sets are distinguished', () => {
  let s = E.start(E.createSession([timeSet(30, 0), timeSet(30, 0), timeSet(30, 0)]), 0);
  s = E.tick(s, 30 * S); // set 1 done
  s = E.jumpTo(s, 2, 31 * S); // jump over set 2
  s = E.next(s, 32 * S);
  assert.equal(s.phase, 'done');
  const sum = E.summary(s);
  assert.equal(sum.done, 1);
  assert.equal(sum.skipped, 1);
  assert.equal(sum.unfinished, 1);
});

test('End early leaves remaining sets unfinished', () => {
  let s = E.start(E.createSession([timeSet(30, 0), timeSet(30, 0)]), 0);
  s = E.end(s, 10 * S);
  assert.equal(s.phase, 'done');
  assert.equal(E.summary(s).unfinished, 2);
});

// ---------- Editor persistence ----------

function memStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m };
}

test('editor persistence: create, edit, reorder, duplicate, delete + undo survive a reload', () => {
  const storage = memStorage();
  let store = createStore(storage);
  const base = M.getStarter('starter-core');
  const id = store.createRoutine({ name: 'My core', rounds: base.rounds, entries: base.entries, basedOn: base.id });
  let r = store.getRoutine(id);
  assert.equal(r.entries.length, 5);
  assert.deepEqual(r.entries.map((e) => e.id), base.entries.map((e) => e.id), 'starter entries intact');
  // edit: reorder, change mode, add EMOM entry
  const entries = r.entries.slice();
  [entries[0], entries[1]] = [entries[1], entries[0]];
  entries[2] = { ...entries[2], mode: 'time', work: 40 };
  entries.push({ id: 'EMOM-02', side: '', mode: 'emom', reps: 15, work: 60, rest: 0 });
  store.upsertRoutine({ ...r, entries, rounds: 4, name: 'My core v2' });
  store = createStore(storage); // "reload"
  r = store.getRoutine(id);
  assert.equal(r.name, 'My core v2');
  assert.equal(r.rounds, 4);
  assert.equal(r.entries[0].id, 'WS-029');
  assert.equal(r.entries[2].mode, 'time');
  assert.equal(r.entries[5].mode, 'emom');
  // duplicate + names
  const dup = store.createRoutine({ ...r, name: store.uniqueName(r.name) });
  assert.equal(store.getRoutine(dup).name, 'My core v2 (2)');
  // delete with undo
  const removed = store.deleteRoutine(id);
  assert.equal(store.getRoutine(id), null);
  store.restoreRoutine(removed);
  assert.ok(createStore(storage).getRoutine(id));
});

test('import never overwrites existing routines', () => {
  const storage = memStorage();
  const store = createStore(storage);
  const id = store.createRoutine({ name: 'Keep me', rounds: 1, entries: [{ id: 'WS-003', side: '', mode: 'time', work: 30, rest: 0 }] });
  const ids = store.importRoutines(M.parseImport(JSON.stringify(M.exportRoutines([store.getRoutine(id)]))));
  assert.equal(store.listRoutines().length, 2);
  assert.notEqual(ids[0], id);
  assert.equal(store.getRoutine(ids[0]).name, 'Keep me (2)');
  assert.equal(store.getRoutine(id).name, 'Keep me');
});

test('store survives corrupt or unavailable storage', () => {
  const broken = { getItem: () => '{nope', setItem: () => { throw new Error('quota'); }, removeItem: () => {} };
  const store = createStore(broken);
  assert.deepEqual(store.listRoutines(), []);
  store.setFavorite('s:starter-12', true);
  assert.equal(store.persistent, false);
});

test('equipment: no-equipment routines say so instead of an empty list', () => {
  assert.deepEqual(M.routineEquipment(M.getStarter('starter-hip-knee-daily')), ['No equipment', 'Towel (optional)']);
  assert.deepEqual(M.routineEquipment(M.getStarter('starter-12')), ['Kettlebell']);
  assert.ok(M.routineEquipment(M.getStarter('starter-seated')).includes('Chair'));
});
