/*
 * CUE & LANE v1.6 — solo progression (pure data + functions, no DOM, runs in Node for tests).
 *
 *   1) DAILY REWARD — 7-day attendance cycle: 30 / 45 / 60 / 80 / 100 / 120 / 200 coins.
 *      one claim per day (KST date key), consecutive-day streak, missed day resets the cycle.
 *   2) BATTLE PASS — 15 free levels. XP from matches, wins, strikes/spares (bowling) and pots /
 *      scoring streaks (pool) + three rotating daily missions. Each level pays coins and/or a title.
 *   3) BOSS BATTLES — 5 stages each for pool and bowling (루키 → 아마추어 → 클럽 챔피언 → 마스터 →
 *      그랜드 마스터). Beating a boss unlocks the next one and pays a big coin reward.
 *
 * Everything lives inside the account profile (`profile.progress`) so it syncs to Firebase RTDB
 * through the existing serialize/normalize profile path, and works for the guest wallet too.
 */

import { TITLE_LIST, findTitle, titleName as catalogTitleName } from './titles.js?v=2.0.5';

export const DAILY_REWARDS = [30, 45, 60, 80, 100, 120, 200];
export const DAILY_CYCLE_LEN = 7;

export const PASS_MAX_LEVEL = 15;
/** cumulative XP required to REACH level (index 0 = level 1 starts at 0 XP) */
export const PASS_LEVEL_XP = [0, 100, 220, 360, 520, 700, 900, 1120, 1360, 1620, 1900, 2200, 2520, 2860, 3220];

/** v2.0.5 — pass-reward titles now come from the 36-title catalog (titles.js); `progress.titles` keeps the pass ids. */
export const TITLES = Object.fromEntries(TITLE_LIST.filter((t) => t.unlock === 'pass').map((t) => [t.id, t.name]));

const passReward = (level, id, extra = {}) => {
  const t = findTitle(id);
  return { level, title: id, label: `${extra.coins ? extra.coins + ' 코인 · ' : ''}칭호 · ${t ? t.name : id}`, ...(extra.coins ? { coins: extra.coins } : {}) };
};
export const PASS_REWARDS = [
  { level: 1, coins: 100, label: '100 코인' },
  passReward(2, 'ch_survivor'),
  { level: 3, coins: 150, label: '150 코인' },
  passReward(4, 'ch_inverter'),
  { level: 5, coins: 200, label: '200 코인' },
  passReward(6, 'ch_unbroken'),
  { level: 7, coins: 250, label: '250 코인' },
  passReward(8, 'ch_ripper'),
  { level: 9, coins: 300, label: '300 코인' },
  passReward(10, 'ch_nosteal'),
  { level: 11, coins: 350, label: '350 코인' },
  passReward(12, 'ch_drink2'),
  { level: 13, coins: 450, label: '450 코인' },
  passReward(14, 'jx_777'),
  passReward(15, 'jx_hunter', { coins: 800 }),
];

/** XP table — deliberately modest so the 15 pass levels are an earned climb, not a giveaway. */
export const XP_RULES = {
  poolMatch: 30, poolWin: 40, poolPocket: 6, poolPocketCap: 10, poolStreak: 8, poolStreakCap: 4, soloPractice: 12,
  bowlGame: 30, bowlWin: 40, strike: 12, spare: 8, markCap: 12, spareStage: 8,
  bossBonus: 0, missionPlay: 30, missionMarks: 30, missionWin: 40,
};

/** three rotating daily missions (auto-complete at match end, XP grants instantly) */
export const DAILY_MISSIONS = [
  { id: 'play', label: '오늘 1경기 완료', target: 1, xp: XP_RULES.missionPlay },
  { id: 'marks', label: '스트라이크 · 스페어 · 포켓 3회', target: 3, xp: XP_RULES.missionMarks },
  { id: 'win', label: '오늘 1승', target: 1, xp: XP_RULES.missionWin },
];

export const BOSS_SPORTS = ['pool', 'bowl'];
export const BOSS_MAX_STAGE = 5;
export const BOSSES = {
  pool: [
    { stage: 1, name: '루키', desc: '클럽 입문자 · 기본기만 갖춘 상대', skill: 'easy', mode: '8ball', reward: 120 },
    { stage: 2, name: '아마추어', desc: '동네 당구장 고수 · 각을 잘 잡는다', skill: 'medium', mode: '8ball', reward: 220 },
    { stage: 3, name: '클럽 챔피언', desc: '클럽 대표 · 얇은 컷도 노린다', skill: 'hard', mode: '8ball', reward: 360 },
    { stage: 4, name: '마스터', desc: '랭킹 1위 · 거의 실수하지 않는다', skill: 'master', mode: '8ball', reward: 560 },
    { stage: 5, name: '그랜드 마스터', desc: '전설의 챔피언 · 완벽에 가까운 샷', skill: 'grandmaster', mode: '8ball', reward: 900 },
  ],
  bowl: [
    { stage: 1, name: '루키', desc: '오픈 프레임이 잦은 입문자', skill: 'easy', reward: 120 },
    { stage: 2, name: '아마추어', desc: '평균 130~160 · 스페어를 꾸준히', skill: 'medium', reward: 220 },
    { stage: 3, name: '클럽 챔피언', desc: '평균 175~215 · 스트라이크가 무섭다', skill: 'hard', reward: 360 },
    { stage: 4, name: '마스터', desc: '클러치에서도 흔들리지 않는 마스터', skill: 'master', reward: 560 },
    { stage: 5, name: '그랜드 마스터', desc: '전설의 퍼펙트 볼러', skill: 'grandmaster', reward: 900 },
  ],
};

/* ------------------------------ date helpers (KST) ------------------------------ */
const KST_OFFSET = 9 * 3600 * 1000;
/** YYYY-MM-DD in Asia/Seoul for a timestamp (ms) or Date */
export function kstDateKey(when = Date.now()) {
  const ms = when instanceof Date ? when.getTime() : Number(when);
  return new Date(ms + KST_OFFSET).toISOString().slice(0, 10);
}
export function prevDateKey(key) {
  const [y, m, d] = String(key).split('-').map(Number);
  const t = Date.UTC(y, (m || 1) - 1, d || 1) - 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

/* ------------------------------ shape / normalize ------------------------------ */
export function freshProgress() {
  return {
    daily: { last: null, cycle: 0, streak: 0, total: 0 },
    pass: { xp: 0, claimed: [] },
    bosses: { pool: 0, bowl: 0 },
    missions: { date: null, counts: { play: 0, marks: 0, win: 0 }, claimed: [] },
    titles: [],
    title: null,
  };
}
const int = (v, a, b) => Math.max(a, Math.min(b, Math.floor(Number(v) || 0)));
const isDateKey = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

export function normalizeProgress(raw) {
  const p = freshProgress();
  if (!raw || typeof raw !== 'object') return p;
  const d = raw.daily || {};
  p.daily.last = isDateKey(d.last) ? d.last : null;
  p.daily.cycle = int(d.cycle, 0, DAILY_CYCLE_LEN - 1);
  p.daily.streak = int(d.streak, 0, 100000);
  p.daily.total = int(d.total, 0, 10000000);
  const ps = raw.pass || {};
  p.pass.xp = int(ps.xp, 0, 1000000);
  p.pass.claimed = Array.from(new Set((Array.isArray(ps.claimed) ? ps.claimed : []).map((v) => Number(v)).filter((v) => Number.isInteger(v) && v >= 1 && v <= PASS_MAX_LEVEL))).sort((a, b) => a - b);
  const b = raw.bosses || {};
  p.bosses.pool = int(b.pool, 0, BOSS_MAX_STAGE);
  p.bosses.bowl = int(b.bowl, 0, BOSS_MAX_STAGE);
  const m = raw.missions || {};
  p.missions.date = isDateKey(m.date) ? m.date : null;
  const mc = m.counts || {};
  p.missions.counts = { play: int(mc.play, 0, 999), marks: int(mc.marks, 0, 999), win: int(mc.win, 0, 999) };
  p.missions.claimed = (Array.isArray(m.claimed) ? m.claimed : []).filter((id) => DAILY_MISSIONS.some((x) => x.id === id));
  p.titles = Array.from(new Set((Array.isArray(raw.titles) ? raw.titles : []).filter((id) => !!TITLES[id])));
  p.title = (p.titles.includes(raw.title) && TITLES[raw.title]) ? raw.title : null;
  return p;
}

/** Merge two progress records (guest wallet → account): keep the best of each track. */
export function mergeProgress(a, b) {
  const A = normalizeProgress(a), B = normalizeProgress(b);
  const out = freshProgress();
  out.daily = (B.daily.last || '') > (A.daily.last || '') ? { ...B.daily } : { ...A.daily };
  out.daily.streak = Math.max(A.daily.streak, B.daily.streak);
  out.daily.total = A.daily.total + B.daily.total;
  out.pass.xp = Math.max(A.pass.xp, B.pass.xp);
  out.pass.claimed = Array.from(new Set([...A.pass.claimed, ...B.pass.claimed])).sort((x, y) => x - y);
  out.bosses = { pool: Math.max(A.bosses.pool, B.bosses.pool), bowl: Math.max(A.bosses.bowl, B.bosses.bowl) };
  if (B.missions.date && B.missions.date > (A.missions.date || '')) out.missions = JSON.parse(JSON.stringify(B.missions));
  else if (B.missions.date && B.missions.date === A.missions.date) {
    out.missions = JSON.parse(JSON.stringify(A.missions));
    out.missions.counts = {
      play: Math.max(A.missions.counts.play, B.missions.counts.play),
      marks: Math.max(A.missions.counts.marks, B.missions.counts.marks),
      win: Math.max(A.missions.counts.win, B.missions.counts.win),
    };
    out.missions.claimed = Array.from(new Set([...A.missions.claimed, ...B.missions.claimed]));
  } else out.missions = JSON.parse(JSON.stringify(A.missions));
  out.titles = Array.from(new Set([...A.titles, ...B.titles]));
  out.title = B.title && out.titles.includes(B.title) ? B.title : (A.title && out.titles.includes(A.title) ? A.title : (out.titles[0] || null));
  return out;
}

/* ------------------------------ daily reward (7-day attendance) ------------------------------ */
export function dailyState(progress, today = kstDateKey()) {
  const p = normalizeProgress(progress);
  const d = p.daily;
  const claimedToday = d.last === today;
  const active = d.last === today || d.last === prevDateKey(today);
  const streak = active ? d.streak : 0;
  const cycle = d.cycle;                       // 0..6 index within the 7-day cycle
  // index of the day cell that is "current" (next to claim, or the one just claimed today)
  const currentIndex = claimedToday ? cycle : (d.last === prevDateKey(today) ? (cycle + 1) % DAILY_CYCLE_LEN : 0);
  const days = DAILY_REWARDS.map((reward, i) => ({
    day: i + 1, reward,
    claimed: (claimedToday || d.last === prevDateKey(today)) ? (claimedToday ? i <= cycle : i <= cycle) : false,
    current: i === currentIndex && !claimedToday,
  }));
  // when a new cycle starts after finishing day 7, previous cycle is fully claimed — clear the ticks
  const freshCycle = active && d.last === prevDateKey(today) && cycle === DAILY_CYCLE_LEN - 1;
  if (freshCycle) for (const x of days) x.claimed = false;
  return {
    today, claimedToday, canClaim: !claimedToday, streak, cycle, currentIndex,
    nextDay: currentIndex + 1, nextReward: DAILY_REWARDS[currentIndex], total: d.total, days, last: d.last,
  };
}

/** Claim today's attendance reward. Returns { ok, progress, day, reward, streak, error }. */
export function claimDaily(progress, today = kstDateKey()) {
  const p = normalizeProgress(progress);
  const st = dailyState(p, today);
  if (st.claimedToday) return { ok: false, error: '오늘 보상은 이미 받았습니다.', progress: p };
  const yest = prevDateKey(today);
  const consecutive = p.daily.last === yest;
  const cycle = consecutive ? (p.daily.cycle + 1) % DAILY_CYCLE_LEN : 0;
  const streak = consecutive ? p.daily.streak + 1 : 1;
  const reward = DAILY_REWARDS[cycle];
  p.daily = { last: today, cycle, streak, total: p.daily.total + reward };
  return { ok: true, progress: p, day: cycle + 1, reward, streak };
}

/* ------------------------------ battle pass ------------------------------ */
export function passInfo(progress) {
  const p = normalizeProgress(progress);
  const xp = p.pass.xp;
  let level = 1;
  for (let i = 0; i < PASS_MAX_LEVEL; i++) if (xp >= PASS_LEVEL_XP[i]) level = i + 1;
  const prevXp = PASS_LEVEL_XP[level - 1];
  const nextXp = level < PASS_MAX_LEVEL ? PASS_LEVEL_XP[level] : null;
  const pct = nextXp === null ? 100 : Math.round(((xp - prevXp) / (nextXp - prevXp)) * 100);
  const claimed = p.pass.claimed;
  const rewards = PASS_REWARDS.map((r) => ({ ...r, reached: r.level <= level, claimed: claimed.includes(r.level), canClaim: r.level <= level && !claimed.includes(r.level) }));
  const claimable = rewards.filter((r) => r.canClaim).length;
  return { xp, level, prevXp, nextXp, pct, max: PASS_MAX_LEVEL, rewards, claimed, claimable };
}

/** Add XP to the pass track. Returns { progress, xp, levelBefore, levelAfter, leveledUp }. */
export function addPassXp(progress, amount) {
  const p = normalizeProgress(progress);
  const add = Math.max(0, Math.floor(Number(amount) || 0));
  const before = passInfo(p).level;
  p.pass.xp = Math.min(PASS_LEVEL_XP[PASS_MAX_LEVEL - 1] + 5000, p.pass.xp + add);
  const after = passInfo(p).level;
  return { progress: p, xp: add, levelBefore: before, levelAfter: after, leveledUp: after > before };
}

/** Claim a reached pass level reward. Returns { ok, progress, reward, title, error }. */
export function claimPassLevel(progress, level) {
  const p = normalizeProgress(progress);
  const lv = Math.floor(Number(level) || 0);
  const rw = PASS_REWARDS.find((r) => r.level === lv);
  if (!rw) return { ok: false, error: '없는 보상입니다.', progress: p };
  const info = passInfo(p);
  if (lv > info.level) return { ok: false, error: '아직 레벨에 도달하지 못했습니다.', progress: p };
  if (p.pass.claimed.includes(lv)) return { ok: false, error: '이미 받은 보상입니다.', progress: p };
  p.pass.claimed = [...p.pass.claimed, lv].sort((a, b) => a - b);
  let title = null;
  if (rw.title && TITLES[rw.title]) {
    if (!p.titles.includes(rw.title)) p.titles.push(rw.title);
    p.title = rw.title; title = TITLES[rw.title];
  }
  return { ok: true, progress: p, reward: { coins: rw.coins || 0, title: rw.title || null, label: rw.label }, title, level: lv };
}

/* ------------------------------ daily missions + match XP ------------------------------ */
export function missionState(progress, today = kstDateKey()) {
  const p = normalizeProgress(progress);
  const m = p.missions.date === today ? p.missions : { date: today, counts: { play: 0, marks: 0, win: 0 }, claimed: [] };
  return DAILY_MISSIONS.map((d) => {
    const count = Math.min(d.target, m.counts[d.id] || 0);
    return { ...d, count, done: count >= d.target, claimed: m.claimed.includes(d.id) };
  });
}

/**
 * XP for one finished match (pool or bowling).
 * info = { sport:'pool'|'bowl', winner, solo, isTeam, mode,
 *          // pool: potted (number), bestStreak (number)
 *          // bowl: strikes, spares, stageCleared (spare challenge) }
 */
export function xpForMatch(info = {}) {
  const items = [];
  const add = (label, xp) => { if (xp > 0) items.push({ label, xp: Math.floor(xp) }); };
  const sport = info.sport === 'bowl' ? 'bowl' : 'pool';
  if (sport === 'pool') {
    if (info.solo) {
      add('프리 연습', XP_RULES.soloPractice);
    } else {
      add('경기 완료', XP_RULES.poolMatch);
      if (info.winner === 0) add('승리 보너스', XP_RULES.poolWin);
      const pots = Math.min(XP_RULES.poolPocketCap, Math.max(0, Math.floor(info.potted || 0)));
      add(`포켓 ${pots}개`, pots * XP_RULES.poolPocket);
      const st = Math.min(XP_RULES.poolStreakCap, Math.max(0, Math.floor(info.bestStreak || 0)));
      add(`연속 득점 ${st}`, st * XP_RULES.poolStreak);
    }
    return { total: items.reduce((a, b) => a + b.xp, 0), items };
  }
  if (info.mode === 'spare') {
    const cleared = Math.max(0, Math.floor(info.stageCleared || 0));
    add(`스페어 챌린지 ${cleared}단계`, cleared * XP_RULES.spareStage);
    return { total: items.reduce((a, b) => a + b.xp, 0), items };
  }
  add('게임 완료', XP_RULES.bowlGame);
  if (info.winner === 0) add('승리 보너스', XP_RULES.bowlWin);
  const strikes = Math.min(XP_RULES.markCap, Math.max(0, Math.floor(info.strikes || 0)));
  const spares = Math.min(XP_RULES.markCap, Math.max(0, Math.floor(info.spares || 0)));
  add(`스트라이크 ${strikes}`, strikes * XP_RULES.strike);
  add(`스페어 ${spares}`, spares * XP_RULES.spare);
  return { total: items.reduce((a, b) => a + b.xp, 0), items };
}

/**
 * Record one finished match: pass XP + daily missions. Returns
 * { progress, xp: { total, items }, missionBonus: [{label,xp}], levelBefore, levelAfter, leveledUp }.
 */
export function recordMatch(progress, info = {}, today = kstDateKey()) {
  const p = normalizeProgress(progress);
  const m = p.missions.date === today ? p.missions : { date: today, counts: { play: 0, marks: 0, win: 0 }, claimed: [] };
  const xpRes = xpForMatch(info);
  const marks = info.sport === 'bowl'
    ? ((info.strikes || 0) + (info.spares || 0) + (info.stageCleared || 0))
    : (info.potted || 0);
  m.counts.play += 1;
  m.counts.marks += Math.max(0, marks);
  if (info.winner === 0) m.counts.win += 1;
  const missionBonus = [];
  for (const d of DAILY_MISSIONS) {
    if (m.counts[d.id] >= d.target && !m.claimed.includes(d.id)) { m.claimed.push(d.id); missionBonus.push({ label: d.label, xp: d.xp }); }
  }
  p.missions = m;
  const totalAdd = xpRes.total + missionBonus.reduce((a, b) => a + b.xp, 0);
  const r = addPassXp(p, totalAdd);
  return { progress: r.progress, xp: xpRes, missionBonus, levelBefore: r.levelBefore, levelAfter: r.levelAfter, leveledUp: r.leveledUp };
}

/* ------------------------------ boss battles ------------------------------ */
export function bossList(sport, progress) {
  const p = normalizeProgress(progress);
  const cleared = p.bosses[sport] || 0;
  return (BOSSES[sport] || []).map((b) => ({ ...b, cleared: b.stage <= cleared, unlocked: b.stage <= cleared + 1, current: b.stage === cleared + 1 }));
}
export function bossNext(sport, progress) {
  const p = normalizeProgress(progress);
  const cleared = p.bosses[sport] || 0;
  if (cleared >= BOSS_MAX_STAGE) return null;
  return BOSSES[sport][cleared];
}
/** Beat the current boss (stage must be the next locked one). Returns { ok, progress, boss, reward }. */
export function clearBoss(progress, sport, stage) {
  const p = normalizeProgress(progress);
  const cleared = p.bosses[sport] || 0;
  const st = Math.floor(Number(stage) || 0);
  if (!BOSSES[sport] || !BOSSES[sport][st - 1]) return { ok: false, error: '없는 보스입니다.', progress: p };
  if (st <= cleared) return { ok: false, already: true, progress: p };
  if (st !== cleared + 1) return { ok: false, error: '이전 보스를 먼저 클리어하세요.', progress: p };
  p.bosses[sport] = st;
  const boss = BOSSES[sport][st - 1];
  return { ok: true, progress: p, boss, reward: boss.reward };
}

/* ------------------------------ titles ------------------------------ */
export function equipTitle(progress, titleId) {
  const p = normalizeProgress(progress);
  if (!titleId) { p.title = null; return { ok: true, progress: p }; }
  if (!p.titles.includes(titleId)) return { ok: false, error: '아직 보유하지 않은 칭호입니다.', progress: p };
  p.title = titleId;
  return { ok: true, progress: p };
}
export function titleName(id) { return catalogTitleName(id) || (id && TITLES[id]) || ''; }
