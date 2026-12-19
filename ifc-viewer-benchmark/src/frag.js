import * as THREE from "three";
import { FragmentsModels, IfcImporter, LodMode } from "@thatopen/fragments";
import { now, heapMB, orbit, orbitPose, nextFrame } from "./bench-common.js";

// mode "frag": load a pre-converted .frag (production path).
// mode "ifc":  convert IFC -> fragments in the browser, then load (first-open path).
window.runBench = async ({ ifcUrl, fragUrl, mode, lod, frames, closeFrames = 0 }) => {
  const r = { viewer: `@thatopen/fragments 3.6.2 (${mode === "ifc" ? "IFC→frag in browser" : "pre-converted .frag"}${lod === "full" ? ", LOD off: all geometry" : ""})` };
  const canvas = document.getElementById("cv");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  renderer.setClearColor(0xffffff);
  const scene = new THREE.Scene();
  scene.add(new THREE.AmbientLight(0xffffff, 1.5));
  const dl = new THREE.DirectionalLight(0xffffff, 2); dl.position.set(1, 2, 3); scene.add(dl);
  const camera = new THREE.PerspectiveCamera(45, canvas.clientWidth / canvas.clientHeight, 0.1, 1e5);
  const t0 = now();
  const fragments = new FragmentsModels("/modern/node_modules/@thatopen/fragments/dist/Worker/worker.mjs");
  let bytes;
  if (mode === "ifc") {
    const ifc = new Uint8Array(await (await fetch(ifcUrl)).arrayBuffer());
    const importer = new IfcImporter();
    importer.wasm = { absolute: true, path: "/modern/node_modules/web-ifc/" };
    const tc = now();
    bytes = await importer.process({ bytes: ifc, raw: false });
    r.convertMs = Math.round(now() - tc);
    r.fragBytes = bytes.length;
  } else {
    bytes = new Uint8Array(await (await fetch(fragUrl)).arrayBuffer());
  }
  const tl = now();
  const model = await fragments.load(bytes, { modelId: "m", camera });
  scene.add(model.object);
  if (lod === "full") await model.setLodMode(LodMode.ALL_VISIBLE);
  // Position the camera before forcing the first full update so tiles for this view are requested.
  const box = model.box;
  const center = box.getCenter(new THREE.Vector3());
  const radius = box.getSize(new THREE.Vector3()).length() * 0.8;
  camera.far = radius * 10; camera.updateProjectionMatrix();
  orbitPose(0, frames, center, radius, camera);
  await fragments.update(true);
  for (let k = 0; k < 50 && model.isBusy; k++) { await new Promise((res) => setTimeout(res, 20)); await fragments.update(true); }
  r.loadMs = Math.round(now() - t0);
  r.fragLoadOnlyMs = Math.round(now() - tl);
  renderer.render(scene, camera);
  await nextFrame();
  r.firstFrameMs = Math.round(now() - t0);
  r.heapAfterLoadMB = heapMB();
  r.drawCalls = renderer.info.render.calls;
  r.triangles = renderer.info.render.triangles;
  r.geometries = renderer.info.memory.geometries;
  Object.assign(r, await orbit(frames, (i) => {
    orbitPose(i, frames, center, radius, camera);
    fragments.update(); // non-forced, throttled by the library like an interactive app
    renderer.render(scene, camera);
  }));
  if (closeFrames) {
    // Close-up orbit inside the model (radius 8% of the diagonal): where LOD/culling should matter.
    const close = await orbit(closeFrames, (i) => { orbitPose(i, closeFrames, center, radius * 0.08, camera); fragments.update();
    renderer.render(scene, camera); });
    r.closeFps = close.fps; r.closeP95FrameMs = close.p95FrameMs;
    r.closeTriangles = renderer.info.render.triangles; r.closeDrawCalls = renderer.info.render.calls;
  }
  r.heapEndMB = heapMB();
  r.elementsWithGeometry = (await model.getItemsWithGeometry()).length;
  await fragments.dispose();
  return r;
};
