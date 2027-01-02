/*
 * CUE & LANE v1.1 — app shell: single-renderer 3D stage router (hub / pool / bowling),
 * redesign UI wiring, in-game HUD, online rooms over Firebase RTDB, toasts.
 */
import * as THREE from 'three';
import { loadPbrAssets } from './pbr-env.js?v=2.1.5';
import { AudioManager, JINGLE_VOL, setHapticsEnabled, HAPTIC_KEY } from './audio.js?v=2.1.5';
import { CRT } from './crt.js?v=2.1.5';
import { PoolGame } from './pool-scene.js?v=2.1.5';
import { BowlingGame } from './bowling-scene.js?v=2.1.5';
import { HubStage } from './hub.js?v=2.1.5';
import { POOL_MODES } from './pool-rules.js?v=2.1.5';
import * as Net from './net.js?v=2.1.5';
import { store as accountStore } from './account.js?v=2.1.5';
import { initAccountUI, refreshAccountUI, applyTitleBanners } from './account-ui.js?v=2.1.5';
import { initAdmin } from './admin.js?v=2.1.5';
import { initProgressionUI, refreshProgressUI, maybeShowWhatsNew } from './progression-ui.js?v=2.1.5';
import { Presence } from './presence.js?v=2.1.5';
import { titleBadgeHtml } from './titles.js?v=2.1.5';
import { countBowlingMarks } from './account.js?v=2.1.5';

const $ = (id) => document.getElementById(id);
const show = (el) => el && el.classList.remove('hidden');
const hide = (el) => el && el.classList.add('hidden');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const app = {
  renderer: null, envMap: null, textures: {}, audio: new AudioManager(), crt: new CRT(),
  width: innerWidth, height: innerHeight,
  onHud: null, onBanner: null, onGameOver: null, onFrame: null,
};
window.__app = app; // QA probes

let canvas, pool, bowling, hub, rapierMod = null;
let adminMod = null;
let stage = 'hub';            // which 3D stage is rendered: 'hub' | 'pool' | 'bowl'
let screen = 'hub';           // ui screen: hub | poolHome | bowlHome | room | poolGame | bowlGame
let poolOpts = { mode: '8ball', opp: 'ai-medium', target: null, hard: false };
let bowlOpts = {
  mode: 'classic', opp: 'ai-medium', games: 1,
  format: 'solo', teams: 3, members: 3, teamNet: 'local', hard: false,
  oil: 'house',              // v1.9 oil pattern condition: house | short | long
  teamNames: ['A', 'B', 'C', 'D'], memberNames: [[], [], [], []],
};
let lastGame = null;
let presence = null;          // v1.6 live presence badge
let presenceState = null;     // v1.8: latest presence snapshot (count + visible list)
let presenceRefreshTimer = 0;
let progressionReady = false;
let muted = false;
const SOUND_KEY = 'cl_sound_v18';
let bannerTimers = { pool: 0, bowl: 0 };
let turnBannerTimers = { pool: 0, bowl: 0 };
let poolTurnKey = '', bowlTurnKey = '';
let poolHudState = {};
let bowlHudState = {};

const net = {
  code: null, pid: Net.getPid(), slot: -1, client: null, isHost: false,
  room: null, roomStage: 'hub', startSeq: 0,
  lastShotSeq: 0, lastBowlSeq: 0, appliedPoolSeq: 0, appliedBowlSeq: 0, curShotSeq: 0,
  hbTimer: 0, aimTimer: 0, lastAimKey: '', lastRoomKey: '', startAt: 0,
};

const SCREEN_IDS = { hub: 'home-hub', poolHome: 'home-pool', bowlHome: 'home-bowl', room: 'screen-room', poolGame: 'screen-pool', bowlGame: 'screen-bowling' };

/* ============================== v1.5 — graphics · records · resume · sub-home layers ============================== */
const GFX_KEY = 'cl_gfx_v15';
const BEST_KEY = 'cl_best_v15';
const LAST_KEY = 'cl_last_v15';
let gfxLow = false;
const isMobileDevice = () => /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && Math.min(innerWidth, innerHeight) < 820);
const mobileDevice = isMobileDevice();
const dprCap = () => (gfxLow ? 1 : (mobileDevice ? 1.5 : 2));
const POOL_INFO = {
  '8ball': { name: '8볼', desc: '콜포켓 8볼! 내 그룹(단색·줄무늬) 공을 먼저 다 넣고, 마지막에 8번 공을 지정한 포켓에 넣으면 승리.' },
  '9ball': { name: '9볼', desc: '가장 낮은 번호의 공부터 맞히고, 9번 공을 넣으면 바로 승리! 브레이크 후 푸시 아웃도 있어요.' },
  '3cushion': { name: '3쿠션', desc: '흰 수구로 빨강·노랑 공을 맞히기 전에 쿠션을 3번 이상 맞혀야 득점! 목표 점수를 먼저 채우면 승리.' },
  '4ball': { name: '4구', desc: '두 개의 빨간 공을 모두 맞히면 +1점. 상대 수구를 먼저 맞히거나 헛치면 −1점이에요.' },
  'practice': { name: '프리 연습', desc: '점수·차례 압박 없이 자유롭게 연습하는 모드. 마음껏 조준하고 쳐 보세요.' },
};
const BOWL_INFO = {
  classic: { name: '10프레임', desc: '10프레임 열 번의 투구로 최고 점수를 노려요. 스트라이크·스페어 보너스까지 USBC 룰 그대로.' },
  spare: { name: '스페어 챌린지', desc: '5단계 스페어 스플릿 도전! 남은 핀을 2구 안에 모두 쓰러뜨리면 클리어.' },
  team: { name: '팀전 리그', desc: '2~4팀이 번갈아 투구하는 팀 리그. 한 기기에서 또는 온라인 방으로 함께 겨뤄요.' },
};
const POOL_TILE_BG = { '8ball': 'assets/img/tile_pool_8ball.jpg', '9ball': 'assets/img/tile_pool_9ball.jpg', '3cushion': 'assets/img/tile_pool_3cushion.jpg', '4ball': 'assets/img/tile_pool_4ball.jpg', 'practice': 'assets/img/tile_pool_practice.jpg' };
const BOWL_TILE_BG = { classic: 'assets/img/tile_bowl_10frame.jpg', spare: 'assets/img/tile_bowl_spare.jpg', team: 'assets/img/tile_bowl_team.jpg' };

function readJSON(key, def) { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : def; } catch (_) { return def; } }
function writeJSON(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (_) {} }

/* ---- sub-home layer switch (lobby ↔ mode select) + per-mode background cross-fade ---- */
function setSubLayer(kind, layer) {
  const el = $(kind === 'pool' ? 'home-pool' : 'home-bowl'); if (!el) return;
  el.classList.toggle('select', layer === 'select');
  if (layer === 'select') {
    const sel = el.querySelector('.tile.selected');
    setTimeout(() => { try { sel && sel.scrollIntoView({ behavior: 'auto', inline: 'center', block: 'nearest' }); } catch (_) {} }, 40);
  }
}
const bgState = { pool: { cur: '', onA: true }, bowl: { cur: '', onA: true } };
function setSubBg(kind, url) {
  const st = bgState[kind]; if (!url || st.cur === url) return; st.cur = url;
  const a = $(kind + '-bg-a'), b = $(kind + '-bg-b'); if (!a || !b) return;
  const showEl = st.onA ? b : a, hideEl = st.onA ? a : b; st.onA = !st.onA;
  showEl.src = url; showEl.classList.add('on'); hideEl.classList.remove('on');
}

/* ---- personal best records (local per-mode + account stats) ---- */
function recordBest(info) {
  if (!lastGame) return;
  const kind = String(lastGame.kind);
  if (kind.endsWith('Online')) return;
  const b = readJSON(BEST_KEY, {});
  try {
    if (kind === 'pool') {
      const m = lastGame.mode, r = pool.rules; if (!r) return;
      const rec = b['pool_' + m] || { games: 0, wins: 0, high: 0 };
      if (!r.solo) { rec.games += 1; if (info.winner === 0) rec.wins += 1; }
      if (m === '3cushion' || m === '4ball') rec.high = Math.max(rec.high || 0, r.scores ? Math.max(0, r.scores[0] | 0) : 0);
      b['pool_' + m] = rec;
    } else if (kind === 'bowling') {
      const r = bowling.rules; if (!r) return;
      if (r.mode === 'spare') {
        const rec = b['bowl_spare'] || { best: 0 };
        const cleared = info.cleared !== undefined ? info.cleared : (r.stageResults ? r.stageResults.filter(Boolean).length : 0);
        rec.best = Math.max(rec.best || 0, cleared | 0); b['bowl_spare'] = rec;
      } else {
        const rec = b['bowl_classic'] || { games: 0, high: 0 };
        const tot = r.totals ? r.totals() : [];
        rec.high = Math.max(rec.high || 0, tot[0] || 0); rec.games += (r.games || 1); b['bowl_classic'] = rec;
      }
    }
  } catch (_) {}
  writeJSON(BEST_KEY, b);
}
function poolBestText(mode) {
  const b = readJSON(BEST_KEY, {});
  const p = accountStore.profile ? accountStore.profile() : null;
  const st = p && p.stats ? p.stats.pool : null;
  if (mode === 'practice') return '자유 연습';
  const rec = b['pool_' + mode];
  if (mode === '8ball' || mode === '9ball') {
    const games = (rec && rec.games) || (st ? st.wins + st.losses : 0) || 0;
    const wins = (rec && rec.wins) || (st && st.wins) || 0;
    return games > 0 ? `${games}판 중 ${wins}승` : '아직 기록 없음';
  }
  const high = Math.max((rec && rec.high) || 0, (st && st.best) || 0);
  return high > 0 ? `최고 ${high}점` : '아직 기록 없음';
}
function bowlBestText(key) {
  const b = readJSON(BEST_KEY, {});
  const p = accountStore.profile ? accountStore.profile() : null;
  const st = p && p.stats ? p.stats : null;
  if (key === 'spare') {
    const best = Math.max((b.bowl_spare && b.bowl_spare.best) || 0, (st && st.spare && st.spare.best) || 0);
    return best > 0 ? `최고 ${best}단계 클리어` : '아직 기록 없음';
  }
  const high = Math.max((b.bowl_classic && b.bowl_classic.high) || 0, (st && st.bowl && st.bowl.high) || 0);
  return high > 0 ? `최고 ${high}점` : '아직 기록 없음';
}
function poolLobbyBestText() {
  const b = readJSON(BEST_KEY, {});
  const p = accountStore.profile ? accountStore.profile() : null;
  const st = p && p.stats ? p.stats.pool : null;
  const wins = Math.max((b.pool_8ball && b.pool_8ball.wins) || 0, (b.pool_9ball && b.pool_9ball.wins) || 0, (st && st.wins) || 0);
  const high = Math.max((b.pool_3cushion && b.pool_3cushion.high) || 0, (b.pool_4ball && b.pool_4ball.high) || 0, (st && st.best) || 0);
  if (!wins && !high) return '아직 기록 없음';
  return [wins ? `${wins}승` : '', high ? `최고 ${high}점` : ''].filter(Boolean).join(' · ');
}
function bowlLobbyBestText() {
  const b = readJSON(BEST_KEY, {});
  const p = accountStore.profile ? accountStore.profile() : null;
  const st = p && p.stats ? p.stats : null;
  const high = Math.max((b.bowl_classic && b.bowl_classic.high) || 0, (st && st.bowl && st.bowl.high) || 0);
  const spare = Math.max((b.bowl_spare && b.bowl_spare.best) || 0, (st && st.spare && st.spare.best) || 0);
  if (!high && !spare) return '아직 기록 없음';
  return [high ? `최고 ${high}점` : '', spare ? `스페어 ${spare}단계` : ''].filter(Boolean).join(' · ');
}
function refreshBestUI() {
  const pn = $('pool-info-best'); if (pn) pn.textContent = poolBestText(poolOpts.mode);
  const bk = bowlOpts.mode === 'spare' ? 'spare' : (bowlOpts.format === 'team' ? 'team' : 'classic');
  const bn = $('bowl-info-best'); if (bn) bn.textContent = bowlBestText(bk);
  const pl = $('pool-lobby-best'); if (pl) pl.textContent = poolLobbyBestText();
  const bl = $('bowl-lobby-best'); if (bl) bl.textContent = bowlLobbyBestText();
}

/* ---- resume (이어하기): remember the last local mode/options ---- */
function saveResume() {
  if (poolOpts.opp !== 'online' && screen !== 'bowlGame' && lastGame && lastGame.kind === 'pool') { /* noop */ }
}
function rememberPool() {
  if (poolOpts.opp === 'online') return;
  const opp = poolOpts.opp === 'solo' ? '혼자' : poolOpts.opp === '2p' ? '2인 대결' : `AI ${poolOpts.opp.replace('ai-', '') === 'easy' ? '쉬움' : poolOpts.opp === 'ai-hard' ? '어려움' : '보통'}`;
  writeJSON(LAST_KEY, { kind: 'pool', mode: poolOpts.mode, opp: poolOpts.opp, target: poolOpts.target, hard: poolOpts.hard, label: `${(POOL_INFO[poolOpts.mode] || POOL_INFO['8ball']).name} · ${opp}`, at: Date.now() });
  refreshResumeUI();
}
function rememberBowl() {
  if (bowlOpts.mode === 'classic' && bowlOpts.format === 'team') return;
  if (bowlOpts.opp === 'online') return;
  const opp = bowlOpts.mode === 'spare' ? '도전' : bowlOpts.opp === 'solo' ? '혼자' : bowlOpts.opp === '2p' ? '2인 대결' : 'AI 대전';
  writeJSON(LAST_KEY, { kind: 'bowl', mode: bowlOpts.mode, opp: bowlOpts.opp, games: bowlOpts.games, hard: bowlOpts.hard, label: `${bowlOpts.mode === 'spare' ? '스페어 챌린지' : '10프레임'} · ${opp}`, at: Date.now() });
  refreshResumeUI();
}
function loadResume() { const r = readJSON(LAST_KEY, null); return r && r.kind ? r : null; }
function refreshResumeUI() {
  const btn = $('btn-resume'), lbl = $('btn-resume-label'); if (!btn) return;
  const r = loadResume();
  btn.classList.toggle('hidden', !r);
  if (lbl) lbl.textContent = r ? r.label : '';
}
function doResume() {
  const r = loadResume(); if (!r) return;
  app.audio.unlock();
  if (r.kind === 'pool') {
    poolOpts.mode = r.mode || '8ball'; poolOpts.opp = r.opp || 'ai-medium'; poolOpts.target = r.target ?? null; poolOpts.hard = !!r.hard;
    updatePoolHomeUI();
    hubZoom('pool', () => startPoolLocal(poolOpts.mode, poolOptionsFromUI(poolOpts.mode, poolOpts.opp)));
  } else {
    bowlOpts.mode = r.mode === 'spare' ? 'spare' : 'classic'; bowlOpts.format = 'solo'; bowlOpts.opp = r.opp || 'ai-medium'; bowlOpts.games = r.games || 1; bowlOpts.hard = !!r.hard;
    updateBowlHomeUI();
    hubZoom('bowl', () => startBowlingLocal(bowlOpts.mode, bowlOptionsFromUI(bowlOpts.mode, bowlOpts.mode === 'spare' ? 'solo' : bowlOpts.opp, bowlOpts.games)));
  }
}

/* ---- zoom-in transition (hub panel dives into the table / lane) ---- */
let hubZooming = false;
function hubZoom(kind, next) {
  if (hubZooming) return; hubZooming = true;
  const hubEl = $('home-hub');
  const panel = $(kind === 'pool' ? 'btn-pool' : 'btn-bowl');
  if (panel) { panel.style.transformOrigin = '50% 52%'; panel.classList.add('zoom-target'); }
  if (hubEl) hubEl.classList.add('zooming');
  setTimeout(() => {
    try { next(); } finally {
      setTimeout(() => {
        if (hubEl) hubEl.classList.remove('zooming');
        if (panel) panel.classList.remove('zoom-target');
        hubZooming = false;
      }, 80);
    }
  }, 360);
}

/* ---- graphics quality toggle (높음/낮음) — instant, no reload ---- */
function updateGfxLabels() {
  document.querySelectorAll('.js-gfx-label').forEach((el) => {
    const hud = el.closest('.hud-gfx');
    el.textContent = hud ? (gfxLow ? '낮음' : '높음') : (gfxLow ? '그래픽 낮음' : '그래픽 높음');
  });
}
function applyGfx(low, persist = true) {
  gfxLow = !!low; app.gfxLow = gfxLow;
  if (persist) { try { localStorage.setItem(GFX_KEY, gfxLow ? 'low' : 'high'); } catch (_) {} }
  const r = app.renderer;
  if (r) { r.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap())); r.setSize(innerWidth, innerHeight, false); }
  try { if (pool && pool.setGfxQuality) pool.setGfxQuality(!gfxLow); } catch (_) {}
  try { if (bowling && bowling.setGfxQuality) bowling.setGfxQuality(!gfxLow); } catch (_) {}
  updateGfxLabels();
}
function toggleGfx() { applyGfx(!gfxLow); try { app.audio.unlock(); app.audio.play('ui_select'); } catch (_) {} toast(gfxLow ? '그래픽 낮음 — 발열·배터리 절약' : '그래픽 높음 — 선명한 화질', 1800); }

/* ============================== v1.8 — loading overlay · real % gauge ============================== */
const loadingCtl = {
  el: null, bar: null, pctEl: null, stageEl: null, shown: false, target: 0, shownPct: 0, raf: 0, hideTimer: 0, bound: false,
  init() {
    if (this.bound) return; this.bound = true;
    this.el = $('loading'); this.bar = $('loading-bar-fill'); this.pctEl = $('loading-pct'); this.stageEl = $('loading-stage');
  },
  show(stage = '불러오는 중') {
    this.init(); if (!this.el) return;
    clearTimeout(this.hideTimer);
    this.el.style.display = ''; this.el.classList.remove('gone', 'done');
    this.el.setAttribute('aria-hidden', 'false');
    this.target = 0; this.shownPct = 0; this.shown = true;
    if (this.stageEl) this.stageEl.textContent = stage;
    this._paint();
    if (!this.raf) this._loop();
  },
  /** Set the real progress target (0–100, monotonic) and optionally the stage label. */
  set(pct, stage) {
    this.init(); if (!this.el) return;
    if (!this.shown) this.show(stage || '불러오는 중');
    const v = Math.max(0, Math.min(100, Number(pct) || 0));
    this.target = Math.max(this.target, v);
    if (stage && this.stageEl) this.stageEl.textContent = stage;
    this._paint();
  },
  /** 0..1 fraction of an arbitrary sub-stage mapped into [lo, hi]. */
  span(lo, hi, frac, stage) {
    const f = Math.max(0, Math.min(1, Number(frac) || 0));
    this.set(lo + (hi - lo) * f, stage);
  },
  _paint() {
    const v = Math.round(this.shownPct);
    if (this.bar) this.bar.style.width = this.shownPct.toFixed(1) + '%';
    if (this.pctEl) this.pctEl.textContent = v + '%';
    if (this.el) this.el.style.setProperty('--load-p', (this.shownPct / 100).toFixed(3));
    if (window.__loading) { window.__loading.pct = Math.round(this.shownPct * 10) / 10; window.__loading.target = this.target; window.__loading.visible = this.shown; window.__loading.stage = this.stageEl ? this.stageEl.textContent : ''; }
  },
  _loop() {
    this.raf = requestAnimationFrame(() => {
      if (!this.shown) { this.raf = 0; return; }
      const d = this.target - this.shownPct;
      if (d > 0.02) this.shownPct += Math.max(0.35, d * 0.16);   // eased counter — never frozen, never jumps
      if (this.shownPct > this.target) this.shownPct = this.target;
      this._paint();
      this._loop();
    });
  },
  /** Reach 100 %, hold a blink, then fade out (CSS .gone) and hide. Reusable for Rapier loading. */
  finish(cb) {
    this.init(); if (!this.el) { try { cb && cb(); } catch (_) {} return; }
    this.target = 100;
    const t0 = performance.now();
    const done = () => {
      if (!this.shown) { try { cb && cb(); } catch (_) {} return; }
      if (this.shownPct < 99.95 && performance.now() - t0 < 800) { requestAnimationFrame(done); return; }
      this.shownPct = 100; this._paint();
      this.el.classList.add('done');
      this.el.classList.add('gone');
      this.el.setAttribute('aria-hidden', 'true');
      this.shown = false;
      if (this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
      this.hideTimer = setTimeout(() => { if (this.el) this.el.style.display = 'none'; }, 640);
      try { cb && cb(); } catch (_) {}
    };
    requestAnimationFrame(done);
  },
};
window.__loading = { pct: 0, target: 0, visible: true, stage: '' };
window.__loadingCtl = loadingCtl;

/* ============================== v2.1.5 — lazy per-sport asset loading (#49938) ============================== */
const assetState = { pbr: { pool: null, bowl: null }, poolP: null, bowlP: null };
// v2.1.5: base textures (felt / wood / floor) — WebP, loaded lazily with the pool scene
const LEGACY_TEX = [
  ['felt', 'assets/tex/felt_color.webp', true], ['feltN', 'assets/tex/felt_normal.webp', false],
  ['wood', 'assets/tex/wood_color.webp', true], ['woodN', 'assets/tex/wood_normal.webp', false],
  ['floor', 'assets/tex/floor_color.webp', true], ['floorN', 'assets/tex/floor_normal.webp', false],
];
async function loadLegacyTextures(onProgress) {
  const tl = new THREE.TextureLoader();
  let done = 0;
  await Promise.all(LEGACY_TEX.map(async ([name, url, srgb]) => {
    if (app.textures[name]) { done++; return; }
    try {
      const t = await tl.loadAsync(url);
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = Math.min(8, renderer_maxAniso());
      app.textures[name] = t;
    } catch (e) { console.warn('[tex] legacy fallback texture missing:', name, url); }
    done++; try { onProgress && onProgress(done / LEGACY_TEX.length); } catch (_) {}
  }));
}
function renderer_maxAniso() { try { return app.maxAniso || (app.renderer && app.renderer.capabilities.getMaxAnisotropy()) || 4; } catch (_) { return 4; } }
async function ensurePbrFor(sport, onProgress) {
  if (assetState.pbr[sport]) return assetState.pbr[sport];
  const res = await loadPbrAssets(app.renderer, { sport, onProgress });
  assetState.pbr[sport] = res;
  app.envMaps = app.envMaps || {};
  app.envMaps[sport] = res.env[sport];
  app.pbr = app.pbr || {};
  Object.assign(app.pbr, res.textures);
  app.envMap = app.envMap || (app.envMaps[sport] && app.envMaps[sport].texture) || null;
  window.__pbr = Object.assign(window.__pbr || {}, res.meta);
  return res;
}
/** First entry to 당구: pool HDRI + its PBR/base textures + 3 GLBs (progress on the shared gold gauge). */
function ensurePool() {
  if (pool && pool.ready) return Promise.resolve(pool);
  if (assetState.poolP) return assetState.poolP;
  assetState.poolP = (async () => {
    loadingCtl.show('당구대 불러오는 중'); loadingCtl.set(4, '환경광 불러오는 중');
    await ensurePbrFor('pool', (f, label) => loadingCtl.span(4, 34, f, label || '환경광 불러오는 중'));
    loadingCtl.set(36, '텍스처 준비');
    await loadLegacyTextures((f) => loadingCtl.span(36, 44, f, '텍스처 준비'));
    loadingCtl.set(46, '당구대 불러오는 중');
    const p = new PoolGame(app);
    await p.init((f) => loadingCtl.span(46, 96, f, '당구대 불러오는 중'));
    p.enterHome();
    try { p.setGfxQuality(!gfxLow); } catch (_) {}
    pool = p; app.pool = p;
    loadingCtl.set(100, '당구장 준비 완료'); loadingCtl.finish();
    return p;
  })().catch((e) => { assetState.poolP = null; try { loadingCtl.finish(); } catch (_) {} throw e; });
  return assetState.poolP;
}
/** First entry to 볼링: Rapier + bowling HDRI + 3 textures + 2 GLBs. */
function ensureBowling() {
  if (bowling && bowling.ready) return Promise.resolve(bowling);
  if (assetState.bowlP) return assetState.bowlP;
  assetState.bowlP = (async () => {
    loadingCtl.show('볼링 레인 불러오는 중'); loadingCtl.set(4, '물리 엔진 준비');
    if (!rapierMod) {
      rapierMod = (await import('../vendor/rapier.mjs')).default;
      loadingCtl.set(22, '물리 엔진 초기화');
      await rapierMod.init();
    }
    loadingCtl.set(34, '환경광 불러오는 중');
    await ensurePbrFor('bowl', (f, label) => loadingCtl.span(34, 58, f, label || '환경광 불러오는 중'));
    loadingCtl.set(60, '볼링 레인 불러오는 중');
    const b = new BowlingGame(app);
    b.setRapier(rapierMod);
    await b.init(rapierMod, (f) => loadingCtl.span(60, 96, f, '볼링 레인 불러오는 중'));
    b.enterHome();
    try { b.setGfxQuality(!gfxLow); } catch (_) {}
    bowling = b; app.bowling = b;
    loadingCtl.set(100, '볼링장 준비 완료'); loadingCtl.finish();
    return b;
  })().catch((e) => { assetState.bowlP = null; try { loadingCtl.finish(); } catch (_) {} throw e; });
  return assetState.bowlP;
}

/* ------------------------------ boot ------------------------------ */
async function boot() {
  canvas = $('stage-canvas');
  gfxLow = (() => { try { return localStorage.getItem(GFX_KEY) === 'low'; } catch (_) { return false; } })();
  app.gfxLow = gfxLow; app.isMobile = mobileDevice;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  app.maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap()));
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  app.renderer = renderer;

  // v2.0: WebGL 컨텍스트 손실 방어 — 기본 동작(컨텍스트 포기)을 막고, 복구 신호가 오면 씬을 다시 올린다
  try {
    canvas.addEventListener('webglcontextlost', (ev) => {
      ev.preventDefault(); app.contextLost = true;
      try { toast('그래픽 장치가 잠시 끊겼어요 — 복구 중…', 2400); } catch (_) {}
    }, false);
    canvas.addEventListener('webglcontextrestored', () => {
      app.contextLost = false;
      try { location.reload(); } catch (_) {}
    }, false);
  } catch (_) {}

  // v2.1.5 (#49938) — LAZY BOOT: the hub becomes interactive WITHOUT fetching any 3D asset.
  //   · pool   = pool HDRI + its 11 PBR textures + 6 base textures + 3 GLBs  → loaded on first entry to 당구
  //   · bowling = Rapier + bowling HDRI + 3 textures + 2 GLBs                  → loaded on first entry to 볼링
  //   (v2.1.0 boot fetched BOTH sports' HDRI/PBR/GLB up front: 34.2 MB / 132 requests before the hub was usable.)
  loadingCtl.show('시스템 준비');
  loadingCtl.set(10, '화면 준비');
  await app.crt.init();
  loadingCtl.set(30, '계정 · 스킨 준비');
  // v1.2: the menu screens are static key visuals (hero images + cards) — no 3D hub stage is built
  hub = { update() {}, resize() {}, scene: null, camera: null }; app.hub = hub;
  wireUI();
  buildRuler();
  updateNickUI();
  // v1.3: ID/PW accounts (RTDB /cue-and-lane/users) + coin wallet + skin shop
  initAccountUI({
    audio: app.audio, toast,
    getNick: () => Net.getNick(),
    onProfileChange: (profile, snap) => applyAccountProfile(profile, snap),
  });
  await accountStore.restore();
  refreshAccountUI();
  // v1.5: Singmingee 전용 관리자 패널 + 우편함/리딤/제보/공지 (일반 계정에는 100% 숨김)
  try {
    adminMod = initAdmin({ app, store: accountStore, toast, onRefresh: () => { refreshAccountUI(); updatePoolHomeUI(); updateBowlHomeUI(); } });
    window.__admin = adminMod;
    adminMod.toggleAdminButton();
  } catch (e) { console.warn('[admin] init failed', e); }
  try {
    const cv = $('coin-val'), al = $('btn-account-label'), ab = $('btn-account');
    if (cv) new MutationObserver(syncSubBars).observe(cv, { childList: true, characterData: true, subtree: true });
    if (al) new MutationObserver(syncSubBars).observe(al, { childList: true, characterData: true, subtree: true });
    if (ab) new MutationObserver(syncSubBars).observe(ab, { attributes: true, attributeFilter: ['class'] });
    syncSubBars();
  } catch (_) {}
  window.__account = accountStore; // QA probes
  // v1.6: solo progression UI (daily / pass / boss) + live presence + What's New (once per version)
  try { initProgression(); } catch (e) { console.warn('[progress] init failed', e); }
  try { applyGfx(gfxLow, false); } catch (e) { console.warn('[gfx] apply failed', e); }
  loadingCtl.set(98, '마무리 중');
  refreshResumeUI(); refreshBestUI();
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', () => setTimeout(onResize, 250));
  try { if (window.visualViewport) window.visualViewport.addEventListener('resize', () => onResize(), { passive: true }); } catch (_) {}
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  window.addEventListener('pagehide', (ev) => {
    if (net.code) { try { Net.fb.delKeepalive(`${Net.ROOT}/${net.code}/players/${net.pid}`); } catch (_) {} }
    try { if (accountStore.isSignedIn()) accountStore.flush(); } catch (_) {}
    // v2.0: 페이지가 완전히 내려갈 때 GPU 자원 정리 (bfcache 보존 페이지는 유지)
    if (ev && ev.persisted === false) { try { app.dispose(); } catch (_) {} }
  });
  // v2.0: 명시적 dispose() — 지오메트리/머티리얼/텍스처/렌더타겟/컴포저까지 전부 해제 (누수 방지)
  app.dispose = () => {
    try { pool && pool.dispose && pool.dispose(); } catch (_) {}
    try { bowling && bowling.dispose && bowling.dispose(); } catch (_) {}
    try { for (const k in app.textures) { const t = app.textures[k]; if (t && t.dispose) t.dispose(); } } catch (_) {}
    try { for (const k in app.pbr) { const t = app.pbr[k]; if (t && t.dispose) t.dispose(); } } catch (_) {}
    try { if (app.envMaps) for (const k in app.envMaps) { const e = app.envMaps[k]; if (e && e.texture && e.texture.dispose) e.texture.dispose(); } } catch (_) {}
    try { if (app.envMap && app.envMap.dispose) app.envMap.dispose(); } catch (_) {}
    try { if (app.crt && app.crt.dispose) app.crt.dispose(); } catch (_) {}
    try { renderer.dispose(); } catch (_) {}
  };
  window.__app = app;
  onResize();

  let last = performance.now();
  const loop = (now) => {
    requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    tick(dt);
  };
  requestAnimationFrame(loop);

  screen = 'hub'; stage = 'hub';
  applyScreenVisibility();
  // v1.8: restore the persisted sound/haptic setting (소리·진동) and finish the loading gauge
  try {
    let saved = ''; try { saved = localStorage.getItem(SOUND_KEY) || ''; } catch (_) {}
    if (saved === 'off') { muted = true; app.audio.setMuted(true); }
    try { setHapticsEnabled(!muted); } catch (_) {}
    applySoundUI();
  } catch (_) {}
  loadingCtl.set(100, '준비 완료');
  loadingCtl.finish();
  // ?room=CODE → invite popup
  const q = new URLSearchParams(location.search).get('room');
  if (q) openJoinModal({ code: Net.normalizeCode(q), kicker: '초대', title: '초대받은 방에 참가' });
}

function tick(dt) {
  if (window.__qaPause) return;
  if (app.contextLost) return;   // v2.0: WebGL 컨텍스트 손실 중에는 아무 것도 그리지 않는다
  // v1.5: no physics step / no 3D render while the tab is hidden (only the active stage is ever stepped below)
  if (typeof document !== 'undefined' && document.hidden) return;
  if (app.crt) app.crt.update(dt);
  if (app.onFrame) { try { app.onFrame(dt); } catch (e) { console.warn(e); } }
  if (!app.renderer) return;
  if (stage === 'hub' || document.body.classList.contains('stage-hidden')) return;   // menu screens: the hero background covers the canvas
  if (stage === 'pool') { if (!pool || !pool.ready) return; pool.update(dt); pool.render ? pool.render(app.renderer) : app.renderer.render(pool.scene, pool.camera); }
  else if (stage === 'bowl') { if (!bowling || !bowling.ready) return; bowling.update(dt); bowling.render ? bowling.render(app.renderer) : app.renderer.render(bowling.scene, bowling.camera); }
}

// QA helper: render the active stage immediately (used by the screenshot grabber)
// QA helper: advance the active stage deterministically (no rendering) — lets tests run rolls/settle fast
window.__qaAdvance = (sec) => {
  const n = Math.min(2400, Math.max(1, Math.round((sec || 0) * 60)));
  for (let i = 0; i < n; i++) {
    if (app.crt) app.crt.update(1 / 60);
    if (app.onFrame) { try { app.onFrame(1 / 60); } catch (_) {} }
    if (stage === 'pool') { if (pool && pool.ready) pool.update(1 / 60); }
    else if (stage === 'bowl') { if (bowling && bowling.ready) bowling.update(1 / 60); }
    else if (stage === 'hub') { /* menu: static */ }
  }
};

window.__qaRender = () => {
  if (!app.renderer) return;
  if (stage === 'hub') return;
  if (stage === 'pool') { if (pool && pool.ready) pool.render ? pool.render(app.renderer) : app.renderer.render(pool.scene, pool.camera); }
  else if (stage === 'bowl') { if (bowling && bowling.ready) bowling.render ? bowling.render(app.renderer) : app.renderer.render(bowling.scene, bowling.camera); }
};

function onResize() {
  // v1.8: defensive resize — never feed NaN / 0 into the renderer or cameras (iOS rotation / split-screen glitches)
  let w = Number(innerWidth), h = Number(innerHeight);
  if (!Number.isFinite(w) || w < 1) w = Math.max(1, document.documentElement.clientWidth || 1);
  if (!Number.isFinite(h) || h < 1) h = Math.max(1, document.documentElement.clientHeight || 1);
  app.width = w; app.height = h;
  try { document.documentElement.style.setProperty('--vh', (h * 0.01).toFixed(2) + 'px'); } catch (_) {}
  if (!app.renderer) return;
  app.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap()));
  app.renderer.setSize(w, h, false);
  if (hub) { try { hub.resize(w, h); } catch (_) {} }
  if (pool) { try { pool.resize(w, h); } catch (_) {} }
  if (bowling) { try { bowling.resize(w, h); } catch (_) {} }
}

/* ------------------------------ screens ------------------------------ */
function applyScreenVisibility() {
  for (const k in SCREEN_IDS) { const el = $(SCREEN_IDS[k]); if (el) el.classList.toggle('hidden', k !== screen); }
  document.body.classList.toggle('stage-hidden', screen === 'hub' || screen === 'poolHome' || screen === 'bowlHome');
  if (screen === 'hub') stage = 'hub';
  else if (screen === 'poolHome' || screen === 'poolGame') stage = 'pool';
  else if (screen === 'bowlHome' || screen === 'bowlGame') stage = 'bowl';
  else if (screen === 'room') stage = net.roomStage || 'hub';
}
function showScreen(name) {
  screen = name; applyScreenVisibility();
  try { if (presence) presence.setPage(presencePageFor(name)); } catch (_) {}
}
function presencePageFor(name) {
  if (name === 'hub') return 'hub';
  if (name === 'bowlHome' || name === 'bowlGame') return 'bowling';
  if (name === 'room') return net.roomStage === 'bowl' ? 'bowling' : 'pool';
  return 'pool';
}
function initProgression() {
  initProgressionUI({
    audio: app.audio, toast,
    startBoss: startBossGame,
    refresh: () => { refreshAccountUI(); updatePoolHomeUI(); updateBowlHomeUI(); },
    // v2.1.0 (#49887): 큰 오늘의 할인 중앙 팝업 자동 노출 중단 — 로비의 소형 종목별 할인 티켓으로 대체
    onWhatsNewClose: () => {},
  });
  progressionReady = true;
  refreshProgressUI();
  try {
    presence = new Presence();
    window.__presence = presence;
    presence.on((st) => updatePresenceBadges(st));
    presence.start(presencePageFor(screen), Net.getNick(), equippedTitleId());
    window.addEventListener('pagehide', () => { try { presence && presence.stop(); } catch (_) {} });
  } catch (e) { console.warn('[presence] init failed', e); }
  try { maybeShowWhatsNew(); } catch (_) {}   // v2.1.0: no auto 오늘의 할인 popup (lobby tickets instead)
}
/** v2.0.5 — currently equipped title id (or '') for presence · online rooms. */
function equippedTitleId() {
  try { const p = accountStore.profile(); return (p && p.equippedTitle) || ''; } catch (_) { return ''; }
}
function updatePresenceBadges(st) {
  presenceState = st || null;
  for (const id of ['presence-hub', 'presence-pool', 'presence-bowl']) {
    const el = $(id); if (!el) continue;
    if (st && st.online && st.count > 0) {
      el.classList.remove('hidden'); el.classList.add('online');
      const b = el.querySelector('b'); if (b) b.textContent = `${st.count}명 접속 중`;
      el.setAttribute('aria-label', `현재 접속자 ${st.count}명 보기`);
    } else el.classList.add('hidden');
  }
  // live-update the open "현재 접속자" modal whenever a fresh presence snapshot arrives
  try { const m = $('presence-modal'); if (m && !m.classList.contains('hidden')) renderPresenceModal(); } catch (_) {}
}

/* ============================== v1.8 — "현재 접속자" modal ============================== */
const PRESENCE_PAGE_LABEL = { hub: '메인 허브', pool: '당구', bowling: '볼링' };
function renderPresenceModal() {
  const listEl = $('presence-list'); if (!listEl) return;
  const st = presenceState || { online: false, count: 0, list: [] };
  const list = Array.isArray(st.list) ? st.list.slice() : [];
  const mySid = presence ? presence.sid : '';
  const countEl = $('presence-count');
  if (countEl) countEl.textContent = st.online ? `${list.length}명` : '오프라인';
  if (!list.length) {
    listEl.innerHTML = `<li class="pm-empty">${st.online ? '지금 접속 중인 사용자가 없습니다.' : '접속자 정보를 불러올 수 없습니다.'}</li>`;
    return;
  }
  list.sort((a, b) => (b.sid === mySid ? 1 : 0) - (a.sid === mySid ? 1 : 0));   // 나 먼저, 나머지는 최신순
  listEl.innerHTML = list.map((p) => {
    const me = p.sid === mySid;
    const name = esc(String(p.name || '').trim() || '게스트');
    const loc = PRESENCE_PAGE_LABEL[p.page] || '메인 허브';
    const initial = esc(Array.from(String(p.name || '').trim() || 'G')[0].toUpperCase());
    const tb = p.title ? titleBadgeHtml(p.title, { size: 'sm' }) : '';
    return `<li class="pm-row${me ? ' me' : ''}"><span class="pm-avatar" aria-hidden="true">${initial}</span><span class="pm-body"><b class="pm-name">${name}</b>${tb}<small class="pm-loc">${esc(loc)}</small></span>${me ? '<em class="pm-me">나</em>' : ''}</li>`;
  }).join('');
}
async function openPresenceModal() {
  const m = $('presence-modal'); if (!m) return;
  show(m);
  renderPresenceModal();
  try { if (presence && presence.refreshCount) await presence.refreshCount(); } catch (_) {}
  renderPresenceModal();
  clearInterval(presenceRefreshTimer);
  presenceRefreshTimer = setInterval(() => {
    if (m.classList.contains('hidden')) { clearInterval(presenceRefreshTimer); presenceRefreshTimer = 0; return; }
    try { presence && presence.refreshCount(); } catch (_) {}
  }, 5000);
}
function closePresenceModal() {
  hide($('presence-modal'));
  if (presenceRefreshTimer) { clearInterval(presenceRefreshTimer); presenceRefreshTimer = 0; }
}
/** v1.6 boss battle launcher (from the boss modal). */
function startBossGame(sport, stage, boss) {
  if (!boss) return;
  bossRun = { sport, stage };
  if (sport === 'pool') {
    const opts = { mode: boss.mode || '8ball', players: 1, ai: true, aiLevel: boss.skill };
    startPoolLocal(opts.mode, opts).then(() => { if (lastGame) lastGame.boss = { sport, stage, name: boss.name }; });
  } else {
    const opts = { players: 2, ai: true, aiLevel: boss.skill, names: ['플레이어', 'AI'], games: 1 };
    startBowlingLocal('classic', opts).then(() => { if (lastGame) lastGame.boss = { sport, stage, name: boss.name }; });
  }
  toast(`보스전 · ${boss.name} (${sport === 'pool' ? '당구' : '볼링'}) 시작!`, 2200);
}
let bossRun = null;
function fadeSwap(fn) {
  const v = $('veil');
  v.classList.add('on');
  setTimeout(() => {
    try { fn(); } finally { requestAnimationFrame(() => v.classList.remove('on')); }
  }, 190);
}

function cleanGameFx() {
  app.audio.stopAllLoops();
  app.crt.stop();
  if (pool) { pool.onShot = null; pool.onShotEnd = null; }
  if (bowling) { bowling.onShot = null; bowling.onShotEnd = null; }
  hide($('overlay'));
  hideBowlSwipeHint(false); resetBowlSheet();
}

function goHub() {
  fadeSwap(() => {
    if (screen === 'poolGame' && pool) pool.stop();
    if (screen === 'bowlGame' && bowling) bowling.stop();
    cleanGameFx();
    if (pool) pool.enterHome(); if (bowling) bowling.enterHome();
    showScreen('hub');
    try { refreshProgressUI(); } catch (_) {}
  });
}
function goPoolHome() {
  fadeSwap(() => {
    if (screen === 'poolGame' && pool) pool.stop();
    cleanGameFx();
    if (pool) pool.enterHome();
    showScreen('poolHome');
    setSubLayer('pool', 'lobby');
    refreshBestUI();
    try { refreshProgressUI(); } catch (_) {}
  });
}
function goBowlHome() {
  fadeSwap(() => {
    if (screen === 'bowlGame' && bowling) bowling.stop();
    cleanGameFx();
    if (bowling) bowling.enterHome();
    showScreen('bowlHome');
    setSubLayer('bowl', 'lobby');
    refreshBestUI();
    try { refreshProgressUI(); } catch (_) {}
  });
}

/* ------------------------------ toast ------------------------------ */
let toastTimer = 0;
function toast(msg, dur = 2600) {
  const el = $('toast'); if (!el) return;
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), dur);
}

/* ------------------------------ local game starts ------------------------------ */
function poolOptionsFromUI(mode, opp) {
  const tgt = (mode === '3cushion' || mode === '4ball') && poolOpts.target ? { target: poolOpts.target } : {};
  const hard = poolOpts.hard ? { hard: true } : {};
  if (opp === '2p') return { mode, players: 2, ...tgt, ...hard };
  if (opp === 'solo') return { mode, players: 1, solo: true, ...tgt, ...hard };
  return { mode, players: 1, ai: true, aiLevel: opp.replace('ai-', ''), ...tgt, ...hard };
}
function bowlOptionsFromUI(mode, opp, games) {
  const gy = { ...(bowlOpts.hard ? { hard: true } : {}), oil: bowlOpts.oil || 'house' };
  if (mode === 'spare') return { players: 1, solo: true, ...gy };
  if (bowlOpts.format === 'team') {
    const teams = collectTeams();
    const names = []; teams.forEach((t) => t.members.forEach((m) => names.push(m)));
    return { players: names.length, games, teams, names, solo: false, ...gy };
  }
  if (opp === '2p') return { players: 2, games, ...gy };
  if (opp === 'solo') return { players: 1, solo: true, games, ...gy };
  // v1.5 FIX: AI 상대 — 2줄 점수판(플레이어 + AI)을 위해 players:2 이되 ai:true 플래그로 AI 턴을 활성화
  return { players: 2, ai: true, aiLevel: opp.replace('ai-', ''), names: ['플레이어', 'AI'], games, ...gy };
}

/** Team league setup read from the bowling-home team inputs (2~4 teams × 1~4 members). */
function collectTeams() {
  const teams = [];
  for (let t = 0; t < bowlOpts.teams; t++) {
    const nameEl = $('bt-name-' + t);
    const tn = ((nameEl ? nameEl.value : bowlOpts.teamNames[t]) || String.fromCharCode(65 + t)).trim().slice(0, 8) || String.fromCharCode(65 + t);
    const members = [];
    for (let m = 0; m < bowlOpts.members; m++) {
      const el = $('bm-' + t + '-' + m);
      const v = ((el ? el.value : (bowlOpts.memberNames[t] && bowlOpts.memberNames[t][m])) || '').trim().slice(0, 10) || `${tn}${m + 1}`;
      members.push(v);
    }
    teams.push({ name: tn, members });
  }
  return teams;
}

/** Rebuild the team / member name inputs when team count or team size changes. */
function buildTeamInputs() {
  const wrap = $('bowl-team-inputs'); if (!wrap) return;
  // keep whatever was typed so far
  for (let t = 0; t < 4; t++) {
    const ne = $('bt-name-' + t); if (ne) bowlOpts.teamNames[t] = ne.value;
    for (let m = 0; m < 4; m++) { const me = $('bm-' + t + '-' + m); if (me) { bowlOpts.memberNames[t][m] = me.value; } }
  }
  let html = '';
  for (let t = 0; t < bowlOpts.teams; t++) {
    const tn = bowlOpts.teamNames[t] || String.fromCharCode(65 + t);
    html += `<div class="team-row"><input class="team-in team-name" id="bt-name-${t}" maxlength="8" value="${esc(tn)}" aria-label="team ${t + 1} name" />`;
    for (let m = 0; m < bowlOpts.members; m++) {
      const mv = (bowlOpts.memberNames[t] && bowlOpts.memberNames[t][m]) || '';
      html += `<input class="team-in team-member" id="bm-${t}-${m}" maxlength="10" value="${esc(mv)}" placeholder="${esc(tn)}${m + 1}" aria-label="team ${t + 1} member ${m + 1}" />`;
    }
    html += '</div>';
  }
  wrap.innerHTML = html;
  wrap.querySelectorAll('input').forEach((inp) => inp.addEventListener('input', () => {
    for (let t = 0; t < 4; t++) {
      const ne = $('bt-name-' + t); if (ne) bowlOpts.teamNames[t] = ne.value;
      for (let m = 0; m < 4; m++) { const me = $('bm-' + t + '-' + m); if (me) bowlOpts.memberNames[t][m] = me.value; }
    }
  }));
}

async function startPoolLocal(mode, opts) {
  app.audio.unlock();
  try { rememberPool(); } catch (_) {}
  lastGame = { kind: 'pool', mode, opts };
  // v2.1.5: pool assets (HDRI + PBR + base textures + 3 GLBs) load on first entry only
  try { await ensurePool(); } catch (e) { console.warn('[boot] pool load failed', e); toast('당구장을 불러오지 못했어요 — 다시 시도해 주세요'); return; }
  cleanGameFx();
  poolTurnKey = '';
  showScreen('poolGame');
  app.onHud = poolHud; app.onBanner = (m, d) => banner('pool', m, d); app.onGameOver = onGameOver;
  onResize();
  pool.attachInput(canvas);
  pool.onShot = null; pool.onShotEnd = null;
  pool.start(mode, opts);
  requestAnimationFrame(() => pool.resize(innerWidth, innerHeight));
}

async function ensureRapier() {
  if (!rapierMod) {
    // v1.8: the same dark-charcoal + gold % gauge covers the Rapier physics engine load
    loadingCtl.show('물리 엔진 준비');
    loadingCtl.set(12, '물리 엔진 준비');
    rapierMod = (await import('../vendor/rapier.mjs')).default;
    loadingCtl.set(55, '물리 엔진 초기화');
    await rapierMod.init();
    if (bowling) bowling.setRapier(rapierMod);
    loadingCtl.set(100, '레인 준비 완료');
    loadingCtl.finish();
  }
}

async function startBowlingLocal(mode, opts) {
  app.audio.unlock();
  try { rememberBowl(); } catch (_) {}
  // v2.1.5: bowling assets (Rapier + HDRI + PBR + GLBs) load on first entry only
  try { await ensureBowling(); } catch (e) { console.warn('[boot] bowling load failed', e); toast('볼링장을 불러오지 못했어요 — 다시 시도해 주세요'); return; }
  cleanGameFx();
  bowlTurnKey = '';
  showScreen('bowlGame');
  lastGame = { kind: 'bowling', mode, opts };
  app.onHud = bowlHud; app.onBanner = (m, d) => banner('bowl', m, d); app.onGameOver = onGameOver;
  onResize();
  bowling.attachInput(canvas);
  bowling.onShot = null; bowling.onShotEnd = null;
  if (bowling.showGuide !== undefined) bowling.showGuide = !(opts && opts.hard);
  hideBowlSwipeHint(false);
  resetBowlSheet();
  bowling.start(mode, opts);
}

/* ------------------------------ online: room create / join / poll ------------------------------ */
function openRoom() {
  net.lastRoomKey = ''; net.lastRoomJson = '';
  net.roomStage = net.roomStage || 'pool';
  applyRoomStage();
  showScreen('room');
  $('room-code').textContent = net.code || '----';
  startPolling();
  // pull one snapshot immediately so the drawer is filled without waiting for the first tick
  Net.getRoom(net.code).then((r) => { if (r) handleRoom(r); }).catch(() => {});
}
function applyRoomStage() { if (screen === 'room') stage = net.roomStage || 'hub'; }

async function createRoom(game, mode, games, extra = {}) {
  app.audio.unlock();
  const nick = Net.getNick();
  toast('방을 만드는 중…', 1500);
  const teamCfg = extra.teams && extra.teams.length ? { teamNames: extra.teams.map((t) => t.name), membersPerTeam: extra.teams[0].members.length } : null;
  const maxPlayers = game === 'pool' ? 2 : (teamCfg ? teamCfg.teamNames.length * teamCfg.membersPerTeam : 4);
  try {
    const info = await Net.createRoom({ name: nick, game, mode, games, maxPlayers, teams: teamCfg, gameKind: extra.gameKind || (teamCfg ? 'team' : 'solo'), title: equippedTitleId() });
    net.code = info.code; net.pid = info.pid; net.slot = info.slot; net.isHost = true;
    net.startSeq = 0;
    net.roomStage = game === 'pool' ? 'pool' : 'bowl';
    hide($('toast'));
    hide($('join-modal'));
    fadeSwap(() => openRoom());
  } catch (e) {
    toast(e.code === 'offline' || e.code === 'timeout' ? '서버에 연결할 수 없습니다 — 혼자/AI 플레이는 그대로 즐길 수 있어요' : '방을 만들지 못했습니다', 3000);
  }
}

function startPolling() {
  if (net.client) { net.client.stop(); net.client = null; }
  const client = new Net.RoomClient({ code: net.code, pid: net.pid, getInterval: () => (screen === 'room' ? 420 : 160) });
  client.onRoom = (room) => handleRoom(room);
  client.onGone = () => { toast('방이 닫혔습니다'); leaveRoomToHub(false); };
  client.onError = (n) => {
    if (n === 1) toast('네트워크 연결이 불안정합니다…');
    if (n >= 6) { toast('온라인 연결이 끊겨 홈으로 돌아갑니다'); leaveRoomToHub(false); }
  };
  client.start();
  net.client = client;
  clearInterval(net.hbTimer);
  net.hbTimer = setInterval(() => { if (net.code) Net.heartbeat(net.code, net.pid).catch(() => {}); }, 3000);
}

function leaveRoomToHub(sendLeave = true) {
  const code = net.code, isHost = net.isHost, pid = net.pid;
  if (net.client) { net.client.stop(); net.client = null; }
  clearInterval(net.hbTimer); net.hbTimer = 0;
  net.code = null; net.room = null; net.startSeq = 0; net.isHost = false; net.lastRoomKey = '';
  if (sendLeave && code) Net.leaveRoom(code, pid, isHost).catch(() => {});
  if (screen === 'poolGame' && pool) pool.stop();
  if (screen === 'bowlGame' && bowling) bowling.stop();
  cleanGameFx();
  if (pool) pool.enterHome(); if (bowling) bowling.enterHome();
  fadeSwap(() => { showScreen('hub'); });
}

function handleRoom(room) {
  net.room = room;
  if (screen === 'room') renderRoom(room);
  const st = room.start;
  if (st && st.seq > net.startSeq) {
    net.startSeq = st.seq;
    beginOnlineGame(room, st);
    return;
  }
  if (screen === 'poolGame') {
    const sh = room.shot;
    if (sh && sh.by !== net.pid && (sh.s === undefined || sh.s === net.startSeq)) {
      if (sh.seq > net.lastShotSeq) { net.lastShotSeq = sh.seq; pool.beginRemoteShot(sh.p); }
      if (sh.r && sh.r.seq === sh.seq && sh.seq > net.appliedPoolSeq) { net.appliedPoolSeq = sh.seq; pool.applyPoolResult(sh.r); }
    }
    // live aim ghost of the opponent
    if (pool.multi && pool.rules) {
      if (pool.rules.turn !== net.slot && room.aim) {
        const other = Object.keys(room.aim).find((id) => id !== net.pid);
        pool.setRemoteAim(other ? room.aim[other] : null);
      } else pool.setRemoteAim(null);
    }
  } else if (screen === 'bowlGame') {
    const sh = room.shot;
    if (sh && sh.k === 'bowl' && sh.by !== net.pid && (sh.s === undefined || sh.s === net.startSeq)) {
      if (sh.seq > net.lastBowlSeq) { net.lastBowlSeq = sh.seq; bowling.applyRemoteShot(sh.p); }
      if (sh.r && sh.r.seq === sh.seq && sh.seq > net.appliedBowlSeq) { net.appliedBowlSeq = sh.seq; bowling.applyRemoteBowlResult(sh.r); }
    }
  }
}

async function beginOnlineGame(room, st) {
  const cfg = st.cfg || { game: room.meta.game, mode: room.meta.mode, games: room.meta.games || 1 };
  const players = Net.sortPlayers(room.players);
  const names = players.map((p, i) => p.name || `P${i + 1}`);
  let mySlot = players.findIndex((p) => p.id === net.pid);
  if (mySlot < 0) mySlot = net.slot >= 0 ? net.slot : 0;
  net.slot = mySlot;
  net.lastShotSeq = 0; net.appliedPoolSeq = 0; net.lastBowlSeq = 0; net.appliedBowlSeq = 0; net.lastAimKey = '';
  net.startAt = st.at || Date.now();
  hide($('overlay'));
  if (cfg.game === 'pool') {
    await startPoolOnline(cfg.mode, names, net.slot, st.init);
  } else {
    const tc = cfg.teams || (room.meta && room.meta.teams) || null;
    let teamOpts = {};
    if (tc && tc.teamNames && tc.teamNames.length > 1) {
      const teamOf = players.map((p, i) => (typeof p.team === 'number' ? p.team : Math.floor(i / Math.max(1, tc.membersPerTeam))));
      teamOpts = { teamOf, teamNames: tc.teamNames.slice() };
    }
    await startBowlingOnline(cfg.mode, names, net.slot, cfg.games || 1, teamOpts);
  }
}

async function startPoolOnline(mode, names, slot, init) {
  app.audio.unlock();
  try { await ensurePool(); } catch (e) { console.warn('[boot] pool load failed', e); toast('당구장을 불러오지 못했어요'); return; }
  cleanGameFx();
  poolTurnKey = '';
  showScreen('poolGame');
  app.onHud = poolHud; app.onBanner = (m, d) => banner('pool', m, d); app.onGameOver = onGameOver;
  onResize();
  pool.attachInput(canvas);
  pool.start(mode, { players: 2, multi: true, names, slot });
  pool.onShot = (params) => {
    if (!net.code) return;
    net.curShotSeq = params.seq;
    Net.putShot(net.code, { seq: params.seq, by: net.pid, k: 'pool', s: net.startSeq, p: params, at: Date.now() }).catch(() => {});
  };
  pool.onShotEnd = (res) => {
    if (!net.code) return;
    net.appliedPoolSeq = res.seq;
    Net.patchShotResult(net.code, res).catch(() => {});
  };
  if (init && init.balls && init.rules) pool.applyPoolResult({ seq: 0, balls: init.balls, rules: init.rules, out: {} }, { silent: true });
  lastGame = { kind: 'poolOnline', mode };
  net.lastShotSeq = 0; net.appliedPoolSeq = 0; net.lastAimKey = '';
}

async function startBowlingOnline(mode, names, slot, games, teamOpts = {}) {
  app.audio.unlock();
  try { await ensureBowling(); } catch (e) { console.warn('[boot] bowling load failed', e); toast('볼링장을 불러오지 못했어요'); return; }
  cleanGameFx();
  bowlTurnKey = '';
  showScreen('bowlGame');
  app.onHud = bowlHud; app.onBanner = (m, d) => banner('bowl', m, d); app.onGameOver = onGameOver;
  onResize();
  bowling.attachInput(canvas);
  if (bowling.showGuide !== undefined) bowling.showGuide = true;
  hideBowlSwipeHint(false);
  resetBowlSheet();
  bowling.start(mode, { players: names.length, multi: true, names, slot, games, ...teamOpts });
  bowling.onShot = (p) => {
    if (!net.code) return;
    net.curShotSeq = p.seq;
    Net.putShot(net.code, { seq: p.seq, by: net.pid, k: 'bowl', s: net.startSeq, p: { x: p.x, z: p.z, speed: p.speed, angleDeg: p.angleDeg, spin: p.spin }, at: Date.now() }).catch(() => {});
  };
  bowling.onShotEnd = (res) => {
    if (!net.code) return;
    net.appliedBowlSeq = res.seq;
    Net.patchShotResult(net.code, res).catch(() => {});
  };
  lastGame = { kind: 'bowlOnline', mode };
  net.lastBowlSeq = 0; net.appliedBowlSeq = 0;
}

async function hostStartMatch() {
  const room = net.room; if (!room) return;
  const players = Net.sortPlayers(room.players);
  const cfg = { game: room.meta.game, mode: room.meta.mode, games: room.meta.games || 1, teams: room.meta.teams || null };
  if (players.length < 2) { toast('친구가 들어와야 시작할 수 있어요'); return; }
  const mySlot = Math.max(0, players.findIndex((p) => p.id === net.pid));
  const names = players.map((p, i) => p.name || `P${i + 1}`);
  const seq = (net.startSeq || 0) + 1;
  net.startSeq = seq;   // set before writing so our own poll never re-triggers beginOnlineGame
  net.startAt = Date.now();
  try {
    if (cfg.game === 'pool') {
      await startPoolOnline(cfg.mode, names, mySlot, null);
      if (!pool) return;
      const init = pool.snapshotForStart();
      await Net.putStart(net.code, { seq, by: net.pid, cfg, init, at: net.startAt });
    } else {
      const tc = cfg.teams || null;
      let teamOpts = {};
      if (tc && tc.teamNames && tc.teamNames.length > 1) {
        const teamOf = players.map((p, i) => (typeof p.team === 'number' ? p.team : Math.floor(i / Math.max(1, tc.membersPerTeam))));
        teamOpts = { teamOf, teamNames: tc.teamNames.slice() };
      }
      await startBowlingOnline(cfg.mode, names, mySlot, cfg.games || 1, teamOpts);
      await Net.putStart(net.code, { seq, by: net.pid, cfg, at: net.startAt });
    }
  } catch (e) { toast('시작하지 못했습니다 — 네트워크를 확인하세요'); }
}

function renderRoom(room) {
  const meta = room.meta || {};
  const players = Net.sortPlayers(room.players);
  const now = Date.now();
  net.isHost = meta.hostId === net.pid;
  const key = JSON.stringify([meta.game, meta.mode, meta.games, meta.maxPlayers, meta.status, meta.hostId, meta.teams || null, players.map((p) => [p.id, p.name, p.title || '', p.ready, p.slot, p.team, now - (p.lastSeen || 0) < 12000])]);
  if (key === net.lastRoomKey) return;
  net.lastRoomKey = key;
  $('room-code').textContent = net.code || '----';
  const poolName = meta.game === 'pool' ? (POOL_MODES[meta.mode] ? POOL_MODES[meta.mode].name : meta.mode) : '';
  const bowlName = meta.mode === 'spare' ? '스페어 챌린지' : `${meta.games || 1}게임`;
  const teamInfo = meta.teams && meta.teams.teamNames ? `${meta.teams.teamNames.length}팀 × ${meta.teams.membersPerTeam}명` : '';
  $('room-game').textContent = meta.game === 'pool' ? `당구  ·  ${poolName}  ·  2인`
    : (teamInfo ? `볼링  ·  팀 리그  ·  ${teamInfo}  ·  ${bowlName}` : `볼링  ·  ${bowlName}  ·  2~4인`);
  $('room-count').textContent = `${players.length} / ${meta.maxPlayers || 2}`;
  const st = $('room-status'); st.textContent = meta.status === 'lobby' ? '대기 중' : '경기 중'; st.classList.remove('fail');
  $('room-players').innerHTML = players.map((p, i) => {
    const off = p.lastSeen && now - p.lastSeen > 12000;
    const isHost = p.id === meta.hostId;
    const tag = off ? '오프라인' : isHost ? '방장' : (p.ready ? '준비 완료' : '준비 전');
    const cls = off ? 'off' : isHost ? 'host' : (p.ready ? 'ready' : '');
    const tb = p.title ? titleBadgeHtml(p.title, { size: 'sm' }) : '';
    return `<li><span class="pl-idx">${String(i + 1).padStart(2, '0')}</span><span class="pl-name">${esc(p.name || '플레이어')}${tb}</span><span class="pl-tag ${cls}"><span class="dot"></span>${tag}</span></li>`;
  }).join('');
  // team league: live team assignment (host picks the team per player; auto by joining order otherwise)
  const teamsWrap = $('room-teams');
  if (teamsWrap) {
    if (meta.teams && meta.teams.teamNames && meta.teams.teamNames.length > 1) {
      const tn = meta.teams.teamNames, per = Math.max(1, meta.teams.membersPerTeam | 0 || 1);
      teamsWrap.classList.remove('hidden');
      teamsWrap.innerHTML = players.map((p, i) => {
        const t = typeof p.team === 'number' ? Math.max(0, Math.min(tn.length - 1, p.team)) : Math.floor(i / per);
        const opts = tn.map((nm, ti) => `<option value="${ti}"${ti === t ? ' selected' : ''}>${esc(nm)}</option>`).join('');
        return `<div class="room-team-row"><span class="rt-idx">${String(i + 1).padStart(2, '0')}</span><span class="rt-name">${esc(p.name || '플레이어')}</span>${net.isHost ? `<select class="rt-sel" data-pid="${p.id}" aria-label="team">${opts}</select>` : `<span class="rt-tag">${esc(tn[t] || '')}</span>`}</div>`;
      }).join('') + `<p class="room-meta">팀 합산 총점 · 평균으로 겨룹니다 · 방장이 팀을 바꿀 수 있어요</p>`;
      teamsWrap.querySelectorAll('select.rt-sel').forEach((sel) => sel.addEventListener('change', () => {
        Net.setPlayerTeam(net.code, sel.dataset.pid, parseInt(sel.value, 10)).then(() => { net.lastRoomKey = ''; }).catch(() => {});
      }));
    } else { teamsWrap.classList.add('hidden'); teamsWrap.innerHTML = ''; }
  }
  const meP = players.find((p) => p.id === net.pid);
  $('room-start').classList.toggle('hidden', !net.isHost);
  $('room-ready').classList.toggle('hidden', net.isHost);
  $('room-ready').classList.toggle('selected', !!(meP && meP.ready));
  $('room-start').classList.toggle('disabled', players.length < 2);
  // the room lobby sits over the themed stage (pool table / bowling alley)
  if (screen === 'room') { stage = net.roomStage || 'hub'; if (stage === 'pool' && pool && pool.ready) pool.update(0); else if (stage === 'bowl' && bowling && bowling.ready) bowling.update(0); }
}

/* ------------------------------ join / nickname ------------------------------ */
function openJoinModal(opts = {}) {
  $('join-kicker').textContent = opts.kicker || '방 참가';
  $('join-title').textContent = opts.title || '방 코드 입력';
  $('join-code-input').value = opts.code || '';
  $('join-nick').value = Net.getNick();
  $('join-err').textContent = '';
  show($('join-modal'));
  setTimeout(() => { if (!opts.code) $('join-code-input').focus(); }, 60);
}

async function submitJoin() {
  const code = Net.normalizeCode($('join-code-input').value);
  const nick = Net.setNick($('join-nick').value || Net.getNick());
  updateNickUI();
  if (code.length < 4) { $('join-err').textContent = '방 코드는 4자리입니다.'; return; }
  $('join-err').textContent = '';
  try {
    const info = await Net.joinRoom(code, nick, equippedTitleId());
    net.code = info.code; net.pid = info.pid; net.slot = info.slot; net.isHost = false; net.startSeq = 0;
    const room = await Net.getRoom(code);
    net.room = room;
    net.roomStage = room && room.meta && room.meta.game === 'bowling' ? 'bowl' : room && room.meta && room.meta.game === 'pool' ? 'pool' : (net.roomStage || 'pool');
    hide($('join-modal'));
    fadeSwap(() => openRoom());
  } catch (e) {
    const msg = e.code === 'no_room' ? '해당 코드의 방이 없습니다.' : e.code === 'full' ? '방이 가득 찼습니다.' : e.code === 'in_game' ? '이미 게임이 시작된 방입니다.' : '서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.';
    $('join-err').textContent = msg;
  }
}

function updateNickUI() {
  const n = Net.getNick();
  const el = $('nick-name'); if (el) el.textContent = n;
}

/* ------------------------------ banners ------------------------------ */
/** v2.1.0 — turn-transition banner is a fade-only strip (never pinned at screen centre): quick fade-in,
 *  short hold, then a 1-second fade-out (CSS .turn-banner opacity transition 1s). */
function showTurnBanner(which, text, kicker, isAI) {
  const el = $(which === 'pool' ? 'pool-turn-banner' : 'bowl-turn-banner'); if (!el) return;
  const nameEl = el.querySelector('.tb-name'); const kickEl = el.querySelector('.tb-kicker');
  if (nameEl) nameEl.textContent = text;
  if (kickEl) kickEl.textContent = kicker || (isAI ? 'AI TURN' : 'YOUR TURN');
  el.classList.toggle('ai', !!isAI);
  el.classList.remove('show');
  void el.offsetWidth;                     // restart the CSS fade-in
  el.classList.add('show');
  clearTimeout(turnBannerTimers[which]);
  turnBannerTimers[which] = setTimeout(() => el.classList.remove('show'), 750);   // then fades out over 1s
}
function banner(which, msg, dur = 2) {
  const el = $(which === 'pool' ? 'pool-msg' : 'bowl-msg');
  if (!el) return;
  el.textContent = msg;
  // v1.7: re-trigger the elastic pop (ease-out-back) on every new announcement
  el.classList.remove('show', 'elastic');
  void el.offsetWidth;
  el.classList.add('show', 'elastic');
  clearTimeout(bannerTimers[which]);
  if (dur > 0) bannerTimers[which] = setTimeout(() => el.classList.remove('show'), dur * 1000);
  if (which === 'bowl' && bowling) {
    bowling.hudMessage = msg; bowling._drawMonitor();
  }
}

/* ------------------------------ pool HUD ------------------------------ */
const BALL_HEX = { 1:'#f2c518', 2:'#1f4fbf', 3:'#d4372a', 4:'#6f2c8f', 5:'#e3721d', 6:'#1f7a45', 7:'#7a2626', 8:'#18181a', 9:'#f2c518', 10:'#1f4fbf', 11:'#d4372a', 12:'#6f2c8f', 13:'#e3721d', 14:'#1f7a45', 15:'#7a2626' };
function ballIconsHtml(ids, potted) {
  if (!ids) return '';
  const arr = ids.filter((id) => id !== 0).sort((a, b) => a - b);
  return arr.map((id) => {
    const col = BALL_HEX[id] || '#8a8f98';
    const stripe = id > 8 ? ' stripe' : '';
    const sunk = potted && potted.has ? potted.has(id) : false;
    return `<span class="mb${stripe}${sunk ? ' sunk' : ''}" style="--c:${col}" title="${id}번${sunk ? ' · 넣음' : ''}"><b>${id}</b></span>`;
  }).join('');
}
/** v1.6 pool scoreboard: 8-ball shows [player · solid ●●●] | ⑧ | [AI · stripe ◐◐◐] once groups are set; open table stays clean. */
function poolPlayersHtml(s) {
  if (s.mode !== '8ball' || !s.players || s.players.length < 2) {
    return s.players.map((n, i) => { const sc = s.scores && s.scores[i] ? s.scores[i] : ''; return `<span class="pl${i === s.turn ? ' active' : ''}">${esc(n)}${sc ? ' ' + esc(sc) : ''}</span>`; }).join('');
  }
  const potted = new Set(s.potted || []);
  const grp = (i) => (s.groups && s.groups[i]) || null;
  const open = s.openTable || (!grp(0) && !grp(1)) || !grp(0) || !grp(1);
  const side = (i, align) => {
    const g = grp(i);
    const ids = g === 'solid' ? [1, 2, 3, 4, 5, 6, 7] : g === 'stripe' ? [9, 10, 11, 12, 13, 14, 15] : [];
    const label = g === 'solid' ? '솔리드' : g === 'stripe' ? '스트라이프' : '';
    return `<span class="pl-side ${align}${i === s.turn ? ' active' : ''}">` +
      `<span class="pl-name">${esc(s.players[i])}</span>` +
      (open ? '' : `<span class="pl-role ${g}">${label}</span><span class="pl-balls">${ballIconsHtml(ids, potted)}</span>`) +
      `</span>`;
  };
  return side(0, 'left') + `<span class="pl-eight${open ? ' open' : ''}">${open ? '<em>오픈 테이블</em>' : '⑧'}</span>` + side(1, 'right');
}
let poolTrayPrev = [];
function renderPoolTray(s) {
  const tray = $('pool-tray'), box = $('pool-tray-balls'); if (!tray || !box) return;
  const track = s.mode === '8ball' || s.mode === '9ball' || s.mode === 'practice';
  const potted = (s.potted || []).slice().sort((a, b) => a - b);
  if (s.state === 'over') { tray.classList.add('hidden'); poolTrayPrev = potted; return; }
  if (!track || !potted.length) { tray.classList.add('hidden'); poolTrayPrev = potted; return; }
  tray.classList.remove('hidden');
  const prev = poolTrayPrev || [];
  if (prev.join(',') === potted.join(',')) return;   // no change → keep DOM & its settled animation
  box.innerHTML = potted.map((id) => `<span class="mb tray-mb${id > 8 ? ' stripe' : ''}${prev.includes(id) ? '' : ' pop'}" style="--c:${BALL_HEX[id] || '#8a8f98'}" title="${id}번"><b>${id}</b></span>`).join('');
  poolTrayPrev = potted;
}
function poolPowerUI(s) {
  // v2.0.5: pull-drag dragged back to the front (0%) = safe cancel · full power reached = 'pullmax' tension
  const cancel = !!s.pullCancel;
  const pct = cancel ? 0 : Math.round((s.power ?? 0.55) * 100);
  const fill = $('pool-power-fill'), thumb = $('pool-power-thumb'), val = $('pool-power-val');
  if (fill) fill.style.height = pct + '%';
  if (thumb) thumb.style.bottom = pct + '%';
  if (val) val.textContent = pct;
  const tag = $('pool-power-tag'), box = $('pool-power-ui');
  if (tag) tag.textContent = cancel ? '취소 · 놓으면 안 침' : pct >= 86 ? '브레이크!' : pct >= 60 ? '강하게' : pct >= 35 ? '보통' : '부드럽게';
  const hot = !cancel && pct >= 85 && (s.state === undefined || s.state === 'aim');
  if (box) {
    box.classList.toggle('break', !cancel && pct >= 86); box.classList.toggle('tension', hot);
    box.classList.toggle('cancel', cancel); box.classList.toggle('pullmax', !!s.fullPull && !cancel);
  }
  const slider = $('pool-power'); if (slider && document.activeElement !== slider) slider.value = pct;
  const track = $('pool-power-track'); if (track) track.setAttribute('aria-valuenow', String(pct));
}

/* v1.9 — [플레이어 남은 공] — [8볼] — [AI 남은 공]: my target balls stay bright, the opponent's and the
 * potted balls are dimmed; 9-ball highlights the lowest ball, carom modes hide the row. */
function poolRemainHtml(s) {
  const potted = new Set(s.potted || []);
  const mode = s.mode;
  if (mode === '3cushion' || mode === '4ball') return { hide: true };
  const mk = (id, extra) => `<i class="mb${id > 8 ? ' stripe' : ''}${potted.has(id) ? ' sunk' : ''}${extra ? ' ' + extra : ''}" style="--c:${BALL_HEX[id] || '#8a8f98'}" title="${id}번${potted.has(id) ? ' · 넣음' : ''}"><b>${id}</b></i>`;
  const names = s.players || [];
  const mySlot = s.mySlot === 1 ? 1 : 0;
  const other = 1 - mySlot;
  const nm = (i) => (names[i] || (i === 0 ? '플레이어' : (s.isAI ? 'AI' : '상대')));
  if (mode === 'practice') {
    const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].filter((id) => !potted.has(id));
    return { hide: false, midHot: false, dimMid: true,
      left: `<span class="pr-col pr-left hot"><span class="pr-name">연습</span><span class="pr-balls">${ids.map((id) => mk(id)).join('') || '<span class="pr-none">올 클리어!</span>'}</span></span>`, right: '' };
  }
  if (mode === '9ball') {
    const rest = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((id) => id !== 9 && !potted.has(id));
    const lo = rest.length ? rest[0] : 9;
    const target = mk(lo, 'target');
    const mine = rest.map((id) => (id === lo ? target : mk(id, 'dim'))).join('') || target;
    const theirs = rest.map((id) => mk(id, 'dim')).join('') || '<span class="pr-none">클리어</span>';
    return { hide: false, midHot: lo === 9,
      left: `<span class="pr-col pr-left hot"><span class="pr-name">${esc(nm(mySlot))} 목표</span><span class="pr-balls">${mine}</span></span>`,
      right: `<span class="pr-col pr-right dim"><span class="pr-name">${esc(nm(other))}</span><span class="pr-balls">${theirs}</span></span>` };
  }
  // 8-ball
  const g = (i) => (s.groups && s.groups[i]) || null;
  const idsOf = (grp) => grp === 'solid' ? [1, 2, 3, 4, 5, 6, 7] : grp === 'stripe' ? [9, 10, 11, 12, 13, 14, 15] : [];
  const mg = g(mySlot), og = g(other);
  if (!mg && !og) {
    // open table: neither group is owned yet — solids sit on the left, stripes on the right, both neutral
    const solids = [1, 2, 3, 4, 5, 6, 7].filter((id) => !potted.has(id));
    const stripes = [9, 10, 11, 12, 13, 14, 15].filter((id) => !potted.has(id));
    return { hide: false, midHot: false,
      left: `<span class="pr-col pr-left open"><span class="pr-name">${esc(nm(mySlot))}</span><span class="pr-balls">${solids.map((id) => mk(id)).join('') || '<span class="pr-none">솔리드 클리어</span>'}</span></span>`,
      right: `<span class="pr-col pr-right open"><span class="pr-name">${esc(nm(other))}</span><span class="pr-balls">${stripes.map((id) => mk(id)).join('') || '<span class="pr-none">스트라이프 클리어</span>'}</span></span>` };
  }
  const col = (i, cls, ids, grp) => `<span class="pr-col ${cls}"><span class="pr-name">${esc(nm(i))}</span><span class="pr-balls">${ids.length ? ids.map((id) => mk(id)).join('') : '<span class="pr-none">' + (grp ? '클리어' : '그룹 미정') + '</span>'}</span></span>`;
  return { hide: false, midHot: false,
    left: col(mySlot, 'pr-left' + (mg ? ' hot' : ' dim'), idsOf(mg), mg),
    right: col(other, 'pr-right dim', idsOf(og), og) };
}
function renderPoolRemain(s) {
  const row = $('pool-remain'); if (!row) return;
  const rem = poolRemainHtml(s);
  row.classList.toggle('hidden', !!rem.hide);
  if (rem.hide) return;
  const L = $('pool-remain-left'), R = $('pool-remain-right'), M = $('pool-remain-mid');
  if (L) L.innerHTML = rem.left; if (R) R.innerHTML = rem.right;
  if (M) { M.classList.toggle('hot', !!rem.midHot); M.classList.toggle('hidden', !!rem.dimMid); }
  row.classList.toggle('no-mid', !!rem.dimMid);
}

function poolHud(h) {
  if (!h) return;
  if (h.mode) poolHudState = { ...poolHudState, ...h }; else Object.assign(poolHudState, h);
  const s = poolHudState;
  if (s.mode) $('pool-mode-name').textContent = (POOL_MODES[s.mode] && POOL_MODES[s.mode].name) || s.mode;
  if (s.players) $('pool-players').innerHTML = poolPlayersHtml(s);
  if (s.turnName !== undefined) {
    let t = s.isAI ? 'AI 차례' : (s.myTurn === false ? '상대 차례 · ' + s.turnName : s.turnName);
    if (s.extra) t += ' · ' + s.extra;
    $('pool-turn').textContent = t;
  }
  if (s.power !== undefined) poolPowerUI(s);
  if (s.spin) drawSpinWidget(s.spin.side, s.spin.vert);
  if (s.balls !== undefined || s.potted !== undefined || s.mode) renderPoolRemain(s);
  renderPoolTray(s);
  if (s.cameraMode) $('pool-cam-mode').textContent = ({ low: '근접', high: '오버헤드', top: '탑뷰' }[s.cameraMode] || s.cameraMode);
  // v1.2 official-rule controls: 8-ball call pocket / 9-ball push out
  const onEightNow = s.mode === '8ball' && s.onEight;
  const needCall = onEightNow && s.state === 'aim' && (s.calledPocket === null || s.calledPocket === undefined);
  const canShoot = s.state === 'aim' && !s.isAI && s.myTurn !== false && !s.ballInHand && !needCall && !s.camLock;
  $('pool-shoot').classList.toggle('disabled', !canShoot);
  const callEl = $('pool-call');
  if (callEl) {
    // visible for the whole 8-ball phase on your turn (shows the called pocket during the shot too)
    const showCall = onEightNow && s.state !== 'over' && !s.isAI && s.myTurn !== false;
    callEl.classList.toggle('hidden', !showCall);
    const called = s.calledPocket !== null && s.calledPocket !== undefined ? s.calledPocket : s.shotCall;
    callEl.querySelectorAll('button').forEach((b) => b.classList.toggle('selected', called === parseInt(b.dataset.pocket, 10)));
  }
  const po = $('pool-pushout');
  if (po) {
    const avail = s.mode === '9ball' && s.state === 'aim' && !s.isAI && s.myTurn !== false && (s.pushOutAvailable || s.pushOutPending);
    po.classList.toggle('hidden', !avail);
    po.classList.toggle('selected', !!s.pushOutPending);
    const sp = po.querySelector('span'); if (sp) sp.textContent = s.pushOutPending ? '푸시 아웃 ✓' : '푸시 아웃';
  }
  const tgt = $('pool-target-tag');
  if (tgt) tgt.textContent = (s.mode === '3cushion' || s.mode === '4ball') ? `목표 ${s.target}점` : '';
  const gb = $('pool-guide-btn');
  if (gb) { gb.classList.toggle('sel', !s.hard); const gl = $('pool-guide-label'); if (gl) gl.textContent = s.hard ? '하드' : '가이드'; }
  // v1.9: foul warning badge (!) — 9-ball consecutive fouls; hidden in hard mode (no helper warnings)
  const fw = $('pool-foul-warn');
  if (fw) {
    const fs = s.foulStreak | 0;
    const on = !s.hard && s.state === 'aim' && fs >= 1 && s.mode === '9ball';
    fw.classList.toggle('hidden', !on);
    if (on) { const ft = $('pool-foul-text'); if (ft) ft.textContent = `연속 파울 ${fs}/3 — 다음 파울은 패배!`; }
  }
  // v1.8: elastic turn-transition banner whenever the turn changes (aim state only — not mid-roll)
  if (s.state === 'aim' && s.turn !== undefined && s.mode && s.mode !== 'practice') {
    const key = `${s.turn}|${s.isAI ? 1 : 0}|${s.myTurn === false ? 0 : 1}`;
    if (key !== poolTurnKey) {
      const firstTurn = !poolTurnKey;   // opening turn always greets, even when the break is ball-in-hand
      poolTurnKey = key;
      const isAI = !!s.isAI;
      const duo = !!(s.players && s.players.length > 1);
      const who = isAI ? 'AI 차례' : duo ? `${s.turnName || '플레이어'} 차례` : (s.myTurn === false ? '상대 차례' : '플레이어 차례');
      if (firstTurn || !s.ballInHand) showTurnBanner('pool', who, isAI ? 'AI TURN' : 'YOUR TURN', isAI);
    }
  }
}

function drawSpinWidget(side, vert) {
  const cv = $('pool-spin'); const ctx = cv.getContext('2d'); const W = cv.width, H = cv.height, cx = W / 2, cy = H / 2, R = W * 0.4;
  ctx.clearRect(0, 0, W, H);
  const g = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.3, R * 0.1, cx, cy, R);
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.75, '#ece6d6'); g.addColorStop(1, '#b9b19e');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.stroke();
  ctx.strokeStyle = 'rgba(0,0,0,0.18)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(cx, cy, R * 0.5, 0, Math.PI * 2); ctx.stroke();
  const dx = cx + (side / 0.5) * R * 0.62, dy = cy - (vert / 0.5) * R * 0.62;
  ctx.fillStyle = '#e0584c'; ctx.beginPath(); ctx.arc(dx, dy, R * 0.16, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.stroke();
}
function bindSpinWidget() {
  const cv = $('pool-spin');
  let dragging = false;
  const setFromEvent = (e) => {
    const r = cv.getBoundingClientRect();
    const nx = ((e.clientX - r.left) / r.width) * 2 - 1, ny = ((e.clientY - r.top) / r.height) * 2 - 1;
    const side = clamp(nx / 0.62, -1, 1) * 0.5;
    const vert = clamp(-ny / 0.62, -1, 1) * 0.5;
    pool.setSpin(side, vert);
  };
  cv.addEventListener('pointerdown', (e) => { dragging = true; cv.setPointerCapture(e.pointerId); setFromEvent(e); e.stopPropagation(); });
  cv.addEventListener('pointermove', (e) => { if (dragging) setFromEvent(e); });
  const up = () => { dragging = false; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
}

/* ------------------------------ bowling HUD + controls ------------------------------ */
function bowlHud(h) {
  if (!h) return;
  Object.assign(bowlHudState, h);
  const s = bowlHudState;
  if (s.mode) {
    $('bowl-status').textContent = s.mode === 'spare'
      ? `${(s.stage | 0) + 1}단계/5 · ${s.stageName || ''}`
      : `${s.game || 1}/${s.games || 1}게임 · ${Math.min(10, (s.frame | 0) + 1)}프레임`;
  }
  const n = s.players || 1;
  const names = [];
  for (let i = 0; i < n; i++) names.push((s.names && s.names[i]) || (i === 0 ? '플레이어' : `플레이어 ${i + 1}`));
  const totals = s.totals || [];
  if (s.mode !== 'spare' && s.isTeam) {
    $('bowl-players').innerHTML = (s.teamNames || []).map((tn, i) => `<span class="pl${i === s.turnTeam ? ' active' : ''}">${esc(tn)} · ${s.teamTotals ? s.teamTotals[i] : 0}</span>`).join('');
  } else if (s.mode !== 'spare') {
    const shown = names.length > 6 ? names.slice(0, 6) : names;
    $('bowl-players').innerHTML = shown.map((nm, i) => `<span class="pl${i === s.turn ? ' active' : ''}">${esc(nm)}${totals[i] !== undefined ? ' · ' + totals[i] : ''}</span>`).join('') + (names.length > 6 ? `<span class="pl">+${names.length - 6}</span>` : '');
  } else {
    $('bowl-players').innerHTML = `<span class="pl active">${esc(s.stageName || '스페어')}</span>`;
  }
  const teamPrefix = s.isTeam && s.teamNames && s.turnTeam >= 0 ? s.teamNames[s.turnTeam] + ' · ' : '';
  $('bowl-turn').textContent = s.myTurn === false ? '상대 차례' : (s.isAI ? 'AI 투구' : (s.isTeam ? `${teamPrefix}${s.playerName || ''}` : (s.players > 1 ? (s.playerName || '') : '')));
  const can = !!s.canThrow;
  $('bowl-throw').classList.toggle('disabled', !can);
  // v1.9: ONE hint line (the old swipe card + throw button fought each other) — hidden after the first throw
  const hintEl = $('bowl-hint');
  if (hintEl) {
    // v2.1.0: before the first throw only — a translucent swipe icon + one short guide; auto-hides after the first throw
    const txt = s.myTurn === false ? '상대 차례를 기다리는 중' : (s.isAI ? 'AI가 투구합니다'
      : (s.state === 'aim' && !bowlHudState.__thrown ? '위로 스와이프 · 투구' : ''));
    if (hintEl.dataset.hint !== txt) {
      hintEl.dataset.hint = txt;
      hintEl.innerHTML = txt ? `<svg class="ic fh-ic" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-swipe"/></svg><span>${txt}</span>` : '';
    }
    hintEl.classList.toggle('gone', !txt);
  }
  setRulerMarker(s.x || 0);
  bowlPowerUI(s);
  if (s.standing) renderBowlPinMap(s.standing, !!s.split);
  const sb = $('bowl-split-badge'); if (sb) sb.classList.toggle('hidden', !(s.split && s.standing && s.mode === 'classic'));
  const miniBox = $('bowl-mini'); if (miniBox) miniBox.classList.toggle('split', !!s.split);
  renderBowlMini(s);
  if (s.rolls10) renderBowlSheet(s); else { const el = $('bowl-sheet'); if (el && el.innerHTML) el.innerHTML = ''; }
  const oilLbl = $('bowl-oil-label'); if (oilLbl) oilLbl.textContent = OIL_LABEL[s.oil || bowlHudState.oil || 'house'] || '하우스';
  if (s.state === 'rolling' || s.state === 'swing' || s.state === 'impact') { bowlHudState.__thrown = true; hideBowlSwipeHint(true); }
  // v1.9: full 10-frame sheet auto-unfolds on a new frame (ball return) — then folds back to the mini strip
  const fKey = `${s.game || 1}|${s.frame | 0}|${s.turn | 0}`;
  if (s.state === 'aim' && fKey !== bowlFrameKey) { if (bowlFrameKey) bowlSheetPeek(2600); bowlFrameKey = fKey; }
  // v1.8: elastic turn-transition banner whenever the bowler changes (not in spare challenge)
  if (s.state === 'aim' && s.turn !== undefined && s.mode && s.mode !== 'spare') {
    const key = `${s.turn}|${s.isAI ? 1 : 0}|${s.myTurn === false ? 0 : 1}`;
    if (key !== bowlTurnKey) {
      bowlTurnKey = key;
      const isAI = !!s.isAI;
      const who = isAI ? 'AI 차례' : (s.isTeam ? `${s.playerName || '플레이어'} 차례` : (s.players > 1 ? `${(s.names && s.names[s.turn]) || s.playerName || '플레이어'} 차례` : '플레이어 차례'));
      showTurnBanner('bowl', who, isAI ? 'AI TURN' : 'YOUR TURN', isAI);
    }
  }
}
function onRollButton() {
  if (!bowling || !bowling._canThrow()) return;
  app.audio.unlock();
  app.audio.play('ui_confirm', { volume: 0.7 });
  bowlHudState.__thrown = true; hideBowlSwipeHint(true);
  bowling.uiThrow();
}

/* ---------------- v1.4 bowling controls: power meter (drag) + spin dial (drag) + tap throw ---------------- */
const SPIN_MAX = 0.9;
function spinLabel(sp) {
  if (sp > 0.04) return `좌 ${Math.round(sp * 100)}`;
  if (sp < -0.04) return `우 ${Math.round(-sp * 100)}`;
  return '직구';
}
function spinDialPos(sp) {
  const a = -(sp / SPIN_MAX) * (Math.PI / 2 * 0.94);
  const cx = 110 + 92 * Math.sin(a), cy = 112 - 92 * Math.cos(a);
  return { left: (cx / 220) * 100, top: (cy / 132) * 100 };
}
function bowlPowerUI(s) {
  const p = clamp(s.power !== undefined ? s.power : 0.62, 0, 1);
  const speed = (5.6 + 4.2 * p) * 3.6;                       // km/h: 20.2 ~ 35.3
  const pct = p * 100;
  const set = (id, prop, v) => { const el = $(id); if (el) el.style[prop] = v; };
  set('bowl-pm-fill', 'width', pct.toFixed(1) + '%');
  set('bowl-pm-thumb', 'left', pct.toFixed(1) + '%');
  const num = $('bowl-speed-num'); if (num) num.textContent = speed.toFixed(1);
  const hot = pct >= 85 && s.state === 'aim' && s.canThrow !== false;
  const bar = $('bowl-pm-bar'); if (bar) { bar.classList.toggle('best', pct >= 57 && pct <= 79); bar.classList.toggle('tension', hot); }
  const meter = $('bowl-power-meter'); if (meter) meter.classList.toggle('tension', hot);
  const slider = $('bowl-spin');
  const sp = clamp(s.spin !== undefined ? s.spin : 0.15, -SPIN_MAX, SPIN_MAX);
  if (slider && document.activeElement !== slider) slider.value = Math.round((sp / SPIN_MAX) * 100);
  const pos = spinDialPos(sp);
  set('bowl-spin-thumb', 'left', pos.left.toFixed(2) + '%');
  set('bowl-spin-thumb', 'top', pos.top.toFixed(2) + '%');
  const sv = $('bowl-spin-val'); if (sv) sv.textContent = spinLabel(sp);
}
function hideBowlSwipeHint(hide) {
  const el = $('bowl-swipe-hint'); if (!el) return;
  if (hide === undefined) hide = true;
  el.classList.toggle('gone', !!hide);
  if (hide) el.classList.add('hidden'); else el.classList.remove('hidden', 'gone');
}
let bowlSheetKey = '';
let bowlFrameKey = '', bowlPeekTimer = 0;
const OIL_LABEL = { house: '하우스', short: '숏 오일', long: '롱 오일' };
function bowlSheetPeek(ms = 2600) {
  const w = $('bowl-sheet-wrap'); if (!w) return;
  w.classList.add('open');
  clearTimeout(bowlPeekTimer);
  bowlPeekTimer = setTimeout(() => { try { w.classList.remove('open'); } catch (_) {} }, ms);
}
function bowlSheetFold() { const w = $('bowl-sheet-wrap'); if (w) w.classList.remove('open'); clearTimeout(bowlPeekTimer); }
function resetBowlSheet() { bowlSheetKey = ''; bowlFrameKey = ''; bowlSheetFold(); const sh = $('bowl-sheet'); if (sh) sh.innerHTML = ''; const pm = $('bowl-pinmap'); if (pm) pm.innerHTML = ''; const ms = $('bowl-mini-strip'); if (ms) ms.innerHTML = ''; const mt = $('bowl-mini-total'); if (mt) mt.textContent = '0'; }
/** v1.9 — compact mini score strip: current frame ±1 (rolls + running score), and the total. */
function renderBowlMini(s) {
  const strip = $('bowl-mini-strip'); if (!strip) return;
  if (s.mode === 'spare') {
    const cur = Math.max(0, Math.min(4, s.stage | 0));
    const res = s.stageResults || [];
    strip.innerHTML = [0, 1, 2, 3, 4].map((i) => `<span class="bm-cell${i === cur ? ' cur' : ''}${res[i] === true ? ' hit' : res[i] === false ? ' miss' : ''}"><small>${i + 1}</small><b>${res[i] === true ? 'O' : res[i] === false ? 'X' : '·'}</b></span>`).join('');
    const tot = $('bowl-mini-total'); if (tot) tot.textContent = String(res.filter(Boolean).length);
    return;
  }
  const pi = s.turn | 0;
  const rolls = (s.allRolls && s.allRolls[pi]) || s.rolls10 || [];
  const scores = (s.allScores && s.allScores[pi]) || s.scores10 || [];
  const frames = framesFromRolls(rolls || []);
  const cur = Math.max(0, Math.min(9, s.frame | 0));
  const cells = [];
  for (let f = Math.max(0, cur - 1); f <= Math.min(9, cur + 1); f++) {
    const fr = frames[f] || [];
    const mk = (k) => { const v = fr[k]; if (v === undefined || v === null) return ''; if (v === 10 && k === 0) return 'X'; if (k === 1 && fr[0] !== 10 && fr[0] + v === 10) return '/'; return v === 0 ? '-' : String(v); };
    const sc = scores[f];
    cells.push(`<span class="bm-cell${f === cur ? ' cur' : ''}"><small>${f + 1}프레임</small><span class="bm-rolls"><b>${mk(0)}</b><b>${mk(1)}</b></span><em>${sc !== undefined && sc !== null ? sc : '·'}</em></span>`);
  }
  strip.innerHTML = cells.join('');
  const tot = $('bowl-mini-total');
  if (tot) { const t = (s.totals || [])[pi]; tot.textContent = String(t !== undefined && t !== null ? t : 0); }
}
let bowlPinSplit = false, bowlPinStand = [];
function renderBowlPinMap(standing, split) {
  const el = $('bowl-pinmap'); if (!el) return;
  const stand = new Set(standing || []);
  const spKey = (standing || []).join(',') + (split ? '|s' : '');
  if (spKey === bowlPinSplit && el.dataset.key === spKey) return;
  el.dataset.key = spKey;
  // v1.5: the map is drawn from the bowler's side — 7·8·9·10 at the TOP (far end), 1 at the BOTTOM (player side).
  const layout = [[7, 8, 9, 10], [4, 5, 6], [2, 3], [1]];
  const cells = []; const pts = [];
  for (let r = 0; r < 4; r++) {
    const cols = layout[r];
    const colFor = (k) => { const span = 7; const start = (span - (cols.length * 2 - 1)) / 2 + 1; return start + k * 2; };
    for (let c = 1; c <= 7; c++) {
      const k = cols.findIndex((_, ki) => colFor(ki) === c);
      const id = k >= 0 ? cols[k] : null;
      cells.push(id ? `<i class="${stand.has(id) ? (split ? 'up split-pin' : 'up') : 'down'}" title="${id}번 핀"></i>` : '<i class="void"></i>');
      if (id && stand.has(id)) pts.push([3 + (c - 1) * 8, 3 + r * 8]);   // cell centre inside the 54×30 grid (svg origin = grid body)
    }
  }
  // v1.9: split → red connection line between the standing pins (drawn in the pin-map's own coordinate grid)
  const svg = (split && pts.length > 1) ? `<svg class="pm-split" viewBox="0 0 54 30" aria-hidden="true"><polyline points="${pts.map((p) => p.join(',')).join(' ')}" /></svg>` : '';
  el.innerHTML = svg + cells.join('');
}
function rollMark(v, ballIdx, isTenth) {
  if (v === undefined || v === null) return '';
  if (v === 10 && ballIdx === 0) return 'X';
  return String(v);
}
/** Parse a flat roll list into 10 frames (10th frame keeps up to 3 rolls). */
function framesFromRolls(rolls10) {
  const frames = [];
  let idx = 0;
  for (let f = 0; f < 10; f++) {
    if (f < 9) {
      const r1 = rolls10[idx]; let r2;
      if (r1 === 10) { r2 = undefined; idx += 1; }
      else { r2 = rolls10[idx + 1]; idx += 2; }
      frames.push([r1, r2]);
    } else {
      frames.push(rolls10.slice(idx, idx + 3));
      idx += 3;
    }
  }
  return frames;
}
/** One 10-frame row (name + 10 frame cells + running total). */
function bowlSheetRow(name, rolls10, scores, curFrame, isActive) {
  const frames = framesFromRolls(rolls10 || []);
  const total = scores && scores.length ? (scores[9] !== undefined && scores[9] !== null ? scores[9] : (scores.filter((v) => v !== null && v !== undefined).pop() || 0)) : 0;
  const cells = frames.map((fr, f) => {
    const isT = f === 9;
    const cell = [];
    for (let k = 0; k < 2; k++) {
      const v = fr[k];
      let txt = '', mk = '';
      if (v !== undefined && v !== null) {
        if (v === 10) { txt = 'X'; mk = 'mark'; }
        else if (k === 1 && fr[0] !== 10 && fr[0] !== undefined && fr[0] + v === 10) { txt = '/'; mk = 'mark'; }
        else if (isT && k === 2 && fr[0] === 10 && fr[1] !== 10 && fr[1] + v === 10) { txt = '/'; mk = 'mark'; }
        else txt = v === 0 ? '-' : String(v);
      }
      cell.push(`<span class="${mk}">${txt}</span>`);
    }
    let extra = '';
    if (isT) {
      const v = fr[2]; let txt = '';
      if (v !== undefined && v !== null) txt = v === 10 ? 'X' : (fr[0] !== 10 && fr[0] + fr[1] === 10 && fr[1] + v === 10 ? '/' : (v === 0 ? '-' : String(v)));
      extra = `<span class="${txt === 'X' || txt === '/' ? 'mark' : ''}">${txt}</span>`;
    }
    const frTotal = scores && scores[f] !== undefined && scores[f] !== null ? scores[f] : '';
    return `<div class="b14-frame${isT ? ' f10' : ''}${f === curFrame ? ' cur' : ''}"><div class="b14-frame-top"><span>${f + 1}</span><b>${frTotal}</b></div><div class="b14-frame-rolls">${cell.join('')}${extra}</div></div>`;
  }).join('');
  return `<div class="bsheet-row${isActive ? ' active' : ''}"><div class="bsheet-name"><b>${esc(name)}</b><small>${total}</small></div><div class="bsheet-frames">${cells}</div></div>`;
}
function renderBowlSheet(s) {
  const el = $('bowl-sheet'); if (!el) return;
  const allRolls = s.allRolls || (s.rolls10 ? [s.rolls10] : null);
  if (!allRolls || !allRolls.length) { if (el.innerHTML) el.innerHTML = ''; return; }
  const allScores = s.allScores || [s.scores10 || []];
  const np = allRolls.length;
  const curFrame = s.mode === 'classic' ? Math.min(9, s.frame | 0) : -1;
  // v1.5: two-row board — row 0 = player, row 1 = opponent / AI (team league: the active team member's row)
  let rows;
  if (s.isTeam) rows = [Math.min(np - 1, s.turn | 0)];
  else rows = np > 1 ? [0, 1] : [0];
  const names = rows.map((i) => (s.names && s.names[i]) || (i === 0 ? '플레이어' : (s.isAI ? 'AI' : `플레이어 ${i + 1}`)));
  const key = JSON.stringify([allRolls, s.frame, s.game, s.games, s.turn, names]);
  if (key === bowlSheetKey) return; bowlSheetKey = key;
  el.innerHTML = rows.map((pi, k) => bowlSheetRow(names[k], allRolls[pi] || [], allScores[pi] || allScores[0] || [], curFrame, (s.turn | 0) === pi)).join('');
}
function attachBowlControls() {
  // power meter: click/drag anywhere on the bar sets power (stays locked — tap-lock built in)
  const bar = $('bowl-pm-bar');
  if (bar) {
    let dragging = false;
    const setFrom = (e) => {
      const r = bar.getBoundingClientRect();
      const ratio = clamp((e.clientX - r.left) / r.width, 0.06, 1);
      if (bowling) bowling.uiSetAim({ power: ratio });
      app.audio.play('ui_select', { volume: 0.28 });
    };
    bar.addEventListener('pointerdown', (e) => { if (!bowling || !bowling._canThrow()) return; dragging = true; bar.setPointerCapture && bar.setPointerCapture(e.pointerId); setFrom(e); e.stopPropagation(); });
    bar.addEventListener('pointermove', (e) => { if (dragging) setFrom(e); });
    const up = () => { dragging = false; };
    bar.addEventListener('pointerup', up); bar.addEventListener('pointercancel', up);
  }
  // semicircular spin dial: drag left/right → curve
  const dial = $('bowl-spin-dial');
  if (dial) {
    let dragging = false;
    const setFrom = (e) => {
      const r = dial.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height * 0.85;
      const dx = e.clientX - cx, dy = cy - e.clientY;
      const ang = Math.atan2(dx, Math.max(1, dy));   // 0 = up, + right
      const sp = clamp(-ang / (Math.PI / 2 * 0.94), -1, 1) * SPIN_MAX;
      if (bowling) bowling.uiSetAim({ spin: sp });
      app.audio.play('ui_select', { volume: 0.22 });
    };
    dial.addEventListener('pointerdown', (e) => { if (!bowling || !bowling._canThrow()) return; dragging = true; dial.setPointerCapture && dial.setPointerCapture(e.pointerId); setFrom(e); e.stopPropagation(); });
    dial.addEventListener('pointermove', (e) => { if (dragging) setFrom(e); });
    const up = () => { dragging = false; };
    dial.addEventListener('pointerup', up); dial.addEventListener('pointercancel', up);
  }
  // pool: left vertical power bar drag
  const track = $('pool-power-track');
  if (track) {
    let dragging = false;
    const setFrom = (e) => {
      const r = track.getBoundingClientRect();
      const ratio = clamp((r.bottom - e.clientY) / r.height, 0.05, 1);
      if (pool) pool.setPower(ratio);
    };
    track.addEventListener('pointerdown', (e) => { dragging = true; track.setPointerCapture && track.setPointerCapture(e.pointerId); setFrom(e); e.stopPropagation(); });
    track.addEventListener('pointermove', (e) => { if (dragging) setFrom(e); });
    const up = () => { dragging = false; };
    track.addEventListener('pointerup', up); track.addEventListener('pointercancel', up);
  }
}

function buildRuler() {
  const el = $('bowl-ruler'); if (!el) return;
  el.innerHTML = '';
  for (let b = 1; b <= 39; b++) {
    if (!(b % 5 === 0 || b === 1 || b === 39)) continue;
    const t = document.createElement('span');
    t.className = 'tick' + (b % 10 === 0 ? ' major' : '');
    t.style.left = (((b - 1) / 38) * 100).toFixed(1) + '%';
    el.appendChild(t);
  }
  const m = document.createElement('span'); m.className = 'marker'; m.id = 'ruler-marker'; el.appendChild(m);
  const lab = document.createElement('span'); lab.className = 'ruler-idx'; lab.id = 'ruler-idx'; el.appendChild(lab);
}
function setRulerMarker(x) {
  const board = clamp(Math.round(20 + x / 0.02702), 1, 39);
  const m = $('ruler-marker'); if (m) m.style.left = (((board - 1) / 38) * 100).toFixed(1) + '%';
  const lab = $('ruler-idx'); if (lab) lab.textContent = 'B' + board;
  const bl = $('bowl-board'); if (bl) bl.textContent = 'B' + board;
}

/* ------------------------------ v1.3 account profile → 3D skins + nick ------------------------------ */
function applyAccountProfile(profile, snap) {
  if (!profile) return;
  try { if (adminMod) { adminMod.toggleAdminButton(); adminMod.refreshMailBadge(); adminMod.checkSettings(); } } catch (_) {}
  if (pool && pool.applyCueSkin) pool.applyCueSkin(profile.equipped.cue);
  if (bowling && bowling.applyBallSkin) bowling.applyBallSkin(profile.equipped.ball);
  if (snap && snap.signedIn) { Net.setNick(profile.nick); updateNickUI(); }
  try { if (presence) { presence.setName(Net.getNick()); presence.setTitle(profile.equippedTitle || ''); } } catch (_) {}
  try { if (net.code) Net.setPlayerTitle(net.code, net.pid, profile.equippedTitle || '').catch(() => {}); } catch (_) {}
  try { applyTitleBanners(profile); } catch (_) {}
  try { if (progressionReady) refreshProgressUI(); } catch (_) {}
}

/** Award coins + update stats for the game that just ended; returns the award ({coins, items}). */
function awardMatchCoins(info) {
  try {
    if (!lastGame) return null;
    const kind = String(lastGame.kind);
    if (kind === 'pool' || kind === 'poolOnline') {
      const r = pool.rules; if (!r) return null;
      let winner = info.winner;
      // online: the winner index is a slot number → from my point of view 0 = me
      if (r.multi && pool.multi && winner !== -1 && winner !== undefined) winner = (winner === pool.multi.slot) ? 0 : 1;
      return accountStore.recordPool({
        mode: info.mode, winner, solo: !!r.solo,
        score: r.scores ? Math.max(0, r.scores[0] | 0) : 0,
      });
    }
    if (kind === 'bowling' || kind === 'bowlOnline') {
      const r = bowling.rules; if (!r) return null;
      let winner = info.winner;
      if (r.multi && bowling.multi && winner !== -1 && winner !== undefined && !r.isTeam) winner = (winner === bowling.multi.slot) ? 0 : 1;
      const totals = r.totals();
      const stages = Array.isArray(r.stageResults) ? r.stageResults.slice() : null;
      return accountStore.recordBowling({
        mode: r.mode, winner, players: r.isTeam ? 1 : r.players, games: r.games,
        rolls: r.rolls && r.rolls[0] ? JSON.parse(JSON.stringify(r.rolls[0])) : null,
        stageResults: stages,
        score: r.mode === 'spare' ? (stages ? stages.filter(Boolean).length : 0) : (totals[0] || 0),
      });
    }
  } catch (e) { console.warn('[coins] award failed', e); }
  return null;
}

/** v1.6: what the battle pass / daily missions should count from the game that just ended. */
function progressionMatchInfo(info, w) {
  if (!lastGame) return null;
  const kind = String(lastGame.kind);
  if (kind === 'pool') {
    const r = pool.rules; if (!r) return null;
    return { sport: 'pool', winner: w, solo: !!r.solo, mode: lastGame.mode,
      potted: (r.potCount && r.potCount[0]) || 0, bestStreak: r.bestPotStreak || 0 };
  }
  if (kind === 'bowling') {
    const r = bowling.rules; if (!r) return null;
    if (r.mode === 'spare') return { sport: 'bowl', mode: 'spare', stageCleared: Array.isArray(r.stageResults) ? r.stageResults.filter(Boolean).length : 0 };
    let strikes = 0, spares = 0;
    try { const mk = countBowlingMarks(r.rolls && r.rolls[0] ? r.rolls[0] : []); strikes = mk.strikes || 0; spares = mk.spares || 0; } catch (_) {}
    return { sport: 'bowl', mode: 'classic', winner: w, solo: r.solo, isTeam: r.isTeam, strikes, spares };
  }
  return null;
}

/* ------------------------------ game over ------------------------------ */
function onGameOver(info) {
  const online = !!(lastGame && String(lastGame.kind).endsWith('Online'));
  show($('overlay'));
  $('ov-kicker').textContent = info.mode === 'spare' ? '도전 완료' : (info.isTeam ? '팀 리그 결과' : '경기 결과');
  let title = '경기 종료';
  const names = info.names || null;
  const w = info.winner;
  const board = $('ov-board');
  if (board) board.innerHTML = '';
  if (info.mode === 'spare') title = '도전 완료';
  else if (info.isTeam && info.teamRanking) {
    const top = info.teamRanking[0];
    title = info.winnerTeam === -1 ? '무승부' : `${top.name} 팀 우승`;
    if (board) {
      board.classList.remove('hidden');
      board.innerHTML = '<table class="rank-table"><thead><tr><th>#</th><th>TEAM</th><th>MEMBERS</th><th>TOTAL</th><th>AVG</th></tr></thead><tbody>' +
        info.teamRanking.map((r, i) => `<tr class="rk-${i}"><td>${i + 1}</td><td class="rt-team">${esc(r.name)}</td><td class="rt-mem">${r.members.map((m) => `${esc(m.name)} <b>${m.total}</b>`).join(' · ')}</td><td class="rt-total">${r.total}</td><td>${r.avg}</td></tr>`).join('') +
        '</tbody></table>' +
        (info.individualRanking && info.individualRanking.length > 1
          ? '<p class="rank-sub">개인 순위 · ' + info.individualRanking.map((r, i) => `${i + 1}. ${esc(r.name)}(${esc(r.teamName)}) ${r.total}`).join('  ·  ') + '</p>' : '');
    }
  } else if (w === -1) title = '무승부';
  else if (names && names[w]) title = `${names[w]} WINS`;
  else if (lastGame && lastGame.kind === 'pool') title = w === 0 ? '승리!' : 'AI 승리';
  else title = w === 0 ? '승리!' : 'AI 승리';
  $('ov-title').textContent = title;
  $('ov-sub').textContent = info.message || '';
  // v1.9: end-of-game stats card (average ball speed · strike rate · spare rate · best streak)
  const statsEl = $('ov-stats');
  if (statsEl) {
    const st = info.stats;
    if (st && info.mode !== 'spare' && ((st.shots | 0) > 0 || (st.frames | 0) > 0)) {
      const tiles = [
        ['평균 구속', (st.avgSpeedKmh ? Number(st.avgSpeedKmh).toFixed(1) : '0.0') + '<small>km/h</small>'],
        ['스트라이크율', (st.strikePct | 0) + '<small>%</small>'],
        ['스페어율', (st.sparePct | 0) + '<small>%</small>'],
        ['최고 연속', (st.bestStreak | 0) + '<small>연속</small>'],
      ];
      statsEl.innerHTML = `<p class="ovs-title">경기 분석</p><div class="ovs-grid">` + tiles.map(([k, v]) => `<div class="ovs-tile"><small>${k}</small><b>${v}</b></div>`).join('') + '</div>';
      statsEl.classList.remove('hidden');
    } else statsEl.classList.add('hidden');
  }
  // v1.3: coins + stats for the account (or the guest wallet) — v1.4: trophy pop + count-up
  const award = awardMatchCoins(info);
  // v1.6: boss clear reward + battle-pass XP & daily missions (local games only)
  let progNote = null, bossClear = null;
  try {
    if (!online && lastGame) {
      if (lastGame.boss && w === 0) { const cr = accountStore.clearBoss(lastGame.boss.sport, lastGame.boss.stage); if (cr.ok && cr.boss) { bossClear = { name: cr.boss.name, reward: cr.reward || 0 }; lastGame.boss = null; } }
      const pinfo = progressionMatchInfo(info, w);
      if (pinfo) progNote = accountStore.recordMatchProgress(pinfo);
    }
  } catch (e) { console.warn('[progress] match record failed', e); }
  const coinEl = $('ov-coins');
  const trophy = $('ov-trophy');
  const won = (w === 0) || (info.isTeam && info.winnerTeam === 0) || (info.mode === 'spare' && award && award.coins >= 15);
  if (trophy) trophy.classList.toggle('hidden', !won);
  if (coinEl) {
    if (award && award.coins > 0) {
      const p = accountStore.profile();
      const signed = accountStore.isSignedIn();
      const parts = (award.items || []).map((it) => esc(it.label)).join(' · ');
      const total = signed && p ? ` · 총 ${Number(p.coins || 0).toLocaleString('ko-KR')} 코인` : ' · 게스트 저장';
      coinEl.innerHTML = `<span>+<b id="ov-coin-num">0</b> 코인</span><small>${parts}${total}</small>`;
      coinEl.classList.remove('hidden');
      const numEl = $('ov-coin-num');
      const target = award.coins; const t0 = performance.now();
      const step = (now) => {
        if (!numEl || !numEl.isConnected) return;
        const k = Math.min(1, (now - t0) / 750);
        numEl.textContent = String(Math.round(target * (1 - Math.pow(1 - k, 3))));
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    } else coinEl.classList.add('hidden');
  }
  try {
    let pe = $('ov-progress');
    if (!pe && coinEl && coinEl.parentNode) { pe = document.createElement('div'); pe.id = 'ov-progress'; pe.className = 'ov-progress hidden'; coinEl.parentNode.insertBefore(pe, coinEl.nextSibling); }
    if (pe) {
      const parts = [];
      if (bossClear) parts.push(`<span class="ovp-boss"><svg class="ic"><use href="#i-crown"/></svg>보스 클리어 · ${esc(bossClear.name)} <b>+${bossClear.reward} 코인</b></span>`);
      if (progNote) {
        const items = (progNote.xp.items || []).map((it) => `${esc(it.label)} +${it.xp}`).join(' · ');
        const ms = (progNote.missionBonus || []).map((m) => `일일 미션 · ${esc(m.label)} +${m.xp}`).join(' · ');
        const lv = progNote.leveledUp ? `<b class="ovp-lv">배틀패스 Lv.${progNote.levelAfter} 달성!</b>` : `배틀패스 Lv.${progNote.levelAfter}`;
        parts.push(`<span class="ovp-xp"><svg class="ic"><use href="#i-crown"/></svg>+${progNote.xp.total + (progNote.missionBonus || []).reduce((a, b) => a + b.xp, 0)} XP <small>${items}${ms ? ' · ' + ms : ''}</small> <em>${lv}</em></span>`);
      }
      if (parts.length) { pe.innerHTML = parts.join(''); pe.classList.remove('hidden'); } else pe.classList.add('hidden');
    }
  } catch (_) {}
  try { if (progressionReady) refreshProgressUI(); } catch (_) {}
  const again = $('ov-again');
  again.classList.toggle('disabled', online && !net.isHost);
  again.querySelector('span').textContent = online ? (net.isHost ? 'REMATCH' : 'WAIT FOR HOST') : 'REMATCH';
  app.audio.play(w === 0 ? 'jingle_victory' : 'jingle_gameover', { volume: JINGLE_VOL });   // v1.3: soft chime (no announcer voice)
  try { recordBest(info); refreshResumeUI(); refreshBestUI(); } catch (e) { console.warn('[best] record failed', e); }
}

/* ------------------------------ wiring ------------------------------ */
function updatePoolHomeUI() {
  const online = poolOpts.opp === 'online';
  document.querySelectorAll('#pool-carousel .tile').forEach((t) => t.classList.toggle('selected', t.dataset.mode === poolOpts.mode));
  // carom game target score (3-cushion 10/15/20/30 · 4-ball 100/150/200)
  const tField = $('pool-target-field'), tWrap = $('pool-target');
  if (tField && tWrap) {
    const opts = (poolOpts.mode === '3cushion') ? [10, 15, 20, 30] : (poolOpts.mode === '4ball') ? [100, 150, 200] : null;
    if (opts) {
      tField.classList.remove('hidden');
      if (poolOpts.target == null || !opts.includes(poolOpts.target)) poolOpts.target = opts[0] === 10 ? 15 : opts[0];
      if (poolOpts.mode === '4ball' && poolOpts.target === 15) poolOpts.target = 100;
      tWrap.innerHTML = opts.map((v) => `<button class="seg-btn${v === poolOpts.target ? ' selected' : ''}" data-target="${v}">${v}점</button>`).join('');
      tWrap.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
        app.audio.play('ui_select'); tWrap.querySelectorAll('button').forEach((x) => x.classList.remove('selected')); b.classList.add('selected');
        poolOpts.target = parseInt(b.dataset.target, 10);
      }));
    } else { tField.classList.add('hidden'); poolOpts.target = null; }
  }
  $('pool-cta-label').textContent = online ? '방 만들기' : '경기 시작';
  $('pool-join-code').classList.toggle('hidden', !online);
  // v1.9: condition hints are separate badges (not grey body text) so each rule is readable at a glance
  const badges = (arr) => arr.filter(Boolean).map((b) => `<span class="cond-badge ${b.cls || ''}">${b.icon ? `<svg class="ic"><use href="#${b.icon}"/></svg>` : ''}${esc(b.t)}</span>`).join('');
  $('pool-cta-note').innerHTML = badges([
    online ? { t: '2인 실시간 대전', icon: 'i-users' } : (poolOpts.opp === '2p' ? { t: '2인 번갈아 플레이', icon: 'i-users' }
      : poolOpts.opp === 'solo' ? { t: '자유 연습', icon: 'i-play' }
      : { t: `AI 1:1 대전 · ${poolOpts.opp === 'ai-easy' ? '쉬움' : poolOpts.opp === 'ai-hard' ? '어려움' : '보통'}`, icon: 'i-target' }),
    online ? { t: '방 코드로 친구 초대', icon: 'i-link' } : null,
    (poolOpts.mode === '3cushion' || poolOpts.mode === '4ball') && poolOpts.target ? { t: `목표 ${poolOpts.target}점`, icon: 'i-flag', cls: 'gold' } : null,
    poolOpts.hard ? { t: '하드 모드 · 가이드 숨김', cls: 'warn' } : { t: '에임 가이드 켜짐', cls: 'on' },
  ]);
  // v1.5: easy description + personal best + per-mode background
  const info = POOL_INFO[poolOpts.mode] || POOL_INFO['8ball'];
  const ni = $('pool-info-name'), di = $('pool-info-desc'), bi = $('pool-info-best');
  if (ni) ni.textContent = info.name; if (di) di.textContent = info.desc; if (bi) bi.textContent = poolBestText(poolOpts.mode);
  setSubBg('pool', POOL_TILE_BG[poolOpts.mode] || POOL_TILE_BG['8ball']);
  const pl = $('pool-lobby-best'); if (pl) pl.textContent = poolLobbyBestText();
}
function updateBowlHomeUI() {
  const spare = bowlOpts.mode === 'spare';
  const team = !spare && bowlOpts.format === 'team';
  const online = team ? bowlOpts.teamNet === 'online' : bowlOpts.opp === 'online';
  const tileKey = spare ? 'spare' : team ? 'team' : 'classic';
  document.querySelectorAll('#bowl-carousel .tile').forEach((t) => t.classList.toggle('selected', t.dataset.bmode === tileKey));
  // v1.5: the 1/2/3/5 games chips moved off the card into an option row in the drawer
  document.querySelectorAll('#bowl-games-seg .seg-btn').forEach((c) => c.classList.toggle('selected', parseInt(c.dataset.games, 10) === bowlOpts.games));
  const gf = $('bowl-games-field'); if (gf) gf.classList.toggle('hidden', spare);
  $('bowl-cta-label').textContent = online ? '방 만들기' : '경기 시작';
  $('bowl-join-code').classList.toggle('hidden', !online);
  $('bowl-opp-field').classList.toggle('hidden', spare || team);
  $('bowl-team-field').classList.toggle('hidden', !team);
  if (team) buildTeamInputs();
  document.querySelectorAll('#bowl-guide-seg .seg-btn').forEach((b) => b.classList.toggle('selected', (b.dataset.guide === 'hard') === !!bowlOpts.hard));
  document.querySelectorAll('#bowl-oil-seg .seg-btn').forEach((b) => b.classList.toggle('selected', b.dataset.oil === (bowlOpts.oil || 'house')));
  const n = bowlOpts.teams * bowlOpts.members;
  const bBadges = (arr) => arr.filter(Boolean).map((b) => `<span class="cond-badge ${b.cls || ''}">${b.icon ? `<svg class="ic"><use href="#${b.icon}"/></svg>` : ''}${esc(b.t)}</span>`).join('');
  $('bowl-cta-note').innerHTML = bBadges([
    team ? { t: `팀 리그 ${bowlOpts.teams}팀 × ${bowlOpts.members}명 = ${n}명`, icon: 'i-users' } : null,
    online ? { t: '온라인 실시간 대전', icon: 'i-link' } : null,
    team ? (online ? null : { t: '한 기기에서 번갈아', icon: 'i-play' }) : (online ? null : spare ? { t: '5단계 스페어 챌린지', icon: 'i-target' } : { t: `${bowlOpts.games}게임`, icon: 'i-ball' }),
    (!online && !spare) ? (bowlOpts.opp === '2p' ? { t: '2인 대결', icon: 'i-users' } : bowlOpts.opp === 'solo' ? { t: '혼자 도전', icon: 'i-play' } : { t: `AI 1:1 대전 · ${bowlOpts.opp === 'ai-easy' ? '쉬움' : bowlOpts.opp === 'ai-hard' ? '어려움' : '보통'}`, icon: 'i-target' }) : null,
    spare ? null : { t: `오일 · ${OIL_LABEL[bowlOpts.oil || 'house']}`, icon: 'i-flag', cls: 'gold' },
    bowlOpts.hard ? { t: '하드 모드 · 가이드 숨김', cls: 'warn' } : { t: '훅 가이드 켜짐', cls: 'on' },
  ]);
  // v1.5: easy description + personal best + per-mode background
  const info = BOWL_INFO[tileKey] || BOWL_INFO.classic;
  const ni = $('bowl-info-name'), di = $('bowl-info-desc'), bi = $('bowl-info-best');
  if (ni) ni.textContent = info.name; if (di) di.textContent = info.desc; if (bi) bi.textContent = bowlBestText(tileKey);
  setSubBg('bowl', BOWL_TILE_BG[tileKey] || BOWL_TILE_BG.classic);
  const bl = $('bowl-lobby-best'); if (bl) bl.textContent = bowlLobbyBestText();
}
function selectSeg(container, btn) {
  container.querySelectorAll('.seg-btn, .tab').forEach((x) => x.classList.remove('selected'));
  btn.classList.add('selected');
}

function wireUI() {
  bindSpinWidget();
  // hub — v1.5: hover/first-tap 2s preview, play → zoom-in transition, resume (이어하기), graphics toggle
  setupHubPreviews();
  $('btn-join').addEventListener('click', () => { app.audio.unlock(); app.audio.play('ui_click'); openJoinModal({}); });
  const rs = $('btn-resume'); if (rs) rs.addEventListener('click', (e) => { e.stopPropagation(); app.audio.play('ui_confirm'); doResume(); });
  document.querySelectorAll('.js-gfx').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); toggleGfx(); }));
  document.querySelectorAll('.js-help').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); app.audio.play('ui_click'); show($('help-modal')); }));
  $('help-close').addEventListener('click', () => { app.audio.play('ui_back'); hide($('help-modal')); });
  $('btn-sound').addEventListener('click', toggleMute);
  // v1.8: the "● N명 접속 중" badges open the live "현재 접속자" modal (hub + both lobbies)
  for (const id of ['presence-hub', 'presence-pool', 'presence-bowl']) {
    const badge = $(id); if (!badge) continue;
    badge.addEventListener('click', (e) => { e.stopPropagation(); try { app.audio.play('ui_click'); } catch (_) {} openPresenceModal(); });
  }
  const pmClose = $('presence-close'); if (pmClose) pmClose.addEventListener('click', () => { try { app.audio.play('ui_back'); } catch (_) {} closePresenceModal(); });
  const pmOk = $('presence-ok'); if (pmOk) pmOk.addEventListener('click', () => { try { app.audio.play('ui_confirm'); } catch (_) {} closePresenceModal(); });
  const pmRefresh = $('presence-refresh'); if (pmRefresh) pmRefresh.addEventListener('click', async () => { try { app.audio.play('ui_select'); } catch (_) {} try { if (presence) await presence.refreshCount(); } catch (_) {} renderPresenceModal(); });
  const pmModal = $('presence-modal'); if (pmModal) pmModal.addEventListener('click', (e) => { if (e.target === pmModal) closePresenceModal(); });
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' && e.key !== 'Esc') return;
    const m = $('presence-modal'); if (m && !m.classList.contains('hidden')) { e.preventDefault(); closePresenceModal(); }
  });
  const nc = $('nick-chip'); if (nc) nc.addEventListener('click', () => { $('nick-input').value = Net.getNick(); show($('nick-modal')); });

  // pool lobby (v1.5): 플레이 → mode select, 스킨 상점(큐대 탭), 친구 멀티, 내 계정
  $('pool-home-back').addEventListener('click', () => { app.audio.play('ui_back'); goHub(); });
  $('pool-home-sound').addEventListener('click', toggleMute);
  $('pool-select-sound').addEventListener('click', toggleMute);
  $('pool-play-btn').addEventListener('click', () => { app.audio.play('ui_confirm'); setSubLayer('pool', 'select'); refreshBestUI(); setTimeout(() => { try { window.syncCarArrows && window.syncCarArrows(); } catch (_) {} }, 60); });
  $('pool-select-back').addEventListener('click', () => { app.audio.play('ui_back'); setSubLayer('pool', 'lobby'); refreshBestUI(); });
  const pmb = $('pool-lobby-multi'); if (pmb) pmb.addEventListener('click', () => { app.audio.play('ui_confirm'); poolOpts.opp = 'online'; updatePoolHomeUI(); setSubLayer('pool', 'select'); });
  document.querySelectorAll('#pool-carousel .tile').forEach((b) => b.addEventListener('click', () => {
    app.audio.play('ui_select');
    poolOpts.mode = b.dataset.mode; poolOpts.target = null; updatePoolHomeUI();
    try { b.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); } catch (_) {}
  }));
  const pa = $('pool-home-account'); if (pa) pa.addEventListener('click', () => { const b = $('btn-account'); if (b) b.click(); });
  document.querySelectorAll('#pool-opponents .seg-btn').forEach((b) => b.addEventListener('click', () => { app.audio.play('ui_select'); selectSeg($('pool-opponents'), b); poolOpts.opp = b.dataset.opp; updatePoolHomeUI(); }));
  document.querySelectorAll('#pool-guide-seg .seg-btn').forEach((b) => b.addEventListener('click', () => { app.audio.play('ui_select'); selectSeg($('pool-guide-seg'), b); poolOpts.hard = b.dataset.guide === 'hard'; updatePoolHomeUI(); }));
  $('pool-menu-start').addEventListener('click', () => {
    app.audio.play('ui_confirm');
    if (poolOpts.opp === 'online') createRoom('pool', poolOpts.mode, 1, {});
    else startPoolLocal(poolOpts.mode, poolOptionsFromUI(poolOpts.mode, poolOpts.opp));
  });
  $('pool-join-code').addEventListener('click', () => { app.audio.play('ui_click'); net.roomStage = 'pool'; openJoinModal({}); });

  // bowl lobby (v1.5): 플레이 → mode select, 스킨 상점(볼링공 탭), 친구 멀티, 내 계정
  $('bowl-home-back').addEventListener('click', () => { app.audio.play('ui_back'); goHub(); });
  $('bowl-home-sound').addEventListener('click', toggleMute);
  $('bowl-select-sound').addEventListener('click', toggleMute);
  $('bowl-play-btn').addEventListener('click', () => { app.audio.play('ui_confirm'); setSubLayer('bowl', 'select'); refreshBestUI(); setTimeout(() => { try { window.syncCarArrows && window.syncCarArrows(); } catch (_) {} }, 60); });
  $('bowl-select-back').addEventListener('click', () => { app.audio.play('ui_back'); setSubLayer('bowl', 'lobby'); refreshBestUI(); });
  const bmb = $('bowl-lobby-multi'); if (bmb) bmb.addEventListener('click', () => { app.audio.play('ui_confirm'); bowlOpts.mode = 'classic'; bowlOpts.format = 'solo'; bowlOpts.opp = 'online'; updateBowlHomeUI(); setSubLayer('bowl', 'select'); });
  document.querySelectorAll('#bowl-carousel .tile').forEach((b) => b.addEventListener('click', (e) => {
    app.audio.play('ui_select');
    const bm = b.dataset.bmode;
    if (bm === 'spare') { bowlOpts.mode = 'spare'; bowlOpts.format = 'solo'; }
    else if (bm === 'team') { bowlOpts.mode = 'classic'; bowlOpts.format = 'team'; }
    else { bowlOpts.mode = 'classic'; bowlOpts.format = 'solo'; }
    updateBowlHomeUI();
    try { b.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); } catch (_) {}
  }));
  document.querySelectorAll('#bowl-games-seg .seg-btn').forEach((c) => c.addEventListener('click', (e) => {
    e.stopPropagation();
    app.audio.play('ui_select');
    bowlOpts.games = parseInt(c.dataset.games, 10) || 1;
    updateBowlHomeUI();
  }));
  document.querySelectorAll('#bowl-opponents .seg-btn').forEach((b) => b.addEventListener('click', () => { app.audio.play('ui_select'); selectSeg($('bowl-opponents'), b); bowlOpts.opp = b.dataset.opp; updateBowlHomeUI(); }));
  document.querySelectorAll('#bowl-guide-seg .seg-btn').forEach((b) => b.addEventListener('click', () => { app.audio.play('ui_select'); bowlOpts.hard = b.dataset.guide === 'hard'; updateBowlHomeUI(); }));
  const ba = $('bowl-home-account'); if (ba) ba.addEventListener('click', () => { const b = $('btn-account'); if (b) b.click(); });
  document.querySelectorAll('#bowl-teams .seg-btn').forEach((b) => b.addEventListener('click', () => { app.audio.play('ui_select'); selectSeg($('bowl-teams'), b); bowlOpts.teams = parseInt(b.dataset.teams, 10) || 3; updateBowlHomeUI(); }));
  document.querySelectorAll('#bowl-members .seg-btn').forEach((b) => b.addEventListener('click', () => { app.audio.play('ui_select'); selectSeg($('bowl-members'), b); bowlOpts.members = parseInt(b.dataset.members, 10) || 3; updateBowlHomeUI(); }));
  document.querySelectorAll('#bowl-team-net .seg-btn').forEach((b) => b.addEventListener('click', () => { app.audio.play('ui_select'); selectSeg($('bowl-team-net'), b); bowlOpts.teamNet = b.dataset.net; updateBowlHomeUI(); }));
  $('bowl-menu-start').addEventListener('click', () => {
    app.audio.play('ui_confirm');
    if (bowlOpts.mode === 'classic' && bowlOpts.format === 'team') {
      const teams = collectTeams();
      if (bowlOpts.teamNet === 'online') createRoom('bowling', 'classic', bowlOpts.games, { teams, gameKind: 'team' });
      else startBowlingLocal('classic', bowlOptionsFromUI('classic', '2p', bowlOpts.games));
    } else if (bowlOpts.opp === 'online' && bowlOpts.mode === 'classic') createRoom('bowling', bowlOpts.mode, bowlOpts.games, {});
    else startBowlingLocal(bowlOpts.mode, bowlOptionsFromUI(bowlOpts.mode, bowlOpts.opp, bowlOpts.games));
  });
  $('bowl-join-code').addEventListener('click', () => { app.audio.play('ui_click'); net.roomStage = 'bowl'; openJoinModal({}); });
  // v1.9: oil pattern condition (house / short / long)
  document.querySelectorAll('#bowl-oil-seg .seg-btn').forEach((b) => b.addEventListener('click', () => { app.audio.play('ui_select'); selectSeg($('bowl-oil-seg'), b); bowlOpts.oil = b.dataset.oil; updateBowlHomeUI(); }));
  // v1.9: mode-select carousels — arrow buttons page the tiles (5th tile never hidden behind a clipped edge)
  const carScroll = (carId, dir) => {
    const c = $(carId); if (!c) return;
    const step = Math.max(140, Math.round(c.clientWidth * 0.46));
    try { if (c.scrollBy) c.scrollBy({ left: dir * step, behavior: 'smooth' }); else c.scrollLeft += dir * step; } catch (_) { c.scrollLeft += dir * step; }
    app.audio.play('ui_select', { volume: 0.4 });
    setTimeout(syncCarArrows, 380);
  };
  window.syncCarArrows = () => {
    for (const [carId, prevId, nextId] of [['pool-carousel', 'pool-car-prev', 'pool-car-next'], ['bowl-carousel', 'bowl-car-prev', 'bowl-car-next']]) {
      const c = $(carId); if (!c) continue;
      const max = c.scrollWidth - c.clientWidth;
      const prev = $(prevId), next = $(nextId);
      if (prev) prev.classList.toggle('dim', max <= 4 || c.scrollLeft <= 2);
      if (next) next.classList.toggle('dim', max <= 4 || c.scrollLeft >= max - 2);
    }
  };
  ['pool-carousel', 'bowl-carousel'].forEach((id) => { const c = $(id); if (c) c.addEventListener('scroll', () => { clearTimeout(c.__t); c.__t = setTimeout(() => { try { window.syncCarArrows(); } catch (_) {} }, 80); }); });
  for (const [id, car, dir] of [['pool-car-prev', 'pool-carousel', -1], ['pool-car-next', 'pool-carousel', 1], ['bowl-car-prev', 'bowl-carousel', -1], ['bowl-car-next', 'bowl-carousel', 1]]) {
    const el = $(id); if (el) el.addEventListener('click', (e) => { e.stopPropagation(); carScroll(car, dir); });
  }
  // v1.9: tap the compact mini score strip → unfold the full 10-frame sheet
  const miniEl = $('bowl-mini');
  if (miniEl) {
    miniEl.addEventListener('click', (e) => { e.stopPropagation(); const w = $('bowl-sheet-wrap'); if (!w) return; app.audio.play('ui_select', { volume: 0.35 }); if (w.classList.contains('open')) bowlSheetFold(); else bowlSheetPeek(4200); });
    miniEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); miniEl.click(); } });
  }
  // v1.9: in-game mini oil heatmap toggle
  const oilBtn = $('bowl-oil-toggle');
  if (oilBtn) oilBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!bowling || !bowling.toggleOilMap) return;
    const on = bowling.toggleOilMap();
    app.audio.play('ui_select', { volume: 0.5 });
    oilBtn.classList.toggle('on', !!on); oilBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    toast(on ? '오일 히트맵 켜짐 — 초록은 오일, 붉은색은 드라이 백엔드' : '오일 히트맵 꺼짐', 1600);
  });

  // room
  $('room-leave').addEventListener('click', () => { app.audio.play('ui_back'); leaveRoomToHub(true); });
  $('room-start').addEventListener('click', () => { app.audio.play('ui_confirm'); hostStartMatch(); });
  $('room-ready').addEventListener('click', () => {
    const players = Net.sortPlayers(net.room && net.room.players);
    const meP = players.find((p) => p.id === net.pid);
    app.audio.play('ui_select');
    Net.setReady(net.code, net.pid, !(meP && meP.ready)).then(() => { net.lastRoomKey = ''; return Net.getRoom(net.code); }).then((r) => { if (r) handleRoom(r); }).catch(() => {});
  });
  $('room-copy').addEventListener('click', async () => {
    const url = `${location.origin}${location.pathname}?room=${net.code}`;
    let ok = false;
    try { await navigator.clipboard.writeText(url); ok = true; } catch (_) {}
    if (!ok) {
      try { const ta = document.createElement('textarea'); ta.value = url; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); ok = document.execCommand('copy'); ta.remove(); } catch (_) {}
    }
    app.audio.play('ui_confirm');
    toast(ok ? `초대 링크 복사됨 · ${url}` : `초대 링크: ${url}`, 3200);
  });

  // join modal
  $('join-submit').addEventListener('click', () => { app.audio.play('ui_confirm'); submitJoin(); });
  $('join-cancel').addEventListener('click', () => { app.audio.play('ui_back'); hide($('join-modal')); });
  $('join-code-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('join-nick').focus(); });
  $('join-nick').addEventListener('keydown', (e) => { if (e.key === 'Enter') submitJoin(); });

  // nickname modal
  $('nick-save').addEventListener('click', () => { Net.setNick($('nick-input').value); updateNickUI(); app.audio.play('ui_confirm'); hide($('nick-modal')); });
  $('nick-cancel').addEventListener('click', () => { app.audio.play('ui_back'); hide($('nick-modal')); });
  $('nick-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('nick-save').click(); });

  // pool HUD (v1.2 official-rule controls)
  document.querySelectorAll('#pool-call-pockets button').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); pool.callPocket(parseInt(b.dataset.pocket, 10)); }));
  $('pool-pushout').addEventListener('click', (e) => { e.stopPropagation(); pool.togglePushOut(); });
  $('pool-guide-btn').addEventListener('click', (e) => { e.stopPropagation(); pool.toggleGuide(); });
  $('pool-back').addEventListener('click', () => { app.audio.play('ui_back'); onGameBack(); });
  $('pool-mute').addEventListener('click', toggleMute);
  $('pool-cam').addEventListener('click', () => { app.audio.play('ui_select'); pool.toggleCamera(); });
  $('pool-power').addEventListener('input', (e) => { pool.setPower(Number(e.target.value) / 100); });
  const shoot = $('pool-shoot');
  shoot.addEventListener('pointerdown', (e) => {
    e.preventDefault(); try { shoot.setPointerCapture(e.pointerId); } catch (_) {}
    app.audio.unlock();
    if (shoot.classList.contains('disabled')) return;
    shoot.classList.add('charging'); pool.beginCharge();
  });
  const endShoot = () => { if (shoot.classList.contains('charging')) { shoot.classList.remove('charging'); pool.endCharge(); } };
  shoot.addEventListener('pointerup', endShoot); shoot.addEventListener('pointercancel', endShoot);
  // v1.4 fine aim micro-buttons (◀ ▶) — one small step per press
  const fineAim = (dir) => {
    if (!pool || pool.state !== 'aim' || pool.rules.isAI() || pool.ballInHand || !pool.myTurn() || pool._camLock) return;
    pool.aim += dir * 0.0045; pool.aimDirty = true; app.audio.play('ui_select', { volume: 0.25 });
  };
  const al = $('pool-aim-left'), ar = $('pool-aim-right');
  if (al) al.addEventListener('click', (e) => { e.stopPropagation(); fineAim(-1); });
  if (ar) ar.addEventListener('click', (e) => { e.stopPropagation(); fineAim(1); });
  attachBowlControls();
  // v1.9: in-game back → confirm modal (계속하기 / 나가기)
  const cs = $('confirm-stay'), cl = $('confirm-leave'), cm = $('confirm-modal');
  if (cs) cs.addEventListener('click', () => { app.audio.play('ui_back'); closeConfirm(); });
  if (cl) cl.addEventListener('click', () => { app.audio.play('ui_back'); closeConfirm(); onGameBack(true); });
  if (cm) cm.addEventListener('click', (e) => { if (e.target === cm) closeConfirm(); });
  // v1.9: PC shortcuts — ←/→ fine aim · Space throw/strike · V camera (pool) / hook guide (bowling)
  window.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || e.isContentEditable) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const confirmOpen = cm && !cm.classList.contains('hidden');
    if (confirmOpen) { if (e.key === 'Escape') { closeConfirm(); } return; }
    const modalOpen = Array.from(document.querySelectorAll('.overlay')).some((m) => !m.classList.contains('hidden'));
    if (modalOpen) return;
    const k = e.key;
    if (screen === 'poolGame' && pool && pool.rules && pool.ready) {
      if (k === 'ArrowLeft') { e.preventDefault(); fineAim(-1); }
      else if (k === 'ArrowRight') { e.preventDefault(); fineAim(1); }
      else if (k === ' ' || k === 'Spacebar') {
        e.preventDefault();
        if (pool.canAct && pool.canAct() && !pool.ballInHand && !pool._camLock) { app.audio.unlock(); pool.shoot(); }
      } else if (k === 'v' || k === 'V') { e.preventDefault(); if (pool.toggleCamera) pool.toggleCamera(); }
    } else if (screen === 'bowlGame' && bowling && bowling.rules && bowling.ready) {
      if (k === 'ArrowLeft' || k === 'ArrowRight') {
        e.preventDefault();
        if (bowling._canThrow && bowling._canThrow()) { const d = (k === 'ArrowLeft' ? -1 : 1) * 0.02; bowling.uiSetAim({ x: clamp(bowling.aim.x + d, -0.40, 0.40) }); app.audio.play('ui_select', { volume: 0.22 }); }
      } else if (k === ' ' || k === 'Spacebar') { e.preventDefault(); onRollButton(); }
      else if (k === 'v' || k === 'V') { e.preventDefault(); if (bowling.toggleGuide) { const on = bowling.toggleGuide(); toast(on ? '훅 가이드 켜짐' : '훅 가이드 숨김', 1300); } }
    }
  });

  // bowling HUD
  $('bowl-back').addEventListener('click', () => { app.audio.play('ui_back'); onGameBack(); });
  $('bowl-mute').addEventListener('click', toggleMute);
  $('bowl-throw').addEventListener('click', onRollButton);

  // game over overlay
  $('ov-again').addEventListener('click', () => {
    app.audio.play('ui_confirm');
    if (onlineNow()) {
      if (!net.isHost) { toast('방장이 다시 시작할 수 있어요'); return; }
      hide($('overlay'));
      hostStartMatch();
      return;
    }
    hide($('overlay'));
    if (!lastGame) return goHub();
    if (lastGame.kind === 'pool') startPoolLocal(lastGame.mode, lastGame.opts);
    else if (lastGame.kind === 'bowling') startBowlingLocal(lastGame.mode, lastGame.opts);
  });
  $('ov-lobby').addEventListener('click', () => {
    app.audio.play('ui_back');
    hide($('overlay'));
    if (net.code) leaveRoomToHub(true); else goHub();
  });

  app.onFrame = (dt) => {
    if (screen === 'poolGame' && net.code) aimSyncTick();
  };
  app.onPoolFx = (e) => {
    if (!e) return;
    if (e.type === 'pocket') {
      const txt = e.id === 8 ? '8번 포켓!' : (e.kind === 'side' ? '사이드 포켓!' : '포켓!');
      fxPop('pool-fx', txt, e.id === 8 ? 'ivory' : '');
    }
  };
  app.onBowlFx = (kind) => {
    if (kind === 'foul') return;
    const heading = kind === 'turkey' ? '터키!' : kind === 'double' ? '더블!' : kind === 'spare' ? '스페어!' : kind === 'clean' ? '클린 게임!' : kind === 'beer' ? '비어 프레임!' : '스트라이크!';
    fxPop('bowl-fx', heading, 'ivory');
    const coins = kind === 'spare' ? 3 : 5;
    fxCoin('bowl-fx', coins);
  };
  const un = () => { app.audio.unlock(); app.audio.resume(); };
  window.addEventListener('pointerdown', un, { passive: true });
  updatePoolHomeUI(); updateBowlHomeUI();
}

function setupHubPreviews() {
  // v1.6: the hub panels are high-resolution posters with a slow CSS zoom/pan motion (no low-res video)
  const hub = $('home-hub'); if (!hub) return;
  const hoverFine = !!(window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches);
  const touchMode = !hoverFine;
  hub.classList.toggle('touch-mode', touchMode);
  const panels = [
    { el: $('btn-pool'), play: $('btn-pool-play'), kind: 'pool' },
    { el: $('btn-bowl'), play: $('btn-bowl-play'), kind: 'bowl' },
  ];
  const showPreview = (p, on) => { if (!p.el) return; p.el.classList.toggle('previewing', !!on); };
  const enter = (p) => {
    app.audio.unlock(); app.audio.play('ui_click'); showPreview(p, false);
    hubZoom(p.kind, () => (p.kind === 'pool' ? goPoolHome() : goBowlHome()));
  };
  for (const p of panels) {
    if (!p.el) continue;
    let hoverTimer = 0;
    p.el.addEventListener('pointerenter', (e) => {
      if (touchMode || (e.pointerType && e.pointerType !== 'mouse')) return;
      clearTimeout(hoverTimer); hoverTimer = setTimeout(() => showPreview(p, true), 120);
    });
    p.el.addEventListener('pointerleave', () => { if (touchMode) return; clearTimeout(hoverTimer); showPreview(p, false); });
    p.el.addEventListener('focus', () => { if (!touchMode) showPreview(p, true); });
    p.el.addEventListener('blur', () => { if (!touchMode) showPreview(p, false); });
    p.el.addEventListener('click', (e) => {
      if (e.target.closest('.sp-cta')) return;
      app.audio.unlock();
      if (touchMode && !p.el.classList.contains('previewing')) { app.audio.play('ui_select'); showPreview(p, true); return; }
      enter(p);
    });
    p.el.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.target.closest('.sp-cta')) return;
      e.preventDefault(); enter(p);
    });
    if (p.play) p.play.addEventListener('click', (e) => { e.stopPropagation(); enter(p); });
  }
}

function onlineNow() { return !!(lastGame && String(lastGame.kind).endsWith('Online')); }

let confirmTimer = 0;
function closeConfirm() { const m = $('confirm-modal'); if (m) m.classList.add('hidden'); clearTimeout(confirmTimer); }
/** v1.9 — leaving mid-game asks first: 계속하기 / 나가기 (the result overlay / lobby never asks). */
function onGameBack(force = false) {
  const inGame = (screen === 'poolGame' || screen === 'bowlGame');
  const over = $('overlay') && !$('overlay').classList.contains('hidden');
  if (inGame && !force && !over) {
    const m = $('confirm-modal');
    if (m) {
      const sub = $('confirm-sub');
      if (sub) sub.textContent = screen === 'poolGame' ? '지금 나가면 이번 당구 경기 기록은 저장되지 않습니다.' : '지금 나가면 이번 볼링 경기 기록은 저장되지 않습니다.';
      show(m);
      return;
    }
  }
  closeConfirm();
  if (net.code && (screen === 'poolGame' || screen === 'bowlGame')) {
    if (net.isHost || true) { leaveRoomToHub(true); return; }
  }
  if (screen === 'poolGame') goPoolHome(); else if (screen === 'bowlGame') goBowlHome(); else goHub();
}

let aimTimerId = 0;
function aimSyncTick() {
  if (!net.code || !pool || !pool.multi || !pool.rules) return;
  if (pool.rules.turn !== net.slot || pool.state !== 'aim' || pool.ballInHand) return;
  const now = performance.now();
  if (now - aimTimerId < 105) return;
  aimTimerId = now;
  const d = { a: +pool.aim.toFixed(4), p: +pool.power.toFixed(3), s: +pool.spin.side.toFixed(3), v: +pool.spin.vert.toFixed(3), t: Date.now() };
  const key = `${d.a}|${d.p}|${d.s}|${d.v}`;
  if (key === net.lastAimKey) return;
  net.lastAimKey = key;
  Net.putAim(net.code, net.pid, d).catch(() => {});
}

/* ---------------- v1.4 FX popups ---------------- */
function fxPop(containerId, text, cls) {
  const c = $(containerId); if (!c) return;
  const el = document.createElement('div'); el.className = 'fx-pop' + (cls ? ' ' + cls : ''); el.textContent = text;
  c.appendChild(el); setTimeout(() => { try { el.remove(); } catch (_) {} }, 1250);
}
function fxCoin(containerId, coins) {
  const c = $(containerId); if (!c) return;
  const el = document.createElement('div'); el.className = 'fx-coin';
  el.innerHTML = `<svg class="ic"><use href="#i-coin"/></svg><span>+${coins} 코인</span>`;
  c.appendChild(el); setTimeout(() => { try { el.remove(); } catch (_) {} }, 2100);
}
/** Mirror the hub's coin chip + account label into the two sub-home bars. */
function syncSubBars() {
  const coin = ($('coin-val') && $('coin-val').textContent) || '0';
  const lbl = ($('btn-account-label') && $('btn-account-label').textContent) || '로그인';
  const signed = !!($('btn-account') && $('btn-account').classList.contains('signed'));
  for (const id of ['pool-coin-val', 'bowl-coin-val', 'pool-coin-val-sel', 'bowl-coin-val-sel']) { const el = $(id); if (el) el.textContent = coin; }
  for (const id of ['pool-account-label', 'bowl-account-label']) { const el = $(id); if (el) el.textContent = signed ? lbl : '로그인'; }
  for (const id of ['pool-home-account', 'bowl-home-account']) { const el = $(id); if (el) el.classList.toggle('signed', signed); }
}

function applySoundUI() {
  // v1.9: the same label everywhere — 소리 켜짐 / 소리 꺼짐 (with the muted icon)
  const lbl = muted ? '소리 꺼짐' : '소리 켜짐';
  document.querySelectorAll('.js-sound-label, #btn-sound-label').forEach((el) => { el.textContent = lbl; });
  const use = muted ? '#i-mute' : '#i-sound';
  for (const id of ['btn-sound', 'pool-home-sound', 'bowl-home-sound', 'pool-select-sound', 'bowl-select-sound', 'pool-mute', 'bowl-mute']) {
    const el = $(id); if (!el) continue;
    const u = el.querySelector('use'); if (u) u.setAttribute('href', use);
    el.setAttribute('aria-pressed', muted ? 'false' : 'true');
    el.setAttribute('aria-label', muted ? '소리 켜기' : '소리 끄기');
  }
}
function toggleMute() {
  muted = !muted; app.audio.unlock(); app.audio.setMuted(muted);
  // v1.8: the one "소리/진동" setting governs both SFX and mobile haptics (muted → no vibration)
  try { setHapticsEnabled(!muted); if (app.audio.setHaptics) app.audio.setHaptics(!muted); } catch (_) {}
  try { localStorage.setItem(SOUND_KEY, muted ? 'off' : 'on'); } catch (_) {}
  applySoundUI();
}

boot().catch((e) => {
  console.error('boot failed', e);
  try { loadingCtl.show('불러오기 실패'); loadingCtl.set(0, 'LOAD ERROR: ' + (e && e.message ? e.message : e)); } catch (_) {}
});
