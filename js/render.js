// Nan3d - WebGL2 renderer
import { normals } from './mesh.js';
import { identity } from './math.js';

const VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aCol; layout(location=2) in vec3 aNor;
uniform mat4 uVP, uModel; uniform float uPoint;
out vec3 vCol, vNor, vWorld;
void main(){
  vec4 w = uModel * vec4(aPos,1.0);
  vWorld = w.xyz; vCol = aCol;
  vNor = transpose(inverse(mat3(uModel))) * aNor;
  gl_Position = uVP * w; gl_PointSize = uPoint;
}`;
const FS = `#version 300 es
precision highp float;
in vec3 vCol, vNor, vWorld;
uniform float uLit, uFlat, uAlpha; uniform vec3 uTint; uniform float uTintAmt;
out vec4 frag;
void main(){
  vec3 c = vCol;
  if (uLit > 0.5) {
    vec3 n = uFlat > 0.5 ? normalize(cross(dFdx(vWorld), dFdy(vWorld))) : normalize(vNor) * (gl_FrontFacing ? 1.0 : -1.0);
    float hemi = 0.5 + 0.5 * n.y;
    float sun = max(dot(n, normalize(vec3(0.4,0.8,0.5))), 0.0);
    c *= 0.42 + 0.35 * hemi + 0.35 * sun;
  }
  c = mix(c, uTint, uTintAmt);
  frag = vec4(c * uAlpha, uAlpha);
}`;

export class Renderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true, alpha: true, xrCompatible: false });
    if (!gl) throw new Error('Is phone/browser mein WebGL2 nahi hai');
    this.gl = gl;
    this.canvas = canvas;
    const make = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, make(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, make(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    this.program = p;
    this.u = {};
    for (const n of ['uVP', 'uModel', 'uPoint', 'uLit', 'uFlat', 'uAlpha', 'uTint', 'uTintAmt']) this.u[n] = gl.getUniformLocation(p, n);
    this.cache = new WeakMap();
    this.grid = this.lines(gridLines(), [0.25, 0.28, 0.4]);
  }

  buffer(pos, col, nor, idx, old) {
    const gl = this.gl;
    const b = old || { vao: gl.createVertexArray(), vbo: [gl.createBuffer(), gl.createBuffer(), gl.createBuffer()], ibo: gl.createBuffer() };
    gl.bindVertexArray(b.vao);
    [pos, col, nor].forEach((data, i) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, b.vbo[i]);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 0, 0);
    });
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.DYNAMIC_DRAW);
    b.count = idx.length;
    gl.bindVertexArray(null);
    return b;
  }

  dispose(b) {
    if (!b) return;
    const gl = this.gl;
    gl.deleteVertexArray(b.vao);
    b.vbo.forEach(v => gl.deleteBuffer(v));
    gl.deleteBuffer(b.ibo);
  }

  // Har mesh ka GPU buffer, sirf badalne par dobara banta hai
  meshBuffer(o) {
    let e = this.cache.get(o);
    if (!e || e.pos !== o.pos || e.col !== o.col || e.idx !== o.idx || e.ver !== o.ver) {
      const b = this.buffer(o.pos, o.col, normals(o.pos, o.idx), o.idx, e?.b);
      e = { b, pos: o.pos, col: o.col, idx: o.idx, ver: o.ver, wire: null };
      this.cache.set(o, e);
    }
    return e;
  }

  lines(points, color) {
    const pos = Float32Array.from(points), col = new Float32Array(pos.length);
    for (let i = 0; i < col.length; i++) col[i] = color[i % 3];
    return this.buffer(pos, col, new Float32Array(pos.length), Uint32Array.from({ length: pos.length / 3 }, (_, i) => i));
  }

  begin(vp, viewport, clear = [0.043, 0.051, 0.09, 1]) {
    const gl = this.gl;
    gl.viewport(viewport.x, viewport.y, viewport.width, viewport.height);
    if (clear) { gl.clearColor(...clear); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); }
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(this.program);
    gl.uniformMatrix4fv(this.u.uVP, false, vp);
  }

  draw(b, { model = identity(), mode = this.gl.TRIANGLES, lit = true, flat = false, alpha = 1, tint = [0, 0, 0], tintAmt = 0, point = 3, onTop = false } = {}) {
    if (!b.count) return;
    const gl = this.gl, u = this.u;
    gl.uniformMatrix4fv(u.uModel, false, model);
    gl.uniform1f(u.uLit, lit ? 1 : 0);
    gl.uniform1f(u.uFlat, flat ? 1 : 0);
    gl.uniform1f(u.uAlpha, alpha);
    gl.uniform3fv(u.uTint, tint);
    gl.uniform1f(u.uTintAmt, tintAmt);
    gl.uniform1f(u.uPoint, point);
    if (alpha < 1) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); } else gl.disable(gl.BLEND);
    if (onTop) gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(b.vao);
    gl.drawElements(mode, b.count, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
    if (onTop) gl.enable(gl.DEPTH_TEST);
  }

  drawObject(o, model, { view = 'solid', selected = false, alpha = 1 } = {}) {
    const gl = this.gl, e = this.meshBuffer(o);
    const style = { model, alpha, tint: [0.35, 0.55, 1], tintAmt: selected ? 0.12 : 0, flat: view === 'flat' };
    if (view === 'points') return this.draw(e.b, { ...style, mode: gl.POINTS });
    if (view === 'wire') {
      if (!e.wire) {
        const l = new Uint32Array(o.idx.length * 2);
        for (let t = 0, p = 0; t < o.idx.length; t += 3) for (let k = 0; k < 3; k++) { l[p++] = o.idx[t + k]; l[p++] = o.idx[t + (k + 1) % 3]; }
        e.wire = this.buffer(o.pos, o.col, new Float32Array(o.pos.length), l);
      }
      return this.draw(e.wire, { ...style, mode: gl.LINES, lit: false });
    }
    this.draw(e.b, style);
  }
}

function gridLines() {
  const out = [];
  for (let i = -10; i <= 10; i++) {
    const x = i / 10;
    out.push(x, 0, -1, x, 0, 1, -1, 0, x, 1, 0, x);
  }
  return out;
}

export function boxLines(min, max) {
  const out = [], c = i => [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]];
  for (let i = 0; i < 8; i++) for (const b of [1, 2, 4]) if (!(i & b)) out.push(...c(i), ...c(i | b));
  return out;
}
