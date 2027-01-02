/*
 * CUE & LANE v2.0.5 — 칭호(TITLE) 카탈로그 · 배너 배경 36종 · 획득/장착 순수 로직.
 *
 *   · 배경 아트  : assets/titles/{id}.webp — 36종 CC0 텍스처 (Screaming Brain Studios · OpenGameArt CC0).
 *                  파일 이름(id)만 그대로 쓰고, 문구·이름·획득 조건은 전부 CUE & LANE 당구·볼링 전용으로 새로 정의한다.
 *   · 저장 위치  : account profile 최상위 `titles: [id,...]` · `equippedTitle: id|null`
 *                  (기존 계정의 progress.titles / progress.title 도 normalize 때 안전하게 흡수)
 *   · 획득 방식  : default(기본) · buy(코인 구매 · 오늘의 할인 대상) · stat(전적 달성 시 자동) · pass(배틀패스 보상)
 *
 * Pure data + pure functions (DOM 없음 · Node 단위 테스트에서 그대로 import).
 */

export const TITLE_IMG_BASE = './assets/titles/';

export const TITLE_RARITY = {
  common: { kr: '일반', en: 'COMMON', cls: 'r-common' },
  rare: { kr: '희귀', en: 'RARE', cls: 'r-rare' },
  epic: { kr: '영웅', en: 'EPIC', cls: 'r-epic' },
  mythic: { kr: '전설', en: 'MYTHIC', cls: 'r-mythic' },
};

export const DEFAULT_TITLE_ID = 'rookie';

/*
 * 36종 — id 는 assets/titles/{id}.webp 와 1:1.
 *   unlock: 'default' | 'buy' | 'stat' | 'pass'
 *   stat  : cond = { key, gte }  — profile.stats 의 점 표기 키
 *   pass  : passLevel = 배틀패스 레벨 (claimPassLevel 보상 + 이미 받은 레벨도 자동 인정)
 */
export const TITLE_LIST = [
  /* ---------- 기본 (1) ---------- */
  { id: 'rookie', name: '루키', en: 'ROOKIE', rarity: 'common', unlock: 'default', price: 0, desc: 'CUE & LANE에 첫 발을 디딘 모든 플레이어의 기본 칭호' },

  /* ---------- 코인 구매 (13) — 오늘의 할인 추첨 대상 ---------- */
  { id: 'heart', name: '강심장', en: 'IRON HEART', rarity: 'rare', unlock: 'buy', price: 1200, desc: '한 치도 물러서지 않는 담대한 승부사' },
  { id: 'deadeye', name: '클러치 슈터', en: 'CLUTCH SHOOTER', rarity: 'rare', unlock: 'buy', price: 1600, desc: '결정적인 한 샷을 놓치지 않는다' },
  { id: 'lastshot', name: '마지막 한 구', en: 'LAST FRAME', rarity: 'rare', unlock: 'buy', price: 1800, desc: '마지막 프레임까지 집중력을 잃지 않는 사람' },
  { id: 'allin', name: '올인 브레이크', en: 'ALL-IN BREAK', rarity: 'rare', unlock: 'buy', price: 2200, desc: '첫 샷부터 랙 전체를 흔드는 화끈한 브레이크' },
  { id: 'cellar_ghost', name: '지하 클럽의 유령', en: 'CLUB GHOST', rarity: 'epic', unlock: 'buy', price: 2400, desc: '불 꺼진 당구장에 혼자 남아 연습하는 전설' },
  { id: 'midnight', name: '한밤의 레인', en: 'MIDNIGHT LANE', rarity: 'epic', unlock: 'buy', price: 2600, desc: '자정이 지나도 레인을 떠나지 않는다' },
  { id: 'gold_hand', name: '황금 손', en: 'GOLDEN HAND', rarity: 'epic', unlock: 'buy', price: 2800, desc: '큐 끝에 황금빛이 맺히는 완벽한 손놀림' },
  { id: 'fate_gambler', name: '운명의 큐', en: 'CUE OF FATE', rarity: 'epic', unlock: 'buy', price: 3000, desc: '결과를 이미 알고 있는 듯한 당구대의 지배자' },
  { id: 'undertaker', name: '핀 장의사', en: 'PIN UNDERTAKER', rarity: 'epic', unlock: 'buy', price: 3200, desc: '남은 핀을 하나도 남기지 않고 쓸어 담는다' },
  { id: 'master', name: '클럽 마스터', en: 'CLUB MASTER', rarity: 'epic', unlock: 'buy', price: 3400, desc: '어느 당구장이든 주인공은 나 하나' },
  { id: 'plague', name: '어둠의 스핀', en: 'DARK SPIN', rarity: 'epic', unlock: 'buy', price: 3600, desc: '보이지 않는 회전으로 테이블을 뒤흔든다' },
  { id: 'roulette_ruler', name: '레인 지배자', en: 'LANE RULER', rarity: 'mythic', unlock: 'buy', price: 4200, desc: '레인의 모든 보드와 오일을 손바닥처럼 읽는 자' },
  { id: 'legend', name: '로열 레전드', en: 'ROYAL LEGEND', rarity: 'mythic', unlock: 'buy', price: 4500, desc: 'CUE & LANE 명예의 전당에 이름을 새긴 전설' },

  /* ---------- 전적 달성 자동 획득 (14) ---------- */
  { id: 'ch_blindone', name: '거터 탈출러', en: 'GUTTER ESCAPEE', rarity: 'common', unlock: 'stat', price: 0, cond: { key: 'bowl.games', gte: 1 }, condText: '볼링 1게임 완료', desc: '거터를 스치지 않고 첫 게임을 끝낸 볼러' },
  { id: 'ch_12sec', name: '첫 스트라이크', en: 'FIRST STRIKE', rarity: 'common', unlock: 'stat', price: 0, cond: { key: 'bowl.strikes', gte: 1 }, condText: '스트라이크 1회', desc: '핀 열 개가 단번에 쓰러지는 순간을 맛본 자' },
  { id: 'ch_stealer', name: '포켓 도둑', en: 'POCKET THIEF', rarity: 'common', unlock: 'stat', price: 0, cond: { key: 'pool.wins', gte: 1 }, condText: '당구 1승', desc: '포켓 속으로 공을 빼앗아 넣는 첫 승리' },
  { id: 'ch_pharmacist', name: '꾸준한 볼러', en: 'STEADY BOWLER', rarity: 'rare', unlock: 'stat', price: 0, cond: { key: 'bowl.games', gte: 5 }, condText: '볼링 5게임 완료', desc: '레인을 꾸준히 밟는 성실한 볼러' },
  { id: 'ch_onetool', name: '스페어 클리너', en: 'SPARE CLEANER', rarity: 'rare', unlock: 'stat', price: 0, cond: { key: 'bowl.spares', gte: 10 }, condText: '스페어 10회', desc: '남은 핀을 깔끔하게 청소하는 스페어 달인' },
  { id: 'ch_heavy', name: '하이 스코어러', en: 'HIGH SCORER', rarity: 'rare', unlock: 'stat', price: 0, cond: { key: 'bowl.high', gte: 150 }, condText: '볼링 한 게임 150점 이상', desc: '한 게임 150점 고지를 밟은 실력자' },
  { id: 'ch_brawler', name: '브레이크 킹', en: 'BREAK KING', rarity: 'rare', unlock: 'stat', price: 0, cond: { key: 'pool.wins', gte: 3 }, condText: '당구 3승', desc: '브레이크부터 주도권을 쥐는 당구 승부사' },
  { id: 'ch_blind', name: '스페어 챌린저', en: 'SPARE CHALLENGER', rarity: 'rare', unlock: 'stat', price: 0, cond: { key: 'spare.cleared', gte: 5 }, condText: '스페어 챌린지 5단계 클리어', desc: '스플릿 앞에서도 흔들리지 않는 도전자' },
  { id: 'ch_volley', name: '스트라이크 머신', en: 'STRIKE MACHINE', rarity: 'epic', unlock: 'stat', price: 0, cond: { key: 'bowl.strikes', gte: 10 }, condText: '스트라이크 10회', desc: '스트라이크를 찍어 내는 기계 같은 볼러' },
  { id: 'ch_sawfest', name: '3쿠션 장인', en: '3-CUSHION ARTISAN', rarity: 'epic', unlock: 'stat', price: 0, cond: { key: 'pool.points', gte: 20 }, condText: '3쿠션·4구 누적 20점', desc: '쿠션 세 번을 정확히 그려 넣는 캐롬 장인' },
  { id: 'ch_nocuffs', name: '8볼 마스터', en: '8-BALL MASTER', rarity: 'epic', unlock: 'stat', price: 0, cond: { key: 'pool.wins', gte: 15 }, condText: '당구 15승', desc: '8번 공을 콜포켓에 꽂는 완성형 당구 마스터' },
  { id: 'ch_bigmag', name: '노미스 100%', en: 'NO-MISS 100%', rarity: 'epic', unlock: 'stat', price: 0, cond: { key: 'spare.cleared', gte: 15 }, condText: '스페어 챌린지 누적 15단계 클리어', desc: '단 한 번의 실수도 용납하지 않는 클리어러' },
  { id: 'ch_fury', name: '터키 헌터', en: 'TURKEY HUNTER', rarity: 'epic', unlock: 'stat', price: 0, cond: { key: 'bowl.high', gte: 200 }, condText: '볼링 한 게임 200점 이상', desc: '스트라이크 세 번 연속을 사냥하는 터키 헌터' },
  { id: 'ch_crit', name: '퍼펙트 300', en: 'PERFECT 300', rarity: 'mythic', unlock: 'stat', price: 0, cond: { key: 'bowl.high', gte: 300 }, condText: '볼링 퍼펙트 게임 300점', desc: '열두 번의 투구 모두 스트라이크 — 완벽한 게임' },

  /* ---------- 배틀패스 보상 (8) ---------- */
  { id: 'ch_survivor', name: '클럽 입문자', en: 'CLUB ROOKIE', rarity: 'rare', unlock: 'pass', passLevel: 2, price: 0, desc: '배틀패스 Lv.2 달성 보상' },
  { id: 'ch_inverter', name: '클럽 챔피언', en: 'CLUB CHAMPION', rarity: 'epic', unlock: 'pass', passLevel: 4, price: 0, desc: '배틀패스 Lv.4 달성 보상' },
  { id: 'ch_unbroken', name: '패스 마스터', en: 'PASS MASTER', rarity: 'epic', unlock: 'pass', passLevel: 6, price: 0, desc: '배틀패스 Lv.6 달성 보상' },
  { id: 'ch_ripper', name: '랙 브레이커', en: 'RACK BREAKER', rarity: 'epic', unlock: 'pass', passLevel: 8, price: 0, desc: '배틀패스 Lv.8 달성 보상' },
  { id: 'ch_nosteal', name: '그랜드 마스터', en: 'GRAND MASTER', rarity: 'mythic', unlock: 'pass', passLevel: 10, price: 0, desc: '배틀패스 Lv.10 달성 보상' },
  { id: 'ch_drink2', name: '볼링 마에스트로', en: 'BOWLING MAESTRO', rarity: 'mythic', unlock: 'pass', passLevel: 12, price: 0, desc: '배틀패스 Lv.12 달성 보상' },
  { id: 'jx_777', name: '보스 슬레이어', en: 'BOSS SLAYER', rarity: 'mythic', unlock: 'pass', passLevel: 14, price: 0, desc: '배틀패스 Lv.14 달성 보상' },
  { id: 'jx_hunter', name: 'CUE & LANE 레전드', en: 'CUE & LANE LEGEND', rarity: 'mythic', unlock: 'pass', passLevel: 15, price: 0, desc: '배틀패스 Lv.15 최종 보상' },
];

export const TITLE_BY_ID = Object.fromEntries(TITLE_LIST.map((t) => [t.id, t]));
export const TITLE_IDS = TITLE_LIST.map((t) => t.id);

export function isTitleId(id) { return !!(id && TITLE_BY_ID[id]); }
export function findTitle(id) { return (id && TITLE_BY_ID[id]) || null; }
export function titleImg(id) { return isTitleId(id) ? `${TITLE_IMG_BASE}${id}.webp` : ''; }
export function titleName(id) { return (id && TITLE_BY_ID[id] && TITLE_BY_ID[id].name) || ''; }
export function titleCondition(t) {
  if (!t) return '';
  if (t.unlock === 'default') return '기본 지급';
  if (t.unlock === 'buy') return `${Number(t.price || 0).toLocaleString('ko-KR')} 코인으로 구매`;
  if (t.unlock === 'stat') return t.condText || '전적 달성 시 자동 획득';
  if (t.unlock === 'pass') return `배틀패스 Lv.${t.passLevel} 보상`;
  return '';
}

/** stat condition evaluation against account profile stats (`bowl.strikes` → profile.stats.bowl.strikes). */
export function statValue(profile, key) {
  const parts = String(key || '').split('.');
  let v = (profile && profile.stats) || {};   // keys are relative to profile.stats (e.g. 'bowl.high')
  for (const p of parts) { if (v == null) return 0; v = v[p]; }
  return Number(v) || 0;
}

/** Is this title currently earned per the profile's stats / claimed pass levels? (buy/default handled separately) */
export function isAutoEarned(profile, t) {
  if (!profile || !t) return false;
  if (t.unlock === 'default') return true;
  if (t.unlock === 'stat') return !!t.cond && statValue(profile, t.cond.key) >= (t.cond.gte || 0);
  if (t.unlock === 'pass') {
    const claimed = (profile.progress && profile.progress.pass && profile.progress.pass.claimed) || [];
    return claimed.includes(t.passLevel);
  }
  return false;
}

/** All title ids that should be owned automatically (default + stat + claimed pass rewards), catalog order. */
export function computeAutoTitles(profile) {
  const out = [];
  for (const t of TITLE_LIST) if (isAutoEarned(profile, t)) out.push(t.id);
  return out;
}

/** Ordered, de-duplicated valid title ids (catalog order). Unknown ids are dropped safely. */
export function sortTitles(list) {
  const set = new Set((Array.isArray(list) ? list : []).filter(isTitleId));
  return TITLE_LIST.filter((t) => set.has(t.id)).map((t) => t.id);
}

export function ownsTitle(profile, id) {
  return !!(profile && Array.isArray(profile.titles) && profile.titles.includes(id) && isTitleId(id));
}

/** Title earned by finishing a pass level (called from account store on claimPassLevel). */
export function passTitleAt(level) {
  const lv = Math.floor(Number(level) || 0);
  const t = TITLE_LIST.find((x) => x.unlock === 'pass' && x.passLevel === lv);
  return t ? t.id : null;
}

/**
 * HTML badge: CC0 banner background + dark scrim + crisp Korean title text.
 * opts: { cls, size: 'sm'|'md'|'lg', empty: bool } — returns '' when id is missing unless empty=true.
 */
export function titleBadgeHtml(id, opts = {}) {
  const t = findTitle(id);
  if (!t) {
    return opts.empty ? `<span class="title-banner empty${opts.cls ? ' ' + opts.cls : ''}"><b>칭호 없음</b></span>` : '';
  }
  const r = TITLE_RARITY[t.rarity] || TITLE_RARITY.common;
  const cls = ['title-banner', r.cls, opts.size ? 'tb-' + opts.size : 'tb-md', opts.cls || ''].filter(Boolean).join(' ');
  return `<span class="${cls}" data-title="${t.id}" title="${escapeAttr(t.name)} · ${escapeAttr(titleCondition(t))}">` +
    `<img src="${titleImg(t.id)}?v=2.1.0" alt="" aria-hidden="true" draggable="false" loading="lazy" decoding="async"/>` +
    `<span class="tb-scrim"></span><b>${escapeHtml(t.name)}</b></span>`;
}

function escapeHtml(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function escapeAttr(s) { return escapeHtml(s); }
