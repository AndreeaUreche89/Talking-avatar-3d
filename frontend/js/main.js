/**
 * Punctul de intrare al aplicației: leagă scena 3D, controlerul de
 * blendshape-uri, redarea vocii și interfața de chat.
 *
 * Bucla de animare (requestAnimationFrame), la fiecare cadru:
 *   1. citește timpul curent al vocii (ceasul SpeechPlayer);
 *   2. eșantionează visema la acel timp (+ anticipare);
 *   3. convertește visemele în greutăți ARKit (matricea primită de la server);
 *   4. adaugă clipitul, privirea și mișcările idle;
 *   5. aplică LERP spre greutățile țintă și randează.
 */
import * as THREE from 'three';
import { createScene } from './scene.js';
import { createProceduralAvatar } from './avatar/proceduralAvatar.js';
import { exportAvatarGLB } from './avatar/exportGLB.js';
import { BlendshapeController } from './avatar/blendshapeController.js';
import { BODY } from './avatar/body.js';
import { GESTURES, BodyAnimator } from './avatar/gestures.js';
import { BlowMyMind } from './effects/nuke.js';
import { Walker } from './avatar/walker.js';
import { COUNTER } from './pharmacy.js';
import { SpeechPlayer } from './lipsync/speechPlayer.js';
import { VisemeTimeline } from './lipsync/timeline.js';
import { getJSON, postJSON, streamChat } from './api.js';

const $ = (id) => document.getElementById(id);

// Copie locală a matricei (folosită doar dacă /api/config nu răspunde)
let VISEMES = {
  SIL: {}, AA: { jawOpen: 0.55, mouthFunnel: 0.35 },
  EE: { mouthSmileLeft: 0.45, mouthSmileRight: 0.45, jawOpen: 0.2 }, MBP: { mouthClose: 0.9 },
  FV: { mouthShrugLower: 0.8, mouthUpperUpLeft: 0.25, mouthUpperUpRight: 0.25, jawOpen: 0.06 },
  WOO: { mouthPucker: 0.9, jawOpen: 0.08 },
  LDT: { jawOpen: 0.12, mouthStretchLeft: 0.35, mouthStretchRight: 0.35 },
  SH: { mouthFunnel: 0.55, mouthPucker: 0.2, jawOpen: 0.1 },
};
const VISEME_COLORS = {
  SIL: '#334052', AA: '#f2b45a', EE: '#6aa8ff', MBP: '#ff7a6b', FV: '#c792ea',
  WOO: '#37c9a7', LDT: '#8fa3b8', SH: '#f78fb3',
};
const DEBUG_SHAPES = [
  'jawOpen', 'mouthFunnel', 'mouthPucker', 'mouthClose', 'mouthShrugLower',
  'mouthSmileLeft', 'mouthSmileRight', 'mouthStretchLeft', 'mouthStretchRight',
  'mouthUpperUpLeft', 'mouthUpperUpRight', 'eyeBlinkLeft', 'eyeBlinkRight', 'browInnerUp',
];

// ---------------------------------------------------------------------------
// Scena și avatarul
// ---------------------------------------------------------------------------
const view = createScene($('view'));
let avatar = null;            // { root, rig?, head?, kind }
let controller = null;
let config = { tts: { piper: {} } };
// se rezolvă când știm ce voci are serverul (vezi init); send() o așteaptă
let configReady = Promise.resolve();
// grupul care poartă avatarul prin farmacie (mersul spre / dinspre tejghea)
const mover = new THREE.Group();
mover.name = 'AvatarMover';
view.scene.add(mover);

function setAvatar(next) {
  if (avatar) mover.remove(avatar.root);
  avatar = next;
  mover.add(avatar.root);
  controller = new BlendshapeController(avatar.root);
  applyLerpSettings();
  applyWireframe();
  const used = new Set(Object.values(VISEMES).flatMap((v) => Object.keys(v)));
  const missing = [...used].filter((n) => !controller.has(n) && !controller.has(n.replace(/(Left|Right)$/, '')));
  $('modelInfo').textContent = avatar.kind === 'procedural'
    ? `Procedural avatar "Andreea" · ${controller.names.length} ARKit morph targets · mouth rendered via stencil buffer`
    : `${avatar.name} · ${controller.mode.toUpperCase()} mode · ${controller.names.length} morph targets`
      + (controller.mode === 'arkit' && missing.length ? ` · missing: ${missing.join(', ')}` : '')
      + (controller.mode === 'none' ? ' · WARNING: the model has no facial blendshapes' : '');
  buildBars();
}

/** Încadrările camerei: tot corpul, bustul, fața (centru, înălțime, limite orbitale). */
const VIEWS = {
  full: { center: new THREE.Vector3(0, -5.25, 0), height: 13.6, polar: [0.3, 0.58] },
  half: { center: new THREE.Vector3(0, -2.1, 0), height: 6.4, polar: [0.33, 0.6] },
  face: { center: new THREE.Vector3(0, -0.3, 0), height: 3.2, polar: [0.36, 0.62] },
  // cadrul larg pentru ciuperca exploziei „Blow my mind” (fără buton)
  nuke: { center: new THREE.Vector3(0, -3.0, 0), height: 21, polar: [0.3, 0.58] },
};
let viewName = 'full';

function applyView(name, animate = true) {
  viewName = name;
  const v = VIEWS[name];
  // încadrările sunt relative la locul unde se află Andreea (lângă sau în spatele tejghelei)
  const center = v.center.clone().add(new THREE.Vector3(mover.position.x, 0, mover.position.z));
  view.frame(center, v.height, { azimuth: 0.9, polar: v.polar, animate });
  for (const b of document.querySelectorAll('[data-view]')) b.classList.toggle('on', b.dataset.view === name);
}

function useProcedural() {
  const a = createProceduralAvatar();
  setAvatar({ ...a, kind: 'procedural' });
  view.setStage(BODY.floorY);
  applyView(viewName, false);
}

/** Pornește un gest (dacă avatarul are corp). */
function gesture(name) {
  if (!avatar?.animator) return;
  avatar.animator.play(name);
}

/**
 * Gesturi declanșate de cuvinte din mesajul utilizatorului (română/engleză),
 * ca avatarul să reacționeze imediat, înainte de răspunsul LLM-ului.
 */
const GESTURE_WORDS = [
  [/(dans|danseaz|dance|dancing|party)/i, 'dance'],
  [/(rote[sș]te|[iî]nv[aâ]rte|spin|turn around)/i, 'spin'],
  [/(bravo|super|felicit|yay|congrat|great job|awesome|minunat)/i, 'cheer'],
  [/(plec[aă]ciune|bow|mul[tț]umesc|multumesc|thank)/i, 'bow'],
  [/(nu [sș]tiu|habar|don'?t know|idk|no idea)/i, 'shrug'],
  [/(salut|bun[aă]|hello|hi|hey|ceau|hei|pa|bye|goodbye|la revedere)/i, 'wave'],
  [/(da|yes|exact|agree|sigur)/i, 'nod'],
];
const gestureFor = (text) => GESTURE_WORDS.find(([re]) => re.test(text))?.[1] ?? null;

// ---------------------------------------------------------------------------
// Vocea
// ---------------------------------------------------------------------------
const metrics = {};
const player = new SpeechPlayer({
  onStart(utt) {
    if (metrics.tSend && !metrics.firstSpeech) {
      metrics.firstSpeech = performance.now() - metrics.tSend;
      renderMetrics();
    }
    showSubtitle(utt);
    showPhonemes(utt);
  },
  onIdle() { $('subtitle').innerHTML = ''; },
  onWarning(msg) { setChip('llmStatus', msg, 'warn'); },
});

function refreshVoices() {
  const lang = $('lang').value;
  const sel = $('voice');
  const previous = sel.value;
  const voices = SpeechPlayer.voices(lang);
  sel.innerHTML = voices.length
    ? voices.map((v) => `<option value="${v.voiceURI}">${v.name}${v.localService ? '' : ' (online)'}</option>`).join('')
    : '<option value="">(no voice installed for this language)</option>';
  if (voices.some((v) => v.voiceURI === previous)) sel.value = previous;
  player.voiceURI = sel.value;
}
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = refreshVoices;

// ---------------------------------------------------------------------------
// Subtitrare, foneme, metrici
// ---------------------------------------------------------------------------
function showSubtitle(utt) {
  const parts = [];
  let pos = 0;
  utt.words.forEach((w, i) => {
    parts.push(escapeHtml(utt.text.slice(pos, w.c)));
    parts.push(`<span class="w" data-i="${i}">${escapeHtml(utt.text.slice(w.c, w.c + w.text.length))}</span>`);
    pos = w.c + w.text.length;
  });
  parts.push(escapeHtml(utt.text.slice(pos)));
  $('subtitle').innerHTML = parts.join('');
}

let lastWord = -2;
function highlightWord(i) {
  if (i === lastWord) return;
  lastWord = i;
  for (const el of $('subtitle').querySelectorAll('.w')) {
    const k = Number(el.dataset.i);
    el.classList.toggle('spoken', k < i);
    el.classList.toggle('now', k === i);
  }
}

function showPhonemes(utt) {
  $('phonemes').textContent = utt.phonemes
    .map((p) => `${p.word}: ${p.syllables.map((s) => s.join(' ')).join(' · ')}`).join('   |   ');
}

function renderMetrics(stats) {
  if (stats) Object.assign(metrics, { server: stats });
  const ms = (v) => (v == null ? '—' : `${Math.round(v)} ms`);
  const rows = [
    ['first token', ms(metrics.firstToken)],
    ['first sentence', ms(metrics.firstUtterance)],
    ['lips start', ms(metrics.firstSpeech)],
  ];
  if (metrics.server) rows.push(['tokens / sentences', `${metrics.server.tokens} / ${metrics.server.utterances}`]);
  $('metrics').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
}

function setChip(id, text, cls = '') {
  const el = $(id);
  el.textContent = text;
  el.className = `chip ${cls}`;
}

const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------------------------------------------------------------------------
// Panoul debug: bare de greutăți + linia temporală
// ---------------------------------------------------------------------------
let barEls = {};
function buildBars() {
  $('bars').innerHTML = DEBUG_SHAPES.map((n) => `
    <div class="bar${controller?.has(n) || avatar?.kind === 'procedural' ? '' : ' missing'}" data-n="${n}">
      <span>${n}</span><span class="bar-track"><span class="bar-fill"></span></span><span class="v">0.00</span>
    </div>`).join('');
  barEls = {};
  for (const el of $('bars').querySelectorAll('.bar')) {
    barEls[el.dataset.n] = { fill: el.querySelector('.bar-fill'), val: el.querySelector('.v') };
  }
}

function updateBars(weights) {
  for (const [n, el] of Object.entries(barEls)) {
    const w = weights[n] ?? 0;
    el.fill.style.width = `${(w * 100).toFixed(1)}%`;
    el.val.textContent = w.toFixed(2);
  }
}

function drawTimeline(item, t) {
  const cv = $('timelineCanvas');
  const dpr = window.devicePixelRatio || 1;
  const W = cv.clientWidth * dpr, H = cv.clientHeight * dpr;
  if (cv.width !== W) { cv.width = W; cv.height = H; }
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  if (!item) return;
  const { visemes, duration } = item.utt;
  ctx.font = `${10 * dpr}px ui-monospace, monospace`;
  ctx.textBaseline = 'middle';
  for (const e of visemes) {
    const x = (e.t / duration) * W, w = Math.max(1, (e.d / duration) * W);
    ctx.globalAlpha = 0.35 + 0.65 * (e.a ?? 1);
    ctx.fillStyle = VISEME_COLORS[e.v] ?? '#888';
    ctx.fillRect(x, 6 * dpr, w - dpr, H - 12 * dpr);
    if (w > 26 * dpr) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#0b1018';
      ctx.fillText(e.v, x + 3 * dpr, H / 2);
    }
  }
  ctx.globalAlpha = 1;
  if (t != null) {
    ctx.fillStyle = '#fff';
    ctx.fillRect((t / duration) * W - dpr, 0, 2 * dpr, H);
  }
}

// ---------------------------------------------------------------------------
// Bucla de animare
// ---------------------------------------------------------------------------
const clock = new THREE.Timer();
const idle = { nextBlink: 1.5, blinkUntil: 0, nextGaze: 1, gazeTarget: new THREE.Vector2(), gaze: new THREE.Vector2() };
let lastViseme = '';
let lastSpeaking = false;
let frameNo = 0;
// cursorul în coordonate normalizate [-1, 1] față de centrul scenei
const look = { active: false, target: new THREE.Vector2(), cur: new THREE.Vector2(), zero: new THREE.Vector2() };
$('view').addEventListener('pointermove', (e) => {
  const r = $('view').getBoundingClientRect();
  look.target.set(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1) + 0.3);
  look.target.clampScalar(-1, 1);
  look.active = true;
});
$('view').addEventListener('pointerleave', () => { look.active = false; });

function animate() {
  requestAnimationFrame(animate);
  clock.update();
  const dt = Math.min(clock.getDelta(), 0.1);
  const T = clock.getElapsed();
  view.resize();
  player.tick();

  // 1-3. visema curentă -> greutăți ARKit
  const item = player.current;
  const t = item ? player.time() : null;
  let visemeWeights = {}, current = 'SIL';
  if (item && t != null) {
    ({ weights: visemeWeights, current } = item.timeline.sample(t));
    highlightWord(VisemeTimeline.wordAt(item.utt.words, t));
  }
  const intensity = Number($('intensity').value);
  const targets = controller.visemeToTargets(visemeWeights, VISEMES);
  for (const k of Object.keys(targets)) targets[k] *= intensity;
  const amp = player.amplitude();
  if (amp != null && targets.jawOpen) targets.jawOpen *= 0.65 + 0.7 * amp;   // energia vocii

  // 4. expresii și idle
  const speaking = !!item;
  if (T > idle.nextBlink) {
    idle.blinkUntil = T + 0.11;
    idle.nextBlink = T + (Math.random() < 0.15 ? 0.25 : 2 + Math.random() * 4);   // uneori clipește de două ori
  }
  const blink = T < idle.blinkUntil ? 1 : 0;
  targets.eyeBlinkLeft = blink;
  targets.eyeBlinkRight = blink;
  const text = item?.utt.text ?? '';
  targets.browInnerUp = speaking ? (text.endsWith('?') ? 0.6 : text.endsWith('!') ? 0.35 : 0.1) : 0;
  // zâmbet de bază: larg în repaus, discret (dar prezent) în timpul vorbirii
  const happy = ['cheer', 'dance', 'wave', 'spin', 'bow'].includes(avatar.animator?.playing);
  const smile = blow.smile ?? (happy ? 0.7 : speaking ? 0.15 : 0.45);
  targets.mouthSmileLeft = (targets.mouthSmileLeft ?? 0) + smile;
  targets.mouthSmileRight = (targets.mouthSmileRight ?? 0) + smile;
  blow.face(targets);

  // 5. lerp + aplicare
  controller.setTargets(targets);
  controller.update(dt);
  const weights = controller.snapshot();

  if (T > idle.nextGaze) {
    idle.gazeTarget.set((Math.random() - 0.5) * 0.25, (Math.random() - 0.5) * 0.12);
    idle.nextGaze = T + 1.2 + Math.random() * 2.5;
  }
  idle.gaze.lerp(idle.gazeTarget, 1 - Math.exp(-14 * dt));
  // privirea (și puțin capul) urmăresc cursorul mouse-ului, când e deasupra scenei
  look.cur.lerp(look.active ? look.target : look.zero, 1 - Math.exp(-4 * dt));
  avatar.rig?.apply(weights, { x: idle.gaze.x + look.cur.x * 0.35, y: idle.gaze.y - look.cur.y * 0.2 });
  avatar.animator?.update(dt, { T, speaking, amp: amp ?? (weights.jawOpen ?? 0) });

  const target = avatar.head ?? avatar.headBone;
  if (target && $('idle').checked) {
    const nod = speaking ? 0.04 * (weights.jawOpen ?? 0) : 0;
    target.rotation.y = (target.userData.baseRotY ??= target.rotation.y) + 0.06 * Math.sin(0.37 * T) + 0.025 * Math.sin(0.83 * T)
      + 0.3 * look.cur.x;
    target.rotation.x = (target.userData.baseRotX ??= target.rotation.x) + 0.025 * Math.sin(0.51 * T) + nod
      - 0.15 * look.cur.y;
    target.rotation.z = (target.userData.baseRotZ ??= target.rotation.z) + 0.015 * Math.sin(0.29 * T);
  }

  if (speaking !== lastSpeaking) {             // haloul din spatele avatarului (CSS)
    lastSpeaking = speaking;
    $('stage').classList.toggle('speaking', speaking);
  }
  if (current !== lastViseme) {
    lastViseme = current;
    const chip = $('visemeChip');
    chip.textContent = current;
    chip.classList.toggle('active', current !== 'SIL');
  }
  if (!$('debugPanel').hidden && (frameNo++ % 2 === 0)) {
    updateBars(weights);
    drawTimeline(item, t);
  }

  blow.update(dt);
  walker.update(dt, blow.running);
  view.update(dt, T, speaking ? 0.35 + 0.65 * Math.min(1, (weights.jawOpen ?? 0) * 2) : 0);
  view.renderer.render(view.scene, view.camera);
}

// ---------------------------------------------------------------------------
// Conversația
// ---------------------------------------------------------------------------
const history = [];
let abort = null;

function addMessage(role, text = '') {
  const el = document.createElement('div');
  el.className = `msg ${role}`;
  el.textContent = text;
  $('chat').appendChild(el);
  $('chat').scrollTop = $('chat').scrollHeight;
  return el;
}

function stopAll() {
  abort?.abort();
  abort = null;
  player.stop();
  $('subtitle').innerHTML = '';
  $('send').disabled = false;
}

/**
 * Trimite un mesaj. Modul „Direct” rostește textul exact, printr-un singur
 * apel /api/speak. Modul „LLM” citește fluxul /api/chat: tokenii completează
 * bula de chat, iar fiecare propoziție („utterance”) intră în coada vocii.
 */
async function send(text) {
  intro.cancel();             // utilizatorul a scris înainte de introducere: o sărim
  stopAll();
  player.unlock();
  // imediat după pornirea serverului, /api/config poate dura câteva secunde
  // (se încarcă dicționarul englez): fără așteptare s-ar folosi vocea din browser
  await configReady;
  const lang = $('lang').value;
  const tts = $('tts').value;
  const rate = Number($('rate').value);
  Object.keys(metrics).forEach((k) => delete metrics[k]);
  metrics.tSend = performance.now();
  renderMetrics();
  addMessage('user', text);
  const g = gestureFor(text);
  if (g) gesture(g);

  if (document.querySelector('input[name="mode"]:checked').value === 'direct') {
    try {
      const utt = await postJSON('/api/speak', { text, lang, tts, rate });
      metrics.firstUtterance = performance.now() - metrics.tSend;
      renderMetrics();
      player.enqueue(utt);
    } catch (e) {
      addMessage('assistant error', e.message);
    }
    return;
  }

  const bubble = addMessage('assistant pending');
  // cât timp modelul „se gândește”: mâna la bărbie (dacă nu face deja alt gest)
  const thinking = !g && avatar?.animator && !$('demo').checked;
  if (thinking) gesture('think');
  $('send').disabled = true;
  abort = new AbortController();
  let answer = '';
  try {
    await streamChat({
      message: text, lang, tts, rate, demo: $('demo').checked,
      model: $('model').value || null, history: history.slice(-8),
    }, (ev) => {
      switch (ev.type) {
        case 'token':
          if (metrics.firstToken == null) { metrics.firstToken = performance.now() - metrics.tSend; renderMetrics(); }
          answer += ev.text;
          bubble.textContent = answer;
          $('chat').scrollTop = $('chat').scrollHeight;
          break;
        case 'utterance':
          if (metrics.firstUtterance == null) {
            metrics.firstUtterance = performance.now() - metrics.tSend;
            renderMetrics();
            avatar?.animator?.stop('think');
          }
          player.enqueue(ev);
          break;
        case 'error':
          bubble.classList.add('error');
          bubble.textContent = (answer ? `${answer}\n\n` : '') + ev.message;
          break;
        case 'done':
          renderMetrics(ev.stats);
          break;
        default:
      }
    }, abort.signal);
    if (answer) {
      history.push({ role: 'user', content: text }, { role: 'assistant', content: answer });
    }
  } catch (e) {
    if (e.name !== 'AbortError') {
      bubble.classList.add('error');
      bubble.textContent = `Connection to the server failed: ${e.message}`;
    }
  } finally {
    bubble.classList.remove('pending');
    avatar?.animator?.stop('think');
    $('send').disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Setări
// ---------------------------------------------------------------------------
function applyLerpSettings() {
  if (!controller) return;
  const k = Number($('lerp').value);
  controller.speeds.mouth = k;
  controller.speeds.jaw = k * 0.9;           // maxilarul e mai greu, se mișcă puțin mai lent decât buzele
  controller.lerpEnabled = !$('noLerp').checked;
}

function applyWireframe() {
  const on = $('wireframe').checked;
  avatar?.root.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of [].concat(o.material)) if ('wireframe' in m) m.wireframe = on;
  });
}

/** Piper dacă serverul are o voce pentru limba selectată, altfel vocea din browser. */
function pickEngine() {
  const engine = config.tts.piper?.[$('lang').value] ? 'piper' : 'browser';
  if ($('tts').value !== 'none') $('tts').value = engine;
  player.engine = $('tts').value;
}

function checkPiper() {
  if ($('tts').value === 'piper' && !config.tts.piper?.[$('lang').value]) {
    setChip('llmStatus', 'Piper is not configured on the server for this language: using the browser voice', 'warn');
  }
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('input').value.trim();
  if (!text) return;
  $('input').value = '';
  $('input').style.height = '';
  send(text);
});
$('input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('form').requestSubmit(); }
});
// câmpul de text crește odată cu mesajul (până la max-height din CSS)
$('input').addEventListener('input', () => {
  $('input').style.height = 'auto';
  $('input').style.height = `${$('input').scrollHeight}px`;
});
// întrebările sugerate din mesajul de bun venit
for (const b of document.querySelectorAll('[data-prompt]')) {
  b.addEventListener('click', () => send(b.dataset.prompt));
}
$('stop').addEventListener('click', () => { intro.cancel(); stopAll(); });
$('lang').addEventListener('change', () => { refreshVoices(); pickEngine(); checkPiper(); });
$('voice').addEventListener('change', () => { player.voiceURI = $('voice').value; });
$('tts').addEventListener('change', () => { player.engine = $('tts').value; checkPiper(); });
for (const [id, out, fmt] of [['rate', 'rateOut', (v) => `${Number(v).toFixed(2)}×`],
  ['intensity', 'intensityOut', (v) => Number(v).toFixed(2)], ['lerp', 'lerpOut', (v) => v]]) {
  $(id).addEventListener('input', () => { $(out).textContent = fmt($(id).value); applyLerpSettings(); });
}
$('noLerp').addEventListener('change', applyLerpSettings);
$('wireframe').addEventListener('change', applyWireframe);
$('debug').addEventListener('change', () => { $('debugPanel').hidden = !$('debug').checked; });
$('procedural').addEventListener('click', () => { if (!blow.running) useProcedural(); });
$('blowBtn').addEventListener('click', () => blowMyMind());
$('counterBtn').addEventListener('click', () => toggleCounter());
for (const b of document.querySelectorAll('[data-gesture]')) {
  b.addEventListener('click', () => gesture(b.dataset.gesture));
}
for (const b of document.querySelectorAll('[data-view]')) {
  b.addEventListener('click', () => applyView(b.dataset.view));
}
// tastele 1-8: gesturi rapide; F / H / C: cadrul camerei (când nu se scrie în chat)
window.addEventListener('keydown', (e) => {
  if (e.target.closest?.('textarea, input, select')) return;
  const names = Object.keys(GESTURES).filter((n) => !GESTURES[n].hidden);
  const i = Number(e.key) - 1;
  if (i >= 0 && i < names.length) gesture(names[i]);
  if (e.key === '9') blowMyMind();
  if (e.key === 'b') toggleCounter();
  if (e.key === 'f') applyView('full');
  if (e.key === 'h') applyView('half');
  if (e.key === 'c') applyView('face');
});
/**
 * Articulațiile corpului într-un .glb exportat de noi (nodurile păstrează numele:
 * Hips, Spine, ShoulderL...). Dacă există toate, gesturile merg și pe model.
 */
function bodyJointsFrom(root) {
  const names = ['Hips', 'Spine', 'Neck', 'ShoulderL', 'ElbowL', 'WristL', 'ShoulderR', 'ElbowR', 'WristR',
    'HipL', 'KneeL', 'AnkleL', 'HipR', 'KneeR', 'AnkleR'];
  const joints = {};
  for (const n of names) {
    const o = root.getObjectByName(n);
    if (!o) return null;
    o.rotation.reorder('ZXY');
    o.userData.rest = o.rotation.clone();
    joints[n[0].toLowerCase() + n.slice(1)] = o;
  }
  joints.hips.userData.restPos = joints.hips.position.clone();
  return joints;
}

/** `source` = File sau Response (ambele au arrayBuffer()). */
async function loadModel(source, name) {
  try {
    const { root, face, headBone } = await view.loadGLB(source);
    const joints = bodyJointsFrom(root);
    setAvatar({ root, headBone, kind: 'glb', name, animator: joints ? new BodyAnimator(joints) : null });
    let hint = null;                 // încadrare salvată în fișier (avatarul exportat de noi)
    root.traverse((o) => { hint ??= o.userData.frame ?? null; });
    view.setStage(hint?.floorY ?? null);
    if (hint) {
      view.frame(new THREE.Vector3(...hint.center).add(new THREE.Vector3(mover.position.x, 0, mover.position.z)), hint.height, { azimuth: 1.4, polar: [0.2, 0.8] });
      return;
    }
    // model străin: încadrăm camera pe fața lui (sau pe tot modelul, dacă nu găsim fața)
    const box = new THREE.Box3().setFromObject(face ?? root);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    view.frame(center, Math.max(size.y, size.x) * (face ? 2.2 : 1.1), { azimuth: 1.4, polar: [0.2, 0.8] });
  } catch (e) {
    $('modelInfo').textContent = `The model could not be loaded: ${e.message}`;
  }
}

$('glb').addEventListener('change', async () => {
  const file = $('glb').files[0];
  if (!file) return;
  await loadModel(file, file.name);
  $('glb').value = '';
});
$('bundledGlb').addEventListener('click', async () => {
  const res = await fetch('models/andreea.glb');
  if (!res.ok) { $('modelInfo').textContent = 'File models/andreea.glb is missing'; return; }
  await loadModel(res, 'andreea.glb');
});
$('exportGlb').addEventListener('click', async () => {
  const data = await exportAvatarGLB();
  // descărcare din browser: un link temporar către datele din memorie
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type: 'model/gltf-binary' }));
  a.download = 'andreea.glb';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('model').addEventListener('change', warmupModel);

async function warmupModel() {
  const model = $('model').value;
  if (!model || $('demo').checked) return;
  setChip('llmStatus', `loading ${model}…`);
  const r = await postJSON('/api/warmup', { model }).catch((e) => ({ ok: false, error: e.message }));
  setChip('llmStatus', r.ok ? `Ollama · ${model} ready (${r.seconds}s)` : `Ollama: ${r.error}`, r.ok ? 'ok' : 'warn');
}

// ---------------------------------------------------------------------------
// „Blow my mind” 🤯 (pentru pacienții grăbiți și zilele cu SIUI picat)
// ---------------------------------------------------------------------------
const BLOW_LINES = {
  en: {
    pre: ['Wait... the S.I.U.I. system is down. AGAIN?!', "Please, be patient! I'm only ONE pharmacist!",
      'No, no, no... the system crashed again?!'],
    post: ["Ahem. Okay. I'm calm now. Next patient, please!", 'Sorry about that. The system is back, I promise!'],
  },
  ro: {
    pre: ['Stați puțin... iar a picat SIUI-ul?!', 'Vă rog, aveți răbdare! Sunt doar UN farmacist!',
      'Nu, nu, nu... iar nu merge sistemul?!'],
    post: ['Hm. Gata, m-am calmat. Următorul pacient, vă rog!', 'Scuzați. Sistemul a revenit, promit!'],
  },
};
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const blow = new BlowMyMind(view, $('stage'), BODY.floorY);

function blowMyMind({ fromTour = false } = {}) {
  if (!avatar || blow.running) return;
  if (!fromTour) intro.cancel();      // apăsat de utilizator în timpul turului: turul se oprește
  stopAll();
  player.unlock();
  const lang = BLOW_LINES[$('lang').value] ? $('lang').value : 'en';
  const back = viewName === 'nuke' ? 'full' : viewName;
  $('blowBtn').disabled = true;
  blow.start(avatar, {
    speak: (kind) => postJSON('/api/speak', { text: pick(BLOW_LINES[lang][kind]), lang, tts: $('tts').value,
      rate: Number($('rate').value) }),
    say: (utt) => player.enqueue(utt),
    isSpeaking: () => player.busy,
    stopSpeech: () => player.stop(),
    setView: (name) => applyView(name),
    restoreView: () => applyView(back),
    gesture,
    stopGesture: (name) => avatar?.animator?.stop(name),
    audio: () => player.audioCtx,
    origin: () => mover.position,
    done: () => { $('blowBtn').disabled = false; },
  });
}

// ---------------------------------------------------------------------------
// Tejgheaua: Andreea merge în spatele ei și înapoi (butonul „Counter”, tasta B)
// ---------------------------------------------------------------------------
const walker = new Walker(mover, {
  animator: () => avatar?.animator ?? null,
  onMove: (dx, dz) => view.shift(dx, dz),
  onArrive: () => updateCounterButton(),
});

function updateCounterButton() {
  const behind = walker.place === 'behind';
  $('counterBtn').innerHTML = behind
    ? '<span aria-hidden="true">🚶‍♀️</span>Come out'
    : '<span aria-hidden="true">🏪</span>Behind counter';
  $('counterBtn').title = behind ? 'Walk back in front of the counter (B)' : 'Walk behind the counter (B)';
}

function toggleCounter() {
  if (!avatar || blow.running) return;
  const toBehind = walker.place !== 'behind';
  const pts = toBehind ? COUNTER.path : [...COUNTER.path.slice(0, -1).reverse(), { x: 0, z: 0 }];
  walker.go(toBehind ? 'behind' : 'front', pts);
  updateCounterButton();
}

// ---------------------------------------------------------------------------
// Introducerea rostită la pornire
// ---------------------------------------------------------------------------
const INTRO = {
  en: "Hi, I'm Andreea! Welcome to my Talking Avatar 3D project. I'm built entirely from code in Three.js, "
    + 'from my brown eyes to every strand of my hair, and my lips move in sync with every word I say. '
    + 'Let me show you what the buttons at the bottom of the screen can do.',
  ro: 'Bună, sunt Andreea! Bine ai venit la proiectul meu, Talking Avatar 3D. Sunt construită în întregime '
    + 'din cod, în Three.js, de la ochii căprui până la fiecare fir de păr, iar buzele mele se mișcă sincron '
    + 'cu fiecare cuvânt. Hai să îți arăt ce fac butoanele din josul ecranului.',
};

/** Turul butoanelor de gesturi, după introducere: [gest, ce spune Andreea]. */
const TOUR = {
  en: [
    ['wave', 'This is Wave. Hello there!'],
    ['cheer', 'Cheer, for when something goes great!'],
    ['think', 'Think, when I need a moment to reflect.'],
    ['shrug', "Shrug, when I really don't know."],
    ['bow', 'Bow, to say thank you.'],
    ['dance', "Dance! Let's have some fun!"],
    ['spin', 'Spin, a quick turn around.'],
    ['nod', 'Nod, to say yes.'],
    ['counter', 'This button takes me behind the counter, where I serve my patients.'],
    ['blow', 'And my favorite button: Blow my mind! I use it in those rare moments when patients are in a hurry, '
      + "when someone asks for a prescription-only medicine without a prescription, I refuse, and they won't take "
      + 'no for an answer, or when the S.I.U.I. system is down. Watch this!'],
    ['out', "And the same button brings me back out. Now it's your turn: ask me anything, in English or Romanian!"],
  ],
  ro: [
    ['wave', 'Acesta este Wave, salutul. Bună!'],
    ['cheer', 'Cheer, când ceva iese grozav!'],
    ['think', 'Think, când am nevoie să mă gândesc puțin.'],
    ['shrug', 'Shrug, când chiar nu știu.'],
    ['bow', 'Bow, ca să îți mulțumesc.'],
    ['dance', 'Dance! Hai să ne distrăm!'],
    ['spin', 'Spin, o rotire rapidă.'],
    ['nod', 'Nod, ca să spun da.'],
    ['counter', 'Butonul acesta mă duce în spatele tejghelei, unde îmi servesc pacienții.'],
    ['blow', 'Și butonul meu preferat: Blow my mind! Îl folosesc în momentele rare când pacienții sunt grăbiți, '
      + 'când cineva solicită un medicament fără prescripție medicală, îl refuz și nu acceptă refuzul, '
      + 'sau când nu funcționează sistemul SIUI. Priviți!'],
    ['out', 'Iar același buton mă aduce înapoi. Acum e rândul tău: întreabă-mă orice, în română sau în engleză!'],
  ],
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Evidențiază butonul gestului care e prezentat (null = niciunul). */
function highlightGesture(name) {
  for (const b of document.querySelectorAll('[data-gesture]')) b.classList.toggle('demo', b.dataset.gesture === name);
  $('blowBtn').classList.toggle('demo', name === 'blow');
  $('counterBtn').classList.toggle('demo', name === 'counter' || name === 'out');
}

/**
 * Chrome (politica „autoplay”) nu lasă o pagină să scoată sunet înainte ca
 * utilizatorul să interacționeze cu ea. Dacă sunetul e deja permis, Andreea
 * vorbește imediat; altfel apare butonul „Say hello” și introducerea pornește
 * la primul click / prima tastă, oriunde în pagină.
 */
const intro = {
  state: 'idle',              // idle | waiting | playing | done
  async play() {
    if (this.state === 'playing' || this.state === 'done') return;
    this.state = 'playing';
    this.unbind?.();
    $('introBtn').hidden = true;
    player.unlock();           // în interiorul gestului utilizatorului: AudioContext pornește
    const lang = TOUR[$('lang').value] ? $('lang').value : 'en';
    const speak = (text) => postJSON('/api/speak', { text, lang, tts: $('tts').value, rate: Number($('rate').value) });
    const lines = [INTRO[lang], ...TOUR[lang].map(([, text]) => text)];
    const utts = [speak(lines[0])];
    const live = () => this.state === 'playing';
    /** Așteaptă până când condiția e adevărată sau turul e anulat. */
    const until = async (cond) => { while (live() && !cond()) await sleep(100); };
    try {
      const first = await utts[0];
      if (!live()) return;
      // restul frazelor se sintetizează cât timp vorbește introducerea: între pași nu apar pauze
      for (const text of lines.slice(1)) utts.push(speak(text));
      utts.forEach((p) => p.catch(() => {}));
      addMessage('assistant', lines[0]);
      gesture('wave');
      player.enqueue(first);
      await until(() => !player.busy && !avatar?.animator?.playing);
      // turul: fiecare buton e evidențiat, Andreea spune ce face și execută gestul
      for (const [i, [name]] of TOUR[lang].entries()) {
        const utt = await utts[i + 1];
        await sleep(350);
        if (!live()) return;
        highlightGesture(name);
        if (GESTURES[name]) gesture(name);
        // tejgheaua: merge în spatele ei (și, la final, înapoi) în timp ce vorbește
        if (name === 'counter' && walker.place !== 'behind') toggleCounter();
        if (name === 'out' && walker.place === 'behind') toggleCounter();
        player.enqueue(utt);
        await until(() => !player.busy && !avatar?.animator?.playing);
        if (name === 'blow' && live()) {
          // după explicație, demonstrația: explozia completă, apoi turul continuă
          blowMyMind({ fromTour: true });
          await until(() => !blow.running);
        }
      }
    } catch (e) {
      console.warn('Intro:', e);
      setChip('llmStatus', `Intro unavailable: ${e.message}`, 'warn');
    } finally {
      highlightGesture(null);
      if (this.state === 'playing') this.state = 'done';
    }
  },
  schedule() {
    const probe = new AudioContext();
    const allowed = probe.state === 'running';
    probe.close();
    // vocea din browser (Web Speech) cere și ea o interacțiune anterioară
    const browserOk = $('tts').value !== 'browser' || navigator.userActivation?.hasBeenActive;
    if (allowed && browserOk) { this.play(); return; }
    this.state = 'waiting';
    $('introBtn').hidden = false;
    const go = () => this.play();
    window.addEventListener('pointerdown', go, { capture: true });
    window.addEventListener('keydown', go, { capture: true });
    this.unbind = () => {
      window.removeEventListener('pointerdown', go, { capture: true });
      window.removeEventListener('keydown', go, { capture: true });
    };
  },
  cancel() {
    if (this.state === 'done') return;
    this.unbind?.();
    $('introBtn').hidden = true;
    highlightGesture(null);
    this.state = 'done';
  },
};

async function init() {
  await new Promise((r) => setTimeout(r, 50));   // spinner-ul „Generating…” apare întâi
  useProcedural();
  $('loading').hidden = true;
  refreshVoices();
  renderMetrics();
  requestAnimationFrame(animate);

  configReady = getJSON('/api/config').then((c) => {
    config = c;
    VISEMES = config.visemes;
    // Piper configurat pe server pentru limba aleasă: sincronizare exactă în orice browser
    pickEngine();
  }).catch(() => { /* se folosește copia locală */ });
  await configReady;
  intro.schedule();           // nu așteaptă verificarea Ollama: vocea nu depinde de LLM

  const models = await getJSON('/api/models').catch(() => ({ available: false, models: [] }));
  if (models.available && models.models.length) {
    $('model').innerHTML = models.models.map((m) => `<option>${m}</option>`).join('');
    if (models.default && models.models.includes(models.default)) $('model').value = models.default;
    setChip('llmStatus', `Ollama connected · ${models.models.length} models`, 'ok');
    warmupModel();
  } else {
    $('demo').checked = true;
    setChip('llmStatus', models.available ? 'Ollama has no models · demo mode' : 'Ollama unavailable · demo mode', 'warn');
  }
}

init();

// acces din consola browserului (util la prezentare / depanare)
window.avatarApp = { view, player, intro, blow, blowMyMind, walker, mover, toggleCounter, get controller() { return controller; }, get avatar() { return avatar; } };
