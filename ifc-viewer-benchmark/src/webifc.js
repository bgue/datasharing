// Baseline "modern web-ifc viewer": current web-ifc + current three.js, geometry streamed
// and merged per colour into a handful of meshes (the strategy web-ifc-three used).
import * as THREE from "three";
import * as WEBIFC from "web-ifc";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { now, heapMB, orbit, orbitPose, nextFrame } from "./bench-common.js";

window.runBench = async ({ ifcUrl, frames, closeFrames = 0 }) => {
  const r = { viewer: "web-ifc 0.0.81 + three r187 (merged meshes, main thread)" };
  const canvas = document.getElementById("cv");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  renderer.setClearColor(0xffffff);
  const scene = new THREE.Scene();
  scene.add(new THREE.AmbientLight(0xffffff, 1.5));
  const dl = new THREE.DirectionalLight(0xffffff, 2); dl.position.set(1, 2, 3); scene.add(dl);
  const camera = new THREE.PerspectiveCamera(45, canvas.clientWidth / canvas.clientHeight, 0.1, 1e5);
  const t0 = now();
  const api = new WEBIFC.IfcAPI();
  api.SetWasmPath("/modern/node_modules/web-ifc/", true);
  await api.Init();
  const buf = new Uint8Array(await (await fetch(ifcUrl)).arrayBuffer());
  const modelID = api.OpenModel(buf, { COORDINATE_TO_ORIGIN: true });
  const buckets = new Map(); // colour key -> {geoms, color}
  const mat4 = new THREE.Matrix4();
  let nElems = 0;
  api.StreamAllMeshes(modelID, (mesh) => {
    nElems++;
    const placed = mesh.geometries;
    for (let i = 0; i < placed.size(); i++) {
      const pg = placed.get(i);
      const g = api.GetGeometry(modelID, pg.geometryExpressID);
      const v = api.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize());
      const idx = api.GetIndexArray(g.GetIndexData(), g.GetIndexDataSize());
      const pos = new Float32Array(v.length / 2), nor = new Float32Array(v.length / 2);
      for (let k = 0, j = 0; k < v.length; k += 6, j += 3) {
        pos[j] = v[k]; pos[j + 1] = v[k + 1]; pos[j + 2] = v[k + 2];
        nor[j] = v[k + 3]; nor[j + 1] = v[k + 4]; nor[j + 2] = v[k + 5];
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
      geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
      geo.applyMatrix4(mat4.fromArray(pg.flatTransformation));
      g.delete();
      const c = pg.color;
      const key = `${c.x.toFixed(2)},${c.y.toFixed(2)},${c.z.toFixed(2)},${c.w.toFixed(2)}`;
      let b = buckets.get(key);
      if (!b) { b = { geoms: [], c }; buckets.set(key, b); }
      b.geoms.push(geo);
    }
  });
  api.CloseModel(modelID);
  const group = new THREE.Group();
  for (const { geoms, c } of buckets.values()) {
    const merged = mergeGeometries(geoms, false);
    geoms.forEach((g) => g.dispose());
    const m = new THREE.MeshLambertMaterial({ color: new THREE.Color(c.x, c.y, c.z), transparent: c.w < 1, opacity: c.w, side: THREE.DoubleSide });
    group.add(new THREE.Mesh(merged, m));
  }
  scene.add(group);
  r.loadMs = Math.round(now() - t0);
  r.elementsWithGeometry = nElems;
  const box = new THREE.Box3().setFromObject(group);
  const center = box.getCenter(new THREE.Vector3());
  const radius = box.getSize(new THREE.Vector3()).length() * 0.8;
  camera.far = radius * 10; camera.updateProjectionMatrix();
  orbitPose(0, frames, center, radius, camera);
  renderer.render(scene, camera);
  await nextFrame();
  r.firstFrameMs = Math.round(now() - t0);
  r.heapAfterLoadMB = heapMB();
  r.drawCalls = renderer.info.render.calls;
  r.triangles = renderer.info.render.triangles;
  r.geometries = renderer.info.memory.geometries;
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
