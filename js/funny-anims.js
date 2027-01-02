/*
 * CUE & LANE v1.9 — retro bowling-alley monitor clips (34 × one-shot MP4 · Brunswick Frameworx Exciter era).
 *
 * Every roll plays ONE clip from the pool that matches the real outcome — a 1-pin roll can never show a
 * strike. The 34 clips were cut from the user's retro bowling GIFs (35 sources, 1 exact duplicate removed),
 * each converted to a 512×320 H.264 MP4 that ENDS with the last frame held 0.45 s → 0.45 s fade to black
 * (see assets/crt/retro/ · manifest: cue-and-lane-retro-gifs/manifest.json). The monitor plays the clip
 * once (loop = false), then holds/fades and returns to the score board.
 *
 *   RETRO_POOLS[kind]          → ordered clip ids for an outcome kind (strike · double · turkey · spare ·
 *                                open · gutter · split · foul · special)
 *   STREAK_POOLS[streak]       → exact "N IN A ROW" clips (3 = TURKEY ×2, 4 = XXXX, 5…11 = FIVE…ELEVEN)
 *   pickRetroClip(kind, opts)  → clip object for this roll (opts: streak, standing/splitIds, special, lastId)
 *   FunnyPicker                → stateful picker used by the bowling scene (never repeats back-to-back)
 */

export const RETRO_KINDS = ['strike', 'double', 'turkey', 'spare', 'open', 'gutter', 'split', 'foul', 'special'];
export const RETRO_LICENSE = 'Brunswick Frameworx Exciter(1995/1999) 애니메이션 — archive.org brunswick-frameworx-ten-pin-animations 대조 식별';
/** Tail of every MP4: last frame held 0.45 s, then 0.45 s fade to black. */
export const RETRO_HOLD_SEC = 0.45;
export const RETRO_FADE_SEC = 0.45;

export const RETRO_CLIPS = [
  { id: 'baseball',            kind: 'strike', cat: 'STRIKE', streak:  0, name: 'STRIKE1',               ko: '야구공 스트라이크',             file: 'assets/crt/retro/strike_baseball.mp4',      dur: 3.967, bytes: 292758, w: 512, h: 320 },
  { id: 'big_red_x',           kind: 'strike', cat: 'STRIKE', streak:  0, name: 'STRIKE3',               ko: '거대한 빨간 X',              file: 'assets/crt/retro/strike_big_red_x.mp4',     dur: 4.067, bytes: 238940, w: 512, h: 320 },
  { id: 'redhead_bomb',        kind: 'strike', cat: 'STRIKE', streak:  0, name: 'REDHEAD',               ko: '빨간 머리 폭탄',              file: 'assets/crt/retro/strike_redhead_bomb.mp4',  dur: 5.033, bytes: 377251, w: 512, h: 320 },
  { id: 'rhino_pro_charge',    kind: 'strike', cat: 'STRIKE', streak:  0, name: 'STRIKE2',               ko: 'RHINO PRO 돌진',          file: 'assets/crt/retro/strike_rhino_pro_charge.mp4', dur: 5.267, bytes: 610714, w: 512, h: 320 },
  { id: 'terminator_x',        kind: 'strike', cat: 'STRIKE', streak:  0, name: 'STRIKE2_alt',           ko: '금속 X 프레스',              file: 'assets/crt/retro/strike_terminator_x.mp4',  dur: 4.433, bytes: 221561, w: 512, h: 320 },
  { id: 'split_lane',          kind: 'double', cat: 'DOUBLE', streak:  0, name: 'DOUBLE3',               ko: '갈라진 두 레인 DOUBLE',       file: 'assets/crt/retro/double_split_lane.mp4',    dur: 3.833, bytes: 213521, w: 512, h: 320 },
  { id: 'steamroller',         kind: 'double', cat: 'DOUBLE', streak:  0, name: 'DOUBLE2',               ko: '스팀롤러 DOUBLE',           file: 'assets/crt/retro/double_steamroller.mp4',   dur: 3.833, bytes: 232940, w: 512, h: 320 },
  { id: 'cooked_bird',         kind: 'turkey', cat: 'TURKEY', streak:  3, name: 'TURKEY2',               ko: 'TURKEY (COOKED!)',      file: 'assets/crt/retro/turkey_cooked_bird.mp4',   dur: 4.567, bytes: 297282, w: 512, h: 320 },
  { id: 'egg_hatch',           kind: 'turkey', cat: 'TURKEY', streak:  3, name: 'TURKEY1',               ko: 'TURKEY 부화',             file: 'assets/crt/retro/turkey_egg_hatch.mp4',     dur: 3.7, bytes: 266145, w: 512, h: 320 },
  { id: 'monster_truck_4inrow', kind: 'turkey', cat: 'TURKEY', streak:  4, name: 'STRIKE4',               ko: '몬스터 트럭 4 IN A ROW',     file: 'assets/crt/retro/turkey_monster_truck_4inrow.mp4', dur: 4.2, bytes: 359845, w: 512, h: 320 },
  { id: 'five_in_a_row',       kind: 'turkey', cat: 'TURKEY', streak:  5, name: 'STRIKE5',               ko: 'FIVE IN A ROW',         file: 'assets/crt/retro/turkey_five_in_a_row.mp4', dur: 3.7, bytes: 121011, w: 512, h: 320 },
  { id: 'six_in_a_row',        kind: 'turkey', cat: 'TURKEY', streak:  6, name: 'STRIKE6',               ko: 'SIX IN A ROW',          file: 'assets/crt/retro/turkey_six_in_a_row.mp4',  dur: 5.033, bytes: 172788, w: 512, h: 320 },
  { id: 'lucky_7_in_a_row',    kind: 'turkey', cat: 'TURKEY', streak:  7, name: 'STRIKE7',               ko: 'LUCKY 7 IN A ROW',      file: 'assets/crt/retro/turkey_lucky_7_in_a_row.mp4', dur: 4.567, bytes: 265138, w: 512, h: 320 },
  { id: 'eight_in_a_row',      kind: 'turkey', cat: 'TURKEY', streak:  8, name: 'STRIKE8',               ko: '8 IN A ROW',            file: 'assets/crt/retro/turkey_eight_in_a_row.mp4', dur: 6.367, bytes: 151891, w: 512, h: 320 },
  { id: 'nine_in_a_row',       kind: 'turkey', cat: 'TURKEY', streak:  9, name: 'STRIKE9',               ko: 'NINE IN A ROW',         file: 'assets/crt/retro/turkey_nine_in_a_row.mp4', dur: 5.633, bytes: 251404, w: 512, h: 320 },
  { id: 'hang_10_in_a_row',    kind: 'turkey', cat: 'TURKEY', streak: 10, name: 'STRIKE10',              ko: 'HANG 10 IN A ROW',      file: 'assets/crt/retro/turkey_hang_10_in_a_row.mp4', dur: 4.567, bytes: 359619, w: 512, h: 320 },
  { id: 'eleven_in_a_row',     kind: 'turkey', cat: 'TURKEY', streak: 11, name: 'STRIKE11',              ko: 'ELEVEN IN A ROW',       file: 'assets/crt/retro/turkey_eleven_in_a_row.mp4', dur: 4.8, bytes: 467640, w: 512, h: 320 },
  { id: 'boxing_champ',        kind: 'spare',  cat: 'SPARE',  streak:  0, name: 'HILGGAME',              ko: 'THE CHAMP 복싱',          file: 'assets/crt/retro/spare_boxing_champ.mp4',   dur: 4.667, bytes: 103469, w: 512, h: 320 },
  { id: 'cartoon_target',      kind: 'spare',  cat: 'SPARE',  streak:  0, name: 'SPARE1',                ko: '과녁 핀 박살',               file: 'assets/crt/retro/spare_cartoon_target.mp4', dur: 8.167, bytes: 198726, w: 512, h: 320 },
  { id: 'lumberjack_dog',      kind: 'spare',  cat: 'SPARE',  streak:  0, name: 'SPARE2',                ko: '밀림 나무꾼 핀과 개',           file: 'assets/crt/retro/spare_lumberjack_dog.mp4', dur: 6.367, bytes: 813994, w: 512, h: 320 },
  { id: 'sparedini',           kind: 'spare',  cat: 'SPARE',  streak:  0, name: 'SPARE2_alt',            ko: '위대한 스페어디니',             file: 'assets/crt/retro/spare_sparedini.mp4',      dur: 4.567, bytes: 133207, w: 512, h: 320 },
  { id: 'ufo_beam',            kind: 'spare',  cat: 'SPARE',  streak:  0, name: 'SPARE3',                ko: 'UFO 빔 납치',              file: 'assets/crt/retro/spare_ufo_beam.mp4',       dur: 5.267, bytes: 127514, w: 512, h: 320 },
  { id: 'armor_sign',          kind: 'open',   cat: 'OPEN',   streak:  0, name: 'OPENFRM1',              ko: '"YOU\'RE OPEN" 갑옷 10핀', file: 'assets/crt/retro/open_armor_sign.mp4',      dur: 4.067, bytes: 204668, w: 512, h: 320 },
  { id: 'chop_off',            kind: 'open',   cat: 'OPEN',   streak:  0, name: 'CHOPOFF',               ko: 'CHOP OFF',              file: 'assets/crt/retro/open_chop_off.mp4',        dur: 4.567, bytes: 447474, w: 512, h: 320 },
  { id: 'fence_bulls',         kind: 'open',   cat: 'OPEN',   streak:  0, name: 'FENCE',                 ko: '울타리 황소떼',               file: 'assets/crt/retro/open_fence_bulls.mp4',     dur: 4.567, bytes: 181769, w: 512, h: 320 },
  { id: 'golf_hook',           kind: 'open',   cat: 'OPEN',   streak:  0, name: 'OPENFRM3',              ko: '골프 그린 훅 (3핀 중 1핀)',     file: 'assets/crt/retro/open_golf_hook.mp4',       dur: 5.633, bytes: 394385, w: 512, h: 320 },
  { id: 'head_pin_goal',       kind: 'open',   cat: 'OPEN',   streak:  0, name: 'HEADPIN',               ko: '아이스하키 헤드핀',             file: 'assets/crt/retro/open_head_pin_goal.mp4',   dur: 4.3, bytes: 278321, w: 512, h: 320 },
  { id: 'jail_sheriff',        kind: 'gutter', cat: 'GUTTER', streak:  0, name: 'OPENFRM2',              ko: '감옥에 갇힌 볼',              file: 'assets/crt/retro/gutter_jail_sheriff.mp4',  dur: 6.7, bytes: 659470, w: 512, h: 320 },
  { id: 'aces_7_10',           kind: 'split',  cat: 'SPLIT',  streak:  0, name: 'ACES',                  ko: 'ACES 7·10 스플릿',         file: 'assets/crt/retro/split_aces_7_10.mp4',      dur: 4.067, bytes: 158294, w: 512, h: 320 },
  { id: 'lightning',           kind: 'split',  cat: 'SPLIT',  streak:  0, name: 'SPLTLEAV_alt',          ko: '번개 SPLIT',              file: 'assets/crt/retro/split_lightning.mp4',      dur: 3.833, bytes: 316732, w: 512, h: 320 },
  { id: 'pins_step_aside',     kind: 'split',  cat: 'SPLIT',  streak:  0, name: 'SPLTLEAV',              ko: '비켜서는 10핀',              file: 'assets/crt/retro/split_pins_step_aside.mp4', dur: 4.3, bytes: 304367, w: 512, h: 320 },
  { id: 'referee',             kind: 'foul',   cat: 'FOUL',   streak:  0, name: 'FOUL',                  ko: '심판의 FOUL 선언',           file: 'assets/crt/retro/foul_referee.mp4',         dur: 5.633, bytes: 99765, w: 512, h: 320 },
  { id: 'beer_frame',          kind: 'special', cat: 'SPECIAL', streak:  0, name: 'BEERFRAM',              ko: 'BEER FRAME',            file: 'assets/crt/retro/special_beer_frame.mp4',   dur: 4.2, bytes: 319801, w: 512, h: 320 },
  { id: 'clean_game',          kind: 'special', cat: 'SPECIAL', streak:  0, name: 'CLEANGAM',              ko: 'CLEAN GAME',            file: 'assets/crt/retro/special_clean_game.mp4',   dur: 3.967, bytes: 255496, w: 512, h: 320 },
];
export const RETRO_BY_ID = Object.fromEntries(RETRO_CLIPS.map((c) => [c.id, c]));

/** Outcome kind → ordered clip ids (random pool, one is picked per roll). */
export const RETRO_POOLS = {
  strike: ['baseball', 'big_red_x', 'redhead_bomb', 'rhino_pro_charge', 'terminator_x'],
  double: ['split_lane', 'steamroller'],
  turkey: ['cooked_bird', 'egg_hatch', 'monster_truck_4inrow', 'five_in_a_row', 'six_in_a_row', 'lucky_7_in_a_row', 'eight_in_a_row', 'nine_in_a_row', 'hang_10_in_a_row', 'eleven_in_a_row'],
  spare: ['boxing_champ', 'cartoon_target', 'lumberjack_dog', 'sparedini', 'ufo_beam'],
  open: ['armor_sign', 'chop_off', 'fence_bulls', 'golf_hook', 'head_pin_goal'],
  gutter: ['jail_sheriff'],
  split: ['pins_step_aside', 'lightning', 'aces_7_10'],
  foul: ['referee'],
  special: ['clean_game', 'beer_frame'],
};

/** Exact consecutive-strike clips: 3 = TURKEY (2 clips), 4 = "4 IN A ROW", 5…11 = FIVE…ELEVEN IN A ROW. */
export const STREAK_POOLS = {
  3: ['cooked_bird', 'egg_hatch'],
  4: ['monster_truck_4inrow'],
  5: ['five_in_a_row'],
  6: ['six_in_a_row'],
  7: ['lucky_7_in_a_row'],
  8: ['eight_in_a_row'],
  9: ['nine_in_a_row'],
  10: ['hang_10_in_a_row'],
  11: ['eleven_in_a_row'],
};
export const STREAK_MAX = 11;

/** Clip objects of one pool (unknown kind → []). */
export function retroPool(kind) {
  const ids = RETRO_POOLS[kind] || [];
  return ids.map((id) => RETRO_BY_ID[id]).filter(Boolean);
}
/** Clips whose streak badge matches exactly (12+ is capped to ELEVEN IN A ROW — the longest clip made). */
export function retroStreakPool(streak) {
  const s = Math.max(3, Math.min(STREAK_MAX, Math.floor(Number(streak) || 3)));
  return (STREAK_POOLS[s] || []).map((id) => RETRO_BY_ID[id]).filter(Boolean);
}
/** Total clips per pool — handy for tests and the admin/debug panel. */
export function retroPoolSizes() {
  const out = {};
  for (const k of RETRO_KINDS) out[k] = (RETRO_POOLS[k] || []).length;
  return out;
}

function _choose(list, lastId, rand) {
  if (!list || !list.length) return null;
  let cand = list;
  if (list.length > 1 && lastId) {
    const filtered = list.filter((c) => c.id !== lastId);
    if (filtered.length) cand = filtered;
  }
  const r = Number(rand());
  const i = Math.max(0, Math.min(cand.length - 1, Math.floor((Number.isFinite(r) ? r : 0) * cand.length)));
  return cand[i];
}

/**
 * Pick the one clip that matches this roll (never a mismatch):
 *   foul → referee                      gutter → jail cell
 *   split → 7-10 leave = ACES (split_aces_7_10) first, otherwise the two other split clips
 *   spare / open / double / strike → their own pool
 *   turkey (streak ≥ 3) → exact streak clip (3 = TURKEY ×2, 4 = XXXX, 5…11 = N IN A ROW)
 *   clean_game / beer_frame → the SPECIAL achievement clip
 * opts: { streak, standing | splitIds, special: 'clean' | 'beer' | 'clean_game' | 'beer_frame', lastId, rand }
 */
export function pickRetroClip(kind, opts = {}) {
  const o = opts || {};
  const rand = typeof o.rand === 'function' ? o.rand : Math.random;
  const lastId = o.lastId || null;
  if (kind === 'clean_game' || kind === 'beer_frame') return RETRO_BY_ID[kind] || null;
  // v2.1.5 (#49949) — the bowling scene asks with its own SHOW_DEF kinds ('clean' / 'beer'); these used to fall
  // through to retroPool('clean'/'beer') = [] → null → NO clip ever played for CLEAN GAME / BEER FRAME.
  if (kind === 'clean') return RETRO_BY_ID.clean_game || null;
  if (kind === 'beer') return RETRO_BY_ID.beer_frame || null;
  if (kind === 'special') {
    const sp = String(o.special || '');
    if (sp === 'clean' || sp === 'clean_game') return RETRO_BY_ID.clean_game;
    if (sp === 'beer' || sp === 'beer_frame') return RETRO_BY_ID.beer_frame;
    return _choose(retroPool('special'), lastId, rand);
  }
  if (kind === 'turkey' || kind === 'streak') {
    const s = Math.max(3, Math.floor(Number(o.streak) || 3));
    const exact = retroStreakPool(s);
    return _choose(exact.length ? exact : retroPool('turkey'), lastId, rand);
  }
  if (kind === 'split') {
    const src = Array.isArray(o.standing) ? o.standing : (Array.isArray(o.splitIds) ? o.splitIds : null);
    const ids = src ? src.map(Number).filter((n) => n > 0).sort((a, b) => a - b) : null;
    if (ids && ids.length === 2 && ids[0] === 7 && ids[1] === 10) return RETRO_BY_ID.aces_7_10;
    return _choose(retroPool('split').filter((c) => c.id !== 'aces_7_10'), lastId, rand);
  }
  return _choose(retroPool(kind), lastId, rand);
}

/* ---- v1.6–v1.8 names kept as aliases so older call sites keep working ---- */
export const FUNNY_KINDS = RETRO_KINDS;
export const FUNNY_CLIPS = RETRO_CLIPS;
export const FUNNY_BY_ID = RETRO_BY_ID;
export const FUNNY_POOLS = RETRO_POOLS;
export const funnyPool = retroPool;
export const funnyPoolSizes = retroPoolSizes;
export const pickFunnyClip = pickRetroClip;

/** Stateful picker used by the bowling scene: remembers the previous clip id. */
export class FunnyPicker {
  constructor(rand = Math.random) { this.rand = rand; this.lastId = null; this.history = []; }
  next(kind, opts = {}) {
    const clip = pickRetroClip(kind, { ...(opts || {}), lastId: this.lastId, rand: this.rand });
    if (clip) {
      this.lastId = clip.id;
      this.history.push(clip.id);
      if (this.history.length > 64) this.history.shift();
    }
    return clip;
  }
  reset() { this.lastId = null; this.history = []; }
}
