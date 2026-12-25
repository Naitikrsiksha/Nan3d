// Nan3d - live camera scan (WebXR immersive-ar + depth sensing)
import { Volume, integrateFrame } from './tsdf.js';
import { multiply } from './math.js';
import { boxLines } from './render.js';

export const PRESETS = {
  object: { label: 'Chhota object', voxel: 0.008, radius: 0.35, maxDepth: 1.6 },
  big: { label: 'Bada object', voxel: 0.02, radius: 1.2, maxDepth: 3 },
  room: { label: 'Poora room', voxel: 0.04, radius: 0, maxDepth: 4.5 }
};

export async function scanSupport() {
  if (!window.isSecureContext) return 'Camera scan ke liye app ko https ya localhost par kholo.';
  if (!navigator.xr) return 'Is browser mein WebXR nahi hai. Android phone par Chrome use karo.';
  if (!(await navigator.xr.isSessionSupported('immersive-ar').catch(() => false)))
    return 'Is device par AR nahi chalta. ARCore wala Android phone chahiye.';
  return null;
}

// camera texture ko chhoti image mein padhne wala helper
function colorReader(gl) {
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const p = gl.createProgram();
  gl.attachShader(p, sh(gl.VERTEX_SHADER, `#version 300 es
out vec2 uv; void main(){ uv = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0; gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0); }`));
  gl.attachShader(p, sh(gl.FRAGMENT_SHADER, `#version 300 es
precision mediump float; in vec2 uv; uniform sampler2D t; out vec4 c; void main(){ c = texture(t, uv); }`));
  gl.linkProgram(p);
  const W = 120, H = 200, tex = gl.createTexture(), fbo = gl.createFramebuffer(), vao = gl.createVertexArray();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  const pixels = new Uint8Array(W * H * 4);
  return texture => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, W, H);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return (x, y) => {
      const px = Math.min(W - 1, Math.floor(x * W)), py = Math.min(H - 1, Math.floor((1 - y) * H));
      const i = (py * W + px) * 4;
      return [pixels[i], pixels[i + 1], pixels[i + 2]];
    };
  };
}

export async function startScan({ renderer, overlay, preset, onStatus, onEnd }) {
  const cfg = PRESETS[preset];
  const gl = renderer.gl;
  const session = await navigator.xr.requestSession('immersive-ar', {
    requiredFeatures: ['local', 'depth-sensing'],
    optionalFeatures: ['dom-overlay', 'camera-access'],
    domOverlay: { root: overlay },
    depthSensing: { usagePreference: ['cpu-optimized'], dataFormatPreference: ['luminance-alpha', 'float32'] }
  });

  let volume, refSpace, binding = null, readColor = null, paused = false, lastIntegrate = 0, depthSeen = false, frames = 0, cancelled = false, box = null, started = performance.now();
  const cache = new Map(), buffers = new Map();

  const reset = () => {
    volume = new Volume(cfg.voxel);
    for (const b of buffers.values()) renderer.dispose(b);
    buffers.clear(); cache.clear();
    renderer.dispose(box); box = null;
  };
  reset();

  session.addEventListener('end', () => {
    for (const b of buffers.values()) renderer.dispose(b);
    renderer.dispose(box);
    onEnd(cancelled ? null : volume);
  });

  try {
    await gl.makeXRCompatible();
    session.updateRenderState({ baseLayer: new XRWebGLLayer(session, gl) });
    refSpace = await session.requestReferenceSpace('local');
    try { binding = new XRWebGLBinding(session, gl); readColor = colorReader(gl); } catch { binding = null; }
  } catch (e) {
    cancelled = true;
    session.end();
    throw e;
  }

  function onFrame(time, frame) {
    session.requestAnimationFrame(onFrame);
    const pose = frame.getViewerPose(refSpace);
    if (!pose) return onStatus({ hint: 'Phone ko dheere-dheere hilao...' });
    const layer = session.renderState.baseLayer;
    for (const view of pose.views) {
      const depth = frame.getDepthInformation?.(view);
      const world = view.transform.matrix;
      if (depth) depthSeen = true;

      // Object mode: screen ke beech wali jagah ko target banao
      if (depth && cfg.radius && !volume.bounds && time - started > 800) {
        const d = depth.getDepthInMeters(0.5, 0.5), P = view.projectionMatrix;
        if (d > 0.15 && d < cfg.maxDepth) {
          const v = [d * P[8] / P[0], d * P[9] / P[5], -d];
          const center = [0, 1, 2].map(k => world[k] * v[0] + world[4 + k] * v[1] + world[8 + k] * v[2] + world[12 + k]);
          volume.bounds = { center, radius: cfg.radius };
          box = renderer.lines(boxLines(center.map(c => c - cfg.radius * 0.7), center.map(c => c + cfg.radius * 0.7)), [0.3, 0.9, 1]);
        }
      }

      if (depth && !paused && time - lastIntegrate > 140 && (!cfg.radius || volume.bounds)) {
        lastIntegrate = time;
        let colorAt = null;
        if (binding && view.camera) {
          try { colorAt = readColor(binding.getCameraImage(view.camera)); } catch { binding = null; }
        }
        integrateFrame(volume, {
          depthAt: (x, y) => depth.getDepthInMeters(x, y),
          colorAt: colorAt || (() => [180, 185, 200]),
          proj: view.projectionMatrix, world, maxDepth: cfg.maxDepth
        });
        frames++;
      }

      // live mesh banao
      volume.updateLive(cache, 8);
      let tris = 0;
      for (const [key, m] of cache) {
        let b = buffers.get(key);
        if (!b || b.mesh !== m) {
          b = renderer.buffer(m.pos, m.col, new Float32Array(m.pos.length), m.idx, b);
          b.mesh = m;
          buffers.set(key, b);
        }
        tris += m.idx.length / 3;
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      renderer.begin(multiply(view.projectionMatrix, view.transform.inverse.matrix), layer.getViewport(view), null);
      for (const b of buffers.values()) renderer.draw(b, { lit: false, alpha: 0.6, tint: [0.2, 0.85, 1], tintAmt: 0.35 });
      if (box) renderer.draw(box, { mode: gl.LINES, lit: false });

      let hint = 'Object ke chaaron taraf dheere ghoomo';
      if (!depthSeen) hint = 'Depth mil rahi hai... phone ko side-to-side hilao';
      else if (cfg.radius && !volume.bounds) hint = 'Object ko screen ke beech mein rakho';
      else if (volume.full) hint = 'Memory full. "Done" dabao';
      else if (paused) hint = 'Ruka hua hai';
      else if (!binding || !view.camera) hint += ' (color band hai)';
      onStatus({ hint, triangles: tris, frames });
    }
  }
  session.requestAnimationFrame(onFrame);

  return {
    pause: () => (paused = !paused),
    reset: () => { reset(); frames = 0; started = performance.now(); },
    finish: () => session.end(),
    cancel: () => { cancelled = true; session.end(); }
  };
}
