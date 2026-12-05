/**
 * Avatar 3D procedural, generat integral din cod (fără fișiere externe).
 *
 * Gura are MORPH TARGETS (blendshape-uri) cu nume standard Apple ARKit:
 *   jawOpen, mouthFunnel, mouthPucker, mouthClose, mouthShrugLower,
 *   mouthSmileLeft/Right, mouthStretchLeft/Right, mouthUpperUpLeft/Right
 * Același controller care animă acest avatar poate anima și orice model
 * .GLB cu blendshape-uri ARKit (Character Creator, Avaturn, Blender etc.).
 *
 * Tehnici de grafică folosite:
 *  - geometrie parametrică (cap deformat dintr-o sferă, buze ca suprafață
 *    parametrizată (θ, s) în jurul gurii);
 *  - morph targets RELATIVE (delta poziții + delta normale) calculate analitic;
 *  - STENCIL BUFFER: deschiderea gurii este un „portal” — un poligon care
 *    scrie 1 în stencil; pielea capului se desenează doar unde stencil ≠ 1,
 *    iar interiorul gurii (dinți, limbă) doar unde stencil = 1. Astfel nu
 *    trebuie să tăiem o gaură reală în mesh-ul capului.
 */
import * as THREE from 'three';
import { buildBody } from './body.js';
import { BodyAnimator } from './gestures.js';

export const MOUTH_Y = -0.42;

/**
 * Aspectul avatarului, după portretul de referință „Andreea-aprobs.png”:
 * păr castaniu-blond cu rădăcini închise, ochi căprui, ten deschis,
 * halat alb cu guler și manșete verzi, cercei-perlă.
 */
const LOOK = {
  skin: 0xf1c8aa,
  lips: 0xd98a92,
  iris: 0x6a4428,
  brows: 0x5a4031,
  hairRoot: 0x2a1c14,
  hairMid: 0x6b5641,
  hairTip: 0xb8a07e,
  coat: 0xf2f2ee,
  coatTrim: 0x2f9a48,
  seam: 0xb9c0c6,
  pearl: 0xf6f1ea,
  frame: 0x5e2348,      // ramele ochelarilor: mov-prună
  pants: 0x2a3142,      // pantaloni bleumarin închis
  shoe: 0xf3f0ea,       // teniși albi...
  sole: 0x5e2348,       // ...cu talpă mov-prună, asortată cu ochelarii
};

const smoothstep = (e0, e1, x) => {
  const t = THREE.MathUtils.clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const gauss = (dx, dy, s) => Math.exp(-(dx * dx + dy * dy) / (2 * s * s));

// ---------------------------------------------------------------------------
// Forma capului: sferă unitară -> elipsoid cu bărbie, pomeți și orbite
// ---------------------------------------------------------------------------
function deformHead(n) {
  let x = n.x * 0.80, y = n.y * (n.y < 0 ? 0.96 : 1.0), z = n.z * 0.90;
  // față ovală, ca în portret: maxilarul se îngustează spre o bărbie mică (formă de V)
  x *= 1 - 0.30 * smoothstep(-0.12, -0.96, y) ** 1.3;
  const jaw = smoothstep(-0.05, -1.0, y);         // 0 deasupra pomeților, 1 la bărbie
  if (z < 0) z *= 1.07;                          // ceafă
  if (z > 0) z *= 1 - 0.05 * jaw;
  let d = 0;
  if (n.z > 0) {
    for (const sx of [-1, 1]) {
      d -= 0.060 * gauss(x - sx * 0.29, y - 0.09, 0.12);   // orbite (ochi mari)
      d += 0.016 * gauss(x - sx * 0.30, y - 0.28, 0.09);   // arcade
      d += 0.016 * gauss(x - sx * 0.38, y + 0.12, 0.12);   // pomeți
      d -= 0.010 * gauss(x - sx * 0.42, y + 0.45, 0.13);   // obraji supli
    }
    d += 0.024 * gauss(x, y + 0.86, 0.12);                 // bărbie
  }
  return new THREE.Vector3(x + n.x * d, y + n.y * d, z + n.z * d);
}

function deformedSphere(radius, ws, hs, phiStart, phiLen, thetaStart, thetaLen) {
  const g = new THREE.SphereGeometry(1, ws, hs, phiStart, phiLen, thetaStart, thetaLen);
  const pos = g.attributes.position;
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    n.fromBufferAttribute(pos, i).normalize();
    const p = deformHead(n).multiplyScalar(radius);
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  g.computeVertexNormals();
  return g;
}

/** Eșantionează suprafața frontală a capului: z = f(x, y), prin raycasting pe o grilă. */
function buildSurfaceSampler() {
  const proxy = new THREE.Mesh(
    deformedSphere(1, 44, 34, Math.PI / 2 - 1.15, 2.3, 0.85, 1.85),
    new THREE.MeshBasicMaterial());
  const x0 = -0.55, x1 = 0.55, y0 = -0.85, y1 = 0.50, nx = 45, ny = 55;
  const grid = new Float32Array(nx * ny);
  const ray = new THREE.Raycaster();
  const origin = new THREE.Vector3(), dir = new THREE.Vector3(0, 0, -1);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      origin.set(x0 + (x1 - x0) * i / (nx - 1), y0 + (y1 - y0) * j / (ny - 1), 5);
      ray.set(origin, dir);
      const hit = ray.intersectObject(proxy, false)[0];
      grid[j * nx + i] = hit ? hit.point.z : 0;
    }
  }
  proxy.geometry.dispose();
  return (x, y) => {
    const fx = THREE.MathUtils.clamp((x - x0) / (x1 - x0) * (nx - 1), 0, nx - 1.001);
    const fy = THREE.MathUtils.clamp((y - y0) / (y1 - y0) * (ny - 1), 0, ny - 1.001);
    const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
    const g = (a, b) => grid[b * nx + a];
    return (g(i, j) * (1 - tx) + g(i + 1, j) * tx) * (1 - ty)
         + (g(i, j + 1) * (1 - tx) + g(i + 1, j + 1) * tx) * ty;
  };
}

// ---------------------------------------------------------------------------
// Buzele: parametrizare (θ, s). θ = unghiul în jurul gurii (0 = colțul din
// stânga personajului, +x), s = 0 marginea interioară ... 1 marginea exterioară.
// ---------------------------------------------------------------------------
const LIP_TARGETS = [
  'jawOpen', 'mouthFunnel', 'mouthPucker', 'mouthClose', 'mouthShrugLower',
  'mouthSmileLeft', 'mouthSmileRight', 'mouthStretchLeft', 'mouthStretchRight',
  'mouthUpperUpLeft', 'mouthUpperUpRight',
];

const MOUTH_W = 0.19;

function lipBase(c, sn, s) {
  const up = sn >= 0;
  // conturul interior: o fantă aproape închisă
  const ui = MOUTH_W * c;
  const vi = sn * (up ? 0.003 : 0.002);
  // conturul exterior, cu „arcul lui Cupidon” pe buza de sus
  const ac = Math.abs(c);
  const hUp = 0.058 + 0.012 * Math.exp(-((ac - 0.25) ** 2) / 0.02) - 0.012 * Math.exp(-(c * c) / 0.004);
  const uo = (MOUTH_W + 0.028) * c;
  const vo = sn * (up ? hUp : 0.074);
  // volumul buzelor (proeminența pe z)
  const bulge = 0.004 + 0.030 * Math.pow(Math.sin(Math.PI * s), 0.8) * (1 - 0.6 * ac ** 4)
              + 0.012 * (1 - s) ** 2;
  return [ui + (uo - ui) * s, vi + (vo - vi) * s, bulge];
}

/** Deplasarea (du, dv, dz, dvJaw) a unui punct de pe buze pentru un blendshape cu greutate 1. */
function lipDelta(name, c, sn, s) {
  const up = Math.max(0, sn), low = Math.max(0, -sn), inner = 1 - s, ac = Math.abs(c);
  const L = Math.max(0, c), R = Math.max(0, -c);
  switch (name) {
    case 'jawOpen':
      return [-0.015 * c, 0.008 * up, -0.025 * low, -0.17 * Math.pow(low, 0.8)];
    case 'mouthFunnel':
      return [-0.055 * c, (0.030 * up - 0.030 * low) * inner + 0.012 * sn * s,
              0.045 * (1 - 0.5 * ac), 0];
    case 'mouthPucker':
      return [-0.085 * c, (0.004 * up - 0.004 * low) * inner + 0.016 * sn * s,
              0.065 * (1 - 0.45 * ac), 0];
    case 'mouthClose':
      return [0, (-0.006 * up + 0.004 * low) * inner - 0.012 * up * s + 0.014 * low * s, 0.010, 0];
    case 'mouthShrugLower':
      return [0, 0.026 * low, -0.020 * low * (1 - 0.5 * s), 0];
    case 'mouthSmileLeft':
    case 'mouthSmileRight': {
      // colțurile se ridică mult, iar curbura se întinde spre mijloc (exponent mic)
      const w = Math.pow(name.endsWith('Left') ? L : R, 2.2);
      return [0.035 * w * Math.sign(c), 0.075 * w, -0.025 * w, 0];
    }
    case 'mouthStretchLeft':
    case 'mouthStretchRight': {
      const w = Math.pow(name.endsWith('Left') ? L : R, 2);
      return [0.040 * w * Math.sign(c),
              -0.015 * w ** 1.5 - 0.012 * sn * s * w + 0.5 * (0.014 * up - 0.012 * low) * inner,
              -0.008 * w, 0];
    }
    case 'mouthUpperUpLeft':
    case 'mouthUpperUpRight': {
      const side = name.endsWith('Left') ? smoothstep(-0.35, 0.35, c) : smoothstep(0.35, -0.35, c);
      return [0, 0.055 * up * (1 - c * c) * side, 0.006 * up * side, 0];
    }
    default:
      return [0, 0, 0, 0];
  }
}

/**
 * Construiește o geometrie cu morph targets. `place(params, target)` întoarce
 * poziția vârfului pentru starea neutră (target = null) sau pentru un target.
 * Normalele targeturilor sunt recalculate, ca iluminarea să urmeze deformarea.
 */
function geometryWithMorphs(params, index, targets, place) {
  const build = (target) => {
    const g = new THREE.BufferGeometry();
    const arr = new Float32Array(params.length * 3);
    params.forEach((p, i) => arr.set(place(p, target), i * 3));
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    return g;
  };
  const base = build(null);
  const bp = base.attributes.position.array, bn = base.attributes.normal.array;
  base.morphAttributes.position = [];
  base.morphAttributes.normal = [];
  for (const t of targets) {
    const g = build(t);
    const dp = g.attributes.position.array.map((v, i) => v - bp[i]);
    const dn = g.attributes.normal.array.map((v, i) => v - bn[i]);
    const ap = new THREE.Float32BufferAttribute(dp, 3); ap.name = t;
    const an = new THREE.Float32BufferAttribute(dn, 3); an.name = t;
    base.morphAttributes.position.push(ap);
    base.morphAttributes.normal.push(an);
    g.dispose();
  }
  base.morphTargetsRelative = true;
  return base;
}

/** Amestec de trei culori: rădăcină (t = 0) -> mijloc -> vârfuri (t = 1). */
function hairColor(t, out) {
  const root = new THREE.Color(LOOK.hairRoot), mid = new THREE.Color(LOOK.hairMid);
  const tip = new THREE.Color(LOOK.hairTip);
  t = THREE.MathUtils.clamp(t, 0, 1);
  return t < 0.5 ? out.copy(root).lerp(mid, t * 2) : out.copy(mid).lerp(tip, t * 2 - 1);
}

/** Variație pe șuvițe (pseudo-zgomot din sinusoide), în jurul lui 0. */
const strands = (a, k = 1) => k * (0.10 * Math.sin(23 * a) + 0.07 * Math.sin(57 * a + 1.3)
                                  + 0.05 * Math.sin(97 * a + 0.4));

/**
 * Părul lung până la umeri: suprafață parametrică (ψ, v) în jurul capului.
 * ψ = unghiul față de direcția feței (atan2(x, z)), v = 0 la tâmple ... 1 la vârfuri.
 * Pe partea dreaptă a personajului (−x) părul e dat după ureche, ca în portret.
 */
// dreapta personajului: părul e dat după ureche; stânga: încadrează fața (ca în portret)
const LEN = { psi0: 1.42, psi1: Math.PI * 2 - 1.95 };
/** Raza orizontală a calotei părului (cel puțin grosimea părului peste piele) la (ψ, y). */
const horizShell = (psi, ny) => {
  const k = Math.sqrt(1 - ny * ny);
  const n = new THREE.Vector3(Math.sin(psi) * k, ny, Math.cos(psi) * k);
  const p = deformHead(n).multiplyScalar(Math.max(1.03, hairShell(n).scale));
  return Math.hypot(p.x, p.z);
};

/**
 * Punct pe suprafața lungimilor: u = 0 (marginea din față, stânga personajului)
 * ... 1 (în spatele urechii drepte), v = 0 sub calotă ... 1 la vârfuri.
 * `radial` scalează distanța față de axa capului (straturi de fire).
 */
function lengthsPoint(u, v, radial = 1) {
  const front = LEN.psi0 - 0.4 * smoothstep(0.3, 1, v);      // șuvițele din față coboară spre obraz
  const psi = THREE.MathUtils.lerp(front, LEN.psi1, u);
  const edge = Math.min(psi - front, LEN.psi1 - psi) / 0.35;      // 0 la marginile din față
  // vârfuri în trepte (tunsoare „layered”), șuvițele din față mai scurte
  // vârfuri în trepte (tunsoare „layered”), șuvițele din față mai scurte
  const yEnd = -1.08 + 0.05 * Math.sin(7 * psi) + 0.035 * Math.sin(19 * psi + 1)
             + 0.02 * Math.sin(43 * psi + 2) + 0.10 * (1 - smoothstep(0, 1, edge));
  // pornesc de pe creștet și URMEAZĂ calota (fără treaptă) până la partea cea mai lată
  // a capului; de acolo cad drept, cu o evazare foarte mică la vârfuri
  const y = THREE.MathUtils.lerp(0.72, yEnd, v);
  // volum: lungimile stau „umflate” pe lângă cap, iar vârfurile se întorc ușor în afară
  const r = horizShell(psi, THREE.MathUtils.clamp(y, 0, 0.95)) * 1.004
          * (1 + 0.05 * smoothstep(0.3, -0.3, y) + 0.13 * smoothstep(-0.45, -1.1, y) ** 1.5) * radial;
  return { p: new THREE.Vector3(Math.sin(psi) * r, y, Math.cos(psi) * r), psi };
}

/**
 * Stratul de sub fire (suprafață continuă, mai închisă la culoare): umple
 * golurile dintre fire, ca să nu se vadă prin păr. vMax < 1: firele depășesc
 * stratul, deci vârfurile rămân fire separate.
 */
function hairLengthsGeometry({ vMax = 0.86, dark = 0.85 } = {}) {
  const NA = 120, NV = 36;
  const pos = [], col = [], idx = [];
  const c = new THREE.Color();
  for (let j = 0; j <= NV; j++) {
    const v = (j / NV) * vMax;
    for (let i = 0; i <= NA; i++) {
      const { p, psi } = lengthsPoint(0.05 + 0.92 * i / NA, v, 0.995);
      pos.push(p.x, p.y, p.z);
      hairColor(0.48 + 0.45 * smoothstep(0.1, 1.0, v) + strands(psi * 1.7, 0.4), c).multiplyScalar(dark);
      col.push(c.r, c.g, c.b);
    }
  }
  for (let j = 0; j < NV; j++) {
    for (let i = 0; i < NA; i++) {
      const a = j * (NA + 1) + i, b = a + 1, d = a + NA + 1, e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * Calota părului pe direcția n (vector unitar din centrul capului): linia părului
 * și factorul de scară față de piele. Sub linia părului scara e < 1 (ascuns sub piele).
 */
function hairShell(n) {
  const front = (n.z + 1) / 2;                           // 0 = spate, 1 = față
  const az = Math.abs(Math.atan2(n.x, n.z));              // 0 = față, π/2 = lateral
  // linia părului: arc înalt deasupra frunții (frunte înaltă), coboară spre tâmple
  const hairline = THREE.MathUtils.lerp(-0.42, 0.48, front ** 1.6)
                 + 0.20 * Math.exp(-(az ** 2) / (2 * 0.62 ** 2))
                 + 0.30 * Math.exp(-((az - 1.62) ** 2) / (2 * 0.32 ** 2));   // decupaj urechi
  // grosimea crește treptat de la linia părului: părul pornește din piele, fără bordură
  // volumul crește TREPTAT de la linia părului (fără „streașină” peste frunte)
  const h = smoothstep(hairline - 0.02, hairline + 0.24, n.y);
  // păr TAPAT, ca în portret: creștet înalt pieptănat pe spate, volum pe lateral
  const volume = 1.04 + 0.02 * Math.max(0, n.y) ** 1.5
               + 0.10 * smoothstep(-0.2, 0.3, n.y) * (1 - n.y * n.y)              // volum lateral
               + 0.07 * gauss(0, n.y - 0.6, 0.3) * (1 - Math.abs(n.z) ** 2)       // creștet rotunjit
               // „pouf”-ul tapat, ușor spre stânga personajului (+x)
               + 0.13 * gauss(n.x - 0.08, n.y - 0.72, 0.42) * smoothstep(-0.4, 0.6, n.z);
  return { hairline, scale: THREE.MathUtils.lerp(0.96, volume, h) };
}

/** Direcția unitară la azimutul az (0 = față, + spre stânga personajului) și înălțimea y. */
const dirAt = (az, y) => {
  const k = Math.sqrt(1 - y * y);
  return new THREE.Vector3(Math.sin(az) * k, y, Math.cos(az) * k);
};

/** Generator pseudo-aleator cu sămânță (mulberry32): același păr la fiecare rulare. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * FIRE DE PĂR ca panglici foarte subțiri (2 vârfuri pe fiecare punct al firului).
 * Pentru fiecare punct: T = direcția firului, N = normala (spre exterior,
 * ortogonalizată față de T), B = T × N = lățimea panglicii.
 * Atributul `tangent` primește direcția B (PE LÂNGĂ fir): materialul fizic
 * anizotrop întinde reflexia luminii de-a lungul lui B, deci apare banda de
 * luciu perpendiculară pe fire, ca la părul real (modelul Kajiya–Kay).
 */
class StrandBuilder {
  constructor() { this.pos = []; this.nor = []; this.col = []; this.tan = []; this.uv = []; this.idx = []; }

  /** pts: Vector3[], outward(p) -> direcția „afară”, color(t, c) colorează la t ∈ [0, 1]. */
  add(pts, outward, w0, w1, color) {
    const n = pts.length, base = this.pos.length / 3;
    const T = new THREE.Vector3(), N = new THREE.Vector3(), B = new THREE.Vector3(), c = new THREE.Color();
    for (let k = 0; k < n; k++) {
      const t = k / (n - 1), p = pts[k];
      T.subVectors(pts[Math.min(n - 1, k + 1)], pts[Math.max(0, k - 1)]).normalize();
      N.copy(outward(p));
      N.addScaledVector(T, -N.dot(T)).normalize();
      B.crossVectors(T, N).normalize();
      const w = THREE.MathUtils.lerp(w0, w1, t ** 0.8) / 2;
      color(t, c);
      for (const s of [-1, 1]) {
        this.pos.push(p.x + B.x * s * w, p.y + B.y * s * w, p.z + B.z * s * w);
        this.nor.push(N.x, N.y, N.z);
        this.tan.push(B.x, B.y, B.z, 1);
        this.col.push(c.r, c.g, c.b);
        this.uv.push(t, s > 0 ? 1 : 0);
      }
    }
    for (let k = 0; k < n - 1; k++) {
      const a = base + 2 * k, b = a + 1, cc = a + 2, d = a + 3;
      this.idx.push(a, b, cc, b, d, cc);
    }
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('tangent', new THREE.Float32BufferAttribute(this.tan, 4));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    return g;
  }
}

/** Linia părului la azimutul az (iterăm: hairline depinde ușor de y). */
function hairlineAt(az) {
  let y = 0.5;
  for (let k = 0; k < 6; k++) y = hairShell(dirAt(az, y)).hairline + 0.05;
  return y;
}

/**
 * Tot părul, ca fire:
 *  A) creștetul: fire care pornesc din scalp (de la linia părului în sus) și
 *     sunt pieptănate peste cap spre ceafă, cu un moț ușor spre stânga;
 *  B) lungimile: fire care cad pe suprafața lungimilor până la umeri.
 * Firele sunt grupate în ȘUVIȚE (clumps): firele unei șuvițe au aceeași
 * ondulație și se strâng spre vârfuri; straturile interioare sunt mai închise
 * (ocluzie ambientală aproximată). Vârfurile au lungimi diferite.
 */
function hairStrandsGeometry({ top = 4200, lengths = 5600 } = {}) {
  const rnd = seeded(20261107);
  const sb = new StrandBuilder();
  const tmp = new THREE.Color();
  const shade = (c, k) => c.multiplyScalar(k);

  // ---- A) creștetul ----------------------------------------------------------
  const CLA = 80, SA = 18;
  const phaseA = Array.from({ length: CLA }, () => rnd() * Math.PI * 2);
  const toneA = Array.from({ length: CLA }, () => (rnd() < 0.22 ? 0.3 : 0.0) + 0.12 * rnd());
  const center = new THREE.Vector3();
  const UP35 = new THREE.Vector3(0, 0.35, 0);
  for (let i = 0; i < top; i++) {
    const ci = Math.floor(rnd() * CLA);
    const az = THREE.MathUtils.lerp(-1.75, 1.75, (ci + 0.5 + (rnd() - 0.5) * 1.4) / CLA);   // până la tâmple
    const hl = hairlineAt(az);
    const yRoot = THREE.MathUtils.lerp(hl + 0.015, 0.97, rnd() ** 2.6);   // mai dese la linia părului
    const start = dirAt(az, Math.min(0.985, yRoot));
    const sgn = az > 0.03 ? 1 : az < -0.03 ? -1 : (rnd() < 0.5 ? -1 : 1);
    const end = dirAt(sgn * Math.PI - az * 0.55 + (rnd() - 0.5) * 0.12,
      0.04 + 0.16 * rnd() - 0.08 * Math.abs(az));
    const layer = rnd();
    const ph = phaseA[ci] + 0.4 * rnd();
    const path = end.clone().sub(start);
    const pts = [];
    const n = new THREE.Vector3(), side = new THREE.Vector3();
    for (let k = 0; k <= SA; k++) {
      const t = k / SA;
      n.copy(start).lerp(end, t).normalize();
      side.crossVectors(n, path).normalize();
      n.addScaledVector(side, 0.01 * Math.sin(5 * t + ph) * smoothstep(0, 0.4, t)).normalize();
      // fire culcate pe calotă (păr lins): ridicare foarte mică, fără moț
      const lift = 0.0025 + 0.004 * layer * smoothstep(0, 0.3, t);
      pts.push(deformHead(n).multiplyScalar(hairShell(n).scale + lift));
    }
    const tone = toneA[ci] + 0.06 * (rnd() - 0.5);
    const depth = 0.62 + 0.38 * layer;
    sb.add(pts, (p) => center.copy(p).normalize().add(UP35).normalize(), 0.012, 0.004, (t, c) =>
      shade(hairColor(0.3 + tone + 0.25 * t, c), depth * (0.85 + 0.15 * smoothstep(0, 0.15, t))));
  }

  // ---- B) lungimile --------------------------------------------------------
  const CLB = 170, SB = 26;
  const phaseB = Array.from({ length: CLB }, () => rnd() * Math.PI * 2);
  const toneB = Array.from({ length: CLB }, () => 0.12 * (rnd() - 0.5) + (rnd() < 0.2 ? 0.12 : 0));
  const out = new THREE.Vector3();
  const FRONT = new THREE.Vector3(0, 0, 1);
  for (let i = 0; i < lengths; i++) {
    const ci = Math.floor(rnd() * CLB);
    const uc = (ci + 0.5) / CLB;
    const u0 = uc + (rnd() - 0.5) * 1.5 / CLB;
    const layer = rnd();
    const radial = 1.006 + 0.03 * layer;                                          // straturi = volum
    const vEnd = 0.88 + 0.12 * rnd() - 0.06 * (1 - smoothstep(0, 0.12, uc));   // vârfuri neregulate
    const ph = phaseB[ci] + 0.5 * rnd();
    const pts = [];
    for (let k = 0; k <= SB; k++) {
      const v = vEnd * k / SB;
      const u = uc + (u0 - uc) * (1 - 0.45 * smoothstep(0.45, 1, v));           // șuvițele se strâng la vârf
      const wave = 0.008 * Math.sin(8 * v + ph) * smoothstep(0.15, 0.6, v);
      pts.push(lengthsPoint(THREE.MathUtils.clamp(u, 0, 1), v, radial + wave).p);
    }
    const tone = toneB[ci] + 0.05 * (rnd() - 0.5);
    const frontDark = 0.22 * (1 - smoothstep(0.02, 0.14, uc));   // marginea din față: vârfuri mai puțin decolorate
    const depth = 0.55 + 0.45 * layer;
    const psi = lengthsPoint(THREE.MathUtils.clamp(u0, 0, 1), 0).psi;
    // marginea din față: normalele se întorc spre privitor (altfel firele văzute din
    // profil ar avea reflexie Fresnel albă, ca o dungă)
    const toFront = 0.9 * (1 - smoothstep(0, 0.12, uc));
    sb.add(pts, (p) => out.set(p.x, 0.12, p.z).normalize().add(FRONT.clone().multiplyScalar(toFront)).normalize(),
      0.013, 0.004, (t, c) => {
      const v = vEnd * t;
      // rădăcinile au aceeași nuanță ca firele de pe creștet; vârfurile mai deschise (balayage)
      hairColor(0.48 + tone + (0.45 - frontDark) * smoothstep(0.1, 1, v) + strands(psi * 1.7, 0.4), c);
      return shade(c, THREE.MathUtils.lerp(1, depth, smoothstep(0.05, 0.4, v)));   // rădăcinile: fără „ocluzie”
    });
  }
  return sb.geometry();
}

/**
 * Sprâncenele ca fire scurte: rădăcinile pe o bandă arcuită; la capătul
 * interior firele cresc în sus, spre coadă se culcă spre tâmplă.
 */
function browStrandsGeometry(sx, surf) {
  const rnd = seeded(sx > 0 ? 11 : 23);
  const sb = new StrandBuilder();
  const base = new THREE.Color(LOOK.brows);
  const browY = (t) => 0.285 + 0.055 * Math.sin(Math.PI * (0.1 + 0.8 * t)) - 0.01 * t;
  const fwd = new THREE.Vector3(0, 0, 1);
  for (let i = 0; i < 150; i++) {
    const t = rnd();
    const x0 = sx * (0.16 + 0.24 * t);
    const thick = 0.026 * (1 - 0.55 * t);
    const y0 = browY(t) + (rnd() - 0.5) * thick * 2;
    const ang = THREE.MathUtils.lerp(1.25, 0.25, smoothstep(0, 0.6, t)) + (rnd() - 0.5) * 0.35;
    const len = 0.045 + 0.03 * rnd();
    const pts = [];
    for (let k = 0; k <= 4; k++) {
      const s = (k / 4) * len, bend = -0.25 * (k / 4) ** 2;
      const x = x0 + sx * Math.cos(ang + bend) * s, y = y0 + Math.sin(ang + bend) * s;
      pts.push(new THREE.Vector3(x, y, surf(x, y) + 0.011 + 0.004 * k / 4));
    }
    const k = 0.75 + 0.4 * rnd();
    sb.add(pts, () => fwd, 0.008, 0.002, (tt, c) => c.copy(base).multiplyScalar(k * (1.1 - 0.25 * tt)));
  }
  const g = sb.geometry();
  g.deleteAttribute('tangent');
  return g;
}

/**
 * Genele ca fire curbate, pe marginea pleoapei de sus (coordonatele ochiului:
 * marginea pleoapei este cercul de rază LID_R·sin(1.05) la înălțimea LID_R·cos(1.05)).
 */
function lashStrandsGeometry() {
  const rnd = seeded(5);
  const sb = new StrandBuilder();
  const rim = LID_R * Math.sin(1.05), y0 = LID_R * Math.cos(1.05);
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < 46; i++) {
    const phi = THREE.MathUtils.lerp(-1.25, 1.25, (i + rnd() * 0.8) / 46);
    const o = new THREE.Vector3(Math.sin(phi), 0, Math.cos(phi));
    const len = 0.026 + 0.024 * (1 - (phi / 1.3) ** 2) + 0.008 * rnd();   // mai lungi la mijloc
    const pts = [];
    for (let k = 0; k <= 5; k++) {
      const t = k / 5;
      const r = rim + 0.002 + len * t * 0.85;
      pts.push(new THREE.Vector3(o.x * r, y0 - 0.004 + len * (0.15 * t + 0.85 * t * t), o.z * r));
    }
    sb.add(pts, () => up, 0.0045, 0.0012, (t, c) => c.setRGB(0.02, 0.015, 0.012));
  }
  const g = sb.geometry();
  g.deleteAttribute('tangent');
  return g;
}

/**
 * Textura irisului, desenată procedural pe un canvas în coordonate POLARE:
 * x = unghiul în jurul pupilei, y = distanța de la centru (sus) la limb (jos),
 * exact cum mapează UV-ul calotei sferice a irisului. Căprui: inel auriu-chihlimbar
 * lângă pupilă (colereta), fibre radiale deschise/închise, cripte, limb întunecat.
 */
function irisTexture() {
  const W = 1024, H = 256;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const rnd = seeded(77);
  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0.0, '#120a06');
  grad.addColorStop(0.34, '#1c0f07');
  grad.addColorStop(0.38, '#9c6a2c');
  grad.addColorStop(0.48, '#b98443');
  grad.addColorStop(0.58, '#7d4f26');
  grad.addColorStop(0.78, '#5e3a1c');
  grad.addColorStop(0.9, '#3e2411');
  grad.addColorStop(0.97, '#1e1009');
  grad.addColorStop(1.0, '#140a05');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  // fibrele radiale (stroma)
  for (let i = 0; i < 2200; i++) {
    const x = rnd() * W, light = rnd() < 0.55;
    const y0 = H * (0.37 + rnd() * 0.12), y1 = H * (0.7 + rnd() * 0.28);
    g.strokeStyle = light ? `rgba(226,168,98,${0.06 + 0.14 * rnd()})` : `rgba(28,14,6,${0.08 + 0.16 * rnd()})`;
    g.lineWidth = 1 + 2.5 * rnd();
    g.beginPath();
    g.moveTo(x, y0);
    g.bezierCurveTo(x + (rnd() - 0.5) * 14, y0 + (y1 - y0) * 0.33, x + (rnd() - 0.5) * 14, y0 + (y1 - y0) * 0.66,
      x + (rnd() - 0.5) * 10, y1);
    g.stroke();
  }
  // criptele: mici goluri întunecate în stromă
  for (let i = 0; i < 70; i++) {
    g.fillStyle = `rgba(30,14,6,${0.25 + 0.3 * rnd()})`;
    g.beginPath();
    g.ellipse(rnd() * W, H * (0.5 + 0.3 * rnd()), 4 + 8 * rnd(), 2 + 4 * rnd(), 0, 0, Math.PI * 2);
    g.fill();
  }
  // colereta: un contur zimțat, auriu, în jurul pupilei
  g.strokeStyle = 'rgba(214,160,80,0.55)';
  g.lineWidth = 3;
  g.beginPath();
  for (let x = 0; x <= W; x += 8) g.lineTo(x, H * (0.5 + 0.03 * Math.sin(x * 0.11) + 0.015 * Math.sin(x * 0.37)));
  g.stroke();
  // limbul: inel întunecat, cu margine difuză
  const limb = g.createLinearGradient(0, H * 0.84, 0, H);
  limb.addColorStop(0, 'rgba(10,5,2,0)');
  limb.addColorStop(1, 'rgba(10,5,2,0.85)');
  g.fillStyle = limb;
  g.fillRect(0, H * 0.84, W, H * 0.16);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Clipitul ca MORPH TARGET: ținta este pleoapa rotită cu BLINK_ANGLE în jurul
 * axei x a ochiului (delta poziții + delta normale). Morph-ul interpolează
 * liniar, adică pe coarda arcului: la jumătatea clipitului vârfurile ajung la
 * cos(BLINK_ANGLE / 2) ≈ 0.88 din rază, adică 0.88 · LID_R ≈ 0.105, practic cât
 * raza irisului (0.1062). De aceea LID_R e puțin mai mare decât globul ocular
 * (0.105): pleoapa doar atinge irisul la mijlocul clipitului (~0.05 s), invizibil.
 */
const LID_OPEN = -0.06;       // rotația pleoapei în repaus: ochi larg deschiși, privire vioaie
const BLINK_ANGLE = 1.0;      // închisă la 0.94 rad
const LID_R = 0.120;
const EYE_SCALE = 1.25;
const LID_ARCH = 0.35;        // marginea pleoapei coboară spre colțuri: conturul ochiului e un arc

/** Curbează în arc marginea pleoapei (și genele): y scade cu x² spre colțurile ochiului. */
function archLid(geometry) {
  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    pos.setY(i, pos.getY(i) - LID_ARCH * x * x / LID_R);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function blinkMorph(geometry, name) {
  const rot = new THREE.Matrix4().makeRotationX(BLINK_ANGLE);
  const delta = (attr) => {
    const out = new Float32Array(attr.count * 3);
    const v = new THREE.Vector3(), w = new THREE.Vector3();
    for (let i = 0; i < attr.count; i++) {
      v.fromBufferAttribute(attr, i);
      w.copy(v).applyMatrix4(rot).sub(v);
      out.set([w.x, w.y, w.z], i * 3);
    }
    const a = new THREE.Float32BufferAttribute(out, 3);
    a.name = name;
    return a;
  };
  geometry.morphAttributes.position = [delta(geometry.attributes.position)];
  geometry.morphAttributes.normal = [delta(geometry.attributes.normal)];
  geometry.morphTargetsRelative = true;
  return geometry;
}

/** Morph targets pe o geometrie existentă, cu o funcție de deplasare per vârf. */
function addMorphs(geometry, targets, deltaFn) {
  const pos = geometry.attributes.position;
  const p = new THREE.Vector3();
  geometry.morphAttributes.position = targets.map((t) => {
    const arr = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i);
      const d = deltaFn(t, p);
      arr[i * 3] = d[0]; arr[i * 3 + 1] = d[1]; arr[i * 3 + 2] = d[2];
    }
    const attr = new THREE.Float32BufferAttribute(arr, 3);
    attr.name = t;
    return attr;
  });
  geometry.morphTargetsRelative = true;
  return geometry;
}

// ---------------------------------------------------------------------------
// Construcția avatarului
// ---------------------------------------------------------------------------
export function createProceduralAvatar() {
  const surf = buildSurfaceSampler();
  const root = new THREE.Group();
  root.name = 'ProceduralAvatar';
  const head = new THREE.Group();
  head.name = 'Head';
  root.add(head);

  const mat = {
    skin: new THREE.MeshPhysicalMaterial({ color: LOOK.skin, roughness: 0.55, sheen: 0.35,
      sheenColor: new THREE.Color(0xff9e80), sheenRoughness: 0.6 }),
    lips: new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.38, clearcoat: 0.25,
      clearcoatRoughness: 0.4 }),
    hair: new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide,
      sheen: 0.25, sheenColor: new THREE.Color(0xfff0d8), sheenRoughness: 0.35 }),
    // firele de păr: reflexie ANIZOTROPĂ (banda de luciu) + sheen cald pe margini
    hairStrands: new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.28, anisotropy: 0.9,
      side: THREE.DoubleSide, sheen: 0.4, sheenColor: new THREE.Color(0xffe2b8), sheenRoughness: 0.4,
      specularIntensity: 0.9, specularColor: new THREE.Color(0xfff1dc) }),
    brows: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide }),
    lashes: new THREE.MeshStandardMaterial({ color: 0x1a1210, roughness: 0.6 }),
    lashStrands: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, side: THREE.DoubleSide }),
    sclera: new THREE.MeshPhysicalMaterial({ color: 0xf4efe8, roughness: 0.12, clearcoat: 1 }),
    iris: new THREE.MeshPhysicalMaterial({ map: irisTexture(), roughness: 0.4, clearcoat: 0.6 }),
    pupil: new THREE.MeshStandardMaterial({ color: 0x050403, roughness: 0.2 }),
    // corneea: o calotă transparentă bombată; ADITIVĂ și neagră, deci adaugă
    // doar reflexiile (mediul + luminile), fără să întunece irisul
    cornea: new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: 0.03, clearcoat: 1,
      clearcoatRoughness: 0.02, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      envMapIntensity: 1.6 }),
    glint: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    frame: new THREE.MeshPhysicalMaterial({ color: LOOK.frame, roughness: 0.35, clearcoat: 1,
      clearcoatRoughness: 0.15 }),               // acetat lucios
    lens: new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.05, clearcoat: 1,
      transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide }),
    coat: new THREE.MeshStandardMaterial({ color: LOOK.coat, roughness: 0.82 }),
    coatTrim: new THREE.MeshStandardMaterial({ color: LOOK.coatTrim, roughness: 0.7,
      side: THREE.DoubleSide }),
    seam: new THREE.MeshStandardMaterial({ color: LOOK.seam, roughness: 0.8 }),
    pearl: new THREE.MeshPhysicalMaterial({ color: LOOK.pearl, roughness: 0.15, clearcoat: 1,
      iridescence: 0.4 }),
  };
  // Interiorul gurii: se desenează DOAR unde stencil = 1 (în deschiderea gurii)
  const inside = (color, extra = {}) => new THREE.MeshStandardMaterial({
    color, roughness: 0.5, ...extra,
    stencilWrite: true, stencilRef: 1, stencilFunc: THREE.EqualStencilFunc,
    stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.KeepStencilOp,
  });
  mat.teeth = inside(0xf2ede2, { roughness: 0.3 });
  mat.tongue = inside(0xb5525a, { roughness: 0.45 });
  mat.mouthBag = inside(0x3d1014, { side: THREE.BackSide, roughness: 0.9 });
  // Pielea capului: NU se desenează unde stencil = 1
  mat.headSkin = mat.skin.clone();
  Object.assign(mat.headSkin, {
    vertexColors: true,                     // roșeața din obraji
    stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc,
    stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.KeepStencilOp,
  });

  // ---- capul (cu morph targets pentru maxilar și pomeți) -----------------
  const headGeo = deformedSphere(1, 128, 96, 0, Math.PI * 2, 0, Math.PI);
  addMorphs(headGeo, ['jawOpen', 'mouthSmileLeft', 'mouthSmileRight'], (t, p) => {
    if (t === 'jawOpen') {
      const w = smoothstep(MOUTH_Y + 0.03, MOUTH_Y - 0.07, p.y) * smoothstep(-0.1, 0.45, p.z)
              * (1 - smoothstep(0.26, 0.62, Math.abs(p.x)));
      return [0, -0.15 * w, -0.022 * w];
    }
    const sx = t.endsWith('Left') ? 1 : -1;
    const w = gauss(p.x - sx * 0.30, p.y + 0.30, 0.11) * smoothstep(0.2, 0.6, p.z);
    return [0.010 * sx * w, 0.030 * w, 0.012 * w];
  });
  // normalele morph pentru cap: aproximate prin recalcul pe ținta completă
  headGeo.morphAttributes.normal = headGeo.morphAttributes.position.map((attr) => {
    const g = headGeo.clone();
    g.morphAttributes = {};
    const pa = g.attributes.position;
    for (let i = 0; i < pa.count; i++) {
      pa.setXYZ(i, pa.getX(i) + attr.getX(i), pa.getY(i) + attr.getY(i), pa.getZ(i) + attr.getZ(i));
    }
    g.computeVertexNormals();
    const dn = g.attributes.normal.array.map((v, i) => v - headGeo.attributes.normal.array[i]);
    g.dispose();
    const out = new THREE.Float32BufferAttribute(dn, 3); out.name = attr.name;
    return out;
  });
  // vertex colors înmulțite cu culoarea pielii: alb peste tot, roz pe pomeți
  {
    const pos = headGeo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const b = 0.22 * Math.max(gauss(x - 0.40, y + 0.17, 0.10), gauss(x + 0.40, y + 0.17, 0.10))
              * smoothstep(0.1, 0.5, z);
      colors.set([1, 1 - 0.75 * b, 1 - 0.7 * b], i * 3);
    }
    headGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  const headMesh = new THREE.Mesh(headGeo, mat.headSkin);
  headMesh.name = 'HeadSkin';
  headMesh.renderOrder = 0;
  head.add(headMesh);

  // ---- buzele + „portalul” gurii ------------------------------------------
  const N = 72, RINGS = 8;
  const params = [];
  for (let k = 0; k <= RINGS; k++) {
    for (let i = 0; i < N; i++) {
      const th = (i / N) * Math.PI * 2;
      params.push({ c: Math.cos(th), sn: Math.sin(th), s: k / RINGS });
    }
  }
  const lipIndex = [];
  for (let k = 0; k < RINGS; k++) {
    for (let i = 0; i < N; i++) {
      const a = k * N + i, b = k * N + (i + 1) % N, c = (k + 1) * N + (i + 1) % N, d = (k + 1) * N + i;
      lipIndex.push(a, c, b, a, d, c);
    }
  }
  const placeLip = ({ c, sn, s }, target) => {
    let [u, v, z] = lipBase(c, sn, s);
    let jaw = 0;
    if (target) {
      const [du, dv, dz, dj] = lipDelta(target, c, sn, s);
      u += du; v += dv; z += dz; jaw = dj;
    }
    // suprafața e citită ÎNAINTE de coborârea maxilarului: buza urmează pielea maxilarului
    return [u, MOUTH_Y + v + jaw, surf(u, MOUTH_Y + v) + z];
  };
  const lipGeo = geometryWithMorphs(params, lipIndex, LIP_TARGETS, placeLip);
  // culoare: roșu în centru, se topește în culoarea pielii spre margine
  const lipCol = new THREE.Color(LOOK.lips), skinCol = new THREE.Color(LOOK.skin).convertSRGBToLinear();
  lipCol.convertSRGBToLinear();
  const colors = new Float32Array(params.length * 3);
  params.forEach(({ c, s }, i) => {
    const t = smoothstep(0.55, 1.0, s) * 0.85 + 0.15 * Math.abs(c) ** 6;
    const col = lipCol.clone().lerp(skinCol, t);
    colors.set([col.r, col.g, col.b], i * 3);
  });
  lipGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const lips = new THREE.Mesh(lipGeo, mat.lips);
  lips.name = 'Lips';
  lips.renderOrder = 10;
  head.add(lips);

  // Portalul: un evantai care umple conturul interior al buzelor (s = 0).
  const maskParams = [{ center: true }, ...params.slice(0, N)];
  const maskIndex = [];
  for (let i = 0; i < N; i++) maskIndex.push(0, 1 + i, 1 + (i + 1) % N);
  const placeMask = (p, target) => {
    if (!p.center) return placeLip(p, target);
    const acc = [0, 0, 0];
    for (const q of params.slice(0, N)) placeLip(q, target).forEach((v, i) => { acc[i] += v / N; });
    return acc;
  };
  const maskGeo = geometryWithMorphs(maskParams, maskIndex, LIP_TARGETS, placeMask);
  const mask = new THREE.Mesh(maskGeo, new THREE.MeshBasicMaterial({
    colorWrite: false, depthWrite: false, side: THREE.DoubleSide,
    stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc,
    stencilZPass: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp,
  }));
  mask.name = 'MouthPortal';
  mask.renderOrder = -10;
  head.add(mask);

  // ---- interiorul gurii --------------------------------------------------
  const zs = surf(0, MOUTH_Y);
  const jawDelta = (dy) => (t, p) => (t === 'jawOpen' ? [0, dy, -0.02] : [0, 0, 0]);

  const bag = new THREE.Mesh(new THREE.SphereGeometry(0.22, 32, 24), mat.mouthBag);
  bag.scale.set(1.1, 0.95, 1);
  bag.position.set(0, MOUTH_Y - 0.05, zs - 0.21);
  bag.renderOrder = 5;
  head.add(bag);

  const teethArc = (radius, height, thetaLen) => {
    const g = new THREE.CylinderGeometry(radius, radius * 0.96, height, 40, 1, true,
      -thetaLen / 2, thetaLen);
    return g;
  };
  const upperTeeth = new THREE.Mesh(teethArc(0.19, 0.07, 2.1), mat.teeth);
  upperTeeth.position.set(0, MOUTH_Y + 0.004, zs - 0.032 - 0.19);
  upperTeeth.renderOrder = 6;
  head.add(upperTeeth);

  const lowerGeo = addMorphs(teethArc(0.175, 0.045, 2.0), ['jawOpen'], jawDelta(-0.135));
  const lowerTeeth = new THREE.Mesh(lowerGeo, mat.teeth);
  lowerTeeth.position.set(0, MOUTH_Y - 0.045, zs - 0.045 - 0.175);
  lowerTeeth.renderOrder = 6;
  head.add(lowerTeeth);

  const tongueGeo = addMorphs(new THREE.SphereGeometry(0.12, 32, 16), ['jawOpen'], jawDelta(-0.11 / 0.45));
  const tongue = new THREE.Mesh(tongueGeo, mat.tongue);
  tongue.scale.set(1.0, 0.45, 1.1);
  tongue.position.set(0, MOUTH_Y - 0.075, zs - 0.17);
  tongue.name = 'Tongue';
  tongue.renderOrder = 6;
  head.add(tongue);

  // ---- ochii și pleoapele -------------------------------------------------
  const eyes = [];
  for (const sx of [1, -1]) {
    const ex = 0.29 * sx, ey = 0.10;
    const eye = new THREE.Group();
    eye.scale.setScalar(EYE_SCALE);          // ochi mari, ca în portret (tot ochiul, cu pleoape)
    eye.position.set(ex, ey, surf(ex, ey) - 0.072 * EYE_SCALE);
    head.add(eye);

    const ball = new THREE.Group();          // se rotește pentru direcția privirii
    eye.add(ball);
    ball.add(new THREE.Mesh(new THREE.SphereGeometry(0.105, 32, 24), mat.sclera));
    const cap = (r, len, m) => {
      const g = new THREE.SphereGeometry(r, 32, 8, 0, Math.PI * 2, 0, len);
      g.rotateX(Math.PI / 2);                // calota privește spre +z
      return new THREE.Mesh(g, m);
    };
    ball.add(cap(0.1056, 0.60, mat.iris));
    ball.add(cap(0.1062, 0.21, mat.pupil));
    const cornea = cap(0.1068, 0.68, mat.cornea);
    cornea.scale.z = 1.05;                   // bombată: reflexia „alunecă” pe ochi
    cornea.renderOrder = 15;
    ball.add(cornea);
    // reflexia luminii în ochi (catchlight), sus, spre lumina cheie
    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 8), mat.glint);
    glint.position.set(0.105 * Math.sin(0.2), 0.105 * Math.sin(0.22), 0.105 * Math.cos(0.3));
    ball.add(glint);

    // pleoapa de sus și genele: morph target ARKit eyeBlinkLeft/Right
    const blink = `eyeBlink${sx > 0 ? 'Left' : 'Right'}`;
    const lidGeo = blinkMorph(archLid(new THREE.SphereGeometry(LID_R, 40, 16, 0, Math.PI * 2, 0, 1.05)), blink);
    // linia genelor (subțire, ca un tuș) + genele propriu-zise, fir cu fir
    const lashGeo = new THREE.TorusGeometry(LID_R * Math.sin(1.05), 0.0065, 6, 32, Math.PI);
    lashGeo.scale(1.03, 1.03, 1);
    lashGeo.rotateX(Math.PI / 2);
    lashGeo.translate(0, LID_R * Math.cos(1.05), 0);
    blinkMorph(archLid(lashGeo), blink);
    const lashStrands = blinkMorph(archLid(lashStrandsGeometry()), blink);
    for (const [geo, m] of [[lidGeo, mat.skin], [lashGeo, mat.lashes], [lashStrands, mat.lashStrands]]) {
      const lid = new THREE.Mesh(geo, m);
      lid.rotation.x = LID_OPEN;
      eye.add(lid);
    }
    const lowerLid = new THREE.Mesh(
      new THREE.SphereGeometry(0.111, 40, 12, 0, Math.PI * 2, 2.12, Math.PI - 2.12), mat.skin);
    lowerLid.rotation.x = -0.15;
    eye.add(lowerLid);
    eyes.push({ eye, ball });
  }

  // ---- sprâncenele ---------------------------------------------------------
  const brows = [];
  for (const sx of [1, -1]) {
    // arc ridicat la mijloc, capătul interior NU mai sus decât cel exterior (aspect vesel); fir cu fir
    const brow = new THREE.Mesh(browStrandsGeometry(sx, surf), mat.brows);
    head.add(brow);
    brows.push({ mesh: brow, side: sx });
  }

  // ---- ochelarii: lentile mari, dreptunghiulare (colțuri ușor rotunjite), rame
  //      plate din acetat (extrudate, cu margini teșite), ușor curbați în jurul
  //      feței; brațele trec peste urechi -------------------------------------
  const glasses = new THREE.Group();
  glasses.name = 'Glasses';
  head.add(glasses);
  // hw, hh = semi-lățimea și semi-înălțimea LENTILEI; rim = lățimea ramei
  const GL = { cx: 0.30, y: 0.095, hw: 0.22, hh: 0.112, r: 0.04, rim: 0.03, depth: 0.018,
               wrap: 0.12, z: surf(0, 0.1) + 0.03 };
  const roundedRect = (hw, hh, r, path = new THREE.Shape()) => {
    path.moveTo(-hw + r, -hh);
    path.lineTo(hw - r, -hh);
    path.quadraticCurveTo(hw, -hh, hw, -hh + r);
    path.lineTo(hw, hh - r);
    path.quadraticCurveTo(hw, hh, hw - r, hh);
    path.lineTo(-hw + r, hh);
    path.quadraticCurveTo(-hw, hh, -hw, hh - r);
    path.lineTo(-hw, -hh + r);
    path.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
    return path;
  };
  const frameShape = roundedRect(GL.hw + GL.rim, GL.hh + GL.rim, GL.r + GL.rim);
  frameShape.holes.push(roundedRect(GL.hw, GL.hh, GL.r, new THREE.Path()));
  const frameGeo = new THREE.ExtrudeGeometry(frameShape, {
    depth: GL.depth, curveSegments: 10, bevelEnabled: true,
    bevelThickness: 0.005, bevelSize: 0.005, bevelSegments: 3,
  });
  frameGeo.translate(0, 0, -GL.depth / 2);
  const lensGeo = new THREE.ShapeGeometry(roundedRect(GL.hw + 0.004, GL.hh + 0.004, GL.r), 10);
  const lensGroups = {};
  for (const sx of [1, -1]) {
    const lensGroup = new THREE.Group();
    lensGroup.position.set(sx * GL.cx, GL.y, GL.z - 0.02);
    lensGroup.rotation.y = sx * GL.wrap;          // marginea exterioară se retrage spre tâmple
    glasses.add(lensGroup);
    lensGroup.add(new THREE.Mesh(frameGeo, mat.frame));
    const lens = new THREE.Mesh(lensGeo, mat.lens);
    lens.renderOrder = 20;                        // transparentă: după tot ce e opac
    lensGroup.add(lens);
    lensGroup.updateMatrix();
    lensGroups[sx] = lensGroup;
  }
  /** Punct din planul lentilei (x spre exterior) în coordonatele capului. */
  const rimWorld = (sx, x, y, z = 0) => new THREE.Vector3(sx * x, y, z).applyMatrix4(lensGroups[sx].matrix);
  // balamaua: în colțul de sus-exterior al ramei, puțin în spate
  const hinge = { 1: rimWorld(1, GL.hw + GL.rim * 0.6, GL.hh * 0.7, -0.01),
                  [-1]: rimWorld(-1, GL.hw + GL.rim * 0.6, GL.hh * 0.7, -0.01) };
  // puntea: o bară scurtă, aproape dreaptă, între colțurile de sus-interioare
  const bridgeCurve = new THREE.CatmullRomCurve3([
    rimWorld(-1, -(GL.hw + GL.rim * 0.5), GL.hh * 0.45),
    new THREE.Vector3(0, GL.y + GL.hh * 0.52, GL.z + 0.002),
    rimWorld(1, -(GL.hw + GL.rim * 0.5), GL.hh * 0.45),
  ]);
  glasses.add(new THREE.Mesh(new THREE.TubeGeometry(bridgeCurve, 24, 0.014, 10, false), mat.frame));
  // brațele: de la balama, pe lângă tâmplă, peste ureche și puțin în jos, în spatele ei
  for (const sx of [1, -1]) {
    const h = hinge[sx];
    const arm = new THREE.CatmullRomCurve3([
      h,
      new THREE.Vector3(sx * 0.70, h.y + 0.01, 0.52),
      new THREE.Vector3(sx * 0.84, h.y + 0.02, 0.10),
      new THREE.Vector3(sx * 0.83, 0.19, -0.12),
      new THREE.Vector3(sx * 0.77, 0.04, -0.24),
    ]);
    glasses.add(new THREE.Mesh(new THREE.TubeGeometry(arm, 48, 0.012, 8, false), mat.frame));
  }

  // ---- nasul: punte (elipsoid parțial îngropat în față) + vârf + aripi ----
  //      (mic și fin, ca în portret)
  const bridge = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), mat.skin);
  bridge.scale.set(0.034, 0.13, 0.045);
  bridge.position.set(0, -0.07, surf(0, -0.07) - 0.026);
  bridge.rotation.x = -0.34;
  head.add(bridge);
  const tip = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), mat.skin);
  tip.scale.set(0.046, 0.04, 0.042);
  tip.position.set(0, -0.17, surf(0, -0.17) + 0.016);
  head.add(tip);
  for (const sx of [1, -1]) {
    const wing = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), mat.skin);
    wing.scale.set(0.026, 0.022, 0.026);
    wing.position.set(sx * 0.04, -0.183, surf(sx * 0.04, -0.183) + 0.002);
    head.add(wing);
  }

  // ---- urechile ----------------------------------------------------------
  for (const sx of [1, -1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), mat.skin);
    ear.scale.set(0.06, 0.16, 0.11);
    ear.position.set(sx * 0.775, 0.0, -0.06);
    ear.rotation.y = sx * 0.35;
    head.add(ear);
    const pearl = new THREE.Mesh(new THREE.SphereGeometry(0.022, 16, 12), mat.pearl);
    pearl.position.set(sx * 0.80, -0.15, -0.02);
    head.add(pearl);
  }

  // ---- părul: aceeași formă de cap, puțin mărită; vârfurile din afara
  //      liniei părului sunt „ascunse” sub piele (scalate spre interior) ----
  //      Volum mare pe creștet, pieptănat peste cap; culoarea vine din
  //      vertex colors: rădăcini închise sus, șuvițe mai deschise spre față.
  const hairGeo = new THREE.SphereGeometry(1, 160, 160);
  {
    const pos = hairGeo.attributes.position;
    const n = new THREE.Vector3();
    const c = new THREE.Color();
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      n.fromBufferAttribute(pos, i).normalize();
      const { hairline, scale } = hairShell(n);
      const p = deformHead(n).multiplyScalar(scale);
      pos.setXYZ(i, p.x, p.y, p.z);
      const sweep = Math.atan2(n.x, n.y + 0.4);             // direcția pieptănăturii
      // rădăcini închise lângă linia părului, șuvițe mai deschise pieptănate spre creștet
      const away = smoothstep(hairline + 0.02, hairline + 0.4, n.y);
      hairColor(0.34 + 0.2 * away + 0.30 * smoothstep(0.6, -0.2, n.y)
                + strands(sweep * 2.6, 0.38), c).multiplyScalar(0.92);   // puțin mai închisă: „umbra” dintre fire
      colors.set([c.r, c.g, c.b], i * 3);
    }
    hairGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    // normale „de păr”: radiale și ușor în sus (nu ale suprafeței). La linia
    // părului calota iese peste frunte și ar privi în jos, adică ar rămâne în umbră.
    const nor = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      n.fromBufferAttribute(pos, i).normalize();
      n.y += 0.35;
      n.normalize();
      nor.set([n.x, n.y, n.z], i * 3);
    }
    hairGeo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  }
  const hairCap = new THREE.Mesh(hairGeo, mat.hair);
  hairCap.name = 'HairCap';
  head.add(hairCap);
  // părul propriu-zis: ~10 000 de fire (creștet + lungimi), peste un strat închis la culoare
  const strandsMesh = new THREE.Mesh(hairStrandsGeometry(), mat.hairStrands);
  strandsMesh.name = 'HairStrands';
  head.add(strandsMesh);
  const hairUnder = new THREE.Mesh(hairLengthsGeometry(), mat.hair);
  hairUnder.name = 'HairUnder';
  head.add(hairUnder);

  // ---- corpul: schelet de articulații + halat, brațe, mâini, picioare -------
  // Capul se atașează la articulația gâtului, păstrând originea în centrul capului.
  const body = buildBody(mat, LOOK);
  root.add(body.root);
  body.neckSocket.add(head);
  head.position.copy(body.neckSocket.userData.abs).negate();
  const animator = new BodyAnimator(body.joints);

  // umbre: totul aruncă umbră pe podea, mai puțin „portalul” și interiorul gurii
  root.traverse((o) => {
    if (!o.isMesh) return;
    const m = [].concat(o.material)[0];
    o.castShadow = !(o.name === 'MouthPortal' || m.stencilFunc === THREE.EqualStencilFunc || m.transparent);
  });

  // ---- „rig” pentru părțile care nu sunt morph targets --------------------
  const rig = {
    /** Aplică greutățile ARKit pe sprâncene și direcția privirii (clipitul e morph target). */
    apply(weights, gaze) {
      for (const e of eyes) e.ball.rotation.set(gaze.y, gaze.x, 0);
      const browUp = weights.browInnerUp ?? 0;
      for (const b of brows) {
        b.mesh.position.y = 0.035 * browUp;
        b.mesh.rotation.z = -b.side * 0.06 * browUp;
      }
    },
  };

  const materials = Object.values(mat);
  return { root, head, rig, body, animator, materials, mouthAnchor: new THREE.Vector3(0, MOUTH_Y, zs) };
}
