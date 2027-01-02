/*
 * CUE & LANE v2.1.5 — pure bowling outcome → monitor clip kind resolver (#49949 / #49987).
 *
 * One place decides which of the 10 show kinds a roll gets. The bowling scene calls this with the real
 * BowlingRules state, and the unit tests drive it through every outcome branch so a 1–9 pin open roll can
 * never be mapped to STRIKE / DOUBLE / TURKEY / SPARE and consecutive-strike counts stay 1:1 with the clips.
 *
 *   foul → 'foul' (referee clip · pins re-spotted)
 *   strike → streak 1 'strike' · 2 'double' · 3…11+ 'turkey' (exact streak clip picked later)
 *   spare → 'spare' (only when the 2nd ball really converted the leave)
 *   gutter → 'gutter' (0 pins, non-foul)
 *   split → 'split' (only right after the FIRST ball of a frame — never after ball 2)
 *   otherwise → 'open' (every ordinary 1–9 pin roll)
 *   clean game / beer frame override the strike/spare kind with the special achievement clip.
 */
import { BowlingRules } from './bowling-rules.js?v=2.1.5';

export function pickShowKind(out, pinsDown, standingAfter, rules, player, { isBeerFrame = null, isCleanGame = null } = {}) {
  let kind = null;
  const p = (player === undefined || player === null) ? rules.turn : player;
  const left = standingAfter || [];
  if (out.foul) return 'foul';
  if (out.strike) {
    const streak = rules.strikeStreak(p);
    kind = streak >= 3 ? 'turkey' : streak === 2 ? 'double' : 'strike';
    if (isBeerFrame && isBeerFrame()) kind = 'beer';                       // team league: last team bowler strikes after the others missed
    if (isCleanGame && isCleanGame(p, out)) kind = 'clean';                 // 10 frames, zero open frames
  } else if (out.spare) {
    kind = 'spare';
    if (isCleanGame && isCleanGame(p, out)) kind = 'clean';
  } else if (out.gutter) kind = 'gutter';
  else if (out.split || (rules.mode === 'classic' && rules.ballInFrame === 1 && pinsDown > 0 && left.length > 1 && BowlingRules.isSplit(left))) kind = 'split';
  else kind = 'open';
  return kind;
}

/** The options that go into pickRetroClip() for a kind (streak count · remaining pins · achievement flag). */
export function showOptionsFor(kind, rules, player, standingAfter) {
  const o = {};
  const p = (player === undefined || player === null) ? rules.turn : player;
  if (kind === 'turkey') o.streak = rules.strikeStreak(p);
  if (kind === 'split' || kind === 'open' || kind === 'spare') o.standing = (standingAfter || []).slice();
  if (kind === 'clean') o.special = 'clean';
  if (kind === 'beer') o.special = 'beer';
  return o;
}

/** Beer frame (team league): this team's other members already bowled this frame without a strike and the
 *  current bowler just struck. (moved here in v2.1.5 so the unit test exercises the real code) */
export function isBeerFrame(rules, ctx) {
  try {
    const r = rules;
    if (!r || !r.isTeam || !ctx || !r.teamOf) return false;
    const team = r.teamOf[ctx.p]; if (team === undefined || team < 0) return false;
    const mem = r.teamMembers(team);
    if (mem.length < 2) return false;
    let others = 0;
    for (const m of mem) {
      if (m === ctx.p) continue;
      const fr = (r.rolls[m] && r.rolls[m][ctx.f]) || [];
      if (!fr.length) return false;           // a team-mate still has to bowl this frame → not the beer frame
      if (fr[0] === 10) return false;         // a team-mate already struck
      others++;
    }
    return others === mem.length - 1;
  } catch (_) { return false; }
}

/** Clean game: the just-finished 10-frame game of player p had no open frame (every frame strike or spare). */
export function isCleanGame(rules, p, out) {
  try {
    const r = rules;
    if (!r || r.mode !== 'classic' || !out || !out.gameEnd) return false;
    const archived = (r.gameRolls && r.gameRolls.length) ? r.gameRolls[r.gameRolls.length - 1].rolls : null;
    const src = archived || r.rolls;
    const row = (src && src[p]) || r.rolls[p]; if (!row) return false;
    for (let f = 0; f < 10; f++) {
      const fr = row[f] || []; if (!fr.length) return false;
      const closed = fr[0] === 10 || (fr.length >= 2 && fr[0] + fr[1] === 10);
      if (!closed) return false;
    }
    return true;
  } catch (_) { return false; }
}
