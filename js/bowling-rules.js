/*
 * CUE & LANE — bowling scoring (classic 10-frame for 1-2 players, spare challenge).
 */

export const SPARE_STAGES = [
  { name: '6-10 스플릿', pins: [6, 10] },
  { name: '3-10 스플릿', pins: [3, 10] },
  { name: '5-7 스플릿', pins: [5, 7] },
  { name: '4-7-10 스플릿', pins: [4, 7, 10] },
  { name: '7-10 스플릿', pins: [7, 10] },
];

/** Accepts RTDB round-tripped scorecards (empty arrays come back null / absent) and rebuilds [player][frame][roll]. */
function normalizeRolls(raw, players) {
  const out = Array.from({ length: players }, () => Array.from({ length: 10 }, () => []));
  if (!raw) return out;
  const rows = Array.isArray(raw) ? raw : (typeof raw === 'object' ? Object.keys(raw).map((k) => raw[k]) : []);
  for (let p = 0; p < players && p < rows.length; p++) {
    const row = rows[p]; if (!row) continue;
    const frames = Array.isArray(row) ? row : Object.keys(row).sort((a, b) => a - b).map((k) => row[k]);
    for (let f = 0; f < 10 && f < frames.length; f++) {
      const fr = frames[f]; if (!fr) continue;
      out[p][f] = Array.isArray(fr) ? fr.map((v) => v | 0) : Object.keys(fr).sort((a, b) => a - b).map((k) => fr[k] | 0);
    }
  }
  return out;
}

export class BowlingRules {
  constructor(mode, opts = {}) {
    this.mode = mode; // 'classic' | 'spare'
    this.players = opts.players ?? 1;
    this.aiLevel = opts.aiLevel ?? 'medium';
    this.solo = !!opts.solo;
    this.names = Array.isArray(opts.names) ? opts.names.slice() : null; // online: nicknames by slot
    this.multi = !!opts.multi;
    this.turn = 0;
    this.frame = 0; // 0..9
    this.ballInFrame = 0;
    // rolls[player][frame] = [pin1, pin2, pin3?]
    this.rolls = Array.from({ length: this.players }, () => Array.from({ length: 10 }, () => []));
    this.done = false;
    this.winner = -1;
    // v1.1: a classic session can be 1 / 2 / 3 / 5 games (each game = 10 frames, cumulative total + average)
    this.games = mode === 'classic' ? Math.max(1, Math.min(5, opts.games | 0 || 1)) : 1;
    this.gameIndex = 0;      // 0-based current game
    this.gameRolls = [];     // completed games: [ { rolls } ]
    // spare challenge
    this.stage = 0;
    this.stageBalls = 0;
    this.stageCleared = false;
    this.stageResults = []; // true/false per stage
    this.stagePinsLeft = SPARE_STAGES[0].pins.slice();
  }

  isAI(player = this.turn) { return !this.solo && !this.multi && this.mode === 'classic' && this.players === 1 && player === 1; }

  playerName(p = this.turn) {
    if (this.mode === 'spare') return '스페어 챌린지';
    if (this.names && this.names[p]) return this.names[p];
    return p === 0 ? '플레이어' : (this.players === 1 ? 'AI' : `플레이어 ${p + 1}`);
  }

  /** Authoritative state for online sync. */
  serialize() {
    return {
      mode: this.mode, turn: this.turn, frame: this.frame, ballInFrame: this.ballInFrame,
      rolls: JSON.parse(JSON.stringify(this.rolls)), done: this.done, winner: this.winner,
      games: this.games, gameIndex: this.gameIndex, gameRolls: JSON.parse(JSON.stringify(this.gameRolls)),
      stage: this.stage, stageBalls: this.stageBalls, stageCleared: this.stageCleared,
      stageResults: this.stageResults.slice(), stagePinsLeft: this.stagePinsLeft.slice(),
      remaining: this._remainingAfterFirstBall ? this._remainingAfterFirstBall.slice() : null,
    };
  }

  applyState(s) {
    if (!s) return;
    this.turn = s.turn | 0; this.frame = s.frame | 0; this.ballInFrame = s.ballInFrame | 0;
    this.rolls = normalizeRolls(s.rolls, this.players);
    this.done = !!s.done; this.winner = s.winner ?? -1;
    this.games = s.games || 1; this.gameIndex = s.gameIndex | 0;
    // Firebase drops empty arrays → normalize every archived game scorecard the same way
    this.gameRolls = [];
    const gr = s.gameRolls;
    const list = Array.isArray(gr) ? gr : (gr && typeof gr === 'object' ? Object.keys(gr).sort((a, b) => a - b).map((k) => gr[k]) : []);
    for (const g of list) { if (g) this.gameRolls.push({ rolls: normalizeRolls(g.rolls, this.players) }); }
    this.stage = s.stage | 0; this.stageBalls = s.stageBalls | 0; this.stageCleared = !!s.stageCleared;
    this.stageResults = (s.stageResults || []).slice();
    this.stagePinsLeft = (s.stagePinsLeft || []).slice();
    this._remainingAfterFirstBall = s.remaining ? s.remaining.slice() : undefined;
  }

  /** Total rolls recorded across all players (online shot sequence). */
  rollCount() {
    let n = 0;
    for (const p of this.rolls) for (const f of p) n += f.length;
    return n;
  }

  /** Which pin ids should be standing for the upcoming ball. */
  standingPins() {
    if (this.mode === 'spare') return this.stagePinsLeft.slice();
    if (this.ballInFrame === 0) return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const f = this.rolls[this.turn][this.frame];
    const first = f[0] ?? 10;
    if (first >= 10) return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]; // new frame after strike
    return this._remainingAfterFirstBall;
  }

  /** First-ball pin state for the 10th frame re-rack logic is handled in the scene via recordRoll. */
  /**
   * Record one roll (pins knocked this ball = count).
   * Returns { pins, strike, spare, gutter, split, frameOver, gameOver, event, message, nextStanding? }
   */
  recordRoll(pins, info = {}) {
    pins = Math.max(0, Math.min(10, pins | 0));
    if (this.mode === 'spare') return this._recordSpare(pins, info);
    const p = this.turn, f = this.frame;
    const rolls = this.rolls[p][f];
    rolls.push(pins);
    const res = { pins, strike: false, spare: false, gutter: false, split: !!info.split, frameOver: false, gameOver: false, event: '', message: '' };
    let frameOver = false;
    if (f < 9) {
      if (this.ballInFrame === 0) {
        if (pins === 10) { res.strike = true; res.event = 'strike'; frameOver = true; }
        else { if (pins === 0) res.gutter = true; this._remainingAfterFirstBall = (info.standingAfter || []).slice(); }
      } else {
        const total = (rolls[0] || 0) + pins;
        if (total >= 10) { res.spare = true; res.event = 'spare'; }
        else if (rolls[0] === 0 && pins === 0) res.gutter = true;
        frameOver = true;
      }
    } else {
      // 10th frame: up to 3 balls
      const r = rolls;
      const first = r[0] ?? 0;
      if (rolls.length === 1) {
        if (pins === 10) { res.strike = true; res.event = 'strike'; }
        else { if (pins === 0) res.gutter = true; }
        frameOver = false;
      } else if (rolls.length === 2) {
        const bonusEarned = first === 10 || (first + pins === 10);
        if (first !== 10 && first + pins === 10) { res.spare = true; res.event = 'spare'; }
        if (r[1] === 10 && first === 10) { res.strike = true; res.event = 'strike'; }
        if (first + (r[1] || 0) < 10 && first !== 10) frameOver = true; else frameOver = false;
        if (r[1] === 0 && r[0] === 10) res.gutter = true;
      } else {
        if (pins === 10) { res.strike = true; res.event = 'strike'; }
        else if ((r[1] === 10 ? 0 : (r[0] === 10 ? r[1] : 0)) + pins === 10 && r[1] !== 10 && r[0] === 10) { res.spare = true; res.event = 'spare'; }
        frameOver = true;
      }
    }
    res.frameOver = frameOver;
    if (frameOver) {
      this.ballInFrame = 0;
      this._advanceFrame(res);
    } else {
      this.ballInFrame++;
    }
    res.message = this._msg(res);
    return res;
  }

  _advanceFrame(res) {
    // rotate through every player each frame (league style): 2 players = alternate per frame, 3~4 players = round robin
    if (this.players > 1) {
      this.turn++;
      if (this.turn >= this.players) { this.turn = 0; this.frame++; }
    } else {
      this.frame++;
    }
    if (this.frame >= 10) {
      // finish this game → archive its scorecard
      this.gameRolls.push({ rolls: JSON.parse(JSON.stringify(this.rolls)) });
      if (this.gameIndex + 1 < this.games) {
        // next game starts automatically, cumulative totals keep counting
        this.gameIndex++;
        this.turn = 0; this.frame = 0; this.ballInFrame = 0;
        this.rolls = Array.from({ length: this.players }, () => Array.from({ length: 10 }, () => []));
        this._remainingAfterFirstBall = undefined;
        res.gameEnd = true;
        res.gameOver = false;
        res.message = `GAME ${this.gameIndex} 종료 — 다음 게임 시작`;
        return;
      }
      this.done = true;
      const t = this.totals();
      let best = -1, bestV = -Infinity, tie = false;
      for (let i = 0; i < t.length; i++) {
        if (t[i] > bestV) { bestV = t[i]; best = i; tie = false; }
        else if (t[i] === bestV) tie = true;
      }
      this.winner = tie ? -1 : best;
      res.gameOver = true;
      res.gameEnd = true;
    }
  }

  _msg(res) {
    if (res.strike) return 'STRIKE!';
    if (res.spare) return 'SPARE!';
    if (res.gutter) return 'GUTTER...';
    return res.pins > 0 ? `${res.pins}핀!` : '';
  }

  _recordSpare(pins, info) {
    const res = { pins, strike: pins === 10, spare: false, gutter: pins === 0, split: false, frameOver: false, gameOver: false, event: '', message: '' };
    this.stageBalls++;
    // compute remaining after this roll from info.standingAfter
    const left = (info.standingAfter || []).slice();
    this.stagePinsLeft = left;
    if (left.length === 0) {
      res.spare = true; res.event = 'spare'; res.frameOver = true; res.message = '스페어 성공!';
      this.stageResults.push(true);
      this._nextStage(res);
    } else if (this.stageBalls >= 2) {
      res.frameOver = true; res.message = '아쉽다! 다음 스테이지';
      this.stageResults.push(false);
      this._nextStage(res);
    } else {
      res.message = `${pins > 0 ? pins + '핀!' : '거터...'} 한 번 더!`;
    }
    return res;
  }

  _nextStage(res) {
    this.stage++;
    this.stageBalls = 0;
    if (this.stage >= SPARE_STAGES.length) {
      this.done = true; res.gameOver = true;
      const ok = this.stageResults.filter(Boolean).length;
      this.winner = 0; res.message = `챌린지 완료! ${ok}/5 스페어`;
      return;
    }
    this.stagePinsLeft = SPARE_STAGES[this.stage].pins.slice();
  }

  /** Standard ten-pin cumulative frame scores for a player. */
  static frameScores(rolls) {
    const flat = [];
    for (let f = 0; f < 10; f++) for (const r of rolls[f]) flat.push(r);
    const scores = [];
    let idx = 0, total = 0;
    for (let f = 0; f < 10; f++) {
      const fr = rolls[f];
      if (f < 9) {
        if (fr[0] === 10) {
          const b1 = flat[idx + 1], b2 = flat[idx + 2];
          if (b1 === undefined || b2 === undefined) { scores.push(null); } else { total += 10 + b1 + b2; scores.push(total); }
          idx += 1;
        } else if (fr.length >= 2 && fr[0] + fr[1] === 10) {
          const b1 = flat[idx + 2];
          if (b1 === undefined) scores.push(null); else { total += 10 + b1; scores.push(total); }
          idx += 2;
        } else if (fr.length >= 2) {
          total += fr[0] + fr[1]; scores.push(total); idx += 2;
        } else { scores.push(null); idx += fr.length; }
      } else {
        if (fr.length === 0) { scores.push(null); continue; }
        let sum = 0; for (const r of fr) sum += r;
        total += sum;
        scores.push(total);
        idx += fr.length;
      }
    }
    return scores;
  }

  totals() {
    // cumulative score across all games played so far (the running game included once, never twice)
    const lastOf = (rolls) => { const s = BowlingRules.frameScores(rolls); const v = [...s].reverse().find((x) => x !== null); return v ?? 0; };
    return this.rolls.map((r, pi) => {
      let sum = 0;
      for (const g of this.gameRolls) sum += lastOf(g.rolls[pi]);
      if (!this.done) sum += lastOf(r);   // the final game is already archived in gameRolls
      return sum;
    });
  }

  /** Score of the game currently being bowled. */
  gameTotals() {
    return this.rolls.map((r) => { const s = BowlingRules.frameScores(r); const last = [...s].reverse().find((x) => x !== null); return last ?? 0; });
  }

  /** Per-game final scores of finished games: [game][player]. */
  gameScores() {
    return this.gameRolls.map((g) => g.rolls.map((r) => { const s = BowlingRules.frameScores(r); const last = [...s].reverse().find((x) => x !== null); return last ?? 0; }));
  }

  /** Average per completed game (0 while the first game is running). */
  averages() {
    const t = this.totals(); const n = this.gameRolls.length;
    return t.map((v) => n > 0 ? Math.round(v / n) : 0);
  }

  currentTotals() {
    if (this.mode === 'spare') return [this.stageResults.filter(Boolean).length, 0];
    return this.totals();
  }

  /** Consecutive strikes ending with the current roll (for DOUBLE / TURKEY / ...) */
  strikeStreak(player = this.turn) {
    const flat = [];
    for (let f = 0; f < 10; f++) for (const r of this.rolls[player][f]) flat.push(r);
    let n = 0;
    for (let i = flat.length - 1; i >= 0; i--) { if (flat[i] === 10) n++; else break; }
    return n;
  }

  /** Detect split: head pin down, gap between remaining pins (for banner). */
  static isSplit(standingIds) {
    if (standingIds.includes(1)) return false;
    if (standingIds.length < 2) return false;
    const xs = standingIds.map((id) => pinX(id)).sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) if (xs[i] - xs[i - 1] > 0.2) return true;
    return false;
  }
}

/** pin id -> lateral x offset (metres) */
export function pinX(id) {
  const sp = 0.3048;
  return [0, 0, -sp / 2, sp / 2, -sp, 0, sp, -1.5 * sp, -sp / 2, sp / 2, 1.5 * sp][id];
}
