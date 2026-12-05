/**
 * Scena Three.js: renderer (cu stencil buffer și umbre), cameră, lumini,
 * controale orbitale, decorul (farmacia, vezi pharmacy.js) și încărcarea
 * modelelor .GLB/.GLTF.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createPharmacy } from './pharmacy.js';

export function createScene(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, stencil: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;   // cu shadow.radius: margini moi

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;

  // Iluminare în trei puncte: cheie (caldă, cu umbre), umplere (rece), contur (din spate)
  const key = new THREE.DirectionalLight(0xfff1e0, 2.2);
  key.position.set(5, 6, 8);
  key.target.position.set(0, -4.5, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  // zona umbrelor acoperă și tejgheaua și locul din spatele ei
  Object.assign(key.shadow.camera, { left: -17, right: 17, top: 15, bottom: -15, near: 1, far: 60 });
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.03;
  key.shadow.radius = 3;
  const fill = new THREE.DirectionalLight(0xc8dcff, 0.7);
  fill.position.set(-3, 1, 2);
  const rim = new THREE.DirectionalLight(0xffffff, 1.6);
  rim.position.set(0, 3, -4);
  // a doua lumină de contur, colorată (mentă), pentru silueta corpului
  const rim2 = new THREE.DirectionalLight(0x9fffd0, 0.9);
  rim2.position.set(-5, 1, -5);
  scene.add(key, key.target, fill, rim, rim2, new THREE.HemisphereLight(0xffffff, 0x445566, 0.25));

  const camera = new THREE.PerspectiveCamera(28, 1, 0.05, 200);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = false;

  let stage = null;
  function setStage(floorY) {
    if (stage) scene.remove(stage.group);
    stage = floorY == null ? null : createPharmacy(floorY);
    if (stage) scene.add(stage.group);
  }

  // zborul camerei între încadrări (interpolare cu easing)
  let fly = null;
  function frame(center, height, { azimuth = 0.9, polar = [0.35, 0.65], animate = false } = {}) {
    const dist = (height / 2) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.1;
    const toPos = new THREE.Vector3(center.x, center.y + height * 0.03, center.z + dist);
    controls.minDistance = dist * 0.25;
    controls.maxDistance = dist * 2.0;
    // unghiuri limitate: portalul gurii (stencil) e corect doar din fața feței
    controls.minAzimuthAngle = -azimuth;
    controls.maxAzimuthAngle = azimuth;
    controls.minPolarAngle = Math.PI * polar[0];
    controls.maxPolarAngle = Math.PI * polar[1];
    if (animate) {
      fly = { t: 0, dur: 1.3, fromPos: camera.position.clone(), fromTarget: controls.target.clone(),
              toPos, toTarget: center.clone() };
      return;
    }
    fly = null;
    controls.target.copy(center);
    camera.position.copy(toPos);
    controls.update();
  }

  /** Mută camera împreună cu avatarul (când merge), fără să schimbe unghiul de vedere. */
  function shift(dx, dz) {
    const d = new THREE.Vector3(dx, 0, dz);
    camera.position.add(d);
    controls.target.add(d);
    if (fly) for (const v of [fly.fromPos, fly.fromTarget, fly.toPos, fly.toTarget]) v.add(d);
  }

  function update(dt, T, level = 0) {
    if (fly) {
      fly.t += dt;
      const k = Math.min(1, fly.t / fly.dur);
      const e = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;     // ease-in-out cubic
      camera.position.lerpVectors(fly.fromPos, fly.toPos, e);
      controls.target.lerpVectors(fly.fromTarget, fly.toTarget, e);
      if (k >= 1) fly = null;
    }
    stage?.tick(dt, T, level);
    controls.update();
  }

  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    if (canvas.width !== Math.round(w * renderer.getPixelRatio())
        || canvas.height !== Math.round(h * renderer.getPixelRatio())) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
  }

  async function loadGLB(file) {
    const loader = new GLTFLoader();
    const gltf = await loader.parseAsync(await file.arrayBuffer(), '');
    const root = gltf.scene;
    // Găsim mesh-ul feței (cel cu „jawOpen” sau cu cele mai multe morph targets)
    let face = null, best = -1;
    root.traverse((o) => {
      if (!o.isMesh || !o.morphTargetDictionary) return;
      const keys = Object.keys(o.morphTargetDictionary);
      const score = keys.length + (keys.some((k) => /jaw.?open|viseme_aa/i.test(k)) ? 1000 : 0);
      if (score > best) { best = score; face = o; }
      o.frustumCulled = false;     // morph targets pot ieși din bounding box-ul inițial
    });
    root.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    const headBone = root.getObjectByName('Head') ?? null;
    return { root, face, headBone, animations: gltf.animations };
  }

  return { renderer, scene, camera, controls, frame, shift, update, resize, loadGLB, setStage };
}
