/*
 * CUE & LANE v1.2 — pool rule engines with the FULL official rule sets:
 *   · 8-Ball   (WPA): legal break (4 balls to cushions or a ball pocketed), open table + group assignment,
 *                     called pocket on the 8 (wrong pocket / early / scratch = loss), break foul →
 *                     ball-in-hand behind the head string (kitchen), any other foul → ball-in-hand anywhere,
 *                     no-rail-after-contact foul.
 *   · 9-Ball   (WPA): lowest ball first, 9 by combination wins, push out option after a legal break,
 *                     three consecutive fouls = loss of game, 9 on the break is spotted.
 *   · 3-Cushion (UMB/KBF): ≥3 cushions before the 2nd object ball contact, alternating innings,
 *                     target score selectable (10 / 15 / 20 / 30).
 *   · 4-Ball   (KBF): both reds hit +1, opponent cue first / miss = -1, target score (100 / 150 / 200).
 * Rules only see the PoolPhysics state and its event stream, so they run in Node for tests.
 */
import { PoolPhysics } from './pool-physics.js?v=1.9.5';

export const POOL_MODES = {
  '8ball': { name: '8볼', sub: '8-Ball', kind: 'pocket' },
  '9ball': { name: '9볼', sub: '9-Ball', kind: 'pocket' },
  '3cushion': { name: '3쿠션', sub: '3-Cushion Carom', kind: 'carom' },
  '4ball': { name: '4구', sub: '4-Ball', kind: 'carom' },
  'practice': { name: '프리 연습', sub: 'Practice', kind: 'pocket' },
};

export const CAROM_TARGETS = { '3cushion': [10, 15, 20, 30], '4ball': [100, 150, 200] };
// pocket index order from makePocketTable(): 0 (-x,-z) 1 (-x,+z) 2 (+x,-z) 3 (+x,+z) 4 side -x 5 side +x
export const POCKET_LABELS = ['좌상단', '좌하단', '우상단', '우하단', '좌중', '우중'];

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
    this.ballInHandKitchen = false; // break foul → behind the head string only
    this.breakDone = false;
    this.shots = 0;
    this.state = 'aim'; // aim | rolling | over
    this.lastShot = null;
    // ---- v1.2 official rules state
    this.target = this.mode === '3cushion' ? (opts.target || 15) : this.mode === '4ball' ? (opts.target || 100) : 0;
    this.maxInnings = this.mode === '3cushion' ? (opts.maxInnings || this.target) : 0;
    this.innings = [0, 0];
    this.foulStreak = [0, 0];          // 9-ball: consecutive fouls per player (3 = loss)
    this.potCount = [0, 0];            // v1.6: object balls potted (pool) / scoring shots (carom) per player
    this.potStreak = [0, 0];           // v1.6: consecutive scoring shots per player
    this.bestPotStreak = 0;            // v1.6: best consecutive scoring streak in this game
    this.calledPocket = null;          // 8-ball: pocket index called for the 8
    this.shotCall = null;              // the call that was live when the current shot was taken
    this.pushOutAvailable = false;     // 9-ball: the player at the table may call a push out
    this.pushOutPending = false;       // push out has been called for the next shot
    this.shotPushOut = false;
    this.tracker = null;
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
      ballInHandKitchen: this.ballInHandKitchen,
      breakDone: this.breakDone, shots: this.shots, state: this.state,
      target: this.target, maxInnings: this.maxInnings,
      innings: [this.innings[0], this.innings[1]], foulStreak: [this.foulStreak[0], this.foulStreak[1]],
      potCount: [this.potCount[0], this.potCount[1]], potStreak: [this.potStreak[0], this.potStreak[1]], bestPotStreak: this.bestPotStreak,
      pushOutAvailable: this.pushOutAvailable, pushOutPending: this.pushOutPending,
      calledPocket: this.calledPocket,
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
    this.ballInHandKitchen = !!s.ballInHandKitchen;
    this.breakDone = !!s.breakDone;
    this.shots = s.shots | 0;
    this.state = s.state || 'aim';
    if (s.target) this.target = s.target;
    if (s.maxInnings) this.maxInnings = s.maxInnings;
    this.innings = s.innings ? [s.innings[0] | 0, s.innings[1] | 0] : this.innings;
    this.foulStreak = s.foulStreak ? [s.foulStreak[0] | 0, s.foulStreak[1] | 0] : this.foulStreak;
    if (s.potCount) this.potCount = [s.potCount[0] | 0, s.potCount[1] | 0];
    if (s.potStreak) this.potStreak = [s.potStreak[0] | 0, s.potStreak[1] | 0];
    if (s.bestPotStreak !== undefined) this.bestPotStreak = s.bestPotStreak | 0;
    this.pushOutAvailable = !!s.pushOutAvailable;
    this.pushOutPending = !!s.pushOutPending;
    this.calledPocket = s.calledPocket ?? null;
  }

  /** Setup ball positions & return ball descriptors for the renderer. */
  setup(physics, table) {
    physics.balls = [];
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

  /** 8-ball: call the pocket for the 8 (index into table.pockets). */
  callPocket(pi) {
    if (this.mode !== '8ball' || this.phase !== 'onEight') return false;
    this.calledPocket = pi;
    this.message = `${POCKET_LABELS[pi] || '포켓'} 콜!`;
    return true;
  }

  /** 9-ball: call a push out for the next shot (only on the first shot after a legal break). */
  callPushOut() {
    if (this.mode !== '9ball' || !this.pushOutAvailable) return false;
    this.pushOutPending = true;
    this.message = 'PUSH OUT 콜 — 다음 샷은 자유롭게 밀어놓습니다';
    return true;
  }
  cancelPushOut() { this.pushOutPending = false; this.message = ''; }

  beginShot(physics) {
    this.tracker = {
      firstHit: null, potted: [], cushionCount: 0, cueHitObjects: [], events: [],
      cushionsAfterFirst: 0, cushionBalls: {}, lowest: physics ? this._lowestBall(physics) : null,
    };
    this.shots++;
    this.shotCall = this.calledPocket;
    this.calledPocket = null;
    this.shotPushOut = this.pushOutPending;
    this.pushOutPending = false;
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
    for (const c of ev.cushions) {
      if (c.id === cueId) tr.cushionCount++;
      if (tr.firstHit !== null) tr.cushionsAfterFirst++;
      if (c.id !== 0) tr.cushionBalls[c.id] = true;
    }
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
    const tr = this.tracker || { firstHit: null, potted: [], cushionCount: 0, cueHitObjects: [], cushionsAfterFirst: 0, cushionBalls: {}, lowest: null };
    const shooter = this.turn;
    let r;
    if (this.mode === '8ball' || this.mode === '9ball') r = this._endPocketGame(physics, table, tr);
    else if (this.mode === 'practice') r = this._endPractice(physics, table, tr);
    else r = this._endCarom(physics, table, tr);
    // v1.6 battle-pass stats: object balls potted (or carom points) + consecutive scoring streak
    let gained = 0;
    if (this.mode === '8ball' || this.mode === '9ball' || this.mode === 'practice') {
      const ids = (r.potted || tr.potted || []).map((q) => q.id).filter((id) => id !== 0);
      gained = new Set(ids.filter((id) => id !== 8 || (this.mode !== 'practice'))).size;
      if (this.mode === 'practice') gained = new Set(ids).size;
    } else if (r.score > 0) gained = r.score;
    if (gained > 0) { this.potCount[shooter] += gained; this.potStreak[shooter]++; if (this.potStreak[shooter] > this.bestPotStreak) this.bestPotStreak = this.potStreak[shooter]; }
    else this.potStreak[shooter] = 0;
    r.gained = gained;
    this.shotCall = null;   // the call is consumed once the shot has been judged
    this.shotPushOut = false;
    return r;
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

  _spotBall(physics, id, table) {
    const b = physics.getBall(id);
    if (!b) return;
    b.active = true; b.pocketed = false; b.vx = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0;
    b.x = 0; b.z = -table.hz / 2;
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
    let ballInHand = false, kitchen = false;
    const isPushOut = is9 && !!this.shotPushOut;
    const out = (extra = {}) => ({
      score: 0, foul, foulReason, turnChanged: false, gameOver, winner, message,
      cueRespawn: cuePotted, ballInHand, ballInHandKitchen: kitchen, potted: tr.potted,
      pushOut: isPushOut, ...extra,
    });

    /* ---------------- the break ---------------- */
    if (!this.breakDone) {
      const cushBalls = Object.keys(tr.cushionBalls || {}).length;
      const legalBreak = firstHit !== null && (cushBalls >= 4 || objectPotted.length > 0) && !cuePotted;
      if (is8) {
        // 8 on the break → spotted, breaker continues (never a loss)
        if (pottedIds.includes(8)) {
          this._spotBall(physics, 8, table);
          message = '8번 온 브레이크 — 리스폿';
        }
        if (!legalBreak) {
          foul = true;
          foulReason = cuePotted ? '브레이크 스크래치' : `브레이크 4쿠션 미달(${cushBalls}쿠션)`;
          this.breakDone = true;
          this.phase = 'open';
          this._switchTurn();
          ballInHand = true; kitchen = true; this.ballInHandKitchen = true;
          message = `${foulReason} — ${this.pname(this.turn)} 키친 볼인핸드`;
          this.state = 'aim';
          return out({ turnChanged: true });
        }
        // legal break: table stays open, groups are NOT assigned on the break
        this.breakDone = true;
        this.phase = 'open';
        this.openTable = true;
        continueTurn = objectPotted.filter((id) => id !== 8).length > 0;
        if (!continueTurn) this._switchTurn();
        this.state = 'aim';
        if (!message) message = continueTurn ? '브레이크 성공 — 계속 칩니다' : '브레이크 — 오픈 테이블';
        return out({ turnChanged: !continueTurn });
      }
      // ---- 9-ball break
      if (pottedIds.includes(9)) {
        this._spotBall(physics, 9, table);
        message = '9번 온 브레이크 — 리스폿';
      }
      if (!legalBreak) {
        foul = true;
        foulReason = cuePotted ? '브레이크 스크래치' : (firstHit !== 1 ? '1번 미접촉 브레이크' : `브레이크 4구 미달(${cushBalls}구)`);
        this.breakDone = true;
        this.foulStreak[me]++;
        this._switchTurn();
        ballInHand = true; kitchen = true; this.ballInHandKitchen = true;
        message = `${foulReason} — ${this.pname(this.turn)} 키친 볼인핸드`;
        this.state = 'aim';
        return out({ turnChanged: true });
      }
      this.breakDone = true;
      this.foulStreak[me] = 0;
      // the player at the table after a legal break may call a push out
      this.pushOutAvailable = true;
      continueTurn = objectPotted.filter((id) => id !== 9).length > 0;
      if (!continueTurn) this._switchTurn();
      this.state = 'aim';
      this.message = '브레이크 성공' + (continueTurn ? ' — 계속 칩니다' : ' — 푸시 아웃 가능');
      message = this.message;
      return out({ turnChanged: !continueTurn });
    }

    this.ballInHandKitchen = false;

    /* ---------------- 9-ball push out ---------------- */
    if (isPushOut) {
      if (cuePotted) {
        foul = true; foulReason = '푸시아웃 스크래치';
        this.foulStreak[me]++;
        this._switchTurn();
        ballInHand = true;
        message = `${foulReason} — ${this.pname(this.turn)} 볼인핸드`;
        if (this.foulStreak[me] >= 3) { gameOver = true; winner = 1 - me; this.phase = 'over'; message = `${this.pname(me)} 3연속 파울 — ${this.pname(winner)} 승리`; }
        this.state = 'aim';
        return out({ turnChanged: true });
      }
      // no contact / no rail is legal on a push out; 9 potted is spotted (not a win)
      if (pottedIds.includes(9)) { this._spotBall(physics, 9, table); message = '9번 리스폿'; }
      this.foulStreak[me] = 0;
      this._switchTurn();
      this.state = 'aim';
      message = `PUSH OUT 완료 — ${this.pname(this.turn)} 차례${message ? ' · ' + message : ''}`;
      return out({ turnChanged: true });
    }

    /* ---------------- legal first contact ---------------- */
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
      const lowest = tr.lowest !== null && tr.lowest !== undefined ? tr.lowest : this._lowestBall(physics);
      legalFirst = lowest === null || firstHit === lowest;
      if (!legalFirst) foulReason = `먼저 ${lowest}번을 맞춰야 함`;
    }
    if (!legalFirst) foul = true;
    // WPA: after contact at least one ball must reach a cushion or a ball must be pocketed
    if (!foul && tr.cushionsAfterFirst === 0 && objectPotted.length === 0) { foul = true; foulReason = '쿠션 미터치'; }
    if (cuePotted) { foul = true; foulReason = '스크래치'; }

    /* ---------------- 8-ball: the 8 ball ---------------- */
    if (is8 && pottedIds.includes(8)) {
      const p8 = tr.potted.find((p) => p.id === 8);
      const calledRight = this.shotCall !== null && this.shotCall === p8.pocket;
      const legalWin = onEight && !foul && !cuePotted && calledRight;
      gameOver = true; winner = legalWin ? me : 1 - me;
      this.phase = 'over';
      if (legalWin) message = `${this.pname(me)} — ${POCKET_LABELS[p8.pocket] || ''} 8번 콜포켓 성공! 승리`;
      else if (onEight && !calledRight) message = `콜하지 않은 포켓에 8번 — ${this.pname(1 - me)} 승리`;
      else message = `${this.pname(me)} 8번 조기 포켓 — ${this.pname(1 - me)} 승리`;
      this.state = 'aim';
      return out({ foul, turnChanged: false });
    }

    /* ---------------- 9-ball: the 9 ball ---------------- */
    if (is9 && pottedIds.includes(9)) {
      if (foul) {
        this._spotBall(physics, 9, table);
        this.foulStreak[me]++;
        this._switchTurn(); ballInHand = true;
        message = `파울 — 9번 리스폿, ${this.pname(this.turn)} 볼인핸드`;
        if (this.foulStreak[me] >= 3) { gameOver = true; winner = 1 - me; this.phase = 'over'; message = `${this.pname(me)} 3연속 파울 — ${this.pname(winner)} 승리`; }
        this.state = 'aim';
        return out({ turnChanged: true });
      }
      gameOver = true; winner = me; this.phase = 'over';
      this.foulStreak[me] = 0;
      message = `${this.pname(me)} — 9번 포켓! 승리`;
      this.state = 'aim';
      return out({ turnChanged: false });
    }

    /* ---------------- fouls & turn ---------------- */
    if (foul) {
      if (is9) {
        this.foulStreak[me]++;
        if (this.foulStreak[me] >= 3) {
          gameOver = true; winner = 1 - me; this.phase = 'over';
          message = `${this.pname(me)} 3연속 파울 — ${this.pname(winner)} 승리`;
          this.state = 'aim';
          return out({ turnChanged: false });
        }
      }
      this._switchTurn();
      ballInHand = true; this.ballInHandKitchen = false;
      message = `${foulReason || '파울'} — ${this.pname(this.turn)} 볼인핸드` + (is9 && this.foulStreak[me] ? ` · 연속 파울 ${this.foulStreak[me]}/3` : '');
    } else if (is8) {
      // open-table group assignment (first legally pocketed ball decides the group)
      const nonEight = objectPotted.filter((id) => id !== 8);
      if (this.openTable && nonEight.length) {
        const firstIdx = nonEight[0];
        const g = isSolid(firstIdx) ? 'solid' : 'stripe';
        this.groups[me] = g;
        this.groups[1 - me] = g === 'solid' ? 'stripe' : 'solid';
        this.openTable = false;
        this.phase = 'assigned';
        message = `${this.pname(me)} → ${g === 'solid' ? '솔리드 1~7' : '스트라이프 9~15'}`;
      }
      const myGroup = this.groups[me];
      const ownPotted = nonEight.filter((id) => (myGroup ? (myGroup === 'solid' ? isSolid(id) : isStripe(id)) : true));
      continueTurn = ownPotted.length > 0;
      // check remaining balls → onEight
      if (!this.openTable && myGroup) {
        const left = physics.balls.filter((b) => b.active && (myGroup === 'solid' ? isSolid(b.id) : isStripe(b.id)));
        if (left.length === 0) { this.phase = 'onEight'; this.calledPocket = null; }
      }
      if (continueTurn) message = message ? message + ' · 계속!' : '좋아요! 계속 칩니다';
      else { this._switchTurn(); }
    } else if (is9) {
      this.foulStreak[me] = 0;
      continueTurn = objectPotted.length > 0;
      if (continueTurn) message = '포켓! 계속!';
      else this._switchTurn();
    }
    this.state = 'aim';
    return out({ turnChanged: !continueTurn });
  }

  _lowestBall(physics) {
    let lo = null;
    for (const b of physics.balls) if (b.active && b.id > 0 && (lo === null || b.id < lo)) lo = b.id;
    return lo;
  }

  _endCarom(physics, table, tr) {
    const me = this.turn;
    const cueId = this.activeCueId();
    const hits = tr.cueHitObjects || [];
    let score = 0, foul = false, message = '';
    let gameOver = false, winner = -1;
    if (this.mode === '3cushion') {
      const oppId = cueId === 0 ? 1 : 0;
      const redIdx = hits.findIndex((h) => h.id === 2);
      const oppIdx = hits.findIndex((h) => h.id === oppId);
      const valid = redIdx >= 0 && oppIdx >= 0;
      const secondIdx = valid ? Math.max(redIdx, oppIdx) : -1;
      const cushionAtSecond = valid ? hits[secondIdx].cushionsBefore : 0;
      if (valid && cushionAtSecond >= 3) { score = 1; message = '3쿠션 성공! +1'; }
      else if (!valid) message = `두 적구 모두 맞히지 못함 — ${tr.cushionCount}쿠션`;
      else message = `쿠션 ${cushionAtSecond}/3 — 실패`;
      if (score) this.scores[me] += 1;
      this.innings[me] += 1;
      // UMB: one shot per inning — the turn always changes unless the game is won
      if (this.scores[me] >= this.target) {
        gameOver = true; winner = me;
        message = `${this.pname(me)} ${this.scores[me]}점 — 목표 ${this.target}점 달성! 승리`;
      } else if (this.innings[0] >= this.maxInnings && this.innings[1] >= this.maxInnings) {
        // match innings limit reached → higher score wins
        gameOver = true;
        winner = this.scores[0] === this.scores[1] ? -1 : (this.scores[0] > this.scores[1] ? 0 : 1);
        message = `이닝 종료 — ${this.scores[0]} : ${this.scores[1]}` + (winner === -1 ? ' 무승부' : ` · ${this.pname(winner)} 승리`);
      } else {
        this._switchTurn();
      }
    } else {
      // ---- KBF 4-ball: both reds +1; opponent cue first / miss = -1
      const oppId = cueId === 0 ? 1 : 0;
      const oppIdx = hits.findIndex((h) => h.id === oppId);
      const redSeq = (oppIdx === -1 ? hits : hits.slice(0, oppIdx)).filter((h) => h.id === 2 || h.id === 3).map((h) => h.id);
      const bothReds = redSeq.includes(2) && redSeq.includes(3);
      if (bothReds) {
        score = 1; this.scores[me] += 1; message = '4구 성공! +1';
      } else if (oppIdx !== -1) {
        foul = true; score = -1; this.scores[me] -= 1; message = '상대 수구 먼저 접촉 — 파울 -1';
      } else if (hits.length === 0) {
        foul = true; score = -1; this.scores[me] -= 1; message = '헛치기 — 파울 -1';
      } else {
        message = '한 개만 맞힘 — 턴 넘김';
      }
      this.innings[me] += 1;
      if (this.scores[me] >= this.target) {
        gameOver = true; winner = me;
        message = `${this.pname(me)} ${this.scores[me]}점 — 목표 ${this.target}점 달성! 승리`;
      } else if (score > 0) {
        // a scorer keeps shooting (KBF 4-ball 연속 타격)
      } else {
        this._switchTurn();
      }
    }
    this.state = 'aim';
    return { score, foul, turnChanged: this.turn !== me, gameOver, winner, message, cueRespawn: false, ballInHand: false, potted: [] };
  }

  /** Human-readable HUD state */
  hud() {
    const names = [this.pname(0), this.pname(1)];
    if (this.mode === '8ball') {
      const g = this.groups.map((x) => x === 'solid' ? '솔리드' : x === 'stripe' ? '스트라이프' : '미정');
      let extra = this.openTable ? '오픈 테이블' : '';
      if (this.phase === 'onEight') {
        const live = (this.calledPocket !== null && this.calledPocket !== undefined) ? this.calledPocket : this.shotCall;
        extra = live !== null && live !== undefined ? `8번 콜: ${POCKET_LABELS[live]}` : '8번 콜포켓을 선택하세요';
      }
      return { players: [names[0], names[1]], scores: g, turn: this.turn, turnName: names[this.turn], extra };
    }
    if (this.mode === '9ball') {
      let extra = '';
      if (this.pushOutPending) extra = 'PUSH OUT 준비됨';
      else if (this.pushOutAvailable) extra = 'PUSH OUT 가능 (브레이크 후 첫 샷)';
      else if (this.foulStreak[this.turn] > 0) extra = `연속 파울 ${this.foulStreak[this.turn]}/3`;
      return { players: [names[0], names[1]], scores: ['', ''], turn: this.turn, turnName: names[this.turn], extra };
    }
    if (this.mode === 'practice') return { players: ['연습'], scores: [''], turn: 0, turnName: '연습', extra: '자유롭게 쳐 보세요' };
    if (this.mode === '3cushion') {
      return {
        players: [names[0], names[1]], scores: [String(this.scores[0]), String(this.scores[1])], turn: this.turn, turnName: names[this.turn],
        extra: `목표 ${this.target}점 · 이닝 ${this.innings[this.turn] + 1}/${this.maxInnings} · 3쿠션 이상 후 양 적구`,
      };
    }
    return {
      players: [names[0], names[1]], scores: [String(this.scores[0]), String(this.scores[1])], turn: this.turn, turnName: names[this.turn],
      extra: `목표 ${this.target}점 · 두 빨간 공 모두 맞추기 (+1) · 상대 수구/헛침 (-1)`,
    };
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

/** Choose a shot for the AI (or hint). Returns {angle, power, side, vert, callPocket?}. */
/** v1.6 — per-level aim error (radians added to the shot angle). master / grandmaster are boss-only. */
export const POOL_AI_NOISE = { easy: 0.050, medium: 0.022, hard: 0.0075, master: 0.0035, grandmaster: 0.0018 };
export const POOL_AI_LEVELS = Object.keys(POOL_AI_NOISE);
export function chooseAIShot(rules, physics, table) {
  const snap = physics.snapshot();
  const level = rules.aiLevel;
  const noise = POOL_AI_NOISE[level] !== undefined ? POOL_AI_NOISE[level] : POOL_AI_NOISE.medium;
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
  const pockets = table.pockets.map((p, i) => ({ x: p.x, z: p.z, i }));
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
      cands.push({ angle: Math.atan2(vz, vx), power, score, target: t.id, pocket: pk.i });
    }
  }
  cands.sort((a, b) => b.score - a.score);
  const elite = level === 'master' || level === 'grandmaster';
  const pool = level === 'easy' ? cands.slice(0, Math.min(4, cands.length))
    : elite ? cands.slice(0, 1) : cands.slice(0, Math.min(2, cands.length));
  let pick = null;
  if (pool.length) {
    pick = pool[Math.floor(Math.random() * pool.length)];
    // refine against the real physics sim (easy never refines → real misses; elite searches the tightest window)
    if (level !== 'easy') {
      const daList = elite ? [0, 0.003, -0.003, 0.007, -0.007, 0.014, -0.014, 0.024, -0.024, 0.04, -0.04] : [0, 0.008, -0.008, 0.018, -0.018, 0.03, -0.03];
      let best = null;
      for (const da of daList) {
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
    pick = { angle: best.angle, power: Math.min(4.5, 1.4 + best.d * 0.8), target: best.t.id, pocket: 0 };
  }
  const out = { angle: pick.angle + (Math.random() * 2 - 1) * noise, power: pick.power, side: 0, vert: 0.42 };
  if (rules.mode === '8ball' && rules.phase === 'onEight') out.callPocket = pick.pocket ?? 0;
  return out;
}

function chooseCaromShot(rules, physics, table, snap, noise) {
  const cueId = rules.activeCueId();
  let best = null;
  const angles = 24, powers = [3.0, 4.2, 5.6];
  for (let ai = 0; ai < angles; ai++) {
    const angle = (ai / angles) * Math.PI * 2;
    for (const power of powers) {
      for (const vert of [0.45]) {
        const shot = { cueId, angle, power, side: 0, vert };
        const res = runSim(table, snap, shot, { maxT: 3.6 });
        if (!res) continue;
        let sc = 0;
        const ids = res.hitOrder.map((h) => h.id);
        if (rules.mode === '3cushion') {
          const hasRed = ids.includes(2);
          const hasOpp = ids.includes(cueId === 0 ? 1 : 0);
          const secondIdx = ids.length >= 2 ? 1 : -1;
          if (hasRed && hasOpp && secondIdx >= 0 && res.hitOrder[secondIdx].cushionsBefore >= 3) sc = 100;
          else sc = res.hitOrder.length * 2 + res.cushions * 0.5;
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
  shot.power = Math.max(1.2, shot.power + (Math.random() * 2 - 1) * noise * 14);   // v1.6: power wobble scales with skill
  return shot;
}
