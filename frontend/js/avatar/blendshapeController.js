/**
 * Controlerul de blendshape-uri (morph targets).
 *
 * 1. Găsește în scenă toate mesh-urile cu morph targets și le indexează după
 *    nume, tolerând convențiile diferite („jawOpen”, „Jaw_Open”, „JawOpen”,
 *    „mouthSmile_L” etc.).
 * 2. Primește la fiecare cadru greutățile ȚINTĂ (de la lip-sync, clipit...).
 * 3. Aduce greutățile CURENTE spre cele țintă prin INTERPOLARE LINIARĂ (lerp):
 *
 *        w ← w + (țintă − w) · α ,   α = 1 − e^(−k·Δt)
 *
 *    α depinde de Δt (timpul dintre cadre), deci mișcarea arată la fel la
 *    30, 60 sau 144 FPS. Cu α = 1 (k foarte mare) obținem tranziții instantanee,
 *    adică exact aspectul „robotic” pe care lerp-ul îl elimină.
 */
import * as THREE from 'three';

const norm = (name) => name.toLowerCase()
  .replace(/^.*\./, '')                       // prefixe tip „blendShape1.jawOpen”
  .replace(/left/g, 'l').replace(/right/g, 'r')
  .replace(/[^a-z0-9]/g, '');

// Visemele noastre -> visemele Oculus (fallback pentru modele fără ARKit)
const OCULUS_FALLBACK = {
  AA: { viseme_aa: 1 }, EE: { viseme_E: 0.7, viseme_I: 0.4 }, MBP: { viseme_PP: 1 },
  FV: { viseme_FF: 1 }, WOO: { viseme_U: 1 }, LDT: { viseme_DD: 0.7, viseme_nn: 0.4 },
  SH: { viseme_CH: 1 }, SIL: { viseme_sil: 1 },
};

/** Viteza lerp-ului (k, în 1/s) pe categorii de canale. */
const DEFAULT_SPEEDS = { mouth: 18, jaw: 16, eye: 45, brow: 7 };

export class BlendshapeController {
  constructor(root) {
    this.targets = new Map();      // nume ARKit -> greutate țintă
    this.current = new Map();      // nume ARKit -> greutate curentă (după lerp)
    this.bindings = new Map();     // nume normalizat -> [{ mesh, index }]
    this.speeds = { ...DEFAULT_SPEEDS };
    this.lerpEnabled = true;
    this.bind(root);
  }

  bind(root) {
    this.bindings.clear();
    this.meshes = [];
    root.traverse((obj) => {
      if (!obj.isMesh || !obj.morphTargetDictionary) return;
      this.meshes.push(obj);
      for (const [name, index] of Object.entries(obj.morphTargetDictionary)) {
        const key = norm(name);
        if (!this.bindings.has(key)) this.bindings.set(key, []);
        this.bindings.get(key).push({ mesh: obj, index });
      }
    });
    this.names = [...new Set(this.meshes.flatMap((m) => Object.keys(m.morphTargetDictionary)))];
    const has = (n) => this.bindings.has(norm(n));
    this.mode = has('jawOpen') ? 'arkit' : (has('viseme_aa') ? 'oculus' : 'none');
  }

  has(name) { return this.bindings.has(norm(name)); }

  /** Rezolvă un nume ARKit la legăturile reale; „mouthSmile” -> Left + Right. */
  _resolve(name) {
    const direct = this.bindings.get(norm(name));
    if (direct) return direct;
    const sideless = name.replace(/(Left|Right)$/, '');   // model cu un singur „mouthSmile”
    if (sideless !== name) return this.bindings.get(norm(sideless)) ?? null;
    const l = this.bindings.get(norm(name + 'Left')) ?? [];
    const r = this.bindings.get(norm(name + 'Right')) ?? [];
    return l.length || r.length ? [...l, ...r] : null;
  }

  setTargets(weights) {
    for (const key of this.targets.keys()) this.targets.set(key, 0);
    for (const [k, v] of Object.entries(weights)) this.targets.set(k, v);
  }

  /** Greutăți de viseme (ARKit) -> eventual conversie la visemele Oculus. */
  visemeToTargets(visemeWeights, table) {
    const out = {};
    if (this.mode === 'oculus') {
      for (const [vis, w] of Object.entries(visemeWeights)) {
        for (const [k, v] of Object.entries(OCULUS_FALLBACK[vis] ?? {})) out[k] = (out[k] ?? 0) + v * w;
      }
      return out;
    }
    for (const [vis, w] of Object.entries(visemeWeights)) {
      for (const [k, v] of Object.entries(table[vis] ?? {})) out[k] = (out[k] ?? 0) + v * w;
    }
    return out;
  }

  _speedFor(name) {
    if (name.startsWith('eye')) return this.speeds.eye;
    if (name.startsWith('brow')) return this.speeds.brow;
    if (name.startsWith('jaw')) return this.speeds.jaw;
    return this.speeds.mouth;
  }

  update(dt) {
    for (const [name, target] of this.targets) {
      const cur = this.current.get(name) ?? 0;
      const alpha = this.lerpEnabled ? 1 - Math.exp(-this._speedFor(name) * dt) : 1;
      const next = THREE.MathUtils.lerp(cur, THREE.MathUtils.clamp(target, 0, 1), alpha);
      this.current.set(name, next);
      const binds = this._resolve(name);
      if (binds) for (const { mesh, index } of binds) mesh.morphTargetInfluences[index] = next;
    }
  }

  /** Greutățile curente ca obiect simplu (pentru rig-ul procedural și panoul debug). */
  snapshot() { return Object.fromEntries(this.current); }

  reset() {
    this.targets.clear();
    this.current.clear();
    for (const m of this.meshes) m.morphTargetInfluences.fill(0);
  }
}
