/**
 * Eșantionarea liniei temporale de viseme la un moment t.
 *
 * Pe lângă visema curentă, introducem o mică ANTICIPARE (co-articulare):
 * în ultimele `ANTICIPATION` secunde ale unei viseme, gura începe deja să ia
 * forma următoarei. Oamenii vorbesc la fel — buzele se rotunjesc pentru „u”
 * înainte ca „u” să înceapă.
 */
const ANTICIPATION = 0.045;

export class VisemeTimeline {
  constructor(events, duration) {
    this.events = events;        // [{ v, t, d, a }]
    this.duration = duration;
    this.cursor = 0;             // indexul ultimei viseme găsite (căutare incrementală)
  }

  _find(t) {
    const ev = this.events;
    if (!ev.length) return -1;
    if (t < ev[this.cursor].t) this.cursor = 0;        // derulare înapoi (resincronizare)
    while (this.cursor < ev.length - 1 && t >= ev[this.cursor].t + ev[this.cursor].d) this.cursor++;
    return this.cursor;
  }

  /** Întoarce { visemă: greutate } pentru momentul t (secunde). */
  sample(t) {
    const i = this._find(t);
    if (i < 0 || t > this.duration) return { weights: {}, current: 'SIL' };
    const e = this.events[i];
    const weights = { [e.v]: e.a ?? 1 };
    const remaining = e.t + e.d - t;
    const next = this.events[i + 1];
    if (next && remaining < ANTICIPATION && next.v !== e.v) {
      const k = 1 - remaining / ANTICIPATION;          // 0 -> 1 spre finalul visemei
      weights[e.v] *= 1 - 0.5 * k;
      weights[next.v] = (weights[next.v] ?? 0) + 0.5 * k * (next.a ?? 1);
    }
    return { weights, current: e.v };
  }

  /** Indexul cuvântului rostit la momentul t (pentru subtitrare). */
  static wordAt(words, t) {
    for (let i = words.length - 1; i >= 0; i--) if (t >= words[i].t) return i;
    return -1;
  }
}
