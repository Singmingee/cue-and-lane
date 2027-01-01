/*
 * CUE & LANE — app shell: renderer, shared environment/textures, lobby & menus, HUD wiring.
 */
import * as THREE from 'three';
import { HDRLoader } from '../vendor/jsm/loaders/HDRLoader.js';
import { AudioManager } from './audio.js';
import { CRT } from './crt.js';
import { PoolGame } from './pool-scene.js';
import { BowlingGame } from './bowling-scene.js';

const $ = (id) => document.getElementById(id);
const show = (el) => el.classList.remove('hidden');
const hide = (el) => el.classList.add('hidden');

const app = {
  renderer: null, envMap: null, textures: {}, audio: new AudioManager(), crt: new CRT(),
  width: innerWidth, height: innerHeight,
  onHud: null, onBanner: null, onGameOver: null,
};
window.__app = app; // for QA probes

let canvas, pool, bowling, rapierMod = null;
let active = null; // 'pool' | 'bowling' | null
let poolOpts = { mode: '8ball', opp: 'ai-medium' };
let bowlOpts = { mode: 'classic', opp: 'ai-medium' };
let lastGame = null; // {kind, opts}
let muted = false;
let bannerTimers = { pool: 0, bowl: 0 };
let poolHudState = {};

/* ------------------------------ boot ------------------------------ */
async function boot() {
  canvas = $('stage-canvas');
  canvas.style.display = 'none';
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  app.renderer = renderer;

  // environment (real billiard hall HDRI, CC0 Poly Haven) + procedural reflections target
  const hdr = await new HDRLoader().loadAsync('assets/hdr/billiard_hall_1k.hdr');
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  app.envMap = pmrem.fromEquirectangular(hdr).texture;
  app.hdrTexture = hdr;

  const tl = new THREE.TextureLoader();
  const loadTex = async (name, url, srgb) => { const t = await tl.loadAsync(url); t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); app.textures[name] = t; return t; };
  await Promise.all([
    loadTex('felt', 'assets/tex/felt_color.jpg', true),
    loadTex('feltN', 'assets/tex/felt_normal.jpg', false),
    loadTex('wood', 'assets/tex/wood_color.jpg', true),
    loadTex('woodN', 'assets/tex/wood_normal.jpg', false),
    loadTex('floor', 'assets/tex/floor_color.jpg', true),
    loadTex('floorN', 'assets/tex/floor_normal.jpg', false),
  ]);

  await app.crt.init();
  app.crt.onSound = (key) => { /* handled by scene via CRT_SOUNDS; nothing extra */ };

  pool = new PoolGame(app);
  await pool.init();
  app.pool = pool;
  bowling = new BowlingGame(app);
  app.bowling = bowling;

  wireUI();
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', () => setTimeout(onResize, 250));
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  onResize();
  let last = performance.now();
  const loop = (now) => {
    requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (app.crt) app.crt.update(dt);
    if (!active) return;
    const g = active === 'pool' ? pool : bowling;
    g.update(dt);
    renderer.render(g.scene, g.camera);
  };
  requestAnimationFrame(loop);
  const ld = $('loading'); ld.classList.add('gone'); setTimeout(() => ld.remove(), 400);
}

function onResize() {
  const w = innerWidth, h = innerHeight;
  app.width = w; app.height = h;
  app.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  app.renderer.setSize(w, h, false);
  if (pool) pool.resize(w, h);
  if (bowling) bowling.resize(w, h);
}

/* ------------------------------ screens ------------------------------ */
function showLobby() {
  if (active) { (active === 'pool' ? pool : bowling).stop(); active = null; }
  app.audio.stopAllLoops();
  app.crt.stop();
  hide($('screen-pool')); hide($('screen-bowling')); hide($('overlay')); hide($('pool-menu')); hide($('bowl-menu'));
  canvas.style.display = 'none';
  show($('lobby'));
}
function showPoolMenu() { hide($('lobby')); show($('pool-menu')); }
function showBowlMenu() { hide($('lobby')); show($('bowl-menu')); updateBowlMenuUI(); }

function poolOptsFromUI(mode, opp) {
  if (opp === '2p') return { mode, players: 2 };
  if (opp === 'solo') return { mode, players: 1, solo: true };
  return { mode, players: 1, aiLevel: opp.replace('ai-', '') };
}
function bowlOptsFromUI(mode, opp) {
  if (mode === 'spare') return { players: 1, solo: true };
  if (opp === '2p') return { players: 2 };
  if (opp === 'solo') return { players: 1, solo: true };
  return { players: 1, aiLevel: opp.replace('ai-', '') };
}

async function startPool(mode, opts) {
  app.audio.unlock();
  hide($('lobby')); hide($('pool-menu')); hide($('bowl-menu')); hide($('overlay')); hide($('screen-bowling'));
  show($('screen-pool'));
  canvas.style.display = 'block';
  active = 'pool';
  lastGame = { kind: 'pool', mode, opts };
  app.onHud = poolHud; app.onBanner = (msg, dur) => banner('pool', msg, dur); app.onGameOver = onGameOver;
  onResize();
  pool.attachInput(canvas);
  pool.start(mode, opts);
  app.audio.startLoop('amb_pool', { gain: 0.22 });
  requestAnimationFrame(() => pool.resize(innerWidth, innerHeight, app.renderer.getPixelRatio()));
}

async function startBowling(mode, opts) {
  app.audio.unlock();
  const ld = $('loading'); if (ld) { show(ld); $('loading-text').textContent = '볼링장 준비 중…'; }
  hide($('lobby')); hide($('pool-menu')); hide($('bowl-menu')); hide($('overlay')); hide($('screen-pool'));
  if (!rapierMod) {
    rapierMod = (await import('../vendor/rapier.mjs')).default;
    await rapierMod.init();
  }
  if (!bowling.ready) await bowling.init(rapierMod);
  show($('screen-bowling'));
  canvas.style.display = 'block';
  active = 'bowling';
  lastGame = { kind: 'bowling', mode, opts };
  app.onHud = bowlHud; app.onBanner = (msg, dur) => banner('bowl', msg, dur); app.onGameOver = onGameOver;
  onResize();
  bowling.attachInput(canvas);
  bowling.start(mode, opts);
  if (ld) { ld.classList.add('gone'); setTimeout(() => ld.remove(), 350); }
}

function onGameOver(info) {
  show($('overlay'));
  $('ov-emoji').textContent = info.winner === 0 ? '🏆' : info.winner === 1 ? '🤖' : '🎳';
  const title = info.mode === 'spare' ? '스페어 챌린지 완료!' : (info.winner === 0 ? '승리!' : info.winner === 1 ? 'AI 승리!' : '무승부!');
  $('ov-title').textContent = title;
  $('ov-sub').textContent = info.message || '';
  app.audio.play(info.winner === 0 ? 'ann_victory' : 'ann_game_over', { volume: 0.8 });
  if (lastGame && lastGame.kind === 'bowling') {
    const st = active === 'bowling' ? bowling : null;
  }
}

/* ------------------------------ banners ------------------------------ */
function banner(which, msg, dur = 2) {
  const el = $(which === 'pool' ? 'pool-msg' : 'bowl-msg');
  if (!el) return;
  el.textContent = msg; el.classList.add('show');
  clearTimeout(bannerTimers[which]);
  if (dur > 0) bannerTimers[which] = setTimeout(() => el.classList.remove('show'), dur * 1000);
  if (which === 'bowl') {
    // also mirror message to CRT + monitor
    if (bowling) { bowling.hudMessage = msg; bowling._drawCRT && bowling._drawCRT(); bowling._drawMonitor && bowling._drawMonitor(); }
  }
}

/* ------------------------------ pool HUD ------------------------------ */
const POOL_HINT_DEFAULT = '화면 드래그 = 조준 · 탭 = 조준점 · 두 손가락/우클릭 드래그 = 시점 회전';
function poolHud(h) {
  if (!h) return;
  if (h.mode) poolHudState = { ...poolHudState, ...h }; else Object.assign(poolHudState, h);
  const s = poolHudState;
  if (s.modeName) $('pool-mode-name').textContent = `${(s.mode === '8ball' || s.mode === '9ball' || s.mode === 'practice') ? '🎱' : '🔵'} ${s.modeName}`;
  if (s.players) {
    $('pool-players').innerHTML = s.players.map((n, i) => `<span class="pl${i === s.turn ? ' active' : ''}">${n}${s.scores && s.scores[i] && s.scores[i].length ? ' · ' + s.scores[i] : ''}</span>`).join('');
  }
  if (s.turnName !== undefined) $('pool-turn').textContent = `${s.isAI ? '🤖 ' : '▶ '}${s.turnName}${s.extra ? ' — ' + s.extra : ''}`;
  if (s.power !== undefined) {
    const pct = Math.round(s.power * 100);
    const slider = $('pool-power');
    if (document.activeElement !== slider) slider.value = pct;
    $('pool-power-val').textContent = pct + '%';
  }
  if (s.spin) drawSpinWidget(s.spin.side, s.spin.vert);
  $('pool-hint').textContent = s.ballInHand ? '🎯 큐볼을 놓을 위치를 탭하세요!' : (s.isAI ? '🤖 AI가 슛을 준비 중…' : POOL_HINT_DEFAULT);
}

function drawSpinWidget(side, vert) {
  const cv = $('pool-spin'); const ctx = cv.getContext('2d'); const W = cv.width, H = cv.height, cx = W / 2, cy = H / 2, R = W * 0.4;
  ctx.clearRect(0, 0, W, H);
  // ball
  const g = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.3, R * 0.1, cx, cy, R);
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.75, '#ece6d6'); g.addColorStop(1, '#b9b19e');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.stroke();
  ctx.strokeStyle = 'rgba(0,0,0,0.18)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(cx, cy, R * 0.5, 0, Math.PI * 2); ctx.stroke();
  // dot
  const dx = cx + (side / 0.5) * R * 0.62, dy = cy - (vert / 0.5) * R * 0.62;
  ctx.fillStyle = '#e03a2f'; ctx.beginPath(); ctx.arc(dx, dy, R * 0.16, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.stroke();
}
function bindSpinWidget() {
  const cv = $('pool-spin');
  let dragging = false;
  const setFromEvent = (e) => {
    const r = cv.getBoundingClientRect();
    const nx = ((e.clientX - r.left) / r.width) * 2 - 1, ny = ((e.clientY - r.top) / r.height) * 2 - 1;
    const side = Math.max(-1, Math.min(1, nx / 0.62)) * 0.5;
    const vert = Math.max(-1, Math.min(1, -ny / 0.62)) * 0.5;
    pool.setSpin(side, vert);
  };
  cv.addEventListener('pointerdown', (e) => { dragging = true; cv.setPointerCapture(e.pointerId); setFromEvent(e); e.stopPropagation(); });
  cv.addEventListener('pointermove', (e) => { if (dragging) { setFromEvent(e); } });
  const up = () => { dragging = false; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
}

/* ------------------------------ bowling HUD ------------------------------ */
let bowlSyncing = false;
function bowlHud(h) {
  if (!h) return;
  bowlSyncing = true;
  $('bowl-x').value = Math.round((h.x ?? 0) * 100);
  $('bowl-power').value = Math.round((h.power ?? 0.78) * 100);
  $('bowl-angle').value = Math.round((h.angle ?? 0) * 10);
  $('bowl-spin').value = Math.round((h.spin ?? 0.2) * 100);
  bowlSyncing = false;
  const dis = h.isAI || h.state !== 'aim';
  document.querySelectorAll('.bowl-sliders input, #bowl-throw').forEach((el) => { el.disabled = dis; el.style.opacity = dis ? 0.45 : 1; });
  $('bowl-hint').textContent = h.isAI ? '🤖 AI 투구 중…' : (h.state === 'aim' ? '화면 위로 스와이프 = 투구 · 좌우 드래그 = 위치 이동' : '');
}

/* ------------------------------ wiring ------------------------------ */
function updateBowlMenuUI() {
  const isSpare = bowlOpts.mode === 'spare';
  $('bowl-opp-label').style.display = isSpare ? 'none' : '';
  $('bowl-opponents').style.display = isSpare ? 'none' : '';
}
function wireUI() {
  bindSpinWidget();
  // lobby
  $('btn-pool').addEventListener('click', () => { app.audio.unlock(); app.audio.play('ui_click'); showPoolMenu(); });
  $('btn-bowl').addEventListener('click', () => { app.audio.unlock(); app.audio.play('ui_click'); showBowlMenu(); });
  $('btn-help').addEventListener('click', () => { app.audio.play('ui_click'); show($('help-modal')); });
  $('help-close').addEventListener('click', () => { app.audio.play('ui_back'); hide($('help-modal')); });
  $('btn-mute').addEventListener('click', toggleMute);
  // pool menu
  $('pool-menu-back').addEventListener('click', () => { app.audio.play('ui_back'); hide($('pool-menu')); show($('lobby')); });
  document.querySelectorAll('#pool-modes .opt-btn').forEach((b) => b.addEventListener('click', () => {
    app.audio.play('ui_select'); document.querySelectorAll('#pool-modes .opt-btn').forEach((x) => x.classList.remove('selected')); b.classList.add('selected'); poolOpts.mode = b.dataset.mode;
    // practice/solo friendly: for practice no opponent needed but keep choice
  }));
  document.querySelectorAll('#pool-opponents .opt-btn').forEach((b) => b.addEventListener('click', () => {
    app.audio.play('ui_select'); document.querySelectorAll('#pool-opponents .opt-btn').forEach((x) => x.classList.remove('selected')); b.classList.add('selected'); poolOpts.opp = b.dataset.opp;
  }));
  $('pool-menu-start').addEventListener('click', () => { app.audio.play('ui_confirm'); startPool(poolOpts.mode, poolOptsFromUI(poolOpts.mode, poolOpts.opp)); });
  // bowl menu
  $('bowl-menu-back').addEventListener('click', () => { app.audio.play('ui_back'); hide($('bowl-menu')); show($('lobby')); });
  document.querySelectorAll('#bowl-modes .opt-btn').forEach((b) => b.addEventListener('click', () => {
    app.audio.play('ui_select'); document.querySelectorAll('#bowl-modes .opt-btn').forEach((x) => x.classList.remove('selected')); b.classList.add('selected'); bowlOpts.mode = b.dataset.mode; updateBowlMenuUI();
  }));
  document.querySelectorAll('#bowl-opponents .opt-btn').forEach((b) => b.addEventListener('click', () => {
    app.audio.play('ui_select'); document.querySelectorAll('#bowl-opponents .opt-btn').forEach((x) => x.classList.remove('selected')); b.classList.add('selected'); bowlOpts.opp = b.dataset.opp;
  }));
  $('bowl-menu-start').addEventListener('click', () => { app.audio.play('ui_confirm'); startBowling(bowlOpts.mode, bowlOptsFromUI(bowlOpts.mode, bowlOpts.opp)); });
  // pool HUD
  $('pool-back').addEventListener('click', () => { app.audio.play('ui_back'); showLobby(); });
  $('pool-mute').addEventListener('click', toggleMute);
  $('pool-cam').addEventListener('click', () => { app.audio.play('ui_select'); pool.toggleCamera(); });
  $('pool-power').addEventListener('input', (e) => { pool.setPower(Number(e.target.value) / 100); });
  const shoot = $('pool-shoot');
  shoot.addEventListener('pointerdown', (e) => { e.preventDefault(); shoot.setPointerCapture(e.pointerId); app.audio.unlock(); shoot.classList.add('charging'); pool.beginCharge(); });
  const endShoot = (e) => { if (shoot.classList.contains('charging')) { shoot.classList.remove('charging'); pool.endCharge(); } };
  shoot.addEventListener('pointerup', endShoot); shoot.addEventListener('pointercancel', endShoot);
  // bowling HUD
  $('bowl-back').addEventListener('click', () => { app.audio.play('ui_back'); showLobby(); });
  $('bowl-mute').addEventListener('click', toggleMute);
  const bindSlider = (id, fn) => $(id).addEventListener('input', (e) => { if (bowlSyncing) return; fn(Number(e.target.value)); });
  bindSlider('bowl-x', (v) => bowling.uiSetAim({ x: v / 100 }));
  bindSlider('bowl-power', (v) => bowling.uiSetAim({ power: v / 100 }));
  bindSlider('bowl-angle', (v) => bowling.uiSetAim({ angle: v / 10 }));
  bindSlider('bowl-spin', (v) => bowling.uiSetAim({ spin: v / 100 }));
  $('bowl-throw').addEventListener('click', () => { app.audio.unlock(); bowling.uiThrow(); });
  // overlay
  $('ov-again').addEventListener('click', () => {
    app.audio.play('ui_confirm'); hide($('overlay'));
    if (!lastGame) return showLobby();
    if (lastGame.kind === 'pool') startPool(lastGame.mode, lastGame.opts); else startBowling(lastGame.mode, lastGame.opts);
  });
  $('ov-lobby').addEventListener('click', () => { app.audio.play('ui_back'); hide($('overlay')); showLobby(); });
  // first gesture unlock
  const un = () => { app.audio.unlock(); app.audio.resume(); };
  window.addEventListener('pointerdown', un, { once: false, passive: true });
}

function toggleMute() {
  muted = !muted; app.audio.unlock(); app.audio.setMuted(muted);
  const icon = muted ? '🔇' : '🔊';
  ['btn-mute', 'pool-mute', 'bowl-mute'].forEach((id) => { const el = $(id); if (el) el.textContent = id === 'btn-mute' ? (muted ? '🔇 음소거됨' : '🔊 소리 켜짐') : icon; });
}

boot().catch((e) => {
  console.error('boot failed', e);
  const l = $('loading-text'); if (l) l.textContent = '로딩 오류: ' + (e && e.message ? e.message : e);
});
