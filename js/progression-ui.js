/*
 * CUE & LANE v1.6 — DOM UI for solo progression: daily reward · battle pass · boss battles ·
 * What's New popup. Pure DOM (no three.js); talks to the account store for persistence.
 */
import { store } from './account.js?v=2.1.0';
import {
  DAILY_REWARDS, PASS_MAX_LEVEL, PASS_REWARDS, BOSSES, BOSS_SPORTS, BOSS_MAX_STAGE, TITLES,
  dailyState, passInfo, missionState, bossList, bossNext, titleName,
} from './progression.js?v=2.1.0';
import { titleBadgeHtml } from './titles.js?v=2.1.0';

const $ = (id) => document.getElementById(id);
const show = (el) => el && el.classList.remove('hidden');
const hide = (el) => el && el.classList.add('hidden');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n || 0).toLocaleString('ko-KR');

let hooks = { audio: null, toast: () => {}, startBoss: () => {}, refresh: () => {}, onWhatsNewClose: null };
let bossTab = 'pool';
let wired = false;

function prog() {
  const p = store.profile();
  return (p && p.progress) || {};
}

/* ------------------------------ lobby feature cards ------------------------------ */
export function refreshProgressUI() {
  const p = store.profile(); const g = (p && p.progress) || {};
  const ds = dailyState(g); const pi = passInfo(g);
  const equippedTitle = p && p.equippedTitle ? p.equippedTitle : null;
  const title = equippedTitle ? titleName(equippedTitle) : '';
  for (const sport of BOSS_SPORTS) {
    const pre = sport === 'pool' ? 'pool' : 'bowl';
    const bn = bossNext(sport, g); const cleared = (g.bosses && g.bosses[sport]) || 0;
    const dEl = $(pre + '-feat-daily');
    if (dEl) {
      dEl.classList.toggle('ready', ds.canClaim);
      dEl.querySelector('.feat-sub').textContent = ds.canClaim ? `오늘 보상 ${ds.nextReward} 코인 받기` : `오늘 완료 · ${ds.streak}일 연속`;
      dEl.querySelector('.feat-meta').textContent = ds.canClaim ? `DAY ${ds.nextDay}/7` : `연속 ${ds.streak}일`;
      // v1.9.5: slim ticket progress bar (4px brass) = days filled in this 7-day cycle
      const dbar = dEl.querySelector('.feat-bar i'); if (dbar) { const done = ds.claimedToday ? ds.cycle + 1 : (ds.streak ? ds.cycle : 0); dbar.style.width = Math.max(5, Math.round(Math.max(0, Math.min(7, done)) / 7 * 100)) + '%'; }
    }
    const pEl = $(pre + '-feat-pass');
    if (pEl) {
      pEl.querySelector('.feat-sub').textContent = `Lv.${pi.level} · ${fmt(pi.xp)} XP`;
      pEl.querySelector('.feat-meta').textContent = pi.claimable ? `받을 보상 ${pi.claimable}` : (title ? `칭호 · ${title}` : `다음 Lv.${Math.min(PASS_MAX_LEVEL, pi.level + 1)}`);
      const bar = pEl.querySelector('.feat-bar i'); if (bar) bar.style.width = Math.max(5, Math.min(100, pi.pct)) + '%';
      pEl.classList.toggle('ready', !!pi.claimable);
    }
    const bEl = $(pre + '-feat-boss');
    if (bEl) {
      bEl.querySelector('.feat-sub').textContent = bn ? `다음 보스 · ${bn.name}` : '전 단계 클리어!';
      bEl.querySelector('.feat-meta').textContent = `${cleared}/${BOSS_MAX_STAGE}`;
      const bbar = bEl.querySelector('.feat-bar i'); if (bbar) bbar.style.width = Math.max(5, Math.round(Math.max(0, Math.min(BOSS_MAX_STAGE, cleared)) / BOSS_MAX_STAGE * 100)) + '%';
    }
  }
  // v2.0.5 — equipped title banners (CC0 webp + Korean title text) in lobbies / hub
  const bannerHtml = equippedTitle ? titleBadgeHtml(equippedTitle, { size: 'sm' }) : '';
  document.querySelectorAll('.js-title-chip').forEach((el) => {
    el.innerHTML = bannerHtml; el.classList.toggle('hidden', !bannerHtml); el.classList.toggle('has-title', !!bannerHtml);
  });
  const hubChip = $('hub-title-chip');
  if (hubChip) { hubChip.innerHTML = bannerHtml; hubChip.classList.toggle('hidden', !bannerHtml); }
  if (!$('daily-modal').classList.contains('hidden')) renderDaily();
  if (!$('pass-modal').classList.contains('hidden')) renderPass();
  if (!$('boss-modal').classList.contains('hidden')) renderBoss();
}

/* ------------------------------ daily reward modal ------------------------------ */
function renderDaily() {
  const p = store.profile(); if (!p) return; const ds = dailyState(p.progress);
  const grid = $('daily-grid'); if (!grid) return;
  grid.innerHTML = DAILY_REWARDS.map((rw, i) => {
    const claimed = ds.claimedToday ? i <= ds.cycle : (ds.last && ds.streak > 0 && ds.canClaim && i <= ds.cycle && ds.nextDay !== 1 ? i < ds.cycle : false);
    const isNext = i === ds.currentIndex && ds.canClaim;
    return `<div class="daily-cell${claimed ? ' claimed' : ''}${isNext ? ' current' : ''}"><span class="dc-day">DAY ${i + 1}</span><span class="dc-coin"><svg class="ic"><use href="#i-coin"/></svg><b>${rw}</b></span><span class="dc-mark">${claimed ? '받음' : isNext ? '오늘' : ''}</span></div>`;
  }).join('');
  $('daily-streak').textContent = ds.streak > 0 ? `${ds.streak}일 연속 출석` : '첫 출석을 기다리는 중';
  $('daily-info').textContent = ds.canClaim ? `오늘 ${ds.nextDay}일차 보상 · ${ds.nextReward} 코인을 받을 수 있어요!` : `오늘 보상 완료 · 내일 다시 만나요 (연속 ${ds.streak}일)`;
  const btn = $('daily-claim');
  btn.disabled = !ds.canClaim; btn.classList.toggle('disabled', !ds.canClaim);
  btn.innerHTML = ds.canClaim ? `<svg class="ic"><use href="#i-coin"/></svg><span>오늘 보상 받기 · ${ds.nextReward} 코인</span>` : `<svg class="ic"><use href="#i-check"/></svg><span>오늘 보상 수령 완료</span>`;
}
function claimDaily() {
  if (!store.profile()) return;
  const r = store.claimDaily();
  if (r.ok) {
    hooks.audio && hooks.audio.play('ui_confirm');
    hooks.toast(`출석 ${r.day}일차! +${r.reward} 코인 · ${r.streak}일 연속`);
    renderDaily();
  } else { hooks.audio && hooks.audio.play('ui_back'); hooks.toast(r.error || '이미 받았습니다'); }
  hooks.refresh();
}

/* ------------------------------ battle pass modal ------------------------------ */
function renderPass() {
  const p = store.profile(); if (!p) return; const pi = passInfo(p.progress);
  $('pass-level').textContent = `Lv.${pi.level}`;
  $('pass-xp').textContent = pi.nextXp === null ? `${fmt(pi.xp)} XP · MAX` : `${fmt(pi.xp)} / ${fmt(pi.nextXp)} XP`;
  const bar = $('pass-bar'); if (bar) bar.style.width = pi.pct + '%';
  const ms = missionState(p.progress);
  const ml = $('pass-missions');
  if (ml) ml.innerHTML = ms.map((m) => `<div class="mission${m.claimed ? ' done' : ''}"><span class="ms-dot"></span><span class="ms-label">${esc(m.label)}</span><span class="ms-prog">${m.count}/${m.target}</span><span class="ms-xp">+${m.xp} XP</span></div>`).join('');
  const list = $('pass-list');
  if (list) {
    list.innerHTML = pi.rewards.map((r) => `<div class="pass-row${r.claimed ? ' claimed' : ''}${r.reached ? ' reached' : ''}${r.canClaim ? ' ready' : ''}" data-lv="${r.level}">
      <span class="pr-lv">LV ${r.level}</span>
      <span class="pr-reward">${r.title ? `<svg class="ic"><use href="#i-crown"/></svg>` : `<svg class="ic"><use href="#i-coin"/></svg>`}<b>${esc(r.label)}</b></span>
      ${r.claimed ? '<span class="pr-state">완료</span>' : r.canClaim ? `<button class="pr-btn" data-claim="${r.level}">받기</button>` : `<span class="pr-state locked"><svg class="ic"><use href="#i-lock"/></svg></span>`}
    </div>`).join('');
    list.querySelectorAll('button[data-claim]').forEach((b) => b.addEventListener('click', () => claimPass(parseInt(b.dataset.claim, 10))));
  }
}
function claimPass(level) {
  const r = store.claimPassLevel(level);
  if (r.ok) { hooks.audio && hooks.audio.play('ui_confirm'); hooks.toast(`배틀패스 Lv.${level} 보상 · ${r.reward.label}`); }
  else { hooks.audio && hooks.audio.play('ui_back'); hooks.toast(r.error || '받을 수 없습니다'); }
  renderPass(); hooks.refresh();
}

/* ------------------------------ boss modal ------------------------------ */
function renderBoss() {
  const p = store.profile(); if (!p) return;
  document.querySelectorAll('#boss-tabs .boss-tab').forEach((b) => b.classList.toggle('selected', b.dataset.sport === bossTab));
  const list = $('boss-list'); if (!list) return;
  const rows = bossList(bossTab, p.progress);
  list.innerHTML = rows.map((b) => {
    const st = b.cleared ? 'cleared' : b.current ? 'current' : 'locked';
    const skillLbl = { easy: 'AI 쉬움', medium: 'AI 보통', hard: 'AI 어려움', master: 'AI 마스터', grandmaster: 'AI 그랜드 마스터' }[b.skill] || '';
    return `<div class="boss-card ${st}" data-stage="${b.stage}">
      <div class="bc-thumb num">${b.stage}</div>
      <div class="bc-body"><div class="bc-title"><b>${esc(b.name)}</b><span class="bc-tag">${st === 'cleared' ? '클리어' : st === 'current' ? '도전 가능' : '잠김'}</span></div>
        <p class="bc-desc">${esc(b.desc)} · ${skillLbl}</p>
        <div class="bc-reward"><svg class="ic"><use href="#i-coin"/></svg><b>${fmt(b.reward)}</b><span>승리 보상</span></div></div>
      ${st === 'locked' ? `<span class="bc-lock"><svg class="ic"><use href="#i-lock"/></svg></span>` : st === 'cleared' ? `<span class="bc-check"><svg class="ic"><use href="#i-check"/></svg></span>` : `<button class="bc-go" data-stage="${b.stage}">도전</button>`}
    </div>`;
  }).join('');
  list.querySelectorAll('button.bc-go').forEach((b) => b.addEventListener('click', () => {
    const stage = parseInt(b.dataset.stage, 10);
    hide($('boss-modal'));
    app_audio('ui_confirm');
    hooks.startBoss(bossTab, stage, BOSSES[bossTab][stage - 1]);
  }));
  const cleared = (p.progress.bosses && p.progress.bosses[bossTab]) || 0;
  $('boss-progress').textContent = `${cleared}/${BOSS_MAX_STAGE} 클리어`;
}
function app_audio(n) { try { hooks.audio && hooks.audio.play(n); } catch (_) {} }

function openModal(id) { show($(id)); hooks.audio && hooks.audio.play('ui_click'); refreshProgressUI(); }

/* ------------------------------ What's New (once per version) ------------------------------ */
export const SEEN_VER_KEY = 'cl_seen_ver';
export const APP_VERSION = '2.1.0';
export function maybeShowWhatsNew() {
  const m = $('whatsnew-modal'); if (!m) return false;
  let seen = ''; try { seen = localStorage.getItem(SEEN_VER_KEY) || ''; } catch (_) {}
  if (seen === APP_VERSION) return false;
  show(m);
  return true;
}
function closeWhatsNew() {
  hide($('whatsnew-modal'));
  try { localStorage.setItem(SEEN_VER_KEY, APP_VERSION); } catch (_) {}
  // v2.0.5: 오늘의 할인 팝업은 What's New 와 겹치지 않게 그 뒤에 순서대로 뜬다
  try { if (typeof hooks.onWhatsNewClose === 'function') hooks.onWhatsNewClose(); } catch (_) {}
}

/* ------------------------------ wiring ------------------------------ */
export function initProgressionUI(options = {}) {
  hooks = Object.assign(hooks, options || {});
  if (wired) return; wired = true;
  // lobby feature cards
  for (const pre of ['pool', 'bowl']) {
    const d = $(pre + '-feat-daily'); if (d) d.addEventListener('click', () => openModal('daily-modal'));
    const ps = $(pre + '-feat-pass'); if (ps) ps.addEventListener('click', () => openModal('pass-modal'));
    const b = $(pre + '-feat-boss'); if (b) b.addEventListener('click', () => { bossTab = pre === 'pool' ? 'pool' : 'bowl'; openModal('boss-modal'); });
  }
  // daily
  $('daily-close') && $('daily-close').addEventListener('click', () => { app_audio('ui_back'); hide($('daily-modal')); });
  $('daily-claim') && $('daily-claim').addEventListener('click', claimDaily);
  $('daily-modal') && $('daily-modal').addEventListener('click', (e) => { if (e.target === $('daily-modal')) hide($('daily-modal')); });
  // pass
  $('pass-close') && $('pass-close').addEventListener('click', () => { app_audio('ui_back'); hide($('pass-modal')); });
  $('pass-modal') && $('pass-modal').addEventListener('click', (e) => { if (e.target === $('pass-modal')) hide($('pass-modal')); });
  // boss
  $('boss-close') && $('boss-close').addEventListener('click', () => { app_audio('ui_back'); hide($('boss-modal')); });
  $('boss-modal') && $('boss-modal').addEventListener('click', (e) => { if (e.target === $('boss-modal')) hide($('boss-modal')); });
  document.querySelectorAll('#boss-tabs .boss-tab').forEach((b) => b.addEventListener('click', () => { bossTab = b.dataset.sport; app_audio('ui_select'); renderBoss(); }));
  // what's new
  for (const id of ['whatsnew-close', 'whatsnew-close2']) { const el = $(id); if (el) el.addEventListener('click', () => { app_audio('ui_confirm'); closeWhatsNew(); }); }
  $('whatsnew-modal') && $('whatsnew-modal').addEventListener('click', (e) => { if (e.target === $('whatsnew-modal')) closeWhatsNew(); });
  refreshProgressUI();
}
export { openModal, renderDaily, renderPass, renderBoss };
