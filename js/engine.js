// Workout session engine. A pure, timestamp-based state machine: every
// action takes `now` (ms) and returns a new state. Elapsed time is derived
// from timestamps, so returning from the background reconciles exactly.
//
// Phases:
//   ready     – not started
//   lead      – optional "get ready" countdown before the first set
//   work      – a set. time: countdown; emom: interval countdown; reps: open stopwatch
//   emomRest  – EMOM reps done; rest for the remainder of the SAME interval
//   rest      – configured rest after a set
//   done      – finished
//
// Set statuses: pending | done | skipped | partial (EMOM window ran out)

export function createSession(sets, { leadIn = 0 } = {}) {
  return {
    sets,
    leadIn,
    i: 0,
    phase: 'ready',
    phaseStart: null,
    phaseDur: null,
    paused: false,
    pausedAt: null,
    statuses: sets.map(() => 'pending'),
    startedAt: null,
    endedAt: null,
    pausedTotal: 0,
  };
}

function clone(s) {
  return { ...s, statuses: s.statuses.slice() };
}

export function phaseElapsed(s, now) {
  if (s.phaseStart == null) return 0;
  const ref = s.paused ? s.pausedAt : now;
  return Math.max(0, ref - s.phaseStart);
}

export function phaseRemaining(s, now) {
  if (s.phaseDur == null) return null;
  return Math.max(0, s.phaseDur - phaseElapsed(s, now));
}

// Enter a phase starting at time `t`. If the session is paused, the new phase
// starts paused at its full duration (pause state is preserved).
function enter(s, phase, dur, t) {
  s.phase = phase;
  s.phaseDur = dur;
  s.phaseStart = t;
  if (s.paused) s.pausedAt = t;
  return s;
}

function enterWork(s, i, t) {
  s.i = i;
  const set = s.sets[i];
  if (set.mode === 'reps') return enter(s, 'work', null, t);
  return enter(s, 'work', set.work * 1000, t);
}

function finish(s, t) {
  s.phase = 'done';
  s.phaseDur = null;
  s.phaseStart = t;
  s.endedAt = t;
  if (s.paused) { s.pausedTotal += t - s.pausedAt; }
  s.paused = false;
  s.pausedAt = null;
  return s;
}

function gotoNextWork(s, t) {
  if (s.i + 1 < s.sets.length) return enterWork(s, s.i + 1, t);
  return finish(s, t);
}

// After a set's work is over (completed or EMOM window over): rest, or move on.
function afterSet(s, t) {
  const rest = s.sets[s.i].rest || 0;
  if (rest > 0) return enter(s, 'rest', rest * 1000, t);
  return gotoNextWork(s, t);
}

export function start(state, now) {
  if (state.phase !== 'ready' || !state.sets.length) return state;
  const s = clone(state);
  s.startedAt = now;
  if (s.leadIn > 0) return enter(s, 'lead', s.leadIn * 1000, now);
  return enterWork(s, 0, now);
}

// Advance through any phases whose time has run out. Carries overflow so a
// long background gap is reconciled deterministically.
export function tick(state, now) {
  if (state.paused || state.phaseDur == null || state.phase === 'done' || state.phase === 'ready') return state;
  let s = state;
  let guard = 0;
  while (!s.paused && s.phaseDur != null && s.phase !== 'done' && now - s.phaseStart >= s.phaseDur && guard++ < 10000) {
    if (s === state) s = clone(state);
    const t = s.phaseStart + s.phaseDur; // exact boundary
    switch (s.phase) {
      case 'lead':
        enterWork(s, 0, t);
        break;
      case 'work': {
        const set = s.sets[s.i];
        if (set.mode === 'emom') s.statuses[s.i] = s.statuses[s.i] === 'pending' ? 'partial' : s.statuses[s.i];
        else s.statuses[s.i] = 'done';
        afterSet(s, t);
        break;
      }
      case 'emomRest':
        afterSet(s, t);
        break;
      case 'rest':
        gotoNextWork(s, t);
        break;
      default:
        return s;
    }
  }
  return s;
}

export function pause(state, now) {
  const s0 = tick(state, now);
  if (s0.paused || s0.phase === 'done' || s0.phase === 'ready') return s0;
  const s = clone(s0);
  s.paused = true;
  s.pausedAt = now;
  return s;
}

export function resume(state, now) {
  if (!state.paused) return state;
  const s = clone(state);
  const gap = now - s.pausedAt;
  s.phaseStart += gap;
  s.pausedTotal += gap;
  s.paused = false;
  s.pausedAt = null;
  return s;
}

export function togglePause(state, now) {
  return state.paused ? resume(state, now) : pause(state, now);
}

// Rep set: "Set complete" starts the configured rest.
export function setComplete(state, now) {
  const s0 = tick(state, now);
  if (s0.phase !== 'work' || s0.sets[s0.i].mode !== 'reps') return s0;
  const s = clone(s0);
  s.statuses[s.i] = 'done';
  return afterSet(s, s.paused ? s.pausedAt : now);
}

// EMOM: "Reps done" switches to rest for the remainder of the same interval.
export function repsDone(state, now) {
  const s0 = tick(state, now);
  if (s0.phase !== 'work' || s0.sets[s0.i].mode !== 'emom') return s0;
  const s = clone(s0);
  s.statuses[s.i] = 'done';
  s.phase = 'emomRest'; // same phaseStart and phaseDur: the interval keeps running
  return s;
}

// Primary action for the current phase.
export function primary(state, now) {
  const s = tick(state, now);
  if (s.phase === 'ready') return start(s, now);
  if (s.phase === 'work' && !s.paused) {
    const mode = s.sets[s.i].mode;
    if (mode === 'reps') return setComplete(s, now);
    if (mode === 'emom') return repsDone(s, now);
  }
  return togglePause(s, now);
}

// Next: skip directly to the next work set (rest is skipped too).
export function next(state, now) {
  const s0 = tick(state, now);
  if (s0.phase === 'done' || s0.phase === 'ready') return s0;
  const s = clone(s0);
  const t = s.paused ? s.pausedAt : now;
  if (s.phase === 'lead') return enterWork(s, 0, t);
  if (s.phase === 'work' && s.statuses[s.i] === 'pending') s.statuses[s.i] = 'skipped';
  return gotoNextWork(s, t);
}

// Previous: restart the earlier set at its full target, preserving pause state.
// During work of set i the earlier set is i-1 (or set 0 again on the first
// set). During rest / EMOM rest after set i, the earlier set is i itself.
export function previous(state, now) {
  const s0 = tick(state, now);
  if (s0.phase === 'ready') return s0;
  const s = clone(s0);
  const t = s.paused ? s.pausedAt : now;
  let target;
  if (s.phase === 'done') target = s.sets.length - 1;
  else if (s.phase === 'lead') target = 0;
  else if (s.phase === 'work') target = Math.max(0, s.i - 1);
  else target = s.i; // rest or emomRest
  if (s.phase === 'done') { s.endedAt = null; }
  s.statuses[target] = 'pending';
  return enterWork(s, target, t);
}

// Jump to any set from the full-routine sheet. The set being left keeps its
// status (pending sets show as unfinished at the end).
export function jumpTo(state, k, now) {
  if (k < 0 || k >= state.sets.length) return state;
  let s = tick(state, now);
  if (s.phase === 'ready') { s = start(s, now); }
  s = clone(s);
  if (s.phase === 'done') { s.endedAt = null; }
  const t = s.paused ? s.pausedAt : now;
  s.statuses[k] = 'pending';
  return enterWork(s, k, t);
}

export function end(state, now) {
  const s = clone(tick(state, now));
  if (s.phase === 'done') return s;
  return finish(s, now);
}

export function summary(state) {
  const counts = { done: 0, skipped: 0, partial: 0, unfinished: 0 };
  state.statuses.forEach((st) => {
    if (st === 'pending') counts.unfinished++;
    else counts[st]++;
  });
  const activeMs = state.startedAt != null && state.endedAt != null
    ? state.endedAt - state.startedAt - state.pausedTotal : 0;
  return { ...counts, total: state.sets.length, activeMs };
}

// The next work set after the current position (for the "up next" glance).
export function upNextIndex(state) {
  if (state.phase === 'ready' || state.phase === 'lead') return state.phase === 'ready' ? 0 : 0;
  if (state.phase === 'done') return -1;
  return state.i + 1 < state.sets.length ? state.i + 1 : -1;
}
