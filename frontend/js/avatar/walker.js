/**
 * Deplasarea Andreei prin farmacie: merge pe un traseu de puncte (x, z),
 * se întoarce în direcția de mers, face pașii (gestul „walk”) și, la final,
 * se întoarce cu fața spre cameră.
 *
 * Mută un grup-părinte („mover”) al avatarului, nu avatarul însuși: efectele
 * care lucrează pe avatar.root (tremurul din „Blow my mind”) rămân neschimbate.
 * Camera e anunțată prin onMove(dx, dz), ca să o urmărească.
 */
import * as THREE from 'three';

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));   // unghi în (−π, π]

export class Walker {
  constructor(mover, { animator, onMove, onArrive }) {
    this.mover = mover;
    this.animator = animator;    // funcție: BodyAnimator-ul curent (sau null)
    this.onMove = onMove;
    this.onArrive = onArrive;
    this.speed = 4.6;            // unități / s (≈ 0.65 m/s, pas liniștit)
    this.turnSpeed = 5;          // rad / s
    this.queue = [];
    this.facing = false;         // ultima etapă: întoarcerea spre cameră
    this.place = 'front';
  }

  get moving() { return this.queue.length > 0 || this.facing; }

  /** Pornește spre `place`, pe punctele date (ultimul = destinația). */
  go(place, points) {
    this.place = place;
    this.queue = points.map((p) => new THREE.Vector2(p.x, p.z));
    this.facing = false;
  }

  update(dt, paused = false) {
    if (!this.moving || paused) return;
    const a = this.animator();
    if (a && a.playing !== 'walk') a.play('walk');
    const m = this.mover;
    let target;                  // direcția în care trebuie să privească
    if (this.queue.length) {
      const wp = this.queue[0];
      const dx = wp.x - m.position.x, dz = wp.y - m.position.z;
      const dist = Math.hypot(dx, dz);
      target = Math.atan2(dx, dz);
      const diff = wrap(target - m.rotation.y);
      // întâi se întoarce (pe loc), apoi înaintează
      if (Math.abs(diff) < 0.5 && dist > 1e-4) {
        const step = Math.min(dist, this.speed * dt);
        const sx = (dx / dist) * step, sz = (dz / dist) * step;
        m.position.x += sx;
        m.position.z += sz;
        this.onMove(sx, sz);
      }
      if (dist - this.speed * dt <= 1e-4 && Math.abs(diff) < 0.5) {
        this.queue.shift();
        if (!this.queue.length) this.facing = true;
      }
    } else target = 0;           // fața spre cameră (+z)
    const diff = wrap(target - m.rotation.y);
    m.rotation.y += Math.sign(diff) * Math.min(Math.abs(diff), this.turnSpeed * dt);
    if (this.facing && Math.abs(wrap(m.rotation.y)) < 1e-3) {
      m.rotation.y = 0;
      this.facing = false;
      a?.stop('walk');
      this.onArrive?.(this.place);
    }
  }
}
