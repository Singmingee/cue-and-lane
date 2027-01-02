/*
 * CUE & LANE v1.5 — Singmingee 전용 관리자 패널 + 우편함/리딤/버그 제보 (관리자 기능은 admin 계정에만 노출)
 *
 *   관리자 판별: 로그인된 계정의 정규화 id가 정확히 'singmingee' (normId 기준 소문자 비교)
 *   RTDB:  /cue-and-lane/users/{norm}     (기존 계정 — 해시/솔트는 절대 표시·변조하지 않음)
 *          /cue-and-lane/mail/{norm}      (우편: { title, body, coins, at, from, claimed })
 *          /cue-and-lane/codes/{CODE}     (리딤 코드: { coins, usesLeft, at, usedBy })
 *          /cue-and-lane/settings         (공지/점검: { notice, on, maintenance })
 *          /cue-and-lane/admin/logs       (관리자 활동 로그)
 *          /cue-and-lane/reports          (버그 제보함)
 */
import { FB_BASE } from './net.js?v=1.9.6';
import { normId } from './account.js?v=1.9.6';
import { CUE_SKINS, BALL_SKINS } from './skins.js?v=1.9.6';

export const ADMIN_ID = 'singmingee';
export const isAdminId = (id) => normId(id) === ADMIN_ID;

const API = `${FB_BASE}/cue-and-lane`;
const enc = (s) => encodeURIComponent(String(s));
async function jget(path) { try { const r = await fetch(`${API}/${path}.json`); if (!r.ok) throw new Error('http ' + r.status); return await r.json(); } catch (e) { return null; } }
async function jput(path, val) { const r = await fetch(`${API}/${path}.json`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(val) }); return r.ok; }
async function jpatch(path, val) { const r = await fetch(`${API}/${path}.json`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(val) }); return r.ok; }

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n || 0).toLocaleString('ko-KR');

export function initAdmin({ app, store, toast, onRefresh }) {
  const state = { users: null, log: [], tab: 'dash', mailTab: 'mail', mails: [], codes: [] };
  const admin = {
    isAdmin() { return (store.isSignedIn() && isAdminId(store.id())) || window.__qaAdmin === true; },
    isAdminId, openPanel, toggleAdminButton, refreshMailBadge, checkSettings,
  };

  /* ---------------- visibility: admin button is 100% hidden for everyone else ---------------- */
  function toggleAdminButton() {
    const on = admin.isAdmin();
    for (const id of ['btn-admin', 'acct-admin']) { const el = $(id); if (el) el.classList.toggle('hidden', !on); }
    if (on) logActionOnce('login', '관리자 패널 표시');
  }
  let loggedLogin = false;
  function logActionOnce(kind) { if (loggedLogin) return; loggedLogin = true; logAction(kind, '', 'singmingee signed in'); }

  /* ---------------- admin log ---------------- */
  async function logAction(action, target, detail) {
    try { await fetch(`${API}/admin/logs.json`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: Date.now(), by: store.id() || ADMIN_ID, action, target: target || '', detail: detail || '' }) }); } catch (_) {}
  }
  async function loadLog() {
    const raw = await jget('admin/logs'); const arr = [];
    if (raw) for (const k in raw) arr.push({ key: k, ...raw[k] });
    arr.sort((a, b) => (b.t || 0) - (a.t || 0)); state.log = arr.slice(0, 60);
  }

  /* ---------------- users ---------------- */
  async function loadUsers() {
    const raw = await jget('users'); const arr = [];
    if (raw) for (const k in raw) {
      const r = raw[k] || {}; const p = r.profile || {};
      arr.push({ norm: k, nick: p.nick || r.nickname || k, coins: p.coins || 0, role: r.role || (isAdminId(k) ? 'admin' : 'user'), banned: !!r.banned,
        poolBest: (p.stats && p.stats.pool && p.stats.pool.best) || 0, poolWins: (p.stats && p.stats.pool && p.stats.pool.wins) || 0,
        bowlHigh: (p.stats && p.stats.bowl && p.stats.bowl.high) || 0, spareBest: (p.stats && p.stats.spare && p.stats.spare.best) || 0, updatedAt: r.updatedAt || 0 });
    }
    arr.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    state.users = arr; return arr;
  }
  async function patchUserProfile(norm, mutate) {
    const rec = await jget(`users/${enc(norm)}`); if (!rec || !rec.profile) return { ok: false, error: '없는 유저입니다.' };
    const p = JSON.parse(JSON.stringify(rec.profile));
    mutate(p);
    p.coins = Math.max(0, Math.floor(Number(p.coins) || 0));
    p.updatedAt = Date.now();
    const ok = await jpatch(`users/${enc(norm)}`, { profile: p, updatedAt: Date.now() });
    if (ok && store.isSignedIn() && store.id() === norm) { try { await store.refresh(); } catch (_) {} }
    return { ok };
  }

  /* ---------------- panel render ---------------- */
  const TABS = [['dash', '대시보드'], ['users', '유저'], ['coins', '코인'], ['skins', '스킨'], ['mail', '우편함'], ['codes', '코드'], ['notice', '공지'], ['logs', '로그'], ['reports', '제보']];

  function openPanel(tab) {
    if (!admin.isAdmin()) return;
    state.tab = tab || state.tab || 'dash';
    $('admin-modal').classList.remove('hidden');
    renderAdmin();
  }
  async function renderAdmin() {
    const modal = $('admin-modal'); if (!modal) return;
    $('admin-tabs').innerHTML = TABS.map(([k, n]) => `<button class="adm-tab${state.tab === k ? ' selected' : ''}" data-tab="${k}">${n}</button>`).join('');
    $('admin-tabs').querySelectorAll('.adm-tab').forEach((b) => b.addEventListener('click', () => { state.tab = b.dataset.tab; renderAdmin(); }));
    const body = $('admin-body');
    body.innerHTML = '<div class="adm-loading">불러오는 중…</div>';
    if (state.tab === 'dash') return renderDash(body);
    if (state.tab === 'users') return renderUsers(body);
    if (state.tab === 'coins') return renderCoins(body);
    if (state.tab === 'skins') return renderSkins(body);
    if (state.tab === 'mail') return renderMail(body);
    if (state.tab === 'codes') return renderCodes(body);
    if (state.tab === 'notice') return renderNotice(body);
    if (state.tab === 'logs') return renderLogs(body);
    if (state.tab === 'reports') return renderReports(body);
  }

  async function renderDash(body) {
    const users = await loadUsers(); const log = await jget('admin/logs'); const settings = await jget('settings');
    const totalCoins = users.reduce((a, u) => a + u.coins, 0);
    const nLog = log ? Object.keys(log).length : 0;
    body.innerHTML = `
      <div class="adm-grid">
        <div class="adm-stat"><small>가입 유저</small><b>${users.length}</b></div>
        <div class="adm-stat"><small>보유 코인 합계</small><b>${fmt(totalCoins)}</b></div>
        <div class="adm-stat"><small>관리 로그</small><b>${nLog}</b></div>
        <div class="adm-stat"><small>공지</small><b>${settings && settings.notice && settings.on ? '켜짐' : '꺼짐'}</b></div>
      </div>
      <p class="adm-note">관리자 계정 <b>${ADMIN_ID}</b> · Firebase <code>/cue-and-lane/</code> 연결됨. 일반 유저에게는 이 패널이 보이지 않습니다.</p>
      <div class="adm-row"><button class="line-btn adm-btn" id="adm-reload">새로고침</button></div>`;
    $('adm-reload').addEventListener('click', renderAdmin);
  }

  async function renderUsers(body) {
    const users = await loadUsers();
    body.innerHTML = `
      <div class="adm-row"><input class="text-input adm-in" id="adm-search" placeholder="아이디·닉네임 검색" /><button class="line-btn adm-btn" id="adm-user-reload">검색</button></div>
      <div class="adm-list" id="adm-user-list"></div>`;
    const draw = (q) => {
      const list = (state.users || []).filter((u) => !q || u.norm.includes(q.toLowerCase()) || u.nick.toLowerCase().includes(q.toLowerCase()));
      $('adm-user-list').innerHTML = list.length ? list.map((u) => `
        <div class="adm-item">
          <div class="adm-item-main"><b>${esc(u.nick)}</b><small>@${esc(u.norm)}${u.role === 'admin' ? ' · 관리자' : ''}${u.banned ? ' · 정지됨' : ''}</small></div>
          <div class="adm-item-stats"><span>🪙 ${fmt(u.coins)}</span><span>당구 최고 ${u.poolBest}점 · ${u.poolWins}승</span><span>볼링 최고 ${u.bowlHigh}점</span><span>스페어 ${u.spareBest}단계</span></div>
          <div class="adm-item-act">
            <button class="seg-btn" data-act="coins" data-id="${esc(u.norm)}">코인</button>
            <button class="seg-btn" data-act="skins" data-id="${esc(u.norm)}">스킨 해금</button>
            <button class="seg-btn" data-act="ban" data-id="${esc(u.norm)}">${u.banned ? '정지 해제' : '정지'}</button>
          </div>
        </div>`).join('') : '<p class="adm-note">유저가 없습니다.</p>';
      $('adm-user-list').querySelectorAll('button[data-act]').forEach((b) => b.addEventListener('click', () => onUserAction(b.dataset.act, b.dataset.id)));
    };
    draw('');
    $('adm-search').addEventListener('input', (e) => draw(e.target.value));
    $('adm-user-reload').addEventListener('click', renderAdmin);
  }
  async function onUserAction(act, norm) {
    if (act === 'skins') {
      const r = await patchUserProfile(norm, (p) => { p.owned = p.owned || {}; p.owned.cue = CUE_SKINS.map((s) => s.id); p.owned.ball = BALL_SKINS.map((s) => s.id); });
      logAction('skins_unlock', norm, '전체 스킨 해금'); toast(r.ok ? `${norm} 전체 스킨 해금 완료` : '실패'); return renderAdmin();
    }
    if (act === 'ban') {
      const rec = await jget(`users/${enc(norm)}`); const now = !(rec && rec.banned);
      await jpatch(`users/${enc(norm)}`, { banned: now }); logAction(now ? 'ban' : 'unban', norm, ''); toast(now ? `${norm} 정지` : `${norm} 정지 해제`); return renderAdmin();
    }
    if (act === 'coins') {
      const v = window.prompt(`${norm} 코인 지급/차감 (음수 = 차감)`, '100'); if (v === null) return;
      await adjustCoins(norm, parseInt(v, 10) || 0);
    }
  }
  async function adjustCoins(norm, delta) {
    if (!delta) return false;
    const r = await patchUserProfile(norm, (p) => { p.coins = (Number(p.coins) || 0) + delta; });
    logAction(delta > 0 ? 'coin_grant' : 'coin_deduct', norm, `${delta > 0 ? '+' : ''}${delta}`);
    toast(r.ok ? `${norm} 코인 ${delta > 0 ? '+' : ''}${delta} 완료` : '실패'); return r.ok;
  }

  async function renderCoins(body) {
    body.innerHTML = `
      <p class="adm-note">대상 아이디에 코인을 지급하거나 차감합니다. (음수 입력 = 차감)</p>
      <div class="adm-row"><input class="text-input adm-in" id="adm-coin-id" placeholder="유저 아이디 (예: singmingee)" />
        <input class="text-input adm-in adm-num" id="adm-coin-amt" type="number" value="100" />
        <button class="cta adm-cta" id="adm-coin-go">적용</button></div>
      <div class="adm-list" id="adm-coin-result"></div>`;
    $('adm-coin-go').addEventListener('click', async () => {
      const id = normId($('adm-coin-id').value); const amt = parseInt($('adm-coin-amt').value, 10);
      if (!id || !amt) { toast('아이디와 금액을 입력하세요'); return; }
      const ok = await adjustCoins(id, amt);
      $('adm-coin-result').innerHTML = ok ? `<p class="adm-note">${esc(id)} 코인 ${amt > 0 ? '+' : ''}${amt} 적용됨</p>` : `<p class="adm-note">실패 — 없는 유저이거나 네트워크 오류</p>`;
    });
  }

  async function renderSkins(body) {
    const users = await loadUsers();
    const allCue = CUE_SKINS.map((s) => s.id), allBall = BALL_SKINS.map((s) => s.id);
    body.innerHTML = `
      <div class="adm-row"><input class="text-input adm-in" id="adm-skin-id" placeholder="유저 아이디" list="adm-skin-ids" />
        <datalist id="adm-skin-ids">${users.map((u) => `<option value="${esc(u.norm)}"></option>`).join('')}</datalist>
        <button class="cta adm-cta" id="adm-skin-all">전체 스킨 해금</button></div>
      <p class="adm-note">큐대 ${allCue.length}종 · 볼링공 ${allBall.length}종을 대상 계정에 즉시 부여합니다.</p>
      <div class="adm-row"><select class="text-input adm-in" id="adm-skin-kind"><option value="cue">큐대 스킨</option><option value="ball">볼링공 스킨</option></select>
        <select class="text-input adm-in" id="adm-skin-one">${CUE_SKINS.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select>
        <button class="line-btn adm-btn" id="adm-skin-give">낱개 부여</button></div>
      <div class="adm-list" id="adm-skin-result"></div>`;
    $('adm-skin-kind').addEventListener('change', (e) => {
      const list = e.target.value === 'cue' ? CUE_SKINS : BALL_SKINS;
      $('adm-skin-one').innerHTML = list.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    });
    $('adm-skin-all').addEventListener('click', async () => {
      const id = normId($('adm-skin-id').value); if (!id) { toast('유저 아이디를 입력하세요'); return; }
      const r = await patchUserProfile(id, (p) => { p.owned = p.owned || {}; p.owned.cue = allCue; p.owned.ball = allBall; });
      logAction('skins_unlock_all', id, ''); toast(r.ok ? `${id} 전체 스킨 해금` : '실패');
      $('adm-skin-result').innerHTML = r.ok ? `<p class="adm-note">${esc(id)} 전체 스킨이 해금되었습니다.</p>` : '<p class="adm-note">실패 — 없는 유저이거나 네트워크 오류</p>';
    });
    $('adm-skin-give').addEventListener('click', async () => {
      const id = normId($('adm-skin-id').value); const kind = $('adm-skin-kind').value; const sk = $('adm-skin-one').value;
      if (!id) { toast('유저 아이디를 입력하세요'); return; }
      const r = await patchUserProfile(id, (p) => { p.owned = p.owned || {}; p.owned[kind] = Array.from(new Set([...(p.owned[kind] || []), sk])); });
      logAction('skin_grant', id, `${kind}:${sk}`); toast(r.ok ? `${id} ${kind} 스킨 부여` : '실패');
    });
  }

  async function renderMail(body) {
    const users = await loadUsers();
    body.innerHTML = `
      <p class="adm-note">우편 발송 — 받는 사람의 우편함(허브 '우편함')으로 제목·내용·코인 첨부가 배달됩니다.</p>
      <div class="adm-row"><input class="text-input adm-in" id="adm-mail-to" placeholder="받는 아이디 (또는 all)" list="adm-mail-ids" value="all" />
        <datalist id="adm-mail-ids"><option value="all"></option>${users.map((u) => `<option value="${esc(u.norm)}"></option>`).join('')}</datalist>
        <input class="text-input adm-in adm-num" id="adm-mail-coins" type="number" value="100" /></div>
      <div class="adm-row"><input class="text-input adm-in" id="adm-mail-title" placeholder="제목 (예: v1.5 오픈 기념 선물)" /><input class="text-input adm-in" id="adm-mail-body" placeholder="내용" /></div>
      <div class="adm-row"><button class="cta adm-cta" id="adm-mail-send">우편 발송</button></div>
      <div class="adm-list" id="adm-mail-result"></div>`;
    $('adm-mail-send').addEventListener('click', async () => {
      const to = normId($('adm-mail-to').value) || 'all'; const title = $('adm-mail-title').value.trim() || '관리자 우편'; const b = $('adm-mail-body').value.trim();
      const coins = parseInt($('adm-mail-coins').value, 10) || 0;
      const targets = to === 'all' ? users.map((u) => u.norm) : [to];
      if (!targets.length) { toast('대상이 없습니다'); return; }
      let ok = 0;
      for (const t of targets) {
        const sent = await fetch(`${API}/mail/${enc(t)}.json`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, body: b, coins, at: Date.now(), from: 'admin', claimed: false }) });
        if (sent.ok) ok++;
      }
      logAction('mail_send', to, `${title} · ${coins}코인 × ${ok}명`); toast(`${ok}명에게 우편 발송 완료`);
      $('adm-mail-result').innerHTML = `<p class="adm-note">${ok}명에게 발송됨</p>`;
    });
  }

  async function renderCodes(body) {
    const raw = await jget('codes'); const arr = [];
    if (raw) for (const k in raw) arr.push({ code: k, ...raw[k] });
    arr.sort((a, b) => (b.at || 0) - (a.at || 0)); state.codes = arr;
    const rndCode = () => { const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let s = ''; for (let i = 0; i < 8; i++) s += A[Math.floor(Math.random() * A.length)]; return s.slice(0, 4) + '-' + s.slice(4); };
    body.innerHTML = `
      <p class="adm-note">리딤 코드 발급 — 유저는 허브 '우편함 → 리딤 코드'에서 코드를 등록해 코인을 받습니다.</p>
      <div class="adm-row"><input class="text-input adm-in adm-num" id="adm-code-coins" type="number" value="200" />
        <input class="text-input adm-in adm-num" id="adm-code-uses" type="number" value="1" />
        <button class="cta adm-cta" id="adm-code-new">코드 발급</button></div>
      <div class="adm-list">${arr.length ? arr.map((c) => `<div class="adm-item"><div class="adm-item-main"><b>${esc(c.code)}</b><small>${fmt(c.coins)}코인 · 남은 횟수 ${c.usesLeft} · 사용 ${Object.keys(c.usedBy || {}).length}명</small></div></div>`).join('') : '<p class="adm-note">발급된 코드가 없습니다.</p>'}</div>`;
    $('adm-code-new').addEventListener('click', async () => {
      const code = rndCode(); const coins = parseInt($('adm-code-coins').value, 10) || 100; const usesLeft = Math.max(1, parseInt($('adm-code-uses').value, 10) || 1);
      const ok = await jput(`codes/${enc(code)}`, { coins, usesLeft, at: Date.now(), usedBy: {} });
      logAction('code_create', code, `${coins}코인 × ${usesLeft}`); toast(ok ? `코드 발급: ${code}` : '실패'); renderCodes(body);
    });
  }

  async function renderNotice(body) {
    const s = (await jget('settings')) || {};
    const n = s.notice || {};
    body.innerHTML = `
      <p class="adm-note">허브 상단 공지 배너와 점검 모드를 설정합니다. 점검 모드는 일반 유저의 플레이를 막고 관리자만 통과합니다.</p>
      <div class="adm-row"><input class="text-input adm-in" id="adm-notice-text" placeholder="공지 문구" value="${esc(n.text || '')}" /></div>
      <div class="adm-row"><label class="adm-chk"><input type="checkbox" id="adm-notice-on" ${n.on ? 'checked' : ''}/> 공지 배너 켜기</label>
        <label class="adm-chk"><input type="checkbox" id="adm-maint-on" ${s.maintenance ? 'checked' : ''}/> 점검 모드</label>
        <button class="cta adm-cta" id="adm-notice-save">저장</button></div>`;
    $('adm-notice-save').addEventListener('click', async () => {
      const text = $('adm-notice-text').value.trim(); const on = $('adm-notice-on').checked; const maintenance = $('adm-maint-on').checked;
      const ok = await jput('settings', { notice: { text, on }, maintenance });
      logAction('settings', '', `notice:${on} maintenance:${maintenance}`); toast(ok ? '저장 완료' : '실패');
    });
  }

  async function renderLogs(body) {
    await loadLog();
    body.innerHTML = `<div class="adm-list">${state.log.length ? state.log.map((l) => `<div class="adm-item"><div class="adm-item-main"><b>${esc(l.action)}</b><small>${new Date(l.t || 0).toLocaleString('ko-KR')} · ${esc(l.by || '')} ${l.target ? '→ ' + esc(l.target) : ''}</small></div><div class="adm-item-stats"><span>${esc(l.detail || '')}</span></div></div>`).join('') : '<p class="adm-note">로그가 없습니다.</p>'}</div>`;
  }

  async function renderReports(body) {
    const raw = await jget('reports'); const arr = [];
    if (raw) for (const k in raw) arr.push({ key: k, ...raw[k] });
    arr.sort((a, b) => (b.at || 0) - (a.at || 0));
    body.innerHTML = `<div class="adm-list">${arr.length ? arr.map((r) => `<div class="adm-item"><div class="adm-item-main"><b>${esc(r.by || '익명')}</b><small>${new Date(r.at || 0).toLocaleString('ko-KR')} · ${esc(r.where || '')}</small></div><div class="adm-item-stats"><span>${esc(r.text || '')}</span></div></div>`).join('') : '<p class="adm-note">접수된 제보가 없습니다.</p>'}</div>`;
  }

  /* ---------------- user-facing: 우편함 · 리딤 코드 · 버그 제보 ---------------- */
  function myMailPath() { return store.isSignedIn() && store.id() ? `mail/${enc(store.id())}` : null; }
  async function refreshMailBadge() {
    const btn = $('btn-mail'); if (!btn) return;
    const p = myMailPath(); if (!p) { btn.classList.add('hidden'); return; }
    const raw = await jget(p); const arr = [];
    if (raw) for (const k in raw) arr.push({ key: k, ...raw[k] });
    state.mails = arr.filter((m) => !m.claimed);
    btn.classList.remove('hidden');
    const badge = $('mail-count'); if (badge) { badge.textContent = String(state.mails.length); badge.classList.toggle('hidden', state.mails.length === 0); }
  }
  function openUtility(tab) {
    state.mailTab = tab || state.mailTab || 'mail';
    $('utility-modal').classList.remove('hidden');
    renderUtility();
    refreshMailBadge();
  }
  function renderUtility() {
    $('util-tabs').innerHTML = [['mail', '우편함'], ['code', '리딤 코드'], ['bug', '버그 제보']].map(([k, n]) => `<button class="adm-tab util-tab${state.mailTab === k ? ' selected' : ''}" data-tab="${k}">${n}</button>`).join('');
    $('util-tabs').querySelectorAll('.util-tab').forEach((b) => b.addEventListener('click', () => { state.mailTab = b.dataset.tab; renderUtility(); }));
    const body = $('util-body');
    if (state.mailTab === 'mail') {
      const p = myMailPath();
      if (!p) { body.innerHTML = '<p class="adm-note">로그인하면 우편함을 받을 수 있어요.</p>'; return; }
      body.innerHTML = '<div class="adm-loading">불러오는 중…</div>';
      jget(p).then((raw) => {
        const arr = []; if (raw) for (const k in raw) arr.push({ key: k, ...raw[k] });
        arr.sort((a, b) => (b.at || 0) - (a.at || 0));
        body.innerHTML = arr.length ? '<div class="adm-list">' + arr.map((m) => `<div class="adm-item"><div class="adm-item-main"><b>${esc(m.title || '우편')}</b><small>${new Date(m.at || 0).toLocaleString('ko-KR')}${m.coins ? ' · ' + fmt(m.coins) + '코인' : ''}</small></div>
          <div class="adm-item-stats"><span>${esc(m.body || '')}</span></div>
          <div class="adm-item-act">${m.claimed ? '<span class="adm-note">받음</span>' : `<button class="cta adm-cta util-claim" data-key="${esc(m.key)}" data-coins="${m.coins | 0}">받기</button>`}</div></div>`).join('') + '</div>'
          : '<p class="adm-note">받은 우편이 없습니다.</p>';
        body.querySelectorAll('.util-claim').forEach((b) => b.addEventListener('click', async () => {
          const coins = parseInt(b.dataset.coins, 10) || 0;
          await jpatch(`${p}/${enc(b.dataset.key)}`, { claimed: true });
          if (coins > 0) { if (store.addCoins) store.addCoins(coins); else if (store.adjustCoins) store.adjustCoins(coins); }
          toast(coins ? `우편 보상 +${coins} 코인` : '우편을 확인했습니다'); refreshMailBadge(); renderUtility(); onRefresh && onRefresh();
        }));
        refreshMailBadge();
      });
    } else if (state.mailTab === 'code') {
      body.innerHTML = `<p class="adm-note">리딤 코드를 입력하면 코인이 지급됩니다.</p>
        <div class="adm-row"><input class="text-input adm-in" id="util-code" placeholder="코드 (예: CAFE-1234)" /><button class="cta adm-cta" id="util-code-go">등록</button></div><div id="util-code-msg" class="adm-note"></div>`;
      $('util-code-go').addEventListener('click', async () => {
        const code = $('util-code').value.trim().toUpperCase(); if (!code) return;
        if (!store.isSignedIn()) { $('util-code-msg').textContent = '로그인 후 등록할 수 있어요.'; return; }
        const c = await jget(`codes/${enc(code)}`);
        if (!c || !(c.usesLeft > 0)) { $('util-code-msg').textContent = '사용할 수 없는 코드입니다.'; return; }
        if (c.usedBy && c.usedBy[store.id()]) { $('util-code-msg').textContent = '이미 사용한 코드입니다.'; return; }
        await jpatch(`codes/${enc(code)}`, { usesLeft: c.usesLeft - 1, [`usedBy/${enc(store.id())}`]: Date.now() });
        if (store.addCoins) store.addCoins(c.coins | 0); else if (store.adjustCoins) store.adjustCoins(c.coins | 0);
        $('util-code-msg').textContent = `${fmt(c.coins)} 코인 지급 완료!`; toast(`리딤 코드 +${c.coins} 코인`); onRefresh && onRefresh();
      });
    } else {
      body.innerHTML = `<p class="adm-note">불편한 점이나 버그를 적어 보내 주세요. 관리자 확인 후 고칠게요.</p>
        <div class="adm-row"><input class="text-input adm-in" id="util-bug-by" placeholder="닉네임 (선택)" value="${esc(store.isSignedIn() && store.profile() ? store.profile().nick : '')}" />
        <input class="text-input adm-in" id="util-bug-where" placeholder="어디서 (예: 당구 8볼 탑뷰)" /></div>
        <textarea class="text-input adm-in adm-ta" id="util-bug-text" rows="3" placeholder="어떤 문제가 있었나요?"></textarea>
        <div class="adm-row"><button class="cta adm-cta" id="util-bug-go">제보 보내기</button></div><div id="util-bug-msg" class="adm-note"></div>`;
      $('util-bug-go').addEventListener('click', async () => {
        const text = $('util-bug-text').value.trim(); if (!text) { toast('내용을 적어 주세요'); return; }
        const r = await fetch(`${API}/reports.json`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ by: $('util-bug-by').value.trim() || '익명', where: $('util-bug-where').value.trim(), text, at: Date.now() }) });
        $('util-bug-msg').textContent = r.ok ? '제보를 보냈습니다. 감사합니다!' : '전송 실패 — 잠시 후 다시 시도해 주세요.';
        if (r.ok) $('util-bug-text').value = '';
      });
    }
  }

  /* ---------------- 공지 / 점검 모드 (부팅 시 확인) ---------------- */
  async function checkSettings() {
    const s = await jget('settings'); if (!s) return;
    const banner = $('site-notice');
    if (banner) { const on = !!(s.notice && s.notice.on && s.notice.text); banner.classList.toggle('hidden', !on); if (on) $('site-notice-text').textContent = s.notice.text; }
    if (s.maintenance && !admin.isAdmin()) {
      const m = $('maint-overlay'); if (m) { m.classList.remove('hidden'); $('maint-text').textContent = (s.notice && s.notice.text) || '잠시 점검 중입니다. 곧 돌아올게요.'; }
    } else { const m = $('maint-overlay'); if (m) m.classList.add('hidden'); }
  }

  /* ---------------- wiring ---------------- */
  function wire() {
    const ab = $('btn-admin'); if (ab) ab.addEventListener('click', () => { app.audio.play('ui_click'); openPanel('dash'); });
    const aac = $('acct-admin'); if (aac) aac.addEventListener('click', () => { $('account-modal').classList.add('hidden'); openPanel('dash'); });
    const ac = $('admin-close'); if (ac) ac.addEventListener('click', () => $('admin-modal').classList.add('hidden'));
    const mb = $('btn-mail'); if (mb) mb.addEventListener('click', () => { app.audio.play('ui_click'); openUtility('mail'); });
    const uc = $('util-close'); if (uc) uc.addEventListener('click', () => $('utility-modal').classList.add('hidden'));
    const nd = $('site-notice-close'); if (nd) nd.addEventListener('click', () => $('site-notice').classList.add('hidden'));
    toggleAdminButton();
    refreshMailBadge();
    checkSettings();
  }
  wire();
  return admin;
}
