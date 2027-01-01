/*
 * CUE & LANE — Pool/Billiards analytic event-driven physics (TOI).
 * Pure ES module: no three.js dependency (runs in Node for tests and in the browser).
 *
 * Model
 *  - Units: metres, seconds. Table plane is (x, z); y is up (unused except spin).
 *  - Each ball: position (x,z), velocity (vx,vz), angular velocity (wx,wy,wz)  [rad/s]
 *  - Sliding -> rolling friction transition, follow/draw spin, side English, cushion
 *    friction, ball-ball friction throw, pocket jaws and pocket capture.
 *  - Every collision is resolved at its exact time of impact (TOI) inside micro-steps,
 *    so fast shots never tunnel.
 */

export const G = 9.81;
export const MU_SLIDE = 0.20;      // ball-cloth sliding friction
export const MU_ROLL = 0.011;      // rolling resistance decel coefficient (v1.2: real-cloth 0.011 — benchmark P0-1)
export const SPIN_DECAY = 0.45;    // vertical spin decay (1/s)
export const E_BALL = 0.945;       // ball-ball restitution
export const MU_BALL = 0.06;       // ball-ball tangential friction (throw)
export const E_CUSHION = 0.80;     // cushion normal restitution
export const MU_CUSHION = 0.18;    // cushion tangential friction (English)
export const STOP_SPEED = 0.0025;  // m/s below which a rolling ball stops
/** v1.2 cue power curve (benchmark P0-2): p=0.5 → 4.41 m/s, p=1 → 10.70 m/s (pro break 24 mph) */
export const POWER_BASE = 0.35, POWER_SPAN = 10.35, POWER_EXP = 1.35;
export function powerToSpeed(p) { return POWER_BASE + POWER_SPAN * Math.pow(Math.max(0, Math.min(1, p)), POWER_EXP); }
export function speedToPower(v) { return Math.max(0, Math.min(1, Math.pow(Math.max(0, v - POWER_BASE) / POWER_SPAN, 1 / POWER_EXP))); }
const SUB_STEP = 1 / 480;          // free-flight micro step
const TOI_EPS = 1e-9;

/** Build a six-pocket table geometry (cushion nose rectangle half extents hx (width), hz (length)). */
export function makePocketTable(cfg) {
  const { hx, hz, r } = cfg;
  const cgL = cfg.cornerGapLong;    // corner mouth half-gap measured along the long rail (x = ±hx rails)
  const cgS = cfg.cornerGapShort;   // corner mouth half-gap measured along the short rail
  const sg = cfg.sideGap;           // side pocket half-gap along the long rail
  const jr = cfg.jawR;
  const segs = [];
  const addSeg = (ax, az, bx, bz) => { segs.push({ ax, az, bx, bz, jr }); };
  // Long rails (x = ±hx, the rails that run the length of the table), along z.
  // Corner mouth gap along the long rail = cgL (z direction); side pocket gap half-width = sg.
  for (const sx of [-1, 1]) {
    const x = sx * hx;
    addSeg(x, -(hz - cgL), x, -sg);
    addSeg(x, sg, x, (hz - cgL));
  }
  // Short rails (z = ±hz, the end rails), along x. Corner gap along the short rail = cgS.
  for (const sz of [-1, 1]) {
    const z = sz * hz;
    addSeg(-(hx - cgS), z, (hx - cgS), z);
  }
  const pockets = [];
  const co = cfg.cornerPocketOut, cr = cfg.cornerPocketR;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    pockets.push({ x: sx * (hx + co), z: sz * (hz + co), R: cr, kind: 'corner', sx, sz });
  }
  const so = cfg.sidePocketOut, sr = cfg.sidePocketR;
  for (const sx of [-1, 1]) {
    pockets.push({ x: sx * (hx + so), z: 0, R: sr, kind: 'side', sx, sz: 0 });
  }
  return { hx, hz, r, segs, pockets, pocketed: true, kind: 'pocket' };
}

/** Build a pocketless carom table (3-cushion / 4-ball). */
export function makeCaromTable(cfg) {
  const { hx, hz, r } = cfg;
  const jr = cfg.jawR;
  const segs = [];
  // Long rails x = ±hx split into two halves around the middle diamond (continuous line, two segs for nicer events)
  for (const sx of [-1, 1]) {
    segs.push({ ax: sx * hx, az: -hz, bx: sx * hx, bz: 0, jr });
    segs.push({ ax: sx * hx, az: 0, bx: sx * hx, bz: hz, jr });
  }
  for (const sz of [-1, 1]) {
    segs.push({ ax: -hx, az: sz * hz, bx: 0, bz: sz * hz, jr });
    segs.push({ ax: 0, az: sz * hz, bx: hx, bz: sz * hz, jr });
  }
  return { hx, hz, r, segs, pockets: [], pocketed: false, kind: 'carom' };
}

export class PoolPhysics {
  constructor(table) {
    this.table = table;
    this.r = table.r;
    this.balls = [];
    this.time = 0;
    this._ev = { hits: [], cushions: [], pockets: [], ballsHit: [] };
  }

  addBall(id, x, z, extra) {
    const b = {
      id, x, z, vx: 0, vz: 0, wx: 0, wy: 0, wz: 0,
      active: true, pocketed: false, pocketIndex: -1,
      ...(extra || {}),
    };
    this.balls.push(b);
    return b;
  }

  getBall(id) { return this.balls.find((b) => b.id === id); }
  removeBall(id) { this.balls = this.balls.filter((b) => b.id !== id); }

  /** Place / respawn a ball at rest. */
  place(id, x, z) {
    let b = this.getBall(id);
    if (!b) b = this.addBall(id, x, z);
    b.x = x; b.z = z; b.vx = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0;
    b.active = true; b.pocketed = false; b.pocketIndex = -1;
    return b;
  }

  /**
   * Strike a ball (cue ball) along unit dir (dx,dz) with tip speed v0.
   * side: horizontal tip offset in ball radii (+ = right of aim), vert: vertical offset (+ = top / follow), both in [-0.5, 0.5].
   */
  strike(id, dx, dz, v0, side = 0, vert = 0) {
    const b = this.getBall(id);
    if (!b) return;
    const L = Math.hypot(dx, dz) || 1;
    dx /= L; dz /= L;
    b.vx = dx * v0; b.vz = dz * v0;
    // natural roll (rolling without slipping) happens when vert offset = 0.4 r
    // horizontal spin axis perpendicular to direction: perp(d) = (dz, -dx) in (wx, wz)
    const k = (5 * v0) / (2 * this.r);
    b.wx = k * vert * dz;
    b.wz = k * vert * -dx;
    // v1.1 FIX: side English is frame-invariant — +side is ALWAYS the right-hand side of the aim direction
    // (right English ⇒ positive vertical spin ⇒ the ball comes off a rail to the shooter's right).
    b.wy = k * side * 0.62;
  }

  moving() {
    for (const b of this.balls) {
      if (!b.active) continue;
      if (Math.abs(b.vx) > STOP_SPEED || Math.abs(b.vz) > STOP_SPEED) return true;
      if (Math.abs(b.wx) + Math.abs(b.wz) + Math.abs(b.wy) > 0.05) return true;
    }
    return false;
  }

  /** Advance the simulation by dt seconds, collecting events into ev. */
  step(dt, ev) {
    if (!ev) ev = this._ev;
    if (!ev.hits) { ev.hits = []; ev.cushions = []; ev.pockets = []; ev.ballsHit = []; }
    ev.hits.length = 0; ev.cushions.length = 0; ev.pockets.length = 0; ev.ballsHit.length = 0;
    let remaining = Math.min(Math.max(dt, 0), 0.05);
    let guard = 0;
    while (remaining > 1e-9 && guard++ < 8) {
      const h = Math.min(SUB_STEP, remaining);
      remaining -= h;
      this._micro(h, ev);
    }
    this.time += dt;
    return ev;
  }

  _micro(h, ev) {
    let tLeft = h;
    let guard = 0;
    while (tLeft > TOI_EPS && guard++ < 96) {
      const hit = this._earliest(tLeft);
      if (!hit) { this._integrate(tLeft); tLeft = 0; break; }
      const t = Math.max(0, Math.min(hit.t, tLeft));
      if (t > TOI_EPS) this._integrate(t);
      tLeft -= t;
      this._resolve(hit, ev);
    }
    this._settle();
  }

  /** Free motion integration (sliding / rolling friction) for dt seconds. */
  _integrate(dt) {
    const r = this.r;
    for (const b of this.balls) {
      if (!b.active) continue;
      if (b.vx === 0 && b.vz === 0 && b.wx === 0 && b.wz === 0 && b.wy === 0) continue;
      // contact point velocity u = v + w x (0,-r,0)  ->  (vx + wz*r, vz - wx*r)
      let ux = b.vx + b.wz * r, uz = b.vz - b.wx * r;
      const us = Math.hypot(ux, uz);
      if (us > 0.02) {
        // sliding
        const inv = 1 / us;
        const ux0 = ux * inv, uz0 = uz * inv;
        const ax = -MU_SLIDE * G * ux0, az = -MU_SLIDE * G * uz0;
        b.vx += ax * dt; b.vz += az * dt;
        const kw = 5 / (2 * r);
        b.wx += -kw * az * dt; // dwx/dt = -(5/(2r)) az
        b.wz += kw * ax * dt;  // dwz/dt =  (5/(2r)) ax
        // check whether slip ended
        ux = b.vx + b.wz * r; uz = b.vz - b.wx * r;
        if (Math.hypot(ux, uz) > us || Math.hypot(ux, uz) < 0.05) {
          // snap to pure rolling
          b.wx = b.vz / r; b.wz = -b.vx / r;
        }
      } else {
        // rolling
        const sp = Math.hypot(b.vx, b.vz);
        if (sp > 0) {
          const dec = MU_ROLL * G * dt;
          if (sp <= dec) { b.vx = 0; b.vz = 0; b.wx = 0; b.wz = 0; }
          else {
            const k = (sp - dec) / sp;
            b.vx *= k; b.vz *= k;
            b.wx = b.vz / r; b.wz = -b.vx / r;
          }
        } else { b.wx = 0; b.wz = 0; }
      }
      b.wy *= Math.exp(-SPIN_DECAY * dt);
      if (Math.abs(b.wy) < 0.02) b.wy = 0;
      b.x += b.vx * dt;
      b.z += b.vz * dt;
    }
  }

  _settle() {
    for (const b of this.balls) {
      if (!b.active) continue;
      const sp = Math.hypot(b.vx, b.vz);
      const u = Math.hypot(b.vx + b.wz * this.r, b.vz - b.wx * this.r);
      if (sp < STOP_SPEED && u < 0.05) {
        b.vx = 0; b.vz = 0; b.wx = 0; b.wz = 0;
        if (Math.abs(b.wy) < 0.4) b.wy = 0;
      }
    }
  }

  /** Find earliest collision before tmax. Returns {t, type, ...}. */
  _earliest(tmax) {
    const r = this.r; const R2 = 2 * r; const R2sq = R2 * R2;
    const balls = this.balls;
    let best = null; let bt = tmax + 1e-12;

    // 1) ball-ball
    for (let i = 0; i < balls.length; i++) {
      const a = balls[i]; if (!a.active) continue;
      for (let j = i + 1; j < balls.length; j++) {
        const b = balls[j]; if (!b.active) continue;
        // quick reject: distance check
        const dx = b.x - a.x, dz = b.z - a.z;
        const c = dx * dx + dz * dz - R2sq;
        const dvx = b.vx - a.vx, dvz = b.vz - a.vz;
        if (c <= 0) {
          const bDot = dx * dvx + dz * dvz;
          if (bDot < -1e-9) { bt = 0; best = { t: 0, type: 'ball', i, j }; return best; }
          continue;
        }
        const bDot = 2 * (dx * dvx + dz * dvz);
        if (bDot >= 0) continue;
        const aa = dvx * dvx + dvz * dvz;
        if (aa < 1e-12) continue;
        const disc = bDot * bDot - 4 * aa * c;
        if (disc < 0) continue;
        const t = (-bDot - Math.sqrt(disc)) / (2 * aa);
        if (t >= 0 && t < bt) { bt = t; best = { t, type: 'ball', i, j }; }
      }
    }

    // 2) cushions (segments + rounded jaw endpoints)
    const segs = this.table.segs;
    for (let bi = 0; bi < balls.length; bi++) {
      const b = balls[bi]; if (!b.active) continue;
      const sp2 = b.vx * b.vx + b.vz * b.vz;
      const px = b.x, pz = b.z, vx = b.vx, vz = b.vz;
      for (let si = 0; si < segs.length; si++) {
        const s = segs[si];
        const abx = s.bx - s.ax, abz = s.bz - s.az;
        const L2 = abx * abx + abz * abz;
        if (L2 > 1e-12) {
          const L = Math.sqrt(L2);
          const nx = abz / L, nz = -abx / L;
          const s0 = (px - s.ax) * nx + (pz - s.az) * nz;
          const vn = vx * nx + vz * nz;
          let t = -1;
          if (Math.abs(s0) > r) {
            if (s0 * vn < -1e-12) {
              t = (Math.sign(s0) * r - s0) / vn;
            }
          } else if (s0 * vn < -1e-9) {
            t = 0;
          }
          if (t >= 0 && t < bt) {
            const qx = px + vx * t, qz = pz + vz * t;
            const proj = ((qx - s.ax) * abx + (qz - s.az) * abz) / L2;
            if (proj >= 0 && proj <= 1) { bt = t; best = { t, type: 'cushion', bi, si, nx: Math.sign(s0) * nx, nz: Math.sign(s0) * nz }; }
          }
        }
        // endpoints (jaw circles)
        const jr = s.jr + r;
        for (let e = 0; e < 2; e++) {
          const ex = e ? s.bx : s.ax, ez = e ? s.bz : s.az;
          const dx = px - ex, dz = pz - ez;
          const c = dx * dx + dz * dz - jr * jr;
          if (c <= 0) {
            if (dx * vx + dz * vz < -1e-9) { return { t: 0, type: 'jaw', bi, si, jx: ex, jz: ez }; }
            continue;
          }
          if (sp2 < 1e-12) continue;
          const bDot = 2 * (dx * vx + dz * vz);
          if (bDot >= 0) continue;
          const disc = bDot * bDot - 4 * sp2 * c;
          if (disc < 0) continue;
          const t = (-bDot - Math.sqrt(disc)) / (2 * sp2);
          if (t >= 0 && t < bt) { bt = t; best = { t, type: 'jaw', bi, si, jx: ex, jz: ez }; }
        }
      }
    }

    // 3) pocket capture
    const pockets = this.table.pockets;
    if (pockets.length) {
      for (let bi = 0; bi < balls.length; bi++) {
        const b = balls[bi]; if (!b.active) continue;
        const px = b.x, pz = b.z, vx = b.vx, vz = b.vz;
        for (let pi = 0; pi < pockets.length; pi++) {
          const p = pockets[pi];
          const dx = px - p.x, dz = pz - p.z;
          const c = dx * dx + dz * dz - p.R * p.R;
          if (c <= 0) return { t: 0, type: 'pocket', bi, pi };
          const bDot = 2 * (dx * vx + dz * vz);
          if (bDot >= 0) continue;
          const aa = vx * vx + vz * vz;
          if (aa < 1e-12) continue;
          const disc = bDot * bDot - 4 * aa * c;
          if (disc < 0) continue;
          const t = (-bDot - Math.sqrt(disc)) / (2 * aa);
          if (t >= 0 && t < bt) { bt = t; best = { t, type: 'pocket', bi, pi }; }
        }
      }
    }
    return best;
  }

  _resolve(hit, ev) {
    const r = this.r;
    const m = 1, I = 0.4 * r * r;
    if (hit.type === 'ball') {
      const a = this.balls[hit.i], b = this.balls[hit.j];
      let nx = b.x - a.x, nz = b.z - a.z;
      const d = Math.hypot(nx, nz) || 1;
      nx /= d; nz /= d;
      // positional correction if slightly overlapping
      const overlap = 2 * r - d;
      if (overlap > 0) {
        const push = overlap * 0.5 + 1e-7;
        a.x -= nx * push; a.z -= nz * push;
        b.x += nx * push; b.z += nz * push;
      }
      const vrx = a.vx - b.vx, vrz = a.vz - b.vz;
      const vn = vrx * nx + vrz * nz;
      if (vn <= 0) return;
      const Jn = (1 + E_BALL) * (m / 2) * vn; // impulse magnitude
      // contact relative velocity (3D) of a wrt b at contact point
      // arm_a = +r n, arm_b = -r n ; relative surface velocity = (va + wa x arm_a) - (vb + wb x arm_b)
      const armAx = r * nx, armAz = r * nz;
      // w x arm for w=(wx,wy,wz), arm=(ax,0,az): (wy*az - wz*0, wz*ax - wx*az, wx*0 - wy*ax)
      const cax = a.wy * armAz, cay = a.wz * armAx - a.wx * armAz, caz = -a.wy * armAx;
      const cbx = b.wy * (-armAz), cby = b.wz * (-armAx) - b.wx * (-armAz), cbz = -b.wy * (-armAx);
      const ux = vrx + cax - cbx, uz = vrz + caz - cbz; // (y component ignored: vertical spin ignored for throw)
      const uN = ux * nx + uz * nz;
      let utx = ux - uN * nx, utz = uz - uN * nz;
      const utMag = Math.hypot(utx, utz);
      let Jtx = 0, Jtz = 0;
      if (utMag > 1e-9) {
        const mEff = m / 7; // two spheres, tangential
        let mag = utMag * mEff;
        const maxF = MU_BALL * Jn;
        if (mag > maxF) mag = maxF;
        Jtx = -utx / utMag * mag; Jtz = -utz / utMag * mag;
      }
      // apply: impulse on a = -(Jn n) + Jt ; on b = +(Jn n) - Jt
      a.vx += (-Jn * nx + Jtx) / m; a.vz += (-Jn * nz + Jtz) / m;
      b.vx += (Jn * nx - Jtx) / m; b.vz += (Jn * nz - Jtz) / m;
      // torque on both: arm_a x Jt ; arm_b x (-Jt) = same
      // arm=(r nx,0,r nz), J=(Jtx,0,Jtz): cross = (0*Jtz - r nz*0? ) compute: (ay*bz - az*by, az*bx - ax*bz, ax*by - ay*bx)
      // = (0*Jtz - r*nz*0, r*nz*Jtx - r*nx*Jtz, r*nx*0 - 0*Jtx) = (0, r*(nz*Jtx - nx*Jtz), 0)
      const tauY = r * (nz * Jtx - nx * Jtz);
      a.wy += tauY / I; b.wy += tauY / I;
      ev.hits.push({ a: a.id, b: b.id, speed: vn, x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
      return;
    }
    if (hit.type === 'cushion' || hit.type === 'jaw') {
      const b = this.balls[hit.bi];
      let nx, nz;
      if (hit.type === 'cushion') { nx = hit.nx; nz = hit.nz; }
      else {
        nx = b.x - hit.jx; nz = b.z - hit.jz;
        const d = Math.hypot(nx, nz) || 1; nx /= d; nz /= d;
        // push out of jaw
        const R = this.table.segs[hit.si].jr + r;
        const pen = R - d;
        if (pen > 0) { b.x += nx * (pen + 1e-7); b.z += nz * (pen + 1e-7); }
      }
      const vn = b.vx * nx + b.vz * nz;
      if (vn >= -1e-9) return;
      const Jn = -(1 + E_CUSHION) * m * vn; // positive
      // contact arm = -r n
      const ax = -r * nx, az = -r * nz;
      // contact point velocity u = v + w x arm (xz part)
      // w x arm (xz): (wy*az, ... , -wy*ax) with w=(wx,wy,wz), arm=(ax,0,az)
      const cx = b.wy * az, cz = -b.wy * ax;
      const ux = b.vx + cx, uz = b.vz + cz;
      const uN = ux * nx + uz * nz;
      let utx = ux - uN * nx, utz = uz - uN * nz;
      const utMag = Math.hypot(utx, utz);
      let Jtx = 0, Jtz = 0;
      if (utMag > 1e-9) {
        const mEff = m / 3.5;
        let mag = utMag * mEff;
        const maxF = MU_CUSHION * Jn;
        if (mag > maxF) mag = maxF;
        Jtx = -utx / utMag * mag; Jtz = -utz / utMag * mag;
      }
      b.vx += (Jn * nx + Jtx) / m; b.vz += (Jn * nz + Jtz) / m;
      // torque = arm x Jt = (ax,0,az)x(Jtx,0,Jtz) = (0, az*Jtx - ax*Jtz, 0)
      const tauY = az * Jtx - ax * Jtz;
      b.wy += tauY / I;
      ev.cushions.push({ id: b.id, speed: -vn, x: b.x, z: b.z, nx, nz });
      return;
    }
    if (hit.type === 'pocket') {
      const b = this.balls[hit.bi];
      b.active = false; b.pocketed = true; b.pocketIndex = hit.pi;
      b.vx = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0;
      const p = this.table.pockets[hit.pi];
      b.pocketX = p.x; b.pocketZ = p.z;
      ev.pockets.push({ id: b.id, pocket: hit.pi, kind: p.kind });
      return;
    }
  }

  /** Max ball-ball overlap (for tests). Returns metres. */
  maxOverlap() {
    let mx = 0; const balls = this.balls;
    for (let i = 0; i < balls.length; i++) for (let j = i + 1; j < balls.length; j++) {
      const a = balls[i], b = balls[j];
      if (!a.active || !b.active) continue;
      const d = Math.hypot(b.x - a.x, b.z - a.z);
      if (d < 2 * this.r) mx = Math.max(mx, 2 * this.r - d);
    }
    return mx;
  }

  snapshot() {
    return this.balls.map((b) => ({ ...b }));
  }
  restore(s) {
    this.balls = s.map((b) => ({ ...b }));
  }
}
