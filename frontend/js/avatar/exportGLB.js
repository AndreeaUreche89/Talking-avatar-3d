/**
 * Exportul avatarului procedural în format standard .GLB (glTF 2.0 binar).
 *
 * Fișierul rezultat conține geometria, materialele PBR, vertex colors și
 * MORPH TARGETS-urile cu nume ARKit (jawOpen, mouthFunnel...), deci poate fi
 * încărcat înapoi în aplicație („Încarcă model .glb”) sau deschis în Blender.
 *
 * Diferența față de randarea din aplicație: glTF nu are stencil buffer, așa
 * că „portalul” gurii nu mai poate ascunde pielea. La export decupăm o gaură
 * REALĂ în mesh-ul capului, în interiorul conturului buzelor (acoperită de
 * buze când gura e închisă), iar cavitatea gurii devine o suprafață normală.
 */
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { createProceduralAvatar, MOUTH_Y } from './proceduralAvatar.js';
import { BODY } from './body.js';

// Conturul EXTERIOR al buzelor (vezi lipBase): tot ce e în interior e acoperit de buze
const HOLE = { rx: 0.218, up: 0.058, down: 0.074 };

const inHole = (p, grow) => {
  const dy = p.y - MOUTH_Y;
  return p.z > 0
    && (p.x / (HOLE.rx * grow)) ** 2 + (dy / ((dy > 0 ? HOLE.up : HOLE.down) * grow)) ** 2 < 1;
};

/**
 * Pielea (strict = true): elimină triunghiurile cu TOATE vârfurile sub buze,
 * deci gaura nu iese niciodată de sub ele. Părul ascuns sub piele
 * (strict = false): orice triunghi atins de o elipsă mai mare, fiindcă oricum
 * nu se vede decât prin gura deschisă.
 */
function cutMouthHole(geometry, { strict = true, grow = 1 } = {}) {
  const pos = geometry.attributes.position;
  const index = geometry.index.array;
  const kept = [];
  const p = new THREE.Vector3();
  for (let i = 0; i < index.length; i += 3) {
    let n = 0;
    for (let k = 0; k < 3; k++) n += inHole(p.fromBufferAttribute(pos, index[i + k]), grow);
    if (strict ? n < 3 : n === 0) kept.push(index[i], index[i + 1], index[i + 2]);
  }
  geometry.setIndex(kept);
}

/** glTF nu suportă materiale BackSide: întoarcem triunghiurile și normalele. */
function flipToFrontSide(mesh) {
  const g = mesh.geometry;
  const idx = g.index.array;
  for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
  g.index.needsUpdate = true;
  const n = g.attributes.normal;
  for (let i = 0; i < n.array.length; i++) n.array[i] = -n.array[i];
  mesh.material = mesh.material.clone();
  mesh.material.side = THREE.FrontSide;
}

/** Construiește un avatar nou, pregătit pentru export (fără stencil). */
export function buildExportableAvatar() {
  const { root } = createProceduralAvatar();
  const remove = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    if (o.name === 'MouthPortal') remove.push(o);
    else if (o.name === 'HeadSkin') cutMouthHole(o.geometry);
    else if (o.name === 'HairCap') cutMouthHole(o.geometry, { strict: false, grow: 1.6 });
    else if (o.name === 'Tongue') o.position.z -= 0.04;   // fără stencil ar ieși prin bărbie
    if (o.material.side === THREE.BackSide) flipToFrontSide(o);
  });
  for (const o of remove) o.removeFromParent();
  // încadrarea camerei, citită de aplicație la încărcare (glTF „extras”)
  root.userData.frame = { center: [0, -5.25, 0], height: 13.6, floorY: BODY.floorY };
  root.updateMatrixWorld(true);
  return root;
}

/** Întoarce conținutul fișierului .glb (ArrayBuffer). */
export function exportAvatarGLB() {
  return new GLTFExporter().parseAsync(buildExportableAvatar(), { binary: true });
}
