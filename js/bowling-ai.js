/*
 * CUE & LANE v1.6 — realistic bowling AI shot generator (pure, no three.js → unit-testable in Node).
 *
 * v1.5 bug: every AI level threw the same near-perfect pocket ball with tiny noise, so the AI almost
 * always struck or converted every spare. Now each level has its own release dispersion (stance x,
 * hook spin, speed, push angle) plus a "wild release" chance (pulled shot / late release → miss,
 * gutter, open frame). Spare attempts aim at the standing cluster with skill-scaled error as well.
 *
 * Calibrated targets (30-game average):
 *   easy        90–115   (open frames often, occasional gutter / miss)
 *   medium     130–160   (human amateur)
 *   hard       175–215   (strong, but not always a strike)
 *   master / grandmaster — boss-only stages (climbing toward perfect)
 */
import { pinX } from './bowling-rules.js?v=1.9.6';

/** Box–Muller normal noise (mean 0, sd 1), injectable rng for deterministic tests. */
export function gauss(rng = Math.random) {
  let u = 0, v = 0;
  while (u <= 1e-9) u = rng();
  while (v <= 1e-9) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** strike-ball reference · v1.8 recalibrated against the measured pin-deck walls (kickback inner face 0.538,
 *  pit box 0.518, sunk gutter): stance 0.26 m right · 8.4 m/s · 0.14 hook → pocket entry ≈ 0.077 m, 63 % strike
 *  under a hard-profile release spread (the v1.6 ball x 0.20 / spin 0.12 entered at 0.038 m and left the 7 pin). */
export const AI_POCKET = { x: 0.26, speed: 8.4, angleDeg: 0.0, spin: 0.14 };

export const BOWL_AI_PROFILES = {
  easy: {
    sx: 0.098, sSpin: 0.135, sSpeed: 0.85, sAng: 0.78, wild: 0.48,
    wildX: 0.34, wildSpin: 0.30, wildSpeed: 1.25, wildAng: 1.5,
    spareSx: 0.105, spareSang: 1.25, spareSpd: 0.68, spareWild: 0.46, spareWildX: 0.19,
  },
  medium: {
    sx: 0.046, sSpin: 0.060, sSpeed: 0.42, sAng: 0.36, wild: 0.20,
    wildX: 0.26, wildSpin: 0.22, wildSpeed: 0.95, wildAng: 1.1,
    spareSx: 0.052, spareSang: 0.70, spareSpd: 0.40, spareWild: 0.24, spareWildX: 0.13,
  },
  hard: {
    sx: 0.011, sSpin: 0.016, sSpeed: 0.11, sAng: 0.09, wild: 0.03,
    wildX: 0.16, wildSpin: 0.13, wildSpeed: 0.6, wildAng: 0.7,
    spareSx: 0.011, spareSang: 0.18, spareSpd: 0.10, spareWild: 0.035, spareWildX: 0.06,
  },
  master: {
    sx: 0.0085, sSpin: 0.012, sSpeed: 0.085, sAng: 0.07, wild: 0.02,
    wildX: 0.14, wildSpin: 0.12, wildSpeed: 0.5, wildAng: 0.6,
    spareSx: 0.009, spareSang: 0.14, spareSpd: 0.08, spareWild: 0.02, spareWildX: 0.05,
  },
  grandmaster: {
    sx: 0.005, sSpin: 0.007, sSpeed: 0.05, sAng: 0.04, wild: 0.006,
    wildX: 0.11, wildSpin: 0.09, wildSpeed: 0.4, wildAng: 0.5,
    spareSx: 0.005, spareSang: 0.08, spareSpd: 0.05, spareWild: 0.006, spareWildX: 0.04,
  },
};

export function aiProfile(level) { return BOWL_AI_PROFILES[level] || BOWL_AI_PROFILES.medium; }

/**
 * Build one AI throw for the current rack.
 * @param {object} o  { level, standing:number[], mode, rng }
 * @returns {{x:number, z:number, speed:number, angleDeg:number, spin:number}}
 */
export function bowlingAIShot({ level = 'medium', standing = null, mode = 'classic', rng = Math.random } = {}) {
  const P = aiProfile(level);
  const st = Array.isArray(standing) && standing.length ? standing : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const n = st.length;
  let shot;
  if (n === 10) {
    // full rack → pocket attempt around the calibrated strike ball
    const wild = rng() < P.wild;
    const dir = rng() < 0.5 ? -1 : 1;
    let dx = gauss(rng) * P.sx;
    let dspin = gauss(rng) * P.sSpin;
    let dspeed = gauss(rng) * P.sSpeed;
    let dang = gauss(rng) * P.sAng;
    if (wild) { dx += dir * P.wildX * (0.55 + rng() * 0.75); dspin += dir * P.wildSpin * (0.5 + rng()); dspeed += (rng() * 2 - 1) * P.wildSpeed; dang += dir * P.wildAng * (0.4 + rng() * 0.7); }
    shot = {
      x: Math.max(-0.385, Math.min(0.385, AI_POCKET.x + dx)),
      speed: Math.max(6.2, Math.min(9.7, AI_POCKET.speed + dspeed)),
      angleDeg: Math.max(-2.2, Math.min(2.2, AI_POCKET.angleDeg + dang)),
      spin: Math.max(-0.5, Math.min(0.5, AI_POCKET.spin + dspin)),
    };
  } else {
    // spare attempt → aim straight through the standing cluster (straight ball, no hook)
    const cx = st.reduce((s, id) => s + pinX(id), 0) / n;
    const wild = rng() < P.spareWild;
    const dir = rng() < 0.5 ? -1 : 1;
    let dx = gauss(rng) * P.spareSx;
    let dang = gauss(rng) * P.spareSang;
    let dspeed = gauss(rng) * P.spareSpd;
    if (wild) { dx += dir * P.spareWildX * (0.5 + rng()); dang += dir * P.spareSang * (0.8 + rng()); }
    const zToPins = 18.288;
    // start from a stance that launches the ball through the cluster centroid
    const x0 = cx + dx;
    const ang = Math.atan2(cx - x0, zToPins) * 180 / Math.PI + dang;
    shot = {
      x: Math.max(-0.385, Math.min(0.385, x0)),
      speed: Math.max(6.6, Math.min(9.2, 7.9 + dspeed)),
      angleDeg: Math.max(-2.6, Math.min(2.6, ang)),
      spin: 0,
    };
  }
  shot.z = 0.06;
  return shot;
}
