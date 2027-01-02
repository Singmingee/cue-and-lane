/*
 * CUE & LANE v2.1.0 — 오늘의 할인 (daily deals) · 종목별 시드 분리 (순수 로직 · DOM 없음 · Node 테스트 가능).
 *
 *   · KST 날짜 키(YYYY-MM-DD) + 종목('pool' | 'bowling')을 각각의 시드로 하는 결정적 PRNG.
 *       - 'pool'    : 실사 3D 큐대 스킨 + 당구·공통 칭호
 *       - 'bowling' : 실사 3D 볼링공 스킨 + 볼링·공통 칭호
 *     같은 날이라도 두 종목은 서로 다른 품목이 뽑히며(겹침 0), 모든 기기에서 동일하다.
 *   · 대상: 실사 3D .glb 스킨(+3D WebP 썸네일) 중 유료 10종 + 코인 구매 칭호 13종 = 23종 풀(전체).
 *     (2D/절차적 스킨은 카탈로그에서 삭제됐으므로 절대 등장하지 않는다)
 *   · 할인율 20 / 25 / 30 / 35 / 40% — 할인가는 10 코인 단위로 반올림하며 원가보다 항상 작다.
 *     할인율은 (날짜 + 품목)의 결정적 함수 → 공통 칭호가 어느 종목에서 뽑혀도 같은 날 같은 가격.
 *   · 실제 구매 차감(account.js buySkin / buyTitle)도 같은 함수(dealFor → dealPrice)로 계산해 UI·저장이 100% 일치.
 */
import { kstDateKey } from './progression.js?v=2.1.0';
import { CUE_SKINS, BALL_SKINS, isModelSkin } from './skins.js?v=2.1.0';
import { TITLE_LIST, TITLE_RARITY } from './titles.js?v=2.1.0';

export const DEAL_PCTS = [20, 25, 30, 35, 40];
export const DEAL_MIN = 2;
export const DEAL_MAX = 3;
export const DEAL_SPORTS = ['pool', 'bowling'];
/** v2.1.0 — 칭호 종목 성향: 당구 전용 / 볼링 전용 / 공통(양쪽 추첨 대상). */
export const TITLE_SPORT = {
  heart: 'both', deadeye: 'both', plague: 'both', legend: 'both',
  allin: 'pool', cellar_ghost: 'pool', gold_hand: 'pool', fate_gambler: 'pool', master: 'pool',
  lastshot: 'bowling', midnight: 'bowling', undertaker: 'bowling', roulette_ruler: 'bowling',
};
const SPORT_SALT = { pool: 0x504f4f4c, bowling: 0x424f574c };   // 'POOL' / 'BOWL'

/** FNV-1a 32-bit hash of the date key → PRNG seed. */
export function seedFromKey(key) {
  let h = 0x811c9dc5;
  const s = String(key || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
/** mulberry32 deterministic PRNG. */
export function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return function rand() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Normalizes a sport argument to 'pool' | 'bowling' (unknown → 'pool'). */
export function normalizeSport(sport) {
  if (sport === 'bowling' || sport === 'ball' || sport === 'bowl') return 'bowling';
  if (sport === 'pool' || sport === 'cue') return 'pool';
  return null;
}

/** Sport domain of an item: cue → pool · ball → bowling · title → TITLE_SPORT (pool/bowling/both). */
export function sportOfItem(kind, id) {
  if (kind === 'cue') return 'pool';
  if (kind === 'ball') return 'bowling';
  if (kind === 'title') return TITLE_SPORT[id] || 'both';
  return 'both';
}

/** Every discountable item for a sport (or the whole 23-item catalog when sport is omitted). */
export function dealPool(sport) {
  const sp = sport ? normalizeSport(sport) : null;
  const pool = [];
  const wantSkin = (kind) => !sp || (sp === 'pool' ? kind === 'cue' : kind === 'ball');
  for (const kind of ['cue', 'ball']) {
    if (!wantSkin(kind)) continue;
    const list = kind === 'cue' ? CUE_SKINS : BALL_SKINS;
    for (const s of list) {
      if (!isModelSkin(s) || !s.thumb || !(s.price > 0)) continue;
      pool.push({
        kind, id: s.id, name: s.name, tier: s.tier || '', original: s.price,
        art: s.thumb, artType: 'thumb', rarity: '', sport: kind === 'cue' ? 'pool' : 'bowling',
      });
    }
  }
  for (const t of TITLE_LIST) {
    if (t.unlock !== 'buy' || !(t.price > 0)) continue;
    const ts = TITLE_SPORT[t.id] || 'both';
    if (sp && !(ts === sp || ts === 'both')) continue;
    pool.push({
      kind: 'title', id: t.id, name: t.name, tier: (TITLE_RARITY[t.rarity] || TITLE_RARITY.common).kr, original: t.price,
      art: `./assets/titles/${t.id}.webp`, artType: 'banner', rarity: t.rarity, sport: ts,
    });
  }
  return pool;
}

export function discountPrice(original, pct) {
  const orig = Math.max(1, Math.floor(Number(original) || 0));
  const p = Math.max(1, Math.min(90, Math.floor(Number(pct) || 0)));
  const raw = Math.round((orig * (100 - p)) / 100 / 10) * 10;
  return Math.max(10, Math.min(orig - 1, raw));
}

/** v2.1.0 — deterministic discount % for a date + item (same item = same % whichever sport picked it). */
export function pctForItem(dateKey, item) {
  const r = mulberry32(seedFromKey(`${dateKey}|${item.kind}|${item.id}`))();
  return DEAL_PCTS[Math.min(DEAL_PCTS.length - 1, Math.floor(r * DEAL_PCTS.length))];
}

function drawSportDeals(dateKey, sport, exclude) {
  const key = String(dateKey);
  const pool = dealPool(sport).filter((it) => !exclude || !exclude.has(`${it.kind}:${it.id}`));
  const rand = mulberry32((seedFromKey(key) ^ SPORT_SALT[sport]) >>> 0);
  const count = Math.min(pool.length, DEAL_MIN + (rand() < 0.5 ? 0 : 1));   // 2 or 3 items
  const arr = pool.slice();
  for (let i = arr.length - 1; i > 0; i--) {     // seeded Fisher–Yates shuffle (copy)
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
  }
  return arr.slice(0, count).map((it) => {
    const pct = pctForItem(key, it);
    const price = discountPrice(it.original, pct);
    return { ...it, pct, price, off: it.original - price, date: key, sport };
  });
}

/** v2.1.0 — today's deals for BOTH sports: { pool: [...], bowling: [...] } (pool drawn first; bowling never repeats a pool item). */
export function allDailyDeals(dateKey = kstDateKey()) {
  const key = String(dateKey);
  const used = new Set();
  const pool = drawSportDeals(key, 'pool', used);
  for (const d of pool) used.add(`${d.kind}:${d.id}`);
  const bowling = drawSportDeals(key, 'bowling', used);
  return { pool, bowling };
}

/**
 * v2.1.0 — deterministic daily deals for one sport. Returns [{ kind, id, name, tier, original, pct, price, off, art, artType, rarity, date, sport }].
 *   getDailyDeals('2027-01-02', 'pool')    → cue skins + pool/common titles
 *   getDailyDeals('2027-01-02', 'bowling') → bowling ball skins + bowling/common titles (never the same items as pool)
 */
export function getDailyDeals(dateKey = kstDateKey(), sport = 'pool') {
  const key = String(dateKey);
  const sp = normalizeSport(sport) || 'pool';
  const both = allDailyDeals(key);
  return both[sp];
}
/** Alias kept for earlier call sites/tests — same as getDailyDeals(dateKey, sport). */
export function dailyDeals(dateKey = kstDateKey(), sport = 'pool') { return getDailyDeals(dateKey, sport); }

/** Today's (or given day's) deal for one item across both sport seeds, or null. */
export function dealFor(kind, id, dateKey = kstDateKey()) {
  const both = allDailyDeals(dateKey);
  for (const sport of DEAL_SPORTS) {
    const hit = both[sport].find((d) => d.kind === kind && d.id === id);
    if (hit) return hit;
  }
  return null;
}

/** Discounted price for an item today, or null when it is not on sale. Used by the store's real coin deduction. */
export function dealPrice(kind, id, dateKey = kstDateKey()) {
  const d = dealFor(kind, id, dateKey);
  return d ? d.price : null;
}

/** v2.1.0 — 오늘 하루 숨기기 상태 (종목별). { date, pool:bool, bowling:bool } — bool = hidden. */
export function normalizeTicketHide(raw, dateKey) {
  let o = raw;
  if (typeof raw === 'string') { try { o = JSON.parse(raw); } catch (_) { o = null; } }
  if (!o || typeof o !== 'object' || o.date !== dateKey) return { date: dateKey, pool: false, bowling: false };
  return { date: dateKey, pool: !!o.pool, bowling: !!o.bowling };
}
export function isTicketHidden(raw, dateKey, sport) {
  const st = normalizeTicketHide(raw, dateKey);
  return sport === 'bowling' ? st.bowling : st.pool;
}
export function setTicketHidden(raw, dateKey, sport, hidden = true) {
  const st = normalizeTicketHide(raw, dateKey);
  if (sport === 'bowling') st.bowling = !!hidden; else st.pool = !!hidden;
  return st;
}
