// Nan3d - app state, screens aur editing tools
import * as M from './mesh.js';
import { Renderer, boxLines } from './render.js';
import { startScan, scanSupport, PRESETS } from './scan.js';
import { demoScan } from './sim.js';
import * as IO from './io.js';
import { perspective, lookAt, multiply, invert, transformPoint, transformDir, norm, sub, add, scale, cross, len, identity } from './math.js';

const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

const canvas = $('#view');
let renderer;
try { renderer = new Renderer(canvas); }
catch (e) { document.body.textContent = e.message; throw e; }

const state = {
  objects: [], selected: null, tab: 'scan', mode: 'orbit', view: 'solid',
  brush: { radius: 3, strength: 0.6, color: '#ff5a5f' },
  cam: { target: [0, 0.1, 0], dist: 1.4, yaw: 0.6, pitch: 0.45 },
  measure: [], crop: null, undo: [], redo: [], scan: null, scanError: 'Check ho raha hai...'
};

// ---------- history & storage ----------
const snapshot = () => ({ selected: state.selected, objects: state.objects.map(o => ({ ...o, t: [...o.t], r: [...o.r], s: [...o.s] })) });
function restore(s) {
  state.objects = s.objects;
  state.selected = s.selected;
  state.crop = null;
  state.measure = [];
  changed();
}
function checkpoint() {
  state.undo.push(snapshot());
  if (state.undo.length > 25) state.undo.shift();
  state.redo = [];
}
function undo() { if (state.undo.length) { state.redo.push(snapshot()); restore(state.undo.pop()); } }
function redo() { if (state.redo.length) { state.undo.push(snapshot()); restore(state.redo.pop()); } }

const dbOpen = () => new Promise((res, rej) => {
  const r = indexedDB.open('nan3d', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
let saveTimer;
function autosave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      const db = await dbOpen();
      db.transaction('kv', 'readwrite').objectStore('kv').put(state.objects, 'project');
    } catch { toast('Auto-save nahi hua. Project file save kar lo.'); }
  }, 600);
}
async function loadSaved() {
  try {
    const db = await dbOpen();
    const data = await new Promise(res => {
      const r = db.transaction('kv').objectStore('kv').get('project');
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
    });
    if (data?.length && !state.objects.length) {
      state.objects = data;
      M.reserveIds(data);
      state.selected = data[0].id;
      fitView();
      changed(false);
    }
  } catch { /* private mode: storage nahi milta */ }
}

// ---------- helpers ----------
const selected = () => state.objects.find(o => o.id === state.selected);
const visible = () => state.objects.filter(o => o.visible && o.idx.length);
let toastTimer;
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}
function busy(text) {
  $('#busy').hidden = !text;
  $('#busyText').textContent = text || '';
  return new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
}
function changed(save = true) {
  if (!selected()) state.selected = state.objects[0]?.id ?? null;
  renderPanel();
  updateInfo();
  requestRender();
  if (save) autosave();
}

// Edit selected object: fn(mesh, object) -> naya mesh
async function edit(label, fn) {
  const o = selected();
  if (!o) return toast('Pehle koi object banao ya chuno');
  await busy(label + '...');
  try {
    checkpoint();
    const m = fn(o);
    if (m) { o.pos = m.pos; o.col = m.col; o.idx = m.idx; }
    changed();
  } catch (e) { toast('Nahi hua: ' + e.message); }
  await busy(null);
}

function move(fn) {
  const o = selected();
  if (!o) return toast('Pehle koi object chuno');
  checkpoint();
  fn(o);
  changed();
}

const worldBounds = o => M.bounds(o.pos, M.matrixOf(o));

function sceneBounds() {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const o of visible()) {
    const b = worldBounds(o);
    for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], b.min[k]); mx[k] = Math.max(mx[k], b.max[k]); }
  }
  return mn[0] === Infinity ? null : { min: mn, max: mx };
}

function fitView() {
  const b = sceneBounds();
  if (!b) return;
  state.cam.target = [0, 1, 2].map(k => (b.min[k] + b.max[k]) / 2);
  state.cam.dist = Math.max(0.3, len(sub(b.max, b.min)) * 1.5);
  requestRender();
}

// Naya object: geometry ko center karke floor par rakho
function addObject(name, mesh) {
  const b = M.bounds(mesh.pos);
  const pos = mesh.pos.slice();
  for (let i = 0; i < pos.length; i++) pos[i] -= b.center[i % 3];
  const o = M.makeObject(name, { pos, col: mesh.col, idx: mesh.idx });
  const scene = sceneBounds();
  o.t = [scene ? scene.max[0] + b.size[0] / 2 + 0.05 : 0, b.size[1] / 2, 0];
  checkpoint();
  state.objects.push(o);
  state.selected = o.id;
  fitView();
  changed();
  return o;
}

// ---------- camera & rendering ----------
let queued = false;
function requestRender() {
  if (!queued) { queued = true; requestAnimationFrame(render); }
}
function eye() {
  const { target, dist, yaw, pitch } = state.cam;
  return add(target, [dist * Math.cos(pitch) * Math.sin(yaw), dist * Math.sin(pitch), dist * Math.cos(pitch) * Math.cos(yaw)]);
}
function viewProjection() {
  return multiply(perspective(0.8, canvas.width / canvas.height, 0.01, 200), lookAt(eye(), state.cam.target));
}
let extras = [];
function render() {
  queued = false;
  if (state.scan) return;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
  if (!w || !h) return;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const gl = renderer.gl;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  renderer.begin(viewProjection(), { x: 0, y: 0, width: w, height: h });
  renderer.draw(renderer.grid, { mode: gl.LINES, lit: false });
  for (const o of visible())
    renderer.drawObject(o, M.matrixOf(o), { view: state.view, selected: o.id === state.selected && visible().length > 1 });
  extras.forEach(b => renderer.dispose(b));
  extras = [];
  const line = (pts, color) => {
    const b = renderer.lines(pts, color);
    extras.push(b);
    renderer.draw(b, { mode: gl.LINES, lit: false, onTop: true });
    return b;
  };
  if (state.crop) {
    const { min, max } = cropBox();
    line(boxLines(min, max), [1, 0.8, 0.2]);
  }
  if (state.measure.length) {
    if (state.measure.length === 2) line(state.measure.flat(), [0.3, 1, 0.6]);
    const s = state.cam.dist * 0.012;
    for (const p of state.measure) line(boxLines(p.map(v => v - s), p.map(v => v + s)), [0.3, 1, 0.6]);
  }
}

function updateInfo() {
  const o = selected();
  $('#empty').hidden = state.objects.length > 0;
  $('#undo').disabled = !state.undo.length;
  $('#redo').disabled = !state.redo.length;
  if (!o) return ($('#info').textContent = '');
  const s = worldBounds(o).size.map(v => (v * 100).toFixed(1));
  $('#info').textContent = `${o.name} · ${(o.idx.length / 3).toLocaleString()} △ · ${s.join(' × ')} cm`;
}

// ---------- touch / mouse ----------
function rayAt(x, y) {
  const r = canvas.getBoundingClientRect();
  const nx = (x - r.left) / r.width * 2 - 1, ny = 1 - (y - r.top) / r.height * 2;
  const inv = invert(viewProjection());
  const unproject = z => {
    const p = [0, 1, 2, 3].map(k => inv[k] * nx + inv[4 + k] * ny + inv[8 + k] * z + inv[12 + k]);
    return [p[0] / p[3], p[1] / p[3], p[2] / p[3]];
  };
  const o = unproject(-1);
  return { o, d: norm(sub(unproject(1), o)) };
}

function pick(x, y, list = visible()) {
  const ray = rayAt(x, y);
  let best = null;
  for (const obj of list) {
    const inv = invert(M.matrixOf(obj));
    const hit = M.raycast(obj, transformPoint(inv, ray.o), transformDir(inv, ray.d));
    if (hit && (!best || hit.dist < best.dist))
      best = { dist: hit.dist, obj, local: hit.point, tri: hit.tri, world: add(ray.o, scale(ray.d, hit.dist)) };
  }
  return best;
}

const hexColor = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
const isBrush = m => ['erase', 'smooth', 'push', 'pull', 'paint'].includes(m);

const pointers = new Map();
let gesture = null;

function dab(x, y) {
  const g = gesture, o = g.obj;
  const hit = pick(x, y, [o]);
  if (!hit) return;
  const s = (Math.abs(o.s[0]) + Math.abs(o.s[1]) + Math.abs(o.s[2])) / 3 || 1;
  const m = M.brush(o, g.ctx, hit.local, state.brush.radius / 100 / s, state.mode, state.brush.strength, hexColor(state.brush.color));
  o.pos = m.pos; o.col = m.col; o.idx = m.idx;
  o.ver = (o.ver || 0) + 1;
  requestRender();
}

canvas.addEventListener('pointerdown', e => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    if (gesture?.type === 'brush') changed(); // jo lag chuka, wo undo se hat sakta hai
    gesture = { type: 'pinch' };
    return;
  }
  gesture = { type: 'orbit', moved: 0, x: e.clientX, y: e.clientY };
  const o = selected();
  if (isBrush(state.mode) && o && o.visible && pick(e.clientX, e.clientY, [o])) {
    checkpoint();
    if (state.mode !== 'erase') { o.pos = o.pos.slice(); o.col = o.col.slice(); }
    gesture = { type: 'brush', obj: o, ctx: {}, moved: 0 };
    dab(e.clientX, e.clientY);
  } else if (['move', 'rotate', 'scale'].includes(state.mode) && o) {
    gesture = { type: state.mode, obj: o, moved: 0, saved: false };
  }
});

canvas.addEventListener('pointermove', e => {
  const p = pointers.get(e.pointerId);
  if (!p || !gesture) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  const before = [...pointers.values()].map(v => ({ ...v }));
  p.x = e.clientX; p.y = e.clientY;
  const cam = state.cam;
  const forward = norm(sub(cam.target, eye())), right = norm(cross(forward, [0, 1, 0])), up = cross(right, forward);
  const perPixel = cam.dist * 0.85 / canvas.clientHeight;

  if (gesture.type === 'pinch' && pointers.size === 2) {
    const after = [...pointers.values()];
    const d = a => Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
    cam.dist = Math.min(50, Math.max(0.08, cam.dist * d(before) / (d(after) || 1)));
    cam.target = add(cam.target, add(scale(right, -dx / 2 * perPixel), scale(up, dy / 2 * perPixel)));
  } else if (gesture.type !== 'pinch') {
    gesture.moved += Math.abs(dx) + Math.abs(dy);
    const o = gesture.obj;
    if (['move', 'rotate', 'scale'].includes(gesture.type)) {
      if (!gesture.saved) { checkpoint(); gesture.saved = true; }
      if (gesture.type === 'move') o.t = add(o.t, add(scale(right, dx * perPixel), scale(up, -dy * perPixel)));
      if (gesture.type === 'rotate') o.r = [o.r[0], o.r[1] + dx * 0.5, o.r[2]];
      if (gesture.type === 'scale') o.s = scale(o.s, Math.exp(-dy * 0.006));
      updateInfo();
    } else if (gesture.type === 'brush') {
      dab(e.clientX, e.clientY);
    } else if (gesture.moved > 6) {
      if (e.buttons === 2) cam.target = add(cam.target, add(scale(right, -dx * perPixel), scale(up, dy * perPixel)));
      else {
        cam.yaw -= dx * 0.008;
        cam.pitch = Math.min(1.5, Math.max(-1.5, cam.pitch + dy * 0.008));
      }
    }
  }
  requestRender();
});

function pointerEnd(e) {
  if (!pointers.delete(e.pointerId) || !gesture) return;
  if (pointers.size) { gesture = { type: 'pinch' }; return; }
  const g = gesture;
  gesture = null;
  if (g.type === 'brush' || g.saved) return changed();
  if (g.type === 'pinch' || g.moved > 8 || e.type === 'pointercancel') return;
  const hit = pick(e.clientX, e.clientY);
  if (state.mode === 'measure') {
    if (!hit) return;
    if (state.measure.length === 2) state.measure = [];
    state.measure.push(hit.world);
    if (state.measure.length === 2) toast(`Doori: ${(len(sub(...state.measure)) * 100).toFixed(1)} cm`);
    renderPanel();
  } else if (state.mode === 'dropper') {
    if (!hit) return;
    const v = hit.obj.idx[hit.tri * 3];
    state.brush.color = '#' + [0, 1, 2].map(k => Math.round(hit.obj.col[v * 3 + k] * 255).toString(16).padStart(2, '0')).join('');
    state.mode = 'paint';
    renderPanel();
  } else if (hit) {
    state.selected = hit.obj.id;
    renderPanel();
    updateInfo();
  }
  requestRender();
}
canvas.addEventListener('pointerup', pointerEnd);
canvas.addEventListener('pointercancel', pointerEnd);
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  state.cam.dist = Math.min(50, Math.max(0.08, state.cam.dist * Math.exp(e.deltaY * 0.001)));
  requestRender();
}, { passive: false });

// ---------- crop ----------
function cropBox() {
  const c = state.crop;
  return {
    min: [0, 1, 2].map(k => c.base.min[k] + c.base.size[k] * c.lo[k] / 100),
    max: [0, 1, 2].map(k => c.base.min[k] + c.base.size[k] * c.hi[k] / 100)
  };
}
function applyCrop(keepInside) {
  const { min, max } = cropBox();
  state.crop = null;
  edit('Crop', o => {
    const m = M.matrixOf(o);
    return M.filterTriangles(o, c => {
      const p = transformPoint(m, c);
      const inside = [0, 1, 2].every(k => p[k] >= min[k] - 1e-6 && p[k] <= max[k] + 1e-6);
      return inside === keepInside;
    });
  });
}

// ---------- scanning ----------
function scanName() { return 'Scan ' + (state.objects.length + 1); }

async function finishVolume(volume, minWeight) {
  await busy('3D model ban raha hai...');
  try {
    let mesh = volume.extract(minWeight);
    if (mesh.idx.length) mesh = M.smooth(M.removeSmall(mesh, 150), 2);
    if (!mesh.idx.length) toast('Kuch capture nahi hua. Roshni mein, dheere ghoom kar dobara try karo.');
    else {
      addObject(scanName(), mesh);
      state.tab = 'clean';
      renderPanel();
      toast('Scan ready! Ab saaf karo ya export karo');
    }
  } catch (e) { toast('Model nahi ban paya: ' + e.message); }
  await busy(null);
}

async function liveScan(preset) {
  if (state.scanError) return toast(state.scanError);
  const overlay = $('#ar');
  overlay.hidden = false;
  document.body.classList.add('scanning');
  $('#arPause').textContent = 'Pause';
  try {
    state.scan = await startScan({
      renderer, overlay, preset,
      onStatus: s => {
        $('#arHint').textContent = s.hint;
        if (s.triangles !== undefined) $('#arCount').textContent = `${s.triangles.toLocaleString()} △ · ${s.frames} frames`;
      },
      onEnd: volume => {
        state.scan = null;
        overlay.hidden = true;
        document.body.classList.remove('scanning');
        requestRender();
        if (volume && volume.chunks.size) finishVolume(volume, 2);
      }
    });
  } catch (e) {
    overlay.hidden = true;
    document.body.classList.remove('scanning');
    state.scan = null;
    toast('Camera scan shuru nahi hua: ' + e.message);
  }
}

async function demo() {
  await busy('Demo scan chal raha hai... 0%');
  const volume = await demoScan(p => { $('#busyText').textContent = `Demo scan chal raha hai... ${Math.round(p * 100)}%`; });
  await finishVolume(volume, 1);
}

// ---------- files ----------
function download(data, name, type = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([data], { type }));
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function exportAs(format) {
  const list = visible();
  if (!list.length) return toast('Export ke liye pehle model banao');
  const fn = { glb: IO.exportGLB, obj: IO.exportOBJ, ply: IO.exportPLY, stl: IO.exportSTL }[format];
  download(fn(list), `Nan3d model.${format}`);
  toast(`${format.toUpperCase()} Downloads mein save hua`);
}
async function openFile(file) {
  await busy('File khul rahi hai...');
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (/\.(nan3d|json)$/i.test(file.name)) {
      const objects = IO.loadProject(bytes);
      checkpoint();
      state.objects = objects;
      state.selected = objects[0]?.id ?? null;
      fitView();
      changed();
    } else {
      const o = IO.importModel(file.name, bytes);
      addObject(o.name, o);
    }
  } catch (e) { toast(e.message); }
  await busy(null);
}

function screenshot() {
  requestRender();
  requestAnimationFrame(() => canvas.toBlob(b => download(b, 'Nan3d photo.png', 'image/png')));
}

async function turntable() {
  if (!visible().length) return toast('Pehle model banao');
  if (!window.MediaRecorder || !canvas.captureStream) return toast('Is browser mein video record nahi hota');
  const chunks = [], rec = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm' });
  rec.ondataavailable = e => chunks.push(e.data);
  const done = new Promise(r => (rec.onstop = r));
  toast('360° video record ho rahi hai...');
  const start = state.cam.yaw, t0 = performance.now();
  rec.start();
  await new Promise(resolve => {
    const spin = now => {
      const t = Math.min(1, (now - t0) / 6000);
      state.cam.yaw = start + t * Math.PI * 2;
      requestRender();
      if (t < 1) requestAnimationFrame(spin); else resolve();
    };
    requestAnimationFrame(spin);
  });
  rec.stop();
  await done;
  download(new Blob(chunks, { type: 'video/webm' }), 'Nan3d 360.webm', 'video/webm');
}

// ---------- panels ----------
const btn = (label, onclick, cls = '') => el('button', { textContent: label, onclick, className: cls });
const row = (...kids) => el('div', { className: 'row' }, ...kids);
const note = text => el('p', { className: 'note', textContent: text });
const setMode = m => { state.mode = m; state.measure = []; renderPanel(); requestRender(); };
const modeBtn = (label, m) => btn(label, () => setMode(state.mode === m ? 'orbit' : m), state.mode === m ? 'on' : '');

function slider(label, value, min, max, step, oninput, unit = '') {
  const out = el('output', { textContent: value + unit });
  const input = el('input', { type: 'range', min, max, step, value });
  input.oninput = () => { out.textContent = input.value + unit; oninput(+input.value); };
  return el('label', { className: 'slider' }, el('span', { textContent: label }), input, out);
}

const panels = {
  scan: () => [
    row(...Object.entries(PRESETS).map(([k, p]) => btn(p.label, () => liveScan(k), 'primary'))),
    row(btn('Demo scan (bina camera)', demo), btn('File import', () => $('#file').click())),
    note(state.scanError || 'Acchi roshni rakho aur object ke chaaron taraf dheere ghoomo.')
  ],
  move: () => [
    row(modeBtn('✥ Move', 'move'), modeBtn('⟳ Ghumao', 'rotate'), modeBtn('⤢ Size', 'scale'), modeBtn('📏 Naapo', 'measure')),
    row(
      btn('X 90°', () => move(o => (o.r = [(o.r[0] + 90) % 360, o.r[1], o.r[2]]))),
      btn('Y 90°', () => move(o => (o.r = [o.r[0], (o.r[1] + 90) % 360, o.r[2]]))),
      btn('Z 90°', () => move(o => (o.r = [o.r[0], o.r[1], (o.r[2] + 90) % 360]))),
      btn('Floor par rakho', () => move(o => (o.t = [o.t[0], o.t[1] - worldBounds(o).min[1], o.t[2]]))),
      btn('Center', () => move(o => { const c = worldBounds(o).center; o.t = [o.t[0] - c[0], o.t[1], o.t[2] - c[2]]; })),
      btn('Exact size', () => {
        const o = selected();
        if (!o) return;
        const cur = Math.max(...worldBounds(o).size) * 100;
        const v = parseFloat(prompt('Sabse lambi side kitne cm ho?', cur.toFixed(1)));
        if (v > 0) move(obj => (obj.s = scale(obj.s, v / cur)));
      }),
      btn('Mirror X', () => edit('Mirror', o => M.mirror(o, 0))),
      btn('Mirror Y', () => edit('Mirror', o => M.mirror(o, 1))),
      btn('Mirror Z', () => edit('Mirror', o => M.mirror(o, 2))),
      btn('Reset', () => move(o => { o.r = [0, 0, 0]; o.s = [1, 1, 1]; }))),
    ...(state.mode === 'measure' ? [note(state.measure.length === 2 ? `Doori: ${(len(sub(...state.measure)) * 100).toFixed(1)} cm` : 'Model par do points tap karo')] : [])
  ],
  clean: () => {
    if (state.crop) {
      const c = state.crop;
      return [
        row(btn('Box ke andar rakho', () => applyCrop(true), 'primary'), btn('Box ke andar hatao', () => applyCrop(false)),
          btn('Cancel', () => { state.crop = null; renderPanel(); requestRender(); })),
        ...['X (baayen-daayen)', 'Y (upar-neeche)', 'Z (aage-peeche)'].flatMap((n, k) => [
          slider(n + ' se', c.lo[k], 0, 100, 1, v => { c.lo[k] = Math.min(v, c.hi[k]); requestRender(); }, '%'),
          slider(n + ' tak', c.hi[k], 0, 100, 1, v => { c.hi[k] = Math.max(v, c.lo[k]); requestRender(); }, '%')])
      ];
    }
    return [
      row(
        btn('✂ Crop', () => {
          const o = selected();
          if (!o) return toast('Pehle model banao');
          state.crop = { base: worldBounds(o), lo: [0, 0, 0], hi: [100, 100, 100] };
          renderPanel(); requestRender();
        }, 'primary'),
        btn('Floor/table hatao', () => edit('Floor hat raha hai', o => {
          const baked = M.bake(o);
          o.t = [0, 0, 0]; o.r = [0, 0, 0]; o.s = [1, 1, 1];
          return M.removeFloor(baked);
        })),
        btn('Kachra hatao', () => edit('Safai', o => M.removeSmall(o, Math.max(200, o.idx.length / 3 * 0.02)))),
        btn('Holes bharo', () => edit('Holes bhar rahe hain', o => {
          const m = M.fillHoles(o);
          toast(`${m.filled} holes bhare`);
          return m;
        })),
        btn('Smooth', () => edit('Smooth', o => M.smooth(o, 4))),
        btn('Polygon aadhe', () => edit('Halka kar rahe hain', o => M.simplify(o, 0.5))),
        btn('Detail badhao', () => {
          if (selected()?.idx.length > 450000) return toast('Model pehle se bahut bhaari hai');
          edit('Detail', o => M.subdivide(o));
        }),
        btn('Andar-bahar palto', () => edit('Flip', o => M.flip(o))),
        btn('Tukde alag karo', async () => {
          const o = selected();
          if (!o) return;
          await busy('Alag kar rahe hain...');
          const parts = M.splitParts(o);
          if (parts.length < 2) toast('Ek hi tukda hai');
          else if (parts.length > 40) toast('Bahut zyada tukde hain. Pehle "Kachra hatao"');
          else {
            checkpoint();
            const at = state.objects.indexOf(o);
            state.objects.splice(at, 1, ...parts.map((p, i) => ({ ...M.makeObject(`${o.name} - ${i + 1}`, p), t: [...o.t], r: [...o.r], s: [...o.s] })));
            state.selected = state.objects[at].id;
            changed();
          }
          await busy(null);
        }))
    ];
  },
  brush: () => [
    row(modeBtn('🧽 Mitao', 'erase'), modeBtn('〰 Smooth', 'smooth'), modeBtn('⬆ Ubhaaro', 'pull'), modeBtn('⬇ Dabao', 'push'), modeBtn('🖌 Paint', 'paint'), modeBtn('💧 Color uthao', 'dropper')),
    slider('Brush size', state.brush.radius, 0.5, 25, 0.5, v => (state.brush.radius = v), ' cm'),
    slider('Taakat', state.brush.strength, 0.1, 1, 0.1, v => (state.brush.strength = v)),
    row(
      el('input', { type: 'color', value: state.brush.color, title: 'Color', oninput: e => (state.brush.color = e.target.value) }),
      btn('Poora rang do', () => edit('Rang', o => {
        const c = hexColor(state.brush.color), col = new Float32Array(o.col.length);
        for (let i = 0; i < col.length; i++) col[i] = c[i % 3];
        return { pos: o.pos, col, idx: o.idx };
      })),
      btn('Bright +', () => edit('Color', o => ({ pos: o.pos, col: o.col.map(v => Math.min(1, v * 1.15 + 0.01)), idx: o.idx }))),
      btn('Bright −', () => edit('Color', o => ({ pos: o.pos, col: o.col.map(v => v * 0.87), idx: o.idx }))),
      btn('Black & white', () => edit('Color', o => {
        const col = o.col.slice();
        for (let i = 0; i < col.length; i += 3) col.fill(0.3 * col[i] + 0.59 * col[i + 1] + 0.11 * col[i + 2], i, i + 3);
        return { pos: o.pos, col, idx: o.idx };
      }))),
    note('Brush model par chalao. Khaali jagah se view ghoomta hai.')
  ],
  add: () => [
    row(...[['Cube', 'cube'], ['Gola', 'sphere'], ['Cylinder', 'cylinder'], ['Cone', 'cone'], ['Plane', 'plane']]
      .map(([n, t]) => btn('+ ' + n, () => addObject(n, M.primitive(t, hexColor(state.brush.color)))))),
    row(btn('GLB / OBJ / PLY / STL import', () => $('#file').click(), 'primary'))
  ],
  objects: () => [
    el('div', { className: 'list' }, ...state.objects.map(o => el('div', { className: 'item' + (o.id === state.selected ? ' on' : '') },
      btn(o.visible ? '👁' : '—', () => { checkpoint(); const t = state.objects.find(x => x.id === o.id); t.visible = !t.visible; changed(); }),
      btn(o.name, () => { state.selected = o.id; state.crop = null; changed(false); }, 'name'),
      btn('✎', () => {
        const name = prompt('Naya naam', o.name)?.trim();
        if (name) { checkpoint(); state.objects.find(x => x.id === o.id).name = name; changed(); }
      }),
      btn('⧉', () => {
        checkpoint();
        const copy = { ...M.makeObject(o.name + ' copy', o), t: [o.t[0] + worldBounds(o).size[0] + 0.03, o.t[1], o.t[2]], r: [...o.r], s: [...o.s] };
        state.objects.push(copy);
        state.selected = copy.id;
        changed();
      }),
      btn('🗑', () => { checkpoint(); state.objects = state.objects.filter(x => x.id !== o.id); changed(); })))),
    state.objects.length ? row(btn('Sabko jodo', () => {
      const list = visible();
      if (list.length < 2) return toast('Jodne ke liye 2 objects chahiye');
      const mesh = M.merge(list.map(M.bake));
      checkpoint();
      state.objects = state.objects.filter(o => !list.includes(o));
      const merged = M.makeObject('Joda hua', mesh);
      state.objects.push(merged);
      state.selected = merged.id;
      changed();
    }), btn('Sab saaf (naya project)', () => {
      if (confirm('Saare objects hata dein?')) { checkpoint(); state.objects = []; changed(); }
    })) : note('Abhi koi object nahi hai')
  ],
  export: () => [
    row(btn('GLB (best)', () => exportAs('glb'), 'primary'), btn('OBJ', () => exportAs('obj')), btn('PLY', () => exportAs('ply')), btn('STL (3D print)', () => exportAs('stl'))),
    row(btn('Project save', () => download(IO.saveProject(state.objects), 'Nan3d project.nan3d')), btn('File kholo', () => $('#file').click()),
      btn('📷 Photo', screenshot), btn('🎬 360° video', turntable)),
    note('GLB: Blender, Unity, website. STL mein color nahi hota.')
  ]
};

function renderPanel() {
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === state.tab));
  const p = $('#panel');
  const scroll = p.scrollTop;
  p.replaceChildren(...panels[state.tab]());
  p.scrollTop = scroll;
}

// ---------- start ----------
document.querySelectorAll('#tabs button').forEach(b => (b.onclick = () => {
  state.tab = b.dataset.tab;
  state.mode = 'orbit';
  state.crop = null;
  state.measure = [];
  renderPanel();
  requestRender();
}));
$('#undo').onclick = undo;
$('#redo').onclick = redo;
$('#fit').onclick = fitView;
$('#viewMode').onclick = () => {
  const modes = ['solid', 'flat', 'wire', 'points'];
  state.view = modes[(modes.indexOf(state.view) + 1) % modes.length];
  toast('View: ' + state.view);
  requestRender();
};
$('#file').onchange = e => { if (e.target.files[0]) openFile(e.target.files[0]); e.target.value = ''; };
$('#arPause').onclick = () => { if (state.scan) $('#arPause').textContent = state.scan.pause() ? 'Resume' : 'Pause'; };
$('#arReset').onclick = () => state.scan?.reset();
$('#arDone').onclick = () => state.scan?.finish();
$('#arCancel').onclick = () => state.scan?.cancel();
new ResizeObserver(requestRender).observe(canvas);
window.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
});

changed(false);
loadSaved();
scanSupport().then(err => { state.scanError = err; renderPanel(); });
if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('./sw.js').catch(() => {});

window.nan3d = { state, liveScan, demo, addObject, identity }; // testing ke liye
