/*
 * CUE & LANE v1.2 — USBC ten-pin scoring.
 *  - classic 10-frame (1/2/3/5 games, exact bonus scoring, 10th frame up to 3 balls → 300)
 *  - spare challenge
 *  - TEAM LEAGUE: 2~4 teams × 1~4 members (individual score + team total & average + ranking)
 *  - official split detection (head pin down + non-adjacent standing pins)
 *  - foul delivery (counts 0, pins re-spotted)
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

/** pin id -> lateral x offset (metres) */
export function pinX(id) {
  const sp = 0.3048;
  return [0, 0, -sp / 2, sp / 2, -sp, 0, sp, -1.5 * sp, -sp / 2, sp / 2, 1.5 * sp][id];
}
/** pin id -> row index from the head pin (0..3) */
export function pinRow(id) {
  return [0, 0, 1, 1, 2, 2, 2, 3, 3, 3, 3][id];
}
const PIN_SP = 0.3048;
const ROW_DZ = PIN_SP * Math.sin(Math.PI / 3);
/** true when two pin spots are neighbours in the rack (12 in apart) */
function pinsAdjacent(a, b) {
  const d = Math.hypot(pinX(a) - pinX(b), (pinRow(a) - pinRow(b)) * ROW_DZ);
  return d < PIN_SP * 1.12;
}

export class BowlingRules {
  constructor(mode, opts = {}) {
    this.mode = mode; // 'classic' | 'spare'
    this.aiLevel = opts.aiLevel ?? 'medium';
    this.solo = !!opts.solo;
    this.multi = !!opts.multi;
    this.names = null;
    this.teamOf = null;       // per-player team index (team league)
    this.teamNames = null;
    this.teamCount = 1;
    this.isTeam = false;
    // ---- team league setup: opts.teams = [{ name, members:[...] }]  OR  opts.names + opts.teamOf + opts.teamNames
    if (Array.isArray(opts.teams) && opts.teams.length) {
      const names = []; const teamOf = []; const teamNames = [];
      opts.teams.forEach((t, ti) => {
        teamNames.push(t.name || String.fromCharCode(65 + ti));
        (t.members || []).forEach((m) => { names.push(m || `${teamNames[ti]}${teamOf.length + 1}`); teamOf.push(ti); });
      });
      this.names = names; this.teamOf = teamOf; this.teamNames = teamNames; this.teamCount = opts.teams.length;
      this.players = names.length;
      this.isTeam = true;
    } else if (Array.isArray(opts.teamOf) && opts.teamOf.length && Array.isArray(opts.names) && opts.names.length) {
      this.names = opts.names.slice();
      this.teamOf = opts.teamOf.slice();
      this.teamNames = (opts.teamNames || []).slice();
      this.players = this.names.length;
      this.teamCount = Math.max(1, this.teamNames.length || Math.max(...this.teamOf) + 1);
      while (this.teamNames.length < this.teamCount) this.teamNames.push(String.fromCharCode(65 + this.teamNames.length));
      this.isTeam = this.teamCount > 1;
    } else {
      this.players = opts.players ?? (Array.isArray(opts.names) ? opts.names.length : 1);
      if (Array.isArray(opts.names)) this.names = opts.names.slice();
    }
    // v1.5 FIX ("AI 난이도 선택해도 혼자 함"): the vs-AI flag is explicit. main.js passes ai:true with 2 roll rows
    // (player + AI); legacy callers with players:1 & no solo/multi/team still mean "vs AI".
    this.ai = opts.ai !== undefined ? !!opts.ai : (this.players === 1 && !this.solo && !this.multi && !this.isTeam);
    this.turn = 0;
    this.frame = 0; // 0..9
    this.ballInFrame = 0;
    // rolls[player][frame] = [pin1, pin2, pin3?]
    this.rolls = Array.from({ length: this.players }, () => Array.from({ length: 10 }, () => []));
    this.done = false;
    this.winner = -1;
    this.winnerTeam = -1;
    // classic session = 1 / 2 / 3 / 5 games (each game = 10 frames, cumulative total + average)
    this.games = mode === 'classic' ? Math.max(1, Math.min(5, opts.games | 0 || 1)) : 1;
    this.gameIndex = 0;      // 0-based current game
    this.gameRolls = [];     // completed games: [ { rolls } ]
    this.fouls = Array.from({ length: this.players }, () => 0);
    // spare challenge
    this.stage = 0;
    this.stageBalls = 0;
    this.stageCleared = false;
    this.stageResults = []; // true/false per stage
    this.stagePinsLeft = SPARE_STAGES[0].pins.slice();
  }

  isAI(player = this.turn) { return !this.solo && !this.multi && this.mode === 'classic' && !this.isTeam && !!this.ai && player === 1; }

  playerName(p = this.turn) {
    if (this.mode === 'spare') return '스페어 챌린지';
    if (this.names && this.names[p]) return this.names[p];
    return p === 0 ? '플레이어' : (this.players === 1 ? 'AI' : `플레이어 ${p + 1}`);
  }

  teamIndexOf(p) { return this.isTeam && this.teamOf ? this.teamOf[p] : -1; }
  teamName(t) { return (this.teamNames && this.teamNames[t]) || String.fromCharCode(65 + t); }
  teamMembers(t) {
    const out = [];
    if (!this.isTeam) return out;
    for (let p = 0; p < this.players; p++) if (this.teamOf[p] === t) out.push(p);
    return out;
  }

  /** Authoritative state for online sync. */
  serialize() {
    return {
      mode: this.mode, turn: this.turn, frame: this.frame, ballInFrame: this.ballInFrame,
      rolls: JSON.parse(JSON.stringify(this.rolls)), done: this.done, winner: this.winner, winnerTeam: this.winnerTeam,
      games: this.games, gameIndex: this.gameIndex, gameRolls: JSON.parse(JSON.stringify(this.gameRolls)),
      stage: this.stage, stageBalls: this.stageBalls, stageCleared: this.stageCleared,
      stageResults: this.stageResults.slice(), stagePinsLeft: this.stagePinsLeft.slice(),
      remaining: this._remainingAfterFirstBall ? this._remainingAfterFirstBall.slice() : null,
      fouls: this.fouls.slice(),
    };
  }

  applyState(s) {
    if (!s) return;
    this.turn = s.turn | 0; this.frame = s.frame | 0; this.ballInFrame = s.ballInFrame | 0;
    this.rolls = normalizeRolls(s.rolls, this.players);
    this.done = !!s.done; this.winner = s.winner ?? -1; this.winnerTeam = s.winnerTeam ?? -1;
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
    if (Array.isArray(s.fouls)) this.fouls = s.fouls.slice();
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
    if (first >= 10) return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]; // new frame after strike (or 10th frame reset)
    return this._remainingAfterFirstBall;
  }

  /**
   * Record one roll (pins knocked this ball = count).
   * info: { standingAfter?:number[], foul?:boolean, split?:boolean }
   * Returns { pins, strike, spare, gutter, split, foul, frameOver, gameOver, event, message }
   */
  recordRoll(pins, info = {}) {
    pins = Math.max(0, Math.min(10, pins | 0));
    if (this.mode === 'spare') return this._recordSpare(pins, info);
    const p = this.turn, f = this.frame;
    const foul = !!info.foul;
    if (foul) { pins = 0; this.fouls[p] = (this.fouls[p] || 0) + 1; }
    const rolls = this.rolls[p][f];
    rolls.push(pins);
    const res = { pins, strike: false, spare: false, gutter: false, split: false, foul, frameOver: false, gameOver: false, event: '', message: '' };
    // official split: after the first ball of a frame the head pin is gone and standing pins are not adjacent
    if (!foul && this.ballInFrame === 0 && f < 9 && pins < 10 && pins > 0 && Array.isArray(info.standingAfter) && info.standingAfter.length > 1) {
      res.split = BowlingRules.isSplit(info.standingAfter);
    }
    if (foul && this.ballInFrame === 0) {
      // USBC: a foul delivery counts 0 and every pin knocked down is re-spotted — the second ball of
      // the frame is thrown at a full rack.
      this._remainingAfterFirstBall = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    }
    let frameOver = false;
    if (f < 9) {
      if (this.ballInFrame === 0) {
        if (pins === 10) { res.strike = true; res.event = 'strike'; frameOver = true; }
        else { if (pins === 0 && !foul) res.gutter = true; this._remainingAfterFirstBall = foul ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] : (info.standingAfter || []).slice(); }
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
    res.message = foul ? '파울 — 0핀' : this._msg(res);
    return res;
  }

  _advanceFrame(res) {
    // rotate through every player each frame (league style): 2 players = alternate per frame, 3+ players = round robin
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
        res.message = `${this.gameIndex}게임 종료 — 다음 게임 시작`;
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
      // team league winner = highest team total
      if (this.isTeam) {
        const tt = this.teamTotals();
        let bt = -1, bv = -Infinity, t2 = false;
        for (let i = 0; i < tt.length; i++) {
          if (tt[i] > bv) { bv = tt[i]; bt = i; t2 = false; }
          else if (tt[i] === bv) t2 = true;
        }
        this.winnerTeam = t2 ? -1 : bt;
      }
      res.gameOver = true;
      res.gameEnd = true;
    }
  }

  _msg(res) {
    if (res.strike) return '스트라이크!';
    if (res.spare) return '스페어!';
    if (res.gutter) return '거터…';
    if (res.split) return '스플릿!';
    return res.pins > 0 ? `${res.pins}핀!` : '';
  }

  _recordSpare(pins, info) {
    const res = { pins, strike: pins === 10, spare: false, gutter: pins === 0, split: false, foul: false, frameOver: false, gameOver: false, event: '', message: '' };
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

  /** How many games count toward the averages (completed + the one in progress). */
  gamesPlayedCount() { return Math.max(1, this.gameRolls.length + (this.done ? 0 : 1)); }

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

  /** Running average across every game played so far (team / league display). */
  runningAverages() {
    const t = this.totals(); const n = this.gamesPlayedCount();
    return t.map((v) => Math.round((v / n) * 10) / 10);
  }

  /* ------------------------- team league aggregates ------------------------- */
  teamTotals() {
    const t = this.totals();
    const out = new Array(this.teamCount).fill(0);
    if (!this.isTeam) { out[0] = t.reduce((a, b) => a + b, 0); return out; }
    for (let p = 0; p < this.players; p++) out[this.teamOf[p]] += t[p];
    return out;
  }
  /** Team average per member per game (1 decimal). */
  teamAverages() {
    const tt = this.teamTotals(); const n = this.gamesPlayedCount();
    return tt.map((v, ti) => {
      const size = Math.max(1, this.teamMembers(ti).length);
      return Math.round((v / (size * n)) * 10) / 10;
    });
  }
  teamRanking() {
    const tt = this.teamTotals(), ta = this.teamAverages(), t = this.totals(), av = this.runningAverages();
    const rows = [];
    for (let ti = 0; ti < this.teamCount; ti++) {
      const members = this.teamMembers(ti).map((p) => ({ p, name: this.playerName(p), total: t[p], avg: av[p] }));
      rows.push({ team: ti, name: this.teamName(ti), total: tt[ti], avg: ta[ti], members });
    }
    rows.sort((a, b) => b.total - a.total || a.team - b.team);
    return rows;
  }
  individualRanking() {
    const t = this.totals(), av = this.runningAverages();
    const rows = [];
    for (let p = 0; p < this.players; p++) {
      rows.push({ p, name: this.playerName(p), team: this.teamIndexOf(p), teamName: this.isTeam ? this.teamName(this.teamOf[p]) : '', total: t[p], avg: av[p] });
    }
    rows.sort((a, b) => b.total - a.total || a.p - b.p);
    return rows;
  }

  /** v1.9 — end-of-game statistics for the result card: strike rate · spare rate · best strike streak. */
  shotStats(player = 0) {
    const row = this.rolls[player] || [];
    let strikes = 0, spares = 0, frames = 0, best = 0, run = 0;
    for (let f = 0; f < 10; f++) {
      const fr = row[f] || []; if (!fr.length) continue;
      frames++;
      if (fr[0] === 10) { strikes++; run++; if (run > best) best = run; }
      else { run = 0; if (fr.length >= 2 && fr[0] + fr[1] === 10) spares++; }
    }
    return {
      frames, strikes, spares, bestStreak: best,
      strikePct: frames ? Math.round((strikes / frames) * 100) : 0,
      sparePct: frames ? Math.round((spares / frames) * 100) : 0,
    };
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

  /**
   * Official USBC Rule 2h — a split is a leave after the first delivery where the head pin is down and
   * at least one pin is down that is either
   *   (1) BETWEEN two or more standing pins (e.g. 7-9 or 3-10), or
   *   (2) IMMEDIATELY AHEAD of two or more standing pins (e.g. 5-6 with the 3 down).
   * So 7-10 / 3-10 / 4-6 / 2-3 are splits, while 6-10 (touching, nothing missing in front) and the
   * "sleepers" 2-8 / 3-9 (one pin directly behind another) are NOT splits.
   */
  static isSplit(standingIds) {
    if (!standingIds || standingIds.length < 2) return false;
    if (standingIds.includes(1)) return false;
    const stand = new Set(standingIds.map((v) => v | 0));
    const px = (id) => pinX(id), pz = (id) => pinRow(id) * ROW_DZ;
    const EPS = 1e-6, DZ = Math.sin(Math.PI / 3);
    const DIRS = [[1, 0], [0.5, DZ], [-0.5, DZ]];
    const idAt = (x, z) => { for (let id = 1; id <= 10; id++) if (Math.abs(px(id) - x) < EPS && Math.abs(pz(id) - z) < EPS) return id; return 0; };
    const down = [];
    for (let id = 1; id <= 10; id++) if (!stand.has(id)) down.push(id);
    for (const b of down) {
      const bx = px(b), bz = pz(b);
      // (1) the down pin b sits strictly between two standing pins on a lattice line
      for (const [dx, dz] of DIRS) {
        const sx = dx * PIN_SP, sz = dz * PIN_SP;
        let sideA = false, sideB = false;
        for (let k = 1; k <= 3; k++) {
          const a = idAt(bx - sx * k, bz - sz * k), c = idAt(bx + sx * k, bz + sz * k);
          if (a && stand.has(a)) sideA = true;
          if (c && stand.has(c)) sideB = true;
        }
        if (sideA && sideB) return true;
      }
      // (2) a two-pin "fit split": b is immediately ahead of both standing pins (e.g. 2-3 with the 1 down)
      if (stand.size === 2) {
        let behind = 0;
        for (const [dx, dz] of DIRS) for (const sgn of [-1, 1]) {
          const o = idAt(bx + dx * PIN_SP * sgn, bz + dz * PIN_SP * sgn);
          if (o && pz(o) > bz + EPS && stand.has(o)) behind++;
        }
        if (behind >= 2) return true;
      }
    }
    return false;
  }
}
