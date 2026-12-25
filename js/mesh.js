// Nan3d - mesh data aur saare editing operations.
// Mesh = { pos: Float32Array, col: Float32Array (0..1), idx: Uint32Array }
// Har operation naya array lautata hai (brush ko chhod kar), isliye undo sasta hai.
import { compose, transformPoint, sub, cross, dot, len } from './math.js';

let nextId = 1;
export function makeObject(name, mesh) {
  return { id: nextId++, name, visible: true, t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], pos: mesh.pos, col: mesh.col, idx: mesh.idx };
}
export function reserveIds(objects) { for (const o of objects) nextId = Math.max(nextId, o.id + 1); }
export const matrixOf = o => compose(o.t, o.r, o.s);
export const emptyMesh = () => ({ pos: new Float32Array(0), col: new Float32Array(0), idx: new Uint32Array(0) });

export function bounds(pos, m) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) {
    let p = [pos[i], pos[i + 1], pos[i + 2]];
    if (m) p = transformPoint(m, p);
    for (let k = 0; k < 3; k++) { if (p[k] < min[k]) min[k] = p[k]; if (p[k] > max[k]) max[k] = p[k]; }
  }
  if (min[0] === Infinity) return { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0], center: [0, 0, 0] };
  return { min, max, size: [0, 1, 2].map(k => max[k] - min[k]), center: [0, 1, 2].map(k => (max[k] + min[k]) / 2) };
}

export function normals(pos, idx) {
  const n = new Float32Array(pos.length);
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const i of [a, b, c]) { n[i] += nx; n[i + 1] += ny; n[i + 2] += nz; }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
  }
  return n;
}

// Jo vertex kisi triangle mein nahi, unhe hata do
export function compact(pos, col, idx) {
  const map = new Int32Array(pos.length / 3).fill(-1);
  let n = 0;
  const out = new Uint32Array(idx.length);
  for (let i = 0; i < idx.length; i++) {
    const v = idx[i];
    if (map[v] < 0) map[v] = n++;
    out[i] = map[v];
  }
  const p = new Float32Array(n * 3), c = new Float32Array(n * 3);
  for (let v = 0; v < map.length; v++) {
    const m = map[v];
    if (m < 0) continue;
    for (let k = 0; k < 3; k++) { p[m * 3 + k] = pos[v * 3 + k]; c[m * 3 + k] = col[v * 3 + k]; }
  }
  return { pos: p, col: c, idx: out };
}

export function filterTriangles(mesh, keep) {
  const out = [];
  const { pos, idx } = mesh;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const center = [(pos[a] + pos[b] + pos[c]) / 3, (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3, (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3];
    if (keep(center, t / 3)) out.push(idx[t], idx[t + 1], idx[t + 2]);
  }
  return compact(mesh.pos, mesh.col, Uint32Array.from(out));
}

export function weld(mesh, tol = 1e-5) {
  const map = new Map(), remap = new Uint32Array(mesh.pos.length / 3), p = [], c = [];
  for (let v = 0; v < remap.length; v++) {
    const i = v * 3;
    const key = Math.round(mesh.pos[i] / tol) + ',' + Math.round(mesh.pos[i + 1] / tol) + ',' + Math.round(mesh.pos[i + 2] / tol);
    let m = map.get(key);
    if (m === undefined) {
      m = p.length / 3; map.set(key, m);
      p.push(mesh.pos[i], mesh.pos[i + 1], mesh.pos[i + 2]);
      c.push(mesh.col[i], mesh.col[i + 1], mesh.col[i + 2]);
    }
    remap[v] = m;
  }
  const idx = [];
  for (let t = 0; t < mesh.idx.length; t += 3) {
    const a = remap[mesh.idx[t]], b = remap[mesh.idx[t + 1]], d = remap[mesh.idx[t + 2]];
    if (a !== b && b !== d && a !== d) idx.push(a, b, d);
  }
  return compact(Float32Array.from(p), Float32Array.from(c), Uint32Array.from(idx));
}

function neighbours(count, idx) {
  const n = Array.from({ length: count }, () => new Set());
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t + 1], c = idx[t + 2];
    n[a].add(b); n[a].add(c); n[b].add(a); n[b].add(c); n[c].add(a); n[c].add(b);
  }
  return n;
}

function relax(pos, adj, factor, weightOf) {
  const out = pos.slice();
  for (let v = 0; v < adj.length; v++) {
    const w = weightOf ? weightOf(v) : 1;
    if (!w || !adj[v].size) continue;
    for (let k = 0; k < 3; k++) {
      let s = 0;
      for (const u of adj[v]) s += pos[u * 3 + k];
      out[v * 3 + k] = pos[v * 3 + k] + factor * w * (s / adj[v].size - pos[v * 3 + k]);
    }
  }
  return out;
}

// Taubin smoothing: smooth karta hai bina size sikode
export function smooth(mesh, iterations = 5) {
  const adj = neighbours(mesh.pos.length / 3, mesh.idx);
  let pos = mesh.pos;
  for (let i = 0; i < iterations; i++) pos = relax(relax(pos, adj, 0.5), adj, -0.53);
  return { pos, col: mesh.col, idx: mesh.idx };
}

// Vertex clustering: polygon kam karo
export function simplify(mesh, ratio = 0.5) {
  const b = bounds(mesh.pos), diag = len(b.size) || 1, target = mesh.idx.length * ratio;
  const run = cells => {
    const h = diag / cells, map = new Map(), remap = new Uint32Array(mesh.pos.length / 3), sum = [];
    for (let v = 0; v < remap.length; v++) {
      const i = v * 3;
      const key = Math.floor((mesh.pos[i] - b.min[0]) / h) + ',' + Math.floor((mesh.pos[i + 1] - b.min[1]) / h) + ',' + Math.floor((mesh.pos[i + 2] - b.min[2]) / h);
      let m = map.get(key);
      if (m === undefined) { m = sum.length; map.set(key, m); sum.push([0, 0, 0, 0, 0, 0, 0]); }
      const s = sum[m];
      for (let k = 0; k < 3; k++) { s[k] += mesh.pos[i + k]; s[3 + k] += mesh.col[i + k]; }
      s[6]++;
      remap[v] = m;
    }
    const idx = [], seen = new Set();
    for (let t = 0; t < mesh.idx.length; t += 3) {
      const a = remap[mesh.idx[t]], c = remap[mesh.idx[t + 1]], d = remap[mesh.idx[t + 2]];
      if (a === c || c === d || a === d) continue;
      const key = [a, c, d].sort((x, y) => x - y).join(',');
      if (seen.has(key)) continue;
      seen.add(key);
      idx.push(a, c, d);
    }
    return { sum, idx };
  };
  let lo = 2, hi = 2048, best = run(hi);
  for (let i = 0; i < 11; i++) {
    const mid = (lo + hi) / 2, r = run(mid);
    if (r.idx.length > target) hi = mid; else { lo = mid; best = r; }
  }
  if (!best.idx.length) return mesh;
  const pos = new Float32Array(best.sum.length * 3), col = new Float32Array(best.sum.length * 3);
  best.sum.forEach((s, i) => { for (let k = 0; k < 3; k++) { pos[i * 3 + k] = s[k] / s[6]; col[i * 3 + k] = s[3 + k] / s[6]; } });
  return compact(pos, col, Uint32Array.from(best.idx));
}

export function subdivide(mesh) {
  const pos = Array.from(mesh.pos), col = Array.from(mesh.col), mids = new Map(), idx = [];
  const mid = (a, b) => {
    const key = a < b ? a + '_' + b : b + '_' + a;
    let m = mids.get(key);
    if (m === undefined) {
      m = pos.length / 3; mids.set(key, m);
      for (let k = 0; k < 3; k++) { pos.push((mesh.pos[a * 3 + k] + mesh.pos[b * 3 + k]) / 2); col.push((mesh.col[a * 3 + k] + mesh.col[b * 3 + k]) / 2); }
    }
    return m;
  };
  for (let t = 0; t < mesh.idx.length; t += 3) {
    const a = mesh.idx[t], b = mesh.idx[t + 1], c = mesh.idx[t + 2];
    const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
    idx.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }
  return { pos: Float32Array.from(pos), col: Float32Array.from(col), idx: Uint32Array.from(idx) };
}

export function fillHoles(mesh, maxEdges = 200) {
  const edges = new Set();
  const { idx } = mesh;
  for (let t = 0; t < idx.length; t += 3)
    for (let k = 0; k < 3; k++) edges.add(idx[t + k] + '>' + idx[t + (k + 1) % 3]);
  const next = new Map();
  for (const e of edges) {
    const [a, b] = e.split('>').map(Number);
    if (!edges.has(b + '>' + a)) { if (!next.has(a)) next.set(a, []); next.get(a).push(b); }
  }
  const pos = Array.from(mesh.pos), col = Array.from(mesh.col), out = Array.from(idx);
  let filled = 0;
  for (const start of next.keys()) {
    while (next.get(start).length) {
      const path = [start];
      let cur = start, closed = false;
      while (path.length <= maxEdges) {
        const list = next.get(cur);
        if (!list || !list.length) break;
        cur = list.pop();
        if (cur === start) { closed = true; break; }
        const at = path.indexOf(cur);
        if (at >= 0) { path.splice(0, at); closed = true; break; }
        path.push(cur);
      }
      if (!closed || path.length < 3) continue;
      const c = pos.length / 3;
      for (let k = 0; k < 3; k++) {
        pos.push(path.reduce((s, v) => s + mesh.pos[v * 3 + k], 0) / path.length);
        col.push(path.reduce((s, v) => s + mesh.col[v * 3 + k], 0) / path.length);
      }
      path.forEach((a, i) => out.push(path[(i + 1) % path.length], a, c));
      filled++;
    }
  }
  return { pos: Float32Array.from(pos), col: Float32Array.from(col), idx: Uint32Array.from(out), filled };
}

export function components(mesh) {
  const parent = Int32Array.from({ length: mesh.pos.length / 3 }, (_, i) => i);
  const find = x => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (let t = 0; t < mesh.idx.length; t += 3) {
    const a = find(mesh.idx[t]);
    parent[find(mesh.idx[t + 1])] = a;
    parent[find(mesh.idx[t + 2])] = a;
  }
  const groups = new Map();
  for (let t = 0; t < mesh.idx.length; t += 3) {
    const r = find(mesh.idx[t]);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(mesh.idx[t], mesh.idx[t + 1], mesh.idx[t + 2]);
  }
  return [...groups.values()].sort((a, b) => b.length - a.length);
}

export const splitParts = mesh => components(mesh).map(i => compact(mesh.pos, mesh.col, Uint32Array.from(i)));

export function removeSmall(mesh, minTris = 100) {
  const groups = components(mesh);
  const keep = groups.filter((g, i) => i === 0 || g.length / 3 >= minTris);
  return compact(mesh.pos, mesh.col, Uint32Array.from(keep.flat()));
}

// Sabse neeche wali flat jagah (floor / table) hatao
export function removeFloor(mesh, thickness = 0.03) {
  const b = bounds(mesh.pos), n = normals(mesh.pos, mesh.idx);
  const bins = new Map();
  for (let v = 0; v < mesh.pos.length / 3; v++) {
    if (Math.abs(n[v * 3 + 1]) < 0.85 || mesh.pos[v * 3 + 1] > b.min[1] + b.size[1] * 0.4) continue;
    const k = Math.round(mesh.pos[v * 3 + 1] / 0.01);
    bins.set(k, (bins.get(k) || 0) + 1);
  }
  let best = null, count = 0;
  for (const [k, c] of bins) if (c > count) { best = k; count = c; }
  if (best === null) return mesh;
  const floor = best * 0.01;
  return filterTriangles(mesh, c => c[1] > floor + thickness);
}

export function mirror(mesh, axis) {
  const pos = mesh.pos.slice(), idx = mesh.idx.slice(), c = bounds(mesh.pos).center[axis];
  for (let i = axis; i < pos.length; i += 3) pos[i] = 2 * c - pos[i];
  for (let t = 0; t < idx.length; t += 3) { const x = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = x; }
  return { pos, col: mesh.col, idx };
}

export function flip(mesh) {
  const idx = mesh.idx.slice();
  for (let t = 0; t < idx.length; t += 3) { const x = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = x; }
  return { pos: mesh.pos, col: mesh.col, idx };
}

// Transform ko vertices mein pakka kar do (world space)
export function bake(o) {
  const m = matrixOf(o), pos = new Float32Array(o.pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    const p = transformPoint(m, [o.pos[i], o.pos[i + 1], o.pos[i + 2]]);
    pos[i] = p[0]; pos[i + 1] = p[1]; pos[i + 2] = p[2];
  }
  const mesh = { pos, col: o.col, idx: o.idx };
  return (o.s[0] * o.s[1] * o.s[2] < 0) ? flip(mesh) : mesh;
}

export function merge(meshes) {
  let np = 0, ni = 0;
  for (const m of meshes) { np += m.pos.length; ni += m.idx.length; }
  const pos = new Float32Array(np), col = new Float32Array(np), idx = new Uint32Array(ni);
  let p = 0, i = 0;
  for (const m of meshes) {
    pos.set(m.pos, p); col.set(m.col, p);
    for (let k = 0; k < m.idx.length; k++) idx[i + k] = m.idx[k] + p / 3;
    p += m.pos.length; i += m.idx.length;
  }
  return { pos, col, idx };
}

export function stats(mesh) {
  let area = 0, volume = 0;
  const { pos, idx } = mesh;
  const v = i => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
  for (let t = 0; t < idx.length; t += 3) {
    const a = v(idx[t]), b = v(idx[t + 1]), c = v(idx[t + 2]);
    area += len(cross(sub(b, a), sub(c, a))) / 2;
    volume += dot(a, cross(b, c)) / 6;
  }
  return { vertices: pos.length / 3, triangles: idx.length / 3, area, volume: Math.abs(volume), signedVolume: volume };
}

// Ray se pehla triangle (Moller-Trumbore). Ray local space mein.
export function raycast(mesh, o, d) {
  const { pos, idx } = mesh;
  let best = null;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const e1x = pos[b] - pos[a], e1y = pos[b + 1] - pos[a + 1], e1z = pos[b + 2] - pos[a + 2];
    const e2x = pos[c] - pos[a], e2y = pos[c + 1] - pos[a + 1], e2z = pos[c + 2] - pos[a + 2];
    const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-12) continue;
    const tx = o[0] - pos[a], ty = o[1] - pos[a + 1], tz = o[2] - pos[a + 2];
    const u = (tx * px + ty * py + tz * pz) / det;
    if (u < 0 || u > 1) continue;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    const v = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
    if (v < 0 || u + v > 1) continue;
    const dist = (e2x * qx + e2y * qy + e2z * qz) / det;
    if (dist > 0 && (!best || dist < best.dist)) best = { dist, tri: t / 3, point: [o[0] + d[0] * dist, o[1] + d[1] * dist, o[2] + d[2] * dist] };
  }
  return best;
}

// Brush: mode = erase | smooth | pull | push | paint. `ctx` ek stroke ke liye banta hai.
export function brush(mesh, ctx, center, radius, mode, strength, color) {
  const { pos } = mesh;
  const falloff = v => {
    const d = Math.hypot(pos[v * 3] - center[0], pos[v * 3 + 1] - center[1], pos[v * 3 + 2] - center[2]);
    if (d >= radius) return 0;
    const x = 1 - (d / radius) ** 2;
    return x * x;
  };
  if (mode === 'erase') return filterTriangles(mesh, c => Math.hypot(c[0] - center[0], c[1] - center[1], c[2] - center[2]) > radius);
  const n = pos.length / 3;
  if (mode === 'paint') {
    for (let v = 0; v < n; v++) {
      const w = Math.min(1, falloff(v) * strength * 2.5);
      if (w) for (let k = 0; k < 3; k++) mesh.col[v * 3 + k] += (color[k] - mesh.col[v * 3 + k]) * w;
    }
  } else if (mode === 'smooth') {
    ctx.adj ||= neighbours(n, mesh.idx);
    mesh.pos.set(relax(pos, ctx.adj, 0.6 * strength, falloff));
  } else {
    const nr = normals(pos, mesh.idx), dir = mode === 'pull' ? 1 : -1;
    let ax = 0, ay = 0, az = 0;
    const hit = [];
    for (let v = 0; v < n; v++) {
      const w = falloff(v);
      if (!w) continue;
      hit.push([v, w]);
      ax += nr[v * 3] * w; ay += nr[v * 3 + 1] * w; az += nr[v * 3 + 2] * w;
    }
    const l = Math.hypot(ax, ay, az) || 1, amt = dir * strength * radius * 0.15;
    for (const [v, w] of hit) {
      pos[v * 3] += ax / l * amt * w; pos[v * 3 + 1] += ay / l * amt * w; pos[v * 3 + 2] += az / l * amt * w;
    }
  }
  return mesh;
}

// ---- Primitive shapes ----
export function primitive(type, color = [0.55, 0.62, 0.95]) {
  const pos = [], idx = [];
  const grid = (nu, nv, fn) => {
    const base = pos.length / 3;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) pos.push(...fn(i / nu, j / nv));
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = base + j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
      idx.push(a, b, d, a, d, c);
    }
  };
  const h = 0.15, TAU = Math.PI * 2;
  if (type === 'cube') {
    const faces = [[[h, -h, h], [0, 0, -1], [0, 1, 0]], [[-h, -h, -h], [0, 0, 1], [0, 1, 0]], [[-h, h, h], [1, 0, 0], [0, 0, -1]],
      [[-h, -h, -h], [1, 0, 0], [0, 0, 1]], [[-h, -h, h], [1, 0, 0], [0, 1, 0]], [[h, -h, -h], [-1, 0, 0], [0, 1, 0]]];
    for (const [o, u, v] of faces) grid(12, 12, (s, t) => [0, 1, 2].map(k => o[k] + (u[k] * s + v[k] * t) * 2 * h));
  } else if (type === 'sphere') {
    grid(48, 32, (s, t) => { const a = s * TAU, b = (t - 0.5) * Math.PI; return [h * Math.cos(b) * Math.sin(a), h * Math.sin(b), h * Math.cos(b) * Math.cos(a)]; });
  } else if (type === 'cylinder') {
    grid(48, 16, (s, t) => [h * Math.sin(s * TAU), (t - 0.5) * 2 * h, h * Math.cos(s * TAU)]);
    grid(48, 8, (s, t) => [h * t * Math.sin(s * TAU), h, h * t * Math.cos(s * TAU)]);
    grid(48, 8, (s, t) => [h * (1 - t) * Math.sin(s * TAU), -h, h * (1 - t) * Math.cos(s * TAU)]);
  } else if (type === 'cone') {
    grid(48, 16, (s, t) => [h * (1 - t) * Math.sin(s * TAU), (t - 0.5) * 2 * h, h * (1 - t) * Math.cos(s * TAU)]);
    grid(48, 8, (s, t) => [h * (1 - t) * Math.sin(s * TAU), -h, h * (1 - t) * Math.cos(s * TAU)]);
  } else { // plane
    grid(24, 24, (s, t) => [(s - 0.5) * 4 * h, 0, (0.5 - t) * 4 * h]);
  }
  // caps ulte na hon
  if (type === 'cylinder' || type === 'cone') orientOutward(pos, idx);
  const col = new Float32Array(pos.length);
  for (let i = 0; i < col.length; i++) col[i] = color[i % 3];
  return weld({ pos: Float32Array.from(pos), col, idx: Uint32Array.from(idx) });
}

// Convex shape ke liye: har triangle ka muh bahar ki taraf
function orientOutward(pos, idx) {
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map(k => pos.slice(idx[t + k] * 3, idx[t + k] * 3 + 3));
    const n = cross(sub(b, a), sub(c, a));
    if (dot(n, [a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]]) < 0) [idx[t + 1], idx[t + 2]] = [idx[t + 2], idx[t + 1]];
  }
}
