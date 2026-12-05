/**
 * Redarea propozițiilor („utterances”) în ordine, cu un CEAS comun pentru
 * voce și animație. Trei motoare:
 *
 *  - audio   : WAV generat pe server (Piper). Ceasul = AudioContext.currentTime,
 *              cel mai precis. Un AnalyserNode dă și amplitudinea sunetului.
 *  - browser : Web Speech API. Durata reală a vocii nu se cunoaște dinainte,
 *              așa că ceasul este RESINCRONIZAT la fiecare cuvânt (evenimentul
 *              `onboundary`) și CALIBRAT după fiecare propoziție (raportul dintre
 *              durata reală și cea estimată).
 *  - none    : fără sunet; doar animația, după ceasul sistemului.
 *
 * Propozițiile următoare sunt pregătite (audio decodat) cât timp rulează cea
 * curentă, deci între ele nu apare așteptare.
 */
import { VisemeTimeline } from './timeline.js';

const now = () => performance.now() / 1000;

export class SpeechPlayer {
  constructor(callbacks = {}) {
    this.cb = callbacks;          // onStart(utt), onEnd(utt), onIdle(), onWarning(msg)
    this.queue = [];
    this.current = null;
    this.engine = 'browser';      // preferința utilizatorului: browser | piper | none
    this.voiceURI = '';
    this.browserRatio = 1.0;      // calibrare: durată reală / durată estimată
    this.audioCtx = null;
    this.analyser = null;
    this._buf = null;
  }

  // ---- AudioContext (pornit doar după un gest al utilizatorului) ---------
  unlock() {
    if (!this.audioCtx) {
      this.audioCtx = new AudioContext();
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.connect(this.audioCtx.destination);
      this._buf = new Float32Array(this.analyser.fftSize);
    }
    if (this.audioCtx.state === 'suspended') this.audioCtx.resume();
  }

  static voices(lang) {
    if (!('speechSynthesis' in window)) return [];
    return speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith(lang));
  }

  get busy() { return !!this.current || this.queue.length > 0; }

  // ---- coada ---------------------------------------------------------------
  enqueue(utt) {
    const item = { utt, timeline: new VisemeTimeline(utt.visemes, utt.duration), ready: null };
    if (utt.audio && this.audioCtx) item.ready = this._decode(utt.audio).then((b) => { item.buffer = b; });
    this.queue.push(item);
    if (!this.current) this._next();
  }

  async _decode(b64) {
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    return this.audioCtx.decodeAudioData(bytes.buffer);
  }

  async _next() {
    const item = this.queue.shift();
    if (!item) {
      this.current = null;
      this.cb.onIdle?.();
      return;
    }
    this.current = item;
    if (item.ready) {
      try { await item.ready; } catch { item.buffer = null; }
    }
    if (this.current !== item) return;                 // oprit între timp
    item.engine = item.buffer ? 'audio' : (this.engine === 'none' ? 'none' : 'browser');
    if (item.engine === 'browser' && !('speechSynthesis' in window)) item.engine = 'none';
    this.cb.onStart?.(item.utt);
    if (item.engine === 'audio') this._playAudio(item);
    else if (item.engine === 'browser') this._playBrowser(item);
    else item.clock = { start: now() };
  }

  _finish(item) {
    if (this.current !== item) return;
    this.cb.onEnd?.(item.utt);
    this.current = null;
    this._next();
  }

  stop() {
    this.queue = [];
    const item = this.current;
    this.current = null;
    if (item?.source) { try { item.source.stop(); } catch { /* deja oprit */ } }
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  }

  // ---- motorul audio (Piper) ---------------------------------------------
  _playAudio(item) {
    const src = this.audioCtx.createBufferSource();
    src.buffer = item.buffer;
    src.connect(this.analyser);
    src.onended = () => this._finish(item);
    item.source = src;
    item.clock = { start: this.audioCtx.currentTime };
    src.start();
  }

  // ---- motorul Web Speech API --------------------------------------------
  _playBrowser(item) {
    const { utt } = item;
    const u = new SpeechSynthesisUtterance(utt.text);
    u.lang = utt.lang === 'ro' ? 'ro-RO' : 'en-US';
    u.rate = utt.rate ?? 1;
    const voice = speechSynthesis.getVoices().find((v) => v.voiceURI === this.voiceURI)
      ?? SpeechPlayer.voices(utt.lang)[0];
    if (voice) u.voice = voice;
    else this.cb.onWarning?.(`No voice is installed for language "${utt.lang}".`);

    const clock = { started: false, anchorReal: 0, anchorTl: 0, word: -1, boundaries: 0, startReal: 0 };
    item.clock = clock;
    u.onstart = () => {
      clock.started = true;
      clock.startReal = clock.anchorReal = now();
    };
    u.onboundary = (e) => {
      if (e.name && e.name !== 'word') return;
      const words = utt.words;
      let idx = -1;
      for (let i = 0; i < words.length; i++) if (words[i].c <= e.charIndex) idx = i;
      if (idx < 0) return;
      clock.anchorTl = words[idx].t;               // resincronizare pe începutul cuvântului
      clock.anchorReal = now();
      clock.word = idx;
      clock.boundaries++;
    };
    const done = () => {
      if (item.engine !== 'browser') return;       // abandonat (vezi timeout-ul de mai jos)
      if (clock.started && clock.boundaries === 0 && utt.duration > 0.5) {
        // fără evenimente de cuvânt: învățăm viteza reală a vocii (medie exponențială)
        const ratio = Math.min(2.5, Math.max(0.5, (now() - clock.startReal) / utt.duration));
        this.browserRatio = 0.6 * this.browserRatio + 0.4 * ratio;
      }
      this._finish(item);
    };
    u.onend = done;
    u.onerror = (e) => {
      if (e.error !== 'interrupted' && e.error !== 'canceled') this.cb.onWarning?.(`TTS error: ${e.error}`);
      done();
    };
    // Unele voci nu pornesc deloc (ex. lipsesc din sistem): după 3 s continuăm fără sunet.
    setTimeout(() => {
      if (this.current === item && !clock.started) {
        this.cb.onWarning?.('The browser voice did not start; the animation continues without sound.');
        item.engine = 'none';
        item.clock = { start: now() };
        speechSynthesis.cancel();
      }
    }, 3000);
    speechSynthesis.speak(u);
  }

  // ---- ceasul comun ---------------------------------------------------------
  /** Timpul curent în linia temporală a propoziției (secunde) sau null. */
  time() {
    const item = this.current;
    if (!item?.clock) return null;
    if (item.engine === 'audio') return this.audioCtx.currentTime - item.clock.start;
    if (item.engine === 'none') return now() - item.clock.start;
    const c = item.clock;
    if (!c.started) return null;
    let t = c.anchorTl + (now() - c.anchorReal) / (c.boundaries ? 1 : this.browserRatio);
    if (c.boundaries) {
      // nu „fugim” înaintea vocii: așteptăm evenimentul următorului cuvânt
      const nextWord = item.utt.words[c.word + 1];
      if (nextWord) t = Math.min(t, nextWord.t + 0.06);
    }
    return t;
  }

  /** Amplitudinea sunetului 0..1 (doar pentru audio de pe server). */
  amplitude() {
    if (this.current?.engine !== 'audio' || !this.analyser) return null;
    this.analyser.getFloatTimeDomainData(this._buf);
    let sum = 0;
    for (const v of this._buf) sum += v * v;
    return Math.min(1, Math.sqrt(sum / this._buf.length) * 5);
  }

  /** Apelat la fiecare cadru: încheie propozițiile redate fără sunet. */
  tick() {
    const item = this.current;
    if (item?.engine === 'none' && item.clock && now() - item.clock.start > item.utt.duration) {
      this._finish(item);
    }
  }
}
