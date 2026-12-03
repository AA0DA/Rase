'use strict';
// Refuse l'affichage dans le cadre d'un autre site (détournement de clic).
if (window.top !== window.self) {
  document.documentElement.replaceChildren();
  throw new Error('Affichage dans un cadre refusé');
}
const $ = id => document.getElementById(id);
const view = $('view'), over = $('over'), stage = $('stage'), main = $('main');
const vctx = view.getContext('2d'), octx = over.getContext('2d');
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const comp = mk(1, 1);
const cctx = comp.getContext('2d', { willReadFrequently: true });

let doc = null;
let sel = null;
let tool = 'redact';
let zoom = null;
let undoStack = [], redoStack = [];
let drag = null, editing = null, spaceDown = false, nextId = 1, outWidth = 0, liveEdit = false;

const defaults = {
  redact: { shape: 'rect', mode: 'solid', color: '#000000', size: 30 },
  arrow:  { color: '#ff3b30', width: 6 },
  line:   { color: '#ff3b30', width: 6 },
  box:    { color: '#ff3b30', width: 5, fill: false },
  ellipse:{ color: '#ff3b30', width: 5, fill: false },
  pen:    { color: '#ff3b30', width: 5 },
  mark:   { color: '#ffe600' },
  text:   { color: '#ff3b30', size: 36, bg: false },
  step:   { color: '#ff3b30', size: 40 },
};
// Le stockage local est partagé par tout le domaine (ex. tous les sites d'un compte github.io) :
// une valeur inattendue, comme une couleur transparente, rendrait un effacement inopérant.
const validPref = {
  color: v => /^#[0-9a-f]{6}$/i.test(v),
  shape: v => ['rect', 'ellipse', 'brush'].includes(v),
  mode: v => ['solid', 'auto', 'mosaic', 'clear'].includes(v),
  size: v => Number.isFinite(v) && v >= 4 && v <= 400,
  width: v => Number.isFinite(v) && v >= 1 && v <= 40,
  fill: v => typeof v === 'boolean',
  bg: v => typeof v === 'boolean',
};
try {
  const saved = JSON.parse(localStorage.getItem('rase') || '{}');
  for (const tool in defaults) for (const key in defaults[tool]) {
    const value = saved[tool]?.[key];
    if (value !== undefined && validPref[key](value)) defaults[tool][key] = value;
  }
} catch {}
const savePrefs = () => { try { localStorage.setItem('rase', JSON.stringify(defaults)); } catch {} };

const icon = d => `<svg viewBox="0 0 24 24">${d}</svg>`;
const TOOLS = [
  ['select', 'Sélection', 'V', '<path d="M5 3l14 8-6 1.5L10 19z"/>'],
  ['redact', 'Effacer', 'E', '<path d="M4 7h16v10H4z" fill="currentColor"/>'],
  ['crop',   'Rogner', 'R', '<path d="M6 2v16h16M2 6h16v16"/>'],
  ['arrow',  'Flèche', 'F', '<path d="M5 19L19 5M9 5h10v10"/>'],
  ['line',   'Ligne', 'L', '<path d="M5 19L19 5"/>'],
  ['box',    'Cadre', 'B', '<rect x="4" y="5" width="16" height="14" rx="1"/>'],
  ['ellipse','Ovale', 'O', '<ellipse cx="12" cy="12" rx="9" ry="7"/>'],
  ['pen',    'Crayon', 'D', '<path d="M4 20l1-4L16 5l3 3L8 19z"/>'],
  ['mark',   'Surligner', 'S', '<path d="M9 14l-4 4h6l1-1M9 14l8-9 4 4-9 8zM4 21h16"/>'],
  ['text',   'Texte', 'T', '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>'],
  ['step',   'Numéro', 'N', '<circle cx="12" cy="12" r="9"/><path d="M10 9l2.5-1.5V16"/>'],
  ['pick',   'Pipette', 'P', '<path d="M14 4l6 6M17 7L7 17l-3 3 1-4L15 6"/>'],
  ['adjust', 'Image', 'I', '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>'],
];
const NAMES = { redact: 'Zone effacée', arrow: 'Flèche', line: 'Ligne', box: 'Cadre', ellipse: 'Ovale', pen: 'Trait', mark: 'Surlignage', text: 'Texte', step: 'Numéro', image: 'Image' };

let toastTimer;
function toast(msg) {
  $('toast').textContent = msg;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2600);
}

// Les canvas ne sont jamais modifiés après création : on peut les partager entre états.
const cloneObj = o => ({ ...o, pts: o.pts && o.pts.map(p => ({ ...p })) });
const snap = () => doc && { base: doc.base, objs: doc.objs.map(cloneObj), crop: { ...doc.crop }, adj: { ...doc.adj } };
function pushUndo(state = snap()) {
  if (!state) return;
  undoStack.push(state);
  if (undoStack.length > 60) undoStack.shift();
  redoStack = [];
}
function timeTravel(from, to) {
  closeText(false);
  if (!from.length) return;
  to.push(snap());
  doc = from.pop();
  if (!doc.objs.some(o => o.id === sel)) sel = null;
  outWidth = 0;
  refresh();
}
const undo = () => timeTravel(undoStack, redoStack);
const redo = () => timeTravel(redoStack, undoStack);
const selected = () => doc && doc.objs.find(o => o.id === sel);

const isSeg = o => o.type === 'arrow' || o.type === 'line';
const norm = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });
const lineWidthFont = o => `600 ${o.size}px system-ui, "Segoe UI", sans-serif`;
function bounds(o) {
  if (o.pts) {
    const xs = o.pts.map(p => p.x), ys = o.pts.map(p => p.y);
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }
  if (isSeg(o)) return norm({ x: o.x1, y: o.y1 }, { x: o.x2, y: o.y2 });
  if (o.type === 'text') {
    cctx.font = lineWidthFont(o);
    const lines = o.text.split('\n');
    return { x: o.x, y: o.y, w: Math.max(...lines.map(l => cctx.measureText(l).width)), h: lines.length * o.size * 1.25 };
  }
  if (o.type === 'step') return { x: o.x - o.size / 2, y: o.y - o.size / 2, w: o.size, h: o.size };
  return { x: o.x, y: o.y, w: o.w, h: o.h };
}
function snapRect(r) {
  // Arrondi vers l'extérieur : aucun pixel de bord à moitié couvert.
  const x = Math.max(0, Math.floor(r.x)), y = Math.max(0, Math.floor(r.y));
  return { x, y, w: Math.min(comp.width, Math.ceil(r.x + r.w)) - x, h: Math.min(comp.height, Math.ceil(r.y + r.h)) - y };
}
function segDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
function hit(o, p) {
  const tol = 8 / scale();
  if (isSeg(o)) return segDist(p, { x: o.x1, y: o.y1 }, { x: o.x2, y: o.y2 }) <= o.width / 2 + tol;
  if (o.pts) {
    const r = (o.type === 'redact' ? o.size : o.width) / 2 + tol;
    return o.pts.some((a, i) => segDist(p, a, o.pts[i + 1] || a) <= r);
  }
  const b = bounds(o);
  const inside = m => p.x >= b.x - m && p.x <= b.x + b.w + m && p.y >= b.y - m && p.y <= b.y + b.h + m;
  if ((o.type === 'box' || o.type === 'ellipse') && !o.fill) {
    const m = o.width / 2 + tol;
    if (o.type === 'box') return inside(m) && !(p.x > b.x + m && p.x < b.x + b.w - m && p.y > b.y + m && p.y < b.y + b.h - m);
    const rx = b.w / 2 || 1, ry = b.h / 2 || 1;
    return Math.abs(Math.hypot((p.x - b.x - rx) / rx, (p.y - b.y - ry) / ry) - 1) * Math.min(rx, ry) <= m;
  }
  return inside(tol / 2);
}
const topAt = p => [...doc.objs].reverse().find(o => hit(o, p));

function handles(o) {
  if (isSeg(o)) return [{ id: 'p1', x: o.x1, y: o.y1 }, { id: 'p2', x: o.x2, y: o.y2 }];
  const b = bounds(o), { x, y, w, h } = b;
  if (o.type === 'text' || o.type === 'step') return [{ id: 'size', x: x + w, y: y + h }];
  const corners = [{ id: 'nw', x, y }, { id: 'ne', x: x + w, y }, { id: 'se', x: x + w, y: y + h }, { id: 'sw', x, y: y + h }];
  if (o.type === 'image') return corners;
  return [...corners, { id: 'n', x: x + w / 2, y }, { id: 's', x: x + w / 2, y: y + h }, { id: 'e', x: x + w, y: y + h / 2 }, { id: 'w', x, y: y + h / 2 }];
}
const handleAt = (list, p) => list.find(h => Math.hypot(h.x - p.x, h.y - p.y) <= 9 / scale());

function resizeBox(b, id, p, ratio) {
  let x1 = b.x, y1 = b.y, x2 = b.x + b.w, y2 = b.y + b.h;
  if (id.includes('w')) x1 = p.x;
  if (id.includes('e')) x2 = p.x;
  if (id.includes('n')) y1 = p.y;
  if (id.includes('s')) y2 = p.y;
  if (ratio && id.length === 2) {
    const w = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1) * ratio), h = w / ratio;
    if (id.includes('w')) x1 = x2 - w; else x2 = x1 + w;
    if (id.includes('n')) y1 = y2 - h; else y2 = y1 + h;
  }
  return norm({ x: x1, y: y1 }, { x: x2, y: y2 });
}
function moveObj(o, orig, dx, dy) {
  if (o.pts) o.pts = orig.pts.map(p => ({ x: p.x + dx, y: p.y + dy }));
  else if (isSeg(o)) Object.assign(o, { x1: orig.x1 + dx, y1: orig.y1 + dy, x2: orig.x2 + dx, y2: orig.y2 + dy });
  else Object.assign(o, { x: orig.x + dx, y: orig.y + dy });
}
function resizeObj(o, orig, id, p, keep) {
  if (id === 'p1') Object.assign(o, { x1: p.x, y1: p.y });
  else if (id === 'p2') Object.assign(o, { x2: p.x, y2: p.y });
  else if (id === 'size') {
    const b = bounds(orig);
    const f = o.type === 'step'
      ? Math.hypot(p.x - orig.x, p.y - orig.y) / Math.hypot(b.w / 2, b.h / 2)
      : Math.max((p.x - b.x) / (b.w || 1), (p.y - b.y) / (b.h || 1));
    o.size = Math.round(Math.max(10, Math.min(400, orig.size * f)));
  } else {
    const b = bounds(orig);
    const r = resizeBox(b, id, p, o.type === 'image' ? (keep ? 0 : b.w / b.h) : (keep ? 1 : 0));
    if (o.pts) o.pts = orig.pts.map(q => ({ x: r.x + (b.w ? (q.x - b.x) / b.w : 0) * r.w, y: r.y + (b.h ? (q.y - b.y) / b.h : 0) * r.h }));
    else Object.assign(o, r);
  }
}

function rng(seed) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }
// Couleur médiane des pixels situés AUTOUR de la zone (jamais à l'intérieur).
function surroundingColor(c, r) {
  const ch = [[], [], []];
  for (const s of [[r.x - 3, r.y - 3, r.w + 6, 3], [r.x - 3, r.y + r.h, r.w + 6, 3], [r.x - 3, r.y, 3, r.h], [r.x + r.w, r.y, 3, r.h]]) {
    const q = snapRect({ x: s[0], y: s[1], w: s[2], h: s[3] });
    if (q.w <= 0 || q.h <= 0) continue;
    const d = c.getImageData(q.x, q.y, q.w, q.h).data;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3]) { ch[0].push(d[i]); ch[1].push(d[i + 1]); ch[2].push(d[i + 2]); }
  }
  return ch[0].length ? ch.map(a => a.sort((x, y) => x - y)[a.length >> 1]) : [0, 0, 0];
}
// Remplissages par lignes entières de pixels : aucun anticrénelage, donc aucun résidu sur les bords.
function disc(c, cx, cy, rx, ry, clear) {
  const top = Math.floor(cy - ry), bottom = Math.ceil(cy + ry);
  for (let y = top; y < bottom; y++) {
    const t = (y + .5 - cy) / (ry || 1);
    if (Math.abs(t) > 1) continue;
    const half = rx * Math.sqrt(1 - t * t), a = Math.floor(cx - half), b = Math.ceil(cx + half);
    clear ? c.clearRect(a, y, b - a, 1) : c.fillRect(a, y, b - a, 1);
  }
}
function drawRedact(c, o) {
  const clear = o.mode === 'clear';
  c.fillStyle = o.color;
  if (o.shape === 'brush') {
    o.pts.forEach((a, i) => {
      const b = o.pts[i + 1] || a;
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / Math.max(1, o.size / 8)));
      for (let k = 0; k <= n; k++) disc(c, a.x + (b.x - a.x) * k / n, a.y + (b.y - a.y) * k / n, o.size / 2, o.size / 2, clear);
    });
    return;
  }
  const r = snapRect(o);
  if (r.w <= 0 || r.h <= 0) return;
  if (o.mode === 'auto' || o.mode === 'mosaic') {
    const [R, G, B] = surroundingColor(c, r);
    c.fillStyle = `rgb(${R},${G},${B})`;
    if (o.mode === 'mosaic') {
      // Mosaïque factice : teintes aléatoires, sans aucun lien avec le contenu effacé.
      const s = Math.max(6, Math.round(Math.min(r.w, r.h) / 4)), rand = rng(o.seed);
      c.save();
      fillShape(c, o, r);
      if (o.shape === 'ellipse') { c.beginPath(); c.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, 7); c.clip(); }
      for (let y = r.y; y < r.y + r.h; y += s) for (let x = r.x; x < r.x + r.w; x += s) {
        const n = (rand() - .5) * 110, v = k => Math.max(0, Math.min(255, Math.round(k + n)));
        c.fillStyle = `rgb(${v(R)},${v(G)},${v(B)})`;
        c.fillRect(x, y, Math.min(s, r.x + r.w - x), Math.min(s, r.y + r.h - y));
      }
      c.restore();
      return;
    }
  }
  fillShape(c, o, r);
}
function fillShape(c, o, r) {
  const clear = o.mode === 'clear';
  if (o.shape === 'ellipse') disc(c, r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, clear);
  else clear ? c.clearRect(r.x, r.y, r.w, r.h) : c.fillRect(r.x, r.y, r.w, r.h);
}
const contrastOn = hex => { const n = parseInt(hex.slice(1), 16); return (n >> 16) * .299 + (n >> 8 & 255) * .587 + (n & 255) * .114 > 150 ? '#111' : '#fff'; };
function drawObj(c, o) {
  c.save();
  if (o.type === 'redact') { drawRedact(c, o); c.restore(); return; }
  c.strokeStyle = c.fillStyle = o.color;
  c.lineWidth = o.width;
  c.lineCap = c.lineJoin = 'round';
  if (o.type === 'box') {
    c.lineJoin = 'miter';
    o.fill ? c.fillRect(o.x, o.y, o.w, o.h) : c.strokeRect(o.x, o.y, o.w, o.h);
  } else if (o.type === 'ellipse') {
    c.beginPath(); c.ellipse(o.x + o.w / 2, o.y + o.h / 2, o.w / 2, o.h / 2, 0, 0, 7);
    o.fill ? c.fill() : c.stroke();
  } else if (o.type === 'mark') {
    c.globalCompositeOperation = 'multiply';
    c.fillRect(o.x, o.y, o.w, o.h);
  } else if (isSeg(o)) {
    const ang = Math.atan2(o.y2 - o.y1, o.x2 - o.x1);
    const head = o.type === 'arrow' ? Math.min(Math.hypot(o.x2 - o.x1, o.y2 - o.y1), o.width * 4) : 0;
    c.beginPath(); c.moveTo(o.x1, o.y1);
    c.lineTo(o.x2 - Math.cos(ang) * head * .7, o.y2 - Math.sin(ang) * head * .7); c.stroke();
    if (head) {
      c.beginPath(); c.moveTo(o.x2, o.y2);
      c.lineTo(o.x2 - Math.cos(ang - .5) * head, o.y2 - Math.sin(ang - .5) * head);
      c.lineTo(o.x2 - Math.cos(ang + .5) * head, o.y2 - Math.sin(ang + .5) * head);
      c.fill();
    }
  } else if (o.type === 'pen') {
    c.beginPath(); c.moveTo(o.pts[0].x, o.pts[0].y);
    for (const p of o.pts) c.lineTo(p.x, p.y);
    c.stroke();
  } else if (o.type === 'text') {
    const b = bounds(o);
    if (o.bg) { const m = o.size * .2; c.fillRect(b.x - m, b.y, b.w + 2 * m, b.h); c.fillStyle = contrastOn(o.color); }
    c.font = lineWidthFont(o); c.textBaseline = 'middle';
    o.text.split('\n').forEach((l, i) => c.fillText(l, o.x, o.y + o.size * 1.25 * (i + .5)));
  } else if (o.type === 'step') {
    c.beginPath(); c.arc(o.x, o.y, o.size / 2, 0, 7); c.fill();
    c.fillStyle = contrastOn(o.color);
    c.font = `700 ${o.size * .55}px system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(o.n, o.x, o.y + o.size * .03);
  } else if (o.type === 'image') {
    c.drawImage(o.img, o.x, o.y, o.w, o.h);
  }
  c.restore();
}

function compose(skipId) {
  const { base, adj, objs } = doc;
  if (comp.width !== base.width || comp.height !== base.height) { comp.width = base.width; comp.height = base.height; }
  cctx.clearRect(0, 0, comp.width, comp.height);
  cctx.filter = `brightness(${adj.b}%) contrast(${adj.c}%) saturate(${adj.s}%)`;
  cctx.drawImage(base, 0, 0);
  cctx.filter = 'none';
  for (const o of objs) if (o.id !== skipId) drawObj(cctx, o);
}
const shown = () => tool === 'crop' ? { x: 0, y: 0, w: doc.base.width, h: doc.base.height } : doc.crop;
function fitScale() {
  const v = shown();
  return Math.max(.02, Math.min(1, (main.clientWidth - 48) / v.w, (main.clientHeight - 48) / v.h));
}
const scale = () => zoom ?? fitScale();
let queued = false;
function schedule() { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; render(); }); } }
function render() {
  if (!doc) return;
  const v = shown(), s = scale();
  if (view.width !== v.w || view.height !== v.h) { view.width = over.width = v.w; view.height = over.height = v.h; }
  stage.style.width = v.w * s + 'px';
  stage.style.height = v.h * s + 'px';
  view.style.imageRendering = s > 2 ? 'pixelated' : 'auto';
  compose(editing?.id);
  vctx.clearRect(0, 0, v.w, v.h);
  vctx.drawImage(comp, -v.x, -v.y);
  $('dims').textContent = `${doc.crop.w} × ${doc.crop.h}`;
  $('zlabel').textContent = Math.round(s * 100) + ' %';
  drawOverlay();
}
function drawOverlay() {
  const v = shown(), px = 1 / scale();
  octx.setTransform(1, 0, 0, 1, 0, 0);
  octx.clearRect(0, 0, over.width, over.height);
  octx.translate(-v.x, -v.y);
  const dot = h => {
    octx.beginPath(); octx.arc(h.x, h.y, 5.5 * px, 0, 7);
    octx.fillStyle = '#fff'; octx.fill(); octx.lineWidth = 1.5 * px; octx.strokeStyle = '#5b8cff'; octx.stroke();
  };
  const frame = r => {
    octx.lineWidth = 1.5 * px; octx.strokeStyle = '#5b8cff'; octx.strokeRect(r.x, r.y, r.w, r.h);
    octx.setLineDash([5 * px, 5 * px]); octx.strokeStyle = '#fff'; octx.strokeRect(r.x, r.y, r.w, r.h); octx.setLineDash([]);
  };
  if (tool === 'crop') {
    const r = doc.crop;
    octx.fillStyle = '#000a';
    octx.fillRect(0, 0, doc.base.width, doc.base.height);
    octx.clearRect(r.x, r.y, r.w, r.h);
    frame(r);
    handles({ type: 'box', ...r }).forEach(dot);
    return;
  }
  const o = selected();
  if (o && !editing) {
    if (!isSeg(o)) frame(bounds(o));
    handles(o).forEach(dot);
  }
}
function refresh() {
  $('empty').hidden = !!doc;
  stage.hidden = !doc;
  $('undo').disabled = !undoStack.length;
  $('redo').disabled = !redoStack.length;
  for (const id of ['copy', 'save', 'insert', 'zin', 'zout', 'zlabel']) $(id).disabled = !doc;
  render();
  renderProps();
}
new ResizeObserver(() => doc && render()).observe(main);

async function decode(blob) {
  if (!blob || !blob.type.startsWith('image/')) { toast("Ce n'est pas une image."); return null; }
  try {
    const bmp = await createImageBitmap(blob);
    if (bmp.width > 16384 || bmp.height > 16384 || bmp.width * bmp.height > 64e6) {
      bmp.close();
      toast('Image trop grande (64 mégapixels maximum).');
      return null;
    }
    const c = mk(bmp.width, bmp.height);
    c.getContext('2d').drawImage(bmp, 0, 0);
    bmp.close();
    return c;
  } catch { toast('Impossible de lire cette image.'); return null; }
}
async function load(blob) {
  const base = await decode(blob);
  if (!base) return;
  closeText(false);
  pushUndo();
  doc = { base, objs: [], crop: { x: 0, y: 0, w: base.width, h: base.height }, adj: { b: 100, c: 100, s: 100 } };
  sel = null; zoom = null; outWidth = 0;
  if (tool === 'crop' || tool === 'adjust') setTool('redact'); else refresh();
}
async function insertImage(blob) {
  const img = await decode(blob);
  if (!img || !doc) return;
  const c = doc.crop, f = Math.min(1, c.w * .6 / img.width, c.h * .6 / img.height);
  const w = img.width * f, h = img.height * f;
  pushUndo();
  const o = { id: nextId++, type: 'image', img, x: c.x + (c.w - w) / 2, y: c.y + (c.h - h) / 2, w, h };
  doc.objs.push(o);
  setTool('select');
  sel = o.id; refresh();
}
addEventListener('paste', e => {
  if (e.target.id === 'textin') return;
  const item = [...e.clipboardData.items].find(i => i.type.startsWith('image/'));
  if (item) { e.preventDefault(); load(item.getAsFile()); }
  else toast("Pas d'image dans le presse-papiers.");
});
async function pasteButton() {
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find(t => t.startsWith('image/'));
      if (type) return load(await item.getType(type));
    }
    toast("Pas d'image dans le presse-papiers.");
  } catch { toast('Accès refusé : utilise Ctrl+V.'); }
}
let dragDepth = 0;
const endDrag = () => { dragDepth = 0; document.body.classList.remove('dragging'); };
addEventListener('dragenter', e => { e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); });
addEventListener('dragleave', () => { if (--dragDepth <= 0) endDrag(); });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => {
  e.preventDefault(); endDrag();
  const f = [...e.dataTransfer.files].find(f => f.type.startsWith('image/'));
  if (f) load(f);
  else toast("Dépose un fichier image (sinon : « Copier l'image » puis Ctrl+V).");
});

// Image aplatie : seuls les pixels visibles sortent (ni calques, ni original, ni EXIF).
function flatten() {
  closeText(true);
  compose();
  const c = doc.crop;
  const w = outWidth || c.w, h = Math.max(1, Math.round(c.h * w / c.w));
  const out = mk(w, h), g = out.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(comp, c.x, c.y, c.w, c.h, 0, 0, w, h);
  return out;
}
const toBlob = (c, type = 'image/png') => new Promise((ok, ko) => c.toBlob(b => b ? ok(b) : ko(new Error('export')), type, .92));
async function copyImage() {
  if (!doc) return;
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': toBlob(flatten()) })]);
    toast('Image copiée dans le presse-papiers');
  } catch (err) { toast('Copie impossible : le presse-papiers contient toujours son ancien contenu. Utilise Télécharger.'); }
}
async function saveImage(type = 'image/png') {
  if (!doc) return;
  let out = flatten();
  if (type === 'image/jpeg') {
    const bg = mk(out.width, out.height), g = bg.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, bg.width, bg.height); g.drawImage(out, 0, 0); out = bg;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await toBlob(out, type));
  a.download = 'image-' + new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-') + (type === 'image/jpeg' ? '.jpg' : '.png');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function openText(o, isNew) {
  closeText(true);
  const t = document.createElement('textarea');
  t.id = 'textin'; t.value = o.text; t.spellcheck = false;
  editing = { id: o.id, o, isNew, before: snap() };
  const fit = () => {
    const s = scale(), v = shown();
    cctx.font = lineWidthFont(o);
    const lines = t.value.split('\n');
    Object.assign(t.style, {
      left: (o.x - v.x) * s + 'px', top: (o.y - v.y) * s + 'px',
      width: Math.max(120, Math.max(...lines.map(l => cctx.measureText(l).width)) * s + 20) + 'px',
      height: lines.length * o.size * 1.25 * s + 4 + 'px',
      font: `600 ${o.size * s}px/1.25 system-ui, "Segoe UI", sans-serif`, color: o.color,
    });
  };
  editing.fit = fit;
  t.oninput = fit;
  t.onkeydown = e => {
    e.stopPropagation();
    if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); closeText(true); }
  };
  stage.appendChild(t);
  fit(); render();
  setTimeout(() => t.focus(), 0);
}
function closeText(commit) {
  const t = $('textin');
  if (!t || !editing) return;
  const { o, isNew, before } = editing;
  const value = t.value.trimEnd();
  editing = null;
  t.remove();
  if (!commit) { if (isNew) { doc.objs = doc.objs.filter(x => x !== o); sel = null; } refresh(); return; }
  const changed = isNew ? !!value : value !== o.text;
  o.text = value;
  if (!value) { doc.objs = doc.objs.filter(x => x !== o); sel = null; }
  if (changed) {
    if (isNew) before.objs = before.objs.filter(x => x.id !== o.id);
    pushUndo(before);
  }
  refresh();
}

function pos(e, free) {
  const r = over.getBoundingClientRect(), v = shown();
  let x = v.x + (e.clientX - r.left) * v.w / r.width, y = v.y + (e.clientY - r.top) * v.h / r.height;
  if (!free) { x = Math.max(v.x, Math.min(v.x + v.w, x)); y = Math.max(v.y, Math.min(v.y + v.h, y)); }
  return { x, y };
}
function constrain(o, a, p, shift) {
  if (!shift) return p;
  const dx = p.x - a.x, dy = p.y - a.y;
  if (isSeg(o)) {
    const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI / 4, len = Math.hypot(dx, dy);
    return { x: a.x + Math.cos(ang) * len, y: a.y + Math.sin(ang) * len };
  }
  const m = Math.max(Math.abs(dx), Math.abs(dy));
  return { x: a.x + (Math.sign(dx) || 1) * m, y: a.y + (Math.sign(dy) || 1) * m };
}
function create(p) {
  const d = defaults[tool], o = { id: nextId++, type: tool, ...d };
  if (tool === 'redact') {
    o.seed = 1 + Math.floor(Math.random() * 1e9);
    if (d.shape === 'brush') { o.pts = [p]; if (o.mode !== 'clear') o.mode = 'solid'; }
    else Object.assign(o, { x: p.x, y: p.y, w: 0, h: 0 });
  } else if (tool === 'pen') o.pts = [p];
  else if (isSeg(o)) Object.assign(o, { x1: p.x, y1: p.y, x2: p.x, y2: p.y });
  else if (tool === 'text') Object.assign(o, { x: p.x, y: p.y - d.size * .625, text: '' });
  else if (tool === 'step') Object.assign(o, { x: p.x, y: p.y, n: 1 + Math.max(0, ...doc.objs.filter(x => x.type === 'step').map(x => x.n)) });
  else Object.assign(o, { x: p.x, y: p.y, w: 0, h: 0 });
  return o;
}
function select(id) { sel = id; render(); renderProps(); }
function startEdit(kind, o, p, handle) {
  drag = { kind, o, start: p, handle, orig: cloneObj(o), before: snap(), moved: false };
}
over.addEventListener('pointerdown', e => {
  if (!doc) return;
  e.preventDefault();
  if (editing) { closeText(true); return; }
  if (e.button === 1 || spaceDown) {
    drag = { kind: 'pan', x: e.clientX, y: e.clientY, sx: main.scrollLeft, sy: main.scrollTop };
    over.setPointerCapture(e.pointerId); return;
  }
  if (e.button !== 0) return;
  const p = pos(e);
  over.setPointerCapture(e.pointerId);
  if (tool === 'crop') {
    const r = doc.crop, h = handleAt(handles({ type: 'box', ...r }), p);
    const inside = p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;
    const full = r.w === doc.base.width && r.h === doc.base.height;
    drag = { kind: h ? 'cropsize' : inside && !full ? 'cropmove' : 'cropnew', start: p, orig: { ...r }, handle: h?.id, before: snap() };
    return;
  }
  if (tool === 'adjust') return;
  if (tool === 'pick') return pickColor(p);
  const cur = selected();
  if (cur) {
    const h = handleAt(handles(cur), p);
    if (h) return startEdit('resize', cur, p, h.id);
    if (hit(cur, p)) return startEdit('move', cur, p);
  }
  if (tool === 'select') {
    const o = topAt(p);
    select(o ? o.id : null);
    if (o) startEdit('move', o, p);
    return;
  }
  if (tool === 'text') {
    const t = topAt(p);
    if (t?.type === 'text') { select(t.id); return startEdit('move', t, p); }
  }
  const before = snap(), o = create(p);
  doc.objs.push(o);
  sel = o.id;
  if (tool === 'text') { renderProps(); return openText(o, true); }
  drag = { kind: tool === 'step' ? 'move' : 'draw', o, start: p, orig: cloneObj(o), before, moved: tool === 'step' || !!o.pts };
  render();
});
over.addEventListener('pointermove', e => {
  if (!doc) return;
  if (!drag) return hover(e);
  if (drag.kind === 'pan') {
    main.scrollLeft = drag.sx - (e.clientX - drag.x);
    main.scrollTop = drag.sy - (e.clientY - drag.y);
    return;
  }
  const { kind, o, start, orig } = drag;
  const p = pos(e, kind === 'move');
  if (Math.hypot(p.x - start.x, p.y - start.y) * scale() > 2) drag.moved = true;
  if (kind.startsWith('crop')) {
    const W = doc.base.width, H = doc.base.height;
    if (kind === 'cropmove') {
      doc.crop = { ...orig, x: Math.round(Math.max(0, Math.min(W - orig.w, orig.x + p.x - start.x))), y: Math.round(Math.max(0, Math.min(H - orig.h, orig.y + p.y - start.y))) };
    } else if (drag.moved) {
      const r = kind === 'cropsize' ? resizeBox(orig, drag.handle, p, e.shiftKey ? orig.w / orig.h : 0) : norm(start, constrain({}, start, p, e.shiftKey));
      const x = Math.max(0, Math.round(r.x)), y = Math.max(0, Math.round(r.y));
      doc.crop = { x, y, w: Math.max(1, Math.min(W - x, Math.round(r.w))), h: Math.max(1, Math.min(H - y, Math.round(r.h))) };
    }
  } else if (kind === 'draw') {
    if (o.pts) o.pts.push(p);
    else if (isSeg(o)) { const q = constrain(o, start, p, e.shiftKey); o.x2 = q.x; o.y2 = q.y; }
    else Object.assign(o, norm(start, constrain(o, start, p, e.shiftKey)));
  } else if (drag.moved) {
    if (kind === 'move') moveObj(o, orig, p.x - start.x, p.y - start.y);
    else resizeObj(o, orig, drag.handle, p, e.shiftKey);
  }
  schedule();
});
function finishDrag() {
  const d = drag;
  drag = null;
  if (!d || d.kind === 'pan') return;
  if (d.kind.startsWith('crop')) {
    if (JSON.stringify(d.before.crop) !== JSON.stringify(doc.crop)) { pushUndo(d.before); outWidth = 0; }
  } else if (d.kind === 'draw' && !d.o.pts) {
    const tiny = isSeg(d.o) ? Math.hypot(d.o.x2 - d.o.x1, d.o.y2 - d.o.y1) < 4 : d.o.w < 2 || d.o.h < 2;
    if (tiny) {
      doc.objs = doc.objs.filter(x => x !== d.o);
      sel = topAt(d.start)?.id ?? null;
    } else pushUndo(d.before);
  } else if (d.moved) {
    pushUndo(d.before);
    if (d.kind === 'draw') sel = null;
  }
  refresh();
}
over.addEventListener('pointerup', finishDrag);
over.addEventListener('pointercancel', finishDrag);
over.addEventListener('dblclick', e => {
  if (!doc || tool === 'crop') return;
  const o = topAt(pos(e));
  if (o?.type === 'text') { select(o.id); openText(o, false); }
});
function hover(e) {
  let c = tool === 'select' || tool === 'adjust' ? 'default' : tool === 'text' ? 'text' : 'crosshair';
  const p = pos(e, true);
  if (spaceDown) c = 'grab';
  else if (tool === 'crop') { if (handleAt(handles({ type: 'box', ...doc.crop }), p)) c = 'pointer'; }
  else if (tool !== 'pick' && tool !== 'adjust') {
    const cur = selected();
    if (cur && handleAt(handles(cur), p)) c = 'pointer';
    else if ((cur && hit(cur, p)) || (tool === 'select' && topAt(p))) c = 'move';
  }
  over.style.cursor = c;
}

let lastDrawTool = 'redact';
function pickColor(p) {
  const d = cctx.getImageData(Math.min(comp.width - 1, Math.floor(p.x)), Math.min(comp.height - 1, Math.floor(p.y)), 1, 1).data;
  const hex = '#' + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('');
  defaults[lastDrawTool].color = hex;
  if (lastDrawTool === 'redact') defaults.redact.mode = 'solid';
  savePrefs();
  setTool(lastDrawTool);
  toast('Couleur ' + hex + ' choisie');
}

function mutate(fn) { if (!doc) return; pushUndo(); fn(); refresh(); }
function remove() { if (selected()) mutate(() => { doc.objs = doc.objs.filter(o => o.id !== sel); sel = null; }); }
function duplicate() {
  const o = selected();
  if (!o) return;
  mutate(() => {
    const c = cloneObj(o); c.id = nextId++;
    const off = 16 / scale();
    moveObj(c, o, off, off);
    if (c.type === 'step') c.n = 1 + Math.max(...doc.objs.filter(x => x.type === 'step').map(x => x.n));
    doc.objs.push(c); sel = c.id;
  });
}
function reorder(toFront) {
  const o = selected();
  if (o) mutate(() => { doc.objs = doc.objs.filter(x => x !== o); toFront ? doc.objs.push(o) : doc.objs.unshift(o); });
}

function transform(kind) {
  closeText(true);
  mutate(() => {
    const { base } = doc, W = base.width, H = base.height, turn = kind === 'cw' || kind === 'ccw';
    const map = (x, y) => kind === 'cw' ? { x: H - y, y: x } : kind === 'ccw' ? { x: y, y: W - x } : kind === 'fh' ? { x: W - x, y } : { x, y: H - y };
    const out = mk(turn ? H : W, turn ? W : H), g = out.getContext('2d');
    const o0 = map(0, 0), ex = map(1, 0), ey = map(0, 1);
    g.setTransform(ex.x - o0.x, ex.y - o0.y, ey.x - o0.x, ey.y - o0.y, o0.x, o0.y);
    g.drawImage(base, 0, 0);
    const rect = r => norm(map(r.x, r.y), map(r.x + r.w, r.y + r.h));
    for (const o of doc.objs) {
      if (o.pts) o.pts = o.pts.map(p => map(p.x, p.y));
      else if (isSeg(o)) { const a = map(o.x1, o.y1), b = map(o.x2, o.y2); Object.assign(o, { x1: a.x, y1: a.y, x2: b.x, y2: b.y }); }
      else if (o.type === 'step') Object.assign(o, map(o.x, o.y));
      else if (o.type === 'text') {
        const b = bounds(o), c = map(b.x + b.w / 2, b.y + b.h / 2);
        o.x = c.x - b.w / 2; o.y = c.y - b.h / 2;
      } else {
        if (o.type === 'image') {
          const i = mk(turn ? o.img.height : o.img.width, turn ? o.img.width : o.img.height), k = i.getContext('2d');
          k.translate(i.width / 2, i.height / 2);
          if (turn) k.rotate(kind === 'cw' ? Math.PI / 2 : -Math.PI / 2);
          else k.scale(kind === 'fh' ? -1 : 1, kind === 'fv' ? -1 : 1);
          k.drawImage(o.img, -o.img.width / 2, -o.img.height / 2);
          o.img = i;
        }
        Object.assign(o, rect(o));
      }
    }
    doc.crop = rect(doc.crop);
    doc.base = out;
    zoom = null; outWidth = 0;
  });
}

function el(tag, props = {}, ...children) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...children.filter(c => c !== null && c !== false));
  return n;
}
const btn = (label, fn, on) => el('button', { textContent: label, onclick: fn, className: on ? 'on' : '' });
const group = (label, ...kids) => el('div', { className: 'group' }, label ? el('span', {}, label) : null, el('div', { className: 'row fill' }, ...kids));
const hint = html => el('div', { className: 'hint', innerHTML: html });
const PALETTE = ['#000000', '#ffffff', '#ff3b30', '#ff9500', '#ffe600', '#34c759', '#007aff', '#af52de'];

function setProp(type, key, value, live) {
  const o = selected();
  defaults[type][key] = value;
  savePrefs();
  if (o && o.type === type && o[key] !== value) {
    if (!liveEdit) pushUndo();
    liveEdit = live;
    o[key] = value;
    if (key === 'mode' && o.pts && value !== 'clear') o.mode = 'solid';
  }
  editing?.fit();
  $('undo').disabled = !undoStack.length;
  schedule();
  if (!live) { render(); renderProps(); }
}
function slider(label, value, min, max, oninput, onend) {
  const out = el('b', {}, String(value));
  const input = el('input', { type: 'range', min, max, value });
  input.oninput = () => { out.textContent = input.value; oninput(+input.value); };
  input.onchange = () => { liveEdit = false; onend?.(); input.blur(); };
  return el('div', { className: 'group' }, el('span', {}, label, out), input);
}
function colors(type, value) {
  const swatches = PALETTE.map(c => {
    const b = el('button', { className: 'swatch' + (c === value ? ' on' : ''), title: c, onclick: () => setProp(type, 'color', c) });
    b.style.setProperty('--c', c);
    return b;
  });
  const free = el('input', { type: 'color', value, title: 'Autre couleur' });
  free.oninput = () => setProp(type, 'color', free.value, true);
  free.onchange = () => { liveEdit = false; renderProps(); };
  return el('div', { className: 'group' }, el('span', {}, 'Couleur'), el('div', { className: 'row' }, ...swatches, free));
}
const choice = (type, key, cur, list) => list.map(([v, label]) => btn(label, () => setProp(type, key, v), cur === v));

function propsFor(type, o) {
  const v = o || defaults[type], items = [];
  if (type === 'redact') {
    if (!o) items.push(group('Forme', ...choice(type, 'shape', v.shape, [['rect', 'Rectangle'], ['ellipse', 'Ovale'], ['brush', 'Pinceau']])));
    else if (o.shape !== 'brush') items.push(group('Forme', ...choice(type, 'shape', v.shape, [['rect', 'Rectangle'], ['ellipse', 'Ovale']])));
    const modes = [['solid', 'Couleur unie'], ['clear', 'Transparent']];
    if (v.shape !== 'brush') modes.splice(1, 0, ['auto', 'Fond auto'], ['mosaic', 'Mosaïque factice']);
    items.push(group('Remplissage', ...choice(type, 'mode', v.mode, modes)));
    if (v.mode === 'solid') items.push(colors(type, v.color));
    if (v.shape === 'brush') items.push(slider('Taille du pinceau', v.size, 4, 200, n => setProp(type, 'size', n, true)));
    items.push(hint('Le contenu caché est détruit dans l\'image copiée ou téléchargée.'));
    return items;
  }
  if (v.color) items.push(colors(type, v.color));
  if (v.width !== undefined && 'width' in defaults[type]) items.push(slider('Épaisseur', v.width, 1, 40, n => setProp(type, 'width', n, true)));
  if ('size' in defaults[type]) items.push(slider('Taille', v.size, 10, 400, n => setProp(type, 'size', n, true)));
  if ('fill' in defaults[type]) items.push(group('Style', ...choice(type, 'fill', v.fill, [[false, 'Contour'], [true, 'Plein']])));
  if (type === 'text') items.push(group('Fond', ...choice(type, 'bg', v.bg, [[false, 'Sans'], [true, 'Avec']])));
  if (type === 'step' && o) items.push(slider('Numéro', o.n, 1, 30, n => { if (!liveEdit) pushUndo(); liveEdit = true; o.n = n; schedule(); }));
  return items;
}

function renderProps() {
  const box = $('props'), o = selected(), items = [];
  const title = t => items.push(el('h2', {}, t));
  if (!doc) {
    title('Rase');
    items.push(hint('Colle, dépose ou ouvre une image pour commencer.'));
  } else if (tool === 'crop') {
    title('Rogner');
    const W = doc.base.width, H = doc.base.height;
    const ratio = r => mutate(() => {
      const w = Math.round(Math.min(W, H * r)), h = Math.round(w / r);
      doc.crop = { x: (W - w) >> 1, y: (H - h) >> 1, w, h }; outWidth = 0;
    });
    items.push(
      group('Format', btn('1:1', () => ratio(1)), btn('4:3', () => ratio(4 / 3)), btn('16:9', () => ratio(16 / 9)), btn('9:16', () => ratio(9 / 16))),
      group('', btn('Image entière', () => mutate(() => { doc.crop = { x: 0, y: 0, w: W, h: H }; outWidth = 0; })), btn('Terminé (Entrée)', () => setTool('select'), true)),
      hint('Trace ou ajuste le cadre. Tu peux revenir le modifier à tout moment.'));
  } else if (tool === 'adjust') {
    title('Image');
    const adj = (label, key) => slider(label, doc.adj[key], 0, 200, n => { if (!liveEdit) pushUndo(); liveEdit = true; doc.adj[key] = n; schedule(); }, () => renderProps());
    const width = el('input', { type: 'number', min: 1, max: 16000, value: outWidth || doc.crop.w });
    width.onchange = () => {
      const n = Math.round(+width.value);
      if (n >= 1 && n <= 16000) { outWidth = n; toast(`Export en ${n} × ${Math.max(1, Math.round(doc.crop.h * n / doc.crop.w))}`); }
      else { toast('Largeur invalide.'); renderProps(); }
    };
    items.push(
      group('Orientation', btn('⟲ Pivoter', () => transform('ccw')), btn('⟳ Pivoter', () => transform('cw')), btn('⇋ Miroir H', () => transform('fh')), btn('⇅ Miroir V', () => transform('fv'))),
      adj('Luminosité', 'b'), adj('Contraste', 'c'), adj('Saturation', 's'),
      group('', btn('Noir et blanc', () => mutate(() => doc.adj.s = 0)), btn('Réinitialiser', () => mutate(() => doc.adj = { b: 100, c: 100, s: 100 }))),
      el('div', { className: 'group' }, el('span', {}, 'Largeur à l\'export (px)'), width),
      group('Télécharger en', btn('PNG', () => saveImage('image/png')), btn('JPEG', () => saveImage('image/jpeg'))));
  } else if (o) {
    title(NAMES[o.type] + ' (sélection)');
    if (o.type !== 'image') items.push(...propsFor(o.type, o));
    if (o.type === 'text') items.push(group('', btn('Modifier le texte', () => openText(o, false))));
    items.push(
      group('Ordre', btn('Devant', () => reorder(true)), btn('Derrière', () => reorder(false))),
      group('', btn('Dupliquer', duplicate), btn('Supprimer', remove)),
      hint('Glisse pour déplacer, poignées pour redimensionner.<br><kbd>Suppr</kbd> supprimer · <kbd>Ctrl</kbd>+<kbd>D</kbd> dupliquer<br>flèches : déplacer · <kbd>Échap</kbd> désélectionner'));
  } else if (defaults[tool]) {
    title(TOOLS.find(t => t[0] === tool)[1]);
    items.push(...propsFor(tool));
    if (tool === 'text') items.push(hint('Clique pour écrire. <kbd>Entrée</kbd> valide, <kbd>Maj</kbd>+<kbd>Entrée</kbd> va à la ligne. Double-clic pour modifier.'));
  } else if (tool === 'pick') {
    title('Pipette');
    items.push(hint('Clique sur l\'image pour reprendre une couleur.'));
  } else {
    title('Sélection');
    items.push(hint('Clique sur un élément pour le modifier.'));
  }
  if (doc && !o && tool !== 'adjust') items.push(el('br'), hint('<kbd>Ctrl</kbd>+<kbd>C</kbd> copier · <kbd>Ctrl</kbd>+<kbd>Z</kbd> annuler<br><kbd>Maj</kbd> : carré, cercle, angle droit<br><kbd>Espace</kbd>+glisser : se déplacer<br><kbd>Ctrl</kbd>+molette : zoom'));
  box.replaceChildren(...items);
}

function setTool(t) {
  closeText(true);
  if (!['pick', 'select', 'crop', 'adjust'].includes(t)) lastDrawTool = t;
  const wasCrop = tool === 'crop';
  tool = t; sel = null; drag = null; liveEdit = false;
  if (wasCrop || t === 'crop') zoom = null;
  for (const b of $('tools').children) b.classList.toggle('on', b.dataset.tool === t);
  refresh();
}
for (const [id, label, key, path] of TOOLS) {
  const b = el('button', { title: `${label} (${key})`, innerHTML: icon(path), onclick: () => setTool(id) });
  b.append(el('span', {}, label), el('small', {}, key));
  b.dataset.tool = id;
  $('tools').append(b);
}

let fileMode = load;
const pickFile = mode => { fileMode = mode; $('file').click(); };
$('open').onclick = $('empty').onclick = () => pickFile(load);
$('insert').onclick = () => pickFile(insertImage);
$('file').onchange = e => { if (e.target.files[0]) fileMode(e.target.files[0]); e.target.value = ''; };
$('paste').onclick = pasteButton;
$('copy').onclick = copyImage;
$('save').onclick = () => saveImage();
$('undo').onclick = undo;
$('redo').onclick = redo;

function setZoom(z, anchor) {
  if (!doc) return;
  closeText(true);
  const before = over.getBoundingClientRect();
  zoom = z === null ? null : Math.max(.05, Math.min(16, z));
  render();
  if (anchor && before.width) {
    const after = over.getBoundingClientRect(), f = after.width / before.width;
    main.scrollLeft += after.left + (anchor.clientX - before.left) * f - anchor.clientX;
    main.scrollTop += after.top + (anchor.clientY - before.top) * f - anchor.clientY;
  }
}
$('zin').onclick = () => setZoom(scale() * 1.25);
$('zout').onclick = () => setZoom(scale() / 1.25);
$('zlabel').onclick = () => setZoom(null);
main.addEventListener('wheel', e => {
  if (!e.ctrlKey || !doc) return;
  e.preventDefault();
  setZoom(scale() * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e);
}, { passive: false });

let nudging = false;
addEventListener('keyup', e => { if (e.code === 'Space') spaceDown = false; if (e.key.startsWith('Arrow')) nudging = false; });
addEventListener('blur', () => { spaceDown = false; nudging = false; });
addEventListener('keydown', e => {
  if (e.target.id === 'textin' || e.target.type === 'number') return;
  const key = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey) {
    if (key === 'c') { e.preventDefault(); copyImage(); }
    else if (key === 's') { e.preventDefault(); saveImage(); }
    else if (key === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (key === 'y') { e.preventDefault(); redo(); }
    else if (key === 'd') { e.preventDefault(); duplicate(); }
    return;
  }
  if (e.altKey) return;
  if (e.code === 'Space') { e.preventDefault(); spaceDown = true; return; }
  const o = selected();
  if (key === 'delete' || key === 'backspace') { e.preventDefault(); remove(); }
  else if (key === 'escape') { if (o) select(null); else if (tool === 'crop') setTool('select'); }
  else if (key === 'enter') {
    if (tool === 'crop') { e.preventDefault(); setTool('select'); }
    else if (o?.type === 'text') { e.preventDefault(); openText(o, false); }
  } else if (key.startsWith('arrow') && o) {
    e.preventDefault();
    if (!nudging) { pushUndo(); nudging = true; }
    const d = e.shiftKey ? 10 : 1;
    moveObj(o, cloneObj(o), key === 'arrowleft' ? -d : key === 'arrowright' ? d : 0, key === 'arrowup' ? -d : key === 'arrowdown' ? d : 0);
    $('undo').disabled = false;
    schedule();
  } else if (key === '0') setZoom(null);
  else {
    const t = TOOLS.find(t => t[2].toLowerCase() === key);
    if (t) setTool(t[0]);
  }
});

setTool('redact');
