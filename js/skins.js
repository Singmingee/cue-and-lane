/*
 * CUE & LANE v2.0.5 — cue stick & bowling ball skin catalog (pure data, no DOM).
 *
 * v2.0.5 (#49680): 2D / canvas / procedural skins are GONE. Every skin in the shop is a real photoreal
 * 3D .glb model with a real 3D-rendered WebP thumbnail — nothing else is sold or drawn.
 *   · cue  : 3 real 3D cue models (CC BY 4.0 · Sketchfab) — index 0 is the free default
 *   · ball : 9 real 3D bowling ball models (CC BY 4.0 · Sketchfab) — index 0 is the free default
 * Legacy accounts that owned/equipped a removed 2D skin fall back safely: account.js normalizeProfile
 * drops unknown ids and equips the free default real 3D skin at catalog index 0 (no coin loss, no crash).
 *
 *   model → assets/models/skins/*.glb real 3D model
 *   thumb → assets/img/skins/*.webp real 3D rendered shop thumbnail
 *   every price is 0 (default owned) or a coin price earned from matches (see account.js COIN_RULES)
 */

export const CUE_KIND = 'cue';
export const BALL_KIND = 'ball';

export const CUE_SKINS = [
  /* ---------- v1.6 real 3D cue skins (CC BY 4.0 · Sketchfab) — tip at origin, butt toward -Z, 1.47 m ---------- */
  {
    id: 'maple_classic', name: '클래식 메이플 우드', price: 0, tier: '기본',
    desc: '천연 메이플 샤프트 · 블랙 리넨 랩 · 블랙 벗트 · 블루 팁 (기본 실사 3D 큐)',
    model: 'assets/models/skins/cue_maple_classic.glb', modelScale: 1.2422,
    thumb: 'assets/img/skins/cue_maple_classic.webp',
    author: 'plaggy', license: 'CC BY 4.0', source: 'https://sketchfab.com/3d-models/cc0-cue-stick-311d2a1ac8d64037b6b9f8561d6d13ed',
  },
  {
    id: 'gold_shaft_ebony', name: '골드 샤프트 에보니', price: 340, tier: '프리미엄',
    desc: '골드 메이플 샤프트 · 에보니 러버 그립 · 화이트 페룰',
    model: 'assets/models/skins/cue_gold_shaft_ebony.glb', modelScale: 1.2422, slimXY: 0.55,
    thumb: 'assets/img/skins/cue_gold_shaft_ebony.webp',
    author: 'Riccardo Berti', license: 'CC BY 4.0', source: 'https://sketchfab.com/3d-models/billiard-cue-realistic-prop-asset-a487ec9ac3d0468a88fd6a64a2c39f51',
  },
  {
    id: 'ivory_gold_inlay', name: '아이보리 골드 인레이', price: 420, tier: '프로',
    desc: '아이보리 샤프트 · 우드 포암 + 골드 인레이 링 · 그레이 랩 · 아이보리 캡',
    model: 'assets/models/skins/cue_ivory_gold_inlay.glb', modelScale: 1.2422,
    thumb: 'assets/img/skins/cue_ivory_gold_inlay.webp',
    author: 'pooltool (ekiefl)', license: 'CC BY 4.0', source: 'https://sketchfab.com/3d-models/cue-3664838f0b324d089b998bb278091251',
  },
];

export const BALL_SKINS = [
  /* ---------- v1.6 real 3D bowling ball skins (CC BY 4.0 · Sketchfab) — radius 0.1085 m, origin-centred ---------- */
  {
    id: 'ice_blue', name: '아이스 블루', price: 0, tier: '기본',
    desc: '아이시 블루 광택 · 실사 노멀맵 + AO/러프니스 PBR (기본 실사 3D 볼)',
    model: 'assets/models/skins/ball_ice_blue.glb',
    thumb: 'assets/img/skins/ball_ice_blue.webp',
    author: 'Pwinstone', license: 'CC BY 4.0', source: 'https://sketchfab.com/3d-models/bowling-ball-43b9952b39d14295bfcc357786092c51',
  },
  {
    id: 'neon_green', name: '네온 그린', price: 180, tier: '스탠다드',
    desc: '라임 네온 그린 글로우 스월',
    model: 'assets/models/skins/ball_neon_green.glb',
    thumb: 'assets/img/skins/ball_neon_green.webp',
    author: 'Anthony Yanez (Yanez Designs)', license: 'CC BY 4.0', source: 'https://sketchfab.com/3d-models/bowling-balls-a804776436c24d80823429bc5602d201',
  },
  {
    id: 'rose_swirl', name: '로즈 스월', price: 220, tier: '스탠다드',
    desc: '로즈 핑크 소용돌이 스월 · 펄 메탈릭',
    model: 'assets/models/skins/ball_rose_swirl.glb',
    thumb: 'assets/img/skins/ball_rose_swirl.webp',
    author: 'Anthony Yanez (Yanez Designs)', license: 'CC BY 4.0', source: 'https://sketchfab.com/3d-models/bowling-balls-a804776436c24d80823429bc5602d201',
  },
  {
    id: 'ruby_cherry_pearl', name: '루비 체리 펄', price: 260, tier: '스탠다드',
    desc: '고광택 루비 체리 펄 코트 · 골드 스월',
    model: 'assets/models/skins/ball_ruby_cherry_pearl.glb',
    thumb: 'assets/img/skins/ball_ruby_cherry_pearl.webp',
    author: 'local.yany', license: 'CC BY 4.0', source: 'https://sketchfab.com/3d-models/bowling-ball-e66623ee44054224ace88b09ba640c28',
  },
  {
    id: 'aurora_gradient', name: '오로라 그라디언트', price: 300, tier: '프리미엄',
    desc: '시안 → 옐로 → 오렌지 오로라 그라디언트',
    model: 'assets/models/skins/ball_aurora_gradient.glb',
    thumb: 'assets/img/skins/ball_aurora_gradient.webp',
    author: 'Anthony Yanez (Yanez Designs)', license: 'CC BY 4.0', source: 'https://sketchfab.com/3d-models/bowling-balls-a804776436c24d80823429bc5602d201',
  },
  {
    id: 'royal_sapphire', name: '로열 사파이어', price: 340, tier: '프리미엄',
    desc: '딥 사파이어 블루 클리어코트 · 핑거홀 3구 · 스펙큘러/클리어코트 PBR',
    model: 'assets/models/skins/ball_royal_sapphire.glb',
    thumb: 'assets/img/skins/ball_royal_sapphire.webp',
    author: 'Mwkm_XR', license: 'CC BY 4.0', source: 'https://sketchfab.com/3d-models/bowling-ball-5310d88d62fd4a51b22d9f2096a1dcfc',
  },
  {
    id: 'copper_stone', name: '코퍼 스톤', price: 380, tier: '프리미엄',
    desc: '구리빛 천연석 마블 무늬 · 펄 메탈릭',
    model: 'assets/models/skins/ball_copper_stone.glb',
    thumb: 'assets/img/skins/ball_copper_stone.webp',
    author: 'Anthony Yanez (Yanez Designs)', license: 'CC BY 4.0', source: 'https://sketchfab.com/3d-models/bowling-balls-a804776436c24d80823429bc5602d201',
  },
  {
    id: 'teal_nebula', name: '티얼 네뷸라', price: 420, tier: '프로',
    desc: '청록 성운 스페클 갤럭시 · 펄 메탈릭',
    model: 'assets/models/skins/ball_teal_nebula.glb',
    thumb: 'assets/img/skins/ball_teal_nebula.webp',
    author: 'Anthony Yanez (Yanez Designs)', license: 'CC BY 4.0', source: 'https://sketchfab.com/3d-models/bowling-balls-a804776436c24d80823429bc5602d201',
  },
  {
    id: 'black_gold_marble', name: '블랙 골드 마블', price: 520, tier: '프로',
    desc: '흑요석 블랙 + 리얼 골드 베인 마블 · 미러 클리어코트',
    model: 'assets/models/skins/ball_black_gold_marble.glb',
    thumb: 'assets/img/skins/ball_black_gold_marble.webp',
    author: 'Criistinaa', license: 'CC BY 4.0', source: 'https://sketchfab.com/3d-models/bowling-ball-664993ff7089406ba26ced51ce4cbe1b',
  },
];

export const SKIN_KINDS = { cue: CUE_SKINS, ball: BALL_SKINS };
export const SKIN_KIND_LABEL = { cue: '당구 큐대', ball: '볼링공' };

export function skinList(kind) { return SKIN_KINDS[kind] || []; }
export function findSkin(kind, id) { return skinList(kind).find((s) => s.id === id) || null; }
export function defaultSkinId(kind) { const l = skinList(kind); return l.length ? l[0].id : null; }
/** Every valid id for a kind (defaults first). */
export function skinIds(kind) { return skinList(kind).map((s) => s.id); }
/** v1.6 — true when this skin is drawn from a real .glb model (v2.0.5: every skin is). */
export function isModelSkin(skin) { return !!(skin && skin.model); }
/** count of real 3D (.glb) skins in a kind's catalog. */
export function modelSkinCount(kind) { return skinList(kind).filter(isModelSkin).length; }
/** v2.0.5 — a sellable shop skin needs a real .glb model AND its real 3D WebP thumbnail. */
export function is3DShopSkin(skin) { return !!(skin && skin.model && skin.thumb); }
