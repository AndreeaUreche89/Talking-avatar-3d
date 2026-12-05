/**
 * Decorul: o farmacie luminoasă, construită procedural (fără modele descărcate).
 *
 *   - podea cu gresie deschisă (textură desenată pe canvas), care primește umbre;
 *   - perete alb cu brâu mentă; rafturi albe cu cutii și flacoane de medicamente
 *     (InstancedMesh: sute de obiecte într-un singur apel de desenare);
 *   - firma „PHARMACY” cu cruce verde luminoasă (pulsează când vorbește Andreea);
 *   - tejgheaua, în dreapta Andreei și puțin în spate: blat de lemn deschis,
 *     dungă verde, cruce pe față, monitor cu SIUI, tastatură, terminal de card;
 *   - o plantă în ghiveci, în stânga.
 *
 * Pereții au o mică emisie proprie (aceeași culoare), ca să pară luminoși fără
 * să schimbăm luminile scenei — avatarul rămâne iluminat exact ca înainte.
 * Unitățile sunt cele ale avatarului (~0.145 m / unitate).
 */
import * as THREE from 'three';

const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);

/** Tejgheaua și traseul pe care Andreea merge în spatele ei (coordonate x, z). */
export const COUNTER = {
  x0: 2.9, x1: 11.1, z0: -3.2, z1: 0.0, height: 6.2,
  // de la locul ei (0, 0): întâi în spate, pe lângă capătul tejghelei, apoi la dreapta
  path: [{ x: 1.0, z: -5.6 }, { x: 7.0, z: -5.6 }],
};

function canvasTexture(w, h, draw, { srgb = true, repeat = null } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(...repeat);
  }
  return t;
}

/** Gresie: plăci 60×60 cu rosturi subțiri și o variație fină de nuanță. */
const tileTexture = (repeat) => canvasTexture(256, 256, (g, w) => {
  for (let i = 0; i < 2; i++) {
    for (let j = 0; j < 2; j++) {
      const l = 236 + Math.round(rnd(-4, 4));
      g.fillStyle = `rgb(${l},${l - 2},${l - 6})`;
      g.fillRect(i * 128, j * 128, 128, 128);
    }
  }
  g.fillStyle = 'rgba(150,145,135,0.5)';
  for (const p of [0, 127, 128, 255]) { g.fillRect(p, 0, 1.5, w); g.fillRect(0, p, w, 1.5); }
}, { repeat });

/** Eticheta unei cutii (în tonuri de gri: culoarea cutiei vine din instanță). */
const boxTexture = () => canvasTexture(128, 96, (g) => {
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 128, 96);
  g.fillStyle = '#9a9a9a';
  g.fillRect(0, 58, 128, 18);
  g.fillStyle = '#c8c8c8';
  for (const [y, w] of [[18, 80], [30, 56], [42, 66]]) g.fillRect(12, y, w, 6);
  g.fillStyle = '#ffffff';
  g.fillRect(12, 62, 40, 9);
});

function signTexture() {
  return canvasTexture(1024, 256, (g, w, h) => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#2f9a48';
    g.font = '800 150px Manrope, "Segoe UI", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('PHARMACY', w / 2, h / 2 + 8, w - 60);
  });
}

/** Ecranul monitorului: „SIUI · online”, cu o listă de rețete. */
function screenTexture() {
  return canvasTexture(512, 320, (g, w, h) => {
    g.fillStyle = '#f4f8f5';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#2f9a48';
    g.fillRect(0, 0, w, 54);
    g.fillStyle = '#fff';
    g.font = '800 34px Manrope, "Segoe UI", Arial, sans-serif';
    g.fillText('SIUI', 20, 39);
    g.font = '600 18px Manrope, "Segoe UI", Arial, sans-serif';
    g.fillText('e-Prescription', 108, 36);
    g.fillStyle = '#1f7a38';
    g.beginPath();
    g.arc(430, 27, 9, 0, Math.PI * 2);
    g.fillStyle = '#a8f0bd';
    g.fill();
    g.fillStyle = '#fff';
    g.fillText('online', 446, 34);
    g.font = '600 20px Manrope, "Segoe UI", Arial, sans-serif';
    for (let i = 0; i < 6; i++) {
      g.fillStyle = i % 2 ? '#e6efe9' : '#ffffff';
      g.fillRect(16, 70 + i * 40, w - 32, 36);
      g.fillStyle = '#5a6b60';
      g.fillRect(28, 84 + i * 40, 150 + (i * 37) % 90, 8);
      g.fillStyle = i === 1 ? '#2f9a48' : '#b9c7bd';
      g.fillRect(w - 110, 82 + i * 40, 76, 12);
    }
  });
}

/** O cruce de farmacie (formă plus), extrudată și teșită. */
function crossGeometry(size, depth) {
  const a = size / 2, b = size / 6;
  const sh = new THREE.Shape();
  sh.moveTo(-b, a); sh.lineTo(b, a); sh.lineTo(b, b); sh.lineTo(a, b); sh.lineTo(a, -b); sh.lineTo(b, -b);
  sh.lineTo(b, -a); sh.lineTo(-b, -a); sh.lineTo(-b, -b); sh.lineTo(-a, -b); sh.lineTo(-a, b); sh.lineTo(-b, b);
  sh.closePath();
  return new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelThickness: size * 0.03,
    bevelSize: size * 0.03, bevelSegments: 2 });
}

/** Material „luminos”: o parte din culoare e emisă, ca suprafața să pară bine luminată. */
const bright = (color, glow = 0.22, extra = {}) => new THREE.MeshStandardMaterial({
  color, emissive: new THREE.Color(color).multiplyScalar(glow), roughness: 0.6, ...extra });

const PASTELS = [0xf6c9c9, 0xc9def6, 0xd6f0d2, 0xfbe3b8, 0xe2d4f4, 0xffffff, 0xcdeee9, 0xf7d6e6, 0xfff3c4];

export function createPharmacy(floorY) {
  const group = new THREE.Group();
  group.name = 'Pharmacy';
  group.position.y = floorY;
  const add = (geo, mat, x, y, z, { cast = false, receive = true, name } = {}) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = cast;
    m.receiveShadow = receive;
    if (name) m.name = name;
    group.add(m);
    return m;
  };

  // ---- podeaua și pereții -------------------------------------------------
  const floor = add(new THREE.PlaneGeometry(160, 160), new THREE.MeshStandardMaterial({
    map: tileTexture([40, 40]), roughness: 0.32, metalness: 0, emissive: 0xffffff, emissiveIntensity: 0.06 }),
  0, 0, 0, { name: 'Floor' });
  floor.rotation.x = -Math.PI / 2;
  const WALL_Z = -12;
  add(new THREE.PlaneGeometry(170, 60), bright(0xf8f9f6, 0.35), 0, 30, WALL_Z, { name: 'BackWall' });
  add(new THREE.PlaneGeometry(170, 3.2), bright(0xd9efe2, 0.3), 0, 1.6, WALL_Z + 0.02);   // brâul mentă
  add(new THREE.BoxGeometry(170, 0.35, 0.2), bright(0x8fcfa6, 0.25), 0, 0.17, WALL_Z + 0.1); // plinta

  // ---- rafturile de pe peretele din spate ------------------------------------
  const white = bright(0xffffff, 0.28, { roughness: 0.45 });
  const mint = bright(0x9fdcb5, 0.3);
  const UNIT_W = 8, UNITS = [-19, -11, -3, 5, 13];       // centrele modulelor
  const SHELF_Y = [3.6, 6.0, 8.4, 10.8, 13.2];
  const D = 1.6, ZB = WALL_Z + D / 2 + 0.05;
  const boxes = [], bottles = [];
  for (const cx of UNITS) {
    add(new THREE.BoxGeometry(UNIT_W, 3.2, D + 0.2), white, cx, 1.6, ZB + 0.1);             // dulapul de jos
    for (const dx of [-UNIT_W / 4, UNIT_W / 4]) {                                           // ușile + mânere
      add(new THREE.BoxGeometry(UNIT_W / 2 - 0.15, 2.7, 0.06), white, cx + dx, 1.7, ZB + D / 2 + 0.22);
      add(new THREE.BoxGeometry(0.9, 0.08, 0.08), mint, cx + dx, 2.75, ZB + D / 2 + 0.3);
    }
    for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.18, 12.4, D), white, cx + sx * (UNIT_W / 2 - 0.09), 9.4, ZB);
    add(new THREE.BoxGeometry(UNIT_W, 0.5, D + 0.1), mint, cx, 15.75, ZB);                   // cornișa
    for (const y of SHELF_Y) {
      add(new THREE.BoxGeometry(UNIT_W - 0.3, 0.14, D), white, cx, y, ZB);
      add(new THREE.BoxGeometry(UNIT_W - 0.3, 0.12, 0.04), mint, cx, y - 0.02, ZB + D / 2 + 0.01);
      // produsele de pe raft: cutii de mărimi diferite și, din loc în loc, flacoane
      let x = cx - UNIT_W / 2 + 0.35;
      while (x < cx + UNIT_W / 2 - 0.9) {
        if (Math.random() < 0.18) {
          const r = rnd(0.2, 0.3), h = rnd(0.7, 1.3);
          bottles.push({ x: x + r, y: y + 0.07 + h / 2, z: ZB + rnd(-0.2, 0.3), r, h });
          x += 2 * r + 0.08;
        } else {
          const w = rnd(0.45, 1.05), h = rnd(0.8, 1.7), d = rnd(0.6, 1.1);
          boxes.push({ x: x + w / 2, y: y + 0.07 + h / 2, z: ZB + D / 2 - d / 2 - rnd(0, 0.15), w, h, d,
            c: PASTELS[Math.floor(rnd(0, PASTELS.length))], tilt: Math.random() < 0.06 ? rnd(-0.25, 0.25) : 0 });
          x += w + rnd(0.03, 0.12);
        }
      }
    }
  }
  const dummy = new THREE.Object3D();
  const boxMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ map: boxTexture(), roughness: 0.55, emissive: 0xffffff, emissiveIntensity: 0.08 }),
    boxes.length);
  boxes.forEach((b, i) => {
    dummy.position.set(b.x, b.y, b.z);
    dummy.rotation.set(0, 0, b.tilt);
    dummy.scale.set(b.w, b.h, b.d);
    dummy.updateMatrix();
    boxMesh.setMatrixAt(i, dummy.matrix);
    boxMesh.setColorAt(i, new THREE.Color(b.c));
  });
  boxMesh.receiveShadow = true;
  group.add(boxMesh);
  const bottleMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 20),
    new THREE.MeshPhysicalMaterial({ roughness: 0.15, clearcoat: 1, emissive: 0xffffff, emissiveIntensity: 0.05 }),
    bottles.length);
  const capMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 16),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }), bottles.length);
  const BOTTLE_COLORS = [0xb8743a, 0xffffff, 0x8fbfe0, 0xb8743a];
  bottles.forEach((b, i) => {
    dummy.rotation.set(0, 0, 0);
    dummy.position.set(b.x, b.y, b.z);
    dummy.scale.set(b.r, b.h, b.r);
    dummy.updateMatrix();
    bottleMesh.setMatrixAt(i, dummy.matrix);
    bottleMesh.setColorAt(i, new THREE.Color(BOTTLE_COLORS[i % BOTTLE_COLORS.length]));
    dummy.position.y = b.y + b.h / 2 + 0.1;
    dummy.scale.set(b.r * 0.75, 0.2, b.r * 0.75);
    dummy.updateMatrix();
    capMesh.setMatrixAt(i, dummy.matrix);
    capMesh.setColorAt(i, new THREE.Color(i % 3 ? 0xffffff : 0x2f9a48));
  });
  group.add(bottleMesh, capMesh);

  // ---- firma: „PHARMACY” + cruce verde luminoasă -----------------------------
  const sign = add(new THREE.PlaneGeometry(13, 3.25), new THREE.MeshStandardMaterial({ map: signTexture(),
    roughness: 0.5, emissive: 0xffffff, emissiveMap: null, emissiveIntensity: 0.25 }), 2, 19.6, WALL_Z + 0.05);
  sign.receiveShadow = false;
  const crossMat = new THREE.MeshStandardMaterial({ color: 0x2fbf5a, emissive: 0x22d860, emissiveIntensity: 1.2,
    roughness: 0.3 });
  const cross = add(crossGeometry(3.4, 0.5), crossMat, -7, 19.6, WALL_Z + 0.05, { receive: false });
  const crossGlow = add(new THREE.CircleGeometry(3.4, 48), new THREE.MeshBasicMaterial({
    map: canvasTexture(128, 128, (g) => {
      const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      gr.addColorStop(0, 'rgba(120,255,160,0.7)');
      gr.addColorStop(1, 'rgba(120,255,160,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 128, 128);
    }), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), -7, 19.6, WALL_Z + 0.03,
  { receive: false });

  // ---- tejgheaua ---------------------------------------------------------------
  const C = COUNTER, cw = C.x1 - C.x0, cd = C.z1 - C.z0, cx = (C.x0 + C.x1) / 2, cz = (C.z0 + C.z1) / 2;
  const counterWhite = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.35, clearcoat: 0.4,
    emissive: 0xffffff, emissiveIntensity: 0.12 });
  const shadowed = { cast: true, receive: true };
  add(new THREE.BoxGeometry(cw - 0.4, 0.5, cd - 0.4), bright(0x9fb3a6, 0.1), cx, 0.25, cz, shadowed);     // soclul
  add(new THREE.BoxGeometry(cw, C.height - 0.85, cd), counterWhite, cx, 0.5 + (C.height - 0.85) / 2, cz, shadowed);
  add(new THREE.BoxGeometry(cw + 0.02, 0.45, cd + 0.02), bright(0x2f9a48, 0.2), cx, C.height - 1.6, cz);   // dunga verde
  const wood = canvasTexture(512, 128, (g, w, h) => {
    g.fillStyle = '#e8d6b8';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 60; i++) {
      g.strokeStyle = `rgba(160,120,80,${rnd(0.05, 0.16)})`;
      g.lineWidth = rnd(1, 3);
      g.beginPath();
      const y = rnd(0, h);
      g.moveTo(0, y);
      g.bezierCurveTo(w / 3, y + rnd(-8, 8), (2 * w) / 3, y + rnd(-8, 8), w, y + rnd(-6, 6));
      g.stroke();
    }
  });
  add(new THREE.BoxGeometry(cw + 0.5, 0.35, cd + 0.5), new THREE.MeshPhysicalMaterial({ map: wood, roughness: 0.4,
    clearcoat: 0.5, emissive: 0xffffff, emissiveIntensity: 0.05 }), cx, C.height - 0.175, cz, shadowed);
  const frontCross = add(crossGeometry(1.7, 0.12), crossMat, cx, 3.0, C.z1 + 0.01, { receive: false });
  frontCross.name = 'CounterCross';

  // pe blat: monitorul cu SIUI (întors spre sală, ușor spre Andreea), tastatura, terminalul
  const top = C.height;
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a2f33, roughness: 0.45 });
  const monitor = new THREE.Group();
  monitor.position.set(cx + 2.7, top, cz - 0.3);   // la dreapta locului ei, să nu o acopere
  monitor.rotation.y = -0.45;
  group.add(monitor);
  const mAdd = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; monitor.add(m); return m; };
  mAdd(new THREE.BoxGeometry(1.4, 0.08, 0.9), dark, 0, 0.04, 0);
  mAdd(new THREE.BoxGeometry(0.22, 1.1, 0.16), dark, 0, 0.6, -0.15);
  mAdd(new THREE.BoxGeometry(3.3, 2.15, 0.16), dark, 0, 2.05, -0.05);
  const screen = mAdd(new THREE.PlaneGeometry(3.1, 1.94), new THREE.MeshBasicMaterial({ map: screenTexture(),
    toneMapped: false }), 0, 2.05, 0.035);
  screen.castShadow = false;
  screen.name = 'SIUIScreen';
  add(new THREE.BoxGeometry(2.6, 0.1, 0.9), new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.5 }),
    cx + 0.2, top + 0.05, cz - 0.9, shadowed).rotation.y = 0.15;
  const term = add(new THREE.BoxGeometry(0.8, 0.25, 1.3), dark, cx - 3.3, top + 0.12, cz + 0.6, shadowed);
  term.rotation.set(-0.25, 0.3, 0);
  // câteva cutii și o pungă de hârtie pe blat
  for (const [x, z, w, h, c] of [[-3.6, -0.5, 0.8, 1.0, 0xd6f0d2], [-3.0, -0.8, 0.6, 0.8, 0xc9def6],
    [3.4, 0.5, 0.9, 0.6, 0xfbe3b8]]) {
    const b = add(new THREE.BoxGeometry(w, h, 0.6), new THREE.MeshStandardMaterial({ map: boxTexture(), color: c,
      roughness: 0.55 }), cx + x, top + h / 2, cz + z, shadowed);
    b.rotation.y = rnd(-0.3, 0.3);
  }
  const bag = add(new THREE.BoxGeometry(0.9, 1.4, 0.55), new THREE.MeshStandardMaterial({ color: 0xffffff,
    roughness: 0.9, emissive: 0xffffff, emissiveIntensity: 0.1 }), cx - 2.2, top + 0.7, cz + 0.7, shadowed);
  bag.rotation.y = -0.2;
  add(crossGeometry(0.45, 0.02), crossMat, cx - 2.2 + 0.06, top + 0.85, cz + 0.98, { receive: false }).rotation.y = -0.2;

  // ---- planta din stânga ----------------------------------------------------------
  const potX = -10.5, potZ = -6;
  add(new THREE.CylinderGeometry(1.2, 0.9, 2.4, 32), bright(0xffffff, 0.2, { roughness: 0.4 }), potX, 1.2, potZ, shadowed);
  add(new THREE.CylinderGeometry(1.25, 1.25, 0.25, 32), mint, potX, 2.35, potZ);
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x4f9a52, roughness: 0.6, emissive: 0x1f4a22,
    emissiveIntensity: 0.2, side: THREE.DoubleSide });
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + rnd(-0.2, 0.2), lift = rnd(0.3, 1.2), len = rnd(1.8, 3.4);
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), leafMat);
    leaf.scale.set(0.38, 0.06, len / 2);
    const pivot = new THREE.Group();
    pivot.position.set(potX, 2.4, potZ);
    pivot.rotation.set(0, a, 0);
    leaf.position.set(0, len * 0.35 * lift, len / 2 * 0.8);
    leaf.rotation.x = -0.55 * lift;
    leaf.castShadow = true;
    pivot.add(leaf);
    group.add(pivot);
  }

  let energy = 0;
  return {
    group,
    /** Crucea verde pulsează lent și se aprinde mai tare când vorbește Andreea. */
    tick(dt, T, level) {
      energy += (level - energy) * (1 - Math.exp(-6 * dt));
      crossMat.emissiveIntensity = 1.1 + 0.25 * Math.sin(T * 1.6) + 0.8 * energy;
      crossGlow.material.opacity = 0.6 + 0.4 * energy;
      cross.rotation.y = 0;
    },
  };
}
