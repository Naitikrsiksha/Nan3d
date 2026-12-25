// Demo scan: bina camera ke ek nakli table-top scene ko "scan" karta hai,
// bilkul usi pipeline se jo asli camera use karta hai.
import { Volume, integrateFrame } from './tsdf.js';
import { lookAt, perspective, invert, norm } from './math.js';

function sdf(p) {
  const [x, y, z] = p;
  const sphere = Math.hypot(x - 0.17, y - 0.11, z - 0.02) - 0.11;
  const q = [Math.abs(x + 0.15) - 0.09, Math.abs(y - 0.12) - 0.12, Math.abs(z) - 0.09];
  const box = Math.hypot(Math.max(q[0], 0), Math.max(q[1], 0), Math.max(q[2], 0)) + Math.min(Math.max(...q), 0);
  const torus = Math.hypot(Math.hypot(x - 0.02, z - 0.2) - 0.07, y - 0.025) - 0.025;
  const table = Math.max(y, -y - 0.03, Math.hypot(x, z) - 0.42);
  return Math.min(sphere, box, torus, table);
}

function colorOf([x, y, z]) {
  if (y < 0.006) return (Math.floor(x * 14 + 100) + Math.floor(z * 14 + 100)) % 2 ? [196, 170, 132] : [172, 146, 110];
  if (x > 0.05 && Math.hypot(x - 0.17, y - 0.11, z - 0.02) < 0.13) return y > 0.13 ? [235, 90, 90] : [240, 170, 60];
  if (x < -0.04) return [70, 130, 230];
  return [70, 200, 150];
}

function march(o, d) {
  let t = 0.05;
  for (let i = 0; i < 90 && t < 2; i++) {
    const p = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
    const s = sdf(p);
    if (s < 0.0008) return { t, p };
    t += s;
  }
  return null;
}

export async function demoScan(onProgress = () => {}, views = 20) {
  const volume = new Volume(0.008);
  const proj = perspective(55 * Math.PI / 180, 3 / 4, 0.05, 10);
  for (let v = 0; v < views; v++) {
    const a = v / views * Math.PI * 2, high = v % 2 ? 0.55 : 0.32;
    const view = lookAt([Math.sin(a) * 0.65, high, Math.cos(a) * 0.65], [0, 0.07, 0]);
    const world = invert(view);
    const eye = [world[12], world[13], world[14]];
    let last = null;
    const depthAt = (x, y) => {
      const vx = (2 * x - 1) / proj[0], vy = (1 - 2 * y) / proj[5];
      const d = norm([
        world[0] * vx + world[4] * vy - world[8],
        world[1] * vx + world[5] * vy - world[9],
        world[2] * vx + world[6] * vy - world[10]]);
      const hit = march(eye, d);
      if (!hit) return 0;
      // view-space z depth
      return hit.t / Math.hypot(vx, vy, 1);
    };
    const colorAt = (x, y) => {
      const d = depthAt(x, y);
      const vx = d * (2 * x - 1) / proj[0], vy = d * (1 - 2 * y) / proj[5];
      last = [0, 1, 2].map(k => world[k] * vx + world[4 + k] * vy - world[8 + k] * d + world[12 + k]);
      return colorOf(last);
    };
    integrateFrame(volume, { depthAt, colorAt, proj, world, cols: 96, rows: 128, maxDepth: 2 });
    onProgress((v + 1) / views);
    await new Promise(r => setTimeout(r, 0));
  }
  return volume;
}
