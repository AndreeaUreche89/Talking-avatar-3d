/**
 * Animația corpului: mișcare de repaus („idle”) + gesturi declanșate.
 *
 * O POZĂ este un obiect plat { 'shoulderL.z': unghi, ..., y: săltare, liftL: ridicare umăr }.
 * La fiecare cadru:
 *   1. poza de repaus = respirație + transfer de greutate + gesturi de vorbire
 *      (mâinile „explică” cât timp avatarul vorbește, cu amplitudinea vocii);
 *   2. dacă rulează un gest, poza lui se amestecă peste repaus cu o anvelopă
 *      (intrare 0.35 s, ieșire 0.45 s, curbă smoothstep);
 *   3. unghiurile curente se apropie de țintă prin LERP exponențial
 *      (aceeași idee ca la blendshape-uri: α = 1 − e^(−k·Δt)).
 */
import * as THREE from 'three';

const TAU = Math.PI * 2;
const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
/** „Zgomot” neted din sinusoide (deterministic), în jur de 0, amplitudine ~1. */
const wobble = (x) => 0.6 * Math.sin(x) + 0.4 * Math.sin(2.3 * x + 1.7);

function put(P, joint, x = 0, y = 0, z = 0) {
  P[`${joint}.x`] = x; P[`${joint}.y`] = y; P[`${joint}.z`] = z;
}
/**
 * Brațul cu partea s (+1 = stânga personajului, −1 = dreapta). Unghiurile sunt
 * scrise pentru brațul STÂNG; pentru cel drept, rotațiile y și z se oglindesc.
 */
function arm(P, s, sh, el = [0, 0, 0], wr = [0, 0, 0]) {
  const S = s > 0 ? 'L' : 'R';
  put(P, `shoulder${S}`, sh[0], s * sh[1], s * sh[2]);
  put(P, `elbow${S}`, el[0], s * el[1], s * el[2]);
  put(P, `wrist${S}`, wr[0], s * wr[1], s * wr[2]);
}

/** Poza de repaus. talk = 0..1 (netezit), amp = energia vocii 0..1. */
function idlePose(T, talk, amp) {
  const P = {};
  const breathe = Math.sin(TAU * 0.23 * T);
  const sway = Math.sin(TAU * 0.07 * T);
  P.y = 0.012 * breathe;
  put(P, 'hips', 0, 0.03 * Math.sin(0.17 * T), 0.025 * sway);
  put(P, 'spine', -0.012 + 0.012 * breathe + 0.03 * talk, 0.025 * Math.sin(0.3 * T) + 0.03 * talk * wobble(0.7 * T),
    -0.03 * sway);
  put(P, 'neck', 0, 0, 0.01 * sway);
  for (const s of [1, -1]) {
    const ph = s > 0 ? 0 : 2.1;
    const n1 = wobble(0.9 * T + ph), n2 = wobble(1.4 * T + 2 * ph), n3 = wobble(2.1 * T + ph);
    arm(P, s,
      [-0.03 + 0.015 * breathe - talk * (0.2 + 0.1 * n1), 0, 0.1 + 0.01 * breathe + talk * (0.12 + 0.04 * n2)],
      [-0.14 - talk * (0.85 + 0.3 * n2 + 0.3 * amp), talk * (0.9 + 0.2 * n3), 0],
      [talk * 0.15 * n1, 0, talk * (0.15 + 0.1 * n3)]);
    // picioarele compensează balansul șoldului: tălpile rămân pe podea
    const S = s > 0 ? 'L' : 'R';
    put(P, `hip${S}`, 0, 0, s * 0.03 - 0.025 * sway);
    put(P, `knee${S}`, 0.02 + (s * sway > 0 ? 0.04 * Math.abs(sway) : 0));
  }
  return P;
}

/**
 * Gesturile: durata (s), loop (se repetă până la stop) și poza la timpul t.
 * `ctx` = { T, amp }.
 */
export const GESTURES = {
  wave: {
    label: 'Wave', duration: 2.8,
    pose(t) {
      const P = {};
      // brațul drept lateral, puțin peste orizontală; antebrațul vertical, palma spre cameră
      arm(P, -1, [-0.3, -0.5, 1.4], [0, 0, 1.5 + 0.32 * Math.sin(TAU * 2.1 * t)], [0, 0, 0.1]);
      arm(P, 1, [-0.03, 0, 0.1], [-0.2, 0, 0]);
      put(P, 'neck', 0, 0, 0.08);
      put(P, 'spine', 0, -0.05, 0.05);
      return P;
    },
  },
  cheer: {
    label: 'Cheer', duration: 2.4,
    pose(t) {
      const P = {};
      const b = Math.abs(Math.sin(TAU * 0.9 * t));
      for (const s of [1, -1]) arm(P, s, [-0.2, 0, 2.6 + 0.12 * b], [0, 0, 0.3], [0, 0, 0.2]);
      P.y = 0.22 * b;
      put(P, 'spine', -0.08);
      put(P, 'neck', -0.12);
      for (const S of ['L', 'R']) { put(P, `hip${S}`, -0.08 * (1 - b)); put(P, `knee${S}`, 0.22 * (1 - b)); }
      P.y -= 0.08 * (1 - b);
      return P;
    },
  },
  think: {
    label: 'Think', duration: 3.6,
    pose(t) {
      const P = {};
      const tap = 0.06 * Math.sin(TAU * 1.6 * t) * (t > 1 ? 1 : 0);
      arm(P, -1, [-0.55, 0.2, 0.1], [-2.45 + tap, 0.5, 0], [0.25, 0, 0]);
      arm(P, 1, [-0.35, 0, -0.1], [-1.55, -1.1, 0], [0, 0, 0]);
      put(P, 'neck', 0.06, 0.12, 0.12);
      put(P, 'spine', 0.04, 0.06, 0);
      return P;
    },
  },
  shrug: {
    label: 'Shrug', duration: 2.2,
    pose() {
      const P = {};
      for (const s of [1, -1]) arm(P, s, [-0.25, 0, 0.32], [-1.35, 1.5, 0], [0.2, 0, 0.3]);
      P.liftL = P.liftR = 0.13;
      put(P, 'neck', 0.05, 0, 0.14);
      return P;
    },
  },
  bow: {
    label: 'Bow', duration: 2.8,
    pose() {
      const P = {};
      // aplecarea vine mai ales din șold (picioarele compensează), puțin din coloană
      put(P, 'hips', 0.3);
      put(P, 'spine', 0.14);
      put(P, 'neck', 0.22);
      for (const s of [1, -1]) arm(P, s, [-0.25, 0, -0.05], [-0.55, -0.6, 0]);
      for (const S of ['L', 'R']) put(P, `hip${S}`, -0.3);
      return P;
    },
  },
  dance: {
    label: 'Dance', duration: 7.5,
    pose(t) {
      const P = {};
      const beat = TAU * 1.05 * t;                    // ~126 BPM / 2
      const bounce = Math.abs(Math.sin(beat));
      const side = Math.sin(beat / 2);
      P.y = -0.1 + 0.1 * bounce;
      put(P, 'hips', 0, 0.25 * side, 0.12 * side);
      put(P, 'spine', -0.04, -0.3 * side, -0.14 * side);
      put(P, 'neck', 0.05 * bounce, 0.15 * side, 0.1 * side);
      // brațele: alternativ sus („disco”) și jos, cu coatele îndoite
      const up = smooth(0.5 + 0.5 * Math.sin(beat / 2));
      arm(P, 1, [-0.3, 0, 0.5 + 1.9 * up], [-0.6 * (1 - up), 0, 0.4 + 0.6 * (1 - up)], [0, 0, 0.3]);
      arm(P, -1, [-0.3, 0, 0.5 + 1.9 * (1 - up)], [-0.6 * up, 0, 0.4 + 0.6 * up], [0, 0, 0.3]);
      for (const [S, s] of [['L', 1], ['R', -1]]) {
        put(P, `hip${S}`, -0.06 * (1 - bounce), 0, s * 0.04 - 0.12 * side);
        put(P, `knee${S}`, 0.18 * (1 - bounce) + 0.06);
      }
      return P;
    },
  },
  spin: {
    label: 'Spin', duration: 1.8,
    pose(t, ctx) {
      const P = {};
      ctx.yaw = TAU * smooth(t / 1.8);                // rotația se adună separat (fără „desfășurare”)
      for (const s of [1, -1]) arm(P, s, [-0.1, 0, 0.75], [-0.4, 0, 0.2]);
      P.y = -0.05;
      return P;
    },
  },
  nod: {
    label: 'Nod', duration: 1.4,
    pose(t) {
      const P = {};
      put(P, 'neck', 0.16 * Math.sin(TAU * 1.5 * t) ** 2, 0, 0);
      return P;
    },
  },
  // ---- gesturi folosite doar de efectul „Blow my mind” (fără buton / tastă) ----
  rage: {
    label: 'Rage', duration: 30, loop: true, hidden: true,
    pose(t) {
      const P = {};
      const k = smooth(t / 1.5);
      // pumnii strânși lângă corp, coatele îndoite, umerii ridicați, pe vârfuri
      for (const s of [1, -1]) arm(P, s, [-0.2 * k, 0, 0.1 + 0.35 * k], [-1.0 * k, 0.3 * k, 0], [0.2 * k, 0, 0.35 * k]);
      P.liftL = P.liftR = 0.12 * k;
      put(P, 'spine', 0.06 * k);
      put(P, 'neck', -0.12 * k);
      P.y = 0.05 * k;
      return P;
    },
  },
  cough: {
    label: 'Cough', duration: 2.8, hidden: true,
    pose(t) {
      const P = {};
      const c = t < 2 ? Math.abs(Math.sin(TAU * 1.8 * t)) ** 3 : 0;   // trei-patru tusete scurte
      arm(P, -1, [-0.55, 0.2, 0.1], [-2.3, 0.5, 0], [0.25, 0, 0]);       // mâna la gură
      arm(P, 1, [-0.05, 0, 0.12], [-0.3, 0, 0]);
      put(P, 'spine', 0.1 + 0.14 * c);
      put(P, 'neck', 0.08 + 0.12 * c);
      return P;
    },
  },
  // ---- mersul (folosit de deplasarea spre / dinspre tejghea) -----------------
  walk: {
    label: 'Walk', duration: 60, loop: true, hidden: true,
    pose(t) {
      const P = {};
      const w = TAU * 1.0 * t;                 // un ciclu (doi pași) pe secundă
      const s = Math.sin(w), c = Math.cos(w);
      // picioarele: x negativ = piciorul înainte; genunchiul se îndoaie când piciorul trece prin față
      put(P, 'hipL', -0.24 * s, 0, 0.02);
      put(P, 'hipR', 0.24 * s, 0, -0.02);
      put(P, 'kneeL', 0.08 + 0.5 * Math.max(0, -c));
      put(P, 'kneeR', 0.08 + 0.5 * Math.max(0, c));
      // brațele se balansează invers față de picioare
      arm(P, 1, [0.26 * s, 0, 0.1], [-0.25 - 0.1 * Math.max(0, -s), 0, 0]);
      arm(P, -1, [-0.26 * s, 0, 0.1], [-0.25 - 0.1 * Math.max(0, s), 0, 0]);
      put(P, 'hips', 0, -0.07 * s, 0.025 * s);
      put(P, 'spine', 0.03, 0.09 * s, -0.02 * s);
      P.y = -0.05 + 0.05 * Math.abs(c);        // corpul urcă puțin la fiecare pas
      return P;
    },
  },
};

export class BodyAnimator {
  constructor(joints) {
    this.joints = joints;
    this.current = {};
    this.active = null;     // { name, g, t }
    this.talk = 0;
    this.yaw = 0;
    this.k = 9;             // viteza lerp-ului (1/s)
    this.shoulderRest = {};
    for (const S of ['L', 'R']) this.shoulderRest[S] = joints[`shoulder${S}`].position.y;
  }

  play(name) {
    const g = GESTURES[name];
    if (!g) return false;
    this.active = { name, g, t: 0, stopAt: null };
    return true;
  }

  /** Oprește lin gestul curent (sau doar gestul cu numele dat). */
  stop(name) {
    const a = this.active;
    if (!a || (name && a.name !== name)) return;
    a.stopAt = Math.min(a.t, a.g.duration - 0.45);
    a.t = Math.max(a.t, a.stopAt);
    a.g = { ...a.g, duration: a.t + 0.45, loop: false };
  }

  get playing() { return this.active?.name ?? null; }

  update(dt, { T, speaking = false, amp = 0 }) {
    this.talk += ((speaking ? 1 : 0) - this.talk) * (1 - Math.exp(-3 * dt));
    const ctx = { T, amp, yaw: 0 };
    const target = idlePose(T, this.talk * (this.active ? 0.3 : 1), amp ?? 0);
    const a = this.active;
    if (a) {
      a.t += dt;
      const { duration } = a.g;
      if (a.g.loop && a.t > duration) a.t -= duration - 0.35;
      const w = smooth(a.t / 0.35) * (a.g.loop ? 1 : smooth((duration - a.t) / 0.45));
      const gp = a.g.pose(Math.min(a.t, duration), ctx);
      for (const [k, v] of Object.entries(gp)) target[k] = THREE.MathUtils.lerp(target[k] ?? 0, v, w);
      if (a.t >= duration && !a.g.loop) this.active = null;
    }
    const alpha = 1 - Math.exp(-this.k * dt);
    for (const k of new Set([...Object.keys(target), ...Object.keys(this.current)])) {
      const cur = this.current[k] ?? 0;
      this.current[k] = cur + ((target[k] ?? 0) - cur) * alpha;
    }
    this.apply(ctx.yaw);
  }

  apply(yaw) {
    const c = this.current, J = this.joints;
    for (const [name, j] of Object.entries(J)) {
      const r = j.userData.rest;
      j.rotation.set(r.x + (c[`${name}.x`] ?? 0), r.y + (c[`${name}.y`] ?? 0), r.z + (c[`${name}.z`] ?? 0));
    }
    J.hips.rotation.y += yaw;
    J.hips.position.y = J.hips.userData.restPos.y + (c.y ?? 0);
    for (const S of ['L', 'R']) J[`shoulder${S}`].position.y = this.shoulderRest[S] + (c[`lift${S}`] ?? 0);
  }
}
