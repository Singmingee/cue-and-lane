/*
 * CUE & LANE v1.1 — app shell: single-renderer 3D stage router (hub / pool / bowling),
 * redesign UI wiring, in-game HUD, online rooms over Firebase RTDB, toasts.
 */
import * as THREE from 'three';
import { HDRLoader } from '../vendor/jsm/loaders/HDRLoader.js';
import { AudioManager } from './audio.js';
import { CRT } from './crt.js';
import { PoolGame } from './pool-scene.js';
import { BowlingGame } from './bowling-scene.js';
import { HubStage } from './hub.js';
import { POOL_MODES } from './pool-rules.js';
import * as Net from './net.js';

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
let stage = 'hub';            // which 3D stage is rendered: 'hub' | 'pool' | 'bowl'
let screen = 'hub';           // ui screen: hub | poolHome | bowlHome | room | poolGame | bowlGame
let poolOpts = { mode: '8ball', opp: 'ai-medium' };
let bowlOpts = { mode: 'classic', opp: 'ai-medium', games: 1 };
let lastGame = null;
let muted = false;
let bannerTimers = { pool: 0, bowl: 0 };
let poolHudState = {};
let bowlHudState = {};

const net = {
  code: null, pid: Net.getPid(), slot: -1, client: null, isHost: false,
  room: null, roomStage: 'hub', startSeq: 0,
  lastShotSeq: 0, lastBowlSeq: 0, appliedPoolSeq: 0, appliedBowlSeq: 0, curShotSeq: 0,
  hbTimer: 0, aimTimer: 0, lastAimKey: '', lastRoomKey: '', startAt: 0,
};

const SCREEN_IDS = { hub: 'home-hub', poolHome: 'home-pool', bowlHome: 'home-bowl', room: 'screen-room', poolGame: 'screen-pool', bowlGame: 'screen-bowling' };

/* ------------------------------ boot ------------------------------ */
async function boot() {
  canvas = $('stage-canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  app.renderer = renderer;

  $('loading-text').textContent = 'ENVIRONMENT';
  const hdr = await new HDRLoader().loadAsync('assets/hdr/billiard_hall_1k.hdr');
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  app.envMap = pmrem.fromEquirectangular(hdr).texture;
  app.hdrTexture = hdr;

  const tl = new THREE.TextureLoader();
  const loadTex = async (name, url, srgb) => { const t = await tl.loadAsync(url); t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); app.textures[name] = t; return t; };
  await Promise.all([
    loadTex('felt', 'assets/tex/felt_color.jpg', true), loadTex('feltN', 'assets/tex/felt_normal.jpg', false),
    loadTex('wood', 'assets/tex/wood_color.jpg', true), loadTex('woodN', 'assets/tex/wood_normal.jpg', false),
    loadTex('floor', 'assets/tex/floor_color.jpg', true), loadTex('floorN', 'assets/tex/floor_normal.jpg', false),
  ]);
  await app.crt.init();

  $('loading-text').textContent = 'TABLES';
  pool = new PoolGame(app); await pool.init(); app.pool = pool;
  $('loading-text').textContent = 'BOWLING ALLEY';
  bowling = new BowlingGame(app); await bowling.init(null); app.bowling = bowling;   // Rapier loads on the first bowling game
  $('loading-text').textContent = 'STAGE';
  hub = new HubStage(app); hub.init(); app.hub = hub;

  pool.enterHome();
  bowling.enterHome();
  wireUI();
  buildRuler();
  updateNickUI();
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', () => setTimeout(onResize, 250));
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  window.addEventListener('pagehide', () => { if (net.code) { try { Net.fb.delKeepalive(`${Net.ROOT}/${net.code}/players/${net.pid}`); } catch (_) {} } });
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
  const ld = $('loading'); if (ld) { ld.classList.add('gone'); setTimeout(() => ld.remove(), 420); }
  // ?room=CODE → invite popup
  const q = new URLSearchParams(location.search).get('room');
  if (q) openJoinModal({ code: Net.normalizeCode(q), kicker: 'INVITED', title: '초대받은 방에 참가' });
}

function tick(dt) {
  if (window.__qaPause) return;
  if (app.crt) app.crt.update(dt);
  if (app.onFrame) { try { app.onFrame(dt); } catch (e) { console.warn(e); } }
  if (!app.renderer || !hub) return;
  if (stage === 'hub') { hub.update(dt); app.renderer.render(hub.scene, hub.camera); }
  else if (stage === 'pool') { pool.update(dt); app.renderer.render(pool.scene, pool.camera); }
  else if (stage === 'bowl') { bowling.update(dt); app.renderer.render(bowling.scene, bowling.camera); }
}

// QA helper: render the active stage immediately (used by the screenshot grabber)
// QA helper: advance the active stage deterministically (no rendering) — lets tests run rolls/settle fast
window.__qaAdvance = (sec) => {
  const n = Math.min(2400, Math.max(1, Math.round((sec || 0) * 60)));
  for (let i = 0; i < n; i++) {
    if (app.crt) app.crt.update(1 / 60);
    if (app.onFrame) { try { app.onFrame(1 / 60); } catch (_) {} }
    if (stage === 'pool') pool.update(1 / 60);
    else if (stage === 'bowl') bowling.update(1 / 60);
    else if (stage === 'hub') hub.update(1 / 60);
  }
};

window.__qaRender = () => {
  if (!app.renderer || !hub) return;
  if (stage === 'hub') { hub.update(0); app.renderer.render(hub.scene, hub.camera); }
  else if (stage === 'pool') { app.renderer.render(pool.scene, pool.camera); }
  else if (stage === 'bowl') { app.renderer.render(bowling.scene, bowling.camera); }
};

function onResize() {
  const w = innerWidth, h = innerHeight;
  app.width = w; app.height = h;
  app.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  app.renderer.setSize(w, h, false);
  if (hub) hub.resize(w, h);
  if (pool) pool.resize(w, h);
  if (bowling) bowling.resize(w, h);
}

/* ------------------------------ screens ------------------------------ */
function applyScreenVisibility() {
  for (const k in SCREEN_IDS) { const el = $(SCREEN_IDS[k]); if (el) el.classList.toggle('hidden', k !== screen); }
  if (screen === 'hub') stage = 'hub';
  else if (screen === 'poolHome' || screen === 'poolGame') stage = 'pool';
  else if (screen === 'bowlHome' || screen === 'bowlGame') stage = 'bowl';
  else if (screen === 'room') stage = net.roomStage || 'hub';
}
function showScreen(name) { screen = name; applyScreenVisibility(); }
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
  resetGauge();
}

function goHub() {
  fadeSwap(() => {
    if (screen === 'poolGame') pool.stop();
    if (screen === 'bowlGame') bowling.stop();
    cleanGameFx();
    pool.enterHome(); bowling.enterHome();
    showScreen('hub');
  });
}
function goPoolHome() {
  fadeSwap(() => {
    if (screen === 'poolGame') pool.stop();
    cleanGameFx();
    pool.enterHome();
    showScreen('poolHome');
  });
}
function goBowlHome() {
  fadeSwap(() => {
    if (screen === 'bowlGame') bowling.stop();
    cleanGameFx();
    bowling.enterHome();
    showScreen('bowlHome');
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
  if (opp === '2p') return { mode, players: 2 };
  if (opp === 'solo') return { mode, players: 1, solo: true };
  return { mode, players: 1, aiLevel: opp.replace('ai-', '') };
}
function bowlOptionsFromUI(mode, opp, games) {
  if (mode === 'spare') return { players: 1, solo: true };
  if (opp === '2p') return { players: 2, games };
  if (opp === 'solo') return { players: 1, solo: true, games };
  return { players: 2, aiLevel: opp.replace('ai-', ''), names: ['플레이어', 'AI'], games };
}

function startPoolLocal(mode, opts) {
  app.audio.unlock();
  cleanGameFx();
  showScreen('poolGame');
  lastGame = { kind: 'pool', mode, opts };
  app.onHud = poolHud; app.onBanner = (m, d) => banner('pool', m, d); app.onGameOver = onGameOver;
  onResize();
  pool.attachInput(canvas);
  pool.onShot = null; pool.onShotEnd = null;
  pool.start(mode, opts);
  requestAnimationFrame(() => pool.resize(innerWidth, innerHeight));
}

async function ensureRapier() {
  if (!rapierMod) {
    const ld = $('loading');
    if (ld) { show(ld); ld.classList.remove('gone'); $('loading-text').textContent = 'LANE'; }
    rapierMod = (await import('../vendor/rapier.mjs')).default;
    await rapierMod.init();
    bowling.setRapier(rapierMod);
    if (ld) { ld.classList.add('gone'); setTimeout(() => ld.remove(), 380); }
  }
}

async function startBowlingLocal(mode, opts) {
  app.audio.unlock();
  await ensureRapier();
  cleanGameFx();
  showScreen('bowlGame');
  lastGame = { kind: 'bowling', mode, opts };
  app.onHud = bowlHud; app.onBanner = (m, d) => banner('bowl', m, d); app.onGameOver = onGameOver;
  onResize();
  bowling.attachInput(canvas);
  bowling.onShot = null; bowling.onShotEnd = null;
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

async function createRoom(game, mode, games) {
  app.audio.unlock();
  const nick = Net.getNick();
  toast('방을 만드는 중…', 1500);
  try {
    const info = await Net.createRoom({ name: nick, game, mode, games, maxPlayers: game === 'pool' ? 2 : 4 });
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
  if (screen === 'poolGame') pool.stop();
  if (screen === 'bowlGame') bowling.stop();
  cleanGameFx();
  pool.enterHome(); bowling.enterHome();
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
    startPoolOnline(cfg.mode, names, net.slot, st.init);
  } else {
    await startBowlingOnline(cfg.mode, names, net.slot, cfg.games || 1);
  }
}

function startPoolOnline(mode, names, slot, init) {
  app.audio.unlock();
  cleanGameFx();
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

async function startBowlingOnline(mode, names, slot, games) {
  app.audio.unlock();
  await ensureRapier();
  cleanGameFx();
  showScreen('bowlGame');
  app.onHud = bowlHud; app.onBanner = (m, d) => banner('bowl', m, d); app.onGameOver = onGameOver;
  onResize();
  bowling.attachInput(canvas);
  bowling.start(mode, { players: names.length, multi: true, names, slot, games });
  bowling.onShot = (p) => {
    if (!net.code) return;
    net.curShotSeq = p.seq;
    Net.putShot(net.code, { seq: p.seq, by: net.pid, k: 'bowl', s: net.startSeq, p: { x: p.x, speed: p.speed, angleDeg: p.angleDeg, spin: p.spin }, at: Date.now() }).catch(() => {});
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
  const cfg = { game: room.meta.game, mode: room.meta.mode, games: room.meta.games || 1 };
  if (players.length < 2) { toast('친구가 들어와야 시작할 수 있어요'); return; }
  const mySlot = Math.max(0, players.findIndex((p) => p.id === net.pid));
  const names = players.map((p, i) => p.name || `P${i + 1}`);
  const seq = (net.startSeq || 0) + 1;
  net.startSeq = seq;   // set before writing so our own poll never re-triggers beginOnlineGame
  net.startAt = Date.now();
  try {
    if (cfg.game === 'pool') {
      startPoolOnline(cfg.mode, names, mySlot, null);
      const init = pool.snapshotForStart();
      await Net.putStart(net.code, { seq, by: net.pid, cfg, init, at: net.startAt });
    } else {
      await startBowlingOnline(cfg.mode, names, mySlot, cfg.games || 1);
      await Net.putStart(net.code, { seq, by: net.pid, cfg, at: net.startAt });
    }
  } catch (e) { toast('시작하지 못했습니다 — 네트워크를 확인하세요'); }
}

function renderRoom(room) {
  const meta = room.meta || {};
  const players = Net.sortPlayers(room.players);
  const now = Date.now();
  net.isHost = meta.hostId === net.pid;
  const key = JSON.stringify([meta.game, meta.mode, meta.games, meta.maxPlayers, meta.status, meta.hostId, players.map((p) => [p.id, p.name, p.ready, p.slot, now - (p.lastSeen || 0) < 12000])]);
  if (key === net.lastRoomKey) return;
  net.lastRoomKey = key;
  $('room-code').textContent = net.code || '----';
  const poolName = meta.game === 'pool' ? (POOL_MODES[meta.mode] ? POOL_MODES[meta.mode].sub.toUpperCase() : meta.mode) : '';
  const bowlName = meta.mode === 'spare' ? 'SPARE CHALLENGE' : `${meta.games || 1} GAME${(meta.games || 1) > 1 ? 'S' : ''}`;
  $('room-game').textContent = meta.game === 'pool' ? `BILLIARDS  ·  ${poolName}  ·  2 PLAYERS` : `BOWLING  ·  ${bowlName}  ·  2-4 PLAYERS`;
  $('room-count').textContent = `${players.length} / ${meta.maxPlayers || 2}`;
  const st = $('room-status'); st.textContent = meta.status === 'lobby' ? 'WAITING' : 'IN GAME'; st.classList.remove('fail');
  $('room-players').innerHTML = players.map((p, i) => {
    const off = p.lastSeen && now - p.lastSeen > 12000;
    const isHost = p.id === meta.hostId;
    const tag = off ? 'OFFLINE' : isHost ? 'HOST' : (p.ready ? 'READY' : 'NOT READY');
    const cls = off ? 'off' : isHost ? 'host' : (p.ready ? 'ready' : '');
    return `<li><span class="pl-idx">${String(i + 1).padStart(2, '0')}</span><span class="pl-name">${esc(p.name || 'PLAYER')}</span><span class="pl-tag ${cls}"><span class="dot"></span>${tag}</span></li>`;
  }).join('');
  const meP = players.find((p) => p.id === net.pid);
  $('room-start').classList.toggle('hidden', !net.isHost);
  $('room-ready').classList.toggle('hidden', net.isHost);
  $('room-ready').classList.toggle('selected', !!(meP && meP.ready));
  $('room-start').classList.toggle('disabled', players.length < 2);
  // the room lobby sits over the themed stage (pool table / bowling alley)
  if (screen === 'room') { stage = net.roomStage || 'hub'; if (stage === 'pool') pool.update(0); else if (stage === 'bowl') bowling.update(0); }
}

/* ------------------------------ join / nickname ------------------------------ */
function openJoinModal(opts = {}) {
  $('join-kicker').textContent = opts.kicker || 'JOIN ROOM';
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
    const info = await Net.joinRoom(code, nick);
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
function banner(which, msg, dur = 2) {
  const el = $(which === 'pool' ? 'pool-msg' : 'bowl-msg');
  if (!el) return;
  el.textContent = msg; el.classList.add('show');
  clearTimeout(bannerTimers[which]);
  if (dur > 0) bannerTimers[which] = setTimeout(() => el.classList.remove('show'), dur * 1000);
  if (which === 'bowl' && bowling) {
    bowling.hudMessage = msg; bowling._soundCount; bowling._drawMonitor(!!(app.crt && app.crt.anim));
  }
}

/* ------------------------------ pool HUD ------------------------------ */
function poolHud(h) {
  if (!h) return;
  if (h.mode) poolHudState = { ...poolHudState, ...h }; else Object.assign(poolHudState, h);
  const s = poolHudState;
  if (s.mode) $('pool-mode-name').textContent = ((POOL_MODES[s.mode] && POOL_MODES[s.mode].sub) || s.mode).toUpperCase();
  if (s.players) {
    $('pool-players').innerHTML = s.players.map((n, i) => {
      const sc = s.scores && s.scores[i] ? s.scores[i] : '';
      return `<span class="pl${i === s.turn ? ' active' : ''}">${esc(n)}${sc ? ' · ' + esc(sc) : ''}</span>`;
    }).join('');
  }
  if (s.turnName !== undefined) {
    let t = s.isAI ? 'AI TURN' : (s.myTurn === false ? 'WAITING · ' + s.turnName : s.turnName);
    if (s.extra) t += ' · ' + s.extra;
    $('pool-turn').textContent = t;
  }
  if (s.power !== undefined) {
    const pct = Math.round(s.power * 100);
    const slider = $('pool-power');
    if (document.activeElement !== slider) slider.value = pct;
    $('pool-power-val').textContent = pct;
    $('pool-power-fill').style.width = pct + '%';
  }
  if (s.spin) drawSpinWidget(s.spin.side, s.spin.vert);
  if (s.cameraMode) $('pool-cam-mode').textContent = String(s.cameraMode).toUpperCase();
  const canShoot = s.state === 'aim' && !s.isAI && s.myTurn !== false && !s.ballInHand;
  $('pool-shoot').classList.toggle('disabled', !canShoot);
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
      ? `STAGE ${(s.stage | 0) + 1}/5 · ${s.stageName || ''}`
      : `GAME ${s.game || 1}/${s.games || 1} · FRAME ${Math.min(10, (s.frame | 0) + 1)}/10`;
  }
  const n = s.players || 1;
  const names = [];
  for (let i = 0; i < n; i++) names.push((s.names && s.names[i]) || (i === 0 ? '플레이어' : `플레이어 ${i + 1}`));
  const totals = s.totals || [];
  if (s.mode !== 'spare') {
    $('bowl-players').innerHTML = names.map((nm, i) => `<span class="pl${i === s.turn ? ' active' : ''}">${esc(nm)}${totals[i] !== undefined ? ' · ' + totals[i] : ''}</span>`).join('');
  } else {
    $('bowl-players').innerHTML = `<span class="pl active">${esc(s.stageName || 'SPARE')}</span>`;
  }
  $('bowl-turn').textContent = s.myTurn === false ? 'WAITING' : (s.isAI ? 'AI THROW' : '');
  const can = !!s.canThrow;
  $('bowl-throw').classList.toggle('disabled', !can);
  $('bowl-hint').textContent = s.myTurn === false ? 'WAITING FOR OPPONENT' : (s.isAI ? 'AI THROWING' : (s.state === 'aim' ? 'FLICK UP TO THROW · DRAG TO MOVE' : ''));
  setRulerMarker(s.x || 0);
}

let gauge = { active: false, stage: 'power', t: 0, needle: 0, power: 0, spin: 0 };
function resetGauge() {
  gauge.active = false;
  const g = $('bowl-gauge'); if (g) { g.classList.add('idle'); g.classList.remove('hook'); }
}
function updateGauge(dt) {
  const g = $('bowl-gauge'); if (!g) return;
  if (gauge.active && !(bowling && bowling._canThrow && bowling._canThrow())) resetGauge();
  if (!gauge.active) {
    g.classList.add('idle'); g.classList.remove('hook');
    $('gauge-label').textContent = 'POWER'; $('gauge-val').textContent = '—'; $('gauge-needle').style.left = '0%';
    return;
  }
  g.classList.remove('idle'); g.classList.toggle('hook', gauge.stage === 'hook');
  gauge.t += dt * (gauge.stage === 'power' ? 0.92 : 1.22);
  const ph = gauge.t % 2; const tri = ph < 1 ? ph : 2 - ph;   // 0 → 1 → 0 sweep
  if (gauge.stage === 'power') {
    gauge.needle = tri;
    $('gauge-label').textContent = 'POWER';
    $('gauge-val').textContent = Math.round((0.2 + 0.8 * tri) * 100) + '%';
  } else {
    gauge.needle = tri * 2 - 1;
    $('gauge-label').textContent = 'HOOK';
    $('gauge-val').textContent = gauge.needle > 0.05 ? 'L ' + Math.round(gauge.needle * 90) : gauge.needle < -0.05 ? 'R ' + Math.round(-gauge.needle * 90) : 'STRAIGHT';
  }
  $('gauge-needle').style.left = (tri * 100).toFixed(1) + '%';
}
function onRollButton() {
  if (!bowling || !bowling._canThrow()) return;
  app.audio.unlock();
  if (!gauge.active) {
    gauge = { active: true, stage: 'power', t: 0, needle: 0, power: 0, spin: 0 };
    app.audio.play('ui_select', { volume: 0.7 });
    return;
  }
  if (gauge.stage === 'power') {
    gauge.power = clamp(0.2 + 0.8 * gauge.needle, 0.2, 1);
    gauge.stage = 'hook'; gauge.t = 0;
    app.audio.play('ui_confirm', { volume: 0.7 });
    return;
  }
  gauge.spin = clamp(gauge.needle * 0.9, -0.9, 0.9);
  gauge.active = false;
  app.audio.play('ui_confirm', { volume: 0.7 });
  bowling.uiThrowGauge(gauge.power, gauge.spin);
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
}

/* ------------------------------ game over ------------------------------ */
function onGameOver(info) {
  const online = !!(lastGame && String(lastGame.kind).endsWith('Online'));
  show($('overlay'));
  $('ov-kicker').textContent = info.mode === 'spare' ? 'CHALLENGE COMPLETE' : 'MATCH RESULT';
  let title = 'GAME OVER';
  const names = info.names || null;
  const w = info.winner;
  if (info.mode === 'spare') title = 'CHALLENGE COMPLETE';
  else if (w === -1) title = 'DRAW';
  else if (names && names[w]) title = `${names[w]} WINS`;
  else if (lastGame && lastGame.kind === 'pool') title = w === 0 ? 'YOU WIN' : 'AI WINS';
  else title = w === 0 ? 'YOU WIN' : 'AI WINS';
  $('ov-title').textContent = title;
  $('ov-sub').textContent = info.message || '';
  const again = $('ov-again');
  again.classList.toggle('disabled', online && !net.isHost);
  again.querySelector('span').textContent = online ? (net.isHost ? 'REMATCH' : 'WAIT FOR HOST') : 'REMATCH';
  app.audio.play(w === 0 ? 'ann_victory' : 'ann_game_over', { volume: 0.75 });
}

/* ------------------------------ wiring ------------------------------ */
function updatePoolHomeUI() {
  const online = poolOpts.opp === 'online';
  $('pool-cta-label').textContent = online ? 'CREATE ROOM' : 'START MATCH';
  $('pool-join-code').classList.toggle('hidden', !online);
  $('pool-cta-note').textContent = online ? '2인 실시간 대전 · 방 코드로 친구 초대' : (poolOpts.opp === '2p' ? '한 화면에서 2인 번갈아 플레이' : poolOpts.opp === 'solo' ? '자유롭게 즐기는 연습' : 'AI와 1:1 대전');
}
function updateBowlHomeUI() {
  const online = bowlOpts.opp === 'online';
  const spare = bowlOpts.mode === 'spare';
  $('bowl-cta-label').textContent = online ? 'CREATE ROOM' : 'START MATCH';
  $('bowl-join-code').classList.toggle('hidden', !online);
  $('bowl-games-field').style.display = spare ? 'none' : '';
  $('bowl-opp-field').style.display = spare ? 'none' : '';
  $('bowl-cta-note').textContent = online ? '2~4인 실시간 대전 · 방 코드로 친구 초대' : spare ? '5단계 스페어 스플릿 챌린지' : `${bowlOpts.games}게임 · ${bowlOpts.opp === '2p' ? '2인 로컬' : bowlOpts.opp === 'solo' ? '혼자' : 'AI 대전'}`;
}
function selectSeg(container, btn) {
  container.querySelectorAll('.seg-btn, .tab').forEach((x) => x.classList.remove('selected'));
  btn.classList.add('selected');
}

function wireUI() {
  bindSpinWidget();
  // hub
  $('btn-pool').addEventListener('click', () => { app.audio.unlock(); app.audio.play('ui_click'); goPoolHome(); });
  $('btn-bowl').addEventListener('click', () => { app.audio.unlock(); app.audio.play('ui_click'); goBowlHome(); });
  $('btn-join').addEventListener('click', () => { app.audio.unlock(); app.audio.play('ui_click'); openJoinModal({}); });
  $('btn-help').addEventListener('click', () => { app.audio.play('ui_click'); show($('help-modal')); });
  $('help-close').addEventListener('click', () => { app.audio.play('ui_back'); hide($('help-modal')); });
  $('btn-sound').addEventListener('click', toggleMute);
  $('nick-chip').addEventListener('click', () => { $('nick-input').value = Net.getNick(); show($('nick-modal')); });

  // pool home
  $('pool-home-back').addEventListener('click', () => { app.audio.play('ui_back'); goHub(); });
  $('pool-home-sound').addEventListener('click', toggleMute);
  document.querySelectorAll('#pool-modes .tab').forEach((b) => b.addEventListener('click', () => { app.audio.play('ui_select'); selectSeg($('pool-modes'), b); poolOpts.mode = b.dataset.mode; }));
  document.querySelectorAll('#pool-opponents .seg-btn').forEach((b) => b.addEventListener('click', () => { app.audio.play('ui_select'); selectSeg($('pool-opponents'), b); poolOpts.opp = b.dataset.opp; updatePoolHomeUI(); }));
  $('pool-menu-start').addEventListener('click', () => {
    app.audio.play('ui_confirm');
    if (poolOpts.opp === 'online') createRoom('pool', poolOpts.mode, 1);
    else startPoolLocal(poolOpts.mode, poolOptionsFromUI(poolOpts.mode, poolOpts.opp));
  });
  $('pool-join-code').addEventListener('click', () => { app.audio.play('ui_click'); net.roomStage = 'pool'; openJoinModal({}); });

  // bowl home
  $('bowl-home-back').addEventListener('click', () => { app.audio.play('ui_back'); goHub(); });
  $('bowl-home-sound').addEventListener('click', toggleMute);
  document.querySelectorAll('#bowl-modes .tab').forEach((b) => b.addEventListener('click', () => { app.audio.play('ui_select'); selectSeg($('bowl-modes'), b); bowlOpts.mode = b.dataset.mode; updateBowlHomeUI(); }));
  document.querySelectorAll('#bowl-games .seg-btn').forEach((b) => b.addEventListener('click', () => { app.audio.play('ui_select'); selectSeg($('bowl-games'), b); bowlOpts.games = parseInt(b.dataset.games, 10) || 1; updateBowlHomeUI(); }));
  document.querySelectorAll('#bowl-opponents .seg-btn').forEach((b) => b.addEventListener('click', () => { app.audio.play('ui_select'); selectSeg($('bowl-opponents'), b); bowlOpts.opp = b.dataset.opp; updateBowlHomeUI(); }));
  $('bowl-menu-start').addEventListener('click', () => {
    app.audio.play('ui_confirm');
    if (bowlOpts.opp === 'online' && bowlOpts.mode === 'classic') createRoom('bowling', bowlOpts.mode, bowlOpts.games);
    else startBowlingLocal(bowlOpts.mode, bowlOptionsFromUI(bowlOpts.mode, bowlOpts.opp, bowlOpts.games));
  });
  $('bowl-join-code').addEventListener('click', () => { app.audio.play('ui_click'); net.roomStage = 'bowl'; openJoinModal({}); });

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

  // pool HUD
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
    if (screen === 'bowlGame') updateGauge(dt);
    if (screen === 'poolGame' && net.code) aimSyncTick();
  };
  const un = () => { app.audio.unlock(); app.audio.resume(); };
  window.addEventListener('pointerdown', un, { passive: true });
  updatePoolHomeUI(); updateBowlHomeUI();
}

function onlineNow() { return !!(lastGame && String(lastGame.kind).endsWith('Online')); }

function onGameBack() {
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

function toggleMute() {
  muted = !muted; app.audio.unlock(); app.audio.setMuted(muted);
  const lbl = muted ? 'SOUND OFF' : 'SOUND ON';
  const bs = $('btn-sound-label'); if (bs) bs.textContent = lbl;
  const use = muted ? '#i-mute' : '#i-sound';
  for (const id of ['btn-sound', 'pool-home-sound', 'bowl-home-sound', 'pool-mute', 'bowl-mute']) {
    const el = $(id); if (el) { const u = el.querySelector('use'); if (u) u.setAttribute('href', use); }
  }
}

boot().catch((e) => {
  console.error('boot failed', e);
  const l = $('loading-text'); if (l) l.textContent = 'LOAD ERROR: ' + (e && e.message ? e.message : e);
});
