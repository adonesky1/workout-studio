// SVG helpers: allowlist sanitizer for the seed illustrations, the schematic
// muscle-map generator and the looping two-pose movement demo.

const ALLOWED_EL = new Set(['svg', 'g', 'defs', 'marker', 'path', 'circle', 'polyline', 'polygon', 'rect', 'text', 'line', 'ellipse', 'title']);
const ALLOWED_ATTR = new Set([
  'viewBox', 'role', 'aria-label', 'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2',
  'width', 'height', 'points', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin',
  'transform', 'text-anchor', 'font-size', 'font-family', 'font-weight', 'marker-end', 'markerWidth',
  'markerHeight', 'refX', 'refY', 'orient', 'id', 'opacity',
]);
const SAFE_VALUE = /^[#\w\s.,()%:;\-+/'"·→]*$/u;

let idCounter = 0;
const cache = new Map();

// Rebuilds the SVG from allowed elements/attributes only. Ids are made unique
// per call so several diagrams can share a page. Returns '' if anything is off.
export function sanitizeSvg(markup) {
  if (!markup || typeof markup !== 'string') return '';
  if (typeof DOMParser === 'undefined') return '';
  let base = cache.get(markup);
  if (base === undefined) {
    base = buildClean(markup);
    cache.set(markup, base);
  }
  if (!base) return '';
  const suffix = `-u${++idCounter}`;
  return base.replace(/__ID__([\w-]+)/g, (_, id) => id + suffix);
}

function buildClean(markup) {
  const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.nodeName !== 'svg' || doc.querySelector('parsererror')) return '';
  const out = [];
  const walk = (node) => {
    if (node.nodeType === 3) { out.push(escapeText(node.nodeValue)); return; }
    if (node.nodeType !== 1) return;
    const tag = node.nodeName;
    if (!ALLOWED_EL.has(tag)) return;
    const attrs = [];
    for (const a of [...node.attributes]) {
      if (!ALLOWED_ATTR.has(a.name)) continue;
      let v = a.value;
      if (!SAFE_VALUE.test(v)) continue;
      if (/url\(/i.test(v)) {
        const m = v.match(/^url\(#([\w-]+)\)$/);
        if (!m) continue;
        v = `url(#__ID__${m[1]})`;
      }
      if (a.name === 'id') v = `__ID__${v}`;
      attrs.push(`${a.name}="${escapeAttr(v)}"`);
    }
    if (tag === 'svg') attrs.push('xmlns="http://www.w3.org/2000/svg"', 'focusable="false"');
    out.push(`<${tag}${attrs.length ? ' ' + attrs.join(' ') : ''}>`);
    node.childNodes.forEach(walk);
    out.push(`</${tag}>`);
  };
  walk(root);
  return out.join('');
}

function escapeText(s) { return String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function escapeAttr(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

export function visualKind(ex) {
  if (!ex.visual) return 'none';
  if (/muscle regions/i.test(ex.visual)) return 'muscles';
  return 'movement';
}

// ---------- Schematic muscle map (same template as the seed maps) ----------

const HI = '#cd754d';
const LO = '#dce4dc';

export function muscleMapSvg(regions, label = 'Schematic muscle regions, not an anatomical diagram') {
  const on = (r) => (regions.includes(r) ? HI : LO);
  const figure = (back) => `
    <circle cx="45" cy="18" r="13" fill="${LO}"/>
    <rect x="15" y="36" width="60" height="18" rx="8" fill="${on('shoulders')}"/>
    ${back
      ? `<path d="M21 53H69L62 107H28Z" fill="${on('back')}"/>`
      : `<path d="M21 53H69L65 80H25Z" fill="${on('chest')}"/><path d="M25 83H65L62 107H28Z" fill="${on('core')}"/>`}
    <path d="M12 55L5 102M78 55L85 102" stroke="${on('arms')}" stroke-width="14" stroke-linecap="round"/>
    <path d="M34 115L28 149M56 115L62 149" stroke="${on('legs')}" stroke-width="20" stroke-linecap="round"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 175" role="img" aria-label="${escapeAttr(label)}" focusable="false">
    <g transform="translate(40,0)">${figure(false)}</g>
    <g transform="translate(170,0)">${figure(true)}</g>
    <text x="85" y="170" text-anchor="middle" font-size="11" fill="#59695f">Front</text>
    <text x="215" y="170" text-anchor="middle" font-size="11" fill="#59695f">Back</text>
  </svg>`;
}

// ---------- Two-pose looping demo ----------

function nums(str) { return (str || '').trim().split(/[\s,]+/).map(Number); }

// Reads the two pose groups from a seed movement schematic.
export function extractPoses(markup) {
  if (typeof DOMParser === 'undefined') return null;
  const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const groups = [...doc.documentElement.children].filter((n) => n.nodeName === 'g');
  if (groups.length !== 2) return null;
  const read = (g) => [...g.children].map((n) => {
    const a = (k) => n.getAttribute(k);
    switch (n.nodeName) {
      case 'circle': return { t: 'circle', v: [+a('cx'), +a('cy')], r: +a('r'), fill: a('fill'), stroke: a('stroke'), sw: a('stroke-width') };
      case 'polyline': return { t: 'polyline', v: nums(a('points')), stroke: a('stroke'), sw: a('stroke-width') };
      case 'rect': return { t: 'rect', v: [+a('x'), +a('y')], w: +a('width'), h: +a('height'), rx: a('rx'), stroke: a('stroke'), sw: a('stroke-width') };
      case 'path': return { t: 'ground', d: a('d'), stroke: a('stroke') };
      case 'text': return { t: 'text', label: n.textContent };
      default: return null;
    }
  }).filter(Boolean);
  const A = read(groups[0]);
  const B = read(groups[1]);
  if (A.length !== B.length) return null;
  for (let i = 0; i < A.length; i++) {
    if (A[i].t !== B[i].t) return null;
    if (A[i].v && A[i].v.length !== B[i].v.length) return null;
  }
  return { A, B };
}

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

// Builds an interactive looping demo inside `host`. Returns a controller.
export function mountPoseDemo(host, markup, { title = 'Movement demo' } = {}) {
  const poses = extractPoses(markup);
  if (!poses) return null;
  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const { A, B } = poses;
  const labelA = A.find((x) => x.t === 'text')?.label || 'Start';
  const labelB = B.find((x) => x.t === 'text')?.label || 'Finish';
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 160 165');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `${title}: moves between “${labelA}” and “${labelB}”`);
  const g = document.createElementNS(NS, 'g');
  g.setAttribute('transform', 'translate(15,0)');
  svg.appendChild(g);
  const nodes = A.map((item) => {
    let el;
    if (item.t === 'ground') { el = document.createElementNS(NS, 'path'); el.setAttribute('d', item.d); el.setAttribute('stroke', item.stroke || '#d5dbd4'); }
    else if (item.t === 'circle') { el = document.createElementNS(NS, 'circle'); el.setAttribute('r', item.r); el.setAttribute('fill', item.fill || 'none'); if (item.stroke) { el.setAttribute('stroke', item.stroke); el.setAttribute('stroke-width', item.sw); } }
    else if (item.t === 'polyline') { el = document.createElementNS(NS, 'polyline'); el.setAttribute('fill', 'none'); el.setAttribute('stroke', item.stroke); el.setAttribute('stroke-width', item.sw); el.setAttribute('stroke-linecap', 'round'); el.setAttribute('stroke-linejoin', 'round'); }
    else if (item.t === 'rect') { el = document.createElementNS(NS, 'rect'); el.setAttribute('width', item.w); el.setAttribute('height', item.h); el.setAttribute('rx', item.rx || 0); el.setAttribute('fill', 'none'); el.setAttribute('stroke', item.stroke); el.setAttribute('stroke-width', item.sw); }
    else return null;
    g.appendChild(el);
    return el;
  });

  const draw = (p) => {
    A.forEach((a, i) => {
      const el = nodes[i];
      if (!el || !a.v) return;
      const b = B[i];
      const v = a.v.map((x, k) => x + (b.v[k] - x) * p);
      if (a.t === 'circle') { el.setAttribute('cx', v[0]); el.setAttribute('cy', v[1]); }
      else if (a.t === 'rect') { el.setAttribute('x', v[0]); el.setAttribute('y', v[1]); }
      else if (a.t === 'polyline') {
        const pts = [];
        for (let k = 0; k < v.length; k += 2) pts.push(`${v[k].toFixed(1)},${v[k + 1].toFixed(1)}`);
        el.setAttribute('points', pts.join(' '));
      }
    });
  };

  host.innerHTML = '';
  host.classList.add('pose-demo');
  const stage = document.createElement('div');
  stage.className = 'pose-stage';
  stage.appendChild(svg);
  const caption = document.createElement('p');
  caption.className = 'pose-caption';
  caption.setAttribute('aria-live', 'polite');
  const controls = document.createElement('div');
  controls.className = 'pose-controls';
  controls.innerHTML = `
    <button type="button" class="btn small" data-k="play"></button>
    <button type="button" class="btn small ghost" data-k="replay">Replay</button>
    <button type="button" class="btn small ghost" data-k="step">Step</button>`;
  host.append(stage, caption, controls);

  const CYCLE = 3200; // ms: hold A, move, hold B, move back
  let playing = !reduced;
  let t0 = performance.now();
  let pos = 0; // 0..1 phase within cycle when paused
  let raf = 0;
  let stepPose = 0;

  const progressAt = (phase) => {
    // 0-0.15 hold A, 0.15-0.5 A→B, 0.5-0.65 hold B, 0.65-1 B→A
    if (phase < 0.15) return 0;
    if (phase < 0.5) return ease((phase - 0.15) / 0.35);
    if (phase < 0.65) return 1;
    return 1 - ease((phase - 0.65) / 0.35);
  };
  const setCaption = (p) => { caption.textContent = p < 0.5 ? labelA : labelB; };
  const playBtn = controls.querySelector('[data-k="play"]');
  const syncBtn = () => {
    playBtn.textContent = playing ? 'Pause' : 'Play';
    playBtn.setAttribute('aria-pressed', String(playing));
  };
  const frame = (now) => {
    pos = ((now - t0) % CYCLE) / CYCLE;
    const p = progressAt(pos);
    draw(p);
    setCaption(p);
    raf = requestAnimationFrame(frame);
  };
  const play = () => { playing = true; t0 = performance.now() - pos * CYCLE; cancelAnimationFrame(raf); raf = requestAnimationFrame(frame); syncBtn(); };
  const stop = () => { playing = false; cancelAnimationFrame(raf); syncBtn(); };

  controls.addEventListener('click', (e) => {
    const k = e.target.closest('button')?.dataset.k;
    if (k === 'play') { if (playing) stop(); else play(); }
    if (k === 'replay') { pos = 0; t0 = performance.now(); if (!playing) { draw(0); setCaption(0); stepPose = 0; } else play(); }
    if (k === 'step') { stop(); stepPose = stepPose ? 0 : 1; pos = stepPose ? 0.5 : 0; draw(stepPose); setCaption(stepPose); }
  });

  draw(0);
  setCaption(0);
  syncBtn();
  if (playing) play();
  return { destroy: () => cancelAnimationFrame(raf), reduced };
}
