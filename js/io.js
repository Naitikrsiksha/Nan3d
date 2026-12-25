// Nan3d - export / import: GLB, OBJ, PLY, STL aur .nan3d project
import { merge, bake, weld, makeObject } from './mesh.js';
import { compose, multiply, identity, transformPoint } from './math.js';

const enc = new TextEncoder(), dec = new TextDecoder();
const toLinear = c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const toSrgb = c => c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
const safe = s => s.replace(/[^\p{L}\p{N} _.-]/gu, '').trim() || 'object';

export function exportOBJ(objects) {
  const lines = ['# Nan3d export (units: meter, vertex color: x y z r g b)'];
  let base = 1;
  for (const o of objects) {
    const m = bake(o);
    lines.push('o ' + safe(o.name).replace(/ /g, '_'));
    for (let i = 0; i < m.pos.length; i += 3)
      lines.push(`v ${m.pos[i].toFixed(5)} ${m.pos[i + 1].toFixed(5)} ${m.pos[i + 2].toFixed(5)} ${m.col[i].toFixed(3)} ${m.col[i + 1].toFixed(3)} ${m.col[i + 2].toFixed(3)}`);
    for (let t = 0; t < m.idx.length; t += 3) lines.push(`f ${m.idx[t] + base} ${m.idx[t + 1] + base} ${m.idx[t + 2] + base}`);
    base += m.pos.length / 3;
  }
  return enc.encode(lines.join('\n') + '\n');
}

export function exportPLY(objects) {
  const m = merge(objects.map(bake)), nv = m.pos.length / 3, nf = m.idx.length / 3;
  const head = enc.encode(`ply\nformat binary_little_endian 1.0\ncomment Nan3d\nelement vertex ${nv}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face ${nf}\nproperty list uchar int vertex_indices\nend_header\n`);
  const out = new Uint8Array(head.length + nv * 15 + nf * 13), dv = new DataView(out.buffer);
  out.set(head);
  let p = head.length;
  for (let v = 0; v < nv; v++) {
    for (let k = 0; k < 3; k++, p += 4) dv.setFloat32(p, m.pos[v * 3 + k], true);
    for (let k = 0; k < 3; k++) out[p++] = Math.round(Math.min(1, Math.max(0, m.col[v * 3 + k])) * 255);
  }
  for (let f = 0; f < nf; f++) {
    out[p++] = 3;
    for (let k = 0; k < 3; k++, p += 4) dv.setInt32(p, m.idx[f * 3 + k], true);
  }
  return out;
}

// STL 3D printing ke liye: millimeter, Z upar
export function exportSTL(objects) {
  const m = merge(objects.map(bake)), nf = m.idx.length / 3;
  const out = new Uint8Array(84 + nf * 50), dv = new DataView(out.buffer);
  out.set(enc.encode('Nan3d STL (mm, Z-up)'));
  dv.setUint32(80, nf, true);
  let p = 84;
  for (let f = 0; f < nf; f++) {
    const v = [0, 1, 2].map(k => { const i = m.idx[f * 3 + k] * 3; return [m.pos[i] * 1000, -m.pos[i + 2] * 1000, m.pos[i + 1] * 1000]; });
    const u = [0, 1, 2].map(k => v[1][k] - v[0][k]), w = [0, 1, 2].map(k => v[2][k] - v[0][k]);
    let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const l = Math.hypot(...n) || 1;
    n = n.map(x => x / l);
    for (const vec of [n, ...v]) for (const x of vec) { dv.setFloat32(p, x, true); p += 4; }
    p += 2;
  }
  return out;
}

export function exportGLB(objects) {
  const json = { asset: { version: '2.0', generator: 'Nan3d' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], accessors: [], bufferViews: [], buffers: [],
    materials: [{ name: 'scan', doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.9 } }] };
  const parts = [];
  let offset = 0;
  const push = (array, target, componentType, type, count, extra = {}) => {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    json.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target });
    json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType, type, count, ...extra });
    parts.push(bytes);
    offset += bytes.length;
    return json.accessors.length - 1;
  };
  for (const o of objects) {
    const m = bake(o);
    if (!m.idx.length) continue;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < m.pos.length; i++) { const k = i % 3; min[k] = Math.min(min[k], m.pos[i]); max[k] = Math.max(max[k], m.pos[i]); }
    const col = Float32Array.from(m.col, toLinear);
    const POSITION = push(m.pos, 34962, 5126, 'VEC3', m.pos.length / 3, { min, max });
    const COLOR_0 = push(col, 34962, 5126, 'VEC3', col.length / 3);
    const indices = push(m.idx, 34963, 5125, 'SCALAR', m.idx.length);
    json.meshes.push({ name: o.name, primitives: [{ attributes: { POSITION, COLOR_0 }, indices, material: 0 }] });
    json.nodes.push({ name: o.name, mesh: json.meshes.length - 1 });
    json.scenes[0].nodes.push(json.nodes.length - 1);
  }
  json.buffers.push({ byteLength: offset });
  let text = JSON.stringify(json);
  while (enc.encode(text).length % 4) text += ' ';
  const jb = enc.encode(text);
  const out = new Uint8Array(12 + 8 + jb.length + 8 + offset), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, jb.length, true); dv.setUint32(16, 0x4e4f534a, true); out.set(jb, 20);
  let p = 20 + jb.length;
  dv.setUint32(p, offset, true); dv.setUint32(p + 4, 0x004e4942, true); p += 8;
  for (const b of parts) { out.set(b, p); p += b.length; }
  return out;
}

const grey = n => new Float32Array(n).fill(0.7);

function importOBJ(bytes) {
  const pos = [], col = [], idx = [];
  for (const line of dec.decode(bytes).split('\n')) {
    const a = line.trim().split(/\s+/);
    if (a[0] === 'v') {
      pos.push(+a[1], +a[2], +a[3]);
      col.push(...(a.length >= 7 ? [+a[4], +a[5], +a[6]] : [0.7, 0.7, 0.7]));
    } else if (a[0] === 'f') {
      const f = a.slice(1).map(s => { const n = parseInt(s, 10); return n < 0 ? pos.length / 3 + n : n - 1; });
      for (let i = 1; i + 1 < f.length; i++) idx.push(f[0], f[i], f[i + 1]);
    }
  }
  return { pos: Float32Array.from(pos), col: Float32Array.from(col), idx: Uint32Array.from(idx) };
}

function importSTL(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pos = [];
  const binary = bytes.length >= 84 && 84 + dv.getUint32(80, true) * 50 === bytes.length;
  if (binary) {
    for (let f = 0, n = dv.getUint32(80, true); f < n; f++)
      for (let v = 0; v < 3; v++) {
        const p = 84 + f * 50 + 12 + v * 12;
        pos.push(dv.getFloat32(p, true), dv.getFloat32(p + 4, true), dv.getFloat32(p + 8, true));
      }
  } else {
    for (const m of dec.decode(bytes).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) pos.push(+m[1], +m[2], +m[3]);
  }
  // mm Z-up -> meter Y-up
  const out = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) { out[i] = pos[i] / 1000; out[i + 1] = pos[i + 2] / 1000; out[i + 2] = -pos[i + 1] / 1000; }
  return weld({ pos: out, col: grey(out.length), idx: Uint32Array.from({ length: out.length / 3 }, (_, i) => i) }, 1e-6);
}

function importPLY(bytes) {
  const head = dec.decode(bytes.subarray(0, 4000));
  const end = head.indexOf('end_header');
  if (end < 0) throw new Error('PLY header nahi mila');
  let start = head.indexOf('\n', end) + 1;
  const elements = [];
  for (const line of head.slice(0, end).split('\n')) {
    const a = line.trim().split(/\s+/);
    if (a[0] === 'element') elements.push({ name: a[1], count: +a[2], props: [] });
    if (a[0] === 'property') elements.at(-1).props.push(a[1] === 'list' ? { list: true, count: a[2], type: a[3], name: a[4] } : { type: a[1], name: a[2] });
  }
  const ascii = /format ascii/.test(head);
  if (!ascii && !/binary_little_endian/.test(head)) throw new Error('Ye PLY format support nahi hai');
  const size = { char: 1, uchar: 1, int8: 1, uint8: 1, short: 2, ushort: 2, int16: 2, uint16: 2, int: 4, uint: 4, int32: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 };
  const getter = { char: 'getInt8', int8: 'getInt8', uchar: 'getUint8', uint8: 'getUint8', short: 'getInt16', int16: 'getInt16', ushort: 'getUint16', uint16: 'getUint16', int: 'getInt32', int32: 'getInt32', uint: 'getUint32', uint32: 'getUint32', float: 'getFloat32', float32: 'getFloat32', double: 'getFloat64', float64: 'getFloat64' };
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const words = ascii ? dec.decode(bytes.subarray(start)).split(/\s+/).filter(Boolean) : null;
  let w = 0;
  const read = type => {
    if (ascii) return +words[w++];
    const v = dv[getter[type]](start, true);
    start += size[type];
    return v;
  };
  const pos = [], col = [], idx = [];
  for (const el of elements) for (let i = 0; i < el.count; i++) {
    const row = {};
    for (const p of el.props) {
      if (p.list) { const n = read(p.count); row[p.name] = Array.from({ length: n }, () => read(p.type)); }
      else row[p.name] = read(p.type);
    }
    if (el.name === 'vertex') {
      pos.push(row.x, row.y, row.z);
      col.push(...(row.red === undefined ? [0.7, 0.7, 0.7] : [row.red / 255, row.green / 255, row.blue / 255]));
    } else if (el.name === 'face') {
      const f = row.vertex_indices || row.vertex_index;
      for (let k = 1; k + 1 < f.length; k++) idx.push(f[0], f[k], f[k + 1]);
    }
  }
  return { pos: Float32Array.from(pos), col: Float32Array.from(col), idx: Uint32Array.from(idx) };
}

// GLB: geometry aur vertex/material color. Texture images nahi padhte.
function importGLB(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('Ye GLB file nahi hai');
  const jl = dv.getUint32(12, true);
  const json = JSON.parse(dec.decode(bytes.subarray(20, 20 + jl)));
  if (json.extensionsRequired?.length) throw new Error('Compressed GLB support nahi hai');
  const bin = 28 + jl;
  const read = i => {
    const a = json.accessors[i], bv = json.bufferViews[a.bufferView];
    const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
    const [size, get, max] = { 5121: [1, 'getUint8', 255], 5123: [2, 'getUint16', 65535], 5125: [4, 'getUint32', 1], 5126: [4, 'getFloat32', 1] }[a.componentType];
    const stride = bv.byteStride || size * comps, base = bin + (bv.byteOffset || 0) + (a.byteOffset || 0);
    const out = new Array(a.count * comps);
    for (let n = 0; n < a.count; n++) for (let k = 0; k < comps; k++) {
      const v = dv[get](base + n * stride + k * size, true);
      out[n * comps + k] = a.normalized ? v / max : v;
    }
    return { data: out, comps, count: a.count };
  };
  const meshes = [];
  const walk = (ni, parent) => {
    const n = json.nodes[ni];
    let local;
    if (n.matrix) local = Float32Array.from(n.matrix);
    else {
      const [x, y, z, w] = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1], t = n.translation || [0, 0, 0];
      local = Float32Array.from([
        (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
        2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
        2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
        t[0], t[1], t[2], 1]);
    }
    const world = multiply(parent, local);
    if (n.mesh !== undefined) for (const prim of json.meshes[n.mesh].primitives) {
      if ((prim.mode ?? 4) !== 4) continue;
      const P = read(prim.attributes.POSITION);
      const pos = new Float32Array(P.data.length);
      for (let i = 0; i < pos.length; i += 3) pos.set(transformPoint(world, [P.data[i], P.data[i + 1], P.data[i + 2]]), i);
      const factor = json.materials?.[prim.material]?.pbrMetallicRoughness?.baseColorFactor || [1, 1, 1];
      const C = prim.attributes.COLOR_0 !== undefined ? read(prim.attributes.COLOR_0) : null;
      const col = new Float32Array(pos.length);
      for (let v = 0; v < P.count; v++) for (let k = 0; k < 3; k++) col[v * 3 + k] = toSrgb((C ? C.data[v * C.comps + k] : 1) * factor[k]) * (C ? 1 : 0.95);
      const idx = prim.indices !== undefined ? Uint32Array.from(read(prim.indices).data) : Uint32Array.from({ length: P.count }, (_, i) => i);
      meshes.push({ pos, col, idx });
    }
    for (const c of n.children || []) walk(c, world);
  };
  for (const n of json.scenes[json.scene || 0].nodes) walk(n, identity());
  return merge(meshes);
}

export function importModel(name, bytes) {
  const ext = name.split('.').pop().toLowerCase();
  const fn = { obj: importOBJ, stl: importSTL, ply: importPLY, glb: importGLB }[ext];
  if (!fn) throw new Error('Sirf GLB, OBJ, PLY, STL aur .nan3d chalte hain');
  const mesh = fn(bytes);
  if (!mesh.idx.length) throw new Error('File mein koi triangle nahi mila');
  return makeObject(name.replace(/\.[^.]+$/, ''), mesh);
}

const b64 = a => {
  const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s, Type) => new Type(Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer);

export function saveProject(objects) {
  return enc.encode(JSON.stringify({ app: 'Nan3d', version: 1, objects: objects.map(o => ({ ...o, pos: b64(o.pos), col: b64(o.col), idx: b64(o.idx) })) }));
}

export function loadProject(bytes) {
  const data = JSON.parse(dec.decode(bytes));
  if (data.app !== 'Nan3d') throw new Error('Ye Nan3d project nahi hai');
  return data.objects.map(o => ({ ...makeObject(o.name, { pos: unb64(o.pos, Float32Array), col: unb64(o.col, Float32Array), idx: unb64(o.idx, Uint32Array) }), t: o.t, r: o.r, s: o.s, visible: o.visible }));
}
