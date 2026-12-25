// Nan3d - TSDF fusion: depth frames ko jod kar smooth 3D surface banata hai.
const N = 16, N3 = N * N * N;
const ckey = (x, y, z) => ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512);

export class Volume {
  constructor(voxel = 0.02) {
    this.voxel = voxel;
    this.trunc = Math.max(voxel * 3, 0.025);
    this.chunks = new Map();
    this.dirty = new Set();
    this.bounds = null; // {center:[x,y,z], radius} - object mode
    this.maxChunks = 2500; // lagbhag 110 MB
    this.full = false;
  }

  chunk(x, y, z, create) {
    const key = ckey(x, y, z);
    let c = this.chunks.get(key);
    if (!c && create) {
      if (this.chunks.size >= this.maxChunks) { this.full = true; return null; }
      c = { x, y, z, key, d: new Float32Array(N3), w: new Float32Array(N3), rgb: new Uint8ClampedArray(N3 * 3) };
      this.chunks.set(key, c);
    }
    return c;
  }

  // camera = world position, p = surface point (world), color = [0..255] ya null
  integrateRay(camera, p, color) {
    const b = this.bounds;
    if (b && Math.hypot(p[0] - b.center[0], p[1] - b.center[1], p[2] - b.center[2]) > b.radius) return;
    const vs = this.voxel, tr = this.trunc;
    let dx = p[0] - camera[0], dy = p[1] - camera[1], dz = p[2] - camera[2];
    const l = Math.hypot(dx, dy, dz);
    if (l < 1e-6) return;
    dx /= l; dy /= l; dz /= l;
    let lx, ly, lz;
    for (let t = -tr; t <= tr; t += vs * 0.9) {
      const ix = Math.round((p[0] + dx * t) / vs), iy = Math.round((p[1] + dy * t) / vs), iz = Math.round((p[2] + dz * t) / vs);
      if (ix === lx && iy === ly && iz === lz) continue;
      lx = ix; ly = iy; lz = iz;
      let sdf = (p[0] - ix * vs) * dx + (p[1] - iy * vs) * dy + (p[2] - iz * vs) * dz;
      if (sdf < -tr) continue;
      if (sdf > tr) sdf = tr;
      const cx = Math.floor(ix / N), cy = Math.floor(iy / N), cz = Math.floor(iz / N);
      const c = this.chunk(cx, cy, cz, true);
      if (!c) return;
      const i = (ix - cx * N) + N * ((iy - cy * N) + N * (iz - cz * N));
      const w = c.w[i];
      c.d[i] = (c.d[i] * w + sdf) / (w + 1);
      if (color && Math.abs(sdf) <= vs * 2) {
        const k = w ? 1 / Math.min(w + 1, 8) : 1;
        for (let n = 0; n < 3; n++) c.rgb[i * 3 + n] += (color[n] - c.rgb[i * 3 + n]) * k;
      }
      c.w[i] = Math.min(w + 1, 60);
      this.dirty.add(c.key);
    }
  }

  // Surface nets: ek chunk ke triangles. verts/index ko shared map se weld karta hai.
  meshChunk(c, out, map, minWeight = 1) {
    const vs = this.voxel;
    const bx = c.x * N, by = c.y * N, bz = c.z * N;
    const near = new Map();
    const sample = (x, y, z) => { // global voxel index
      const cx = Math.floor(x / N), cy = Math.floor(y / N), cz = Math.floor(z / N);
      const key = ckey(cx, cy, cz);
      let n = near.get(key);
      if (n === undefined) { n = this.chunks.get(key) || null; near.set(key, n); }
      if (!n) return null;
      const i = (x - cx * N) + N * ((y - cy * N) + N * (z - cz * N));
      return n.w[i] >= minWeight ? [n.d[i], n, i] : null;
    };
    const vertex = (x, y, z) => { // cell ka ek vertex
      const key = x + ',' + y + ',' + z;
      let v = map.get(key);
      if (v !== undefined) return v;
      const corner = [];
      for (let k = 0; k < 8; k++) corner.push(sample(x + (k & 1), y + ((k >> 1) & 1), z + ((k >> 2) & 1)));
      let px = 0, py = 0, pz = 0, r = 0, g = 0, b = 0, n = 0;
      for (let k = 0; k < 8; k++) for (let a = 1; a <= 4; a <<= 1) {
        if (k & a) continue;
        const s = corner[k], e = corner[k | a];
        if (!s || !e || (s[0] < 0) === (e[0] < 0)) continue;
        const t = s[0] / (s[0] - e[0]);
        px += (k & 1) + (a === 1 ? t : 0);
        py += ((k >> 1) & 1) + (a === 2 ? t : 0);
        pz += ((k >> 2) & 1) + (a === 4 ? t : 0);
        const from = Math.abs(s[0]) < Math.abs(e[0]) ? s : e;
        r += from[1].rgb[from[2] * 3]; g += from[1].rgb[from[2] * 3 + 1]; b += from[1].rgb[from[2] * 3 + 2];
        n++;
      }
      v = out.pos.length / 3;
      out.pos.push((x + px / n) * vs, (y + py / n) * vs, (z + pz / n) * vs);
      out.col.push(r / n / 255, g / n / 255, b / n / 255);
      map.set(key, v);
      return v;
    };
    for (let k = 0; k < N; k++) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const li = i + N * (j + N * k);
      if (c.w[li] < minWeight) continue;
      const d0 = c.d[li], p = [bx + i, by + j, bz + k];
      for (let a = 0; a < 3; a++) {
        const q = p.slice(); q[a]++;
        const s = sample(q[0], q[1], q[2]);
        if (!s || (s[0] < 0) === (d0 < 0)) continue;
        const u = (a + 1) % 3, w = (a + 2) % 3;
        const cell = (du, dw) => { const x = p.slice(); x[u] -= du; x[w] -= dw; return vertex(x[0], x[1], x[2]); };
        const A = cell(1, 1), B = cell(0, 1), C = cell(0, 0), D = cell(1, 0);
        if (d0 < 0) out.idx.push(A, B, C, A, C, D);
        else out.idx.push(A, C, B, A, D, C);
      }
    }
  }

  extract(minWeight = 1) {
    const out = { pos: [], col: [], idx: [] }, map = new Map();
    for (const c of this.chunks.values()) this.meshChunk(c, out, map, minWeight);
    return { pos: Float32Array.from(out.pos), col: Float32Array.from(out.col), idx: Uint32Array.from(out.idx) };
  }

  // Live preview: sirf badle hue chunks, thode-thode karke
  updateLive(cache, budgetMs = 12) {
    const start = performance.now();
    for (const key of this.dirty) {
      const c = this.chunks.get(key);
      const out = { pos: [], col: [], idx: [] };
      this.meshChunk(c, out, new Map());
      cache.set(key, { pos: Float32Array.from(out.pos), col: Float32Array.from(out.col), idx: Uint32Array.from(out.idx) });
      this.dirty.delete(key);
      if (performance.now() - start > budgetMs) break;
    }
  }
}

// Ek depth frame integrate karo.
// depthAt(x,y) -> meters (x,y: 0..1, top-left se), colorAt(x,y) -> [r,g,b] ya null
// proj = projection matrix, world = camera-to-world matrix
export function integrateFrame(volume, { depthAt, colorAt, proj, world, cols = 90, rows = 120, maxDepth = 4 }) {
  const camera = [world[12], world[13], world[14]];
  const depth = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) depth[j * cols + i] = depthAt((i + 0.5) / cols, (j + 0.5) / rows);
  let used = 0;
  for (let j = 1; j < rows - 1; j++) for (let i = 1; i < cols - 1; i++) {
    const d = depth[j * cols + i];
    if (!(d > 0.15 && d < maxDepth)) continue;
    // kinaron par "udte" points hatao
    const limit = d * 0.08;
    if (Math.abs(depth[j * cols + i - 1] - d) > limit || Math.abs(depth[j * cols + i + 1] - d) > limit ||
        Math.abs(depth[(j - 1) * cols + i] - d) > limit || Math.abs(depth[(j + 1) * cols + i] - d) > limit) continue;
    const x = (i + 0.5) / cols, y = (j + 0.5) / rows;
    const vx = d * (2 * x - 1 + proj[8]) / proj[0];
    const vy = d * (1 - 2 * y + proj[9]) / proj[5];
    const vz = -d;
    const p = [
      world[0] * vx + world[4] * vy + world[8] * vz + world[12],
      world[1] * vx + world[5] * vy + world[9] * vz + world[13],
      world[2] * vx + world[6] * vy + world[10] * vz + world[14]];
    volume.integrateRay(camera, p, colorAt ? colorAt(x, y) : null);
    used++;
  }
  return used;
}
