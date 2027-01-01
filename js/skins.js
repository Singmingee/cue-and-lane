/*
 * CUE & LANE v1.3 — cue stick & bowling ball skin catalog (pure data, no DOM).
 * Shared by the shop UI (prices / names / 2D previews) and the 3D scenes (pool-scene / bowling-scene).
 *   look.*  → colours + material numbers read by the scenes
 *   every price is 0 (default owned) or a coin price earned from matches (see account.js COIN_RULES)
 */

export const CUE_KIND = 'cue';
export const BALL_KIND = 'ball';

export const CUE_SKINS = [
  {
    id: 'classic_maple', name: '클래식 메이플', price: 0, tier: '기본',
    desc: '천연 메이플 원목 · 다크 인레이 · 브라스 링',
    look: {
      shaft: '#d8b172', shaftMap: 'wood', shaftRough: 0.36, shaftMetal: 0.04,
      forearm: '#c9964f', forearmPattern: 'diamond', inlay: '#4a2b16', forearmRough: 0.38, forearmMetal: 0.04,
      wrap: '#e7dfcd', wrapRough: 0.78, wrapMetal: 0.0,
      butt: '#3b2414', buttMap: 'wood', buttRough: 0.38, buttMetal: 0.02,
      ring: '#c9a45c', ringMetal: 0.9, ringRough: 0.3,
      ferrule: '#f3efe2', ferruleRough: 0.42, ferruleMetal: 0.0,
      tip: '#2a4f8a', tipRough: 0.85,
      clearcoat: 0.35, env: 1.0,
    },
  },
  {
    id: 'obsidian_carbon', name: '옵시디언 카본', price: 180, tier: '스탠다드',
    desc: '매트 블랙 카본 위브 · 브라스 링',
    look: {
      shaft: '#1a1d22', shaftMap: 'carbon', shaftRough: 0.56, shaftMetal: 0.08,
      forearm: '#121418', forearmPattern: 'carbon_brass', inlay: '#c9a45c', forearmRough: 0.55, forearmMetal: 0.1,
      wrap: '#0c0d10', wrapRough: 0.66, wrapMetal: 0.0,
      butt: '#101216', buttMap: 'carbon', buttRough: 0.5, buttMetal: 0.1,
      ring: '#c9a45c', ringMetal: 0.95, ringRough: 0.26,
      ferrule: '#20242a', ferruleRough: 0.5, ferruleMetal: 0.15,
      tip: '#2e5f9e', tipRough: 0.85,
      clearcoat: 0.12, env: 0.9,
    },
  },
  {
    id: 'emerald_royal', name: '에메랄드 로얄', price: 240, tier: '프리미엄',
    desc: '딥 그린 우드 · 골드 페룰 · 골드 인레이',
    look: {
      shaft: '#1d5a3c', shaftMap: 'wood', shaftRough: 0.3, shaftMetal: 0.05,
      forearm: '#14472f', forearmPattern: 'gold_ring', inlay: '#e2bd6a', forearmRough: 0.3, forearmMetal: 0.06,
      wrap: '#0e1512', wrapRough: 0.8, wrapMetal: 0.0,
      butt: '#0d2a1d', buttMap: 'wood', buttRough: 0.32, buttMetal: 0.05,
      ring: '#e2bd6a', ringMetal: 0.95, ringRough: 0.22,
      ferrule: '#e2bd6a', ferruleRough: 0.24, ferruleMetal: 0.95,
      tip: '#2a4f8a', tipRough: 0.85,
      clearcoat: 0.55, env: 1.1,
    },
  },
  {
    id: 'burgundy_mahogany', name: '버건디 마호가니', price: 300, tier: '프리미엄',
    desc: '짙은 와인 마호가니 · 아이보리 팁 · 아이보리 인레이',
    look: {
      shaft: '#7d2a33', shaftMap: 'wood', shaftRough: 0.3, shaftMetal: 0.04,
      forearm: '#5a1722', forearmPattern: 'ivory_band', inlay: '#efe6d0', forearmRough: 0.3, forearmMetal: 0.04,
      wrap: '#1b1012', wrapRough: 0.8, wrapMetal: 0.0,
      butt: '#3a0e16', buttMap: 'wood', buttRough: 0.3, buttMetal: 0.03,
      ring: '#d9cba8', ringMetal: 0.8, ringRough: 0.3,
      ferrule: '#efe6d0', ferruleRough: 0.36, ferruleMetal: 0.0,
      tip: '#efe6d0', tipRough: 0.7,
      clearcoat: 0.5, env: 1.05,
    },
  },
  {
    id: 'champagne_brass', name: '샴페인 브라스', price: 380, tier: '프로',
    desc: '새틴 골드 · 실버 링 메탈릭 프로 큐',
    look: {
      shaft: '#c8b273', shaftMap: 'brushed', shaftRough: 0.34, shaftMetal: 0.85,
      forearm: '#b8974f', forearmPattern: 'pinstripe', inlay: '#e6e6e6', forearmRough: 0.32, forearmMetal: 0.88,
      wrap: '#2a2620', wrapRough: 0.7, wrapMetal: 0.05,
      butt: '#9c7d3c', buttMap: 'brushed', buttRough: 0.3, buttMetal: 0.9,
      ring: '#e3e3e3', ringMetal: 1.0, ringRough: 0.18,
      ferrule: '#e8e5da', ferruleRough: 0.3, ferruleMetal: 0.3,
      tip: '#2a4f8a', tipRough: 0.85,
      clearcoat: 0.4, env: 1.25,
    },
  },
  {
    id: 'titanium_chrome', name: '티타늄 크롬', price: 480, tier: '프로',
    desc: '고광택 다크 크롬 · 크롬 링 슬릭 큐',
    look: {
      shaft: '#3a3f47', shaftMap: 'chrome', shaftRough: 0.08, shaftMetal: 1.0,
      forearm: '#2b3037', forearmPattern: 'chrome_lines', inlay: '#d9dde3', forearmRough: 0.08, forearmMetal: 1.0,
      wrap: '#101114', wrapRough: 0.62, wrapMetal: 0.1,
      butt: '#22262c', buttMap: 'chrome', buttRough: 0.07, buttMetal: 1.0,
      ring: '#d9dde3', ringMetal: 1.0, ringRough: 0.1,
      ferrule: '#c9ced6', ferruleRough: 0.12, ferruleMetal: 0.9,
      tip: '#2a4f8a', tipRough: 0.85,
      clearcoat: 0.8, env: 1.4,
    },
  },
];

export const BALL_SKINS = [
  {
    id: 'midnight_blue', name: '미드나잇 블루', price: 0, tier: '기본',
    desc: '오리지널 딥 네이비 클리어코트',
    look: { original: true, base: '#0a0e2a', base2: '#141c4d', swirl: '#2a3a86', swirl2: '#070a1f', metal: 0.15, rough: 0.12, clearcoatRough: 0.05, env: 1.4 },
  },
  {
    id: 'cherry_red_pearl', name: '체리 레드 펄', price: 160, tier: '스탠다드',
    desc: '고광택 진홍 펄 코트',
    look: { base: '#b3121f', base2: '#e02a34', swirl: '#ff6d72', swirl2: '#6d0710', metal: 0.12, rough: 0.1, clearcoatRough: 0.04, env: 1.5 },
  },
  {
    id: 'obsidian_gold', name: '옵시디언 골드', price: 220, tier: '스탠다드',
    desc: '블랙 + 골드 마블 스월',
    look: { base: '#0d0d10', base2: '#1d1a16', swirl: '#d8a94a', swirl2: '#8a6520', metal: 0.35, rough: 0.1, clearcoatRough: 0.04, env: 1.6 },
  },
  {
    id: 'emerald_marble', name: '에메랄드 마블', price: 280, tier: '프리미엄',
    desc: '딥 그린 펄 스월',
    look: { base: '#0a3a2a', base2: '#12694a', swirl: '#5fd6a4', swirl2: '#052018', metal: 0.18, rough: 0.1, clearcoatRough: 0.04, env: 1.5 },
  },
  {
    id: 'titanium_silver', name: '티타늄 실버', price: 360, tier: '프리미엄',
    desc: '메탈릭 실버 프로 볼',
    look: { base: '#8d949c', base2: '#dfe4ea', swirl: '#f7fafc', swirl2: '#5c636b', metal: 0.88, rough: 0.2, clearcoatRough: 0.08, env: 1.8 },
  },
  {
    id: 'amber_sunset', name: '앰버 선셋', price: 460, tier: '프로',
    desc: '오렌지-골드 그라데이션 펄',
    look: { base: '#d1560c', base2: '#ffb03a', swirl: '#ffe08a', swirl2: '#8f1d0a', metal: 0.3, rough: 0.1, clearcoatRough: 0.04, env: 1.6 },
  },
];

export const SKIN_KINDS = { cue: CUE_SKINS, ball: BALL_SKINS };
export const SKIN_KIND_LABEL = { cue: '당구 큐대', ball: '볼링공' };

export function skinList(kind) { return SKIN_KINDS[kind] || []; }
export function findSkin(kind, id) { return skinList(kind).find((s) => s.id === id) || null; }
export function defaultSkinId(kind) { const l = skinList(kind); return l.length ? l[0].id : null; }
/** Every valid id for a kind (defaults first). */
export function skinIds(kind) { return skinList(kind).map((s) => s.id); }
