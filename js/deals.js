/*
 * CUE & LANE v2.0.5 — 오늘의 할인 (daily deals) · 순수 로직 (DOM 없음 · Node 테스트 가능).
 *
 *   · KST 날짜 키(YYYY-MM-DD)를 시드로 하는 결정적 PRNG → 같은 날이면 모든 기기에서 동일한 2~3종.
 *   · 대상: 실사 3D .glb 스킨(+3D WebP 썸네일) 중 유료 10종 + 코인 구매 칭호 13종 = 23종 풀.
 *     (2D/절차적 스킨은 카탈로그에서 삭제됐으므로 절대 등장하지 않는다)
 *   · 할인율 20 / 25 / 30 / 35 / 40% — 할인가는 10 코인 단위로 반올림하며 원가보다 항상 작다.
 *   · 실제 구매 차감(account.js buySkin / buyTitle)도 같은 함수(dealPrice)로 계산해 UI·저장이 100% 일치.
 */
import { kstDateKey } from './progression.js?v=2.0.5';
import { CUE_SKINS, BALL_SKINS, isModelSkin } from './skins.js?v=2.0.5';
import { TITLE_LIST, TITLE_RARITY } from './titles.js?v=2.0.5';

export const DEAL_PCTS = [20, 25, 30, 35, 40];
export const DEAL_MIN = 2;
export const DEAL_MAX = 3;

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

/** Every discountable item: paid real-3D skins + coin-purchasable titles. */
export function dealPool() {
  const pool = [];
  for (const kind of ['cue', 'ball']) {
    const list = kind === 'cue' ? CUE_SKINS : BALL_SKINS;
    for (const s of list) {
      if (!isModelSkin(s) || !s.thumb || !(s.price > 0)) continue;
      pool.push({
        kind, id: s.id, name: s.name, tier: s.tier || '', original: s.price,
        art: s.thumb, artType: 'thumb', rarity: '',
      });
    }
  }
  for (const t of TITLE_LIST) {
    if (t.unlock !== 'buy' || !(t.price > 0)) continue;
    pool.push({
      kind: 'title', id: t.id, name: t.name, tier: (TITLE_RARITY[t.rarity] || TITLE_RARITY.common).kr, original: t.price,
      art: `./assets/titles/${t.id}.webp`, artType: 'banner', rarity: t.rarity,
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

/** Deterministic daily deals for a KST date key. Returns [{ kind, id, name, tier, original, pct, price, off, art, artType, rarity, date }]. */
export function dailyDeals(dateKey = kstDateKey()) {
  const key = String(dateKey);
  const pool = dealPool();
  const rand = mulberry32(seedFromKey(key) ^ 0x9e3779b9);
  const count = Math.min(pool.length, DEAL_MIN + (rand() < 0.5 ? 0 : 1));   // 2 or 3 items
  // seeded Fisher–Yates shuffle (copy)
  const arr = pool.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
  }
  const picked = arr.slice(0, count);
  return picked.map((it) => {
    const pct = DEAL_PCTS[Math.floor(rand() * DEAL_PCTS.length)];
    const price = discountPrice(it.original, pct);
    return { ...it, pct, price, off: it.original - price, date: key };
  });
}

/** Today's (or given day's) deal for one item, or null. */
export function dealFor(kind, id, dateKey = kstDateKey()) {
  return dailyDeals(dateKey).find((d) => d.kind === kind && d.id === id) || null;
}

/** Discounted price for an item today, or null when it is not on sale. Used by the store's real coin deduction. */
export function dealPrice(kind, id, dateKey = kstDateKey()) {
  const d = dealFor(kind, id, dateKey);
  return d ? d.price : null;
}
