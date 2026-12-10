import * as M from './model.js';
import * as E from './engine.js';
import { createStore } from './store.js';
import { sanitizeSvg, muscleMapSvg, mountPoseDemo, visualKind } from './svg.js';
import { sound, wakeLock } from './platform.js';
import { html, raw, icon, toast, announce } from './ui.js';

const VERSION = '20.1.3';
const store = createStore();
const view = document.getElementById('view');
const navEl = document.getElementById('nav');
const sheetHost = document.getElementById('sheet');
const floatEl = document.getElementById('float');

// Looping demos rebuilt from the seed two-pose schematics. Reused only for the
// same movement with the same setup (goblet squat with the bell at the chest).
const POSE_DEMOS = {
  'WS-001': { from: 'WS-001', title: 'Two-hand kettlebell row' },
  'WS-003': { from: 'WS-003', title: 'Goblet squat' },
  'WS-019': { from: 'WS-003', title: 'Goblet squat' },
  'EMOM-02': { from: 'WS-003', title: 'Goblet squat' },
  'WS-004': { from: 'WS-004', title: 'Push-up' },
};

const st = {
  route: { name: 'workouts', param: null },
  filters: { duration: '', equipment: '', focus: '' },
  exQuery: '',
  exSegment: 'exercises',
  linkRoutine: null,
  session: null,
  formOpen: false,
  sheet: null,
  sheetReturnFocus: null,
  edit: null,
  canGoBack: false,
  playerKey: '',
  guideTab: {},
  demos: [],
  timers: new Map(),
  lastCue: '',
  pausedForDemo: false,
  importErrors: [],
};

// ---------------------------------------------------------------- routing

function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const [name, ...rest] = h.split('/');
  return { name: name || 'workouts', param: rest.length ? decodeURIComponent(rest.join('/')) : null };
}

function go(hash) {
  st.canGoBack = true;
  if (location.hash === hash) render(); else location.hash = hash;
}

function back(fallback = '#/workouts') {
  if (st.canGoBack && history.length > 1) history.back(); else { location.hash = fallback; }
}

const TAB_FOR = { workouts: 'workouts', mine: 'mine', exercises: 'exercises', sources: 'exercises', ex: 'exercises' };

// ---------------------------------------------------------------- routines

function routineByRef(ref) {
  if (!ref) return null;
  if (ref === 'link') {
    if (!st.linkRoutine) {
      try { const saved = JSON.parse(sessionStorage.getItem('ws.link') || 'null'); if (saved) st.linkRoutine = { ...M.validateRoutine(saved), id: 'link', kind: 'link' }; } catch { /* ignore */ }
    }
    return st.linkRoutine;
  }
  const [kind, id] = [ref.slice(0, 1), ref.slice(2)];
  if (kind === 's') return M.getStarter(id);
  if (kind === 'm') return store.getRoutine(id);
  return null;
}

function refOf(r) {
  if (!r) return '';
  if (r.kind === 'starter') return `s:${r.id}`;
  if (r.kind === 'link') return 'link';
  return `m:${r.id}`;
}

function prettyList(str) {
  const parts = String(str).split(' · ').map((x) => x.trim()).filter(Boolean);
  return parts.map((x, i) => (i === 0 ? x.charAt(0).toUpperCase() + x.slice(1) : (/^[A-Z]{2}/.test(x) ? x : x.charAt(0).toLowerCase() + x.slice(1)))).join(', ');
}

function routineFocus(r) {
  if (r.focus) return prettyList(r.focus);
  const regions = new Set();
  r.entries.forEach((e) => { const ex = M.exerciseById.get(e.id); if (ex) M.muscleRegions(ex).regions.forEach((x) => regions.add(x)); });
  const names = { legs: 'Legs & hips', back: 'Back', chest: 'Chest', shoulders: 'Shoulders', arms: 'Arms', core: 'Core' };
  return prettyList([...regions].map((x) => names[x] || x).join(' · ')) || 'Custom routine';
}

function effortFamily(r) {
  const e = (M.STARTER_META[r.id]?.effort || '').toLowerCase();
  if (e.includes('conditioning')) return 'cond';
  if (e.includes('mobility') || e === 'gentle') return 'mob';
  if (r.kind === 'mine') return 'mine';
  return 'str';
}

function routineFacts(r) {
  const est = M.estimate(r);
  const eq = M.routineEquipment(r);
  return { est, eq, time: M.formatDuration(est.seconds, est.approximate) };
}

// ---------------------------------------------------------------- render root

function render() {
  st.route = parseHash();
  destroyDemos();
  const { name } = st.route;
  document.body.dataset.route = name;
  const tab = TAB_FOR[name];
  navEl.hidden = !tab;
  if (tab) renderNav(tab);
  let out;
  switch (name) {
    case 'workouts': out = viewWorkouts(); break;
    case 'mine': out = viewMine(); break;
    case 'exercises': out = viewExercises(); break;
    case 'sources': out = viewSources(); break;
    case 'ex': out = viewExercisePage(st.route.param); break;
    case 'review': out = viewReview(st.route.param); break;
    case 'edit': out = viewEditor(st.route.param); break;
    case 'play': return renderPlayer(true);
    default: out = viewWorkouts();
  }
  view.className = `view view-${name}`;
  resetThemeColor();
  view.innerHTML = String(out);
  renderFloat();
  mountDynamic(view);
}

function afterNavigate() {
  window.scrollTo(0, 0);
  const h = view.querySelector('h1');
  if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
}

function renderNav(tab) {
  const item = (id, label, ic) => html`<a href="#/${id}" class="nav-item" ${raw(tab === id ? 'aria-current="page"' : '')}>${icon(ic)}<span>${label}</span></a>`;
  navEl.innerHTML = String(html`${item('workouts', 'Workouts', 'bolt')}${item('mine', 'My routines', 'list')}${item('exercises', 'Exercises', 'book')}`);
}

function renderFloat() {
  const s = st.session;
  if (s && st.route.name !== 'play' && s.state.phase !== 'done') {
    floatEl.hidden = false;
    document.body.classList.add('has-float');
    floatEl.innerHTML = String(html`<button type="button" class="float-pill" data-action="return-player">${icon('play')}<span>Workout in progress · ${s.name}</span>${icon('chevron')}</button>`);
  } else {
    floatEl.hidden = true;
    floatEl.innerHTML = '';
    document.body.classList.remove('has-float');
  }
}

function header(title, { backTo, actions = '', sub = '' } = {}) {
  return html`<header class="topbar">
    ${backTo ? html`<button type="button" class="icon-btn" data-action="back" data-fallback="${backTo}" aria-label="Back">${icon('back')}</button>` : ''}
    <div class="topbar-title"><h1>${title}</h1>${sub ? html`<p class="sub">${sub}</p>` : ''}</div>
    <div class="topbar-actions">${actions}</div>
  </header>`;
}

const settingsBtn = () => html`<button type="button" class="icon-btn" data-action="settings" aria-label="Settings">${icon('gear')}</button>`;

// ---------------------------------------------------------------- workouts tab

function viewWorkouts() {
  const starters = M.allStarters();
  const f = st.filters;
  const pass = (r) => {
    const { est, eq } = routineFacts(r);
    const meta = M.STARTER_META[r.id] || {};
    if (f.duration && M.durationBucket(est.seconds) !== f.duration) return false;
    if (f.equipment && !eq.includes(f.equipment)) return false;
    if (f.focus && !(meta.tags || []).includes(f.focus)) return false;
    return true;
  };
  const filtered = starters.filter(pass);
  const anyFilter = f.duration || f.equipment || f.focus;
  const sel = (key, label, opts) => html`<label class="filter ${f[key] ? 'on' : ''}">
      <span class="sr-only">${label}</span>
      <select data-filter="${key}" aria-label="${label}">
        ${opts.map(([v, t]) => html`<option value="${v}" ${raw(f[key] === v ? 'selected' : '')}>${t}</option>`)}
      </select>${icon('down')}</label>`;
  const groups = M.GROUPS.map((g) => {
    const list = filtered.filter((r) => (M.STARTER_META[r.id] || {}).group === g.id);
    if (!list.length) return '';
    return html`<section class="group" aria-labelledby="g-${g.id}">
      <div class="group-head"><h2 id="g-${g.id}">${g.title}</h2><p class="muted">${g.blurb}</p></div>
      <div class="cards">${list.map((r) => routineCard(r))}</div>
    </section>`;
  });
  return html`
    ${header('Workouts', { actions: settingsBtn(), sub: todayLabel() })}
    ${resumeBanner()}
    ${anyFilter ? '' : todayHero()}
    ${quickRow()}
    <div class="filters" role="group" aria-label="Filter workouts">
      ${sel('duration', 'Duration', [['', 'Any length'], ['short', 'Up to 12 min'], ['medium', '12–22 min'], ['long', '22 min +']])}
      ${sel('equipment', 'Equipment', [['', 'Any equipment'], ['No equipment', 'No equipment'], ['Kettlebell', 'Kettlebell'], ['Chair', 'Chair']])}
      ${sel('focus', 'Focus', [['', 'Any focus'], ['Full body', 'Full body'], ['Upper body', 'Upper body'], ['Lower body', 'Lower body'], ['Core', 'Core'], ['Conditioning', 'Conditioning'], ['Strength', 'Strength'], ['Mobility', 'Mobility']])}
      ${anyFilter ? html`<button type="button" class="btn ghost small" data-action="clear-filters">Clear</button>` : ''}
    </div>
    ${filtered.length ? groups : html`<div class="empty"><p>No starter routines match those filters.</p><button type="button" class="btn" data-action="clear-filters">Clear filters</button></div>`}
    <p class="fineprint">${M.catalog.routine_guidance}</p>`;
}

function todayLabel() {
  return new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
}

function todayPick() {
  const h = new Date().getHours();
  if (h < 11) return { r: M.getStarter('starter-morning-mobility'), why: 'Ten easy minutes to wake up the hips, spine and shoulders.' };
  const fav = store.favorites().map(routineByRef).find((x) => x && x.entries.length);
  if (fav) return { r: fav, why: 'One of your favorites.' };
  const rec = store.recents().map((x) => routineByRef(x.ref)).find((x) => x && x.entries.length);
  if (rec) return { r: rec, why: 'Pick up where you left off.' };
  return { r: M.getStarter('starter-12'), why: 'A balanced circuit: squat, hinge, pull, push and a halo.' };
}

function todayHero() {
  const { r, why } = todayPick();
  if (!r) return '';
  const ref = refOf(r);
  const { est } = routineFacts(r);
  const mins = Math.round(est.seconds / 60);
  return html`<section class="today fam-${effortFamily(r)}" aria-labelledby="today-h">
    <p class="today-kicker">${new Date().getHours() < 11 ? 'Good morning' : 'Today’s pick'}</p>
    <h2 id="today-h" class="today-name">${r.name}</h2>
    <p class="today-why">${why}</p>
    <div class="today-foot">
      <p class="today-time"><span class="num">${est.approximate ? '≈' : ''}${mins}</span><span class="unit">min</span></p>
      <p class="today-sets"><span class="num">${r.entries.length * r.rounds}</span><span class="unit">sets</span></p>
      <div class="today-actions">
        <a class="btn on-dark ghost" href="#/review/${ref}">Review</a>
        <button type="button" class="btn on-dark solid" data-action="start" data-ref="${ref}" aria-label="Start ${r.name}">${icon('play')}<span>Start</span></button>
      </div>
    </div>
  </section>`;
}

function resumeBanner() {
  const s = st.session;
  if (!s || s.state.phase === 'done') return '';
  const set = s.state.sets[s.state.i];
  const ex = set && M.exerciseById.get(set.id);
  return html`<div class="banner" role="region" aria-label="Workout in progress">
    <div><strong>${s.name}</strong><p class="muted">Paused at ${ex ? ex.name : 'set'} · set ${s.state.i + 1} of ${s.state.sets.length}</p></div>
    <div class="banner-actions"><button type="button" class="btn ghost small" data-action="discard-session">Discard</button>
    <button type="button" class="btn primary small" data-action="return-player">Resume</button></div>
  </div>`;
}

function quickRow() {
  const favs = store.favorites();
  const recents = store.recents().map((x) => x.ref);
  const hero = st.filters.duration || st.filters.equipment || st.filters.focus ? null : refOf(todayPick().r);
  const refs = [...new Set([...favs, ...recents])].filter((ref) => ref !== hero && routineByRef(ref)).slice(0, 8);
  if (!refs.length) return '';
  return html`<section class="quick" aria-labelledby="quick-h">
    <h2 id="quick-h" class="h-small">Jump back in</h2>
    <div class="quick-row">${refs.map((ref) => {
      const r = routineByRef(ref);
      const { time } = routineFacts(r);
      const fav = favs.includes(ref);
      return html`<div class="qcard">
        <a href="#/review/${ref}" class="qcard-link"><span class="qcard-kind">${fav ? icon('starOn', 'tiny') : icon('clock', 'tiny')} ${fav ? 'Favorite' : 'Recent'}</span><strong>${r.name}</strong><span class="muted">${time}</span></a>
        <button type="button" class="btn primary small" data-action="start" data-ref="${ref}" aria-label="Start ${r.name}">${icon('play')}<span>Start</span></button>
      </div>`;
    })}</div>
  </section>`;
}

function routineCard(r) {
  const ref = refOf(r);
  const meta = M.STARTER_META[r.id] || {};
  const { eq, est } = routineFacts(r);
  const fav = store.isFavorite(ref);
  const mins = Math.max(1, Math.round(est.seconds / 60));
  return html`<article class="rcard fam-${effortFamily(r)}">
    <a class="rcard-main" href="#/review/${ref}">
      <span class="rcard-text">
        <span class="rcard-effort">${meta.effort || 'Custom'}${meta.origin === 'source' ? html`<span class="src-dot">from source</span>` : ''}</span>
        <h3>${r.name}</h3>
        <span class="rcard-focus">${routineFocus(r)}</span>
        <span class="rcard-meta">${eq.join(', ')}. ${r.rounds > 1 ? `${r.rounds} rounds of ${r.entries.length}` : `${r.entries.length} moves`}.</span>
      </span>
      <span class="rcard-time" aria-label="${est.approximate ? 'About ' : ''}${mins} minutes"><span class="num">${est.approximate ? html`<span class="approx">≈</span>` : ''}${mins}</span><span class="unit">min</span></span>
    </a>
    <div class="rcard-actions">
      <button type="button" class="icon-btn fav" data-action="fav" data-ref="${ref}" aria-pressed="${fav}" aria-label="${fav ? 'Remove from favorites' : 'Add to favorites'}: ${r.name}">${icon(fav ? 'starOn' : 'star', fav ? 'gold' : '')}</button>
      <a class="btn ghost small" href="#/review/${ref}">Review</a>
      <button type="button" class="btn primary small" data-action="start" data-ref="${ref}" aria-label="Start ${r.name}">${icon('play')}<span>Start</span></button>
    </div>
  </article>`;
}

// ---------------------------------------------------------------- review

function viewReview(ref) {
  const r = routineByRef(ref);
  if (!r) return html`${header('Routine not found', { backTo: '#/workouts' })}<div class="empty"><p>This routine isn’t available. It may have been deleted.</p><a class="btn" href="#/workouts">Back to workouts</a></div>`;
  const meta = M.STARTER_META[r.id] || {};
  const { eq, time, est } = routineFacts(r);
  const fav = store.isFavorite(ref);
  const seen = new Set();
  const rows = r.entries.map((e, i) => {
    const ex = M.exerciseById.get(e.id);
    const first = !seen.has(e.id);
    seen.add(e.id);
    const vis = first ? thumb(ex) : '';
    return html`<li class="step">
      <button type="button" class="step-main" data-action="guide" data-id="${e.id}" aria-label="${ex.name}${e.side ? `, ${e.side}` : ''}, ${M.doseText(e)}. Open demo.">
        <span class="step-num" aria-hidden="true">${i + 1}</span>
        <span class="step-body">
          <span class="step-name">${ex.name}</span>
          <span class="step-meta">${e.side ? html`<span class="side">${e.side}</span>` : ''}${e.rest ? `rest ${e.rest}s` : 'no rest'}${e.mode === 'reps' ? html` · <span class="muted">≈${e.work}s</span>` : ''}${e.legacyDefault ? html` · <span class="muted">default target</span>` : ''}</span>
        </span>
        <span class="dose dose-${e.mode}">${e.mode === 'emom' ? html`${e.reps} reps<small>${e.work}s window</small>` : e.mode === 'time' ? html`${e.work}<small>sec</small>` : html`${e.reps}<small>reps</small>`}</span>
      </button>
      ${vis ? html`<div class="step-visual paper" aria-hidden="true">${vis}</div>` : ''}
    </li>`;
  });
  const unique = [...new Set(r.entries.map((e) => e.id))].map((id) => M.exerciseById.get(id));
  const isStarter = r.kind === 'starter';
  const originText = isStarter ? (meta.originText || M.APP_TEMPLATE_TEXT) : r.kind === 'link' ? 'Shared routine opened from a link. Targets are the sender’s plan, not a source prescription.' : 'Your routine. Targets are your plan, not a source prescription.';
  const isKnee = meta.group === 'knee';
  return html`
    ${header(r.name, { backTo: r.kind === 'mine' ? '#/mine' : '#/workouts', actions: html`
      ${r.kind !== 'link' ? html`<button type="button" class="icon-btn" data-action="fav" data-ref="${ref}" aria-pressed="${fav}" aria-label="${fav ? 'Remove from favorites' : 'Add to favorites'}">${icon(fav ? 'starOn' : 'star', fav ? 'gold' : '')}</button>` : ''}
      <button type="button" class="icon-btn" data-action="share" data-ref="${ref}" aria-label="Share link">${icon('share')}</button>` })}
    <section class="hero">
      <p class="hero-focus">${routineFocus(r)}</p>
      <ul class="chips">
        <li class="chip strong">${icon('clock', 'tiny')}${time}</li>
        <li class="chip">${r.rounds} ${r.rounds === 1 ? 'round' : 'rounds'} · ${r.entries.length} per round</li>
        ${meta.effort ? html`<li class="chip">${meta.effort}</li>` : ''}
        ${eq.map((x) => html`<li class="chip">${x}</li>`)}
      </ul>
      ${est.approximate ? html`<p class="muted small-text">Rep sets are self-paced, so the total is an estimate.</p>` : html`<p class="muted small-text">Every set is timed, so this total is exact (warm-up and cooldown not included).</p>`}
      ${r.kind === 'link' ? html`<div class="callout info">${icon('link')}<div><strong>Opened from a link.</strong> Nothing has been saved. Review it, then start, or save a copy to My routines.</div></div>` : ''}
    </section>
    ${r.notice ? html`<div class="callout warm">${icon('info')}<div>${r.notice}</div></div>` : ''}
    ${r.note ? html`<div class="callout ${isKnee ? 'pt' : ''}">${icon(isKnee ? 'warn' : 'book')}<div><strong>${isKnee ? 'Before you start (PT notes)' : 'Notes'}</strong><p>${r.note}</p></div></div>` : ''}
    <section aria-labelledby="seq-h">
      <div class="section-head"><h2 id="seq-h">${r.rounds > 1 ? `Each round · repeat ×${r.rounds}` : 'Sequence'}</h2><span class="origin ${meta.origin === 'source' ? 'src' : 'app'}">${meta.origin === 'source' ? 'Targets from source' : 'App plan'}</span></div>
      <p class="muted small-text">${originText} Tap any move for its demo.</p>
      <ol class="steps">${rows}</ol>
    </section>
    <section aria-labelledby="tech-h" class="tech">
      <h2 id="tech-h">Technique & sources</h2>
      ${unique.map((ex) => techDetails(ex))}
      ${isStarter ? html`<details class="det"><summary>About these templates</summary><p>${M.catalog.routine_guidance}</p></details>` : ''}
    </section>
    <div class="action-bar">
      ${r.kind === 'link'
        ? html`<button type="button" class="btn" data-action="save-link">${icon('download')}<span>Save copy</span></button>`
        : r.kind === 'mine'
          ? html`<a class="btn" href="#/edit/${r.id}">${icon('edit')}<span>Edit</span></a>`
          : html`<button type="button" class="btn" data-action="customize" data-ref="${ref}">${icon('edit')}<span>Customize</span></button>`}
      <button type="button" class="btn primary grow" data-action="start" data-ref="${ref}" ${raw(r.entries.length ? '' : 'disabled')}>${icon('play')}<span>Start workout</span></button>
    </div>`;
}

function thumb(ex) {
  if (!ex) return '';
  const kind = visualKind(ex);
  if (kind === 'none') return '';
  return raw(sanitizeSvg(ex.visual));
}

function techDetails(ex) {
  const src = M.sourceOf(ex);
  return html`<details class="det">
    <summary><span>${ex.name}</span><span class="muted">${src ? src.name : ''}</span></summary>
    <div class="det-body">
      ${ex.description ? html`<p>${ex.description}</p>` : ''}
      ${ex.cue ? html`<p><strong>Cue:</strong> ${ex.cue}</p>` : ''}
      ${ex.note ? html`<p class="evidence">${icon('warn', 'tiny')} ${ex.note}</p>` : ''}
      <p class="muted">Card dose: ${ex.dose || 'not set'} · <span class="origin-inline">${M.DOSE_ORIGIN_LABEL[M.doseOrigin(ex)]}</span></p>
      <div class="row-gap">
        <button type="button" class="btn small" data-action="guide" data-id="${ex.id}">${icon('video')}<span>Open demo</span></button>
        ${ex.url ? html`<a class="btn ghost small" href="${ex.url}" target="_blank" rel="noopener noreferrer">${icon('external')}<span>Original source</span></a>` : ''}
      </div>
    </div>
  </details>`;
}

// ---------------------------------------------------------------- exercise guide

function guideHTML(ex, { compact = false } = {}) {
  const src = M.sourceOf(ex);
  const kind = M.sourceKind(src);
  const hasPose = !!POSE_DEMOS[ex.id];
  const vk = visualKind(ex);
  const tabs = [['media', kind === 'youtube' ? 'Video' : kind === 'article' ? 'Guide' : 'Clip']];
  if (hasPose || vk === 'movement') tabs.push(['movement', 'Movement']);
  tabs.push(['muscles', 'Muscles']);
  let tab = st.guideTab[ex.id] || 'media';
  if (!tabs.some(([k]) => k === tab)) tab = 'media';
  const origin = M.doseOrigin(ex);
  const flagged = /verif|confirm|unresolved|unclear|provisional|not confirmed/i.test(`${ex.name} ${ex.note || ''} ${ex.description || ''}`);
  return html`<div class="guide" data-guide="${ex.id}">
    <div class="guide-head">
      ${compact ? html`<h2 id="sheet-title" class="guide-title">${ex.name}</h2>` : ''}
      <p class="muted">${src ? src.name : 'No source'}${ex.pattern ? ` · ${ex.pattern}` : ''}</p>
      <ul class="chips">
        <li class="chip strong">${ex.dose || 'No dose set'}</li>
        <li class="chip origin-${origin}">${M.DOSE_ORIGIN_LABEL[origin]}</li>
        <li class="chip">${ex.equipment || 'Equipment not listed'}</li>
        ${flagged ? html`<li class="chip warn">${icon('warn', 'tiny')}Unverified details</li>` : ''}
      </ul>
    </div>
    <div class="tabs" role="tablist" aria-label="Demo views">
      ${tabs.map(([k, label]) => html`<button type="button" role="tab" id="tab-${ex.id}-${k}" aria-selected="${k === tab}" aria-controls="panel-${ex.id}" class="tab" data-action="gtab" data-id="${ex.id}" data-tab="${k}">${label}</button>`)}
    </div>
    <div class="tab-panel" role="tabpanel" id="panel-${ex.id}" aria-labelledby="tab-${ex.id}-${tab}">
      ${tab === 'media' ? mediaPanel(ex, src, kind) : tab === 'movement' ? movementPanel(ex) : musclesPanel(ex)}
    </div>
    <section class="guide-text">
      ${ex.description ? html`<h3>How to</h3><p>${ex.description}</p>` : ''}
      ${ex.cue && ex.cue !== ex.description ? html`<p class="cue">${icon('sparkle', 'tiny')} ${ex.cue}</p>` : ''}
      ${ex.note ? html`<div class="callout evidence-box">${icon('warn')}<div><strong>Evidence & limits</strong><p>${ex.note}</p></div></div>` : ''}
    </section>
    <section class="guide-timer">
      <h3>Timer</h3>
      ${timerWidget(`ex:${ex.id}`, defaultTimerSeconds(ex), timerLabel(ex))}
    </section>
    <details class="det">
      <summary>Source details</summary>
      <div class="det-body">
        ${src ? html`<p><strong>${src.name}</strong></p><p>${src.protocol || ''}</p>` : ''}
        ${kind === 'youtube' ? html`<p class="muted">Timestamp ≈ ${fmtTs(ex.time)} (approximate). ${M.catalog.evidence}</p>` : ''}
        <p class="muted">Exercise id ${ex.id}. Technique text on this card is an editorial summary; the source is the reference.</p>
        ${ex.url ? html`<a class="btn ghost small" href="${ex.url}" target="_blank" rel="noopener noreferrer">${icon('external')}<span>Open original</span></a>` : ''}
      </div>
    </details>
  </div>`;
}

function fmtTs(t) { const s = Number(t) || 0; return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

function mediaPanel(ex, src, kind) {
  if (kind === 'youtube') {
    const vid = src.id;
    const start = Number(ex.time) || 0;
    return html`<div class="media">
      <div class="yt" data-yt="${ex.id}">
        <button type="button" class="yt-poster" data-action="yt-load" data-id="${ex.id}" aria-label="Play video from about ${fmtTs(start)}">
          <img src="https://i.ytimg.com/vi/${vid}/hqdefault.jpg" alt="" loading="lazy" referrerpolicy="no-referrer">
          <span class="yt-play">${icon('play')}<span>Play from ≈ ${fmtTs(start)}</span></span>
        </button>
      </div>
      <p class="muted small-text">The video loads only when you tap. Timestamps are approximate.</p>
      <a class="btn ghost small" href="${ex.url}" target="_blank" rel="noopener noreferrer">${icon('external')}<span>Open on YouTube</span></a>
    </div>`;
  }
  if (kind === 'article') {
    return html`<div class="media article">
      <p class="eyebrow">${icon('book', 'tiny')} Written guide</p>
      <p><strong>${src.name}</strong></p>
      <p>${src.protocol}</p>
      ${ex.description ? html`<p>${ex.description}</p>` : ''}
      <a class="btn small" href="${ex.url || src.url}" target="_blank" rel="noopener noreferrer">${icon('external')}<span>Read the original guide</span></a>
    </div>`;
  }
  if (kind === 'external-video') {
    return html`<div class="media article">
      <p class="eyebrow">${icon('video', 'tiny')} Original clip on X</p>
      <p>${src.protocol}</p>
      <p class="muted small-text">This preset was extracted from the on-screen labels of a recording. The recording isn’t included here; the link opens the public post with the full clip. There’s no per-exercise timestamp.</p>
      <a class="btn small" href="${src.url}" target="_blank" rel="noopener noreferrer">${icon('external')}<span>Open the full clip</span></a>
    </div>`;
  }
  return html`<p class="muted">No source media.</p>`;
}

function movementPanel(ex) {
  const pose = POSE_DEMOS[ex.id];
  const vk = visualKind(ex);
  if (pose) {
    const base = M.exerciseById.get(pose.from);
    return html`<div class="movement">
      <div class="paper pose-host" data-pose="${pose.from}" data-title="${pose.title}"></div>
      <p class="muted small-text">Looping demo drawn from the app’s two reference poses${pose.from !== ex.id ? ` (shared with ${base.name}, ${base.id})` : ''}. A simplified schematic, not a video of the source.</p>
      <details class="det"><summary>Reference poses</summary><div class="paper">${raw(sanitizeSvg(base.visual))}</div></details>
    </div>`;
  }
  if (vk === 'movement') {
    return html`<div class="movement">
      <div class="paper wide-diagram">${raw(sanitizeSvg(ex.visual))}</div>
      <p class="muted small-text">Static two-pose diagram. Move gently, within a comfortable range.</p>
    </div>`;
  }
  return html`<p class="muted">No verified movement demo. Use the source link.</p>`;
}

function musclesPanel(ex) {
  const vk = visualKind(ex);
  const { regions, inferred } = M.muscleRegions(ex);
  let map = '';
  if (vk === 'muscles') map = sanitizeSvg(ex.visual);
  else if (regions.length) map = muscleMapSvg(regions);
  const list = (label, arr) => (arr && arr.length ? html`<div class="mgroup"><h4>${label}</h4><ul class="chips">${arr.map((m) => html`<li class="chip">${m}</li>`)}</ul></div>` : '');
  return html`<div class="muscles">
    ${map ? html`<div class="paper map">${raw(map)}</div>` : html`<p class="muted">No muscle map: the movement isn’t identified yet.</p>`}
    <p class="muted small-text">Schematic regions, not an anatomical diagram.${inferred && regions.length ? ' Regions here are inferred from the muscle labels.' : ''} Muscle labels are editorial interpretations.</p>
    ${list('Primary', ex.primary)}${list('Secondary', ex.secondary)}${list('Stabilizers', ex.stabilizers)}
  </div>`;
}

function defaultTimerSeconds(ex) {
  if (ex.timerSeconds) return ex.timerSeconds;
  const m = /(\d+)\s*sec/i.exec(ex.dose || '');
  if (m) return Number(m[1]);
  const src = M.sourceOf(ex);
  if (src && src.timer) return src.timer;
  return 30;
}

function timerLabel(ex) {
  if (ex.timerSeconds) return 'Suggested app interval';
  if (/(\d+)\s*sec/i.test(ex.dose || '')) return `From card dose (${M.DOSE_ORIGIN_LABEL[M.doseOrigin(ex)].toLowerCase()})`;
  const src = M.sourceOf(ex);
  if (src && src.timer) return src.timerlabel || 'From source';
  return 'App default · edit as needed';
}

function viewExercisePage(id) {
  const ex = M.exerciseById.get(id);
  if (!ex) return html`${header('Exercise not found', { backTo: '#/exercises' })}`;
  return html`${header(ex.name, { backTo: '#/exercises', sub: ex.id })}<div class="page-pad">${guideHTML(ex)}</div>`;
}

// ---------------------------------------------------------------- exercises & sources

function segment(active) {
  return html`<div class="segmented" role="tablist" aria-label="Library">
    <a role="tab" href="#/exercises" aria-selected="${active === 'exercises'}" class="seg">Exercises <span class="count">${M.exercises.length}</span></a>
    <a role="tab" href="#/sources" aria-selected="${active === 'sources'}" class="seg">Sources <span class="count">${M.sources.length}</span></a>
  </div>`;
}

function viewExercises() {
  const list = M.searchExercises(st.exQuery);
  const groups = M.groupVariants(list);
  return html`${header('Exercises', { actions: settingsBtn() })}
    ${segment('exercises')}
    <div class="search">
      ${icon('search')}
      <input type="search" data-input="exq" data-fk="exq" value="${st.exQuery}" placeholder="Exercise, muscle, equipment or source" aria-label="Search exercises" autocomplete="off" enterkeyhint="search">
    </div>
    <p class="muted small-text" aria-live="polite">${list.length} ${list.length === 1 ? 'card' : 'cards'}${groups.length !== list.length ? ` in ${groups.length} movements` : ''}</p>
    <ul class="exlist">${groups.map((g) => (g.length === 1 ? html`<li>${exRow(g[0])}</li>` : html`<li class="vgroup">
        <p class="vgroup-head">${g[0].name.split(' · ')[0]} <span class="muted">· ${g.length} source variants</span></p>
        <ul>${g.map((ex) => html`<li>${exRow(ex, true)}</li>`)}</ul></li>`))}</ul>
    ${list.length ? '' : html`<div class="empty"><p>No matches. Try a muscle (“glutes”), equipment (“chair”) or a source (“NHS”).</p></div>`}`;
}

function exRow(ex, variant = false) {
  const src = M.sourceOf(ex);
  const origin = M.doseOrigin(ex);
  return html`<a class="exrow" href="#/ex/${ex.id}">
    <span class="exrow-body">
      <span class="exrow-name">${variant ? (src ? src.name : ex.name) : ex.name}</span>
      <span class="exrow-meta">${variant ? ex.name : (src ? src.name : '')}</span>
      <span class="exrow-meta">${ex.equipment || ''}${ex.dose ? ` · ${ex.dose}` : ''} <span class="origin-inline o-${origin}">${M.DOSE_ORIGIN_LABEL[origin]}</span></span>
    </span>
    ${icon('chevron')}
  </a>`;
}

function viewSources() {
  return html`${header('Sources', { actions: settingsBtn() })}
    ${segment('sources')}
    <p class="muted small-text page-pad">${M.catalog.evidence}</p>
    <ul class="srclist">${M.sources.map((src, i) => sourceCard(src, i))}</ul>`;
}

function sourceUrl(src) {
  if (src.url) return src.url;
  if (M.sourceKind(src) === 'youtube') return `https://www.youtube.com/watch?v=${src.id}`;
  return '';
}

function sourceCard(src, i) {
  const kind = M.sourceKind(src);
  const exs = M.exercises.filter((e) => e.source === i);
  const flagged = M.REVIEW_FLAGGED_SOURCES.has(i);
  const kindLabel = kind === 'youtube' ? 'YouTube' : kind === 'article' ? 'Article' : 'X clip';
  return html`<li class="card src">
    <details>
      <summary>
        <span class="src-head"><span class="badge kind-${kind}">${kindLabel}</span>${flagged ? html`<span class="badge warn">Needs review · source only</span>` : ''}</span>
        <strong>${src.name}</strong>
        <span class="muted small-text">${exs.length ? `${exs.length} exercise ${exs.length === 1 ? 'card' : 'cards'}` : 'No exercise cards extracted'}</span>
      </summary>
      <div class="det-body">
        <p>${src.protocol || ''}</p>
        ${i === 20 ? html`<p class="muted small-text">Extracted from the on-screen labels of a user-supplied recording. The recording isn’t included; this links to the public post.</p>` : ''}
        ${exs.length ? html`<ul class="chips">${exs.map((e) => html`<li><a class="chip link" href="#/ex/${e.id}">${e.name}</a></li>`)}</ul>` : ''}
        ${src.timer ? html`<div class="src-timer"><h3>Source timer</h3>${timerWidget(`src:${i}`, src.timer, src.timerlabel || 'From source')}</div>` : ''}
        ${sourceUrl(src) ? html`<a class="btn small" href="${sourceUrl(src)}" target="_blank" rel="noopener noreferrer">${icon('external')}<span>Open original</span></a>` : ''}
      </div>
    </details>
  </li>`;
}

// ---------------------------------------------------------------- standalone timers

function timerState(key, dflt) {
  if (!st.timers.has(key)) st.timers.set(key, { mode: 'down', dur: dflt, startAt: null, acc: 0 });
  return st.timers.get(key);
}

function timerElapsed(t, now = Date.now()) { return t.acc + (t.startAt != null ? now - t.startAt : 0); }

function timerDisplay(t, now = Date.now()) {
  const el = timerElapsed(t, now);
  if (t.mode === 'up') return M.formatElapsed(el);
  return M.formatClock(t.dur * 1000 - el);
}

function timerWidget(key, dflt, label) {
  const t = timerState(key, dflt);
  const running = t.startAt != null;
  return html`<div class="tw" data-tw="${key}">
    <div class="segmented small" role="group" aria-label="Timer mode">
      <button type="button" class="seg" aria-pressed="${t.mode === 'down'}" data-action="tw-mode" data-key="${key}" data-mode="down">Countdown</button>
      <button type="button" class="seg" aria-pressed="${t.mode === 'up'}" data-action="tw-mode" data-key="${key}" data-mode="up">Stopwatch</button>
    </div>
    <div class="tw-display" data-tw-display="${key}" role="timer" aria-live="off">${timerDisplay(t)}</div>
    ${t.mode === 'down' ? html`<div class="tw-set">
      <button type="button" class="icon-btn" data-action="tw-adj" data-key="${key}" data-delta="-5" aria-label="5 seconds less">−5</button>
      <label class="tw-input"><input type="number" inputmode="numeric" min="1" max="3600" value="${t.dur}" data-twdur="${key}" data-fk="tw-${key}" aria-label="Countdown seconds"><span>sec</span></label>
      <button type="button" class="icon-btn" data-action="tw-adj" data-key="${key}" data-delta="5" aria-label="5 seconds more">+5</button>
    </div><p class="muted small-text center">${label}</p>` : ''}
    <div class="tw-btns">
      <button type="button" class="btn ${running ? '' : 'primary'}" data-action="tw-toggle" data-key="${key}">${icon(running ? 'pause' : 'play')}<span>${running ? 'Pause' : timerElapsed(t) > 0 ? 'Resume' : 'Start'}</span></button>
      <button type="button" class="btn ghost" data-action="tw-reset" data-key="${key}">Reset</button>
    </div>
  </div>`;
}

function refreshTimerWidget(key) {
  document.querySelectorAll(`[data-tw="${CSS.escape(key)}"]`).forEach((el) => {
    const t = st.timers.get(key);
    const tmp = document.createElement('div');
    tmp.innerHTML = String(timerWidget(key, t.dur, el.querySelector('.tw-set + p')?.textContent || 'Edit as needed'));
    el.replaceWith(tmp.firstElementChild);
  });
}

function tickTimers(now) {
  for (const [key, t] of st.timers) {
    if (t.startAt == null) continue;
    if (t.mode === 'down' && timerElapsed(t, now) >= t.dur * 1000) {
      t.startAt = null;
      t.acc = t.dur * 1000;
      sound.finish();
      announce('Timer done');
      refreshTimerWidget(key);
      continue;
    }
    document.querySelectorAll(`[data-tw-display="${CSS.escape(key)}"]`).forEach((el) => { el.textContent = timerDisplay(t, now); });
  }
}

// ---------------------------------------------------------------- my routines

function viewMine() {
  const list = store.listRoutines();
  return html`${header('My routines', { actions: html`<button type="button" class="icon-btn" data-action="import-open" aria-label="Import or export">${icon('upload')}</button>${settingsBtn()}` })}
    ${resumeBanner()}
    <div class="mine-actions">
      <button type="button" class="btn primary" data-action="new-routine">${icon('plus')}<span>New routine</span></button>
      <button type="button" class="btn" data-action="import-open">${icon('download')}<span>Import / export</span></button>
    </div>
    ${list.length ? html`<div class="cards">${list.map((r) => mineCard(r))}</div>` : html`<div class="empty">
      <p><strong>No saved routines yet.</strong></p>
      <p class="muted">Customize any starter from its review screen, build one from scratch, or import a JSON file from another device.</p>
      <a class="btn" href="#/workouts">Browse starters</a></div>`}
    ${store.persistent ? html`<p class="fineprint">Saved in this browser on this device only. Use Import / export to move routines to another device or app.</p>` : html`<p class="fineprint warn-text">This browser isn’t letting the app save. Routines will be lost when you close it; export them to keep a copy.</p>`}`;
}

function mineCard(r) {
  const ref = `m:${r.id}`;
  const { eq } = routineFacts(r);
  const based = r.basedOn && M.starterById.get(r.basedOn);
  const fav = store.isFavorite(ref);
  const est = M.estimate(r);
  const mins = Math.max(1, Math.round(est.seconds / 60));
  return html`<article class="rcard fam-mine">
    <a class="rcard-main" href="#/review/${ref}">
      <span class="rcard-text">
        <span class="rcard-effort">${based ? `Based on ${based.name}` : 'Your routine'}</span>
        <h3>${r.name}</h3>
        <span class="rcard-focus">${r.entries.length ? routineFocus(r) : 'No moves yet'}</span>
        <span class="rcard-meta">${eq.length ? `${eq.join(', ')}. ` : ''}${r.rounds} ${r.rounds === 1 ? 'round' : 'rounds'} of ${r.entries.length}.</span>
      </span>
      ${r.entries.length ? html`<span class="rcard-time"><span class="num">${est.approximate ? html`<span class="approx">≈</span>` : ''}${mins}</span><span class="unit">min</span></span>` : ''}
    </a>
    <div class="rcard-actions">
      <button type="button" class="icon-btn" data-action="fav" data-ref="${ref}" aria-pressed="${fav}" aria-label="${fav ? 'Remove from favorites' : 'Add to favorites'}: ${r.name}">${icon(fav ? 'starOn' : 'star', fav ? 'gold' : '')}</button>
      <button type="button" class="icon-btn" data-action="routine-menu" data-id="${r.id}" aria-label="More actions for ${r.name}">${icon('more')}</button>
      <a class="btn ghost small" href="#/edit/${r.id}">${icon('edit')}<span>Edit</span></a>
      <button type="button" class="btn primary small" data-action="start" data-ref="${ref}" ${raw(r.entries.length ? '' : 'disabled')} aria-label="Start ${r.name}">${icon('play')}<span>Start</span></button>
    </div>
  </article>`;
}

// ---------------------------------------------------------------- editor

function loadEdit(id) {
  if (!st.edit || st.edit.routine.id !== id) {
    const r = store.getRoutine(id);
    if (!r) return null;
    st.edit = { routine: structuredClone(r), expanded: null, saved: true };
  }
  return st.edit;
}

function persistEdit(rerender = true) {
  const r = st.edit.routine;
  if (!r.name.trim()) r.name = 'Untitled routine';
  store.upsertRoutine(r);
  st.edit.saved = true;
  if (rerender) render();
}

function viewEditor(id) {
  const ed = loadEdit(id);
  if (!ed) return html`${header('Routine not found', { backTo: '#/mine' })}<div class="empty"><p>This routine no longer exists.</p></div>`;
  const r = ed.routine;
  const { time } = routineFacts(r);
  return html`${header('Edit routine', { backTo: '#/mine', actions: html`<button type="button" class="icon-btn" data-action="routine-menu" data-id="${r.id}" aria-label="More actions">${icon('more')}</button>`, sub: html`<span class="saved">${icon('check', 'tiny')} Saved on this device</span>` })}
    <div class="editor">
      <label class="field"><span>Name</span><input type="text" value="${r.name}" maxlength="${M.LIMITS.nameLen}" data-edit="name" data-fk="ed-name" autocomplete="off"></label>
      <div class="field-row">
        <span class="field-label" id="rounds-l">Rounds</span>
        ${stepper('rounds', r.rounds, 'rounds-l', 'ed-rounds')}
      </div>
      <details class="det"><summary>Notes</summary><label class="field"><span class="sr-only">Notes</span><textarea rows="3" data-edit="note" data-fk="ed-note" maxlength="${M.LIMITS.noteLen}" placeholder="Setup, cues, reminders">${r.note || ''}</textarea></label></details>
      <div class="section-head"><h2>Moves <span class="muted">(${r.entries.length})</span></h2><span class="muted small-text">Drag ${icon('grip', 'tiny')} or use arrows to reorder</span></div>
      <ol class="ed-list" data-drag-list>${r.entries.map((e, k) => editorEntry(e, k, r.entries.length, ed.expanded === k))}</ol>
      ${r.entries.length ? '' : html`<div class="empty small"><p>No moves yet. Add from the library.</p></div>`}
      <button type="button" class="btn add-btn" data-action="ed-add">${icon('plus')}<span>Add from library</span></button>
    </div>
    <div class="action-bar">
      <div class="est"><span class="muted small-text">Estimate</span><strong>${r.entries.length ? time : '—'}</strong></div>
      <a class="btn" href="#/review/m:${r.id}">Review</a>
      <button type="button" class="btn primary" data-action="start" data-ref="m:${r.id}" ${raw(r.entries.length ? '' : 'disabled')}>${icon('play')}<span>Start</span></button>
    </div>`;
}

function stepper(field, value, labelId, fk, k = '') {
  return html`<div class="stepper" role="group" aria-labelledby="${labelId}">
    <button type="button" class="icon-btn" data-action="ed-step" data-k="${k}" data-field="${field}" data-delta="-1" aria-label="Decrease">−</button>
    <input type="number" inputmode="numeric" value="${value}" data-edit-num="${field}" data-k="${k}" data-fk="${fk}" aria-labelledby="${labelId}">
    <button type="button" class="icon-btn" data-action="ed-step" data-k="${k}" data-field="${field}" data-delta="1" aria-label="Increase">+</button>
  </div>`;
}

function editorEntry(e, k, n, open) {
  const ex = M.exerciseById.get(e.id);
  const workLabel = e.mode === 'reps' ? 'Est. seconds' : e.mode === 'emom' ? 'Window (sec)' : 'Work (sec)';
  return html`<li class="ed-item ${open ? 'open' : ''}" data-k="${k}">
    <div class="ed-row">
      <span class="drag-handle" data-drag="${k}" aria-hidden="true">${icon('grip')}</span>
      <button type="button" class="ed-summary" data-action="ed-expand" data-k="${k}" aria-expanded="${open}" data-fk="ed-sum-${k}">
        <span class="step-num">${k + 1}</span>
        <span class="step-body"><span class="step-name">${ex.name}</span>
        <span class="step-meta">${e.side ? html`<span class="side">${e.side}</span>` : ''}${M.doseText(e)} · rest ${e.rest || 0}s</span></span>
        ${icon('down', 'chev')}
      </button>
    </div>
    ${open ? html`<div class="ed-panel">
      <div class="field-row"><span class="field-label" id="mode-${k}">Type</span>
        <div class="segmented small" role="group" aria-labelledby="mode-${k}">
          ${['reps', 'time', 'emom'].map((m) => html`<button type="button" class="seg" aria-pressed="${e.mode === m}" data-action="ed-mode" data-k="${k}" data-mode="${m}" data-fk="ed-mode-${k}-${m}">${m === 'reps' ? 'Reps' : m === 'time' ? 'Timed' : 'EMOM'}</button>`)}
        </div>
      </div>
      ${e.mode !== 'time' ? html`<div class="field-row"><span class="field-label" id="reps-${k}">Reps</span>${stepper('reps', e.reps, `reps-${k}`, `ed-reps-${k}`, k)}</div>` : ''}
      <div class="field-row"><span class="field-label" id="work-${k}">${workLabel}</span>${stepper('work', e.work, `work-${k}`, `ed-work-${k}`, k)}</div>
      <div class="field-row"><span class="field-label" id="rest-${k}">Rest after (sec)</span>${stepper('rest', e.rest || 0, `rest-${k}`, `ed-rest-${k}`, k)}</div>
      ${e.mode === 'reps' ? html`<p class="muted small-text">Rep sets are self-paced: tap Set complete to start the rest. Seconds here only feed the estimate.</p>` : e.mode === 'emom' ? html`<p class="muted small-text">Each set starts on the clock. Tap Reps done to rest for the rest of the window.</p>` : ''}
      <label class="field"><span>Side label</span><input type="text" value="${e.side || ''}" maxlength="${M.LIMITS.sideLen}" data-edit-side="${k}" data-fk="ed-side-${k}" placeholder="e.g. Left, Right, 4 each direction" autocomplete="off"></label>
      <div class="quick-sides">${['', 'Left', 'Right'].map((sd) => html`<button type="button" class="chip-btn" aria-pressed="${(e.side || '') === sd}" data-action="ed-side" data-k="${k}" data-side="${sd}">${sd || 'No side'}</button>`)}</div>
      <div class="ed-actions">
        <button type="button" class="icon-btn" data-action="ed-move" data-k="${k}" data-delta="-1" ${raw(k === 0 ? 'disabled' : '')} aria-label="Move up" data-fk="ed-up-${k}">${icon('up')}</button>
        <button type="button" class="icon-btn" data-action="ed-move" data-k="${k}" data-delta="1" ${raw(k === n - 1 ? 'disabled' : '')} aria-label="Move down" data-fk="ed-dn-${k}">${icon('dn')}</button>
        <button type="button" class="btn ghost small" data-action="guide" data-id="${e.id}">${icon('info')}<span>Demo</span></button>
        <button type="button" class="btn ghost small" data-action="ed-dup" data-k="${k}">${icon('copy')}<span>Duplicate</span></button>
        <button type="button" class="btn ghost small danger" data-action="ed-del" data-k="${k}">${icon('trash')}<span>Delete</span></button>
      </div>
    </div>` : ''}
  </li>`;
}

function defaultEntry(ex) {
  if (ex.id.startsWith('EMOM')) {
    const m = /(\d+)\s*reps/.exec(ex.dose || '');
    return { id: ex.id, side: '', mode: 'emom', reps: m ? +m[1] : 10, work: 60, rest: 0 };
  }
  if (ex.timerSeconds) return { id: ex.id, side: '', mode: 'time', work: ex.timerSeconds, rest: 30 };
  const sec = /(\d+)\s*sec/i.exec(ex.dose || '');
  const reps = /(\d+)\s*reps?/i.exec(ex.dose || '');
  if (sec && !reps) return { id: ex.id, side: '', mode: 'time', work: Math.min(3600, +sec[1]), rest: 30 };
  const n = Math.min(100, ex.reps || (reps ? +reps[1] : 10));
  return { id: ex.id, side: '', mode: 'reps', reps: n, work: Math.max(10, n * 3), rest: 30 };
}

const EDIT_RANGES = { rounds: M.LIMITS.rounds, reps: M.LIMITS.reps, work: M.LIMITS.work, rest: M.LIMITS.rest };
const EDIT_STEP = { rounds: 1, reps: 1, work: 5, rest: 5 };

function setEditNum(field, k, value) {
  const [lo, hi] = EDIT_RANGES[field];
  const v = Math.min(hi, Math.max(lo, Math.round(Number(value) || 0)));
  if (field === 'rounds') st.edit.routine.rounds = v;
  else st.edit.routine.entries[k][field] = v;
}

// ---------------------------------------------------------------- player

function startWorkout(ref) {
  const r = routineByRef(ref);
  if (!r || !r.entries.length) return;
  const settings = store.settings();
  sound.enabled = settings.sound;
  sound.unlock();
  const sets = M.flattenPlan(r);
  const now = Date.now();
  const state = E.start(E.createSession(sets, { leadIn: settings.leadIn }), now);
  st.session = { ref, name: r.name, state, savedAt: now };
  st.burstShown = false;
  st.formOpen = false;
  st.playerKey = '';
  st.lastCue = '';
  if (r.kind !== 'link') store.addRecent(ref);
  persistSession();
  if (settings.wakeLock) wakeLock.request();
  cue(null, state);
  go('#/play');
}

function persistSession() {
  if (!st.session) { store.clearSession(); return; }
  st.session.savedAt = Date.now();
  store.saveSession(st.session);
}

function restoreSession() {
  const saved = store.loadSession();
  if (!saved || !saved.state || !Array.isArray(saved.state.sets) || !saved.state.sets.length) return;
  const now = Date.now();
  let state = saved.state;
  // Long gap since the app was last open: keep their place, paused, rather
  // than racing through the remaining sets.
  if (!state.paused && state.phase !== 'done' && now - (saved.savedAt || 0) > 30 * 60 * 1000) {
    state = E.pause(state, saved.savedAt || now);
  }
  st.session = { ...saved, state: E.tick(state, now) };
}

function playerKey(s) {
  return `${s.i}|${s.phase}|${s.paused}|${s.statuses.join('')}|${st.formOpen}|${sound.enabled}`;
}

const PHASE_LABEL = { lead: 'Get ready', work: 'Work', rest: 'Rest', emomRest: 'Rest until the minute ends', ready: 'Ready' };

function renderPlayer(force = false) {
  const ses = st.session;
  navEl.hidden = true;
  floatEl.hidden = true;
  document.body.dataset.route = 'play';
  if (!ses) { view.className = 'view view-play'; view.innerHTML = String(html`<div class="empty"><p>No workout running.</p><a class="btn primary" href="#/workouts">Choose a workout</a></div>`); return; }
  const s = ses.state;
  const key = playerKey(s);
  if (!force && key === st.playerKey) { updatePlayerClock(); return; }
  st.playerKey = key;
  destroyDemos();
  view.className = `view view-play`;
  view.innerHTML = String(s.phase === 'done' ? doneHTML(ses) : playerHTML(ses));
  updatePlayerClock();
  const field = view.querySelector('.player, .done');
  if (field) setThemeColor(getComputedStyle(field).backgroundColor);
  if (s.phase === 'done' && !st.burstShown) {
    st.burstShown = true;
    const sum = E.summary(s);
    if (sum.done > 0) chalkBurst(sum.done === sum.total ? 70 : 30);
  }
}

function setThemeColor(color) {
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', color));
}

function resetThemeColor() {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
    m.setAttribute('content', (m.getAttribute('media') || '').includes('dark') ? '#121a16' : '#f3ede1');
  });
  void dark;
}

// A light tap on iPhone (Safari 18+ fires a haptic when a switch toggles).
function haptic() {
  const el = document.getElementById('haptic');
  if (el) { try { el.click(); } catch { /* ignore */ } }
}

// Chalk-dust burst when a workout finishes. Skipped for reduced motion.
function chalkBurst(n) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const c = document.createElement('canvas');
  c.className = 'burst-canvas';
  c.setAttribute('aria-hidden', 'true');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  c.width = innerWidth * dpr;
  c.height = innerHeight * dpr;
  document.body.appendChild(c);
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  const colors = ['#f3ede1', '#ffffff', '#d4a64a', '#8fc7a8', '#1d4a3a'];
  const ox = innerWidth / 2;
  const oy = Math.min(200, innerHeight * 0.25);
  const parts = Array.from({ length: n }, () => {
    const a = Math.random() * Math.PI * 2;
    const v = 3 + Math.random() * 7;
    return { x: ox, y: oy, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 4, r: 2 + Math.random() * 5, c: colors[(Math.random() * colors.length) | 0], spin: Math.random() < 0.5 };
  });
  const t0 = performance.now();
  const frame = (t) => {
    const k = (t - t0) / 1400;
    g.clearRect(0, 0, innerWidth, innerHeight);
    parts.forEach((p) => {
      p.vy += 0.28; p.vx *= 0.985; p.x += p.vx; p.y += p.vy;
      g.globalAlpha = Math.max(0, 1 - k);
      g.fillStyle = p.c;
      g.beginPath();
      if (p.spin) g.rect(p.x, p.y, p.r * 1.6, p.r * 0.7); else g.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      g.fill();
    });
    if (k < 1) requestAnimationFrame(frame); else c.remove();
  };
  requestAnimationFrame(frame);
}

function playerHTML(ses) {
  const s = ses.state;
  const now = Date.now();
  const set = s.sets[s.i];
  const ex = M.exerciseById.get(set.id);
  const isRestish = s.phase === 'rest' || (s.phase === 'emomRest');
  const upIdx = s.phase === 'lead' ? 0 : (s.i + 1 < s.sets.length ? s.i + 1 : -1);
  const showNextAsTitle = s.phase === 'rest';
  const focusSet = showNextAsTitle && upIdx >= 0 ? s.sets[upIdx] : set;
  const focusEx = M.exerciseById.get(focusSet.id);
  const doneCount = s.statuses.filter((x) => x !== 'pending').length;
  const phaseCls = s.phase === 'emomRest' ? 'rest' : s.phase;
  const primaryLabel = s.paused ? ['play', 'Resume']
    : s.phase === 'work' && set.mode === 'reps' ? ['check', 'Set complete']
      : s.phase === 'work' && set.mode === 'emom' ? ['check', 'Reps done']
        : ['pause', 'Pause'];
  const showSecondaryPause = !s.paused && s.phase === 'work' && set.mode !== 'time';
  const target = (x) => (x.mode === 'time' ? `${x.work} sec` : x.mode === 'emom' ? `${x.reps} reps in ${x.work}s` : `${x.reps} reps`);
  let center;
  if (s.phase === 'work' && set.mode === 'reps') {
    center = html`<div class="ring-big">${set.reps}</div><div class="ring-unit">reps</div><div class="ring-sub" data-elapsed>0:00</div>`;
  } else if ((s.phase === 'work' || s.phase === 'emomRest') && set.mode === 'emom') {
    center = html`<div class="ring-reps">${s.phase === 'emomRest' ? html`${icon('check', 'tiny')} ${set.reps} reps done` : `${set.reps} reps`}</div><div class="ring-big" data-clock>0:00</div><div class="ring-sub">${s.phase === 'emomRest' ? 'until the next minute' : 'left in this minute'}</div>`;
  } else {
    center = s.phase === 'lead'
      ? html`<div class="ring-big countdown" data-count>5</div><div class="ring-sub">Get into position</div>`
      : html`<div class="ring-big" data-clock>0:00</div><div class="ring-sub">${s.phase === 'work' ? `of ${M.formatClock(set.work * 1000)}` : 'breathe easy'}</div>`;
  }
  const next = upIdx >= 0 ? s.sets[upIdx] : null;
  const nextEx = next && M.exerciseById.get(next.id);
  let nextLine;
  if (s.phase === 'rest') nextLine = next ? html`<span class="muted">Set ${upIdx + 1} of ${s.sets.length}${next.round !== set.round ? `, the start of round ${next.round}` : ''}</span>` : html`<span class="muted">Final recovery. Tap Next to finish.</span>`;
  else if (next) nextLine = html`<span class="muted">Up next${set.rest && s.phase !== 'lead' ? `, after ${set.rest}s rest` : ''}:</span> <strong>${nextEx.name}</strong>${next.side ? `, ${next.side.toLowerCase()}` : ''}, ${target(next)}`;
  else nextLine = html`<span class="muted">Final set${set.rest ? `, then ${set.rest}s recovery` : ''}.</span>`;
  const { regions } = M.muscleRegions(focusEx);
  return html`<div class="player phase-${phaseCls} ${s.paused ? 'is-paused' : ''}">
    <header class="pl-top">
      <button type="button" class="icon-btn" data-action="pl-exit" aria-label="Exit workout">${icon('close')}</button>
      <div class="pl-count"><strong>${ses.name}</strong><span>Set ${s.i + 1} of ${s.sets.length}${set.rounds > 1 ? `, round ${set.round} of ${set.rounds}` : ''}</span></div>
      <button type="button" class="icon-btn" data-action="pl-sound" aria-pressed="${sound.enabled}" aria-label="${sound.enabled ? 'Mute sounds' : 'Turn sounds on'}">${icon(sound.enabled ? 'sound' : 'mute')}</button>
    </header>
    <div class="pl-bar" role="progressbar" aria-label="Sets finished" aria-valuemin="0" aria-valuemax="${s.sets.length}" aria-valuenow="${doneCount}">
      ${s.sets.map((x, k) => html`<span class="seg-${s.statuses[k]} ${k === s.i ? 'cur' : ''} ${k > 0 && x.round !== s.sets[k - 1].round ? 'newround' : ''}"></span>`)}
    </div>
    <main class="pl-main">
      <p class="pl-phase">${s.paused ? html`<span class="paused-stamp">Paused</span>` : ''}${s.phase === 'rest' && next ? 'Rest, then' : PHASE_LABEL[s.phase]}</p>
      <h1 class="pl-name">${focusEx.name}</h1>
      <p class="pl-target">${focusSet.side ? html`<span class="side big">${focusSet.side}</span>` : ''}<span>${target(focusSet)}</span></p>
      <div class="ring-wrap">
        ${(s.phase === 'rest' || s.phase === 'emomRest') && !s.paused ? html`<span class="breath" aria-hidden="true"></span>` : ''}
        <svg class="ring" viewBox="0 0 220 220" aria-hidden="true"><circle class="ring-track" cx="110" cy="110" r="98"/><circle class="ring-fill" data-ring cx="110" cy="110" r="98" pathLength="1000" stroke-dasharray="1000" stroke-dashoffset="0"/></svg>
        <div class="ring-center" role="timer" aria-live="off">${center}</div>
      </div>
      <div class="pl-tools">
        <button type="button" class="tool" data-action="pl-form" aria-expanded="${st.formOpen}">${icon('sparkle')}<span>Form</span></button>
        <button type="button" class="tool" data-action="guide" data-id="${focusSet.id}">${icon('video')}<span>Demo</span></button>
        <button type="button" class="tool" data-action="pl-routine">${icon('list')}<span>Routine</span></button>
      </div>
      ${st.formOpen ? html`<div class="pl-form">
        ${focusEx.cue || focusEx.description ? html`<p>${focusEx.cue || focusEx.description}</p>` : ''}
        ${focusEx.primary?.length ? html`<p class="muted small-text"><strong>Targets:</strong> ${focusEx.primary.join(', ')}${focusEx.secondary?.length ? ` · also ${focusEx.secondary.join(', ')}` : ''}</p>` : ''}
        ${regions.length ? html`<div class="paper mini-map">${raw(muscleMapSvg(regions))}</div>` : ''}
      </div>` : ''}
      <p class="pl-next">${nextLine}</p>
    </main>
    <footer class="pl-controls">
      <button type="button" class="btn primary huge" data-action="pl-primary">${icon(primaryLabel[0])}<span>${primaryLabel[1]}</span></button>
      <div class="pl-row">
        <button type="button" class="ctl" data-action="pl-prev" aria-label="Previous exercise: restart the earlier set">${icon('prev')}<span>Previous</span></button>
        ${showSecondaryPause ? html`<button type="button" class="ctl" data-action="pl-pause" aria-label="Pause">${icon('pause')}<span>Pause</span></button>` : html`<span class="ctl-spacer"></span>`}
        <button type="button" class="ctl" data-action="pl-next" aria-label="Next exercise: skip to the next work set">${icon('next')}<span>Next</span></button>
      </div>
    </footer>
  </div>`;
}

function updatePlayerClock() {
  const ses = st.session;
  if (!ses || st.route.name !== 'play') return;
  const s = ses.state;
  const now = Date.now();
  const rem = E.phaseRemaining(s, now);
  const clock = view.querySelector('[data-clock]');
  if (clock && rem != null) clock.textContent = M.formatClock(rem);
  const el = view.querySelector('[data-elapsed]');
  if (el) el.textContent = `${M.formatElapsed(E.phaseElapsed(s, now))} elapsed`;
  const count = view.querySelector('[data-count]');
  if (count && rem != null) count.textContent = String(Math.max(1, Math.ceil(rem / 1000)));
  if (rem != null && !s.paused) {
    const sec = Math.ceil(rem / 1000);
    const key = `${s.i}|${s.phase}|${sec}`;
    if (sec >= 1 && sec <= 3 && key !== st.lastPulse) {
      st.lastPulse = key;
      const c = view.querySelector('.ring-center');
      if (c) { c.classList.remove('pulse'); void c.offsetWidth; c.classList.add('pulse'); }
    }
  }
  const ring = view.querySelector('[data-ring]');
  if (ring) {
    let frac = 1;
    if (rem != null && s.phaseDur) frac = rem / s.phaseDur;
    ring.setAttribute('stroke-dashoffset', String(Math.round(1000 * (1 - frac))));
  }
}

function doneHTML(ses) {
  const s = ses.state;
  const sum = E.summary(s);
  const complete = sum.done === sum.total;
  const label = { done: 'Done', skipped: 'Skipped', partial: 'Window ran out', pending: 'Unfinished' };
  const rounds = [...new Set(s.sets.map((x) => x.round))];
  return html`<div class="done">
    <div class="done-hero">
      <div class="burst ${complete ? '' : 'partial'}" aria-hidden="true">${icon(complete ? 'check' : 'sparkle')}</div>
      <h1>${complete ? 'Done.' : 'Ended early'}</h1>
      <p class="done-sub">${complete ? `All ${sum.total} sets of ${ses.name}, in ${M.formatElapsed(sum.activeMs)}.` : `${sum.done} of ${sum.total} sets of ${ses.name}, in ${M.formatElapsed(sum.activeMs)}.`}</p>
    </div>
    <ul class="stats">
      <li class="st-done"><strong>${sum.done}</strong><span>completed</span></li>
      <li class="st-skipped"><strong>${sum.skipped}</strong><span>skipped</span></li>
      ${sum.partial ? html`<li class="st-partial"><strong>${sum.partial}</strong><span>window ran out</span></li>` : ''}
      <li class="st-pending"><strong>${sum.unfinished}</strong><span>unfinished</span></li>
    </ul>
    <section class="done-list" aria-label="Every set">
      ${rounds.map((rn) => html`<h2 class="h-small">Round ${rn}</h2><ul class="statuslist">${s.sets.map((x, k) => (x.round !== rn ? '' : html`<li class="sl-${s.statuses[k]}">
        <span class="sl-icon" aria-hidden="true">${icon(s.statuses[k] === 'done' ? 'check' : s.statuses[k] === 'skipped' ? 'skip' : s.statuses[k] === 'partial' ? 'clock' : 'close')}</span>
        <span class="sl-name">${M.exerciseById.get(x.id).name}${x.side ? html`<span class="muted">, ${x.side.toLowerCase()}</span>` : ''}</span>
        <span class="sl-status">${label[s.statuses[k]]}</span>
      </li>`))}</ul>`)}
    </section>
    <div class="action-bar">
      <button type="button" class="btn" data-action="pl-repeat">Do it again</button>
      <button type="button" class="btn primary grow" data-action="pl-finish">Finish</button>
    </div>
  </div>`;
}

function setSession(state, { userAction = false } = {}) {
  const prev = st.session.state;
  st.session.state = state;
  cue(prev, state, userAction);
  persistSession();
  if (st.route.name === 'play') renderPlayer();
  if (state.phase === 'done') wakeLock.release();
}

// Sounds + screen-reader announcements on transitions.
function cue(prev, next, userAction = false) {
  const changed = !prev || prev.i !== next.i || prev.phase !== next.phase;
  if (!changed) return;
  haptic();
  const set = next.sets[next.i];
  const ex = set && M.exerciseById.get(set.id);
  if (next.phase === 'done') { sound.finish(); announce('Workout finished'); return; }
  if (next.phase === 'work') {
    if (!userAction) sound.go();
    announce(`${ex.name}${set.side ? `, ${set.side}` : ''}. ${set.mode === 'time' ? `${set.work} seconds` : `${set.reps} reps`}`);
  } else if (next.phase === 'rest' || next.phase === 'emomRest') {
    sound.rest();
    announce(`Rest${next.phaseDur ? `, ${Math.round(E.phaseRemaining(next, Date.now()) / 1000)} seconds` : ''}`);
  } else if (next.phase === 'lead') {
    announce(`Get ready: ${ex.name}`);
  }
}

function countdownBeeps(now) {
  const s = st.session?.state;
  if (!s || s.paused || s.phaseDur == null || s.phase === 'done') return;
  const rem = E.phaseRemaining(s, now);
  const sec = Math.ceil(rem / 1000);
  if (sec >= 1 && sec <= 3) {
    const key = `${s.i}|${s.phase}|${s.phaseStart}|${sec}`;
    if (key !== st.lastCue) { st.lastCue = key; sound.tick(); }
  }
}

function onTick() {
  const now = Date.now();
  if (st.session && st.session.state.phase !== 'done') {
    const prev = st.session.state;
    const next = E.tick(prev, now);
    if (next !== prev) setSession(next);
    else if (st.route.name === 'play') updatePlayerClock();
    countdownBeeps(now);
    if (now - (st.session.savedAt || 0) > 5000) persistSession();
  }
  if (st.timers.size) tickTimers(now);
}

// ---------------------------------------------------------------- sheets

function openSheet(kind, props = {}) {
  st.sheetReturnFocus = document.activeElement;
  st.sheet = { kind, props };
  renderSheet();
}

function closeSheet() {
  if (!st.sheet) return;
  const { kind } = st.sheet;
  st.sheet = null;
  sheetHost.innerHTML = '';
  sheetHost.hidden = true;
  view.inert = false;
  navEl.inert = false;
  destroyDemos(sheetHost);
  if (kind === 'guide' && st.pausedForDemo && st.session) {
    st.pausedForDemo = false;
    setSession(E.resume(st.session.state, Date.now()), { userAction: true });
    toast('Workout resumed');
  }
  const back = st.sheetReturnFocus;
  if (back && document.contains(back)) back.focus({ preventScroll: true });
}

function renderSheet() {
  const sh = st.sheet;
  if (!sh) return;
  let title = '';
  let body = '';
  let wide = false;
  switch (sh.kind) {
    case 'guide': {
      const ex = M.exerciseById.get(sh.props.id);
      title = '';
      body = guideHTML(ex, { compact: true });
      wide = true;
      break;
    }
    case 'routine': title = 'Full routine'; body = routineSheet(); break;
    case 'picker': title = 'Add a move'; body = pickerSheet(); wide = true; break;
    case 'settings': title = 'Settings'; body = settingsSheet(); break;
    case 'io': title = 'Import / export'; body = ioSheet(); break;
    case 'exit': title = 'Leave this workout?'; body = exitSheet(); break;
    case 'routine-menu': {
      const r = store.getRoutine(sh.props.id);
      title = r ? r.name : 'Routine';
      body = routineMenuSheet(r);
      break;
    }
    default: return;
  }
  sheetHost.hidden = false;
  sheetHost.innerHTML = String(html`<div class="sheet-backdrop" data-action="close-sheet"></div>
    <section class="sheet ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
      <div class="sheet-grip" aria-hidden="true"></div>
      <header class="sheet-head">${title ? html`<h2 id="sheet-title">${title}</h2>` : html`<span></span>`}
        <button type="button" class="icon-btn" data-action="close-sheet" aria-label="Close">${icon('close')}</button></header>
      <div class="sheet-body">${raw(String(body))}</div>
    </section>`);
  view.inert = true;
  navEl.inert = true;
  mountDynamic(sheetHost);
  const target = sheetHost.querySelector('[data-autofocus]') || sheetHost.querySelector('#sheet-title') || sheetHost.querySelector('.sheet-head .icon-btn');
  if (target) { if (!target.hasAttribute('tabindex') && target.id === 'sheet-title') target.setAttribute('tabindex', '-1'); target.focus({ preventScroll: true }); }
}

function routineSheet() {
  const s = st.session.state;
  const rounds = [...new Set(s.sets.map((x) => x.round))];
  const label = { done: 'Done', skipped: 'Skipped', partial: 'Time ran out', pending: '' };
  return html`<p class="muted small-text">“Go to set” jumps the workout there. “Demo” opens the exercise without moving.</p>
    ${rounds.map((rn) => html`<h3 class="h-small">Round ${rn}</h3><ol class="rs-list">${s.sets.map((x, k) => {
      if (x.round !== rn) return '';
      const ex = M.exerciseById.get(x.id);
      const cur = k === s.i;
      return html`<li class="rs-item ${cur ? 'cur' : ''} sl-${s.statuses[k]}">
        <div class="rs-text"><span class="rs-name">${ex.name}</span><span class="muted small-text">${x.side ? `${x.side} · ` : ''}${M.doseText(x)}${label[s.statuses[k]] ? ` · ${label[s.statuses[k]]}` : ''}${cur ? ' · Now' : ''}</span></div>
        <button type="button" class="btn ghost small" data-action="guide" data-id="${x.id}" aria-label="Demo: ${ex.name}">${icon('info')}<span>Demo</span></button>
        <button type="button" class="btn small ${cur ? '' : 'primary'}" data-action="pl-jump" data-k="${k}" aria-label="Go to set ${k + 1}: ${ex.name}" ${raw(cur ? 'disabled' : '')}>Go to set</button>
      </li>`;
    })}</ol>`)}`;
}

function pickerSheet() {
  const q = st.sheet.props.q || '';
  const list = M.searchExercises(q);
  return html`<div class="search sticky">${icon('search')}<input type="search" data-input="pickq" data-fk="pickq" value="${q}" placeholder="Search 68 exercises" aria-label="Search exercises" data-autofocus autocomplete="off"></div>
    <ul class="picklist">${list.map((ex) => {
      const src = M.sourceOf(ex);
      return html`<li><button type="button" class="pick" data-action="pick" data-id="${ex.id}">
        <span class="step-body"><span class="step-name">${ex.name}</span><span class="step-meta">${src ? src.name : ''} · ${ex.equipment || ''}</span></span>
        ${icon('plus')}</button></li>`;
    })}</ul>`;
}

function settingsSheet() {
  const s = store.settings();
  const toggle = (key, label, desc, on) => html`<label class="toggle"><span><strong>${label}</strong><span class="muted small-text">${desc}</span></span>
    <input type="checkbox" role="switch" data-setting="${key}" ${raw(on ? 'checked' : '')}></label>`;
  return html`${toggle('sound', 'Sound cues', sound.available ? 'Beeps for the last 3 seconds and each change. They mix with your music and follow the silent switch.' : 'Audio isn’t available in this browser.', s.sound)}
    ${toggle('wakeLock', 'Keep screen awake', wakeLock.supported ? 'Keeps the display on during a workout.' : 'Not supported on this device. Raise Auto-Lock in iPhone Settings if needed.', s.wakeLock)}
    <label class="field"><span><strong>Get-ready countdown</strong></span>
      <select data-setting="leadIn">${[0, 5, 10].map((v) => html`<option value="${v}" ${raw(s.leadIn === v ? 'selected' : '')}>${v ? `${v} seconds` : 'Off'}</option>`)}</select></label>
    <div class="callout info">${icon('info')}<div><strong>About background timing</strong><p>iPhone pauses web apps in the background, so the app can’t beep while it’s hidden or locked. When you come back, the clock catches up to where it should be.</p></div></div>
    <p class="muted small-text">Workout Studio ${VERSION}. Your routines stay in this browser; nothing is sent anywhere. Catalog snapshot: v19, December 10, 2026 (68 exercises, 21 sources, 11 starters).</p>`;
}

function ioSheet() {
  const n = store.listRoutines().length;
  return html`<section><h3>Export</h3>
      <p class="muted small-text">${n ? `Save all ${n} routine${n === 1 ? '' : 's'} as a JSON file to move them to another device or app.` : 'You have no saved routines yet.'}</p>
      <div class="row-gap"><button type="button" class="btn primary" data-action="export-all" ${raw(n ? '' : 'disabled')}>${icon('share')}<span>Export file</span></button>
      <button type="button" class="btn" data-action="copy-json" ${raw(n ? '' : 'disabled')}>${icon('copy')}<span>Copy JSON</span></button></div></section>
    <section><h3>Import</h3>
      <p class="muted small-text">Imported routines are added alongside your existing ones; nothing is overwritten.</p>
      <label class="btn file-btn">${icon('download')}<span>Choose a JSON file</span><input type="file" accept="application/json,.json,text/plain" data-import-file class="sr-only"></label>
      <label class="field"><span>Or paste JSON</span><textarea rows="4" data-import-text data-fk="imp" placeholder='{"format":"workout-studio-routines", ...}'></textarea></label>
      <button type="button" class="btn" data-action="import-paste">Import pasted JSON</button>
      ${st.importErrors.length ? html`<div class="callout error" role="alert">${icon('warn')}<div><strong>Couldn’t import</strong><ul>${st.importErrors.slice(0, 8).map((e) => html`<li>${e}</li>`)}</ul>${st.importErrors.length > 8 ? html`<p>…and ${st.importErrors.length - 8} more.</p>` : ''}</div></div>` : ''}
    </section>`;
}

function exitSheet() {
  return html`<p>Your place is saved if you just need a moment.</p>
    <div class="stack">
      <button type="button" class="btn primary" data-action="close-sheet" data-autofocus>Keep going</button>
      <button type="button" class="btn" data-action="pl-minimize">Pause and leave</button>
      <button type="button" class="btn danger" data-action="pl-end">End workout and see summary</button>
    </div>`;
}

function routineMenuSheet(r) {
  if (!r) return html`<p>Not found.</p>`;
  return html`<div class="stack">
    <a class="btn" href="#/edit/${r.id}" data-action="close-sheet-nav">${icon('edit')}<span>Edit</span></a>
    <button type="button" class="btn" data-action="dup" data-id="${r.id}">${icon('copy')}<span>Duplicate</span></button>
    <button type="button" class="btn" data-action="share" data-ref="m:${r.id}" ${raw(r.entries.length ? '' : 'disabled')}>${icon('link')}<span>Share link</span></button>
    <button type="button" class="btn" data-action="export-one" data-id="${r.id}">${icon('share')}<span>Export JSON</span></button>
    <button type="button" class="btn danger" data-action="del" data-id="${r.id}">${icon('trash')}<span>Delete</span></button>
  </div>`;
}

// ---------------------------------------------------------------- dynamic mounts

function destroyDemos(scope) {
  st.demos = st.demos.filter((d) => {
    if (!scope || scope.contains(d.host)) { d.ctrl?.destroy(); return false; }
    return true;
  });
}

function mountDynamic(root) {
  root.querySelectorAll('[data-pose]').forEach((host) => {
    const base = M.exerciseById.get(host.dataset.pose);
    const ctrl = mountPoseDemo(host, base.visual, { title: host.dataset.title });
    if (!ctrl) host.innerHTML = sanitizeSvg(base.visual);
    st.demos.push({ host, ctrl });
  });
}

// ---------------------------------------------------------------- actions

async function shareRoutine(ref) {
  const r = routineByRef(ref);
  if (!r) return;
  const base = location.href.split('#')[0].split('?')[0];
  const url = M.buildShareUrl(base, r);
  try {
    if (navigator.share) { await navigator.share({ title: r.name, text: `${r.name} · Workout Studio`, url }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); toast('Link copied'); }
  catch { prompt('Copy this link', url); }
}

async function exportJSON(routines, filename) {
  const text = JSON.stringify(M.exportRoutines(routines), null, 2);
  const file = new File([text], filename, { type: 'application/json' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: filename });
      return;
    }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast('Export downloaded');
}

const today = () => new Date().toISOString().slice(0, 10);
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'routine';

function doImport(text) {
  try {
    const routines = M.parseImport(text);
    const ids = store.importRoutines(routines);
    st.importErrors = [];
    closeSheet();
    toast(`Imported ${ids.length} routine${ids.length === 1 ? '' : 's'}`);
    go('#/mine');
  } catch (e) {
    st.importErrors = e.messages || [String(e.message || e)];
    renderSheet();
  }
}

function customize(ref) {
  const r = routineByRef(ref);
  if (!r) return;
  const id = store.createRoutine({
    name: store.uniqueName(r.kind === 'starter' ? `My ${r.name}` : r.name),
    rounds: r.rounds,
    note: r.note || '',
    entries: r.entries.map(({ legacyDefault, ...e }) => ({ ...e })),
    basedOn: r.kind === 'starter' ? r.id : null,
  });
  st.edit = null;
  toast('Saved a copy to My routines');
  go(`#/edit/${id}`);
}

const actions = {
  back: (el) => back(el.dataset.fallback),
  settings: () => openSheet('settings'),
  'close-sheet': () => closeSheet(),
  'close-sheet-nav': () => { st.sheet = null; sheetHost.innerHTML = ''; sheetHost.hidden = true; view.inert = false; navEl.inert = false; },
  'clear-filters': () => { st.filters = { duration: '', equipment: '', focus: '' }; render(); },
  fav: (el) => {
    const ref = el.dataset.ref;
    const on = !store.isFavorite(ref);
    store.setFavorite(ref, on);
    toast(on ? 'Added to favorites' : 'Removed from favorites', { duration: 2000 });
    render();
    if (on) document.querySelectorAll(`[data-action="fav"][data-ref="${CSS.escape(ref)}"]`).forEach((b) => b.classList.add('pop'));
  },
  start: (el) => {
    if (st.session && st.session.state.phase !== 'done') {
      st.pendingStart = el.dataset.ref;
      if (!confirm(`End “${st.session.name}” and start a new workout?`)) return;
    }
    startWorkout(el.dataset.ref);
  },
  customize: (el) => customize(el.dataset.ref),
  share: (el) => shareRoutine(el.dataset.ref),
  'save-link': () => {
    const r = st.linkRoutine;
    if (!r) return;
    const id = store.createRoutine({ ...r, name: store.uniqueName(r.name) });
    st.linkRoutine = null;
    toast('Saved to My routines');
    go(`#/review/m:${id}`);
  },
  guide: (el) => {
    const id = el.dataset.id;
    if (st.sheet && st.sheet.kind !== 'guide') { st.sheet = null; }
    if (st.session && st.route.name === 'play' && !st.session.state.paused && st.session.state.phase !== 'done') {
      st.pausedForDemo = true;
      setSession(E.pause(st.session.state, Date.now()), { userAction: true });
    }
    openSheet('guide', { id });
  },
  gtab: (el) => {
    st.guideTab[el.dataset.id] = el.dataset.tab;
    const container = el.closest('.guide');
    const scope = container.closest('#sheet') ? sheetHost : view;
    destroyDemos(container);
    const ex = M.exerciseById.get(el.dataset.id);
    const tmp = document.createElement('div');
    tmp.innerHTML = String(guideHTML(ex, { compact: !!container.closest('#sheet') }));
    const fresh = tmp.firstElementChild;
    container.replaceWith(fresh);
    mountDynamic(fresh);
    fresh.querySelector(`[data-tab="${el.dataset.tab}"]`)?.focus();
    void scope;
  },
  'yt-load': (el) => {
    const ex = M.exerciseById.get(el.dataset.id);
    const src = M.sourceOf(ex);
    const host = el.closest('.yt');
    const iframe = document.createElement('iframe');
    iframe.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(src.id)}?start=${Number(ex.time) || 0}&autoplay=1&playsinline=1&rel=0&modestbranding=1`;
    iframe.title = `${ex.name} source video`;
    iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    iframe.setAttribute('allowfullscreen', '');
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    host.innerHTML = '';
    host.appendChild(iframe);
  },
  'tw-mode': (el) => { const t = timerState(el.dataset.key, 30); t.mode = el.dataset.mode; t.startAt = null; t.acc = 0; refreshTimerWidget(el.dataset.key); },
  'tw-adj': (el) => { const t = timerState(el.dataset.key, 30); t.dur = Math.min(3600, Math.max(1, t.dur + Number(el.dataset.delta))); if (t.startAt == null) t.acc = 0; refreshTimerWidget(el.dataset.key); },
  'tw-toggle': (el) => {
    sound.unlock();
    const t = timerState(el.dataset.key, 30);
    const now = Date.now();
    if (t.startAt != null) { t.acc += now - t.startAt; t.startAt = null; }
    else { if (t.mode === 'down' && t.acc >= t.dur * 1000) t.acc = 0; t.startAt = now; }
    refreshTimerWidget(el.dataset.key);
    document.querySelector(`[data-tw="${CSS.escape(el.dataset.key)}"] [data-action="tw-toggle"]`)?.focus();
  },
  'tw-reset': (el) => { const t = timerState(el.dataset.key, 30); t.startAt = null; t.acc = 0; refreshTimerWidget(el.dataset.key); },

  // player
  'pl-primary': () => { haptic(); setSession(E.primary(st.session.state, Date.now()), { userAction: true }); },
  'pl-pause': () => setSession(E.togglePause(st.session.state, Date.now()), { userAction: true }),
  'pl-next': () => setSession(E.next(st.session.state, Date.now()), { userAction: true }),
  'pl-prev': () => setSession(E.previous(st.session.state, Date.now()), { userAction: true }),
  'pl-form': () => { st.formOpen = !st.formOpen; renderPlayer(); view.querySelector('[data-action="pl-form"]')?.focus(); },
  'pl-routine': () => openSheet('routine'),
  'pl-jump': (el) => { closeSheet(); setSession(E.jumpTo(st.session.state, Number(el.dataset.k), Date.now()), { userAction: true }); },
  'pl-sound': () => { sound.enabled = !sound.enabled; store.setSettings({ sound: sound.enabled }); if (sound.enabled) sound.unlock(); renderPlayer(); view.querySelector('[data-action="pl-sound"]')?.focus(); },
  'pl-exit': () => openSheet('exit'),
  'pl-minimize': () => {
    closeSheet();
    if (!st.session.state.paused) setSession(E.pause(st.session.state, Date.now()), { userAction: true });
    wakeLock.release();
    go('#/workouts');
  },
  'pl-end': () => { closeSheet(); setSession(E.end(st.session.state, Date.now()), { userAction: true }); },
  'pl-finish': () => {
    st.session = null; persistSession(); wakeLock.release();
    if (st.updatePending) { location.hash = '#/workouts'; location.reload(); return; }
    go('#/workouts');
  },
  'pl-repeat': () => { const ref = st.session.ref; st.session = null; startWorkout(ref); },
  'return-player': () => {
    if (store.settings().wakeLock) wakeLock.request();
    sound.unlock();
    go('#/play');
  },
  'discard-session': () => {
    const saved = st.session;
    st.session = null;
    persistSession();
    render();
    toast('Workout discarded', { action: 'Undo', onAction: () => { st.session = saved; persistSession(); render(); } });
  },

  // my routines
  'new-routine': () => {
    const id = store.createRoutine({ name: store.uniqueName('My routine'), rounds: 1, entries: [] });
    st.edit = null;
    go(`#/edit/${id}`);
    setTimeout(() => openSheet('picker', { q: '' }), 50);
  },
  'import-open': () => { st.importErrors = []; openSheet('io'); },
  'export-all': () => exportJSON(store.listRoutines(), `workout-studio-routines-${today()}.json`),
  'export-one': (el) => { const r = store.getRoutine(el.dataset.id); if (r) exportJSON([r], `${slug(r.name)}-${today()}.json`); },
  'copy-json': async () => {
    const text = JSON.stringify(M.exportRoutines(store.listRoutines()), null, 2);
    try { await navigator.clipboard.writeText(text); toast('JSON copied'); } catch { toast('Copy isn’t available here. Use Export file instead.'); }
  },
  'import-paste': () => { const t = sheetHost.querySelector('[data-import-text]'); doImport(t ? t.value : ''); },
  'routine-menu': (el) => openSheet('routine-menu', { id: el.dataset.id }),
  dup: (el) => {
    const r = store.getRoutine(el.dataset.id);
    if (!r) return;
    store.createRoutine({ ...r, name: store.uniqueName(r.name) });
    closeSheet();
    toast('Duplicated');
    render();
  },
  del: (el) => {
    const removed = store.deleteRoutine(el.dataset.id);
    closeSheet();
    if (!removed) return;
    if (st.edit && st.edit.routine.id === el.dataset.id) st.edit = null;
    if (st.route.name === 'edit') go('#/mine'); else render();
    toast(`Deleted “${removed.routine.name}”`, { action: 'Undo', duration: 7000, onAction: () => { store.restoreRoutine(removed); render(); } });
  },

  // editor
  'ed-expand': (el) => { const k = Number(el.dataset.k); st.edit.expanded = st.edit.expanded === k ? null : k; render(); },
  'ed-step': (el) => {
    const field = el.dataset.field;
    const k = el.dataset.k === '' ? null : Number(el.dataset.k);
    const cur = field === 'rounds' ? st.edit.routine.rounds : st.edit.routine.entries[k][field] || 0;
    setEditNum(field, k, cur + Number(el.dataset.delta) * EDIT_STEP[field]);
    persistEdit();
  },
  'ed-mode': (el) => {
    const k = Number(el.dataset.k);
    const e = st.edit.routine.entries[k];
    const mode = el.dataset.mode;
    if (e.mode === mode) return;
    e.mode = mode;
    if (mode === 'emom') { e.work = 60; e.reps = e.reps || 10; }
    if (mode === 'reps') { e.reps = e.reps || 10; }
    if (mode === 'time') { e.work = e.work || 30; }
    persistEdit();
  },
  'ed-side': (el) => { st.edit.routine.entries[Number(el.dataset.k)].side = el.dataset.side; persistEdit(); },
  'ed-move': (el) => {
    const k = Number(el.dataset.k);
    const to = k + Number(el.dataset.delta);
    moveEntry(k, to);
    st.edit.expanded = to;
    persistEdit();
    const target = view.querySelector(`[data-fk="${el.dataset.delta < 0 ? 'ed-up' : 'ed-dn'}-${to}"]`);
    (target && !target.disabled ? target : view.querySelector(`[data-fk="ed-sum-${to}"]`))?.focus();
    announce(`Moved to position ${to + 1}`);
  },
  'ed-dup': (el) => {
    const k = Number(el.dataset.k);
    const list = st.edit.routine.entries;
    list.splice(k + 1, 0, { ...list[k] });
    st.edit.expanded = k + 1;
    persistEdit();
    toast('Duplicated move', { duration: 2000 });
  },
  'ed-del': (el) => {
    const k = Number(el.dataset.k);
    const list = st.edit.routine.entries;
    const [removed] = list.splice(k, 1);
    st.edit.expanded = null;
    persistEdit();
    const ex = M.exerciseById.get(removed.id);
    const id = st.edit.routine.id;
    toast(`Removed ${ex.name}`, { action: 'Undo', duration: 7000, onAction: () => {
      if (!st.edit || st.edit.routine.id !== id) loadEdit(id);
      st.edit.routine.entries.splice(Math.min(k, st.edit.routine.entries.length), 0, removed);
      st.edit.expanded = k;
      persistEdit();
    } });
  },
  'ed-add': () => openSheet('picker', { q: '' }),
  pick: (el) => {
    const ex = M.exerciseById.get(el.dataset.id);
    st.edit.routine.entries.push(defaultEntry(ex));
    st.edit.expanded = st.edit.routine.entries.length - 1;
    closeSheet();
    persistEdit();
    toast(`Added ${ex.name}`, { duration: 2000 });
    requestAnimationFrame(() => view.querySelector(`[data-fk="ed-sum-${st.edit.expanded}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  },
};

function moveEntry(from, to) {
  const list = st.edit.routine.entries;
  if (to < 0 || to >= list.length || from === to) return;
  const [item] = list.splice(from, 1);
  list.splice(to, 0, item);
}

// Focus-preserving re-render wrapper for editor and search.
function rerenderKeepFocus() {
  const a = document.activeElement;
  const fk = a && a.dataset ? a.dataset.fk : null;
  const sel = a && 'selectionStart' in a ? [a.selectionStart, a.selectionEnd] : null;
  render();
  if (fk) {
    const el = document.querySelector(`[data-fk="${CSS.escape(fk)}"]`);
    if (el) { el.focus({ preventScroll: true }); if (sel && el.setSelectionRange) { try { el.setSelectionRange(...sel); } catch { /* number inputs */ } } }
  }
}

// ---------------------------------------------------------------- events

document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const fn = actions[el.dataset.action];
  if (!fn) return;
  if (el.tagName !== 'A' || el.dataset.action === 'close-sheet-nav') {
    if (el.tagName !== 'A') ev.preventDefault();
  }
  fn(el, ev);
});

document.addEventListener('input', (ev) => {
  const t = ev.target;
  if (t.dataset.input === 'exq') {
    st.exQuery = t.value;
    clearTimeout(st.searchTimer);
    st.searchTimer = setTimeout(rerenderKeepFocus, 120);
  } else if (t.dataset.input === 'pickq') {
    st.sheet.props.q = t.value;
    clearTimeout(st.searchTimer);
    st.searchTimer = setTimeout(() => {
      const list = sheetHost.querySelector('.picklist');
      const tmp = document.createElement('div');
      tmp.innerHTML = String(pickerSheet());
      list.replaceWith(tmp.querySelector('.picklist'));
    }, 100);
  } else if (t.dataset.edit === 'name' && st.edit) {
    st.edit.routine.name = t.value;
    store.upsertRoutine({ ...st.edit.routine, name: t.value.trim() || 'Untitled routine' });
  } else if (t.dataset.edit === 'note' && st.edit) {
    st.edit.routine.note = t.value;
    store.upsertRoutine(st.edit.routine);
  } else if (t.dataset.editSide != null && st.edit) {
    st.edit.routine.entries[Number(t.dataset.editSide)].side = t.value.slice(0, M.LIMITS.sideLen);
    store.upsertRoutine(st.edit.routine);
  }
});

document.addEventListener('change', (ev) => {
  const t = ev.target;
  if (t.dataset.filter) { st.filters[t.dataset.filter] = t.value; render(); view.querySelector(`[data-filter="${t.dataset.filter}"]`)?.focus(); return; }
  if (t.dataset.editNum && st.edit) {
    const k = t.dataset.k === '' ? null : Number(t.dataset.k);
    setEditNum(t.dataset.editNum, k, t.value);
    persistEdit(false);
    rerenderKeepFocus();
    return;
  }
  if (t.dataset.editSide != null && st.edit) { persistEdit(false); rerenderKeepFocus(); return; }
  if (t.dataset.twdur) {
    const tm = timerState(t.dataset.twdur, 30);
    tm.dur = Math.min(3600, Math.max(1, Math.round(Number(t.value) || 30)));
    if (tm.startAt == null) tm.acc = 0;
    refreshTimerWidget(t.dataset.twdur);
    return;
  }
  if (t.dataset.setting) {
    const key = t.dataset.setting;
    const val = t.type === 'checkbox' ? t.checked : Number(t.value);
    store.setSettings({ [key]: val });
    if (key === 'sound') { sound.enabled = val; if (val) { sound.unlock(); sound.tick(); } }
    if (key === 'wakeLock') {
      if (val && st.session && st.session.state.phase !== 'done') wakeLock.request();
      if (!val) wakeLock.release();
    }
    return;
  }
  if (t.dataset.importFile != null && t.files && t.files[0]) {
    const f = t.files[0];
    if (f.size > M.LIMITS.importBytes) { st.importErrors = [`File is too large (${Math.round(f.size / 1024)} KB).`]; renderSheet(); return; }
    f.text().then(doImport);
  }
});

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && st.sheet) { ev.preventDefault(); closeSheet(); }
  if (st.sheet && ev.key === 'Tab') {
    const f = [...sheetHost.querySelectorAll('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0];
    const last = f[f.length - 1];
    if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
    else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
  }
  if (st.route.name === 'play' && !st.sheet && st.session && st.session.state.phase !== 'done') {
    if (ev.key === ' ' && !(ev.target.closest('button,a,input,select,textarea'))) { ev.preventDefault(); actions['pl-primary'](); }
    if (ev.key === 'ArrowRight' && ev.altKey) actions['pl-next']();
    if (ev.key === 'ArrowLeft' && ev.altKey) actions['pl-prev']();
  }
});

// Drag to reorder in the editor (buttons remain the accessible path).
let drag = null;
document.addEventListener('pointerdown', (ev) => {
  const h = ev.target.closest('[data-drag]');
  if (!h || !st.edit) return;
  const item = h.closest('.ed-item');
  const list = item.parentElement;
  const items = [...list.children];
  ev.preventDefault();
  h.setPointerCapture(ev.pointerId);
  drag = { from: Number(h.dataset.drag), to: Number(h.dataset.drag), y0: ev.clientY, item, items, rects: items.map((x) => x.getBoundingClientRect()), h };
  item.classList.add('dragging');
});
document.addEventListener('pointermove', (ev) => {
  if (!drag) return;
  const dy = ev.clientY - drag.y0;
  drag.item.style.transform = `translateY(${dy}px)`;
  const mid = drag.rects[drag.from].top + drag.rects[drag.from].height / 2 + dy;
  let to = drag.from;
  drag.rects.forEach((r, i) => { if (mid > r.top + r.height / 2 && i > to && i > drag.from) to = i; if (mid < r.top + r.height / 2 && i < drag.from && to >= drag.from) to = i; });
  if (to !== drag.to) {
    drag.to = to;
    drag.items.forEach((x, i) => {
      if (x === drag.item) return;
      let shift = 0;
      const hgt = drag.rects[drag.from].height + 8;
      if (drag.from < to && i > drag.from && i <= to) shift = -hgt;
      if (drag.from > to && i >= to && i < drag.from) shift = hgt;
      x.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  }
});
const endDrag = () => {
  if (!drag) return;
  const { from, to } = drag;
  drag = null;
  if (from !== to) {
    moveEntry(from, to);
    st.edit.expanded = null;
    persistEdit();
    announce(`Moved to position ${to + 1}`);
  } else render();
};
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    onTick();
    if (st.session && st.route.name === 'play' && st.session.state.phase !== 'done') {
      renderPlayer(true);
      if (store.settings().wakeLock) wakeLock.reacquire();
    }
  } else if (st.session) {
    persistSession();
  }
});
window.addEventListener('pagehide', () => { if (st.session) persistSession(); });

window.addEventListener('hashchange', () => {
  const prevRoute = st.route.name;
  if (st.sheet) { st.sheet = null; sheetHost.innerHTML = ''; sheetHost.hidden = true; view.inert = false; navEl.inert = false; }
  if (prevRoute === 'edit' && parseHash().name !== 'edit') st.edit = null;
  render();
  afterNavigate();
});

// ---------------------------------------------------------------- boot

function boot() {
  const settings = store.settings();
  sound.enabled = settings.sound;
  restoreSession();
  const q = M.routineFromQuery(location.search);
  if (q) {
    if (q.error) {
      history.replaceState(null, '', location.pathname + '#/workouts');
      render();
      toast(q.error, { tone: 'error', duration: 8000 });
    } else if (q.kind === 'starter') {
      history.replaceState(null, '', `${location.pathname}#/review/s:${q.routine.id}`);
      render();
    } else {
      st.linkRoutine = q.routine;
      try { sessionStorage.setItem('ws.link', JSON.stringify(q.routine)); } catch { /* ignore */ }
      history.replaceState(null, '', `${location.pathname}#/review/link`);
      render();
    }
  } else {
    if (!location.hash) history.replaceState(null, '', `${location.pathname}#/workouts`);
    render();
  }
  setInterval(onTick, 200);
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    // When an update takes over, reload once so the new design shows straight
    // away, but never in the middle of a workout.
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded) return;
      if (st.route.name === 'play' && st.session && st.session.state.phase !== 'done') { st.updatePending = true; return; }
      reloaded = true;
      location.reload();
    });
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => reg.update()).catch(() => {});
  }
  // Dev self-check: catalog integrity in the console.
  const rep = M.integrityReport();
  if (rep.problems.length) console.warn('Catalog problems', rep.problems);
}

boot();
