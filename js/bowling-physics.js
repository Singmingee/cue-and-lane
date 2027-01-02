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
  pitFloorY: -0.98,           // v2.1.5 (#49954): pit floor lowered from the shallow −0.223 (pins stood back up in the pit)
  pitBackZ: -19.738,          // v1.8: measured visual pit back wall inner face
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

/** v1.9 — oil pattern conditions (lane friction segments [zStart, zEnd, friction]).
 *  house  = 38 ft house shot (oil → buff → dry back-end, the v1.2 default zones)
 *  short  = short oil (oil ends at 32 ft → earlier, stronger hook through the back-end)
 *  long   = long oil (oil ends at 45 ft → later, weaker hook) */
export const OIL_PATTERNS = {
  house: { key: 'house', name: '하우스', ft: 38, oilEndZ: -11.58, oilTransitionZ: -13.72, zones: [[0.12, -11.58, 0.045], [-11.58, -13.72, 0.075], [-13.72, -19.16, 0.13]] },
  short: { key: 'short', name: '숏 오일', ft: 32, oilEndZ: -9.75, oilTransitionZ: -12.19, zones: [[0.12, -9.75, 0.045], [-9.75, -12.19, 0.078], [-12.19, -19.16, 0.132]] },
  long: { key: 'long', name: '롱 오일', ft: 45, oilEndZ: -13.72, oilTransitionZ: -15.85, zones: [[0.12, -13.72, 0.045], [-13.72, -15.85, 0.072], [-15.85, -19.16, 0.13]] },
};
/** The lane object for a pattern — same shape as LANE, only the friction zones / oil lines differ. */
export function oilLane(oil) {
  const O = OIL_PATTERNS[oil] || OIL_PATTERNS.house;
  return { ...LANE, zones: O.zones, oilEndZ: O.oilEndZ, oilTransitionZ: O.oilTransitionZ, oil: O.key };
}

/** v1.9 — analytic hook arc used by the aim guide. Calibrated against this physics engine (Rapier probe:
 *  at v = 8 m/s, spin 0.3 the real ball is at x = −0.026 / −0.090 / −0.142 / −0.220 / −0.305 m after
 *  5 / 9 / 11 / 13 / 15 m). x(d) = −0.0259·(d/5)^2.25 · (|spin|/0.3)^0.88 · (8/v)^2.85 · oilK, signed so that
 *  +spin (the dial's left curve) curls to −x exactly like launchBall()'s +spin angular velocity. */
export const HOOK_FIT = { c: 0.0259, dRef: 5, dPow: 2.25, sRef: 0.3, sPow: 0.88, vRef: 8, vPow: 2.85 };
export const OIL_HOOK_K = { house: 1.0, short: 1.06, long: 0.95 };
export function hookArcX(spin, speed, d, oil = 'house') {
  const s = Math.abs(Number(spin) || 0);
  if (s < 1e-4 || !(d > 0)) return 0;
  const v = Math.max(2, Number(speed) || HOOK_FIT.vRef);
  const k = OIL_HOOK_K[oil] || 1.0;
  const x = HOOK_FIT.c * Math.pow(d / HOOK_FIT.dRef, HOOK_FIT.dPow) * Math.pow(s / HOOK_FIT.sRef, HOOK_FIT.sPow) * Math.pow(HOOK_FIT.vRef / v, HOOK_FIT.vPow) * k;
  return (spin >= 0 ? -1 : 1) * x;
}

/** v1.6 — physical containment around the lane (generous gutters + thick walls + kickback + clamps).
 *  The bowl ball radius is 0.1085 m: the physical gutter channel is 0.241 m wide (lane edge 0.527 → wall 0.768)
 *  so the ball drops cleanly into the gutter and can never squeeze through the outer wall.
 *  v1.8: the runtime walls come from DECK_FIT below (measured from the club GLB); these legacy constants
 *  stay exported for the unit-test contract. */
export const BOWL_BOUNDS = {
  wallInnerX: 0.762,        // legacy outer gutter wall face (v1.5/v1.6) — runtime now uses DECK_FIT.gutterOuterX
  wallThick: 0.14,          // thick solid wall → nothing tunnels through it
  wallTopY: 0.25,
  pinMaxX: 0.706,           // legacy pin centre clamp (lane/gutter region)
  pinMinZ: -19.62, pinMaxZ: -16.40,   // pit backstop … just in front of the foul-side pin escape line
  pinMinY: -0.24,           // v1.8: visual pit floor −0.223 → a pin resting in the pit sits above −0.24
  ballMaxX: 0.652,          // legacy ball clamp (v1.6)
  ballMinY: -1.30, ballMaxZ: 3.7, ballMinZ: -19.60,   // v2.1.5: deep pit floor −0.98 → ball rests at −0.87
  maxSpeed: 26,
};

/** v1.8 — measured visual layout of the play lane (bowling_club_opt.glb vertex survey, world metres):
 *  · gutter trough (M_metall): inner rim 0.547 → outer rim 0.810, bottom −0.121, end face −18.972
 *  · pin-deck kickback walls (M_plast): inner face 0.538, top 0.468, z −18.221 … −19.158 (gutter tunnel opening 0.118)
 *  · pit box (M_material): inner walls 0.518, floor −0.223, back wall −19.738, front = deck end −19.158
 *  Every physical floor / wall below is aligned to these numbers, so a ball or pin can never render inside
 *  a mesh wall again (the real-device report: pins half-buried in the kickback, ball tunnelling through the gutter end). */
export const DECK_FIT = {
  gutterInnerX: 0.549,      // physical gutter channel inner face (measured rim 0.547 + 2 mm arc margin)
  gutterOuterX: 0.808,      // physical gutter channel outer face (measured rim 0.810 − 2 mm) → channel 0.259 m ≥ 0.24 m
  gutterFloorY: -0.121,     // measured trough bottom
  gutterExitZ: -18.90,      // channel floor stops here → the ball drops into the dark pit mouth before the visual end face
  deckWallInnerX: 0.538,    // measured kickback inner wall face (pin deck)
  kickbackTopY: 0.468,      // measured kickback top
  archBottomY: 0.118,       // measured gutter-tunnel opening height (clears the sunken gutter ball: top 0.096 < 0.118)
  deckFrontZ: -18.221,      // kickback walls front edge
  deckEndZ: -19.158,        // measured pin-deck end = pit box front
  pitSideInnerX: 0.518,     // measured pit box inner wall face
  pitBackZ: -19.738,        // measured pit back wall inner face
  pitFloorY: -0.98,         // v2.1.5 (#49954): pit box floor lowered 0.757 m (visual GLB pit floor moved to the same −0.98 · 1:1 sync)
  chuteFloorY: -0.98,       // v2.1.5: gutter-exit chute drops to the same deep pit floor (a gutter ball falls out of sight naturally)
  pitDepthY: -0.98,         // v2.1.5: visual + physics pit floor shared constant
  ballHideY: -0.63,         // v2.1.5 (#49976): ball centre below this (deep in the pit) → hidden / ball return
  pinHideY: -0.56,          // v2.1.5 (#49954): pin base below this → fully under the deck line → hidden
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

/* v1.8 — hull station table for the orientation-aware clamp (same 16 stations as the convex hull). */
const _EXT_STATIONS = (() => {
  const s = [[0, PIN_BASE_RADIUS]];
  for (const [y, r] of PIN_PROFILE) s.push([y, r]);
  s.push([PIN_HEIGHT, 0]);
  return s;
})();

/** World-axis extents (relative to the body origin) of the pin hull for a rotation quaternion.
 *  Used by the safety clamp so a fallen pin can never poke its head/tip through a wall even if a
 *  collider is missed — the bound follows the actual tilted geometry, not just the body origin. */
export function pinHullExtents(q, out = {}) {
  const x = q.x, y = q.y, z = q.z, w = q.w;
  // rotation matrix rows (world = R · local)
  const R = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
  for (let a = 0; a < 3; a++) {
    const row = R[a];
    const cb = Math.sqrt(row[0] * row[0] + row[2] * row[2]);
    let mn = Infinity, mx = -Infinity;
    for (let i = 0; i < _EXT_STATIONS.length; i++) {
      const sy = _EXT_STATIONS[i][0], rr = _EXT_STATIONS[i][1];
      const c = row[1] * sy, rad = rr * cb;
      if (c - rad < mn) mn = c - rad;
      if (c + rad > mx) mx = c + rad;
    }
    if (a === 0) { out.minX = mn; out.maxX = mx; }
    else if (a === 1) { out.minY = mn; out.maxY = mx; }
    else { out.minZ = mn; out.maxZ = mx; }
  }
  return out;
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
    // v2.1.5 (#49965) — ONE continuous approach→lane plane (top surface y = 0, 0.000 mm step · zero seams).
    // The old build had 3 adjacent friction-zone cuboids + an overlapping approach cuboid; the ball clipped the
    // box edges at z = −11.58 / −13.72 and jumped up to 15 cm. Zone friction is now applied per substep to the
    // single collider (`_laneFrictionAt(ball.z)`), so the oil pattern physics stays identical without any seam.
    {
      const zTop = 6.15, zBot = L.zones[L.zones.length - 1][1];   // approach start → pin-deck end (−19.16)
      const zMid = (zTop + zBot) / 2, len = zTop - zBot;
      const b = fixed();
      this.laneCollider = w.createCollider(R.ColliderDesc.cuboid(L.halfWidth, 0.05, len / 2).setTranslation(0, -0.05, zMid)
        .setFriction(this._laneFrictionAt(0, L)).setFrictionCombineRule(R.CoefficientCombineRule.Min)
        .setRestitution(0.0).setRestitutionCombineRule(R.CoefficientCombineRule.Min), b);
      this._curLaneFriction = this.laneCollider.friction();
    }
    // v1.8 — gutter + outer wall REBUILT from the measured club geometry (DECK_FIT):
    //   inner lip (lane edge 0.527 → rim 0.549, top flush y=0) · trough floor at the measured bottom −0.121 ·
    //   thick outer wall with its inner face at the measured outer rim 0.808 → channel 0.259 m ≥ 0.24 m.
    //   The floor stops at gutterExitZ (−18.90) so the ball drops through the open tunnel end into the pit
    //   mouth instead of hitting the visual end face at −18.972.
    const B = BOWL_BOUNDS;
    const D = DECK_FIT;
    for (const sx of [-1, 1]) {
      const zFront = 4.4, zExit = D.gutterExitZ;
      const gLen = zFront - zExit, gZc = (zFront + zExit) / 2;
      {
        // v2.1.5 (#49965): gutter inner lip top sits 3 cm below the lane surface (was flush at y = 0 → a ball
        // straddling the 2.2 cm lip rolled flat on it and then climbed the deck-arch step at z = −18.221 and jumped).
        // Now the ball drops straight off the lane edge into the channel — no flat shelf, no hop.
        const b = fixed();
        const lipTop = D.gutterFloorY + 0.091;   // −0.030
        w.createCollider(R.ColliderDesc.cuboid((D.gutterInnerX - L.halfWidth) / 2, (lipTop - D.gutterFloorY) / 2, gLen / 2)
          .setTranslation(sx * (L.halfWidth + D.gutterInnerX) / 2, (lipTop + D.gutterFloorY) / 2, gZc)
          .setFriction(0.08).setRestitution(0.05).setRestitutionCombineRule(R.CoefficientCombineRule.Min), b);
      }
      {
        const b = fixed();
        w.createCollider(R.ColliderDesc.cuboid((D.gutterOuterX - D.gutterInnerX) / 2, 0.04, gLen / 2)
          .setTranslation(sx * (D.gutterInnerX + D.gutterOuterX) / 2, D.gutterFloorY - 0.04, gZc)
          .setFriction(0.05).setFrictionCombineRule(R.CoefficientCombineRule.Min).setRestitution(0.04).setRestitutionCombineRule(R.CoefficientCombineRule.Min), b);
      }
      {
        // thick outer wall — inner face at the measured outer rim 0.808, spans the lane + gutter-exit chute
        const b = fixed();
        const wallInner = D.gutterOuterX, thick = B.wallThick;
        const zBack = D.pitBackZ - 0.06;
        const wLen = zFront - zBack, wZc = (zFront + zBack) / 2;
        w.createCollider(R.ColliderDesc.cuboid(thick / 2, 0.33, wLen / 2)
          .setTranslation(sx * (wallInner + thick / 2), -0.03, wZc)
          .setFriction(0.1).setRestitution(0.1), b);
      }
      {
        // gutter-exit chute floor: 0.24 m lower than the trough → the ball falls out of view into the dark pit
        const b = fixed();
        const z0 = D.gutterExitZ, z1 = D.pitBackZ;
        w.createCollider(R.ColliderDesc.cuboid((D.gutterOuterX - D.pitSideInnerX) / 2, 0.04, (z0 - z1) / 2)
          .setTranslation(sx * (D.pitSideInnerX + D.gutterOuterX) / 2, D.chuteFloorY - 0.04, (z0 + z1) / 2)
          .setFriction(0.4).setRestitution(0.05).setRestitutionCombineRule(R.CoefficientCombineRule.Min), b);
      }
    }
    // v1.8 — kickback side walls aligned to the measured GLB walls (inner face 0.538 deck · 0.518 pit box):
    //   the upper body is solid above the gutter-tunnel arch (y 0.118 → 0.468) and a thin strip closes the
    //   inner face below it, so a pin can never slide sideways through the kickback into the wall mesh.
    for (const sx of [-1, 1]) {
      // pin-deck kickback wall (z −18.221 … −19.158), inner face x = 0.538
      {
        const z0 = D.deckFrontZ, z1 = D.deckEndZ; const len = z0 - z1, zc = (z0 + z1) / 2;
        const b1 = fixed();
        w.createCollider(R.ColliderDesc.cuboid(0.05, (D.kickbackTopY - D.archBottomY) / 2, len / 2)
          .setTranslation(sx * (D.deckWallInnerX + 0.05), (D.kickbackTopY + D.archBottomY) / 2, zc)
          .setFriction(0.5).setRestitution(0.05).setRestitutionCombineRule(R.CoefficientCombineRule.Min), b1);
        const b2 = fixed();
        w.createCollider(R.ColliderDesc.cuboid((D.gutterInnerX - D.deckWallInnerX) / 2, D.archBottomY / 2, len / 2)
          .setTranslation(sx * (D.deckWallInnerX + D.gutterInnerX) / 2, D.archBottomY / 2, zc)
          .setFriction(0.5).setRestitution(0.05).setRestitutionCombineRule(R.CoefficientCombineRule.Min), b2);
      }
      // pit box side wall (z −19.158 … −19.738), inner face x = 0.518 · outer face = gutter channel inner wall 0.549
      // v2.1.5 (#49976): the old 10 cm-thick wall reached x = 0.618 into the gutter channel and stopped a gutter
      // ball dead at the pit entrance. It is now flush with the channel wall so the ball keeps rolling and drops
      // through the open chute onto the deep pit floor.
      {
        const z0 = D.deckEndZ, z1 = D.pitBackZ; const len = z0 - z1, zc = (z0 + z1) / 2;
        const b = fixed();
        const wHalf = (D.gutterInnerX - D.pitSideInnerX) / 2, wMid = (D.pitSideInnerX + D.gutterInnerX) / 2;
        w.createCollider(R.ColliderDesc.cuboid(wHalf, (D.kickbackTopY - D.pitFloorY) / 2, len / 2)
          .setTranslation(sx * wMid, (D.kickbackTopY + D.pitFloorY) / 2, zc)
          .setFriction(0.5).setRestitution(0.05).setRestitutionCombineRule(R.CoefficientCombineRule.Min), b);
      }
    }
    // v1.8 — pit box from the measured GLB (M_material): floor −0.223, back wall −19.738
    {
      const p0 = D.deckEndZ, p1 = D.pitBackZ; const plen = Math.abs(p1 - p0);
      const b = fixed();
      w.createCollider(R.ColliderDesc.cuboid(D.pitSideInnerX, 0.05, plen / 2)
        .setTranslation(0, D.pitFloorY - 0.05, (p0 + p1) / 2)
        .setFriction(0.7).setRestitution(0.05).setRestitutionCombineRule(R.CoefficientCombineRule.Min), b);
      // back wall (measuring inner face at −19.738), spanning the pit box + both gutter chutes down to the deep floor
      const bw = fixed();
      w.createCollider(R.ColliderDesc.cuboid(D.gutterOuterX + 0.1, (1.4 - (D.pitFloorY - 0.04)) / 2, 0.05).setTranslation(0, (1.4 + (D.pitFloorY - 0.04)) / 2, D.pitBackZ - 0.05)
        .setRestitution(0.05).setRestitutionCombineRule(R.CoefficientCombineRule.Min).setFriction(0.3), bw);
      // wide apron under the whole pin-deck / pit area (last-resort floor safety — below the deep pit floor)
      const apr = fixed();
      w.createCollider(R.ColliderDesc.cuboid(3.6, 0.05, 1.5).setTranslation(0, D.pitFloorY - 0.11, -18.6)
        .setFriction(0.7).setRestitution(0.05).setRestitutionCombineRule(R.CoefficientCombineRule.Min), apr);
    }
  }

  /** v2.1.5 — friction of the single continuous lane collider at lane-space z (approach 0.05 · oil zones from L.zones). */
  _laneFrictionAt(z, L = this.lane) {
    const zones = (L && L.zones) || [];
    if (!zones.length) return 0.05;
    if (z > zones[0][0]) return 0.05;                       // approach (behind the foul line)
    for (const [z0, z1, fr] of zones) if (z <= z0 && z >= z1) return fr;
    return zones[zones.length - 1][2];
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
    const rb = w.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(x, BALL_R + 0.0005, 0.0)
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
      // v2.1.5: apply the oil-zone friction to the one continuous lane collider for the ball's current z
      if (this.laneCollider && this.ball) {
        const bz = this.ball.body.translation().z;
        const fr = this._laneFrictionAt(bz, this.lane);
        if (fr !== this._curLaneFriction) { this.laneCollider.setFriction(fr); this._curLaneFriction = fr; }
      }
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
    this._laneGlue();
    this._updateBallState();
  }

  /** v2.1.5 (#49965) — while the ball rolls on the lane ahead of the pins it never hops: any upward velocity
   *  picked up from a micro-contact is removed so the ball stays glued to the lane surface (max Δy < 2 mm). */
  _laneGlue() {
    if (!this.ball) return;
    const b = this.ball.body, t = b.translation(), v = b.linvel();
    const L = this.lane, D = DECK_FIT;
    const onLane = t.z > LANE.headPinZ + BALL_R + 0.04 && t.z < 3.9 && Math.abs(t.x) <= L.halfWidth + 0.008;
    if (!onLane) return;
    if (t.y < BALL_R - 0.03) return;                       // already dropped (gutter/lip edge) — physics handles it
    if (v.y > 0) { b.setLinvel({ x: v.x, y: 0, z: v.z }, true); }
    if (t.y > BALL_R && t.y < BALL_R + 0.05 && v.y >= 0) {
      // never hover above the lane: ease back onto the exact rolling height
      b.setTranslation({ x: t.x, y: BALL_R, z: t.z }, true);
      if (v.y > 0) b.setLinvel({ x: v.x, y: 0, z: v.z }, true);
    }
  }

  /** v1.8 safety net — region-aware clamps aligned with the MEASURED visual walls/floors:
   *   · lane / gutter : side limit = gutter outer rim 0.808, gutter floor −0.121, exit chute floor −0.36
   *   · pin deck      : kickback inner face 0.538 (extent-aware for pins, so a lying pin's head/tip can't
   *                     poke through the wall mesh)
   *   · pit box       : side walls 0.518, floor −0.223, back wall −19.738
   *  Also kills NaN / runaway velocities. */
  _clampBodies() {
    const B = BOWL_BOUNDS, D = DECK_FIT, L = this.lane;
    if (this.ball) {
      const b = this.ball.body;
      const t = b.translation(), v = b.linvel();
      let { x, y, z } = t; let vx2 = v.x, vy2 = v.y, vz2 = v.z; let changed = false;
      if (![x, y, z].every(Number.isFinite)) { x = 0; y = BALL_R + 0.001; z = 0.5; vx2 = vy2 = vz2 = 0; changed = true; }
      const inGutterBand = Math.abs(x) > L.halfWidth + 0.004;
      let xLim;
      if (z >= D.deckFrontZ) xLim = D.gutterOuterX - BALL_R;                                    // lane + gutter channel
      else if (z >= D.deckEndZ) xLim = inGutterBand ? (D.gutterOuterX - BALL_R) : (D.deckWallInnerX - BALL_R);
      else xLim = inGutterBand ? (D.gutterOuterX - BALL_R) : (D.pitSideInnerX - BALL_R);
      if (x > xLim) { x = xLim; if (vx2 > 0) vx2 = -vx2 * 0.15; changed = true; }
      if (x < -xLim) { x = -xLim; if (vx2 < 0) vx2 = -vx2 * 0.15; changed = true; }
      if (y < B.ballMinY) { y = B.ballMinY; if (vy2 < 0) vy2 = 0; changed = true; }
      if (z > B.ballMaxZ) { z = B.ballMaxZ; if (vz2 > 0) vz2 = 0; changed = true; }
      if (z < D.pitBackZ + BALL_R) { z = D.pitBackZ + BALL_R; if (vz2 < 0) vz2 = 0; changed = true; }
      const sp = Math.hypot(vx2, vy2, vz2);
      if (sp > B.maxSpeed) { const k = B.maxSpeed / sp; vx2 *= k; vy2 *= k; vz2 *= k; changed = true; }
      if (changed) { b.setTranslation({ x, y, z }, true); b.setLinvel({ x: vx2, y: vy2, z: vz2 }, true); }
    }
    const ext = this._pinExt || (this._pinExt = {});
    const EPS = 0.003;   // never wake a sleeping pin for sub-millimetre contact penetration
    for (const p of this.pins) {
      if (p.removed || !p.collider) continue;
      const b = p.body;
      const t = b.translation(), v = b.linvel(), r = b.rotation();
      let { x, y, z } = t; let vx2 = v.x, vy2 = v.y, vz2 = v.z; let changed = false;
      if (![x, y, z].every(Number.isFinite)) { x = p.home.x; y = 0; z = p.home.z; vx2 = vy2 = vz2 = 0; changed = true; }
      pinHullExtents(r, ext);
      const inGutterBand = Math.abs(x) > L.halfWidth + 0.01;
      // side walls — lane/gutter outer wall · deck kickback · pit box
      let xLim;
      if (z >= D.deckEndZ) xLim = inGutterBand ? D.gutterOuterX : D.deckWallInnerX;
      else xLim = inGutterBand ? D.gutterOuterX : D.pitSideInnerX;
      if (x + ext.maxX > xLim + EPS) { x = xLim - ext.maxX; if (vx2 > 0) vx2 = 0; changed = true; }
      if (x + ext.minX < -xLim - EPS) { x = -xLim - ext.minX; if (vx2 < 0) vx2 = 0; changed = true; }
      // back wall (visual inner face −19.738) measured to the pin's FARTHEST hull point
      if (z + ext.minZ < D.pitBackZ - EPS) { z = D.pitBackZ - ext.minZ; if (vz2 < 0) vz2 = 0; changed = true; }
      if (z > B.pinMaxZ + EPS) { z = B.pinMaxZ; if (vz2 > 0) vz2 = 0; changed = true; }
      // floor — gutter trough / exit chute for the gutter band, pit floor behind the deck, lane/deck y=0
      let floor;
      if (inGutterBand) floor = z >= D.gutterExitZ ? D.gutterFloorY : D.chuteFloorY;
      else floor = z >= D.deckEndZ ? 0 : D.pitFloorY;
      if (y + ext.minY < floor - EPS) { y = floor - ext.minY; if (vy2 < 0) vy2 = 0; changed = true; }
      if (y > 1.2) { y = 1.2; if (vy2 > 0) vy2 = 0; changed = true; }
      if (changed) {
        // v1.8: hard projection only — bleed the offending velocity instead of bouncing (a cornered pin
        // must calm down and sleep, never jitter between two measured walls).
        const av = b.angvel();
        b.setTranslation({ x, y, z }, true);
        b.setLinvel({ x: vx2, y: vy2, z: vz2 }, true);
        b.setAngvel({ x: av.x * 0.55, y: av.y * 0.55, z: av.z * 0.55 }, true);
      }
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
      if (t.z < L.pitStart - 0.05 || t.y < DECK_FIT.pitFloorY + 0.30) s.inPit = true;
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
      if (s.inPit) {
        // v2.1.5 (#49976): a ball over the deep pit is NOT settled until it has reached the deep floor
        if (s.y > DECK_FIT.pitFloorY + BALL_R + 0.10) return false;
        if (sp > 1.6) return false;
      }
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
