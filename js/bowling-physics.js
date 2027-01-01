/*
 * CUE & LANE — 3D bowling physics on Rapier3D (@dimforge/rapier3d-compat 0.21.0).
 *
 *  - USBC 13-station pin profile -> same points feed the LatheGeometry mesh AND the
 *    Rapier ConvexHull collider (1:1 hitbox).
 *  - Low centre of mass (CG = 0.1468 m), real inertia, e = 0.670.
 *  - Ball with CCD, 240 Hz fixed timestep (4 sub-steps per 60 fps frame), 10 solver iterations.
 *  - Pins sleep before the throw (zero drift), wake individually on contact -> real domino chains.
 *  - Coordinates: metres. Lane centre x = 0, lane surface y = 0, foul line z = 0, pins toward -z.
 */

export const PIN_PROFILE = [
  // [height m, radius m] — USBC Equipment Specifications (diameter profile / 2)
  [0.01905, 0.035916],
  [0.05715, 0.049606],
  [0.085725, 0.057277],
  [0.1143, 0.060528],
  [0.149225, 0.057950],
  [0.18415, 0.047028],
  [0.219075, 0.031394],
  [0.238125, 0.024956],
  [0.254, 0.022822],
  [0.276225, 0.023749],
  [0.29845, 0.026594],
  [0.320675, 0.030556],
  [0.3429, 0.032347],
  [0.3650, 0.0292],
  [0.3760, 0.0210],
  [0.381, 0.0100],
];
export const PIN_BASE_RADIUS = 0.0258; // 2.031" flat base / 2
export const PIN_HEIGHT = 0.381;       // 15"
export const PIN_MASS = 1.588;         // 3 lb 8 oz
export const PIN_CG = 0.1468;          // 5.781"
export const PIN_IXX = 0.0142;         // rotation radius 13.90 in^2
export const PIN_IYY = 0.0012;
export const PIN_E = 0.670;
export const BALL_R = 0.1085;          // 8.5" diameter
export const BALL_MASS = 6.35;         // ~14 lb

/** USBC: foul line → head pin = 60 ft = 18.288 m. The alley GLB lane was 13.20 m to the head pin,
 *  so the whole alley is stretched in Z by ZS (v1.1 realism fix). */
export const LANE_ZS = 18.288 / 13.20;

export const LANE = {
  width: 1.054,           // 41.5 in
  halfWidth: 0.527,
  length: 14.679 * LANE_ZS,   // foul line → end of lane
  backWall: -14.06 * LANE_ZS,
  headPinZ: -18.288,          // 60 ft from the foul line
  pinSpacing: 0.3048,         // 12 in
  gutterW: 0.235,
  gutterDepth: 0.045,
  pitStart: -14.06 * LANE_ZS,
  pitEnd: -14.62 * LANE_ZS,
  pitFloorY: -0.42,
  zs: LANE_ZS,
  // oil pattern friction segments: [zStart, zEnd, friction]
  zones: [
    [0.12, -8.4 * LANE_ZS, 0.045],
    [-8.4 * LANE_ZS, -11.4 * LANE_ZS, 0.075],
    [-11.4 * LANE_ZS, -14.679 * LANE_ZS, 0.13],
  ],
};

/** 10-pin starting spots (USBC 12" spacing), pin id 1..10. */
export function pinSpots(hpz = LANE.headPinZ, sp = LANE.pinSpacing) {
  const dz = sp * Math.sin(Math.PI / 3);
  const s = [
    [0, hpz],            // 1 head pin
    [-sp / 2, hpz - dz], [sp / 2, hpz - dz],              // 2,3
    [-sp, hpz - 2 * dz], [0, hpz - 2 * dz], [sp, hpz - 2 * dz], // 4,5,6
    [-1.5 * sp, hpz - 3 * dz], [-sp / 2, hpz - 3 * dz], [sp / 2, hpz - 3 * dz], [1.5 * sp, hpz - 3 * dz], // 7,8,9,10
  ];
  return s.map(([x, z], i) => ({ id: i + 1, x, z }));
}

/** Collider point cloud for the pin convex hull (base at y = 0). */
export function pinHullPoints(sides = 16) {
  const pts = [];
  const ring = (r, y) => { for (let k = 0; k < sides; k++) { const a = (k / sides) * Math.PI * 2; pts.push(r * Math.cos(a), y, r * Math.sin(a)); } };
  ring(PIN_BASE_RADIUS, 0.0);
  for (const [y, r] of PIN_PROFILE) ring(r, y);
  pts.push(0, PIN_HEIGHT, 0);
  return new Float32Array(pts);
}

/** LatheGeometry profile for the pin mesh — identical stations as the hull. */
export function pinLatheProfile() {
  const P = [];
  P.push([0, 0]);
  P.push([PIN_BASE_RADIUS, 0]);
  for (const [y, r] of PIN_PROFILE) P.push([r, y]);
  P.push([0, PIN_HEIGHT]);
  return P;
}

export class BowlingPhysics {
  constructor(RAPIER, opts = {}) {
    this.R = RAPIER;
    this.lane = opts.lane || LANE;
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = 1 / 240;
    const ip = this.world.integrationParameters;
    ip.maxCcdSubsteps = 4;
    ip.numSolverIterations = 10;
    ip.numInternalPgsIterations = 2;
    this.acc = 0;
    this.pins = [];      // {id, body, collider, home:{x,z}, removed}
    this.ball = null;
    this.ballState = { active: false, inGutter: false, inPit: false, z: 0, x: 0, speed: 0 };
    this.contactEvents = []; // {type:'pinHit'|'cushion'|'gutter', speed}
    this._buildStatic();
    this.resetPinBodies();
  }

  _buildStatic() {
    const R = this.R, w = this.world, L = this.lane;
    const fixed = () => w.createRigidBody(R.RigidBodyDesc.fixed());
    // Lane friction zones (top surface at y = 0)
    for (const [z0, z1, fr] of L.zones) {
      const len = Math.abs(z1 - z0), zc = (z0 + z1) / 2;
      const b = fixed();
      const c = w.createCollider(R.ColliderDesc.cuboid(L.halfWidth, 0.05, len / 2).setTranslation(0, -0.05, zc)
        .setFriction(fr).setFrictionCombineRule(R.CoefficientCombineRule.Min).setRestitution(0.0).setRestitutionCombineRule(R.CoefficientCombineRule.Min), b);
    }
    // Approach floor (behind foul line z>0 down to player area) level with lane, slightly slick
    {
      const b = fixed();
      w.createCollider(R.ColliderDesc.cuboid(L.halfWidth, 0.05, 3.1).setTranslation(0, -0.05, 3.05)
        .setFriction(0.05).setFrictionCombineRule(R.CoefficientCombineRule.Min).setRestitution(0), b);
    }
    // Gutters (bottom at y = -gutterDepth) and outer gutter walls
    for (const sx of [-1, 1]) {
      const gx = sx * (L.halfWidth + L.gutterW / 2);
      const b = fixed();
      w.createCollider(R.ColliderDesc.cuboid(L.gutterW / 2, 0.05, 3.0 + L.length / 2 + 0.2).setTranslation(gx, -L.gutterDepth - 0.05, (3.0 - L.length) / 2 - 0.3)
        .setFriction(0.03).setFrictionCombineRule(R.CoefficientCombineRule.Min).setRestitution(0.05), b);
      // outer wall
      const b2 = fixed();
      w.createCollider(R.ColliderDesc.cuboid(0.03, 0.25, 3.0 + L.length / 2 + 0.2).setTranslation(sx * (L.halfWidth + L.gutterW + 0.03), 0.0, (3.0 - L.length) / 2 - 0.3)
        .setFriction(0.1).setRestitution(0.1), b2);
    }
    // Pin deck is the lane's dry zone already. Pit floor (below deck level behind pitStart)
    {
      const b = fixed();
      w.createCollider(R.ColliderDesc.cuboid(L.halfWidth + L.gutterW, 0.05, Math.abs(L.pitEnd - L.pitStart) / 2 + 0.6)
        .setTranslation(0, L.pitFloorY - 0.05, (L.pitStart + L.pitEnd) / 2 - 0.55)
        .setFriction(0.4).setRestitution(0.05), b);
      // back wall (pin curtain / pit backstop)
      const bw = fixed();
      w.createCollider(R.ColliderDesc.cuboid(L.halfWidth + L.gutterW + 0.1, 1.2, 0.05).setTranslation(0, 0.6, L.pitEnd - 0.05)
        .setRestitution(0.15).setFriction(0.3), bw);
    }
  }

  resetPinBodies(standingIds = null) {
    const R = this.R, w = this.world, L = this.lane;
    for (const p of this.pins) w.removeRigidBody(p.body);
    this.pins = [];
    const spots = pinSpots(L.headPinZ, L.pinSpacing);
    const hull = pinHullPoints(16);
    const inertia = { x: PIN_IXX, y: PIN_IYY, z: PIN_IXX };
    for (const s of spots) {
      const on = !standingIds || standingIds.includes(s.id);
      const rb = w.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(s.x, 0, s.z)
        .setLinearDamping(0.06).setAngularDamping(0.08).setCanSleep(true));
      let col = null;
      if (on) {
        const cd = R.ColliderDesc.convexHull(hull);
        cd.setMassProperties(PIN_MASS, { x: 0, y: PIN_CG, z: 0 }, inertia, { x: 0, y: 0, z: 0, w: 1 });
        cd.setRestitution(PIN_E).setRestitutionCombineRule(R.CoefficientCombineRule.Average);
        cd.setFriction(0.24).setFrictionCombineRule(R.CoefficientCombineRule.Min);
        cd.setActiveEvents(R.ActiveEvents.COLLISION_EVENTS);
        col = w.createCollider(cd, rb);
      }
      this.pins.push({ id: s.id, body: rb, collider: col, home: { x: s.x, z: s.z }, standing: on, removed: !on });
    }
    // Let contacts resolve, snap every standing pin exactly upright on its spot, flush that
    // transform through one step, then put it to sleep (a plain sleep() then sticks until impact).
    for (let i = 0; i < 24; i++) this.world.step();
    for (const p of this.pins) {
      if (p.removed || !p.standing) continue;
      p.body.setTranslation({ x: p.home.x, y: 0, z: p.home.z }, false);
      p.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, false);
      p.body.setLinvel({ x: 0, y: 0, z: 0 }, false);
      p.body.setAngvel({ x: 0, y: 0, z: 0 }, false);
    }
    this.world.step();
    this._freezePins();
  }

  _freezePins() {
    // NOTE: never call setTranslation() here — moving a Rapier body marks it awake again.
    // Pins are created at their exact spots and settle in place, so a plain sleep() sticks.
    for (const p of this.pins) {
      if (p.removed || !p.standing) continue;
      if (!p.body.isSleeping()) p.body.sleep();
    }
  }

  /** Reset standing pins to their exact spots, at rest and asleep. */
  respotStandingPins() {
    const ids = this.pins.filter((p) => !p.removed && p.standing).map((p) => p.id);
    this.resetPinBodies(ids);
  }

  /** Remove fallen pins from the deck (after they were counted). */
  removePins(ids) {
    for (const id of ids) {
      const p = this.pins.find((q) => q.id === id);
      if (p && !p.removed) {
        if (p.collider) this.world.removeCollider(p.collider, false);
        p.collider = null;
        p.removed = true; p.standing = false;
        // keep the rigid body but park it far below & asleep (mesh hidden by scene)
        p.body.setLinvel({ x: 0, y: 0, z: 0 }, false);
        p.body.setAngvel({ x: 0, y: 0, z: 0 }, false);
        p.body.sleep();
      }
    }
  }

  /** Create/release the ball at the foul line. */
  launchBall({ x = 0, speed = 8.0, angleDeg = 0, spin = 0 }) {
    const R = this.R, w = this.world;
    if (this.ball) { w.removeRigidBody(this.ball.body); this.ball = null; }
    const a = angleDeg * Math.PI / 180;
    const vx = Math.sin(a) * speed, vz = -Math.cos(a) * speed;
    const rb = w.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(x, BALL_R + 0.001, 0.0)
      .setLinvel(vx, 0, vz).setLinearDamping(0.085).setAngularDamping(0.02).setCcdEnabled(true));
    const cd = R.ColliderDesc.ball(BALL_R).setMass(BALL_MASS).setFriction(0.5)
      .setFrictionCombineRule(R.CoefficientCombineRule.Min)
      .setRestitution(0.67).setRestitutionCombineRule(R.CoefficientCombineRule.Average)
      .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS);
    cd.setContactForceEventThreshold(20.0);
    const col = w.createCollider(cd, rb);
    // roll + hook spin (about the travel axis). +spin curls the ball to the left (-x)
    const rollOmega = -speed / BALL_R; // pure roll for motion in -z: wx = vz / r
    rb.setAngvel({ x: rollOmega * 0.55, y: 0, z: spin * 26.0 }, true);
    this.ball = { body: rb, collider: col };
    this.ballState = { active: true, inGutter: false, inPit: false, z: 0, x, speed };
    this.events = new R.EventQueue(true);
    this._pinHitCooldown = {};
    this.acc = 0;
  }

  clearBall() {
    if (this.ball) { this.world.removeRigidBody(this.ball.body); this.ball = null; }
    this.ballState.active = false;
  }

  /** Advance simulation; dt is real frame time. Uses fixed 240 Hz stepping. */
  step(dt) {
    if (!this.ballState.active) this._holdAsleep();
    const h = 1 / 240;
    this.acc = Math.min(this.acc + dt, 0.1);
    let n = 0;
    this.contactEvents.length = 0;
    while (this.acc >= h && n < 12) {
      this.world.step(this.events);
      this.acc -= h; n++;
      if (this.events) {
        this.events.drainCollisionEvents((h1, h2, started) => {
          if (!started) return;
          const c1 = this.world.getCollider(h1), c2 = this.world.getCollider(h2);
          if (!c1 || !c2) return;
          const b1 = c1.parent(), b2 = c2.parent();
          const isBall = (b) => this.ball && b && b.handle === this.ball.body.handle;
          const pinOf = (b) => b ? this.pins.find((p) => !p.removed && p.body.handle === b.handle) : null;
          const p1 = pinOf(b1), p2 = pinOf(b2);
          if (isBall(b1) || isBall(b2)) {
            const pin = isBall(b1) ? p2 : p1;
            const ballBody = isBall(b1) ? b1 : b2;
            const otherIsPin = !!pin;
            const otherCollider = isBall(b1) ? c2 : c1;
            const lv = ballBody.linvel();
            const speed = Math.hypot(lv.x, lv.y, lv.z);
            if (otherIsPin) {
              this.contactEvents.push({ type: 'pinHit', pin: pin.id, speed });
            } else {
              // ball vs static geometry: gutter / floor
              const pos = ballBody.translation();
              if (pos.y < BALL_R - 0.02) this.contactEvents.push({ type: 'gutter', speed, x: pos.x, z: pos.z });
              else if (pos.y < 0.02) this.contactEvents.push({ type: 'lane', speed, x: pos.x, z: pos.z });
            }
          } else if (p1 || p2) {
            const pin = p1 || p2;
            const lv = pin.body.linvel();
            this.contactEvents.push({ type: 'pinPin', pin: pin.id, speed: Math.hypot(lv.x, lv.y, lv.z) });
          }
        });
      }
    }
    this._updateBallState();
  }

  _holdAsleep() {
    for (const p of this.pins) {
      if (p.removed || !p.standing) continue;
      if (!p.body.isSleeping()) p.body.sleep();
    }
  }

  _updateBallState() {
    const L = this.lane;
    if (this.ball) {
      const t = this.ball.body.translation(), v = this.ball.body.linvel();
      const s = this.ballState;
      s.x = t.x; s.y = t.y; s.z = t.z; s.speed = Math.hypot(v.x, v.y, v.z);
      s.rot = this.ball.body.rotation();
      if (t.y < BALL_R - 0.02) s.inGutter = true;
      if (t.z < L.pitStart - 0.05 || t.y < -0.2) s.inPit = true;
    }
  }

  /** Per-pin state with tilt from upright. */
  pinStates() {
    const out = [];
    const q = { x: 0, y: 0, z: 0, w: 1 };
    for (const p of this.pins) {
      const t = p.body.translation();
      const r = p.body.rotation();
      // up vector = R * (0,1,0)
      const x = r.x, y = r.y, z = r.z, w = r.w;
      const upY = 1 - 2 * (x * x + z * z);
      const v = p.body.linvel();
      const tiltDeg = Math.acos(Math.max(-1, Math.min(1, upY))) * 180 / Math.PI;
      out.push({ id: p.id, x: t.x, y: t.y, z: t.z, qx: r.x, qy: r.y, qz: r.z, qw: r.w, tiltDeg, speed: Math.hypot(v.x, v.y, v.z), removed: p.removed, standing: p.standing });
    }
    return out;
  }

  /** Which pins are down (tilt >= 60° or fell off the deck / into pit)? */
  fallenPinIds() {
    const L = this.lane; const ids = [];
    for (const p of this.pins) {
      if (p.removed) continue;
      const t = p.body.translation(), r = p.body.rotation();
      const upY = 1 - 2 * (r.x * r.x + r.z * r.z);
      const tiltDeg = Math.acos(Math.max(-1, Math.min(1, upY))) * 180 / Math.PI;
      const inPit = t.z < L.pitStart + 0.02 || t.y < -0.12;
      const offDeck = Math.abs(t.x) > L.halfWidth + 0.06 || t.z < L.headPinZ - 1.05;
      if (tiltDeg >= 60 || inPit || offDeck) ids.push(p.id);
    }
    return ids;
  }

  /** True when the ball is gone/stopped and every pin is (nearly) at rest. */
  isSettled() {
    if (this.ballState.active) {
      const s = this.ballState;
      const v = this.ball.body.linvel();
      const sp = Math.hypot(v.x, v.y, v.z);
      if (s.inPit) { if (sp > 1.6) return false; }
      else if (s.inGutter) { if (sp > 1.0) return false; }
      else if (s.z > this.lane.pitStart - 0.02 && sp > 0.25) return false;
      else if (sp > 0.3 && s.z < 1) return false;
    }
    for (const p of this.pins) {
      if (p.removed) continue;
      const v = p.body.linvel(); const av = p.body.angvel();
      const sp = Math.hypot(v.x, v.y, v.z), asp = Math.hypot(av.x, av.y, av.z);
      if (sp > 0.07 || asp > 0.45) return false;
    }
    return true;
  }
}
