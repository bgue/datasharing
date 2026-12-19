import { IfcViewerAPI } from "web-ifc-viewer";
import { Color, Box3, Vector3 } from "three";
import { now, heapMB, orbit, orbitPose, nextFrame } from "./bench-common.js";

window.runBench = async ({ ifcUrl, frames, closeFrames = 0 }) => {
  const container = document.getElementById("c");
  const viewer = new IfcViewerAPI({ container, backgroundColor: new Color(0xffffff) });
  await viewer.IFC.setWasmPath("../legacy/node_modules/web-ifc/");
  const r = { viewer: "web-ifc-viewer 1.0.218 (web-ifc 0.0.39, three r135)" };
  const t0 = now();
  const model = await viewer.IFC.loadIfcUrl(ifcUrl, false);
  r.loadMs = Math.round(now() - t0);
  const renderer = viewer.context.getRenderer();
  const camera = viewer.context.getCamera();
  const scene = viewer.context.getScene();
  viewer.context.ifcCamera.cameraControls.enabled = false;
  const box = new Box3().setFromObject(model);
  const center = box.getCenter(new Vector3());
  const radius = box.getSize(new Vector3()).length() * 0.8;
  camera.far = radius * 10; camera.updateProjectionMatrix();
  orbitPose(0, frames, center, radius, camera);
  renderer.render(scene, camera);
  await nextFrame();
  r.firstFrameMs = Math.round(now() - t0);
  r.heapAfterLoadMB = heapMB();
  r.drawCalls = renderer.info.render.calls;
  r.triangles = renderer.info.render.triangles;
  r.geometries = renderer.info.memory.geometries;
  // Stop the viewer's own render loop from double rendering during orbit.
  viewer.context.renderer.blocked = true;
  Object.assign(r, await orbit(frames, (i) => { orbitPose(i, frames, center, radius, camera); renderer.render(scene, camera); }));
  if (closeFrames) {
    // Close-up orbit inside the model (radius 8% of the diagonal): where LOD/culling should matter.
    const close = await orbit(closeFrames, (i) => { orbitPose(i, closeFrames, center, radius * 0.08, camera); renderer.render(scene, camera); });
    r.closeFps = close.fps; r.closeP95FrameMs = close.p95FrameMs;
    r.closeTriangles = renderer.info.render.triangles; r.closeDrawCalls = renderer.info.render.calls;
  }
  r.heapEndMB = heapMB();
  return r;
};
