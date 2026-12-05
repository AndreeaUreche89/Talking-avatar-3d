/**
 * „Blow my mind” 🤯 — pentru zilele în care pacienții n-au răbdare sau
 * SIUI-ul nu merge: Andreea se enervează, explodează nuclear și reapare
 * plină de funingine, calmă.
 *
 * Fazele (în timp real, independent de numărul de cadre pe secundă):
 *   rage  — se înroșește, capul se umflă și tremură, iese abur pe urechi,
 *           un fluierat urcă (ca un ceainic) și spune o replică nervoasă;
 *   boom  — blitz alb pe tot ecranul, cutremur al camerei, sfera de șoc,
 *           inelul de pe podea, mingea de foc, scântei, bucăți din halat
 *           și ochelarii aruncați în aer; apoi CIUPERCA: tulpina + calota
 *           (un tor de fum care se rostogolește: urcă prin mijloc, curge
 *           spre exterior sus și coboară pe margini, ca la o explozie reală);
 *   after — un „puf” de fum, Andreea reapare înnegrită, tușește, spune că
 *           s-a calmat, iar funinginea dispare treptat.
 *
 * Particulele sunt THREE.Points cu un ShaderMaterial propriu: fiecare are
 * dimensiune, culoare RGBA și rotație proprie; mișcarea e calculată pe CPU.
 * Focul folosește amestec ADITIV (luminează), fumul amestec normal (acoperă).
 */
import * as THREE from 'three';

const TAU = Math.PI * 2;
const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
/** Creștere exponențială spre 1 cu constanta de timp tau. */
const approach = (t, tau) => 1 - Math.exp(-Math.max(0, t) / tau);
const lerp = THREE.MathUtils.lerp;

// ---------------------------------------------------------------------------
// Texturi desenate pe canvas
// ---------------------------------------------------------------------------
/** Un „puf” de fum: 16 pete moi suprapuse, cu luminozitate variată. */
function puffTexture(size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const h = size / 2;
  for (let i = 0; i < 16; i++) {
    const a = rnd(0, TAU), d = rnd(0, h * 0.38);
    const x = h + Math.cos(a) * d, y = h + Math.sin(a) * d * 0.9, r = rnd(h * 0.3, h * 0.55);
    const l = Math.round(rnd(175, 255));
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(${l},${l},${l},0.55)`);
    gr.addColorStop(1, `rgba(${l},${l},${l},0)`);
    g.fillStyle = gr;
    g.fillRect(0, 0, size, size);
  }
  return new THREE.CanvasTexture(c);
}

/** O pată de lumină cu miez strălucitor (foc, scântei, blitz). */
function glowTexture(size = 64) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.25, 'rgba(255,255,255,0.75)');
  gr.addColorStop(0.6, 'rgba(255,255,255,0.18)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(c);
}

// ---------------------------------------------------------------------------
// Sistemul de particule
// ---------------------------------------------------------------------------
const VERT = /* glsl */ `
  attribute float size;
  attribute vec4 rgba;
  attribute float rot;
  uniform float scale;          // pixeli per unitate la distanța 1 (din FOV și înălțimea canvasului)
  varying vec4 vC;
  varying float vR;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = size * scale / max(0.1, -mv.z);   // perspectivă: mai mic când e departe
    vC = rgba;
    vR = rot;
  }`;
const FRAG = /* glsl */ `
  uniform sampler2D map;
  varying vec4 vC;
  varying float vR;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float c = cos(vR), s = sin(vR);
    uv = vec2(c * uv.x - s * uv.y, s * uv.x + c * uv.y) + 0.5;   // fiecare puf rotit altfel
    vec4 t = texture2D(map, uv);
    float a = t.a * vC.a;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vC.rgb * t.rgb, a);
  }`;

class Particles {
  constructor(max, { map, additive = false, order = 0 }) {
    this.max = max;
    this.list = [];
    this.pos = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.col = new Float32Array(max * 4);
    this.rot = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    const attr = (arr, n) => new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', attr(this.pos, 3));
    g.setAttribute('size', attr(this.size, 1));
    g.setAttribute('rgba', attr(this.col, 4));
    g.setAttribute('rot', attr(this.rot, 1));
    g.setDrawRange(0, 0);
    this.material = new THREE.ShaderMaterial({
      uniforms: { map: { value: map }, scale: { value: 800 } },
      vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = order;
  }

  /** Adaugă o particulă; `age` negativ = se naște mai târziu. */
  spawn(p) {
    if (this.list.length >= this.max) return;
    this.list.push({
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1, s0: 1, s1: 1,
      drag: 0, buoy: 0, grav: 0, floor: -Infinity, rot: rnd(0, TAU), vr: rnd(-0.6, 0.6), shade: 1, ...p,
    });
  }

  get count() { return this.list.length; }
  clear() { this.list.length = 0; }

  update(dt, ctx) {
    const L = this.list;
    for (let i = L.length - 1; i >= 0; i--) {
      L[i].age += dt;
      if (L[i].age >= L[i].life) { L[i] = L[L.length - 1]; L.pop(); }
    }
    const out = [0, 0, 0, 0];
    let n = 0;
    for (const p of L) {
      if (p.age < 0) continue;
      if (p.move) p.move(p, dt, ctx);
      else {
        // balistică simplă: frecare (drag), flotabilitate (fumul cald urcă), gravitație
        const k = Math.exp(-p.drag * dt);
        p.vx *= k; p.vz *= k;
        p.vy = p.vy * k + (p.buoy - p.grav) * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        if (p.y < p.floor) { p.y = p.floor; p.vy = Math.abs(p.vy) * 0.3; }
      }
      p.rot += p.vr * dt;
      const t = p.age / p.life;
      p.pal(p, t, out);
      this.pos[n * 3] = p.x; this.pos[n * 3 + 1] = p.y; this.pos[n * 3 + 2] = p.z;
      this.size[n] = p.s0 + (p.s1 - p.s0) * (p.grow ? p.grow(t) : Math.sqrt(t));
      this.col[n * 4] = out[0] * p.shade; this.col[n * 4 + 1] = out[1] * p.shade;
      this.col[n * 4 + 2] = out[2] * p.shade; this.col[n * 4 + 3] = out[3];
      this.rot[n] = p.rot;
      n++;
    }
    const g = this.points.geometry;
    for (const a of ['position', 'size', 'rgba', 'rot']) g.attributes[a].needsUpdate = true;
    g.setDrawRange(0, n);
  }
}

// ---------------------------------------------------------------------------
// Culori: „rampa” focului (alb → galben → portocaliu → roșu închis) și fumul
// ---------------------------------------------------------------------------
const FIRE = [[0, 0.2, 0.03, 0.01], [0.3, 0.85, 0.2, 0.03], [0.6, 1, 0.55, 0.12], [0.82, 1, 0.85, 0.45], [1, 1, 1, 0.92]];
function fireColor(h, out) {
  h = clamp01(h);
  let i = 1;
  while (i < FIRE.length - 1 && FIRE[i][0] < h) i++;
  const [h0, r0, g0, b0] = FIRE[i - 1], [h1, r1, g1, b1] = FIRE[i];
  const k = (h - h0) / (h1 - h0);
  out[0] = lerp(r0, r1, k); out[1] = lerp(g0, g1, k); out[2] = lerp(b0, b1, k);
}
const fadeInOut = (t, fin, fout) => smooth(t / fin) * (1 - smooth((t - (1 - fout)) / fout));

/** Foc: se răcește (căldura scade cu vârsta) și se stinge. */
const palFire = (p, t, o) => { fireColor(p.heat * (1 - t) ** p.cool, o); o[3] = p.a0 * smooth(t / 0.05) * (1 - t) ** 1.4; };
const palSpark = (p, t, o) => { fireColor(1 - 0.6 * t, o); o[3] = (1 - t) ** 0.8; };
const palFlash = (p, t, o) => { o[0] = 1; o[1] = 0.97; o[2] = 0.85; o[3] = (1 - t) ** 2; };
/** Fum: întâi luminat de foc (c0), apoi gri-maroniu (c1); apare și dispare lin. */
const palSmoke = (p, t, o) => {
  const k = smooth((p.age - p.hot) / 2.4);
  o[0] = lerp(p.c0[0], p.c1[0], k); o[1] = lerp(p.c0[1], p.c1[1], k); o[2] = lerp(p.c0[2], p.c1[2], k);
  o[3] = p.a0 * fadeInOut(t, 0.08, 0.45);
};

const HOT_SMOKE = [1, 0.58, 0.26];
const COLD_SMOKE = [0.42, 0.36, 0.33];

// ---------------------------------------------------------------------------
// Mișcarea ciupercii (parametrică: depinde de forma norului la momentul curent)
// ---------------------------------------------------------------------------
/** Calota: puncte pe un tor (inel de rază R, grosime r) care se rostogolește. */
function capMove(p, dt, { cloud: C }) {
  p.phi -= dt * 1.5;                 // sus curge spre exterior, jos spre interior
  p.theta += dt * 0.07;
  const rr = p.rr * C.r;
  const rad = C.R + rr * Math.cos(p.phi);
  p.x = Math.cos(p.theta) * rad;
  p.z = Math.sin(p.theta) * rad;
  p.y = Math.max(C.floor + 0.4, C.H + 0.7 * rr * Math.sin(p.phi));
  p.shade = 0.78 + 0.3 * Math.sin(p.phi);   // partea de sus e mai luminată
}
/** Cupola de deasupra torului (acoperă „gaura” din mijloc). */
function domeMove(p, dt, { cloud: C }) {
  p.theta += dt * 0.07;
  const rad = C.R * p.dr * 1.1;
  p.x = Math.cos(p.theta) * rad;
  p.z = Math.sin(p.theta) * rad;
  p.y = Math.max(C.floor + 0.4, C.H + C.r * (0.35 + 0.55 * (1 - p.dr * p.dr)));
  p.shade = 1.05;
}
/** Tulpina: fumul urcă în spirală de la podea până sub calotă; baza se lățește. */
function stemMove(p, dt, { cloud: C }) {
  const u = (p.u0 + p.age * 0.06) % 1;
  const top = C.H - 0.3 * C.r;
  const w = C.stem * (0.45 + 0.3 * u + 1.8 * (1 - u) ** 8) * p.radK;
  const th = p.theta + p.age * 0.5;
  p.x = Math.cos(th) * w;
  p.z = Math.sin(th) * w;
  p.y = C.floor + 0.2 + u * Math.max(0, top - C.floor);
  p.shade = 0.72 + 0.3 * u;
}

// ---------------------------------------------------------------------------
// Sunete sintetizate (Web Audio): fluieratul de „presiune” și bubuitura
// ---------------------------------------------------------------------------
function noiseBuffer(ctx, seconds, brown) {
  const n = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
  }
  return buf;
}

/** Un ton care urcă (ca un ceainic gata să fiarbă). Întoarce funcția de oprire. */
function whistleSound(ctx) {
  if (!ctx) return () => {};
  const t = ctx.currentTime;
  const o = ctx.createOscillator();
  o.type = 'triangle';
  o.frequency.setValueAtTime(320, t);
  o.frequency.exponentialRampToValueAtTime(1500, t + 4);
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 9;
  const lg = ctx.createGain();
  lg.gain.value = 25;
  lfo.connect(lg).connect(o.frequency);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.05, t + 3);
  o.connect(g).connect(ctx.destination);
  o.start(t); lfo.start(t);
  o.stop(t + 9); lfo.stop(t + 9);
  return () => {
    const now = ctx.currentTime;
    g.gain.cancelScheduledValues(now);
    g.gain.setTargetAtTime(0.0001, now, 0.02);
  };
}

/** Bubuitura: pocnet (zgomot alb), vuiet lung (zgomot brun filtrat) și un „thump” grav. */
function boomSound(ctx) {
  if (!ctx) return;
  const t = ctx.currentTime;
  const comp = ctx.createDynamicsCompressor();
  comp.connect(ctx.destination);
  const env = (node, peak, decay) => {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    node.connect(g).connect(comp);
  };
  const rumble = ctx.createBufferSource();
  rumble.buffer = noiseBuffer(ctx, 6, true);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(3000, t);
  lp.frequency.exponentialRampToValueAtTime(60, t + 4.5);
  rumble.connect(lp);
  env(lp, 1.6, 6);
  const crack = ctx.createBufferSource();
  crack.buffer = noiseBuffer(ctx, 0.7, false);
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 900;
  crack.connect(hp);
  env(hp, 0.7, 0.6);
  const sub = ctx.createOscillator();
  sub.frequency.setValueAtTime(95, t);
  sub.frequency.exponentialRampToValueAtTime(24, t + 2.5);
  env(sub, 1.0, 3);
  for (const s of [rumble, crack, sub]) { s.start(t); s.stop(t + 6.2); }
}

/** Un „puf” scurt și moale (reapariția). */
function poofSound(ctx) {
  if (!ctx) return;
  const t = ctx.currentTime;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx, 0.6, false);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(900, t);
  bp.frequency.exponentialRampToValueAtTime(250, t + 0.5);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.5, t + 0.03);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
  src.connect(bp).connect(g).connect(ctx.destination);
  src.start(t); src.stop(t + 0.6);
}

// ---------------------------------------------------------------------------
// Culorile avatarului: roșu de furie și funingine
// ---------------------------------------------------------------------------
const RED = new THREE.Color(0xff1408);
const RED_GLOW = new THREE.Color(0.6, 0.05, 0.02);

/** Memorează culorile originale ale tuturor materialelor avatarului. */
function collectPaint(root) {
  const skinMesh = root.getObjectByName('HeadSkin');
  const skin = skinMesh ? [].concat(skinMesh.material)[0].color : null;
  const seen = new Set(), list = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of [].concat(o.material)) {
      if (seen.has(m) || !m.color || m.blending === THREE.AdditiveBlending) continue;
      seen.add(m);
      const d = skin ? Math.abs(m.color.r - skin.r) + Math.abs(m.color.g - skin.g) + Math.abs(m.color.b - skin.b) : 9;
      list.push({ m, color: m.color.clone(), emissive: m.emissive?.clone(), sheen: m.sheenColor?.clone(), env: m.envMapIntensity, spec: m.specularIntensity, skin: d < 0.08 });
    }
  });
  return list;
}

/** rage 0..1 = cât de roșie e pielea; soot 0..1 = cât de înnegrit e totul. */
function paint(list, rage, soot) {
  for (const e of list) {
    e.m.color.copy(e.color);
    if (e.skin && rage > 0) e.m.color.lerp(RED, 0.92 * rage);
    if (soot > 0) e.m.color.multiplyScalar(1 - 0.97 * soot);   // culori liniare: 3% ≈ 18% pe ecran
    // „sheen” (luciul țesăturii) ar lăsa halatul alb: îl înnegrim și pe el
    // și reflexiile (mediul, speculara): altfel un material închis la culoare tot pare gri-deschis
    if (e.env != null) e.m.envMapIntensity = e.env * (1 - 0.8 * soot);
    if (e.spec != null) e.m.specularIntensity = e.spec * (1 - 0.7 * soot);
    if (e.sheen) {
      e.m.sheenColor.copy(e.sheen);
      if (e.skin && rage > 0) e.m.sheenColor.lerp(RED, rage);
      e.m.sheenColor.multiplyScalar(1 - 0.9 * soot);
    }
    if (e.emissive) {
      e.m.emissive.copy(e.emissive);
      if (e.skin && rage > 0) e.m.emissive.lerp(RED_GLOW, rage);
    }
  }
}

// ---------------------------------------------------------------------------
// Regizorul efectului
// ---------------------------------------------------------------------------
const DEBRIS_COLORS = [0xf4f3ee, 0xf4f3ee, 0xf4f3ee, 0xe9e6dc, 0x2b3552, 0xe7b39b, 0x4a2e22, 0x5e2348, 0x5f9e7a];
const BOOM_RETURN = 6.6;     // camera începe să revină
const BOOM_REAPPEAR = 7.6;   // Andreea reapare din fum

export class BlowMyMind {
  /**
   * @param view   scena (createScene): scene, camera, renderer
   * @param stage  elementul #stage (pentru blitz și cutremur)
   * @param floorY înălțimea podelei
   */
  constructor(view, stage, floorY) {
    this.view = view;
    this.floor = floorY;
    this.canvas = view.renderer.domElement;
    this.phase = null;

    const group = new THREE.Group();
    group.name = 'BlowMyMind';
    this.group = group;
    this.smoke = new Particles(1900, { map: puffTexture(), order: 10 });
    this.fire = new Particles(1000, { map: glowTexture(), additive: true, order: 11 });
    group.add(this.smoke.points, this.fire.points);

    // sfera undei de șoc: strălucește doar pe margini (efect Fresnel)
    this.shock = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.ShaderMaterial({
      uniforms: { opacity: { value: 0 }, color: { value: new THREE.Color(1, 0.82, 0.6) } },
      vertexShader: /* glsl */ `
        varying vec3 vN; varying vec3 vV;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float opacity; uniform vec3 color; varying vec3 vN; varying vec3 vV;
        void main() {
          float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 3.0);
          gl_FragColor = vec4(color * f * opacity, 1.0);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }));
    this.shock.renderOrder = 12;
    // inelul de pe podea
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 128), new THREE.MeshBasicMaterial({
      color: 0xffd6a0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
      side: THREE.DoubleSide,
    }));
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = floorY + 0.04;
    // lumina exploziei: există mereu (intensitate 0), ca să nu se recompileze shaderele la „bum”
    this.light = new THREE.PointLight(0xff9a40, 0, 0, 1.6);
    // bucăți din halat, pantaloni, păr... (o singură InstancedMesh, colorată per instanță)
    const N = 90;
    this.debris = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.17, 0),
      new THREE.MeshStandardMaterial({ roughness: 0.75, flatShading: true }), N);
    this.debris.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debris.castShadow = true;
    this.debris.frustumCulled = false;
    this.bits = [];
    for (let i = 0; i < N; i++) {
      const base = new THREE.Color(DEBRIS_COLORS[i % DEBRIS_COLORS.length]);
      this.debris.setColorAt(i, base);
      this.bits.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(),
        w: new THREE.Vector3(), s: 1, base });
    }
    for (const o of [this.shock, this.ring, this.debris]) { o.visible = false; group.add(o); }
    group.add(this.light);
    view.scene.add(group);

    // blitzul alb (un div peste scenă)
    this.flash = document.createElement('div');
    this.flash.className = 'nuke-flash';
    this.flash.setAttribute('aria-hidden', 'true');
    stage.appendChild(this.flash);

    this._v = new THREE.Vector3();
    this._dummy = new THREE.Object3D();
  }

  get running() { return this.phase !== null; }

  /**
   * Pornește efectul. `hooks` leagă efectul de aplicație:
   *   speak(kind) → Promise<utterance>  (kind = 'pre' | 'post')
   *   say(utt), isSpeaking(), stopSpeech(), setView(name), restoreView(),
   *   gesture(name), stopGesture(name), audio() → AudioContext, done()
   */
  start(avatar, hooks) {
    if (this.phase || !avatar) return false;
    this.avatar = avatar;
    this.h = hooks;
    this.head = avatar.head ?? avatar.headBone ?? null;
    this.paintList = collectPaint(avatar.root);
    // efectul se petrece acolo unde stă Andreea (lângă sau în spatele tejghelei)
    const o = hooks.origin?.();
    this.group.position.set(o?.x ?? 0, 0, o?.z ?? 0);
    this.phase = 'rage';
    this.t = 0;
    this.emit = 0;
    this.lines = { pre: this._fetch('pre'), post: null };
    hooks.setView('half');
    hooks.gesture('rage');
    this.stopWhistle = whistleSound(hooks.audio());
    return true;
  }

  /** Cere replica de la server; starea: undefined = în curs, null = indisponibilă. */
  _fetch(kind) {
    const slot = { utt: undefined, said: false };
    this.h.speak(kind).then((u) => { slot.utt = u ?? null; }, () => { slot.utt = null; });
    return slot;
  }

  _say(slot) {
    if (!slot || slot.said || !slot.utt) return;
    slot.said = true;
    this.h.say(slot.utt);
  }

  /** Zâmbetul de bază impus de efect (null = cel obișnuit). */
  get smile() {
    if (this.phase === 'rage') return 0;
    if (this.phase === 'after' && this.t < 3) return 0.1;
    return null;
  }

  /** Expresia feței: dinți strânși de furie. */
  face(targets) {
    if (this.phase !== 'rage') return;
    const k = smooth(this.t / 1.2);
    targets.mouthStretchLeft = Math.max(targets.mouthStretchLeft ?? 0, 0.6 * k);
    targets.mouthStretchRight = Math.max(targets.mouthStretchRight ?? 0, 0.6 * k);
    targets.jawOpen = Math.max(targets.jawOpen ?? 0, 0.07 * k);
  }

  update(dt) {
    if (!this.phase && !this.smoke.count && !this.fire.count) return;
    const cam = this.view.camera;
    const scale = this.canvas.height / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2));
    this.smoke.material.uniforms.scale.value = this.fire.material.uniforms.scale.value = scale;
    if (this.phase) this.t += dt;

    let shake = 0;
    if (this.phase === 'rage') shake = this._rage(dt);
    else if (this.phase === 'boom') shake = this._boom(dt);
    else if (this.phase === 'after') this._after(dt);

    const ctx = { cloud: this.cloud };
    this.smoke.update(dt, ctx);
    this.fire.update(dt, ctx);
    this.canvas.style.transform = shake > 0.3
      ? `translate(${rnd(-1, 1) * shake}px, ${rnd(-1, 1) * shake}px)` : '';
  }

  // ---- faza 1: furia --------------------------------------------------------
  _rage(dt) {
    const { t, avatar, h } = this;
    const k = smooth(t / 2.2);
    paint(this.paintList, k, 0);
    if (this.head) this.head.scale.setScalar(1 + 0.22 * k + 0.025 * k * Math.sin(t * 38));
    avatar.root.position.set(rnd(-1, 1) * 0.05 * k, 0, rnd(-1, 1) * 0.03 * k);
    this._say(this.lines.pre);
    // abur pe urechi, tot mai des
    this.emit += dt * 45 * k;
    while (this.emit >= 1 && this.head) {
      this.emit -= 1;
      const side = Math.random() < 0.5 ? -1 : 1;
      const p = this.group.worldToLocal(this.head.localToWorld(this._v.set(side * 0.8, 0.05, -0.05)));
      this.smoke.spawn({ x: p.x, y: p.y, z: p.z, vx: side * rnd(2, 3.5), vy: rnd(0.8, 2), vz: rnd(-0.4, 0.4),
        drag: 2.2, buoy: 2.5, life: rnd(0.6, 0.9), s0: 0.2, s1: rnd(0.8, 1.2),
        c0: [0.97, 0.97, 0.97], c1: [0.9, 0.9, 0.92], hot: 0, a0: 0.75, pal: palSmoke });
    }
    // „bum” după replică (sau după cel mult 7 s, dacă vocea întârzie)
    const pending = this.lines.pre.utt === undefined;
    if ((t >= 2.4 && !pending && !h.isSpeaking()) || t >= 7) this._enterBoom();
    return 1.5 * k;
  }

  // ---- faza 2: explozia -----------------------------------------------------
  _enterBoom() {
    const { avatar, h } = this;
    this.phase = 'boom';
    this.t = 0;
    this.stopWhistle?.();
    h.stopSpeech();
    h.stopGesture('rage');
    if (this.head) this.head.scale.setScalar(1);
    avatar.root.position.set(0, 0, 0);
    this._launchGlasses();
    avatar.root.visible = false;
    boomSound(h.audio());
    h.setView('nuke');
    this.lines.post = this._fetch('post');

    const F = this.floor;
    const c = new THREE.Vector3(0, F + 5.5, 0);   // mijlocul corpului
    this.cloud = { floor: F, H: F + 2.2, R: 0.6, r: 0.8, stem: 0.6 };
    const dir = new THREE.Vector3();
    const randDir = () => dir.randomDirection();

    this.fire.spawn({ x: c.x, y: c.y, z: c.z, life: 0.9, s0: 3, s1: 18, pal: palFlash,
      grow: (t) => 1 - (1 - t) ** 4, vr: 0 });
    for (let i = 0; i < 260; i++) {             // mingea de foc
      const d = randDir(), r = rnd(0, 1.2), sp = rnd(5, 17);
      this.fire.spawn({ x: c.x + d.x * r, y: c.y + d.y * r, z: c.z + d.z * r, vx: d.x * sp, vy: d.y * sp, vz: d.z * sp,
        drag: 2.8, buoy: rnd(3, 7), life: rnd(1.3, 2.6), s0: rnd(1.2, 2.2), s1: rnd(2.8, 4.5),
        heat: 1, cool: rnd(0.5, 0.9), a0: 0.55, pal: palFire });
    }
    for (let i = 0; i < 170; i++) {             // scântei
      const d = randDir(), sp = rnd(14, 30);
      this.fire.spawn({ x: c.x, y: c.y, z: c.z, vx: d.x * sp, vy: Math.abs(d.y) * sp * 0.8 + 4, vz: d.z * sp,
        drag: 0.6, grav: 18, floor: F + 0.05, life: rnd(0.8, 1.8), s0: rnd(0.12, 0.25), s1: 0.1, pal: palSpark });
    }
    const torus = (sys, n, extra) => {
      for (let i = 0; i < n; i++) sys.spawn({ move: capMove, theta: rnd(0, TAU), phi: rnd(0, TAU), ...extra() });
    };
    torus(this.smoke, 430, () => ({ rr: Math.sqrt(rnd(0.15, 1)), age: -rnd(0.15, 1.3), life: rnd(7, 9.5),
      s0: rnd(2.2, 3.2), s1: rnd(3.5, 5.2), c0: HOT_SMOKE, c1: COLD_SMOKE, hot: rnd(0.6, 1.6), a0: 0.9, pal: palSmoke }));
    torus(this.fire, 220, () => ({ rr: rnd(0.1, 0.7), age: -rnd(0, 0.6), life: rnd(2.5, 4),
      s0: 1.6, s1: 3.2, heat: 0.95, cool: 0.7, a0: 0.38, pal: palFire }));
    for (let i = 0; i < 130; i++) {
      this.smoke.spawn({ move: domeMove, theta: rnd(0, TAU), dr: Math.sqrt(rnd()), age: -rnd(0.3, 1.4),
        life: rnd(7, 9), s0: rnd(2.4, 3.2), s1: rnd(3.8, 5), c0: HOT_SMOKE, c1: COLD_SMOKE, hot: rnd(0.8, 1.8),
        a0: 0.9, pal: palSmoke });
    }
    for (let i = 0; i < 230; i++) {             // tulpina
      this.smoke.spawn({ move: stemMove, theta: rnd(0, TAU), u0: rnd(), radK: Math.sqrt(rnd(0.2, 1)),
        age: -rnd(0.1, 1.5), life: rnd(7, 9), s0: rnd(1.5, 2.1), s1: rnd(2.4, 3.2),
        c0: HOT_SMOKE, c1: COLD_SMOKE, hot: rnd(0.3, 1), a0: 0.85, pal: palSmoke });
    }
    for (let i = 0; i < 130; i++) {
      this.fire.spawn({ move: stemMove, theta: rnd(0, TAU), u0: rnd(), radK: rnd(0.2, 0.8), age: -rnd(0, 0.8),
        life: rnd(2, 3.5), s0: 1.3, s1: 2.4, heat: 0.9, cool: 0.8, a0: 0.4, pal: palFire });
    }
    for (let i = 0; i < 270; i++) {             // praful de pe podea, împins în afară
      const a = rnd(0, TAU), r0 = rnd(0.5, 2), sp = rnd(8, 18);
      this.smoke.spawn({ x: Math.cos(a) * r0, y: F + rnd(0.1, 0.8), z: Math.sin(a) * r0,
        vx: Math.cos(a) * sp, vy: rnd(0, 1.5), vz: Math.sin(a) * sp, drag: 1.6, buoy: 0.6, floor: F + 0.1,
        age: -rnd(0.05, 0.2), life: rnd(3, 5), s0: 1.2, s1: rnd(3, 4.5),
        c0: [0.95, 0.62, 0.38], c1: [0.6, 0.53, 0.47], hot: 0.3, a0: 0.7, pal: palSmoke });
    }

    // bucățile: pornesc din volumul corpului, zboară în afară și ricoșează pe podea
    for (const b of this.bits) {
      b.p.set(rnd(-1, 1), F + rnd(0.5, 11), rnd(-0.5, 0.5));
      b.v.copy(b.p).sub(c).normalize().multiplyScalar(rnd(6, 15));
      b.v.y += rnd(4, 9);
      b.q.random();
      b.w.set(rnd(-9, 9), rnd(-9, 9), rnd(-9, 9));
      b.s = rnd(0.5, 1.6);
    }
    this.debris.visible = true;
    this.shock.visible = this.ring.visible = true;
    this.shock.position.copy(c);
    this.light.position.copy(c);
  }

  /** Ochelarii zboară separat și aterizează pe podea (îi lasă acolo până reapare). */
  _launchGlasses() {
    const src = this.avatar.root.getObjectByName('Glasses');
    if (!src) return;
    src.updateWorldMatrix(true, false);
    const g = src.clone();
    src.matrixWorld.decompose(g.position, g.quaternion, g.scale);
    g.position.sub(this.group.position);          // grupul efectului e doar deplasat, nu rotit
    this.group.add(g);
    this.glasses = { obj: g, v: new THREE.Vector3(rnd(-1.5, 1.5), 15, 2.5), w: new THREE.Vector3(9, 4, 2),
      rest: false, yaw: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd(-0.6, 0.6)),
      box: new THREE.Box3() };
  }

  _updateGlasses(dt) {
    const G = this.glasses;
    if (!G) return;
    const o = G.obj;
    if (!G.rest) {
      G.v.y -= 25 * dt;
      o.position.addScaledVector(G.v, dt);
      const ang = G.w.length() * dt;
      if (ang > 0) o.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(this._v.copy(G.w).normalize(), ang));
    } else {
      o.quaternion.slerp(G.yaw, 1 - Math.exp(-8 * dt));
      G.v.multiplyScalar(Math.exp(-6 * dt));
      o.position.addScaledVector(G.v, dt);
    }
    G.box.setFromObject(o);
    const pen = this.floor - G.box.min.y;
    if (pen > 0) {
      o.position.y += pen;
      if (!G.rest && G.v.y < -3) {          // ricoșeu
        G.v.y = -G.v.y * 0.3; G.v.x *= 0.5; G.v.z *= 0.5; G.w.multiplyScalar(0.5);
      } else if (!G.rest) { G.rest = true; G.v.y = 0; }
    }
  }

  _removeGlasses() {
    if (!this.glasses) return;
    const p = this.glasses.obj.position;
    for (let i = 0; i < 25; i++) {
      this.smoke.spawn({ x: p.x + rnd(-0.4, 0.4), y: p.y + rnd(0, 0.4), z: p.z + rnd(-0.3, 0.3),
        vx: rnd(-1, 1), vy: rnd(0.5, 1.5), vz: rnd(-1, 1), drag: 3, buoy: 1, life: rnd(0.6, 1), s0: 0.4, s1: 1.2,
        c0: [0.85, 0.84, 0.82], c1: [0.85, 0.84, 0.82], hot: 0, a0: 0.85, pal: palSmoke });
    }
    this.group.remove(this.glasses.obj);
    this.glasses = null;
  }

  _boom(dt) {
    const { t, cloud: C, floor: F } = this;
    // forma norului: urcă și se lărgește, tot mai încet
    C.H = F + 2.2 + 12.3 * approach(t, 1.7);
    C.R = 0.6 + 4.4 * approach(t, 2.1);
    C.r = 0.8 + 2.0 * approach(t, 1.5);
    C.stem = 0.6 + 0.6 * approach(t, 2);

    const fl = t < 0.08 ? 1 : 0.95 * Math.exp(-(t - 0.08) / 0.3) + 0.2 * Math.exp(-t / 1.8);
    this.flash.style.opacity = fl.toFixed(3);
    const ks = clamp01(t / 1.4);
    this.shock.scale.setScalar(0.5 + 30 * (1 - (1 - ks) ** 3));
    this.shock.material.uniforms.opacity.value = (1 - ks) ** 1.5 * 1.4;
    this.shock.visible = ks < 1;
    const kr = clamp01(t / 2.4);
    this.ring.scale.setScalar(0.5 + 26 * (1 - (1 - kr) ** 3));
    this.ring.material.opacity = (1 - kr) ** 1.5;
    this.ring.visible = kr < 1;
    this.light.intensity = 900 * Math.exp(-t / 0.5) + 160 * Math.exp(-t / 3);
    this.light.position.y = Math.min(C.H, this.light.position.y + dt * 3);

    this._updateDebris(dt, t);
    this._updateGlasses(dt);
    if (t >= BOOM_RETURN && !this.returned) { this.returned = true; this.h.restoreView(); }
    if (t >= BOOM_REAPPEAR) this._enterAfter();
    return 16 * Math.exp(-t / 0.5) + 3 * Math.exp(-t / 2.5);
  }

  _updateDebris(dt, t) {
    const F = this.floor, d = this._dummy, col = new THREE.Color();
    const shrink = 1 - smooth((t - 5) / 1.2);
    for (const [i, b] of this.bits.entries()) {
      b.v.y -= 25 * dt;
      b.p.addScaledVector(b.v, dt);
      const r = 0.17 * b.s;
      if (b.p.y < F + r) {
        b.p.y = F + r;
        b.v.y = Math.abs(b.v.y) * 0.35;
        b.v.x *= 0.6; b.v.z *= 0.6; b.w.multiplyScalar(0.6);
      }
      const ang = b.w.length() * dt;
      if (ang > 0) b.q.premultiply(new THREE.Quaternion().setFromAxisAngle(this._v.copy(b.w).normalize(), ang));
      d.position.copy(b.p);
      d.quaternion.copy(b.q);
      d.scale.setScalar(b.s * shrink);
      d.updateMatrix();
      this.debris.setMatrixAt(i, d.matrix);
      this.debris.setColorAt(i, col.copy(b.base).multiplyScalar(1 - 0.6 * smooth(t / 1.5)));   // se carbonizează
    }
    this.debris.instanceMatrix.needsUpdate = true;
    this.debris.instanceColor.needsUpdate = true;
    this.debris.visible = shrink > 0;
  }

  // ---- faza 3: reapariția ---------------------------------------------------
  _enterAfter() {
    const { avatar, h, floor: F } = this;
    this.phase = 'after';
    this.t = 0;
    this.flash.style.opacity = '0';
    this.light.intensity = 0;
    this.debris.visible = this.shock.visible = this.ring.visible = false;
    for (let i = 0; i < 160; i++) {
      this.smoke.spawn({ x: rnd(-1.6, 1.6), y: F + rnd(0, 11.5), z: rnd(-0.6, 0.6) + 0.6,
        vx: rnd(-1.5, 1.5), vy: rnd(-0.5, 1), vz: rnd(-0.5, 1.5), drag: 2.5, buoy: 0.6, life: rnd(1.1, 1.9),
        s0: rnd(1.4, 2), s1: rnd(3, 3.8), c0: [0.86, 0.84, 0.82], c1: [0.78, 0.76, 0.74], hot: 0, a0: 0.92,
        pal: palSmoke });
    }
    avatar.root.visible = true;
    paint(this.paintList, 0, 1);
    poofSound(h.audio());
    this.coughed = false;
  }

  _after(dt) {
    const { t, h } = this;
    if (t > 0.2) this._removeGlasses();
    if (t > 0.25 && !this.coughed) { this.coughed = true; h.gesture('cough'); }
    if (t > 1.0) this._say(this.lines.post);
    paint(this.paintList, 0, t < 3.5 ? 1 : 1 - smooth((t - 3.5) / 5));
    // fumul care încă iese din păr
    if (t < 5 && this.head) {
      this.emit += dt * 14 * (1 - t / 5);
      while (this.emit >= 1) {
        this.emit -= 1;
        const p = this.group.worldToLocal(this.head.localToWorld(this._v.set(rnd(-0.5, 0.5), 0.8, rnd(-0.4, 0.2))));
        this.smoke.spawn({ x: p.x, y: p.y, z: p.z, vx: rnd(-0.3, 0.3), vy: rnd(0.5, 1), drag: 1, buoy: 1.8,
          life: rnd(1, 1.6), s0: 0.25, s1: rnd(0.9, 1.3), c0: [0.3, 0.29, 0.29], c1: [0.45, 0.44, 0.44], hot: 0,
          a0: 0.55, pal: palSmoke });
      }
    }
    const lineDone = this.lines.post.said || this.lines.post.utt === null || t > 6;
    if (t > 8.6 && lineDone && !h.isSpeaking()) this._finish();
  }

  _finish() {
    paint(this.paintList, 0, 0);
    this.avatar.root.position.set(0, 0, 0);
    if (this.head) this.head.scale.setScalar(1);
    this.canvas.style.transform = '';
    this.phase = null;
    this.returned = false;
    this.cloud = null;
    this.h.done();
  }
}
