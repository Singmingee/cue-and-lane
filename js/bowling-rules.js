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

export class BowlingRules {
  constructor(mode, opts = {}) {
    this.mode = mode; // 'classic' | 'spare'
    this.players = opts.players ?? 1;
    this.aiLevel = opts.aiLevel ?? 'medium';
    this.solo = !!opts.solo;
    this.turn = 0;
    this.frame = 0; // 0..9
    this.ballInFrame = 0;
    // rolls[player][frame] = [pin1, pin2, pin3?]
    this.rolls = Array.from({ length: this.players }, () => Array.from({ length: 10 }, () => []));
    this.done = false;
    this.winner = -1;
    // spare challenge
    this.stage = 0;
    this.stageBalls = 0;
    this.stageCleared = false;
    this.stageResults = []; // true/false per stage
    this.stagePinsLeft = SPARE_STAGES[0].pins.slice();
  }

  isAI(player = this.turn) { return !this.solo && this.mode === 'classic' && this.players === 1 && player === 1; }

  playerName(p = this.turn) {
    if (this.mode === 'spare') return '스페어 챌린지';
    return p === 0 ? '플레이어' : (this.players === 1 ? 'AI' : '플레이어 2');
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
    // alternate players per frame (classic league style)
    if (this.players === 2) {
      if (this.turn === 0) { this.turn = 1; }
      else { this.turn = 0; this.frame++; }
    } else {
      this.frame++;
    }
    if (this.frame >= 10) {
      this.done = true;
      const t = this.totals();
      this.winner = t[0] === t[1] ? -1 : (t[0] > t[1] ? 0 : 1);
      res.gameOver = true;
    }
  }

  _msg(res) {
    if (res.strike) return '🦃 STRIKE!';
    if (res.spare) return '✨ SPARE!';
    if (res.gutter) return '😢 GUTTER...';
    return res.pins > 0 ? `${res.pins}핀!` : '';
  }

  _recordSpare(pins, info) {
    const res = { pins, strike: pins === 10, spare: false, gutter: pins === 0, split: false, frameOver: false, gameOver: false, event: '', message: '' };
    this.stageBalls++;
    // compute remaining after this roll from info.standingAfter
    const left = (info.standingAfter || []).slice();
    this.stagePinsLeft = left;
    if (left.length === 0) {
      res.spare = true; res.event = 'spare'; res.frameOver = true; res.message = '✨ 스페어 성공!';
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
    return this.rolls.map((r) => { const s = BowlingRules.frameScores(r); const last = [...s].reverse().find((x) => x !== null); return last ?? 0; });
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
