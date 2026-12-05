/**
 * Corpul avatarului: generat din cod, cu un „schelet” de articulații (grupuri
 * pivot) pe care le rotim pentru gesturi.
 *
 * Coordonate: centrul capului este originea (0, 0, 0), avatarul privește spre
 * +z, stânga personajului este +x. Corpul are ~5.6 „capete” înălțime (stilizat).
 *
 * Tehnici de grafică:
 *  - LOFT: suprafețe generate din secțiuni transversale (super-elipse) așezate
 *    de-a lungul unei axe și interpolate Catmull-Rom (trunchi, halat, membre);
 *  - IERARHIE de transformări (cinematică directă): șold -> coloană -> umăr ->
 *    cot -> încheietură; rotația unui părinte mișcă tot lanțul;
 *  - detalii „lipite” pe suprafață (rever, buzunare, ecuson) prin eșantionarea
 *    funcției z(x, y) a trunchiului.
 */
import * as THREE from 'three';

const sgnPow = (v, e) => Math.sign(v) * Math.abs(v) ** e;
const catmull = (p0, p1, p2, p3, t) => {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2
    + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
};
const FIELDS = ['y', 'rx', 'rz', 'cx', 'cz', 'p'];

/** Inelul interpolat la parametrul global u (0 = primul inel ... n-1 = ultimul). */
function ringAt(rings, u) {
  const n = rings.length;
  const i = THREE.MathUtils.clamp(Math.floor(u), 0, n - 2);
  const t = u - i;
  const R = (k) => rings[THREE.MathUtils.clamp(k, 0, n - 1)];
  const out = {};
  for (const f of FIELDS) out[f] = catmull(R(i - 1)[f], R(i)[f], R(i + 1)[f], R(i + 2)[f], t);
  return out;
}

const fillRing = (r) => ({ cx: 0, cz: 0, p: 2.4, ...r });

/**
 * LOFT: suprafață închisă lateral, din inele {y, rx, rz, cx, cz, p}
 * (p = exponentul super-elipsei: 2 = elipsă, > 2 = mai „pătrățoasă”).
 * Unghiul 0 este în față (+z), crește spre +x.
 */
export function loftGeometry(ringsIn, { radial = 48, rows = 6, capTop = false, capBottom = false } = {}) {
  const rings = ringsIn.map(fillRing);
  const pos = [], idx = [];
  const R = radial;
  const nRows = (rings.length - 1) * rows + 1;
  for (let j = 0; j < nRows; j++) {
    const r = ringAt(rings, j / rows);
    for (let i = 0; i < R; i++) {
      const a = (i / R) * Math.PI * 2;
      pos.push(r.cx + r.rx * sgnPow(Math.sin(a), 2 / r.p), r.y, r.cz + r.rz * sgnPow(Math.cos(a), 2 / r.p));
    }
  }
  for (let j = 0; j < nRows - 1; j++) {
    for (let i = 0; i < R; i++) {
      const a = j * R + i, b = j * R + (i + 1) % R, c = (j + 1) * R + i, d = (j + 1) * R + (i + 1) % R;
      idx.push(a, c, b, b, c, d);
    }
  }
  const cap = (row, up) => {
    const r = ringAt(rings, row / rows);
    const center = pos.length / 3;
    pos.push(r.cx, r.y + (up ? 0.02 : -0.02), r.cz);
    for (let i = 0; i < R; i++) {
      const a = row * R + i, b = row * R + (i + 1) % R;
      if (up) idx.push(center, a, b); else idx.push(center, b, a);
    }
  };
  if (capTop) cap(0, true);
  if (capBottom) cap(nRows - 1, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** z-ul suprafeței din față a unui loft la (x, y): pentru detaliile lipite pe haină. */
function frontSurface(ringsIn) {
  const rings = ringsIn.map(fillRing);
  return (x, y) => {
    // căutăm u-ul inelului cu înălțimea y (inelele sunt descrescătoare în y)
    let lo = 0, hi = rings.length - 1;
    for (let k = 0; k < 30; k++) {
      const mid = (lo + hi) / 2;
      if (ringAt(rings, mid).y > y) lo = mid; else hi = mid;
    }
    const r = ringAt(rings, (lo + hi) / 2);
    const q = Math.min(0.999, Math.abs((x - r.cx) / r.rx));
    return r.cz + r.rz * (1 - q ** r.p) ** (1 / r.p);
  };
}

/** Bandă (panglică) lipită pe o suprafață z = f(x, y), de-a lungul unei polilinii 2D. */
function surfaceStrip(f, pts2, width, lift = 0.012, segs = 40) {
  const curve = new THREE.CatmullRomCurve3(pts2.map(([x, y]) => new THREE.Vector3(x, y, 0)));
  const pos = [], idx = [];
  const pts = curve.getSpacedPoints(segs);
  for (let k = 0; k <= segs; k++) {
    const p = pts[k], q = pts[Math.min(segs, k + 1)], o = pts[Math.max(0, k - 1)];
    const tx = q.x - o.x, ty = q.y - o.y, L = Math.hypot(tx, ty) || 1;
    const nx = -ty / L, ny = tx / L;                     // normala 2D a curbei
    for (const s of [-1, 1]) {
      const x = p.x + nx * s * width / 2, y = p.y + ny * s * width / 2;
      pos.push(x, y, f(x, y) + lift);
    }
  }
  for (let k = 0; k < segs; k++) {
    const a = k * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Plasă (grilă) lipită pe suprafață, în interiorul unui contur dat de inside(x, y). */
function surfacePatch(f, x0, x1, y0, y1, inside, lift = 0.01, n = 24) {
  const pos = [], idx = [], map = new Map();
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const x = x0 + (x1 - x0) * i / n, y = y0 + (y1 - y0) * j / n;
      map.set(j * (n + 1) + i, pos.length / 3);
      pos.push(x, y, f(x, y) + lift);
    }
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const cx = x0 + (x1 - x0) * (i + 0.5) / n, cy = y0 + (y1 - y0) * (j + 0.5) / n;
      if (!inside(cx, cy)) continue;
      const a = map.get(j * (n + 1) + i), b = map.get(j * (n + 1) + i + 1);
      const c = map.get((j + 1) * (n + 1) + i), d = map.get((j + 1) * (n + 1) + i + 1);
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Ecusonul cu numele: textură desenată pe un canvas. */
function badgeTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 192;
  const g = c.getContext('2d');
  const r = 36;
  g.fillStyle = '#fbfaf7';
  g.beginPath(); g.roundRect(0, 0, 512, 192, r); g.fill();
  g.fillStyle = '#2f9a48';
  g.beginPath(); g.roundRect(0, 0, 512, 54, [r, r, 0, 0]); g.fill();
  g.fillStyle = '#ffffff';
  g.font = '600 30px Manrope, Segoe UI, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('TALKING AVATAR 3D', 256, 28);
  g.fillStyle = '#5e2348';
  g.font = '700 76px Fraunces, Georgia, serif';
  g.fillText('Andreea', 256, 122);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ---------------------------------------------------------------------------
// Dimensiuni (unități ale capului; capul are ~2.1 înălțime)
// ---------------------------------------------------------------------------
/** Cât ridică saboții corpul față de vechii teniși (talpa-platformă de sub călcâi). */
export const CLOG_LIFT = 0.5;

export const BODY = {
  floorY: -10.56 - CLOG_LIFT,
  hips: new THREE.Vector3(0, -4.6, 0),
  spine: new THREE.Vector3(0, -3.6, 0),
  neck: new THREE.Vector3(0, -1.3, 0),
  shoulder: (s) => new THREE.Vector3(s * 0.93, -1.74, -0.02),
  hip: (s) => new THREE.Vector3(s * 0.45, -4.9, 0),
  upperArm: 1.9, forearm: 1.72, thigh: 2.6, shin: 2.6,
};

/** Grup pivot la poziția ABSOLUTĂ abs, ca fiu al lui parent (care are userData.abs). */
function pivot(parent, abs, name, order = 'ZXY') {
  const g = new THREE.Group();
  g.name = name;
  g.rotation.order = order;
  g.userData.abs = abs.clone();
  g.position.copy(abs).sub(parent.userData.abs ?? new THREE.Vector3());
  parent.add(g);
  return g;
}

/** Mâna, atârnând de-a lungul lui −y; palma spre corp (−s·x), degetul mare în față (+z). */
function buildHand(s, skin) {
  const hand = new THREE.Group();
  const wrist = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.11, 0.16, 20), skin);
  wrist.position.y = -0.04;
  hand.add(wrist);
  const palm = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 20), skin);
  palm.scale.set(0.085, 0.24, 0.175);
  palm.position.set(0, -0.27, 0.005);
  hand.add(palm);
  const finger = (z, len, r, curl, y0 = -0.45) => {
    const base = new THREE.Group();
    base.position.set(-s * 0.01, y0, z);
    base.rotation.z = -s * curl * 0.5;                  // se curbează spre palmă
    hand.add(base);
    const l1 = len * 0.55, l2 = len * 0.45;
    const g1 = new THREE.CapsuleGeometry(r, l1, 4, 12);
    g1.translate(0, -l1 / 2, 0);
    base.add(new THREE.Mesh(g1, skin));
    const tip = new THREE.Group();
    tip.position.y = -l1;
    tip.rotation.z = -s * curl;
    base.add(tip);
    const g2 = new THREE.CapsuleGeometry(r * 0.9, l2, 4, 12);
    g2.translate(0, -l2 / 2, 0);
    tip.add(new THREE.Mesh(g2, skin));
    return base;
  };
  const fingers = [
    finger(0.115, 0.30, 0.040, 0.30, -0.43),
    finger(0.04, 0.34, 0.043, 0.25),
    finger(-0.038, 0.32, 0.042, 0.28),
    finger(-0.11, 0.25, 0.037, 0.34, -0.43),
  ];
  // degetul mare: pornește din podul palmei, spre față și în jos
  const thumb = new THREE.Group();
  thumb.position.set(-s * 0.03, -0.17, 0.12);
  thumb.rotation.set(0.75, 0, -s * 0.35);
  hand.add(thumb);
  const tg = new THREE.CapsuleGeometry(0.048, 0.22, 4, 12);
  tg.translate(0, -0.12, 0);
  thumb.add(new THREE.Mesh(tg, skin));
  hand.userData.fingers = fingers;
  return hand;
}

/** Textul „PHARMACIST” (verde pe transparent), pentru saboți. */
let pharmacistTex = null;
function pharmacistTexture() {
  if (pharmacistTex) return pharmacistTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 96;
  const g = c.getContext('2d');
  g.fillStyle = '#2f9a48';
  g.font = '800 70px Manrope, "Segoe UI", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('PHARMACIST', 256, 52, 490);
  pharmacistTex = new THREE.CanvasTexture(c);
  pharmacistTex.colorSpace = THREE.SRGBColorSpace;
  pharmacistTex.anisotropy = 8;
  return pharmacistTex;
}

/**
 * Sabot medical alb cu platformă înaltă (pană: mai groasă la călcâi), talpă
 * mov, baretă prin spate și „PHARMACIST” scris pe vârf și pe ambele laturi.
 * Coordonate locale gleznei (+z = înainte); talpa ajunge la y = −0.96.
 */
function buildClog(ankle, s, m, skin) {
  const shoe = m.clog ??= Object.assign(m.shoe.clone(), { side: THREE.DoubleSide });
  // Platforma = secțiuni orizontale (loft), de sus în jos. Sus acoperă doar călcâiul, apoi
  // se lungește spre vârf: suprafața pe care stă piciorul devine o PANĂ (călcâiul mai sus).
  const FOOT = { cz: 0.2, rz: 0.53, rx: 0.27, p: 2.8 };
  ankle.add(new THREE.Mesh(loftGeometry([
    { y: -0.37, rx: 0.19, rz: 0.17, cz: -0.13, p: 2.2 },
    { y: -0.45, rx: 0.225, rz: 0.28, cz: -0.04, p: 2.4 },
    { y: -0.53, rx: 0.255, rz: 0.43, cz: 0.12, p: 2.6 },
    { y: -0.585, rx: 0.268, rz: 0.52, cz: 0.2, p: 2.8 },
    { y: -0.62, ...FOOT },
    { y: -0.86, ...FOOT },
  ], { radial: 48, rows: 4, capTop: true }), shoe));
  ankle.add(new THREE.Mesh(loftGeometry([      // talpa de cauciuc, mov
    { y: -0.86, ...FOOT, rx: 0.276, rz: 0.54 },
    { y: -0.93, ...FOOT, rx: 0.276, rz: 0.54 },
    { y: -0.96, ...FOOT, rx: 0.262, rz: 0.52 },
  ], { radial: 48, rows: 2, capBottom: true }), m.sole));

  // fața sabotului: o calotă închisă peste degete, deschisă spre spate, înclinată ca piciorul
  const upper = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16, 0, Math.PI, 0, Math.PI * 0.5), shoe);
  upper.scale.set(0.27, 0.3, 0.6);
  upper.position.set(0, -0.44, 0.06);
  upper.rotation.x = 0.28;
  ankle.add(upper);
  // „PHARMACIST” pe vârf: o fâșie din aceeași calotă, puțin mai mare, cu textură transparentă
  const label = new THREE.Mesh(
    new THREE.SphereGeometry(1, 32, 8, Math.PI * 0.2, Math.PI * 0.6, Math.PI * 0.2, Math.PI * 0.2),
    new THREE.MeshStandardMaterial({ map: pharmacistTexture(), transparent: true, roughness: 0.5,
      polygonOffset: true, polygonOffsetFactor: -2 }));
  label.scale.set(0.272, 0.302, 0.604);
  label.position.copy(upper.position);
  label.rotation.copy(upper.rotation);
  ankle.add(label);
  // și pe laturile platformei (lizibil din profil și din 3/4)
  for (const side of [1, -1]) {
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.15), label.material);
    plate.position.set(side * 0.272, -0.74, 0.2);
    plate.rotation.y = side * Math.PI / 2;
    ankle.add(plate);
  }
  // călcâiul gol (sabotul e deschis la spate) și bareta mov prin spate
  const heel = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), skin);
  heel.scale.set(0.15, 0.14, 0.25);
  heel.position.set(0, -0.3, -0.06);
  ankle.add(heel);
  const strap = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.03, 8, 24, Math.PI), m.sole);
  strap.rotation.x = -Math.PI / 2;
  strap.scale.set(1.3, 1.5, 1);
  strap.position.set(0, -0.27, 0.0);
  ankle.add(strap);
  for (const side of [1, -1]) {                // nituri
    const rivet = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), m.pen);
    rivet.position.set(side * 0.27, -0.27, 0.0);
    ankle.add(rivet);
  }
}

/**
 * Construiește corpul. `mat` = materialele avatarului (piele etc.), `look` = paleta.
 * Întoarce { hips, joints, neckSocket } — capul se atașează la neckSocket.
 */
export function buildBody(mat, look) {
  const root = new THREE.Group();
  root.userData.abs = new THREE.Vector3();
  const m = {
    coat: new THREE.MeshPhysicalMaterial({ color: look.coat, roughness: 0.78, sheen: 0.6,
      sheenColor: new THREE.Color(0xffffff), sheenRoughness: 0.8 }),
    trim: mat.coatTrim,
    blouse: new THREE.MeshPhysicalMaterial({ color: look.coatTrim, roughness: 0.6, sheen: 0.5,
      sheenColor: new THREE.Color(0xc9ffd8) }),
    pants: new THREE.MeshPhysicalMaterial({ color: look.pants, roughness: 0.85, sheen: 0.4,
      sheenColor: new THREE.Color(0x8090b0) }),
    shoe: new THREE.MeshPhysicalMaterial({ color: look.shoe, roughness: 0.5, clearcoat: 0.3 }),
    sole: new THREE.MeshStandardMaterial({ color: look.sole, roughness: 0.7 }),
    pen: new THREE.MeshPhysicalMaterial({ color: look.frame, roughness: 0.3, clearcoat: 1 }),
    badge: new THREE.MeshPhysicalMaterial({ map: badgeTexture(), roughness: 0.35, clearcoat: 0.6 }),
  };
  m.coatInner = m.coat.clone();
  m.coatInner.side = THREE.BackSide;
  m.coatInner.color = new THREE.Color(look.coat).multiplyScalar(0.72);
  const skin = mat.skin;
  const add = (parent, geo, material, name) => {
    const mesh = new THREE.Mesh(geo, material);
    if (name) mesh.name = name;
    parent.add(mesh);
    return mesh;
  };
  /** Geometrie în coordonate absolute -> locală pivotului. */
  const local = (geo, piv) => geo.translate(...piv.userData.abs.clone().negate().toArray());

  const hips = pivot(root, BODY.hips, 'Hips');
  const spine = pivot(hips, BODY.spine, 'Spine');
  const neck = pivot(spine, BODY.neck, 'Neck');

  // ---- trunchiul (halatul, partea de sus) ---------------------------------
  const upperRings = [
    { y: -1.18, rx: 0.29, rz: 0.25, cz: -0.03 },
    { y: -1.40, rx: 0.74, rz: 0.36, cz: -0.04 },
    { y: -1.62, rx: 1.00, rz: 0.44, cz: -0.03 },
    { y: -1.98, rx: 1.03, rz: 0.50, cz: 0.0 },
    { y: -2.38, rx: 0.97, rz: 0.56, cz: 0.05 },    // bustul
    { y: -2.80, rx: 0.90, rz: 0.50, cz: 0.02 },
    { y: -3.28, rx: 0.79, rz: 0.44 },              // talia
    { y: -3.80, rx: 0.84, rz: 0.46 },
  ];
  add(spine, local(loftGeometry(upperRings, { capTop: true }), spine), m.coat, 'Torso');
  const chestZ = frontSurface(upperRings);

  // ---- partea de jos a halatului: „fusta” evazată până la jumătatea coapsei
  const lowerRings = [
    { y: -3.45, rx: 0.80, rz: 0.44 },
    { y: -3.95, rx: 0.89, rz: 0.48 },
    { y: -4.55, rx: 1.00, rz: 0.54 },
    { y: -5.15, rx: 1.06, rz: 0.57 },
    { y: -5.80, rx: 1.10, rz: 0.60 },
    { y: -6.40, rx: 1.14, rz: 0.63 },
  ];
  add(hips, local(loftGeometry(lowerRings), hips), m.coat, 'CoatSkirt');
  add(hips, local(loftGeometry(lowerRings.map((r) => ({ ...r, rx: r.rx - 0.02, rz: r.rz - 0.02 }))), hips),
    m.coatInner);
  const hipZ = frontSurface(lowerRings);
  // tivul verde
  add(hips, local(loftGeometry([
    { y: -6.30, rx: 1.145, rz: 0.635 }, { y: -6.42, rx: 1.15, rz: 0.64 },
  ], { rows: 2 }), hips), m.trim);
  // centura (talie) — ascunde îmbinarea dintre trunchi și fustă
  add(hips, local(loftGeometry([
    { y: -3.30, rx: 0.805, rz: 0.455 }, { y: -3.48, rx: 0.815, rz: 0.46 },
  ], { rows: 2 }), hips), m.coat);

  // ---- gâtul și gulerul ----------------------------------------------------
  const neckGeo = new THREE.CylinderGeometry(0.23, 0.29, 0.62, 32);
  neckGeo.translate(0, -0.93, 0);
  add(neck, local(neckGeo, neck), skin, 'NeckSkin');
  const collar = new THREE.CylinderGeometry(0.315, 0.35, 0.17, 48, 1, true, 0.32, Math.PI * 2 - 0.64);
  collar.translate(0, -1.07, 0);
  add(spine, local(collar, spine), m.trim);
  const collarRim = new THREE.TorusGeometry(0.33, 0.018, 8, 48);
  collarRim.rotateX(Math.PI / 2);
  collarRim.translate(0, -1.15, 0);
  add(spine, local(collarRim, spine), m.trim);

  // ---- decolteul în V (bluza verde), reverele, cusătura, nasturii --------
  const vTop = -1.22, vBottom = -2.08, vHalf = 0.30;
  const inV = (x, y) => y < vTop && y > vBottom && Math.abs(x) < vHalf * (y - vBottom) / (vTop - vBottom);
  add(spine, local(surfacePatch(chestZ, -vHalf, vHalf, vBottom, vTop, inV, 0.012), spine), m.blouse);
  for (const s of [1, -1]) {
    // reverul: bandă albă cu margine verde, de-a lungul marginii V-ului
    const edge = [[s * (vHalf + 0.02), vTop + 0.02], [s * 0.15, -1.66], [0, vBottom - 0.02]];
    add(spine, local(surfaceStrip(chestZ, edge.map(([x, y]) => [x + s * 0.07, y]), 0.16, 0.022), spine), m.coat);
    add(spine, local(surfaceStrip(chestZ, edge, 0.035, 0.026), spine), m.trim);
  }
  add(spine, local(surfaceStrip(chestZ, [[0.03, vBottom], [0.03, -3.3]], 0.012, 0.008), spine), mat.seam);
  add(hips, local(surfaceStrip(hipZ, [[0.03, -3.45], [0.03, -6.3]], 0.012, 0.008), hips), mat.seam);
  const button = (parent, f, x, y) => {
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.035, 16, 10), mat.pearl);
    b.scale.z = 0.45;
    b.position.set(x, y, f(x, y) + 0.012).sub(parent.userData.abs);
    parent.add(b);
  };
  for (const y of [-2.35, -2.85]) button(spine, chestZ, 0.09, y);
  for (const y of [-3.75, -4.4, -5.05]) button(hips, hipZ, 0.09, y);
  // buzunarele: o deschidere verde pe fiecare șold + buzunarul de la piept cu un pix
  for (const s of [1, -1]) {
    add(hips, local(surfaceStrip(hipZ, [[s * 0.30, -4.55], [s * 0.72, -4.5]], 0.04, 0.012), hips), m.trim);
  }
  add(spine, local(surfaceStrip(chestZ, [[0.38, -2.18], [0.68, -2.14]], 0.03, 0.012), spine), m.trim);
  const penGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.34, 12);
  penGeo.translate(0.47, -2.06, chestZ(0.47, -2.06) + 0.035);
  add(spine, local(penGeo, spine), m.pen);
  const clipGeo = new THREE.BoxGeometry(0.012, 0.12, 0.02);
  clipGeo.translate(0.47, -2.14, chestZ(0.47, -2.14) + 0.055);
  add(spine, local(clipGeo, spine), mat.pearl);
  // ecusonul cu numele, pe partea dreaptă a pieptului (stânga ecranului)
  const badge = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.17), m.badge);
  badge.name = 'Badge';
  const bp = new THREE.Vector3(-0.5, -2.2, chestZ(-0.5, -2.2) + 0.03);
  badge.position.copy(bp).sub(spine.userData.abs);
  badge.rotation.set(-0.12, -0.32, 0.03);          // urmează panta și curbura pieptului
  spine.add(badge);

  // ---- brațele -------------------------------------------------------------
  const joints = { hips, spine, neck };
  for (const s of [1, -1]) {
    const S = s > 0 ? 'L' : 'R';
    const shoulder = pivot(spine, BODY.shoulder(s), `Shoulder${S}`);
    const deltoid = add(shoulder, new THREE.SphereGeometry(0.27, 28, 20), m.coat);
    deltoid.scale.set(0.95, 0.9, 1.02);
    deltoid.position.y = -0.02;
    add(shoulder, loftGeometry([
      { y: 0.02, rx: 0.25, rz: 0.27, p: 2 }, { y: -0.9, rx: 0.23, rz: 0.245, p: 2 },
      { y: -1.9, rx: 0.2, rz: 0.21, p: 2 },
    ], { radial: 28, rows: 5 }), m.coat);
    const elbow = pivot(shoulder, BODY.shoulder(s).add(new THREE.Vector3(0, -BODY.upperArm, 0)), `Elbow${S}`);
    add(elbow, new THREE.SphereGeometry(0.205, 24, 16), m.coat);
    add(elbow, loftGeometry([
      { y: 0, rx: 0.2, rz: 0.205, p: 2 }, { y: -0.6, rx: 0.195, rz: 0.2, p: 2 },
      { y: -1.5, rx: 0.165, rz: 0.17, p: 2 }, { y: -1.70, rx: 0.17, rz: 0.175, p: 2 },
    ], { radial: 28, rows: 5 }), m.coat);
    add(elbow, loftGeometry([                       // manșeta verde
      { y: -1.5, rx: 0.172, rz: 0.177, p: 2 }, { y: -1.72, rx: 0.18, rz: 0.185, p: 2 },
    ], { radial: 28, rows: 2 }), m.trim);
    const wrist = pivot(elbow, elbow.userData.abs.clone().add(new THREE.Vector3(0, -BODY.forearm, 0)), `Wrist${S}`);
    wrist.add(buildHand(s, skin));
    Object.assign(joints, { [`shoulder${S}`]: shoulder, [`elbow${S}`]: elbow, [`wrist${S}`]: wrist });

    // ---- picioarele: pantaloni + pantofi ---------------------------------
    const hip = pivot(hips, BODY.hip(s), `Hip${S}`);
    add(hip, loftGeometry([
      { y: 0.25, rx: 0.42, rz: 0.44, p: 2 }, { y: -1.2, rx: 0.36, rz: 0.37, p: 2 },
      { y: -2.6, rx: 0.26, rz: 0.27, p: 2 },
    ], { radial: 32, rows: 5 }), m.pants);
    const knee = pivot(hip, BODY.hip(s).add(new THREE.Vector3(0, -BODY.thigh, 0)), `Knee${S}`);
    add(knee, new THREE.SphereGeometry(0.262, 24, 16), m.pants);
    add(knee, loftGeometry([
      { y: 0, rx: 0.262, rz: 0.27, p: 2 }, { y: -0.8, rx: 0.265, rz: 0.285, cz: -0.02, p: 2 },
      { y: -2.2, rx: 0.2, rz: 0.21, p: 2 }, { y: -2.55, rx: 0.215, rz: 0.225, p: 2 },
    ], { radial: 32, rows: 5 }), m.pants);
    const ankle = pivot(knee, knee.userData.abs.clone().add(new THREE.Vector3(0, -BODY.shin, 0)), `Ankle${S}`);
    const sock = add(ankle, new THREE.CylinderGeometry(0.15, 0.16, 0.25, 20), skin);
    sock.position.y = -0.05;
    buildClog(ankle, s, m, skin);
    Object.assign(joints, { [`hip${S}`]: hip, [`knee${S}`]: knee, [`ankle${S}`]: ankle });
  }

  for (const j of Object.values(joints)) j.userData.rest = j.rotation.clone();
  hips.userData.restPos = hips.position.clone();
  return { root, hips, joints, neckSocket: neck };
}
