/*
 * CUE & LANE v1.3 — ID / password accounts over Firebase Realtime Database + coin wallet + skin shop logic.
 *
 *   RTDB namespace:  /cue-and-lane/users/{normalizedId}
 *     { id, norm, salt, hash, profile, createdAt, updatedAt }
 *   Nothing else in the database is touched (the online rooms live under /cue-and-lane/rooms).
 *
 * Security: the password is NEVER stored. Only a salted SHA-256 hash of `id + ":" + salt + ":" + password`
 * (Web Crypto SHA-256) is written to the database. The session keeps only the normalized id in localStorage.
 *
 * All game/coin/shop rules below are pure functions so they run in Node for the unit tests.
 */
import { FB_BASE } from './net.js?v=2.1.5';
import { CUE_SKINS, BALL_SKINS, findSkin, skinList } from './skins.js?v=2.1.5';
import { freshProgress, normalizeProgress, mergeProgress, claimDaily as progClaimDaily, recordMatch as progRecordMatch, claimPassLevel as progClaimPass, clearBoss as progClearBoss, equipTitle as progEquipTitle, kstDateKey } from './progression.js?v=2.1.5';
import { DEFAULT_TITLE_ID, findTitle, isTitleId, sortTitles, computeAutoTitles } from './titles.js?v=2.1.5';
import { dealPrice, dealFor } from './deals.js?v=2.1.5';

export const USERS_ROOT = '/cue-and-lane/users';
export const SESSION_KEY = 'cue_lane_session_v1';
export const GUEST_KEY = 'cue_lane_guest_v1';
export const PROFILE_PREFIX = 'cue_lane_profile_v1_';

const NICK_MAX = 12;

/* ------------------------------ identity helpers ------------------------------ */

export function normId(id) { return String(id == null ? '' : id).trim().toLowerCase(); }

export function validateId(id) {
  const n = normId(id);
  if (n.length < 3) return '아이디는 3글자 이상이어야 합니다.';
  if (n.length > 16) return '아이디는 16글자 이하로 정해 주세요.';
  if (!/^[a-z0-9_.]+$/.test(n)) return '아이디는 영문·숫자·_·.만 쓸 수 있습니다.';
  return null;
}

export function validatePassword(pw) {
  const s = String(pw == null ? '' : pw);
  if (s.length < 4) return '비밀번호는 4자리 이상이어야 합니다.';
  if (s.length > 32) return '비밀번호는 32자리 이하로 정해 주세요.';
  if (!s.trim()) return '비밀번호를 입력해 주세요.';
  return null;
}

export function cleanNick(n) {
  const s = String(n == null ? '' : n).replace(/\s+/g, ' ').trim().slice(0, NICK_MAX);
  return s || '플레이어';
}

export function validateNick(n) {
  const s = String(n == null ? '' : n).trim();
  if (s.length < 2) return '닉네임은 2글자 이상이어야 합니다.';
  if ([...s].length > NICK_MAX) return `닉네임은 ${NICK_MAX}글자 이하로 정해 주세요.`;
  return null;
}

/* ------------------------------ hashing (Web Crypto SHA-256) ------------------------------ */

function hex(buf) {
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomSalt() {
  try {
    const arr = new Uint8Array(16);
    if (globalThis.crypto && crypto.getRandomValues) { crypto.getRandomValues(arr); return hex(arr); }
  } catch (_) {}
  let s = '';
  for (let i = 0; i < 32; i++) s += Math.floor(Math.random() * 16).toString(16);
  return s;
}

/** Only used when crypto.subtle is missing (non-secure context). GitHub Pages is HTTPS, so normally unused. */
function fallbackDigest(str) {
  let h1 = 0xdeadbeef ^ str.length, h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const out = (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  let x = 0x811c9dc5;
  for (let i = 0; i < out.length; i++) { x ^= out.charCodeAt(i); x = Math.imul(x, 0x01000193); }
  return 'fallback$' + out + (x >>> 0).toString(16).padStart(8, '0');
}

/** Salted SHA-256 of `id + ":" + salt + ":" + password` (id normalized). */
export async function hashPassword(id, salt, pw) {
  const input = `${normId(id)}:${salt}:${pw}`;
  try {
    if (globalThis.crypto && crypto.subtle && globalThis.TextEncoder) {
      const data = new TextEncoder().encode(input);
      const digest = await crypto.subtle.digest('SHA-256', data);
      return 'sha256$' + hex(digest);
    }
  } catch (_) {}
  return fallbackDigest(input);
}

export async function verifyPassword(id, salt, hash, pw) {
  if (!hash || !salt) return false;
  const h = await hashPassword(id, salt, pw);
  return h === hash;
}

/* ------------------------------ profile shape ------------------------------ */

export function freshProfile(nick) {
  return {
    nick: cleanNick(nick),
    coins: 0,
    owned: { cue: [CUE_SKINS[0].id], ball: [BALL_SKINS[0].id] },
    equipped: { cue: CUE_SKINS[0].id, ball: BALL_SKINS[0].id },
    stats: {
      pool: { games: 0, wins: 0, losses: 0, best: 0, points: 0, scoredGames: 0 },
      bowl: { games: 0, wins: 0, losses: 0, high: 0, total: 0, strikes: 0, spares: 0 },
      spare: { runs: 0, cleared: 0, best: 0 },
    },
    progress: freshProgress(),   // v1.6: daily reward · battle pass · bosses · titles
    // v2.0.5: 칭호 36종 — 보유 목록과 장착 칭호(없으면 null). 기존 계정에 없어도 안전한 기본값.
    titles: [DEFAULT_TITLE_ID],
    equippedTitle: null,
    createdAt: 0,
    updatedAt: 0,
  };
}

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0; };
const uniq = (a) => Array.from(new Set(a));

/** Tolerant normalizer: fills missing fields, drops unknown skins, clamps numbers. */
export function normalizeProfile(raw) {
  const p = freshProfile(raw && raw.nick);
  if (!raw || typeof raw !== 'object') return p;
  p.coins = num(raw.coins);
  for (const kind of ['cue', 'ball']) {
    const valid = skinList(kind).map((s) => s.id);
    const def = valid[0];
    const owned = Array.isArray(raw.owned && raw.owned[kind]) ? raw.owned[kind] : [];
    const set = uniq([def, ...owned.filter((id) => valid.includes(id))]);
    p.owned[kind] = valid.filter((id) => set.includes(id));   // deterministic catalog order
    const eq = raw.equipped && raw.equipped[kind];
    p.equipped[kind] = p.owned[kind].includes(eq) ? eq : def;
  }
  const rs = raw.stats || {};
  const rp = rs.pool || {}, rb = rs.bowl || {}, rsp = rs.spare || {};
  p.stats.pool = { games: num(rp.games), wins: num(rp.wins), losses: num(rp.losses), best: num(rp.best), points: num(rp.points), scoredGames: num(rp.scoredGames) };
  p.stats.bowl = { games: num(rb.games), wins: num(rb.wins), losses: num(rb.losses), high: num(rb.high), total: num(rb.total), strikes: num(rb.strikes), spares: num(rb.spares) };
  p.stats.spare = { runs: num(rsp.runs), cleared: num(rsp.cleared), best: num(rsp.best) };
  p.progress = normalizeProgress(raw.progress);
  // v2.0.5: 칭호 — 최상위 titles / equippedTitle (없던 기존 계정은 progress.titles · progress.title 에서 안전하게 흡수)
  const rawTitles = [];
  if (Array.isArray(raw.titles)) rawTitles.push(...raw.titles);
  if (raw.progress && Array.isArray(raw.progress.titles)) rawTitles.push(...raw.progress.titles);
  p.titles = sortTitles([DEFAULT_TITLE_ID, ...rawTitles, ...computeAutoTitles(p)]);
  const legacyEq = raw.equippedTitle !== undefined && raw.equippedTitle !== null
    ? raw.equippedTitle
    : (raw.progress && raw.progress.title ? raw.progress.title : null);
  p.equippedTitle = (legacyEq && isTitleId(legacyEq) && p.titles.includes(legacyEq)) ? legacyEq : null;
  p.createdAt = num(raw.createdAt); p.updatedAt = num(raw.updatedAt);
  return p;
}

export function cloneProfile(p) { return JSON.parse(JSON.stringify(normalizeProfile(p))); }

/** Stable payload written to the database (no derived fields, fixed key order). */
export function serializeProfile(profile) {
  const p = normalizeProfile(profile);
  return {
    nick: p.nick,
    coins: p.coins,
    owned: { cue: p.owned.cue.slice(), ball: p.owned.ball.slice() },
    equipped: { cue: p.equipped.cue, ball: p.equipped.ball },
    stats: {
      pool: { ...p.stats.pool },
      bowl: { ...p.stats.bowl },
      spare: { ...p.stats.spare },
    },
    progress: normalizeProgress(p.progress),
    titles: p.titles.slice(),
    equippedTitle: p.equippedTitle || null,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

export function profileAverages(profile) {
  const p = normalizeProfile(profile);
  const poolAvg = p.stats.pool.scoredGames ? Math.round((p.stats.pool.points / p.stats.pool.scoredGames) * 10) / 10 : 0;
  const bowlAvg = p.stats.bowl.games ? Math.round((p.stats.bowl.total / p.stats.bowl.games) * 10) / 10 : 0;
  return { poolAvg, bowlAvg };
}

/* ------------------------------ coin rules ------------------------------ */

export const COIN_RULES = {
  poolWin: 45,          // 8볼 / 9볼 승리
  poolCaromWin: 55,     // 3쿠션 / 4구 목표 점수 달성
  poolDraw: 15,
  poolLoss: 8,
  bowlGame: 20,         // 볼링 1게임 완료
  bowlWin: 15,          // 대전(AI/2인/온라인) 승리 보너스
  bowlDraw: 6,
  bowlLoss: 4,
  strike: 5,            // 스트라이크 보너스 (최대 12개)
  spare: 3,             // 스페어 보너스 (최대 12개)
  markCap: 12,
  spareStage: 15,       // 스페어 챌린지 1단계 클리어
  spareAllClear: 50,    // 5단계 올클리어 보너스
};

const sumItems = (items) => items.reduce((a, b) => a + (b.coins | 0), 0);

/** Count strikes / spares of one bowler's 10-frame scorecard (`rolls[frame] = [pins,...]`). */
export function countBowlingMarks(rolls) {
  let strikes = 0, spares = 0;
  if (!Array.isArray(rolls)) return { strikes: 0, spares: 0 };
  for (let f = 0; f < Math.min(9, rolls.length); f++) {
    const r = rolls[f] || [];
    if (r[0] === 10) strikes++;
    else if (r.length >= 2 && r[0] + r[1] === 10) spares++;
  }
  const t = rolls[9] || [];
  if (t.length) {
    if (t[0] === 10) {
      strikes++;
      if (t[1] === 10) strikes++;
      else if (t.length >= 3 && t[1] + t[2] === 10) spares++;
      if (t[1] === 10 && t[2] === 10) strikes++;
    } else if (t.length >= 2) {
      if (t[0] + t[1] === 10) spares++;
    }
  }
  return { strikes: Math.min(strikes, COIN_RULES.markCap), spares: Math.min(spares, COIN_RULES.markCap) };
}

/** Pool match reward: { coins, items:[{label, coins}] } */
export function awardPool({ mode, winner, solo } = {}) {
  const items = [];
  if (solo) return { coins: 0, items };
  const carom = mode === '3cushion' || mode === '4ball';
  if (winner === 0) items.push({ label: carom ? '목표 점수 달성' : '경기 승리', coins: carom ? COIN_RULES.poolCaromWin : COIN_RULES.poolWin });
  else if (winner === -1) items.push({ label: '무승부', coins: COIN_RULES.poolDraw });
  else items.push({ label: '참가 보상', coins: COIN_RULES.poolLoss });
  return { coins: sumItems(items), items };
}

/** Bowling reward: { coins, items, strikes?, spares?, cleared? } */
export function awardBowling({ mode = 'classic', winner = -1, players = 1, games = 1, rolls = null, stageResults = null } = {}) {
  const items = [];
  if (mode === 'spare') {
    const res = Array.isArray(stageResults) ? stageResults : [];
    const cleared = res.filter(Boolean).length;
    if (cleared > 0) items.push({ label: `스페어 클리어 ×${cleared}`, coins: cleared * COIN_RULES.spareStage });
    if (cleared >= 5) items.push({ label: '스페어 챌린지 올클리어', coins: COIN_RULES.spareAllClear });
    return { coins: sumItems(items), items, cleared };
  }
  const g = Math.max(1, Math.min(5, games | 0 || 1));
  items.push({ label: `볼링 ${g}게임 완료`, coins: g * COIN_RULES.bowlGame });
  if (players > 1 && winner === 0) items.push({ label: '승리 보너스', coins: COIN_RULES.bowlWin });
  else if (players > 1 && winner === -1) items.push({ label: '무승부', coins: COIN_RULES.bowlDraw });
  const m = countBowlingMarks(rolls);
  if (m.strikes) items.push({ label: `스트라이크 ×${m.strikes}`, coins: m.strikes * COIN_RULES.strike });
  if (m.spares) items.push({ label: `스페어 ×${m.spares}`, coins: m.spares * COIN_RULES.spare });
  return { coins: sumItems(items), items, strikes: m.strikes, spares: m.spares };
}

/** Apply a finished pool game to a profile (pure): stats + coins. */
export function applyPoolGame(profile, info = {}) {
  const p = cloneProfile(profile);
  const st = p.stats.pool;
  const carom = info.mode === '3cushion' || info.mode === '4ball';
  const score = num(info.score);
  if (!info.solo) {
    st.games += 1;
    if (info.winner === 0) st.wins += 1; else if (info.winner === 1) st.losses += 1;
    if (carom) { st.points += score; st.scoredGames += 1; st.best = Math.max(st.best, score); }
  }
  const award = awardPool(info);
  p.coins += award.coins;
  // v2.0.5: stats changed after the clone — refresh stat-achievement titles (영웅 칭호 즉시 획득)
  p.titles = sortTitles([...(p.titles || []), ...computeAutoTitles(p)]);
  return { ok: true, profile: p, award };
}

/** Apply a finished bowling session (classic / spare challenge) to a profile (pure). */
export function applyBowlingGame(profile, info = {}) {
  const p = cloneProfile(profile);
  const award = awardBowling(info);
  if (info.mode === 'spare') {
    const res = Array.isArray(info.stageResults) ? info.stageResults : [];
    const cleared = res.filter(Boolean).length;
    p.stats.spare.runs += 1;
    p.stats.spare.cleared += cleared;
    p.stats.spare.best = Math.max(p.stats.spare.best, cleared);
  } else {
    const b = p.stats.bowl;
    const games = Math.max(1, Math.min(5, info.games | 0 || 1));
    const score = num(info.score);
    b.games += games; b.total += score; b.high = Math.max(b.high, score);
    if ((info.players | 0) > 1) { if (info.winner === 0) b.wins += 1; else if (info.winner === 1) b.losses += 1; }
    const m = countBowlingMarks(info.rolls);
    b.strikes += m.strikes; b.spares += m.spares;
  }
  p.coins += award.coins;
  // v2.0.5: refresh stat-achievement titles right after the box score changes
  p.titles = sortTitles([...(p.titles || []), ...computeAutoTitles(p)]);
  return { ok: true, profile: p, award };
}

/* ------------------------------ skin shop (pure) ------------------------------ */

export function ownsSkin(profile, kind, id) {
  return !!(profile && profile.owned && Array.isArray(profile.owned[kind]) && profile.owned[kind].includes(id));
}

/**
 * v2.0.5 — today's real price for a shop item: 오늘의 할인(dealPrice) 이 있으면 그 가격, 없으면 원가.
 * `dateKey` 가 없으면(null/undefined) 정가를 쓴다 — store 는 항상 KST 날짜 키를 넘겨 실제 차감도 같은 할인가를 쓴다.
 */
export function priceToday(kind, id, regularPrice, dateKey) {
  if (!dateKey) return { price: regularPrice, pct: 0 };
  const d = dealFor(kind, id, dateKey);
  if (d && d.price < regularPrice) return { price: d.price, pct: d.pct };
  return { price: regularPrice, pct: 0 };
}

/** Buy a skin with coins. Blocks duplicates and insufficient balance. Auto-equips on success.
 *  v2.0.5: a KST dateKey applies today's 오늘의 할인 price (the exact same deterministic deal price shown in the popup). */
export function buySkin(profile, kind, id, dateKey) {
  const skin = findSkin(kind, id);
  if (!skin) return { ok: false, error: '없는 스킨입니다.', profile };
  const p = cloneProfile(profile);
  if (ownsSkin(p, kind, id)) return { ok: false, error: '이미 보유한 스킨입니다.', profile: p };
  const { price, pct } = priceToday(kind, id, skin.price, dateKey);
  if (p.coins < price) return { ok: false, error: `코인이 부족합니다. (필요 ${price} · 보유 ${p.coins})`, profile: p };
  p.coins -= price;
  p.owned[kind].push(id);
  p.equipped[kind] = id;
  return { ok: true, profile: p, skin, price, pct, discounted: pct > 0 };
}

/** Equip an owned skin. */
export function equipSkin(profile, kind, id) {
  const skin = findSkin(kind, id);
  if (!skin) return { ok: false, error: '없는 스킨입니다.', profile };
  const p = cloneProfile(profile);
  if (!ownsSkin(p, kind, id)) return { ok: false, error: '아직 보유하지 않은 스킨입니다.', profile: p };
  p.equipped[kind] = id;
  return { ok: true, profile: p, skin };
}

/* ------------------------------ v2.0.5 — titles (pure) ------------------------------ */

/** Owned titles of a profile (always includes the default title). */
export function titleList(profile) { return (profile && Array.isArray(profile.titles)) ? profile.titles.slice() : [DEFAULT_TITLE_ID]; }

/** Grant every auto-earned title (stat achievements + claimed pass rewards). Returns newly added ids. */
export function grantAutoTitles(profile) {
  const p = cloneProfile(profile);
  const before = new Set(profile && Array.isArray(profile.titles) ? profile.titles : []);
  const added = p.titles.filter((id) => !before.has(id));
  return { profile: p, added };
}

/** Buy a coin title (오늘의 할인 price applied when dateKey is given). Auto-equips on success. */
export function buyTitle(profile, id, dateKey) {
  const t = findTitle(id);
  if (!t) return { ok: false, error: '없는 칭호입니다.', profile };
  const p = cloneProfile(profile);
  if (p.titles.includes(id)) return { ok: false, error: '이미 보유한 칭호입니다.', profile: p };
  if (t.unlock !== 'buy' || !(t.price > 0)) return { ok: false, error: '구매할 수 없는 칭호입니다.', profile: p };
  const { price, pct } = priceToday('title', id, t.price, dateKey);
  if (p.coins < price) return { ok: false, error: `코인이 부족합니다. (필요 ${price} · 보유 ${p.coins})`, profile: p };
  p.coins -= price;
  p.titles = sortTitles([...p.titles, id]);
  p.equippedTitle = id;
  return { ok: true, profile: p, title: t, price, pct, discounted: pct > 0 };
}

/** Equip an owned title (null → equip nothing). */
export function equipTitleFor(profile, id) {
  const p = cloneProfile(profile);
  if (!id) { p.equippedTitle = null; return { ok: true, profile: p, title: null }; }
  const t = findTitle(id);
  if (!t) return { ok: false, error: '없는 칭호입니다.', profile: p };
  if (!p.titles.includes(id)) return { ok: false, error: '아직 보유하지 않은 칭호입니다.', profile: p };
  p.equippedTitle = id;
  return { ok: true, profile: p, title: t };
}

/** Merge a guest local wallet into an account profile (coins + skins); clears the guest wallet. */
export function mergeGuestProfile(profile, guest) {
  const p = cloneProfile(profile);
  if (!guest || typeof guest !== 'object') return { profile: p, merged: false };
  const g = normalizeProfile(guest);
  const extraCue = g.owned.cue.filter((id) => !p.owned.cue.includes(id));
  const extraBall = g.owned.ball.filter((id) => !p.owned.ball.includes(id));
  const mergedProg = mergeProgress(p.progress, g.progress);
  const progChanged = JSON.stringify(mergedProg) !== JSON.stringify(normalizeProgress(p.progress));
  const mergedTitles = sortTitles([...(p.titles || []), ...(g.titles || [])]);
  const extraTitles = mergedTitles.filter((id) => !(p.titles || []).includes(id));
  if (!g.coins && !extraCue.length && !extraBall.length && !progChanged && !extraTitles.length) return { profile: p, merged: false };
  p.coins += g.coins;
  p.owned.cue = uniq([...p.owned.cue, ...g.owned.cue]);
  p.owned.ball = uniq([...p.owned.ball, ...g.owned.ball]);
  for (const kind of ['cue', 'ball']) {
    if (g.equipped[kind] && p.owned[kind].includes(g.equipped[kind])) p.equipped[kind] = g.equipped[kind];
  }
  p.progress = mergedProg;
  p.titles = mergedTitles;
  if (g.equippedTitle && mergedTitles.includes(g.equippedTitle)) p.equippedTitle = g.equippedTitle;
  return { profile: normalizeProfile(p), merged: true };
}

/* ------------------------------ Firebase REST ------------------------------ */

function memStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
function defaultStorage() {
  try { if (globalThis.localStorage) { globalThis.localStorage.getItem('__cl_probe'); return globalThis.localStorage; } } catch (_) {}
  return memStorage();
}

export function makeRtdbApi(base = FB_BASE, root = USERS_ROOT, fetchImpl = null) {
  const baseUrl = String(base).replace(/\/+$/, '') + root;
  const doFetch = fetchImpl || ((...a) => fetch(...a));
  async function req(method, norm, body, tries = 1, timeoutMs = 9000) {
    let lastErr = null;
    for (let i = 0; i < tries; i++) {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, timeoutMs) : 0;
      try {
        // GET must NOT use print=silent (it suppresses the response body); writes use it to keep replies short.
        const qs = method === 'GET' ? `?t=${Date.now()}` : '?print=silent';
        const res = await doFetch(`${baseUrl}/${encodeURIComponent(norm)}.json${qs}`, {
          method, cache: 'no-store', signal: ctrl ? ctrl.signal : undefined,
          headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        if (timer) clearTimeout(timer);
        const text = await res.text();
        if (res.status === 401 || res.status === 403) { const e = new Error('permission'); e.code = 'denied'; throw e; }
        if (!res.ok) { const e = new Error('http_' + res.status); e.code = 'http'; throw e; }
        if (!text) return null;
        try { return JSON.parse(text); } catch (_) { return null; }
      } catch (e) {
        if (timer) clearTimeout(timer);
        lastErr = e;
        if (e && e.code === 'denied') break;
        if (i < tries - 1) await new Promise((r) => setTimeout(r, 500 * (i + 1)));
      }
    }
    throw lastErr || new Error('offline');
  }
  return {
    get: (norm) => req('GET', norm, undefined, 3),
    put: (norm, rec) => req('PUT', norm, rec),
    patch: (norm, patch) => req('PATCH', norm, patch),
    del: (norm) => req('DELETE', norm),
  };
}

/* ------------------------------ account store ------------------------------ */

export function createStore({ storage, api, now = () => Date.now() } = {}) {
  const st = storage || defaultStorage();
  const remote = api || makeRtdbApi();
  const listeners = new Set();
  const state = { signedIn: false, id: null, profile: null, guest: true, syncing: false, lastError: '' };
  let pushTimer = 0;
  const titleNotices = [];   // v2.0.5: newly unlocked achievement titles waiting to be announced by the UI
  function noteNewTitles(before, after) {
    const old = new Set((before && Array.isArray(before.titles)) ? before.titles : []);
    const nowList = (after && Array.isArray(after.titles)) ? after.titles : [];
    for (const id of nowList) if (!old.has(id)) titleNotices.push(id);
  }

  const readJSON = (k) => { try { const s = st.getItem(k); return s ? JSON.parse(s) : null; } catch (_) { return null; } };
  const writeJSON = (k, v) => { try { st.setItem(k, JSON.stringify(v)); } catch (_) {} };

  function snapshot() {
    return { signedIn: state.signedIn, id: state.id, guest: state.guest, profile: state.profile, syncing: state.syncing, lastError: state.lastError };
  }
  function emit() { for (const fn of listeners) { try { fn(snapshot()); } catch (_) {} } }

  function loadGuest() {
    const g = readJSON(GUEST_KEY);
    return g ? normalizeProfile(g) : freshProfile('플레이어');
  }
  function adoptRecord(id, rec) {
    state.id = id;
    state.signedIn = true;
    state.guest = false;
    state.profile = rec && rec.profile ? normalizeProfile(rec.profile) : freshProfile((rec && rec.nickname) || id);
    writeJSON(PROFILE_PREFIX + id, state.profile);
  }
  function clearPush() { if (pushTimer) { clearTimeout(pushTimer); pushTimer = 0; } }

  function persist() {
    if (!state.profile) return;
    state.profile.updatedAt = now();
    if (state.signedIn && state.id) {
      writeJSON(PROFILE_PREFIX + state.id, state.profile);
      schedulePush();
    } else {
      writeJSON(GUEST_KEY, state.profile);
    }
  }

  function schedulePush() {
    if (!state.signedIn || !state.id) return;
    clearPush();
    pushTimer = setTimeout(() => { pushTimer = 0; pushNow().catch(() => {}); }, 500);
  }

  async function pushNow() {
    if (!state.signedIn || !state.id || !state.profile) return false;
    state.syncing = true; emit();
    try {
      await remote.patch(state.id, { id: state.id, profile: serializeProfile(state.profile), updatedAt: now() });
      state.lastError = '';
      return true;
    } catch (e) {
      state.lastError = (e && e.code) || 'offline';
      return false;
    } finally {
      state.syncing = false; emit();
    }
  }

  async function pullAndAdopt() {
    if (!state.signedIn || !state.id) return { ok: false };
    try {
      const rec = await remote.get(state.id);
      if (!rec || !rec.hash) { state.lastError = 'not_found'; return { ok: false, error: 'not_found' }; }
      const rp = rec.profile ? normalizeProfile(rec.profile) : null;
      if (rp && (!state.profile || (rp.updatedAt || 0) >= (state.profile.updatedAt || 0))) {
        state.profile = rp;
        writeJSON(PROFILE_PREFIX + state.id, state.profile);
      } else if (state.profile && (state.profile.updatedAt || 0) > (rp ? rp.updatedAt || 0 : 0)) {
        await pushNow();
      }
      state.lastError = '';
      emit();
      return { ok: true, profile: state.profile };
    } catch (e) {
      state.lastError = (e && e.code) || 'offline';
      return { ok: false, error: state.lastError };
    }
  }

  const store = {
    state,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    snapshot,
    profile() { return state.profile; },
    isSignedIn() { return state.signedIn; },
    id() { return state.id; },

    /** Restore the saved session (auto login) or the guest wallet. */
    async restore() {
      const sess = readJSON(SESSION_KEY);
      if (sess && sess.norm) {
        const cached = readJSON(PROFILE_PREFIX + sess.norm);
        if (cached) {
          state.signedIn = true; state.guest = false; state.id = sess.norm; state.profile = normalizeProfile(cached);
          emit();
          pullAndAdopt().catch(() => {});
          return state.profile;
        }
        try {
          const rec = await remote.get(sess.norm);
          if (rec && rec.hash) {
            writeJSON(SESSION_KEY, { norm: sess.norm, id: sess.norm, at: now() });
            adoptRecord(sess.norm, rec); emit(); return state.profile;
          }
        } catch (_) {}
        try { st.removeItem(SESSION_KEY); } catch (_) {}
      }
      state.signedIn = false; state.id = null; state.guest = true; state.profile = loadGuest(); emit();
      return state.profile;
    },

    async refresh() { return pullAndAdopt(); },

    async signup(rawId, pw, nick) {
      const eId = validateId(rawId); if (eId) return { ok: false, error: eId };
      const ePw = validatePassword(pw); if (ePw) return { ok: false, error: ePw };
      const eNick = validateNick(nick); if (eNick) return { ok: false, error: eNick };
      const norm = normId(rawId);
      let existing = null;
      try { existing = await remote.get(norm); }
      catch (e) { return { ok: false, error: (e && e.code === 'denied') ? '지금은 계정 서버에 접근할 수 없습니다.' : '서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.', code: (e && e.code) || 'offline' }; }
      if (existing && existing.hash) return { ok: false, error: '이미 사용 중인 아이디입니다.' };
      const salt = randomSalt();
      const hash = await hashPassword(norm, salt, pw);
      let profile = freshProfile(nick);
      profile.createdAt = now(); profile.updatedAt = now();
      const guest = loadGuest();
      const merged = mergeGuestProfile(profile, guest);
      profile = merged.profile;
      if (merged.merged) writeJSON(GUEST_KEY, freshProfile('플레이어'));
      const rec = { id: norm, salt, hash, profile: serializeProfile(profile), createdAt: now(), updatedAt: now() };
      try { await remote.put(norm, rec); }
      catch (e) { return { ok: false, error: '가입 정보를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.', code: (e && e.code) || 'offline' }; }
      writeJSON(SESSION_KEY, { norm, id: norm, at: now() });
      state.id = norm; state.signedIn = true; state.guest = false; state.profile = profile;
      writeJSON(PROFILE_PREFIX + norm, profile);
      emit();
      return { ok: true, profile, merged: merged.merged };
    },

    async login(rawId, pw) {
      const eId = validateId(rawId); if (eId) return { ok: false, error: eId };
      if (!pw) return { ok: false, error: '비밀번호를 입력해 주세요.' };
      const norm = normId(rawId);
      let rec = null;
      try { rec = await remote.get(norm); }
      catch (e) { return { ok: false, error: (e && e.code === 'denied') ? '지금은 계정 서버에 접근할 수 없습니다.' : '서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.', code: (e && e.code) || 'offline' }; }
      if (!rec || !rec.hash || !rec.salt) return { ok: false, error: '가입되지 않은 아이디입니다.' };
      const ok = await verifyPassword(norm, rec.salt, rec.hash, pw);
      if (!ok) return { ok: false, error: '비밀번호가 일치하지 않습니다.' };
      let profile = rec.profile ? normalizeProfile(rec.profile) : freshProfile((rec.nickname || norm));
      const merged = mergeGuestProfile(profile, loadGuest());
      profile = merged.profile;
      if (merged.merged) writeJSON(GUEST_KEY, freshProfile('플레이어'));
      writeJSON(SESSION_KEY, { norm, id: norm, at: now() });
      state.id = norm; state.signedIn = true; state.guest = false; state.profile = profile;
      writeJSON(PROFILE_PREFIX + norm, profile);
      emit();
      if (merged.merged) schedulePush();
      return { ok: true, profile, merged: merged.merged };
    },

    logout() {
      clearPush();
      try { st.removeItem(SESSION_KEY); } catch (_) {}
      state.signedIn = false; state.id = null; state.guest = true; state.lastError = '';
      state.profile = loadGuest();
      emit();
      return true;
    },

    rename(nick) {
      const e = validateNick(nick); if (e) return { ok: false, error: e };
      const p = cloneProfile(state.profile); p.nick = cleanNick(nick);
      state.profile = p; persist(); emit();
      return { ok: true, profile: p };
    },

    /** v2.0.5 — 오늘의 할인(KST 날짜 시드) 가격으로 실제 코인을 차감한다. */
    buy(kind, skinId) {
      const r = buySkin(state.profile, kind, skinId, kstDateKey(now()));
      if (r.ok) { state.profile = r.profile; persist(); emit(); }
      return r;
    },

    buyTitle(id) {
      const r = buyTitle(state.profile, id, kstDateKey(now()));
      if (r.ok) { state.profile = r.profile; persist(); emit(); }
      return r;
    },

    equip(kind, skinId) {
      const r = equipSkin(state.profile, kind, skinId);
      if (r.ok) { state.profile = r.profile; persist(); emit(); }
      return r;
    },

    recordPool(info) {
      const before = state.profile;
      const r = applyPoolGame(before, info);
      state.profile = r.profile; noteNewTitles(before, r.profile); persist(); emit();
      return r.award;
    },

    recordBowling(info) {
      const before = state.profile;
      const r = applyBowlingGame(before, info);
      state.profile = r.profile; noteNewTitles(before, r.profile); persist(); emit();
      return r.award;
    },

    /* ---------- v1.6 solo progression (all stored in profile.progress → synced to RTDB) ---------- */
    claimDaily() {
      const r = progClaimDaily(state.profile.progress, kstDateKey(now()));
      if (!r.ok) return r;
      const p = cloneProfile(state.profile);
      p.progress = r.progress; p.coins = Math.max(0, p.coins + r.reward);
      state.profile = p; persist(); emit();
      return { ...r, coins: p.coins };
    },
    recordMatchProgress(info) {
      const r = progRecordMatch(state.profile.progress, info, kstDateKey(now()));
      const p = cloneProfile(state.profile);
      p.progress = r.progress;
      state.profile = p; persist(); emit();
      return r;
    },
    claimPassLevel(level) {
      const before = state.profile;
      const r = progClaimPass(before.progress, level);
      if (!r.ok) return r;
      const p = cloneProfile(before);
      p.progress = r.progress; p.coins = Math.max(0, p.coins + (r.reward.coins || 0));
      // v2.0.5: pass reward title lands in profile.titles (auto-earned from the claimed level) and auto-equips
      p.titles = sortTitles([...p.titles, ...computeAutoTitles(p)]);
      if (r.reward.title && p.titles.includes(r.reward.title)) p.equippedTitle = r.reward.title;
      state.profile = p; noteNewTitles(before, p); persist(); emit();
      return { ...r, coins: p.coins };
    },
    clearBoss(sport, stage) {
      const before = state.profile;
      const r = progClearBoss(before.progress, sport, stage);
      if (!r.ok) return r;
      const p = cloneProfile(before);
      p.progress = r.progress; p.coins = Math.max(0, p.coins + (r.reward || 0));
      state.profile = p; noteNewTitles(before, p); persist(); emit();
      return { ...r, coins: p.coins };
    },
    /** v2.0.5 — 칭호 장착/해제 (null 이면 해제). 보유하지 않은 칭호는 거절. */
    equipTitle(id) {
      const r = equipTitleFor(state.profile, id);
      if (!r.ok) return r;
      state.profile = r.profile; persist(); emit();
      return r;
    },
    /** v2.0.5 — 전적·패스 달성 칭호를 즉시 재계산해 반영. Returns newly unlocked ids. */
    syncTitles() {
      const before = state.profile;
      const p = cloneProfile(before);
      const old = new Set((before && before.titles) || []);
      const added = p.titles.filter((id) => !old.has(id));
      if (added.length) { state.profile = p; noteNewTitles(before, p); persist(); emit(); }
      return added;
    },
    /** v2.0.5 — 아직 알리지 않은 새 칭호 획득 알림을 꺼내 간다 (UI 토스트용). */
    takeTitleNotices() { return titleNotices.splice(0, titleNotices.length); },

    /** v1.5: grant / deduct coins (mail rewards, redeem codes, admin adjustments). Returns the new balance. */
    addCoins(delta) {
      const p = cloneProfile(state.profile);
      p.coins = Math.max(0, Math.floor((Number(p.coins) || 0) + (Number(delta) || 0)));
      state.profile = p; persist(); emit();
      return p.coins;
    },
    adjustCoins(delta) { return this.addCoins(delta); },

    /** Force an immediate cloud write (used by QA and on page hide). */
    async flush() { clearPush(); return pushNow(); },
  };
  return store;
}

/** Browser singleton (safe to import in Node — nothing is fetched until called). */
export const store = createStore();
