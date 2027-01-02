/*
 * CUE & LANE v2.1.0 — account (ID/PW login · sign-up · my account) + 3D skin & title shop UI + 오늘의 할인 popup.
 * Pure DOM: reads/writes the account store (account.js) and asks main to refresh the 3D skins.
 *
 *   v2.0.5 (#49680): every shop skin card is a real 3D .glb skin with its real 3D WebP thumbnail.
 *                   The 2D canvas previews and all procedural skins are gone.
 *   v2.0.5 (#49651): 칭호 tab (36 CC0 banner titles) + 오늘의 할인 popup (KST date seed, 20~40% OFF,
 *                   today's-deal price is the exact price the store deducts).
 */
import { store, profileAverages, freshProfile } from './account.js?v=2.1.5';
import { skinList, findSkin, is3DShopSkin } from './skins.js?v=2.1.5';
import { TITLE_LIST, TITLE_RARITY, findTitle, titleBadgeHtml, titleCondition, titleImg } from './titles.js?v=2.1.5';
import { getDailyDeals, allDailyDeals, dealFor, isTicketHidden, setTicketHidden } from './deals.js?v=2.1.5';
import { kstDateKey } from './progression.js?v=2.1.5';

const $ = (id) => document.getElementById(id);
const show = (el) => el && el.classList.remove('hidden');
const hide = (el) => el && el.classList.add('hidden');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n || 0).toLocaleString('ko-KR');

let hooks = { audio: null, toast: () => {}, onProfileChange: null, getNick: () => '' };
let authMode = 'login';
let authBusy = false;
let shopKind = 'cue';
let wired = false;

const DEAL_HIDE_KEY = 'cl_deal_hide_v1';   // v2.0.5 — "오늘 하루 보지 않기" stores today's KST date key
let dealsShownThisLoad = false;

function todayKey() { return kstDateKey(); }

/** Today's price for a shop item (skin or title): deal price when it is on today's 오늘의 할인 list. */
function priceToday(kind, id, regular) {
  const d = dealFor(kind, id, todayKey());
  if (d && d.price < regular) return { price: d.price, pct: d.pct };
  return { price: regular, pct: 0 };
}

/* ------------------------------ shared render ------------------------------ */

function render(snap) {
  const p = snap.profile;
  const coins = p ? p.coins : 0;
  const cv = $('coin-val'); if (cv) cv.textContent = fmt(coins);
  const lbl = $('btn-account-label'); if (lbl) lbl.textContent = snap.signedIn && p ? p.nick : '로그인';
  const acc = $('btn-account'); if (acc) acc.classList.toggle('signed', !!snap.signedIn);
  applyTitleBanners(p);
  if (!$('shop-modal').classList.contains('hidden')) renderShop();
  if (!$('account-modal').classList.contains('hidden')) renderAccount();
  if (!$('deal-modal').classList.contains('hidden')) renderDealModal();
  refreshDealTickets();
}

/** v2.0.5 — equipped title banner on the top profile chips (hub header + pool/bowling lobbies). */
export function applyTitleBanners(p) {
  const id = p && p.equippedTitle ? p.equippedTitle : null;
  const html = id ? titleBadgeHtml(id, { size: 'sm' }) : '';
  for (const elId of ['hub-title-chip']) {
    const el = $(elId); if (!el) continue;
    el.innerHTML = html; el.classList.toggle('hidden', !html);
  }
  document.querySelectorAll('.js-title-chip').forEach((el) => {
    el.innerHTML = html; el.classList.toggle('hidden', !html);
    el.classList.toggle('has-title', !!html);
  });
}

function applyProfileChange(snap) {
  if (!hooks.onProfileChange) return;
  try { hooks.onProfileChange(snap.profile, snap); } catch (e) { console.warn('[account-ui] profile hook failed', e); }
}

/* ------------------------------ auth modal ------------------------------ */

function setAuthMode(mode) {
  authMode = mode === 'signup' ? 'signup' : 'login';
  $('auth-tab-login').classList.toggle('selected', authMode === 'login');
  $('auth-tab-signup').classList.toggle('selected', authMode === 'signup');
  $('auth-title').textContent = authMode === 'signup' ? '회원가입' : '로그인';
  $('auth-submit').querySelector('span').textContent = authMode === 'signup' ? '가입하고 시작' : '로그인';
  $('auth-nick-field').classList.toggle('hidden', authMode !== 'signup');
  $('auth-pw').setAttribute('autocomplete', authMode === 'signup' ? 'new-password' : 'current-password');
  $('auth-pw').placeholder = authMode === 'signup' ? '4자리 이상' : '비밀번호';
  $('auth-err').textContent = '';
  if (authMode === 'signup' && !$('auth-nick').value) {
    try { $('auth-nick').value = (hooks.getNick() || '').slice(0, 12); } catch (_) {}
  }
}

function openAuth(mode = 'login', id = '') {
  setAuthMode(mode);
  if (id) $('auth-id').value = id;
  if (authMode === 'signup') { $('auth-nick').value = (hooks.getNick() || '').slice(0, 12); }
  $('auth-err').textContent = '';
  show($('auth-modal'));
  setTimeout(() => { try { $('auth-id').focus(); } catch (_) {} }, 70);
}

async function submitAuth() {
  if (authBusy) return;
  const id = $('auth-id').value.trim();
  const pw = $('auth-pw').value;
  const btn = $('auth-submit');
  authBusy = true; btn.classList.add('disabled');
  const span = btn.querySelector('span'); const oldTxt = span.textContent; span.textContent = '확인 중…';
  try {
    const r = authMode === 'signup'
      ? await store.signup(id, pw, $('auth-nick').value)
      : await store.login(id, pw);
    if (!r.ok) {
      $('auth-err').textContent = r.error || '실패했습니다.';
      if (hooks.audio) hooks.audio.play('ui_back');
      return;
    }
    if (hooks.audio) hooks.audio.play('ui_confirm');
    hide($('auth-modal'));
    $('auth-pw').value = '';
    const who = r.profile ? r.profile.nick : id;
    hooks.toast(authMode === 'signup'
      ? `가입 완료 · ${who}님, 환영합니다${r.merged ? ' (게스트 코인 합침)' : ''}`
      : `로그인 · ${who}${r.merged ? ' · 게스트 코인을 합쳤어요' : ''}`);
  } catch (e) {
    $('auth-err').textContent = '처리 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
  } finally {
    authBusy = false; btn.classList.remove('disabled'); span.textContent = oldTxt;
  }
}

/* ------------------------------ account modal ------------------------------ */

function renderAccount() {
  const s = store.snapshot(); const p = s.profile; if (!p) return;
  $('acct-nick').textContent = p.nick;
  $('acct-id').textContent = '@' + (s.id || '');
  $('acct-coins').textContent = fmt(p.coins);
  const tb = $('acct-title-banner');
  if (tb) {
    tb.innerHTML = p.equippedTitle
      ? titleBadgeHtml(p.equippedTitle, { size: 'lg' }) + `<small class="acct-title-sub">${esc(titleCondition(findTitle(p.equippedTitle)))}</small>`
      : '<span class="title-banner empty tb-lg"><b>장착한 칭호 없음</b></span><small class="acct-title-sub">상점 · 칭호 탭에서 장착할 수 있어요</small>';
  }
  const av = profileAverages(p);
  const st = p.stats;
  const best = st.pool.best || '—';
  const pavg = av.poolAvg ? av.poolAvg : '—';
  const bavg = av.bowlAvg ? av.bowlAvg : '—';
  $('acct-stats').innerHTML = `
    <div class="acct-row"><span class="acct-k">당구</span><span class="acct-v"><b>${st.pool.wins}승 ${st.pool.losses}패</b> · 최고점 <b>${best}</b> · 평균 <b>${pavg}</b></span></div>
    <div class="acct-row"><span class="acct-k">볼링</span><span class="acct-v"><b>${st.bowl.games}게임</b> · 최고점 <b>${st.bowl.high || '—'}</b> · 평균 <b>${bavg}</b> · 스트라이크 <b>${st.bowl.strikes}</b> · 스페어 <b>${st.bowl.spares}</b></span></div>
    <div class="acct-row"><span class="acct-k">스페어 챌린지</span><span class="acct-v">도전 <b>${st.spare.runs}회</b> · 클리어 <b>${st.spare.cleared}</b> · 최고 <b>${st.spare.best}/5</b></span></div>
    <div class="acct-row"><span class="acct-k">보유 스킨 · 칭호</span><span class="acct-v">큐대 <b>${p.owned.cue.length}/${skinList('cue').length}</b> · 볼링공 <b>${p.owned.ball.length}/${skinList('ball').length}</b> · 칭호 <b>${(p.titles || []).length}/${TITLE_LIST.length}</b></span></div>`;
  const inp = $('acct-nick-input');
  if (document.activeElement !== inp) inp.value = p.nick;
}

function openAccount() {
  if (!store.isSignedIn()) return openAuth('login');
  show($('account-modal'));
  renderAccount();
}

/* ------------------------------ shop modal ------------------------------ */

function openShop(kind) {
  if (kind === 'cue' || kind === 'ball' || kind === 'title') shopKind = kind;
  show($('shop-modal'));
  renderShop();
}

function skinButton(skin, owned, equipped, coins, kind) {
  if (equipped) return `<button class="skin-btn equipped" data-act="equipped" data-kind="${kind}" data-id="${skin.id}" disabled><svg class="ic"><use href="#i-check"/></svg><span>장착 중</span></button>`;
  if (owned) return `<button class="skin-btn equip" data-act="equip" data-kind="${kind}" data-id="${skin.id}"><span>장착</span></button>`;
  const { price, pct } = priceToday(kind, skin.id, skin.price);
  const poor = coins < price;
  return `<button class="skin-btn buy${poor ? ' poor' : ''}" data-act="buy" data-kind="${kind}" data-id="${skin.id}"><svg class="ic"><use href="#i-coin"/></svg><span>${pct ? `할인 구매 · ${fmt(price)}` : `구매 · ${fmt(price)}`}</span></button>`;
}

function skinCardHtml(skin, p, kind) {
  const owned = p.owned[kind].includes(skin.id);
  const eq = p.equipped[kind] === skin.id;
  const { pct } = priceToday(kind, skin.id, skin.price);
  const media = `<img class="skin-thumb" src="${skin.thumb}?v=2.1.5" alt="${esc(skin.name)}" loading="lazy" decoding="async" draggable="false"${skin.author ? ` title="${esc(skin.name)} — ${esc(skin.author)} (${esc(skin.license || 'CC BY 4.0')})"` : ''}/>`;
  return `<div class="skin-card real3d${eq ? ' equipped' : ''}${owned ? ' owned' : ''}" data-id="${skin.id}" data-kind="${kind}">
    <div class="skin-stage">${media}${pct ? `<span class="deal-tag">오늘의 할인 -${pct}%</span>` : ''}</div>
    <div class="skin-top"><b class="skin-name">${esc(skin.name)}</b><span class="skin-tier">${esc(skin.tier)}</span></div>
    <p class="skin-desc">${esc(skin.desc)}</p>
    ${skinButton(skin, owned, eq, p.coins, kind)}
  </div>`;
}

function titleCardHtml(t, p) {
  const owned = (p.titles || []).includes(t.id);
  const eq = p.equippedTitle === t.id;
  const r = TITLE_RARITY[t.rarity] || TITLE_RARITY.common;
  let btn;
  if (eq) btn = `<button class="skin-btn equipped" data-act="equipped" data-kind="title" data-id="${t.id}" disabled><svg class="ic"><use href="#i-check"/></svg><span>장착 중</span></button>`;
  else if (owned) btn = `<button class="skin-btn equip" data-act="equip" data-kind="title" data-id="${t.id}"><span>장착</span></button>`;
  else if (t.unlock === 'buy') {
    const { price, pct } = priceToday('title', t.id, t.price);
    const poor = p.coins < price;
    btn = `<button class="skin-btn buy${poor ? ' poor' : ''}" data-act="buy" data-kind="title" data-id="${t.id}"><svg class="ic"><use href="#i-coin"/></svg><span>${pct ? `할인 구매 · ${fmt(price)}` : `구매 · ${fmt(price)}`}</span></button>`;
  } else btn = `<button class="skin-btn locked" data-act="locked" data-kind="title" data-id="${t.id}" disabled><svg class="ic"><use href="#i-lock"/></svg><span>${t.unlock === 'stat' ? '전적 달성' : t.unlock === 'pass' ? `패스 Lv.${t.passLevel}` : '기본'}</span></button>`;
  return `<div class="skin-card title-card${eq ? ' equipped' : ''}${owned ? ' owned' : ''}${owned ? '' : ' locked'}" data-id="${t.id}" data-kind="title">
    <div class="title-stage ${r.cls}">${titleBadgeHtml(t.id, { size: 'lg' })}</div>
    <div class="skin-top"><b class="skin-name">${esc(t.name)}</b><span class="title-rarity ${r.cls}">${r.kr}</span></div>
    <p class="skin-desc">${esc(t.en)} · ${esc(titleCondition(t))}</p>
    ${btn}
  </div>`;
}

function renderShop() {
  const p = store.profile() || freshProfile('플레이어');
  const sc = $('shop-coins'); if (sc) sc.textContent = fmt(p.coins);
  document.querySelectorAll('#shop-tabs .shop-tab').forEach((b) => b.classList.toggle('selected', b.dataset.kind === shopKind));
  const grid = $('skin-grid'); if (!grid) return;
  if (shopKind === 'title') {
    grid.classList.add('title-grid');
    grid.innerHTML = TITLE_LIST.map((t) => titleCardHtml(t, p)).join('');
  } else {
    grid.classList.remove('title-grid');
    const list = skinList(shopKind).filter(is3DShopSkin);   // v2.0.5: real 3D .glb skins only
    grid.innerHTML = list.map((skin) => skinCardHtml(skin, p, shopKind)).join('');
  }
  const note = $('shop-note');
  if (note) {
    const s = store.snapshot();
    note.textContent = s.signedIn
      ? '구매한 스킨·칭호와 코인은 계정에 저장돼 다른 기기에서도 그대로 이어집니다.'
      : '게스트로 모은 코인은 이 기기에만 저장돼요 · 로그인하면 다른 기기와 이어집니다.';
    note.textContent += ' 상점의 모든 스킨은 실사 3D(.glb) 모델 + 3D 렌더링 썸네일입니다 (Sketchfab CC BY 4.0 · assets/CREDITS.md). 칭호 배너 배경은 CC0 텍스처 36종입니다.';
  }
  const dealBtn = $('shop-deal-btn');
  if (dealBtn) { const both = allDailyDeals(todayKey()); dealBtn.classList.toggle('hot', both.pool.length + both.bowling.length > 0); }
}

function onGridClick(e) {
  const btn = e.target.closest('.skin-btn'); if (!btn) return;
  const act = btn.dataset.act; const id = btn.dataset.id;
  const kind = btn.dataset.kind || shopKind;
  if (!act || act === 'equipped' || act === 'locked') return;
  if (kind === 'title') {
    if (act === 'equip') {
      const r = store.equipTitle(id);
      if (r.ok) { if (hooks.audio) hooks.audio.play('ui_confirm'); hooks.toast(`${r.title ? r.title.name : '칭호'} 장착 완료`); }
      else { if (hooks.audio) hooks.audio.play('ui_back'); hooks.toast(r.error || '장착하지 못했습니다'); }
      return;
    }
    if (act === 'buy') {
      const r = store.buyTitle(id);
      if (r.ok) { if (hooks.audio) hooks.audio.play('ui_confirm'); hooks.toast(`${r.title.name} 구매 완료${r.discounted ? ` · 오늘의 할인 -${r.pct}% (${fmt(r.price)} 코인)` : ` · ${fmt(r.price)} 코인`} · 바로 장착했습니다`); }
      else { if (hooks.audio) hooks.audio.play('ui_back'); hooks.toast(r.error || '구매하지 못했습니다'); }
    }
    return;
  }
  if (act === 'equip') {
    const r = store.equip(kind, id);
    if (r.ok) { if (hooks.audio) hooks.audio.play('ui_confirm'); hooks.toast(`${r.skin.name} 장착 완료`); }
    else { if (hooks.audio) hooks.audio.play('ui_back'); hooks.toast(r.error || '장착하지 못했습니다'); }
    return;
  }
  if (act === 'buy') {
    const r = store.buy(kind, id);
    if (r.ok) { if (hooks.audio) hooks.audio.play('ui_confirm'); hooks.toast(`${r.skin.name} 구매 완료${r.discounted ? ` · 오늘의 할인 -${r.pct}% (${fmt(r.price)} 코인)` : ''} · 바로 장착했습니다`); }
    else { if (hooks.audio) hooks.audio.play('ui_back'); hooks.toast(r.error || '구매하지 못했습니다'); }
  }
}

/* ------------------------------ v2.0.5 오늘의 할인 popup ------------------------------ */

const KIND_LABEL = { cue: '당구 큐대', ball: '볼링공', title: '칭호' };

function dealCardHtml(d, p) {
  const owned = d.kind === 'title' ? (p.titles || []).includes(d.id) : (p.owned[d.kind] || []).includes(d.id);
  const equipped = d.kind === 'title' ? p.equippedTitle === d.id : p.equipped[d.kind] === d.id;
  const art = d.artType === 'banner'
    ? `<div class="deal-banner ${d.rarity ? TITLE_RARITY[d.rarity].cls : ''}">${titleBadgeHtml(d.id, { size: 'lg' })}</div>`
    : `<img class="deal-thumb" src="${d.art}?v=2.1.5" alt="${esc(d.name)}" loading="lazy" decoding="async" draggable="false"/>`;
  const poor = p.coins < d.price;
  let btn;
  if (equipped) btn = `<button class="skin-btn equipped" disabled><svg class="ic"><use href="#i-check"/></svg><span>장착 중</span></button>`;
  else if (owned) btn = `<button class="skin-btn equip" data-act="deal-equip" data-kind="${d.kind}" data-id="${d.id}"><span>장착</span></button>`;
  else btn = `<button class="skin-btn buy${poor ? ' poor' : ''}" data-act="deal-buy" data-kind="${d.kind}" data-id="${d.id}"><svg class="ic"><use href="#i-coin"/></svg><span>할인가 구매 · ${fmt(d.price)}</span></button>`;
  return `<div class="deal-card${owned ? ' owned' : ''}" data-kind="${d.kind}" data-id="${d.id}">
    <div class="deal-art">
      ${art}
      <span class="deal-off">-${d.pct}%</span>
      <span class="deal-kind">${KIND_LABEL[d.kind] || ''}</span>
    </div>
    <div class="deal-body">
      <b class="deal-name">${esc(d.name)}</b>
      <span class="deal-tier">${esc(d.tier || '')}</span>
      <div class="deal-prices"><s class="deal-orig">${fmt(d.original)}</s><b class="deal-now"><svg class="ic"><use href="#i-coin"/></svg>${fmt(d.price)}</b></div>
      ${btn}
    </div>
  </div>`;
}

function dealSectionHtml(sport, deals, p) {
  const label = sport === 'pool' ? '당구' : '볼링';
  const sub = sport === 'pool' ? '큐대 스킨 · 당구 칭호' : '볼링공 스킨 · 볼링 칭호';
  return `<section class="deal-section" data-sport="${sport}">` +
    `<header class="deal-sec-head"><b class="deal-sec-title">${label} 오늘의 할인</b><span>${sub}</span></header>` +
    `<div class="deal-grid">${deals.map((d) => dealCardHtml(d, p)).join('')}</div></section>`;
}

function renderDealModal() {
  const p = store.profile() || freshProfile('플레이어');
  const list = $('deal-list'); if (!list) return;
  const both = allDailyDeals(todayKey());
  const coinsEl = $('deal-coins'); if (coinsEl) coinsEl.textContent = fmt(p.coins);
  const dateEl = $('deal-date'); if (dateEl) dateEl.textContent = todayKey().replace(/-/g, '.');
  list.innerHTML = dealSectionHtml('pool', both.pool, p) + dealSectionHtml('bowling', both.bowling, p);
  // v2.1.0: highlight the section that matches the shop tab the user came from
  const activeSport = shopKind === 'ball' ? 'bowling' : 'pool';
  list.querySelectorAll('.deal-section').forEach((sec) => sec.classList.toggle('focus', sec.dataset.sport === activeSport));
  const cb = $('deal-hide');
  if (cb) { let hid = ''; try { hid = localStorage.getItem(DEAL_HIDE_KEY) || ''; } catch (_) {} cb.checked = hid === todayKey(); }
}

function onDealListClick(e) {
  const btn = e.target.closest('.skin-btn'); if (!btn) return;
  const act = btn.dataset.act; const kind = btn.dataset.kind; const id = btn.dataset.id;
  if (!act) return;
  if (act === 'deal-equip') {
    const r = kind === 'title' ? store.equipTitle(id) : store.equip(kind, id);
    if (r.ok) { if (hooks.audio) hooks.audio.play('ui_confirm'); hooks.toast('장착 완료'); }
    else { if (hooks.audio) hooks.audio.play('ui_back'); hooks.toast(r.error || '장착하지 못했습니다'); }
    return;
  }
  if (act === 'deal-buy') {
    const r = kind === 'title' ? store.buyTitle(id) : store.buy(kind, id);
    if (r.ok) {
      if (hooks.audio) hooks.audio.play('ui_confirm');
      const nm = r.title ? r.title.name : r.skin.name;
      hooks.toast(`오늘의 할인 구매 완료 · ${nm} · ${fmt(r.price)} 코인 (-${r.pct}%) · 바로 장착`);
    } else { if (hooks.audio) hooks.audio.play('ui_back'); hooks.toast(r.error || '구매하지 못했습니다'); }
  }
}

/** Open the 오늘의 할인 popup on demand (shop header button). */
export function openDeals() {
  show($('deal-modal'));
  renderDealModal();
  dealsShownThisLoad = true;
}

function closeDeals() { hide($('deal-modal')); }

/**
 * v2.1.0 (#49887): the big 중앙 오늘의 할인 popup is NO LONGER auto-opened on visit.
 * Today's deals live on the small tactile tickets inside the 당구 / 볼링 lobbies (and the shop's
 * 오늘의 할인 button). Kept as a safe no-op so older call sites never break.
 */
export function maybeShowDeals() { return false; }

function onDealHideChange(e) {
  const on = !!e.target.checked;
  try { if (on) localStorage.setItem(DEAL_HIDE_KEY, todayKey()); else localStorage.removeItem(DEAL_HIDE_KEY); } catch (_) {}
  hooks.toast(on ? '오늘은 이 할인 팝업을 다시 띄우지 않아요' : '다음 접속 때 다시 보여드릴게요', 1800);
}

/* ------------------------------ v2.1.0 종목별 소형 할인 티켓 (로비 가장자리) ------------------------------ */

const TICKET_HIDE_KEY = 'cl_deal_ticket_hide_v1';   // v2.1.0 — { date, pool:bool, bowling:bool } (bool = 오늘 하루 숨김)

function ticketHideRaw() { try { return localStorage.getItem(TICKET_HIDE_KEY) || ''; } catch (_) { return ''; } }
function ticketHiddenToday(sport) { return isTicketHidden(ticketHideRaw(), todayKey(), sport); }
function hideTicketToday(sport) {
  const next = setTicketHidden(ticketHideRaw(), todayKey(), sport, true);
  try { localStorage.setItem(TICKET_HIDE_KEY, JSON.stringify(next)); } catch (_) {}
}
export function refreshDealTicketsVisibility() { refreshDealTickets(); }

function dealTicketHtml(sport, d, p) {
  const pre = sport === 'pool' ? 'pool' : 'bowl';
  const owned = d.kind === 'title' ? (p.titles || []).includes(d.id) : (p.owned[d.kind] || []).includes(d.id);
  const equipped = d.kind === 'title' ? p.equippedTitle === d.id : (p.equipped[d.kind] === d.id);
  const art = d.artType === 'banner'
    ? `<span class="ldt-banner ${d.rarity ? TITLE_RARITY[d.rarity].cls : ''}">${titleBadgeHtml(d.id, { size: 'sm' })}</span>`
    : `<img class="ldt-thumb" src="${d.art}?v=2.1.5" alt="" loading="lazy" decoding="async" draggable="false"/>`;
  const more = getDailyDeals(todayKey(), sport).length - 1;
  const state = equipped ? '<em class="ldt-owned">장착 중</em>' : owned ? '<em class="ldt-owned">보유 중</em>' : '';
  return `<aside class="lobby-deal-ticket ${sport}" id="${pre}-deal-ticket" data-sport="${sport}" data-kind="${d.kind}" data-id="${d.id}" aria-label="오늘의 할인 ${esc(d.name)}">` +
    `<button class="ldt-main" type="button" data-act="ticket-open" data-kind="${d.kind}" data-id="${d.id}" aria-label="오늘의 할인 ${esc(d.name)} 상점에서 보기">` +
      `<span class="ldt-art">${art}</span>` +
      `<span class="ldt-body">` +
        `<span class="ldt-kicker">오늘의 할인 <b class="ldt-off">-${d.pct}%</b>${more > 0 ? `<em class="ldt-more">+${more}</em>` : ''}${state}</span>` +
        `<b class="ldt-name">${esc(d.name)}</b>` +
        `<span class="ldt-prices"><s class="ldt-orig">${fmt(d.original)}</s><b class="ldt-now"><svg class="ic" width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-coin"/></svg>${fmt(d.price)}</b></span>` +
        `<span class="ldt-hint" aria-hidden="true">× 오늘 하루 숨기기</span>` +
      `</span>` +
    `</button>` +
    `<button class="ldt-hide" type="button" data-act="ticket-hide" aria-label="오늘 하루 숨기기" title="오늘 하루 숨기기"><svg class="ic" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-close"/></svg></button>` +
  `</aside>`;
}

/** Re-renders the small pool / bowling lobby deal tickets (hidden when dismissed for today). */
function refreshDealTickets() {
  const p = store.profile() || freshProfile('플레이어');
  const both = allDailyDeals(todayKey());
  for (const sport of ['pool', 'bowling']) {
    const layer = sport === 'pool' ? $('pool-lobby-layer') : $('bowl-lobby-layer');
    const host = (layer && layer.querySelector && layer.querySelector('.lobby-main')) || layer;
    const pre = sport === 'pool' ? 'pool' : 'bowl';
    const old = $(pre + '-deal-ticket');
    const deals = both[sport] || [];
    if (!host || !deals.length || ticketHiddenToday(sport)) { if (old) old.remove(); continue; }
    const html = dealTicketHtml(sport, deals[0], p);
    if (old) old.outerHTML = html;
    else host.insertAdjacentHTML('beforeend', html);
  }
}

function flashShopCard(id) {
  const card = document.querySelector(`#skin-grid .skin-card[data-id="${id}"]`);
  if (!card) return;
  card.classList.add('deal-flash');
  try { card.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) {}
  setTimeout(() => { try { card.classList.remove('deal-flash'); } catch (_) {} }, 2200);
}

function onTicketClick(e) {
  const hideBtn = e.target.closest('.lobby-deal-ticket .ldt-hide');
  if (hideBtn) {
    e.preventDefault(); e.stopPropagation();
    const t = hideBtn.closest('.lobby-deal-ticket'); const sport = t && t.dataset.sport;
    if (sport) hideTicketToday(sport === 'bowling' ? 'bowling' : 'pool');
    if (hooks.audio) hooks.audio.play('ui_back');
    hooks.toast('오늘 하루 이 할인 티켓을 숨겼어요', 1800);
    refreshDealTickets();
    return;
  }
  const main = e.target.closest('.lobby-deal-ticket .ldt-main');
  if (main) {
    e.preventDefault(); e.stopPropagation();
    const kind = main.dataset.kind; const id = main.dataset.id;
    if (hooks.audio) hooks.audio.play('ui_click');
    openShop(kind === 'ball' ? 'ball' : kind === 'cue' ? 'cue' : 'title');
    flashShopCard(id);
  }
}

/* ------------------------------ wiring ------------------------------ */

export function initAccountUI(options = {}) {
  hooks = Object.assign(hooks, options || {});
  if (wired) return;
  wired = true;

  // v2.1.0: lobby deal ticket taps (open the matching shop tab / hide for today)
  document.addEventListener('click', onTicketClick);
  refreshDealTickets();

  // hub / home entry buttons
  const acc = $('btn-account'); if (acc) acc.addEventListener('click', () => { if (hooks.audio) hooks.audio.play('ui_click'); if (store.isSignedIn()) openAccount(); else openAuth('login'); });
  const shop = $('btn-shop'); if (shop) shop.addEventListener('click', () => { if (hooks.audio) hooks.audio.play('ui_click'); openShop('cue'); });
  const chip = $('coin-chip'); if (chip) chip.addEventListener('click', () => { if (hooks.audio) hooks.audio.play('ui_click'); openShop(shopKind); });
  const ps = $('pool-home-skin'); if (ps) ps.addEventListener('click', () => { if (hooks.audio) hooks.audio.play('ui_click'); openShop('cue'); });
  const bs = $('bowl-home-skin'); if (bs) bs.addEventListener('click', () => { if (hooks.audio) hooks.audio.play('ui_click'); openShop('ball'); });

  // shop modal
  const sClose = $('shop-close'); if (sClose) sClose.addEventListener('click', () => { if (hooks.audio) hooks.audio.play('ui_back'); hide($('shop-modal')); });
  const sm = $('shop-modal'); if (sm) sm.addEventListener('click', (e) => { if (e.target === sm) hide(sm); });
  document.querySelectorAll('#shop-tabs .shop-tab').forEach((b) => b.addEventListener('click', () => { if (hooks.audio) hooks.audio.play('ui_select'); shopKind = b.dataset.kind; renderShop(); }));
  const grid = $('skin-grid'); if (grid) grid.addEventListener('click', onGridClick);
  const dealBtn = $('shop-deal-btn'); if (dealBtn) dealBtn.addEventListener('click', () => { if (hooks.audio) hooks.audio.play('ui_select'); openDeals(); });

  // v2.0.5 오늘의 할인 modal
  const dClose = $('deal-close'); if (dClose) dClose.addEventListener('click', () => { if (hooks.audio) hooks.audio.play('ui_back'); closeDeals(); });
  const dm = $('deal-modal'); if (dm) dm.addEventListener('click', (e) => { if (e.target === dm) closeDeals(); });
  const dList = $('deal-list'); if (dList) dList.addEventListener('click', onDealListClick);
  const dHide = $('deal-hide'); if (dHide) dHide.addEventListener('change', onDealHideChange);
  const dOk = $('deal-ok'); if (dOk) dOk.addEventListener('click', () => { if (hooks.audio) hooks.audio.play('ui_confirm'); closeDeals(); });

  // auth modal
  $('auth-tab-login').addEventListener('click', () => { if (hooks.audio) hooks.audio.play('ui_select'); setAuthMode('login'); });
  $('auth-tab-signup').addEventListener('click', () => { if (hooks.audio) hooks.audio.play('ui_select'); setAuthMode('signup'); });
  $('auth-submit').addEventListener('click', () => { if (hooks.audio) hooks.audio.play('ui_click'); submitAuth(); });
  $('auth-close').addEventListener('click', () => { if (hooks.audio) hooks.audio.play('ui_back'); hide($('auth-modal')); });
  const am = $('auth-modal'); if (am) am.addEventListener('click', (e) => { if (e.target === am) hide(am); });
  $('auth-pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') submitAuth(); });
  $('auth-id').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('auth-pw').focus(); });
  $('auth-nick').addEventListener('keydown', (e) => { if (e.key === 'Enter') submitAuth(); });

  // account modal
  $('acct-close').addEventListener('click', () => { if (hooks.audio) hooks.audio.play('ui_back'); hide($('account-modal')); });
  const acm = $('account-modal'); if (acm) acm.addEventListener('click', (e) => { if (e.target === acm) hide(acm); });
  $('acct-shop').addEventListener('click', () => { if (hooks.audio) hooks.audio.play('ui_click'); hide($('account-modal')); openShop(shopKind === 'title' ? 'title' : shopKind); });
  const act = $('acct-titles'); if (act) act.addEventListener('click', () => { if (hooks.audio) hooks.audio.play('ui_click'); hide($('account-modal')); openShop('title'); });
  $('acct-logout').addEventListener('click', () => {
    if (hooks.audio) hooks.audio.play('ui_back');
    store.logout(); hide($('account-modal'));
    hooks.toast('로그아웃 · 게스트로 이어서 플레이합니다');
  });
  $('acct-nick-save').addEventListener('click', () => {
    const r = store.rename($('acct-nick-input').value);
    if (r.ok) { if (hooks.audio) hooks.audio.play('ui_confirm'); hooks.toast(`닉네임 변경 · ${r.profile.nick}`); }
    else { if (hooks.audio) hooks.audio.play('ui_back'); hooks.toast(r.error || '변경하지 못했습니다'); }
  });
  $('acct-nick-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('acct-nick-save').click(); });

  store.on((snap) => {
    render(snap);
    applyProfileChange(snap);
    // v2.0.5 — announce newly earned achievement / pass titles right away
    try {
      const notices = store.takeTitleNotices ? store.takeTitleNotices() : [];
      for (const id of notices) {
        const t = findTitle(id);
        if (t) hooks.toast(`새 칭호 획득 · ${t.name} — 상점 칭호 탭에서 장착하세요`, 3000);
      }
    } catch (_) {}
  });
}

/** Called by main after store.restore() to paint the wallet / login button / title banner. */
export function refreshAccountUI() {
  const snap = store.snapshot();
  render(snap);
  applyProfileChange(snap);
  refreshDealTickets();
}

export { openAuth, openAccount, openShop, closeDeals, refreshDealTickets };
