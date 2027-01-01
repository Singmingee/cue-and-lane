/*
 * CUE & LANE — pool rule engines (8-Ball, 9-Ball, 3-Cushion, 4-Ball, Practice) + AI.
 * Rules only see the PoolPhysics state and its event stream, so they run in Node for tests.
 */
import { PoolPhysics } from './pool-physics.js';

export const POOL_MODES = {
  '8ball': { name: '8볼', sub: '8-Ball', kind: 'pocket' },
  '9ball': { name: '9볼', sub: '9-Ball', kind: 'pocket' },
  '3cushion': { name: '3쿠션', sub: '3-Cushion Carom', kind: 'carom' },
  '4ball': { name: '4구', sub: '4-Ball', kind: 'carom' },
  'practice': { name: '프리 연습', sub: 'Practice', kind: 'pocket' },
};

const SOLIDS = [1, 2, 3, 4, 5, 6, 7];
const STRIPES = [9, 10, 11, 12, 13, 14, 15];
export const isSolid = (id) => id >= 1 && id <= 7;
export const isStripe = (id) => id >= 9 && id <= 15;

/** Rack helpers: returns [{id, x, z}] */
export function rackPositions(mode, table) {
  const d = 2 * table.r + 0.0002;
  const rowDz = d * Math.sin(Math.PI / 3);
  const apexZ = -table.hz / 2; // foot spot
  const out = [];
  const RACK8 = [[1], [9, 2], [10, 8, 3], [11, 4, 12, 5], [13, 6, 14, 15, 7]];
  const RACK9 = [[1], [2, 3], [4, 9, 5], [6, 7], [8]];
  const rows = mode === '9ball' ? RACK9 : RACK8;
  rows.forEach((row, ri) => row.forEach((id, k) => {
    const x = (k - (row.length - 1) / 2) * d;
    out.push({ id, x, z: apexZ - ri * rowDz });
  }));
  return out;
}

export class PoolRules {
  constructor(mode, opts = {}) {
    this.mode = mode;
    this.kind = POOL_MODES[mode].kind;
    this.players = opts.players ?? 1;      // 1 = vs AI, 2 = local 2P / online
    this.aiLevel = opts.aiLevel ?? 'medium'; // easy | medium | hard
    this.solo = !!opts.solo;
    this.names = Array.isArray(opts.names) ? opts.names.slice(0, 2) : null; // online: [player0, player1]
    this.multi = !!opts.multi;
    this.turn = 0;
    this.scores = [0, 0];
    this.groups = [null, null]; // 8ball: 'solid' | 'stripe'
    this.openTable = true;
    this.phase = 'break'; // break | open | assigned | onEight | over
    this.winner = -1;
    this.message = '';
    this.ballInHand = false;
    this.breakDone = false;
    this.shots = 0;
    this.state = 'aim'; // aim | rolling | over
    this.lastShot = null;
  }

  isAI(player = this.turn) { return !this.solo && !this.multi && this.players === 1 && player === 1; }

  /** Display name of player index (online rooms use nicknames). */
  pname(i) {
    if (this.names && this.names[i]) return this.names[i];
    return i === 0 ? '플레이어' : (this.players === 1 ? 'AI' : '플레이어 2');
  }

  /** Compact authoritative state for online sync. */
  serialize() {
    return {
      mode: this.mode, turn: this.turn, scores: [this.scores[0], this.scores[1]],
      groups: [this.groups[0], this.groups[1]], openTable: this.openTable, phase: this.phase,
      winner: this.winner, message: this.message, ballInHand: this.ballInHand,
      breakDone: this.breakDone, shots: this.shots, state: this.state,
    };
  }

  applyState(s) {
    if (!s) return;
    this.turn = s.turn | 0;
    this.scores = [s.scores ? s.scores[0] : 0, s.scores ? s.scores[1] : 0];
    this.groups = [s.groups ? s.groups[0] : null, s.groups ? s.groups[1] : null];
    this.openTable = !!s.openTable;
    this.phase = s.phase || 'break';
    this.winner = s.winner ?? -1;
    this.message = s.message || '';
    this.ballInHand = !!s.ballInHand;
    this.breakDone = !!s.breakDone;
    this.shots = s.shots | 0;
    this.state = s.state || 'aim';
  }

  /** Setup ball positions & return ball descriptors for the renderer. */
  setup(physics, table) {
    physics.balls = [];
    const r = table.r;
    if (this.mode === '8ball' || this.mode === '9ball' || this.mode === 'practice') {
      physics.place(0, 0, table.hz * 0.56);
      const rack = rackPositions(this.mode, table);
      for (const b of rack) physics.addBall(b.id, b.x, b.z);
      // practice: give a couple of spread balls for fun
      if (this.mode === 'practice') {
        physics.getBall(9).x = -0.22; physics.getBall(9).z = 0.15;
        physics.getBall(10).x = 0.25; physics.getBall(10).z = -0.3;
        physics.getBall(8).x = 0.05; physics.getBall(8).z = -0.55;
      }
      return { kind: 'pocket' };
    }
    if (this.mode === '3cushion') {
      // table length runs along z; head end is +z (player side). white (0, player 0), yellow (1, player 1/AI), red (2)
      const d = table.r * 2 + 0.05;
      physics.place(0, -d / 2, table.hz * 0.5);
      physics.place(1, d / 2, table.hz * 0.5);
      physics.place(2, 0, -table.hz * 0.5);
      return { kind: 'carom' };
    }
    if (this.mode === '4ball') {
      // white cue (0), yellow cue (1), red objects (2, 3) — along the length of the table
      const d = table.r * 2 + 0.05;
      physics.place(0, -d / 2, table.hz * 0.45);
      physics.place(1, d / 2, table.hz * 0.45);
      physics.place(2, -0.12, -table.hz * 0.22);
      physics.place(3, 0.12, -table.hz * 0.22);
      return { kind: 'carom' };
    }
  }

  activeCueId() {
    if (this.mode === '3cushion' || this.mode === '4ball') return this.turn; // 0 white, 1 yellow
    return 0;
  }

  beginShot() {
    this.tracker = { firstHit: null, potted: [], cushionCount: 0, cueHitObjects: [], events: [] };
    this.shots++;
  }

  /** Feed one frame of physics events during the shot. */
  ingest(ev) {
    const tr = this.tracker;
    const cueId = this.activeCueId();
    for (const h of ev.hits) {
      if (tr.firstHit === null && (h.a === cueId || h.b === cueId)) tr.firstHit = h.a === cueId ? h.b : h.a;
      if (this.mode === '3cushion' || this.mode === '4ball') {
        if (h.a === cueId || h.b === cueId) {
          const other = h.a === cueId ? h.b : h.a;
          // cushions count at the moment of contact
          tr.cueHitObjects.push({ id: other, cushionsBefore: tr.cushionCount });
        }
      }
    }
    for (const c of ev.cushions) if (c.id === cueId) tr.cushionCount++;
    for (const p of ev.pockets) {
      tr.potted.push({ id: p.id, pocket: p.pocket, kind: p.kind });
      // cushion count snapshot for objects hit already is stored in cueHitObjects
    }
  }

  /**
   * Called once physics has settled. physics is the live state.
   * Returns an outcome object {score, foul, turnChanged, gameOver, winner, message, cueRespawn, ballInHand, potted}
   */
  endShot(physics, table) {
    const tr = this.tracker || { firstHit: null, potted: [], cushionCount: 0, cueHitObjects: [] };
    const cueId = this.activeCueId();
    if (this.mode === '8ball' || this.mode === '9ball') return this._endPocketGame(physics, table, tr);
    if (this.mode === 'practice') return this._endPractice(physics, table, tr);
    return this._endCarom(physics, table, tr);
  }

  _switchTurn() { if (this.solo) return; this.turn = 1 - this.turn; }

  _endPractice(physics, table, tr) {
    const cue = physics.getBall(0);
    let msg = '';
    if (tr.potted.length) msg = `포켓! ${tr.potted.filter(p => p.id !== 0).length}개`;
    let cueRespawn = false;
    if (cue.pocketed) { cueRespawn = true; msg = '스크래치 — 큐볼 다시 놓기'; }
    return { score: 0, foul: false, turnChanged: false, gameOver: false, message: msg, cueRespawn, ballInHand: true, potted: tr.potted };
  }

  _endPocketGame(physics, table, tr) {
    const is8 = this.mode === '8ball', is9 = this.mode === '9ball';
    const me = this.turn;
    const pottedIds = tr.potted.map((p) => p.id);
    const cuePotted = pottedIds.includes(0);
    const objectPotted = pottedIds.filter((id) => id !== 0);
    const firstHit = tr.firstHit;
    let foul = false, foulReason = '';
    let message = '';
    let continueTurn = false;
    let gameOver = false, winner = -1;
    let ballInHand = false;

    // legal first contact
    const onEight = is8 && this.phase === 'onEight';
    let legalFirst = true;
    if (firstHit === null) { legalFirst = false; foulReason = '노터치'; }
    else if (is8) {
      const g = this.groups[me];
      if (onEight) legalFirst = firstHit === 8;
      else if (this.openTable) legalFirst = firstHit !== 8;
      else if (g === 'solid') legalFirst = isSolid(firstHit);
      else if (g === 'stripe') legalFirst = isStripe(firstHit);
      if (!legalFirst) foulReason = '첫 접촉 반칙';
    } else if (is9) {
      const lowest = this._lowestBall(physics);
      legalFirst = lowest === null || firstHit === lowest;
      if (!legalFirst) foulReason = `먼저 ${lowest}번을 맞춰야 함`;
    }
    if (!legalFirst) foul = true;
    if (cuePotted) { foul = true; foulReason = '스크래치'; }

    // ---- 8-ball: 8 potted checks
    if (is8 && pottedIds.includes(8)) {
      const legalWin = onEight && !foul && !cuePotted;
      gameOver = true; winner = legalWin ? me : 1 - me;
      message = legalWin ? `${this.pname(me)} — 8번 포켓! 승리` : `${this.pname(me)} 8번 조기 포켓 — ${this.pname(1 - me)} 승리`;
      this.phase = 'over';
      return { score: 0, foul, foulReason, turnChanged: false, gameOver, winner, message, cueRespawn: cuePotted, ballInHand, potted: tr.potted };
    }

    // ---- 9-ball: 9 potted
    if (is9 && pottedIds.includes(9)) {
      if (foul) {
        // re-spot 9, ball in hand to opponent
        const spot = { x: 0, z: -table.hz / 2 };
        const b9 = physics.getBall(9);
        b9.active = true; b9.pocketed = false; b9.x = spot.x; b9.z = spot.z; b9.vx = b9.vz = 0; b9.wx = b9.wy = b9.wz = 0;
        message = `파울 — 9번 리스폿, ${this.pname(1 - me)} 볼인핸드`;
        this._switchTurn(); this.ballInHand = true;
        return { score: 0, foul: true, foulReason, turnChanged: true, gameOver: false, message, cueRespawn: cuePotted, ballInHand: true, potted: tr.potted };
      }
      gameOver = true; winner = me; this.phase = 'over';
      message = `${this.pname(me)} — 9번 포켓! 승리`;
      return { score: 0, foul, turnChanged: false, gameOver, winner, message, cueRespawn: cuePotted, ballInHand: false, potted: tr.potted };
    }

    if (foul) {
      this._switchTurn();
      ballInHand = true;
      message = `${foulReason || '파울'} — ${this.pname(1 - me)} 볼인핸드`;
    } else if (is8) {
      // open-table group assignment
      const nonEight = objectPotted.filter((id) => id !== 8);
      if (this.openTable && nonEight.length && this.breakDone) {
        const firstIdx = pottedIds.find((id) => id !== 0 && id !== 8);
        const g = isSolid(firstIdx) ? 'solid' : 'stripe';
        this.groups[me] = g;
        this.groups[1 - me] = g === 'solid' ? 'stripe' : 'solid';
        this.openTable = false;
        this.phase = 'assigned';
        message = `${this.pname(me)} → ${g === 'solid' ? '솔리드 1~7' : '스트라이프 9~15'}`;
      }
      const myGroup = this.groups[me];
      const ownPotted = nonEight.filter((id) => (myGroup ? (myGroup === 'solid' ? isSolid(id) : isStripe(id)) : true));
      if (ownPotted.length > 0) continueTurn = true;
      else continueTurn = false;
      // check remaining balls → onEight
      if (!this.openTable && myGroup) {
        const left = physics.balls.filter((b) => b.active && (myGroup === 'solid' ? isSolid(b.id) : isStripe(b.id)));
        if (left.length === 0) { this.phase = 'onEight'; }
      }
      if (continueTurn) message = message ? message + ' · 계속!' : '좋아요! 계속 칩니다';
      else { this._switchTurn(); }
    } else if (is9) {
      if (objectPotted.length > 0) continueTurn = true;
      if (continueTurn) message = '포켓! 계속!';
      else this._switchTurn();
    }
    if (is8) this.breakDone = true;
    this.state = 'aim';
    return {
      score: 0, foul, foulReason, turnChanged: !continueTurn, gameOver: false, winner, message,
      cueRespawn: cuePotted, ballInHand, potted: tr.potted,
    };
  }

  _lowestBall(physics) {
    let lo = null;
    for (const b of physics.balls) if (b.active && b.id > 0 && (lo === null || b.id < lo)) lo = b.id;
    return lo;
  }

  _endCarom(physics, table, tr) {
    const me = this.turn;
    const cueId = this.activeCueId();
    const cue = physics.getBall(cueId);
    let score = 0, foul = false, message = '';
    const hits = tr.cueHitObjects || [];
    if (this.mode === '3cushion') {
      const oppId = cueId === 0 ? 1 : 0;
      const redIdx = hits.findIndex((h) => h.id === 2);
      const oppIdx = hits.findIndex((h) => h.id === oppId);
      const valid = redIdx >= 0 && oppIdx >= 0;
      const secondIdx = valid ? Math.max(redIdx, oppIdx) : -1;
      const cushionAtSecond = valid ? hits[secondIdx].cushionsBefore : 0;
      if (valid && cushionAtSecond >= 3) { score = 1; message = '3쿠션 성공! +1'; }
      else {
        if (tr.cushionCount < 3) message = `쿠션 ${tr.cushionCount}/3 — 턴 넘김`;
        else message = '실패 — 턴 넘김';
      }
      if (score) { this.scores[me] += 1; }
      else this._switchTurn();
    } else {
      // 4-ball: both reds hit with my cue before touching opponent cue
      const redHits = hits.filter((h) => h.id === 2 || h.id === 3).map((h) => h.id);
      const oppIdx = hits.findIndex((h) => h.id === (cueId === 0 ? 1 : 0));
      const redsBeforeOpp = oppIdx === -1 ? redHits : hits.slice(0, oppIdx).filter((h) => h.id === 2 || h.id === 3).map((h) => h.id);
      const bothReds = (redsBeforeOpp.includes(2) && redsBeforeOpp.includes(3));
      if (bothReds) { score = 1; }
      else if (oppIdx !== -1) { foul = true; score = -1; }
      if (score > 0) { this.scores[me] += 1; message = '4구 성공! +1'; }
      else if (foul) { this.scores[me] = Math.max(-5, this.scores[me] - 1); message = '상대 공 먼저 접촉 — 파울 -1'; this._switchTurn(); }
      else { message = '실패 — 턴 넘김'; this._switchTurn(); }
    }
    // if the cue ball left the table (never happens on carom), clamp
    this.state = 'aim';
    return { score, foul, turnChanged: this.turn !== me, gameOver: false, winner: -1, message, cueRespawn: false, ballInHand: false, potted: [] };
  }

  /** Human-readable HUD state */
  hud() {
    const names = [this.pname(0), this.pname(1)];
    if (this.mode === '8ball') {
      const g = this.groups.map((x) => x === 'solid' ? '솔리드' : x === 'stripe' ? '스트라이프' : '미정');
      return { players: [names[0], names[1]], scores: g, turn: this.turn, turnName: names[this.turn], extra: this.phase === 'onEight' ? '8번을 포켓해야 승리!' : (this.openTable ? '오픈 테이블' : '') };
    }
    if (this.mode === '9ball') return { players: [names[0], names[1]], scores: ['', ''], turn: this.turn, turnName: names[this.turn], extra: '' };
    if (this.mode === 'practice') return { players: ['연습'], scores: [''], turn: 0, turnName: '연습', extra: '자유롭게 쳐 보세요' };
    return { players: [names[0], names[1]], scores: [String(this.scores[0]), String(this.scores[1])], turn: this.turn, turnName: names[this.turn], extra: this.mode === '3cushion' ? '3쿠션 이상 후 양 적구 맞추기' : '두 빨간 공 모두 맞추기' };
  }
}

/* ============================ AI ============================ */

/** Simple segment-circle clearance test (ball obstacles). */
function pathClear(ax, az, bx, bz, balls, ignoreIds, r) {
  const dx = bx - ax, dz = bz - az; const L2 = dx * dx + dz * dz || 1e-9;
  for (const b of balls) {
    if (!b.active || ignoreIds.includes(b.id)) continue;
    let t = ((b.x - ax) * dx + (b.z - az) * dz) / L2;
    t = Math.max(0, Math.min(1, t));
    const px = ax + dx * t, pz = az + dz * t;
    if (Math.hypot(b.x - px, b.z - pz) < 2 * r - 0.002) return false;
  }
  return true;
}

function runSim(table, snapshot, shot, opts = {}) {
  const sim = new PoolPhysics(table);
  sim.balls = snapshot.map((b) => ({ ...b }));
  const cue = sim.getBall(shot.cueId ?? 0);
  if (!cue || !cue.active) return null;
  sim.strike(cue.id, Math.cos(shot.angle), Math.sin(shot.angle), shot.power, shot.side ?? 0, shot.vert ?? 0.35);
  const ev = { hits: [], cushions: [], pockets: [], ballsHit: [] };
  const maxT = opts.maxT ?? 5.0;
  const dt = 1 / 120;
  const res = { firstHit: null, potted: [], cushionAtSecond: 0, cushions: 0, hitOrder: [], path: [] };
  for (let t = 0; t < maxT; t += dt) {
    sim.step(dt, ev);
    for (const h of ev.hits) {
      if (res.firstHit === null && (h.a === cue.id || h.b === cue.id)) res.firstHit = h.a === cue.id ? h.b : h.a;
      if (h.a === cue.id || h.b === cue.id) res.hitOrder.push({ id: h.a === cue.id ? h.b : h.a, cushionsBefore: res.cushions });
    }
    for (const c of ev.cushions) if (c.id === cue.id) res.cushions++;
    for (const p of ev.pockets) res.potted.push(p.id);
    if (!sim.moving() && t > 0.4) break;
  }
  res.sim = sim;
  return res;
}

/** Choose a shot for the AI (or hint). Returns {angle, power, side, vert}. */
export function chooseAIShot(rules, physics, table) {
  const snap = physics.snapshot();
  const level = rules.aiLevel;
  const noise = level === 'easy' ? 0.045 : level === 'hard' ? 0.006 : 0.02;
  const mode = rules.mode;
  if (mode === '3cushion' || mode === '4ball') return chooseCaromShot(rules, physics, table, snap, noise);
  return choosePocketShot(rules, physics, table, snap, noise, level);
}

function choosePocketShot(rules, physics, table, snap, noise, level) {
  const r = table.r;
  const cue = snap.find((b) => b.id === 0 && b.active);
  if (!cue) return { angle: 0, power: 2, side: 0, vert: 0.35 };
  const cueId = 0;
  // legal targets
  let targets = snap.filter((b) => b.active && b.id > 0);
  if (rules.mode === '8ball') {
    const g = rules.groups[rules.turn];
    if (rules.phase === 'onEight') targets = targets.filter((b) => b.id === 8);
    else if (!rules.openTable && g) targets = targets.filter((b) => (g === 'solid' ? isSolid(b.id) : isStripe(b.id)));
    else targets = targets.filter((b) => b.id !== 8);
  } else if (rules.mode === '9ball') {
    const lo = targets.reduce((m, b) => (m === null || b.id < m ? b.id : m), null);
    targets = targets.filter((b) => b.id === lo);
  }
  if (!targets.length) return { angle: Math.random() * Math.PI * 2, power: 2.5, side: 0, vert: 0.3 };
  const pockets = table.pockets.map((p) => ({ x: p.x, z: p.z }));
  const cands = [];
  for (const t of targets) {
    for (const pk of pockets) {
      const pdx = pk.x - t.x, pdz = pk.z - t.z; const pd = Math.hypot(pdx, pdz) || 1;
      const ux = pdx / pd, uz = pdz / pd;
      const gx = t.x - ux * 2 * r, gz = t.z - uz * 2 * r;
      const cdx = gx - cue.x, cdz = gz - cue.z; const cd = Math.hypot(cdx, cdz) || 1;
      const vx = cdx / cd, vz = cdz / cd;
      const cutCos = vx * ux + vz * uz;
      if (cutCos < 0.25) continue; // too thin a cut
      if (!pathClear(cue.x, cue.z, gx, gz, snap, [cue.id, t.id], r)) continue;
      if (!pathClear(t.x, t.z, pk.x, pk.z, snap, [t.id], r)) continue;
      const score = cutCos * 2 - cd * 0.25 - pd * 0.15;
      const power = Math.min(7.2, Math.max(1.6, 1.3 + cd * 0.75 + pd * 0.55 + (1 - cutCos) * 2.2));
      cands.push({ angle: Math.atan2(vz, vx), power, score, target: t.id });
    }
  }
  cands.sort((a, b) => b.score - a.score);
  const pool = level === 'easy' ? cands.slice(0, Math.min(4, cands.length)) : cands.slice(0, Math.min(2, cands.length));
  let pick = null;
  if (pool.length) {
    pick = pool[Math.floor(Math.random() * pool.length)];
    // refine against the real physics sim
    if (level !== 'easy') {
      let best = null;
      for (const da of [0, 0.008, -0.008, 0.018, -0.018, 0.03, -0.03]) {
        const shot = { angle: pick.angle + da, power: pick.power, side: 0, vert: 0.42 };
        const res = runSim(table, snap, shot, { maxT: 4.5 });
        if (res && res.potted.includes(pick.target) && (res.potted.includes(0) === false)) { best = shot; break; }
      }
      pick = best || pick;
    }
  } else {
    // safety: hit nearest legal ball softly
    let best = null;
    for (const t of targets) {
      const dx = t.x - cue.x, dz = t.z - cue.z; const d = Math.hypot(dx, dz);
      if (!best || d < best.d) best = { t, d, angle: Math.atan2(dz, dx) };
    }
    pick = { angle: best.angle, power: Math.min(4.5, 1.4 + best.d * 0.8), target: best.t.id };
  }
  return { angle: pick.angle + (Math.random() * 2 - 1) * noise, power: pick.power, side: 0, vert: 0.42 };
}

function chooseCaromShot(rules, physics, table, snap, noise) {
  const cueId = rules.activeCueId();
  let best = null;
  const angles = 24, powers = [2.2, 3.0, 3.8];
  for (let ai = 0; ai < angles; ai++) {
    const angle = (ai / angles) * Math.PI * 2;
    for (const power of powers) {
      for (const vert of [0.45]) {
        const shot = { cueId, angle, power, side: 0, vert };
        const res = runSim(table, snap, shot, { maxT: 3.2 });
        if (!res) continue;
        let sc = 0;
        const ids = res.hitOrder.map((h) => h.id);
        if (rules.mode === '3cushion') {
          const hasRed = ids.includes(2);
          const hasOpp = ids.includes(cueId === 0 ? 1 : 0);
          const secondIdx = ids.length >= 2 ? 1 : -1;
          if (hasRed && hasOpp && secondIdx >= 0 && res.hitOrder[secondIdx].cushionsBefore >= 3) sc = 100;
          else sc = res.hitOrder.length * 2 + res.cushions * 0.5;
          // avoid pocketing... n/a
        } else {
          const oppIdx = res.hitOrder.findIndex((h) => h.id === (cueId === 0 ? 1 : 0));
          const redsBefore = (oppIdx === -1 ? res.hitOrder : res.hitOrder.slice(0, oppIdx)).filter((h) => h.id === 2 || h.id === 3).map((h) => h.id);
          const both = redsBefore.includes(2) && redsBefore.includes(3);
          if (both) sc = 100;
          else if (oppIdx !== -1) sc = -50;
          else sc = res.hitOrder.filter((h) => h.id === 2 || h.id === 3).length * 3;
        }
        sc += Math.random() * 0.01;
        if (!best || sc > best.sc) best = { sc, shot };
      }
    }
  }
  const shot = best ? { ...best.shot } : { cueId, angle: 0, power: 2.5, side: 0, vert: 0.4 };
  shot.angle += (Math.random() * 2 - 1) * noise * 6;
  return shot;
}
