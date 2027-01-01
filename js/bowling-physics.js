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
/** v1.2 delivery envelope (benchmark P0-9): release speed = base + span·power → 5.6–9.8 m/s; side spin 30 rad/s */
export const BOWL_SPEED = { base: 5.6, span: 4.2, spinRate: 30.0 };
export const ballSpeed = (power) => BOWL_SPEED.base + BOWL_SPEED.span * Math.max(0, Math.min(1, power));

/** USBC: foul line → head pin = 60 ft = 18.288 m; foul line → end of the pin deck = 62 ft 10 3/16 in = 19.16 m.
 *  v1.2: the 4-lane Bowling Club GLB is scaled in X so its lane mesh is exactly LANE.width (1.054 m) and its
 *  pin-deck/back-wall geometry is stretched behind the head pin to end at 19.16 m (LANE.pitStart). */
export const LANE_ZS = 1; // kept for older imports (the club model is no longer stretched as a whole)

export const LANE = {
  width: 1.054,           // 41.5 in (visual lane mesh is scaled to this exact width)
  halfWidth: 0.527,
  length: 19.16,              // foul line → end of the pin deck (USBC 62 ft 10 3/16 in)
  backWall: -19.20,
  headPinZ: -18.288,          // 60 ft from the foul line
  pinSpacing: 0.3048,         // 12 in
  gutterW: 0.235,
  gutterDepth: 0.045,
  pitStart: -19.16,
  pitEnd: -19.72,
  pitFloorY: -0.42,
  zs: 1,
  oilEndZ: -11.58,            // 38 ft
  oilTransitionZ: -13.72,     // 45 ft
  // oil pattern friction segments: [zStart, zEnd, friction]
  zones: [
    [0.12, -11.58, 0.045],
    [-11.58, -13.72, 0.075],
    [-13.72, -19.16, 0.13],
  ],
};

/** v1.6 — physical containment around the lane (generous gutters + thick walls + kickback + clamps).
 *  The bowl ball radius is 0.1085 m: the physical gutter channel is 0.241 m wide (lane edge 0.527 → wall 0.768)
 *  so the ball drops cleanly into the gutter and can never squeeze through the outer wall. */
export const BOWL_BOUNDS = {
  wallInnerX: 0.762,        // inner face of the outer gutter wall (identical to v1.5)
  wallThick: 0.14,          // thick solid wall → nothing tunnels through it
  wallTopY: 0.25,
  pinMaxX: 0.706,           // pin centres clamped inside ±0.706 (wall 0.762 − pin radius margin)
  pinMinZ: -19.62, pinMaxZ: -16.40,   // pit backstop … just in front of the foul-side pin escape line
  pinMinY: -0.45,           // pit floor is -0.42 → fallen pins may rest in the pit
  ballMaxX: 0.652,          // wallInnerX − BALL_R − 1.5 mm margin (clamp only when the ball penetrates the wall)
  ballMinY: -0.33, ballMaxZ: 3.7, ballMinZ: -19.60,
  maxSpeed: 26,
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
    // v1.6: gutter + outer wall. The INNER faces (lane edge 0.527, gutter floor top -0.045, wall inner 0.762)
    // are pixel-identical to v1.5 so shot physics / scoring is unchanged; the outer wall is now a thick
    // (0.14 m) solid cuboid and the ball/pin clamp guard in step() makes tunnelling impossible.
    const B = BOWL_BOUNDS;
    for (const sx of [-1, 1]) {
      const gx = sx * (L.halfWidth + L.gutterW / 2);
      const b = fixed();
      w.createCollider(R.ColliderDesc.cuboid(L.gutterW / 2, 0.05, 3.0 + L.length / 2 + 0.2).setTranslation(gx, -L.gutterDepth - 0.05, (3.0 - L.length) / 2 - 0.3)
        .setFriction(0.03).setFrictionCombineRule(R.CoefficientCombineRule.Min).setRestitution(0.05), b);
      // thick outer wall — inner face stays at ±(halfWidth + gutterW) = ±0.762 exactly like v1.5
      const b2 = fixed();
      const wallInner = L.halfWidth + L.gutterW;
      w.createCollider(R.ColliderDesc.cuboid(B.wallThick / 2, 0.30, 3.0 + L.length / 2 + 0.2)
        .setTranslation(sx * (wallInner + B.wallThick / 2), -0.05, (3.0 - L.length) / 2 - 0.3)
        .setFriction(0.1).setRestitution(0.1), b2);
    }
    // Pin deck is the lane's dry zone already. Pit floor (below deck level behind pitStart)
    {
      const p0 = L.pitStart, p1 = L.pitEnd; const plen = Math.abs(p1 - p0);
      const b = fixed();
      w.createCollider(R.ColliderDesc.cuboid(L.halfWidth + L.gutterW + 0.05, 0.05, plen / 2 + 0.05)
        .setTranslation(0, L.pitFloorY - 0.05, (p0 + p1) / 2)
        .setFriction(0.7).setRestitution(0.05), b);
      // pit front wall: the vertical face under the end of the pin deck (keeps a ball in the pit)
      const fw = fixed();
      w.createCollider(R.ColliderDesc.cuboid(L.halfWidth + L.gutterW + 0.05, 0.135, 0.03).setTranslation(0, L.pitFloorY + 0.135, p0 - 0.02)
        .setFriction(0.4).setRestitution(0.1), fw);
      // back wall (pin curtain / pit backstop)
      const bw = fixed();
      w.createCollider(R.ColliderDesc.cuboid(L.halfWidth + L.gutterW + 0.1, 1.2, 0.05).setTranslation(0, 0.6, L.pitEnd - 0.05)
        .setRestitution(0.15).setFriction(0.3), bw);
      // wide apron under the whole pin-deck / pit area
      const apr = fixed();
      w.createCollider(R.ColliderDesc.cuboid(3.6, 0.05, 1.5).setTranslation(0, -0.51, -18.6)
        .setFriction(0.7).setRestitution(0.05), apr);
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
    rb.setAngvel({ x: rollOmega * 0.55, y: 0, z: spin * BOWL_SPEED.spinRate }, true);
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
    this._clampBodies();
    this._updateBallState();
  }

  /** v1.6 safety net: clamp ball + pins inside the physical walls and kill NaN / runaway velocities. */
  _clampBodies() {
    const B = BOWL_BOUNDS;
    if (this.ball) {
      const b = this.ball.body;
      const t = b.translation(), v = b.linvel();
      let { x, y, z } = t; let vx2 = v.x, vy2 = v.y, vz2 = v.z; let changed = false;
      if (![x, y, z].every(Number.isFinite)) { x = 0; y = BALL_R + 0.001; z = 0.5; vx2 = vy2 = vz2 = 0; changed = true; }
      if (x > B.ballMaxX) { x = B.ballMaxX; if (vx2 > 0) vx2 = -vx2 * 0.15; changed = true; }
      if (x < -B.ballMaxX) { x = -B.ballMaxX; if (vx2 < 0) vx2 = -vx2 * 0.15; changed = true; }
      if (y < B.ballMinY) { y = B.ballMinY; if (vy2 < 0) vy2 = 0; changed = true; }
      if (z > B.ballMaxZ) { z = B.ballMaxZ; if (vz2 > 0) vz2 = 0; changed = true; }
      if (z < B.ballMinZ) { z = B.ballMinZ; if (vz2 < 0) vz2 = 0; changed = true; }
      const sp = Math.hypot(vx2, vy2, vz2);
      if (sp > B.maxSpeed) { const k = B.maxSpeed / sp; vx2 *= k; vy2 *= k; vz2 *= k; changed = true; }
      if (changed) { b.setTranslation({ x, y, z }, true); b.setLinvel({ x: vx2, y: vy2, z: vz2 }, true); }
    }
    for (const p of this.pins) {
      if (p.removed || !p.collider) continue;
      const b = p.body;
      const t = b.translation(), v = b.linvel();
      let { x, y, z } = t; let vx2 = v.x, vy2 = v.y, vz2 = v.z; let changed = false;
      if (![x, y, z].every(Number.isFinite)) { x = p.home.x; y = 0; z = p.home.z; vx2 = vy2 = vz2 = 0; changed = true; }
      if (x > B.pinMaxX) { x = B.pinMaxX; if (vx2 > 0) vx2 = -vx2 * 0.2; changed = true; }
      if (x < -B.pinMaxX) { x = -B.pinMaxX; if (vx2 < 0) vx2 = -vx2 * 0.2; changed = true; }
      if (z < B.pinMinZ) { z = B.pinMinZ; if (vz2 < 0) vz2 = -vz2 * 0.2; changed = true; }
      if (z > B.pinMaxZ) { z = B.pinMaxZ; if (vz2 > 0) vz2 = 0; changed = true; }
      if (y < B.pinMinY) { y = B.pinMinY; if (vy2 < 0) vy2 = 0; changed = true; }
      if (changed) { b.setTranslation({ x, y, z }, true); b.setLinvel({ x: vx2, y: vy2, z: vz2 }, true); }
    }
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
