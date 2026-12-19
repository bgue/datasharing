// Shared measurement helpers (no three import: each viewer passes its own objects).
export const now = () => performance.now();
export function heapMB() {
  return performance.memory ? Math.round(performance.memory.usedJSHeapSize / 2 ** 20) : null;
}
export function nextFrame() { return new Promise((r) => requestAnimationFrame(() => r())); }

// Orbit the camera around the model centre for `frames` frames and report frame-time stats.
// `step(i)` positions the camera and renders; may return a promise (fragments update).
export async function orbit(frames, step) {
  const times = [];
  let last = now();
  for (let i = 0; i < frames; i++) {
    await step(i);
    await nextFrame();
    const t = now();
    times.push(t - last);
    last = t;
  }
  times.sort((a, b) => a - b);
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  return {
    avgFrameMs: +avg.toFixed(1),
    p50FrameMs: +times[Math.floor(times.length * 0.5)].toFixed(1),
    p95FrameMs: +times[Math.floor(times.length * 0.95)].toFixed(1),
    fps: +(1000 / avg).toFixed(1),
  };
}

export function orbitPose(i, frames, center, radius, camera) {
  const a = (i / frames) * Math.PI * 2;
  camera.position.set(center.x + radius * Math.cos(a), center.y + radius * 0.6, center.z + radius * Math.sin(a));
  camera.lookAt(center.x, center.y, center.z);
  camera.updateMatrixWorld();
}
