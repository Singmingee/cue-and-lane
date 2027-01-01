/*
 * CUE & LANE v1.3 — account (ID/PW login · sign-up · my account) + skin shop UI.
 * Pure DOM: reads/writes the account store (account.js) and asks main to refresh the 3D skins.
 */
import { store, profileAverages, freshProfile } from './account.js?v=1.9.5';
import { skinList, findSkin } from './skins.js?v=1.9.5';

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

/* ------------------------------ colour helpers (2D previews) ------------------------------ */
const _rgb = (hex) => { const n = parseInt(String(hex).replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const _hex = (r, g, b) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const _sh = (hex, k) => { const [r, g, b] = _rgb(hex); return k >= 0 ? _hex(r + (255 - r) * k, g + (255 - g) * k, b + (255 - b) * k) : _hex(r * (1 + k), g * (1 + k), b * (1 + k)); };
const _a = (hex, a) => { const [r, g, b] = _rgb(hex); return `rgba(${r},${g},${b},${a})`; };

function vGrad(ctx, y0, y1, color, hi = 0.32, lo = -0.45) {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, _sh(color, hi)); g.addColorStop(0.45, color); g.addColorStop(1, _sh(color, lo));
  return g;
}

/** 2D cue stick preview (butt on the left → tip on the right). */
export function drawCuePreview(cv, skin) {
  const ctx = cv.getContext('2d'); const W = cv.width, H = cv.height;
  ctx.clearRect(0, 0, W, H);
  const L = skin.look;
  const cy = H * 0.52;
  const x0 = 16, len = W - 32;
  const scale = len / 1.826;
  const yScale = H / 150;
  // segments from butt cap (left) to tip (right): [name, len, rStart, rEnd]
  const segs = [
    ['cap', 0.020, 0.0160, 0.0164],
    ['butt', 0.150, 0.0164, 0.0150],
    ['wrap', 0.240, 0.0150, 0.0144],
    ['forearm', 0.380, 0.0144, 0.0125],
    ['ring', 0.036, 0.0125, 0.0119],
    ['shaft', 0.960, 0.0116, 0.0074],
    ['ferrule', 0.028, 0.0074, 0.0066],
    ['tip', 0.012, 0.0066, 0.0062],
  ];
  const colors = {
    cap: L.ring, ring: L.ring, ferrule: L.ferrule, tip: L.tip,
    butt: L.buttMap === 'wood' || L.buttMap ? L.butt : L.butt, wrap: L.wrap, forearm: L.forearm, shaft: L.shaft,
  };
  // soft shadow under the stick
  ctx.save();
  ctx.globalAlpha = 0.5; ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.beginPath(); ctx.ellipse(W / 2, cy + 18 * yScale, W * 0.44, 5 * yScale, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  let x = x0;
  for (const [name, sl, r0, r1] of segs) {
    const w = sl * scale;
    const a = r0 * 620 * yScale, b = r1 * 620 * yScale;
    const col = colors[name];
    ctx.fillStyle = vGrad(ctx, cy - Math.max(a, b), cy + Math.max(a, b), col, name === 'ring' || name === 'cap' ? 0.55 : 0.3, name === 'ring' || name === 'cap' ? -0.5 : -0.45);
    ctx.beginPath();
    ctx.moveTo(x, cy - a); ctx.lineTo(x + w, cy - b); ctx.lineTo(x + w, cy + b); ctx.lineTo(x, cy + a); ctx.closePath(); ctx.fill();
    if (name === 'forearm') {
      // inlay pattern: rings + diamonds
      const inl = L.inlay;
      const bx = x, bw = w;
      ctx.fillStyle = inl;
      const thick = Math.max(1.5, 2.2 * yScale);
      if (L.forearmPattern === 'diamond' || L.forearmPattern === 'ivory_band') {
        ctx.fillRect(bx, cy - a * 0.92, bw, thick); ctx.fillRect(bx, cy + a * 0.92 - thick, bw, thick);
        for (let i = 0; i < 3; i++) {
          const cx = bx + bw * (0.25 + i * 0.25), rx = Math.max(2.5, bw * 0.06), ry = a * 0.62;
          ctx.beginPath(); ctx.moveTo(cx, cy - ry); ctx.lineTo(cx + rx, cy); ctx.lineTo(cx, cy + ry); ctx.lineTo(cx - rx, cy); ctx.closePath(); ctx.fill();
        }
      } else if (L.forearmPattern === 'gold_ring') {
        ctx.fillRect(bx, cy - a * 0.95, bw, thick * 1.3); ctx.fillRect(bx, cy + a * 0.95 - thick * 1.3, bw, thick * 1.3);
        ctx.fillRect(bx, cy - thick * 0.6, bw, thick * 1.2);
      } else if (L.forearmPattern === 'carbon_brass') {
        ctx.fillRect(bx, cy - a * 0.96, bw, thick); ctx.fillRect(bx, cy + a * 0.96 - thick, bw, thick);
        ctx.fillRect(bx, cy - thick * 0.5, bw, thick);
      } else if (L.forearmPattern === 'pinstripe') {
        for (const k of [-0.55, 0.55]) ctx.fillRect(bx, cy + a * k - thick * 0.5, bw, thick * 0.9);
      } else if (L.forearmPattern === 'chrome_lines') {
        ctx.fillRect(bx, cy - a * 0.96, bw, thick); ctx.fillRect(bx, cy + a * 0.96 - thick, bw, thick);
        ctx.fillRect(bx + bw * 0.42, cy - thick * 0.5, bw * 0.16, thick);
      }
    }
    if (name === 'shaft' && (L.shaftMap === 'carbon' || L.shaftMap === 'chrome')) {
      // subtle weave / sheen lines along the shaft
      ctx.save(); ctx.globalAlpha = 0.16; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1;
      for (let i = 1; i < 9; i++) { const xx = x + (w * i) / 9; ctx.beginPath(); ctx.moveTo(xx, cy - a * 0.8); ctx.lineTo(xx, cy + a * 0.8); ctx.stroke(); }
      ctx.restore();
    }
    // top highlight line
    ctx.save(); ctx.globalAlpha = 0.35; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, cy - a * 0.55); ctx.lineTo(x + w, cy - b * 0.55); ctx.stroke(); ctx.restore();
    x += w;
  }
}

/** 2D bowling ball preview (glossy sphere + marble swirls + three finger holes). */
export function drawBallPreview(cv, skin) {
  const ctx = cv.getContext('2d'); const W = cv.width, H = cv.height;
  ctx.clearRect(0, 0, W, H);
  const L = skin.look;
  const cx = W / 2, cy = H / 2, R = Math.min(W, H) * 0.39;
  // shadow
  ctx.save(); ctx.globalAlpha = 0.5; ctx.fillStyle = '#000';
  ctx.beginPath(); ctx.ellipse(cx, cy + R * 1.04, R * 0.86, R * 0.16, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  // base sphere
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
  const g = ctx.createRadialGradient(cx - R * 0.38, cy - R * 0.42, R * 0.08, cx, cy, R * 1.16);
  g.addColorStop(0, _sh(L.base2, 0.55)); g.addColorStop(0.34, L.base2); g.addColorStop(0.72, L.base); g.addColorStop(1, _sh(L.base, -0.55));
  ctx.fillStyle = g; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
  // marble swirls
  ctx.lineCap = 'round';
  for (let k = 0; k < 3; k++) {
    ctx.strokeStyle = _a(L.swirl2, 0.5); ctx.lineWidth = R * (0.2 - k * 0.04);
    ctx.beginPath(); ctx.moveTo(cx - R * 1.1, cy + R * (0.45 - k * 0.42));
    ctx.bezierCurveTo(cx - R * 0.35, cy - R * (0.55 + k * 0.2), cx + R * 0.25, cy + R * (0.75 - k * 0.5), cx + R * 1.1, cy - R * (0.35 - k * 0.3));
    ctx.stroke();
    ctx.strokeStyle = _a(L.swirl, 0.72); ctx.lineWidth = R * (0.075 - k * 0.012);
    ctx.beginPath(); ctx.moveTo(cx - R * 1.05, cy + R * (0.25 - k * 0.45));
    ctx.bezierCurveTo(cx - R * 0.3, cy - R * (0.7 + k * 0.15), cx + R * 0.3, cy + R * (0.5 - k * 0.55), cx + R * 1.05, cy - R * (0.5 - k * 0.28));
    ctx.stroke();
  }
  // finger holes
  const holes = [[-0.12, -0.5, 0.13], [0.13, -0.56, 0.13], [0.02, -0.26, 0.14]];
  for (const [hx, hy, hr] of holes) {
    const hg = ctx.createRadialGradient(cx + hx * R - R * 0.02, cy + hy * R - R * 0.02, R * 0.02, cx + hx * R, cy + hy * R, R * hr);
    hg.addColorStop(0, '#020203'); hg.addColorStop(0.8, '#0a0a0c'); hg.addColorStop(1, _sh(L.base, 0.12));
    ctx.fillStyle = hg; ctx.beginPath(); ctx.ellipse(cx + hx * R, cy + hy * R, R * hr * 0.86, R * hr, -0.2, 0, Math.PI * 2); ctx.fill();
  }
  // rim reflection on the lower right + specular highlight
  ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = R * 0.06;
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.85, 0.2, 1.25); ctx.stroke();
  const sp = ctx.createRadialGradient(cx - R * 0.4, cy - R * 0.45, 1, cx - R * 0.4, cy - R * 0.45, R * 0.42);
  sp.addColorStop(0, 'rgba(255,255,255,0.85)'); sp.addColorStop(0.5, 'rgba(255,255,255,0.22)'); sp.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sp; ctx.beginPath(); ctx.ellipse(cx - R * 0.4, cy - R * 0.46, R * 0.3, R * 0.18, -0.5, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  // glass edge
  ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
}

/* ------------------------------ shared render ------------------------------ */

function render(snap) {
  const p = snap.profile;
  const coins = p ? p.coins : 0;
  const cv = $('coin-val'); if (cv) cv.textContent = fmt(coins);
  const lbl = $('btn-account-label'); if (lbl) lbl.textContent = snap.signedIn && p ? p.nick : '로그인';
  const acc = $('btn-account'); if (acc) acc.classList.toggle('signed', !!snap.signedIn);
  if (!$('shop-modal').classList.contains('hidden')) renderShop();
  if (!$('account-modal').classList.contains('hidden')) renderAccount();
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
  const av = profileAverages(p);
  const st = p.stats;
  const best = st.pool.best || '—';
  const pavg = av.poolAvg ? av.poolAvg : '—';
  const bavg = av.bowlAvg ? av.bowlAvg : '—';
  $('acct-stats').innerHTML = `
    <div class="acct-row"><span class="acct-k">당구</span><span class="acct-v"><b>${st.pool.wins}승 ${st.pool.losses}패</b> · 최고점 <b>${best}</b> · 평균 <b>${pavg}</b></span></div>
    <div class="acct-row"><span class="acct-k">볼링</span><span class="acct-v"><b>${st.bowl.games}게임</b> · 최고점 <b>${st.bowl.high || '—'}</b> · 평균 <b>${bavg}</b> · 스트라이크 <b>${st.bowl.strikes}</b> · 스페어 <b>${st.bowl.spares}</b></span></div>
    <div class="acct-row"><span class="acct-k">스페어 챌린지</span><span class="acct-v">도전 <b>${st.spare.runs}회</b> · 클리어 <b>${st.spare.cleared}</b> · 최고 <b>${st.spare.best}/5</b></span></div>
    <div class="acct-row"><span class="acct-k">보유 스킨</span><span class="acct-v">큐대 <b>${p.owned.cue.length}/${skinList('cue').length}</b> · 볼링공 <b>${p.owned.ball.length}/${skinList('ball').length}</b></span></div>`;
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
  if (kind === 'cue' || kind === 'ball') shopKind = kind;
  show($('shop-modal'));
  renderShop();
}

function skinButton(skin, owned, equipped, coins) {
  if (equipped) return `<button class="skin-btn equipped" data-act="equipped" data-id="${skin.id}" disabled><svg class="ic"><use href="#i-check"/></svg><span>장착 중</span></button>`;
  if (owned) return `<button class="skin-btn equip" data-act="equip" data-id="${skin.id}"><span>장착</span></button>`;
  const poor = coins < skin.price;
  return `<button class="skin-btn buy${poor ? ' poor' : ''}" data-act="buy" data-id="${skin.id}"><svg class="ic"><use href="#i-coin"/></svg><span>구매 · ${fmt(skin.price)}</span></button>`;
}

function renderShop() {
  const p = store.profile() || freshProfile('플레이어');
  const sc = $('shop-coins'); if (sc) sc.textContent = fmt(p.coins);
  document.querySelectorAll('#shop-tabs .shop-tab').forEach((b) => b.classList.toggle('selected', b.dataset.kind === shopKind));
  const grid = $('skin-grid'); if (!grid) return;
  const list = skinList(shopKind);
  grid.innerHTML = list.map((skin) => {
    const owned = p.owned[shopKind].includes(skin.id);
    const eq = p.equipped[shopKind] === skin.id;
    // v1.6: real 3D skins show their pre-rendered WebP thumbnail (img — zero canvas/WebGL work);
    // the v1.3 procedural skins keep their lightweight 2D canvas preview.
    const media = skin.thumb
      ? `<img class="skin-thumb" src="${skin.thumb}?v=1.9.5" alt="${esc(skin.name)}" loading="lazy" decoding="async" draggable="false"${skin.author ? ` title="${esc(skin.name)} — ${esc(skin.author)} (${esc(skin.license || 'CC BY 4.0')})"` : ''}/>`
      : `<canvas class="skin-prev" width="300" height="225" data-prev="${skin.id}"></canvas>`;
    return `<div class="skin-card${eq ? ' equipped' : ''}${owned ? ' owned' : ''}${skin.model ? ' real3d' : ''}" data-id="${skin.id}">
      <div class="skin-stage">${media}</div>
      <div class="skin-top"><b class="skin-name">${esc(skin.name)}</b><span class="skin-tier">${esc(skin.tier)}</span></div>
      <p class="skin-desc">${esc(skin.desc)}</p>
      ${skinButton(skin, owned, eq, p.coins)}
    </div>`;
  }).join('');
  grid.querySelectorAll('canvas[data-prev]').forEach((cv) => {
    const skin = findSkin(shopKind, cv.dataset.prev); if (!skin) return;
    if (shopKind === 'cue') drawCuePreview(cv, skin); else drawBallPreview(cv, skin);
  });
  const note = $('shop-note');
  if (note) {
    const s = store.snapshot();
    note.textContent = s.signedIn
      ? '구매한 스킨과 코인은 계정에 저장돼 다른 기기에서도 그대로 이어집니다.'
      : '게스트로 모은 코인은 이 기기에만 저장돼요 · 로그인하면 다른 기기와 이어집니다.';
    note.textContent += ' 실사 3D 스킨은 Sketchfab CC BY 4.0 모델입니다 (저작자 크레딧: assets/CREDITS.md).';
  }
}

function onGridClick(e) {
  const btn = e.target.closest('.skin-btn'); if (!btn) return;
  const act = btn.dataset.act; const id = btn.dataset.id;
  if (!act || act === 'equipped') return;
  if (act === 'equip') {
    const r = store.equip(shopKind, id);
    if (r.ok) { if (hooks.audio) hooks.audio.play('ui_confirm'); hooks.toast(`${r.skin.name} 장착 완료`); }
    else { if (hooks.audio) hooks.audio.play('ui_back'); hooks.toast(r.error || '장착하지 못했습니다'); }
    return;
  }
  if (act === 'buy') {
    const r = store.buy(shopKind, id);
    if (r.ok) { if (hooks.audio) hooks.audio.play('ui_confirm'); hooks.toast(`${r.skin.name} 구매 완료 · 바로 장착했습니다`); }
    else { if (hooks.audio) hooks.audio.play('ui_back'); hooks.toast(r.error || '구매하지 못했습니다'); }
  }
}

/* ------------------------------ wiring ------------------------------ */

export function initAccountUI(options = {}) {
  hooks = Object.assign(hooks, options || {});
  if (wired) return;
  wired = true;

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
  $('acct-shop').addEventListener('click', () => { if (hooks.audio) hooks.audio.play('ui_click'); hide($('account-modal')); openShop(shopKind); });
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

  store.on((snap) => { render(snap); applyProfileChange(snap); });
}

/** Called by main after store.restore() to paint the wallet / login button. */
export function refreshAccountUI() {
  const snap = store.snapshot();
  render(snap);
  applyProfileChange(snap);
}

export { openAuth, openAccount, openShop };
