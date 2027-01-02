/*
 * CUE & LANE — 3D pool presentation: real pool-table GLB, real billiard-ball GLBs,
 * analytic physics alignment, aiming guides, cue animation, cameras, touch input.
 */
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/jsm/loaders/GLTFLoader.js';
import { PoolPhysics, makePocketTable, makeCaromTable, powerToSpeed, speedToPower } from './pool-physics.js?v=2.1.5';
import { PoolRules, chooseAIShot, POOL_MODES, POCKET_LABELS as POCKET_NAMES, isSolid, isStripe } from './pool-rules.js?v=2.1.5';
import { CUE_SKINS, findSkin } from './skins.js?v=2.1.5';
import { EffectComposer } from '../vendor/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../vendor/jsm/postprocessing/OutputPass.js';
import { makeCinematicPass, ParticlePool, DustMotes, makeLightCone } from './cinema.js?v=2.1.5';
import { tiled } from './pbr-env.js?v=2.1.5';
import { spatialFromCamera, hapticPatternFor } from './audio.js?v=2.1.5';

export const FELT_Y = 0.7614; // measured felt surface height of pool_table.glb (metres)
// v1.2 cue power curve lives in pool-physics.js (powerToSpeed / speedToPower) so Node tests can import it
export { powerToSpeed, speedToPower };
export const R_POOL = 0.028575;
export const R_CAROM = 0.03075;

// Pocket table geometry measured from pool_table.glb (cushion nose rectangle ±0.584 × ±1.144)
// v1.6 — pocket jaw geometry measured 1:1 from pool_table.glb: the green corner cushions taper to
// (0.584, 1.039) / (0.479, 1.144) → corner mouth half-gap 0.105; the capture circle is centred on the
// table corner (out 0) with R 0.0742 (= 0.105/√2, tangent to the mouth line) so its inner edge sits exactly on the mouth line (ball is only
// pocketed once it is IN the opening, never while still over the cushion). Side pockets: capture edge
// on the rail line (out 0.048 = R).
export const POCKET_TABLE = makePocketTable({
  hx: 0.584, hz: 1.144, r: R_POOL,
  cornerGapLong: 0.105, cornerGapShort: 0.105, sideGap: 0.063, jawR: 0.008,
  cornerPocketOut: 0.0, cornerPocketR: 0.0742, sidePocketOut: 0.048, sidePocketR: 0.048,
});
export const CAROM_TABLE = makeCaromTable({ hx: 0.71, hz: 1.42, r: R_CAROM, jawR: 0.025 });

const TAU = Math.PI * 2;
// v1.5 — module-scope scratch vectors for the per-frame camera (no GC churn)
const _UP = new THREE.Vector3(0, 1, 0);
const _pv1 = new THREE.Vector3(), _pv2 = new THREE.Vector3(), _pv3 = new THREE.Vector3(), _pv4 = new THREE.Vector3(), _pv5 = new THREE.Vector3();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

function makeCanvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/* -------------------- v1.3 cue skin canvas painters -------------------- */
const _hexRgb = (hex) => { const n = parseInt(String(hex).replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const _rgbHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const _shade = (hex, k) => { const [r, g, b] = _hexRgb(hex); return k >= 0 ? _rgbHex(r + (255 - r) * k, g + (255 - g) * k, b + (255 - b) * k) : _rgbHex(r * (1 + k), g * (1 + k), b * (1 + k)); };

/** Base material texture for a cue part: wood grain · carbon weave · brushed metal · chrome sheen. */
function drawCueGrain(ctx, w, h, base, kind) {
  ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
  if (kind === 'carbon') {
    const cell = Math.max(8, Math.round(w / 16));
    for (let y = 0; y < h; y += cell) for (let x = 0; x < w; x += cell) {
      const dark = ((x / cell) + (y / cell)) % 2 === 0;
      ctx.fillStyle = dark ? _shade(base, -0.28) : _shade(base, 0.16);
      ctx.fillRect(x, y, cell, cell);
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.beginPath(); ctx.moveTo(x, y + cell); ctx.lineTo(x + cell, y); ctx.stroke();
    }
  } else if (kind === 'brushed') {
    for (let i = 0; i < 240; i++) {
      const x = Math.random() * w;
      ctx.strokeStyle = Math.random() < 0.5 ? `rgba(255,255,255,${(0.03 + Math.random() * 0.08).toFixed(3)})` : `rgba(0,0,0,${(0.03 + Math.random() * 0.09).toFixed(3)})`;
      ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + (Math.random() * 4 - 2), h); ctx.stroke();
    }
  } else if (kind === 'chrome') {
    for (let i = 0; i < 6; i++) {
      const x = (i / 6) * w;
      const g = ctx.createLinearGradient(x, 0, x + w / 6, 0);
      g.addColorStop(0, _shade(base, -0.34)); g.addColorStop(0.5, _shade(base, 0.34)); g.addColorStop(1, _shade(base, -0.34));
      ctx.fillStyle = g; ctx.fillRect(x, 0, w / 6, h);
    }
  } else {
    // wood grain — wavy lines running along the cue (vertical in the wrapped texture)
    for (let i = 0; i < 90; i++) {
      const x0 = Math.random() * w, amp = 1 + Math.random() * 3, fr = 0.018 + Math.random() * 0.04, ph = Math.random() * 6.28;
      ctx.strokeStyle = Math.random() < 0.55 ? `rgba(40,20,6,${(0.10 + Math.random() * 0.24).toFixed(3)})` : `rgba(255,236,200,${(0.06 + Math.random() * 0.14).toFixed(3)})`;
      ctx.lineWidth = 0.7 + Math.random() * 1.9;
      ctx.beginPath();
      for (let y = 0; y <= h; y += 8) { const x = x0 + Math.sin(y * fr + ph) * amp; if (y === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
      ctx.stroke();
    }
  }
}

/** Forearm inlay pattern: rings wrap the cue (horizontal lines), diamonds repeat around the circumference. */
function drawCueForearm(ctx, w, h, L) {
  drawCueBaseWrap(ctx, w, h, L.forearm, L.forearmMap || L.shaftMap || 'wood');
  const p = L.forearmPattern || 'diamond';
  const inl = L.inlay || '#ffffff';
  const ring = (y, t) => { ctx.fillStyle = inl; ctx.fillRect(0, y, w, t); };
  const diamond = (cx, cy, rx, ry) => { ctx.fillStyle = inl; ctx.beginPath(); ctx.moveTo(cx, cy - ry); ctx.lineTo(cx + rx, cy); ctx.lineTo(cx, cy + ry); ctx.lineTo(cx - rx, cy); ctx.closePath(); ctx.fill(); };
  if (p === 'diamond') {
    ring(8, 5); ring(h - 13, 5);
    for (let i = 0; i < 4; i++) diamond(i * (w / 4) + w / 8, h / 2, w / 28, h * 0.3);
  } else if (p === 'carbon_brass') {
    ring(6, 3); ring(h - 9, 3); ring(h / 2 - 1.5, 3);
  } else if (p === 'gold_ring') {
    ring(5, 6); ring(h - 11, 6); ring(h * 0.5 - 2, 4);
    for (let i = 0; i < 4; i++) diamond(i * (w / 4) + w / 8, h * 0.27, w / 40, h * 0.14);
  } else if (p === 'ivory_band') {
    ring(10, 4); ring(h - 14, 4); ring(21, 2); ring(h - 23, 2);
    for (let i = 0; i < 4; i++) diamond(i * (w / 4) + w / 8, h / 2, w / 30, h * 0.26);
  } else if (p === 'pinstripe') {
    ring(24, 2); ring(30, 2); ring(h - 26, 2); ring(h - 32, 2); ring(h / 2 - 1, 2);
  } else if (p === 'chrome_lines') {
    ring(10, 4); ring(h - 14, 4); ring(h * 0.34, 2); ring(h * 0.66, 2);
  }
}
function drawCueBaseWrap(ctx, w, h, base, kind) { drawCueGrain(ctx, w, h, base, kind); }

/** v1.9 — grip wrap: pressed-linen rings (horizontal threads) for cloth wraps, fine stipple for rubber/carbon grips. */
function drawCueWrap(ctx, w, h, base, metal) {
  ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
  if (metal > 0.5) return;   // metallic wraps stay clean
  const dark = _shade(base, -0.22), light = _shade(base, 0.18);
  for (let y = 0; y < h; y += 2) {
    ctx.fillStyle = (y / 2) % 2 ? dark : light; ctx.globalAlpha = 0.55;
    ctx.fillRect(0, y, w, 1);
  }
  ctx.globalAlpha = 1;
  // linen cross threads
  for (let x = 0; x < w; x += 4) { ctx.strokeStyle = 'rgba(0,0,0,0.12)'; ctx.beginPath(); ctx.moveTo(x + ((x / 4) % 2 ? 1 : 0), 0); ctx.lineTo(x, h); ctx.stroke(); }
  for (let y = 0; y < h; y += 16) { ctx.fillStyle = 'rgba(0,0,0,0.20)'; ctx.fillRect(0, y, w, 1.5); ctx.fillStyle = 'rgba(255,255,255,0.10)'; ctx.fillRect(0, y + 2, w, 1); }
}

export class PoolGame {
  constructor(app) {
    this.app = app; // { renderer, audio, onHud, onBanner, onGameOver, getUI }
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(44, 4 / 3, 0.05, 60);
    this.clock = 0;
    this.state = 'idle';
    this.mode = null;
    this.balls = [];        // {id, mesh, placed...}
    this.templates = null;  // ball GLB templates
    this.caromTemplates = null;
    this.aim = 0;           // radians in xz plane: dir = (cos, sin) → (x, z)   (v1.8: the TARGET angle)
    this.aimSmooth = -Math.PI / 2;   // v1.8: damped visual aim (LERP) — cue, guide and camera draw this
    this.aimLag = 0;                 // v1.8: remaining |target − smooth| in radians (QA probe)
    this.aiAim = null;               // v1.8: AI fake aim-adjustment state (0.6–1.1 s smooth drift before the strike)
    this.power = 0.5;
    this.spin = { side: 0, vert: 0 };
    this.cameraMode = 'low'; // 'low' (over-the-cue) | 'high' (3/4 view) | 'top' (2D tactical)
    this.hard = false;        // v1.2 hard mode: aim guides hidden (toggled from the pool home / in-game HUD)
    this.orbit = { az: 0, el: 0.62, dist: 2.9, dragging: false };
    this.camView = { pos: new THREE.Vector3(), tgt: new THREE.Vector3() };
    this.pointers = new Map();
    this.guideGroup = new THREE.Group();
    this.sinking = [];
    this.pulseT = 9; this.targetPulse = null; this._pulseRings = []; this._slowT = 0;   // v1.6 UX: target pulse / fast settle
    this.aiTimer = 0; this.aiPending = false;
    this.powerHeld = false; this.powerHoldT = 0;
    this.cueAnim = null;
    this.ready = false;
    this._bound = false;
    // ---- v1.1: online multiplayer + 3D home
    this.multi = null;            // { slot, names:[..] } when playing an online room
    this.remoteAim = null;        // { a, p, s, v, t } opponent's live aim
    this.onShot = null;           // (params) => void   (main → RTDB)
    this.onShotEnd = null;        // (result) => void
    this.shotSeq = 0;
    this.placePos = null;         // ball-in-hand placement used by the current shot
    this.homeT = 0;
    // ---- v1.2 shot-follow camera state machine
    this.shotCam = null;          // { phase:'recoil'|'track'|'hold'|'return', t, ... }
    this._camLock = false;
    this.baseFov = 47;   // v1.9: +3° — pocket mouths and corners stay clear of the HUD panels
    this.shake = 0; this.slowmoT = 0;   // v1.4: break camera shake + 8-ball slow-mo
    // ---- v1.7: game-feel · cinematic post-processing · volumetric · match-point slow-mo
    this.hitStop = 0; this.timeScale = 1; this.matchSlow = null; this._cineW = 0; this._matchPocket = -1;
    this.lightPulse = 0; this.lightPulseT = 0; this.lightPulseDur = 0.78; this.lightPulseAmt = 0.26;
    this.composer = null; this.cinemaPass = null; this.cinemaBroken = false; this.gfxHigh = true;
    this.dustMotes = null; this.lightCones = []; this.sparkPool = null; this.dustPool = null;
    this._baize = null; this._walnut = null; this._dynFov = 0;
  }

  isOnline() { return !!this.multi; }
  myTurn() { return !this.multi || (this.rules && this.rules.turn === this.multi.slot); }
  canAct() { return this.state === 'aim' && this.myTurn() && this.rules && !this.rules.isAI(); }

  async init(onProgress) {
    const R = this.app.renderer;
    this.gfxHigh = !(this.app && this.app.gfxLow);
    const envPool = (this.app.envMaps && this.app.envMaps.pool && this.app.envMaps.pool.texture) || this.app.envMap;
    this.scene.environment = envPool;
    this.scene.background = envPool;
    this.envSource = (this.app.envMaps && this.app.envMaps.pool && this.app.envMaps.pool.source) || 'legacy';
    this._envBg = this.scene.background;
    this._topBg = new THREE.Color(0x120f0c);   // v1.5: seam-free solid backdrop for the straight-down TOP view
    this._topBgActive = false;
    this.scene.backgroundBlurriness = 0.0;
    this.scene.environmentIntensity = 0.45;
    this.scene.backgroundIntensity = 0.45;   // v1.4: dimmer hall so the warm pool-table light carries the scene
    // ---- load GLBs in parallel (v1.8: real byte progress → loading % gauge)
    const loader = new GLTFLoader();
    const totalFiles = 3; let doneFiles = 0;
    const report = (frac) => { try { if (onProgress) onProgress(Math.max(0, Math.min(1, (doneFiles + frac) / totalFiles))); } catch (_) {} };
    const load = (u) => new Promise((res, rej) => loader.load(u, (g) => { doneFiles++; report(0); res(g); }, (ev) => { try { if (ev && ev.total > 0 && ev.loaded >= 0) report(Math.min(0.98, ev.loaded / ev.total)); } catch (_) {} }, rej));
    report(0);
    const [table, light, ballsGltf] = await Promise.all([
      load('assets/models/pool_table.glb'),
      load('assets/models/pool_table_light.glb'),
      load('assets/models/billiard_balls.glb'),
    ]);
    report(0);
    // ---- pocket table (real GLB, felt plane at y = FELT_Y)
    this.pocketTableGroup = table.scene;
    this.pocketTableGroup.traverse((o) => {
      if (o.isMesh) {
        if (o.geometry && o.geometry.attributes && o.geometry.attributes.position && o.geometry.attributes.position.count >= 10000) this.tableMesh = o;
        o.castShadow = true; o.receiveShadow = true;
        if (o.material) {
          const m = o.material;
          // v1.4 UE5 look: semi-gloss lacquered frame (the cloth gets its own felt overlay in _buildPoolUE5)
          m.envMapIntensity = 0.85; m.roughness = 0.5; m.metalness = 0.0;
          if ('clearcoat' in m) { m.clearcoat = 0.42; m.clearcoatRoughness = 0.22; }
          m.needsUpdate = true;
          if (m.map) { m.alphaTest = 0.5; m.transparent = false; m.needsUpdate = true; }
        }
      }
    });
    this.scene.add(this.pocketTableGroup);
    // pendant lamp (Iristhepie) above the table: long axis along Z
    this.lamp = light.scene;
    this.lamp.rotation.y = Math.PI / 2;
    this.lamp.position.set(0, FELT_Y + 1.47, 0);
    this.lampBaseScale = this.lamp.scale.clone();
    this.lamp.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
    this.scene.add(this.lamp);
    // v2.1 (#49900): lowest point of the pendant light fixture (bulb/diffuser ring). Any camera at or above
    // lampBottomY - 0.15 (top view, or an orbit lifted over the table) hides the fixture + glowing bulbs
    // so they can never block the table — the actual SpotLights stay untouched.
    this._lampBottomY = FELT_Y + 1.02;
    this._lampHideY = this._lampBottomY - 0.15;
    // ---- lights (v1.4 UE5: warm hero spots over the table + cool back rim for contrast)
    const warm = 0xffe2b4;
    this.spotLights = [];
    for (const z of [-0.62, 0, 0.62]) {
      const sp = new THREE.SpotLight(warm, 15, 4.6, 0.9, 0.6, 1.6);
      sp.position.set(0.0, FELT_Y + 1.06, z);
      sp.target.position.set(0, FELT_Y, z);
      sp.castShadow = z === 0;
      if (z === 0) { const sz = this.app.gfxLow ? 1024 : (this.app.isMobile ? 1024 : 2048); sp.shadow.mapSize.set(sz, sz); sp.shadow.bias = -0.0008; sp.shadow.normalBias = 0.012; sp.shadow.camera.near = 0.2; sp.shadow.camera.far = 3.5; sp.shadow.radius = 3; }
      this.scene.add(sp); this.scene.add(sp.target);
      this.spotLights.push(sp);
    }
    const hemi = new THREE.HemisphereLight(0xfff2dd, 0x221a14, 0.22);
    this.scene.add(hemi);
    this.rimLight = new THREE.SpotLight(0x9cc4ff, 10, 6, 0.8, 0.7, 1.8);
    this.rimLight.position.set(-1.6, FELT_Y + 1.5, -1.9); this.rimLight.target.position.set(0, FELT_Y, 0.1);
    this.scene.add(this.rimLight, this.rimLight.target);
    this.fillLight = new THREE.PointLight(0xffd9b0, 5.0, 5, 1.8); this.fillLight.position.set(1.1, FELT_Y + 0.9, 1.6); this.scene.add(this.fillLight);
    // ---- ball templates from billiard_balls.glb (named 1..15)
    this.templates = {};
    ballsGltf.scene.updateMatrixWorld(true);
    ballsGltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      const m = /^(\d+)_Material/.exec(o.name || '');
      if (!m) return;
      const id = parseInt(m[1], 10);
      const g = o.geometry.clone();
      g.computeBoundingBox();
      const bb = g.boundingBox; const c = bb.getCenter(new THREE.Vector3());
      const size = bb.getSize(new THREE.Vector3());
      g.translate(-c.x, -c.y, -c.z);
      const radius = Math.max(size.x, size.y, size.z) / 2;
      g.computeBoundingSphere();
      // v1.4: glass-like phenolic resin — MeshPhysicalMaterial (roughness 0.04 · clearcoat 1 · clearcoatRoughness 0.02 · env 1.2)
      const src = o.material;
      // v2.0 Resin 극한 파라미터: metalness 0 · roughness ≤ 0.05 · envMapIntensity ≥ 1.5 + 미세 사용 스크래치 roughnessMap
      const scratch = (this.app.pbr && this.app.pbr.ballScratch) || null;
      const mat = new THREE.MeshPhysicalMaterial({
        map: src.map || null, color: src.color ? src.color.clone() : new THREE.Color(0xffffff),
        roughness: 0.05, metalness: 0.0, clearcoat: 1.0, clearcoatRoughness: 0.02, envMapIntensity: 1.6,
        specularIntensity: 1.0, roughnessMap: scratch || null,
      });
      // v1.9: international standard colour feel — cobalt 2 · deep crimson 3 · deep purple 4/12 · vivid orange 5 · burgundy 7.
      const BALL_TINT = { 2: 0xb6c8ff, 3: 0xffb9a8, 4: 0xbfa8ff, 12: 0xbfa8ff, 5: 0xffd9a8, 7: 0xff9a9a };
      if (BALL_TINT[id]) mat.color = new THREE.Color(BALL_TINT[id]);
      mat.roughness = 0.05; mat.metalness = 0.0; mat.clearcoat = 1.0; mat.clearcoatRoughness = 0.02; mat.envMapIntensity = 1.6;
      this.templates[id] = { geometry: g, material: mat, radius };
    });
    // ---- procedural balls (cue ball + carom balls)
    this.cueBallTex = makeCanvasTex(512, 256, (ctx, w, h) => {
      ctx.fillStyle = '#f6f2e8'; ctx.fillRect(0, 0, w, h);
      const dots = [[0.16, 0.5], [0.38, 0.34], [0.38, 0.66], [0.62, 0.5], [0.84, 0.34], [0.84, 0.66]];
      ctx.fillStyle = '#c9261c';
      for (const [u, v] of dots) { ctx.beginPath(); ctx.arc(u * w, v * h, 9, 0, TAU); ctx.fill(); }
    });
    this.plainTex = {};
    // v1.9: solid carom ball colours (no baked white blob) — a clearly crimson red, vivid yellow, ivory white
    for (const [k, col] of [['white', '#f4efe2'], ['yellow', '#f0c21c'], ['red', '#bf1a15']]) {
      this.plainTex[k] = makeCanvasTex(64, 64, (ctx, w, h) => {
        const g = ctx.createRadialGradient(w * 0.42, h * 0.4, 2, w * 0.5, h * 0.5, w * 0.72);
        g.addColorStop(0, _shade(col, 0.16)); g.addColorStop(0.55, col); g.addColorStop(1, _shade(col, -0.22));
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      });
    }
    // ---- carom table (procedural, textured with CC0 felt & wood)
    this.caromGroup = this._buildCaromTable();
    this.scene.add(this.caromGroup);
    // ---- cue stick
    this.cue = this._buildCue();
    this.scene.add(this.cue);
    this.applyCueSkin(CUE_SKINS[0].id);
    // ---- guides
    this._buildGuides();
    this.scene.add(this.guideGroup);
    this._buildTargetPulse();   // v1.6: gold pulse ring on the legal target ball(s) at turn start
    this.scene.add(this.remoteLine, this.remoteDot);
    // ---- v1.4 UE5 realism: felt cloth overlay + bump + cushion AO + pocket metal rings + ball contact AO + FX
    this._buildPoolUE5();
    // ---- v1.7 Steam-indie PBR resurface · diamond sights · volumetric dust/cones · pooled particles
    this._buildPoolV17();
    // ---- v2.0 실존 소품(초크 큐브 · 램프 발광부 · 큐 랙 실루엣 · 바닥)
    try { this._buildV20Props(); } catch (e) { console.warn('[pool] v2.0 props skipped', e); }
    // ---- ball sprite pool
    this.ballRoot = new THREE.Group(); this.scene.add(this.ballRoot);
    this.ready = true;
  }

  _buildCaromTable() {
    const g = new THREE.Group();
    const tex = this.app.textures;
    const T = CAROM_TABLE;
    const W = 2 * T.hx, L = 2 * T.hz;
    const feltMap = tex.felt.clone(); feltMap.needsUpdate = true; feltMap.wrapS = feltMap.wrapT = THREE.RepeatWrapping; feltMap.repeat.set(5, 10);
    const feltN = tex.feltN.clone(); feltN.needsUpdate = true; feltN.wrapS = feltN.wrapT = THREE.RepeatWrapping; feltN.repeat.set(5, 10);
    const feltBump = this._feltBumpTex ? this._feltBumpTex(5, 10) : null;
    // v2.0 Wool Felt 극한 파라미터: MeshPhysicalMaterial · roughness ≥ 0.85 · sheen 활성 + CC0 미세 보풀 normal
    const P = this.app.pbr || {};
    const cc0FeltN = tiled(P.feltNormal, 6, 12);
    const feltMat = new THREE.MeshPhysicalMaterial({ map: feltMap, normalMap: cc0FeltN || feltN, bumpMap: feltBump, bumpScale: 0.015, color: 0x2a6a9e, roughness: 1.0, metalness: 0.0, normalScale: new THREE.Vector2(cc0FeltN ? 0.6 : 0.5, cc0FeltN ? 0.6 : 0.5), sheen: 1.0, sheenRoughness: 0.85, sheenColor: new THREE.Color(0x1c3f66), envMapIntensity: 0.12 });
    const cushionMat = new THREE.MeshPhysicalMaterial({ map: feltMap, normalMap: cc0FeltN || feltN, color: 0x225d8c, roughness: 1.0, metalness: 0.0, normalScale: new THREE.Vector2(0.5, 0.5), sheen: 1.0, sheenRoughness: 0.85, sheenColor: new THREE.Color(0x183a60), envMapIntensity: 0.12 });
    const woodMap = tiled(P.walnutColor, 5, 5) || (() => { const m = tex.wood.clone(); m.needsUpdate = true; m.wrapS = m.wrapT = THREE.RepeatWrapping; m.repeat.set(2, 2); return m; })();
    const woodN = tiled(P.walnutNormal, 5, 5) || (() => { const m = tex.woodN.clone(); m.needsUpdate = true; m.wrapS = m.wrapT = THREE.RepeatWrapping; m.repeat.set(2, 2); return m; })();
    const woodMat = new THREE.MeshPhysicalMaterial({ map: woodMap, normalMap: woodN, color: 0xb98a68, roughness: 0.42, metalness: 0.0, clearcoat: 0.55, clearcoatRoughness: 0.16, envMapIntensity: 1.0 });
    const darkWood = new THREE.MeshPhysicalMaterial({ map: woodMap, normalMap: woodN, color: 0x6a4630, roughness: 0.48, metalness: 0.0, clearcoat: 0.35, clearcoatRoughness: 0.22, envMapIntensity: 0.8 });
    const add = (geo, mat, x, y, z, cast = true) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = cast; m.receiveShadow = true; g.add(m); return m; };
    // bed
    add(new THREE.BoxGeometry(W + 0.1, 0.04, L + 0.1), feltMat, 0, -0.02, 0, false);
    // cushions: 6 pieces, inner faces at ±hx / ±hz, 4.5 cm high
    const ch = 0.045, cw = 0.05;
    for (const sx of [-1, 1]) {
      add(new THREE.BoxGeometry(cw, ch, L), cushionMat, sx * (T.hx + cw / 2), ch / 2, 0);
    }
    for (const sz of [-1, 1]) {
      add(new THREE.BoxGeometry(W, ch, cw), cushionMat, 0, ch / 2, sz * (T.hz + cw / 2));
    }
    // wooden rail frame (top)
    const railW = 0.17, railH = 0.085, railTop = 0.035;
    for (const sx of [-1, 1]) add(new THREE.BoxGeometry(railW, railH, L + (railW + cw) * 2), woodMat, sx * (T.hx + cw + railW / 2), railTop + railH / 2 - 0.01, 0);
    for (const sz of [-1, 1]) add(new THREE.BoxGeometry(W + cw * 2, railH, railW), woodMat, 0, railTop + railH / 2 - 0.01, sz * (T.hz + cw + railW / 2));
    // apron / body
    add(new THREE.BoxGeometry(W + (cw + railW) * 2, 0.2, L + (cw + railW) * 2), darkWood, 0, -0.13, 0);
    // legs
    const legH = 0.62;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      add(new THREE.BoxGeometry(0.16, legH, 0.16), darkWood, sx * (T.hx - 0.08), -0.23 - legH / 2, sz * (T.hz - 0.12));
    }
    add(new THREE.BoxGeometry(W - 0.1, 0.08, L - 0.1), darkWood, 0, -0.26, 0);
    // sights (diamond inlays) on the rails
    const sightMat = new THREE.MeshStandardMaterial({ color: 0xf3ead2, roughness: 0.4 });
    const sight = new THREE.BoxGeometry(0.018, 0.004, 0.018);
    for (let k = -3; k <= 3; k++) {
      if (k === 0) continue;
      const z = k * (T.hz / 4);
      for (const sx of [-1, 1]) add(sight.clone(), sightMat, sx * (T.hx + cw + railW / 2), railTop + railH - 0.008, z, false);
    }
    for (let k = -2; k <= 2; k++) {
      if (k === 0) continue;
      const x = k * (T.hx / 3);
      for (const sz of [-1, 1]) add(sight.clone(), sightMat, x, railTop + railH - 0.008, sz * (T.hz + cw + railW / 2), false);
    }
    g.position.y = FELT_Y;
    return g;
  }

  _buildCue() {
    // v1.3: a real multi-section cue (tip · ferrule · shaft · joint ring · forearm inlay · wrap · butt sleeve · cap)
    // so every shop skin can restyle materials / inlay textures live.
    // The tip sits at local z = 0 and the butt extends toward local -z (see _updateCueMesh).
    const g = new THREE.Group();
    const parts = {};
    const segs = [
      ['tip', 0.0062, 0.0066, 0.012, -0.006],
      ['ferrule', 0.0066, 0.0074, 0.028, -0.026],
      ['shaft', 0.0074, 0.0116, 0.960, -0.520],
      ['ring', 0.0119, 0.0125, 0.036, -1.018],
      ['forearm', 0.0125, 0.0144, 0.380, -1.226],
      ['wrap', 0.0144, 0.0150, 0.240, -1.536],
      ['butt', 0.0150, 0.0164, 0.150, -1.731],
      ['cap', 0.0164, 0.0160, 0.020, -1.816],
    ];
    for (const [name, rTop, rBot, len, z] of segs) {
      const mat = new THREE.MeshPhysicalMaterial({ color: 0xcccccc, roughness: 0.4, metalness: 0.05, clearcoat: 0.3, clearcoatRoughness: 0.08, envMapIntensity: 1.0 });
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, len, 24, 1), mat);
      mesh.rotation.x = Math.PI / 2; mesh.position.z = z; mesh.castShadow = true;
      g.add(mesh); parts[name] = { mesh, mat };
    }
    g.userData.parts = parts;
    g.userData.len = 1.826;
    g.userData.skin = null;
    this.cueTexCache = this.cueTexCache || {};
    return g;
  }

  /** v1.3 shop skin: restyle the 3D cue stick (colour · material · inlay pattern) — instant, no reload.
   *  v1.6: skins with a `model` (.glb, CC BY 4.0) swap the whole procedural stick for the real 3D cue. */
  applyCueSkin(skinId) {
    const skin = findSkin('cue', skinId) || CUE_SKINS[0];
    if (!this.cue) return;
    this.cueSkin = skin.id;
    this.cue.userData.skin = skin.id;
    const P = this.cue.userData.parts; if (!P) return;
    if (skin.model) { this._applyCueModel(skin); return; }
    // procedural v1.3 skin → hide any real model, show the built-in sections again
    if (this.cueGlbRoot) { this.cue.remove(this.cueGlbRoot); this.cueGlbRoot = null; this.cueGlbId = null; }
    for (const k in P) P[k].mesh.visible = true;
    const L = skin.look;
    const tex = this._cueTexFor(skin);
    const set = (name, cfg) => {
      const p = P[name]; if (!p) return;
      const m = p.mat;
      if (m.map && m.map !== cfg.map) { /* generated textures are cached per skin — never disposed here */ }
      m.map = cfg.map || null;
      m.color.set(cfg.color || '#ffffff');
      m.roughness = cfg.rough ?? 0.4;
      m.metalness = cfg.metal ?? 0.0;
      m.clearcoat = cfg.clear ?? L.clearcoat ?? 0.3;
      m.clearcoatRoughness = 0.08;
      m.envMapIntensity = L.env ?? 1.0;
      m.needsUpdate = true;
    };
    set('tip', { color: L.tip, rough: L.tipRough ?? 0.85, metal: 0.0, clear: 0.0 });
    set('ferrule', { color: L.ferrule, rough: L.ferruleRough ?? 0.4, metal: L.ferruleMetal ?? 0.0, clear: L.ferruleMetal > 0.5 ? 0.4 : 0.15 });
    set('shaft', { color: '#ffffff', map: tex.shaft, rough: L.shaftRough ?? 0.34, metal: L.shaftMetal ?? 0.04 });
    set('ring', { color: L.ring, rough: L.ringRough ?? 0.28, metal: L.ringMetal ?? 0.9, clear: 0.3 });
    set('forearm', { color: '#ffffff', map: tex.forearm, rough: L.forearmRough ?? 0.32, metal: L.forearmMetal ?? 0.04 });
    set('wrap', { color: '#ffffff', map: tex.wrap, rough: L.wrapRough ?? 0.75, metal: L.wrapMetal ?? 0.0, clear: 0.05 });
    set('butt', { color: '#ffffff', map: tex.butt, rough: L.buttRough ?? 0.34, metal: L.buttMetal ?? 0.04 });
    set('cap', { color: L.ring, rough: L.ringRough ?? 0.28, metal: L.ringMetal ?? 0.9, clear: 0.3 });
  }

  /**
   * v1.6 — real .glb cue skin (Sketchfab, CC BY 4.0).
   * The prepared GLB frame is already the engine frame: tip at origin, butt toward −Z, length 1.47 m.
   * We scale it by `modelScale` (1.2422 → the 1.826 m procedural cue length) and, for the naturally thick
   * Riccardo Berti cue, slim X/Y only (`slimXY` 0.55) so it sits in the hand like a real shaft.
   */
  _applyCueModel(skin) {
    const P = this.cue.userData.parts;
    if (P) for (const k in P) P[k].mesh.visible = false;
    this.cueGlbCache = this.cueGlbCache || {};
    this._cueGlbLoading = this._cueGlbLoading || {};
    const attach = (root) => {
      if (!this.cue || this.cue.userData.skin !== skin.id) return;   // skin changed while the download ran
      if (this.cueGlbRoot && this.cueGlbRoot !== root) this.cue.remove(this.cueGlbRoot);
      const sc = skin.modelScale || 1.2422, slim = skin.slimXY || 1;
      root.scale.set(sc * slim, sc * slim, sc);
      root.position.set(0, 0, 0); root.rotation.set(0, 0, 0);
      root.visible = true;
      if (root.parent !== this.cue) this.cue.add(root);
      this.cueGlbRoot = root; this.cueGlbId = skin.id;
    };
    const cached = this.cueGlbCache[skin.id];
    if (cached) { attach(cached); return; }
    if (this._cueGlbLoading[skin.id]) return;
    this._cueGlbLoading[skin.id] = true;
    const loader = new GLTFLoader();
    loader.load(skin.model, (gltf) => {
      const root = gltf.scene;
      root.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true; o.receiveShadow = false; o.frustumCulled = false;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) { if (!m) continue; m.envMapIntensity = 1.2; m.needsUpdate = true; }
      });
      this.cueGlbCache[skin.id] = root;
      attach(root);
    }, undefined, (e) => { console.warn('[pool] cue model load failed', skin.id, e); this._cueGlbLoading[skin.id] = false; });
  }

  /** Canvas textures for the cue parts of one skin (wood grain · carbon weave · brushed metal · inlay pattern). */
  _cueTexFor(skin) {
    this.cueTexCache = this.cueTexCache || {};
    if (this.cueTexCache[skin.id]) return this.cueTexCache[skin.id];
    const L = skin.look;
    const tex = {
      shaft: makeCanvasTex(256, 256, (ctx, w, h) => drawCueGrain(ctx, w, h, L.shaft, L.shaftMap)),
      forearm: makeCanvasTex(512, 128, (ctx, w, h) => drawCueForearm(ctx, w, h, L)),
      butt: makeCanvasTex(256, 256, (ctx, w, h) => drawCueGrain(ctx, w, h, L.butt, L.buttMap)),
      wrap: makeCanvasTex(128, 64, (ctx, w, h) => drawCueWrap(ctx, w, h, L.wrap, L.wrapMetal)),
    };
    for (const k in tex) { tex[k].wrapS = tex[k].wrapT = THREE.RepeatWrapping; tex[k].anisotropy = 4; tex[k].needsUpdate = true; }
    tex.shaft.repeat.set(1, 3); tex.butt.repeat.set(1, 1); tex.wrap.repeat.set(2, 2);
    this.cueTexCache[skin.id] = tex;
    return tex;
  }

  _buildGuides() {
    const mkLine = (color, opacity = 0.9) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * 64), 3));
      const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthTest: false });
      const l = new THREE.Line(geo, mat); l.frustumCulled = false; l.renderOrder = 5; return l;
    };
    // v1.2: clean aim guides — v1.4: thin, translucent DASHED ribbons (brass / ivory) instead of thick white bars
    // v1.9: round soft dots (not square bars) — a thin translucent dotted line that lets the felt grain show
    const dashTex = (() => {
      const c = document.createElement('canvas'); c.width = 64; c.height = 16; const x = c.getContext('2d');
      x.clearRect(0, 0, 64, 16);
      const g = x.createRadialGradient(32, 8, 1, 32, 8, 8);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.62, 'rgba(255,255,255,0.95)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.beginPath(); x.arc(32, 8, 8, 0, Math.PI * 2); x.fill();
      const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
    })();
    this._dashTex = dashTex;
    const mkRibbon = (color, opacity, order) => {
      const a = dashTex.clone(); a.needsUpdate = true;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, alphaMap: a }));
      m.renderOrder = order; m.frustumCulled = false; m.rotation.x = -Math.PI / 2; m.visible = false; return m;
    };
    this.guideCue = mkRibbon(0xfff6e2, 0.66, 6);        // cue ball path — thin dotted ivory
    // v1.4: object-ball path is solid-thin and FADES OUT toward its clipped end (alpha gradient)
    const fade = (() => {
      const c = document.createElement('canvas'); c.width = 64; c.height = 4; const x = c.getContext('2d');
      const g = x.createLinearGradient(0, 0, 64, 0); g.addColorStop(0, '#ffffff'); g.addColorStop(0.55, '#bbbbbb'); g.addColorStop(1, '#000000');
      x.fillStyle = g; x.fillRect(0, 0, 64, 4);
      const t = new THREE.CanvasTexture(c); t.wrapS = THREE.ClampToEdgeWrapping; return t;
    })();
    this.guideObj = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xe7bd7d, transparent: true, opacity: 0.92, depthTest: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, alphaMap: fade }));
    this.guideObj.renderOrder = 6; this.guideObj.frustumCulled = false; this.guideObj.rotation.x = -Math.PI / 2; this.guideObj.visible = false;
    this.guideCueAfter = mkRibbon(0x9fd8ff, 0.5, 5);    // cue ball after contact
    this.guideGlow = mkRibbon(0xffe7c0, 0.05, 5);       // very soft under-glow of the cue path (barely there)
    this.guideTangent = mkRibbon(0xbfe9ff, 0.5, 5);     // v1.9: cue-ball tangent (separation angle) line at contact
    // opponent's live aim line while it is their turn (online rooms)
    this.remoteLine = mkLine(0xd4a259, 0.95);
    this.remoteLine.visible = false;
    this.remoteDot = new THREE.Mesh(new THREE.SphereGeometry(0.014, 14, 10), new THREE.MeshBasicMaterial({ color: 0xd4a259, transparent: true, opacity: 0.95, depthTest: false }));
    this.remoteDot.renderOrder = 6; this.remoteDot.visible = false;
    // ghost ball: a clean slim white ring + faint disc + translucent 3D ghost sphere (v1.4)
    this.ghost = new THREE.Group();
    const gr = new THREE.Mesh(new THREE.RingGeometry(0.93, 1.0, 48), new THREE.MeshBasicMaterial({ color: 0xfff8ea, transparent: true, opacity: 0.92, depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    gr.rotation.x = -Math.PI / 2; gr.renderOrder = 7; this.ghost.add(gr);
    const gd = new THREE.Mesh(new THREE.CircleGeometry(0.93, 48), new THREE.MeshBasicMaterial({ color: 0xfff4dc, transparent: true, opacity: 0.10, depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    gd.rotation.x = -Math.PI / 2; gd.renderOrder = 6; this.ghost.add(gd);
    const gs = new THREE.Mesh(new THREE.SphereGeometry(0.97, 28, 18), new THREE.MeshPhysicalMaterial({ color: 0xfff6e2, transparent: true, opacity: 0.22, roughness: 0.15, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05, depthWrite: false, envMapIntensity: 1.0 }));
    gs.position.y = 1.0; gs.renderOrder = 7; this.ghost.add(gs);
    this.aimDot = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, toneMapped: false }));
    this.aimDot.renderOrder = 8;
    this.guideGroup.add(this.guideGlow, this.guideCue, this.guideObj, this.guideCueAfter, this.guideTangent, this.ghost, this.aimDot);
    // v1.2: called-pocket ring for the 8 ball (WPA call shot)
    this.callRing = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.005, 10, 40), new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.95, depthTest: false }));
    this.callRing.rotation.x = -Math.PI / 2; this.callRing.renderOrder = 7; this.callRing.visible = false;
    this.scene.add(this.callRing);
  }

  /* =====================================================================================
     v1.4 — UE5-style pool realism: felt bump · cushion AO · pocket metal · ball contact AO · FX bursts
     ===================================================================================== */
  _feltBumpTex(rx = 1, ry = 1) {
    if (!this._feltBumpCache) {
      const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
      const img = x.createImageData(256, 256);
      let seed = 1337;
      const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
      for (let i = 0; i < 256 * 256; i++) {
        // fine woven felt fibre noise: horizontal micro-fibres + speckle
        const px = i % 256, py = (i / 256) | 0;
        const v = 118 + (rnd() - 0.5) * 64 + Math.sin(py * 1.9 + px * 0.07) * 14 + Math.sin(px * 0.5) * 6;
        const g = Math.max(0, Math.min(255, v | 0));
        img.data[i * 4] = g; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = g; img.data[i * 4 + 3] = 255;
      }
      x.putImageData(img, 0, 0);
      this._feltBumpCache = new THREE.CanvasTexture(c);
      this._feltBumpCache.wrapS = this._feltBumpCache.wrapT = THREE.RepeatWrapping;
    }
    const t = this._feltBumpCache.clone(); t.needsUpdate = true; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry);
    return t;
  }

  _buildPoolUE5() {
    const tex = this.app.textures;
    const T = POCKET_TABLE;
    const g = new THREE.Group();
    this.pocketOverlay = g; this.scene.add(g);
    // 1) v1.7 — deep tournament-green WOOL BAIZE: procedural CanvasTexture Albedo + Normal + Roughness
    //    (micro-fuzz · directional nap · slight colour variation · chalk wear at the break spot · head string & spots)
    const bz = this._buildBaizeTextures();
    const P = this.app.pbr || {};
    const cc0FeltN = tiled(P.feltNormal, 2.4, 4.8);
    // v2.0 Wool Felt 극한 파라미터: MeshPhysicalMaterial · roughness ≥ 0.85 · sheen 활성 + CC0 미세 보풀 normal + 절제된 bump
    const clothMat = new THREE.MeshPhysicalMaterial({ map: bz.map, normalMap: cc0FeltN || bz.normalMap, normalScale: new THREE.Vector2(cc0FeltN ? 0.8 : 0.34, cc0FeltN ? 0.8 : 0.34), bumpMap: bz.bumpMap || null, bumpScale: 0.012, roughnessMap: bz.roughnessMap, roughness: 1.0, metalness: 0.0, color: 0xffffff, envMapIntensity: 0.10, sheen: 1.0, sheenRoughness: 0.85, sheenColor: new THREE.Color(0x1f4f33) });
    this.poolClothMat = clothMat;
    const cloth = new THREE.Mesh(new THREE.PlaneGeometry(T.hx * 2, T.hz * 2), clothMat);
    cloth.rotation.x = -Math.PI / 2; cloth.position.set(0, FELT_Y + 0.0012, 0); cloth.receiveShadow = true; cloth.renderOrder = 1;
    g.add(cloth);
    // 2) soft dark AO strips hugging the cushion noses (4 sides) + dark pocket jaws
    const aoStripTex = makeCanvasTex(32, 8, (x, w, h) => {
      const gr = x.createLinearGradient(0, 0, w, 0);
      gr.addColorStop(0, 'rgba(0,0,0,0.62)'); gr.addColorStop(0.55, 'rgba(0,0,0,0.22)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = gr; x.fillRect(0, 0, w, h);
    });
    aoStripTex.wrapS = aoStripTex.wrapT = THREE.ClampToEdgeWrapping;
    const aoMat = () => new THREE.MeshBasicMaterial({ map: aoStripTex, transparent: true, depthWrite: false, toneMapped: false, opacity: 0.9 });
    const stripW = 0.085;
    // build the 4 AO strips: PlaneGeometry(stripW, len) → local x = ACROSS the strip (u: dark at the cushion nose,
    // transparent toward the felt centre) and local y = ALONG the cushion. Flattened with rotation.x = -π/2, then
    // rotation.z turns the "across" axis so u=0 hugs the cushion:
    //   rotZ 0 → +x (left cushion) · π → -x (right) · -π/2 → +z (far) · +π/2 → -z (near)
    // v1.5 FIX (black band): the v1.4 branch for without-alongX rotated the strip a further 90° (rotation.z = π/2)
    // and kept PlaneGeometry(stripW, 2.29), so the two side strips lay 2.29 m long along X across the middle of
    // the table and out into the air (the black band across the side pockets). Now every strip is laid along its
    // own cushion edge, exactly stripW (8.5 cm) deep, inside the table.
    const mkEdge = (len, px, pz, rotZ) => {
      const geo = new THREE.PlaneGeometry(stripW, len);
      const map = aoStripTex.clone(); map.needsUpdate = true;
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false, opacity: 0.9 }));
      m.rotation.x = -Math.PI / 2; m.rotation.z = rotZ;
      m.position.set(px, FELT_Y + 0.0022, pz); m.renderOrder = 2; g.add(m);
    };
    mkEdge(T.hz * 2, -T.hx + stripW / 2, 0, 0);
    mkEdge(T.hz * 2, T.hx - stripW / 2, 0, Math.PI);
    mkEdge(T.hx * 2, 0, -T.hz + stripW / 2, -Math.PI / 2);
    mkEdge(T.hx * 2, 0, T.hz - stripW / 2, Math.PI / 2);
    // pocket-jaw AO discs (soft dark halos around each pocket mouth)
    const aoCircle = makeCanvasTex(96, 96, (x, w, h) => {
      const gr = x.createRadialGradient(w / 2, h / 2, w * 0.22, w / 2, h / 2, w * 0.5);
      gr.addColorStop(0, 'rgba(0,0,0,0.78)'); gr.addColorStop(0.62, 'rgba(0,0,0,0.34)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = gr; x.fillRect(0, 0, w, h);
    });
    this.feltAoTex = aoCircle;
    // 3) pockets: deep dark throat + soft leather rim + slim brass/metallic inner trim (metalness 0.8 · roughness 0.25)
    // v1.9: matte aged leather/rubber rim (no more glossy highlights) + subdued brass trim
    const metalMat = new THREE.MeshStandardMaterial({ color: 0x9c7a3c, roughness: 0.46, metalness: 0.55, envMapIntensity: 0.55 });
    this.pocketMetalMat = metalMat;
    // v2.0 무광 에이징 가죽: CC0 brown_leather (albedo + normal) → 어둡게 틴트한 매트 가죽 포켓 림
    const leaMap = tiled(P.leatherColor, 3, 2);
    const leaN = tiled(P.leatherNormal, 3, 2);
    const leatherMat = new THREE.MeshPhysicalMaterial({ color: leaMap ? 0x4a352b : 0x17100c, map: leaMap || null, normalMap: leaN || null, normalScale: new THREE.Vector2(0.65, 0.65), roughness: 0.94, metalness: 0.0, envMapIntensity: 0.2, sheen: leaMap ? 0.35 : 0.0, sheenRoughness: 0.85, sheenColor: new THREE.Color(0x6a5142) });
    this.pocketLeatherMat = leatherMat;
    const throatMat = new THREE.MeshBasicMaterial({ color: 0x020303, toneMapped: false });
    for (const pk of T.pockets) {
      const ao = new THREE.Mesh(new THREE.PlaneGeometry(pk.R * 2.5, pk.R * 2.5), new THREE.MeshBasicMaterial({ map: aoCircle, transparent: true, depthWrite: false, toneMapped: false, opacity: 0.85 }));
      ao.rotation.x = -Math.PI / 2; ao.position.set(pk.x * 0.9, FELT_Y + 0.0025, pk.z * 0.9); ao.renderOrder = 2; g.add(ao);
      // deep dark mouth
      const throat = new THREE.Mesh(new THREE.CircleGeometry(pk.R * 0.95, 28), throatMat);
      throat.rotation.x = -Math.PI / 2; throat.position.set(pk.x * 0.965, FELT_Y + 0.002, pk.z * 0.965); throat.renderOrder = 2; g.add(throat);
      // leather rim + slim brass inner trim — v1.5: FLUSH inside the pocket mouth at felt height.
      // v1.4 placed them at FELT_Y + 0.03 / +0.04 with the full 0.09 m radius: above the cushion nose they read as
      // floating gold rings on the side pockets and, from the low rail camera, as a bowl sticking out of the corner
      // rail. Measured GLB rail/cushion top = FELT_Y + 0.0539; the rim + ring now fit the mouth (scale 0.62 corner /
      // 0.84 side) with their tops below the cushion top, hugging the pocket opening.
      const big = pk.R > 0.06;
      const rim = new THREE.Mesh(new THREE.TorusGeometry(pk.R * 0.95, Math.min(0.014, pk.R * 0.16), 12, 36), leatherMat);
      rim.rotation.x = Math.PI / 2; rim.position.set(pk.x * 0.96, FELT_Y + 0.004, pk.z * 0.96);
      const rimS = big ? 0.62 : 0.84; rim.scale.set(rimS, rimS, 1); g.add(rim);
      // slim brass inner trim
      const ring = new THREE.Mesh(new THREE.TorusGeometry(pk.R * 0.86, 0.0065, 10, 34), metalMat);
      ring.rotation.x = Math.PI / 2; ring.position.set(pk.x * 0.965, FELT_Y + 0.006, pk.z * 0.965);
      const ringS = big ? 0.60 : 0.72; ring.scale.set(ringS, ringS, 1); g.add(ring);
    }
    // 4) ball contact AO decals (one per ball, created/removed with the ball meshes)
    const aoGrad = makeCanvasTex(64, 64, (x, w, h) => {
      const gr = x.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
      gr.addColorStop(0, 'rgba(0,0,0,0.88)'); gr.addColorStop(0.5, 'rgba(0,0,0,0.5)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = gr; x.fillRect(0, 0, w, h);
    });
    this.ballAoTex = aoGrad;
    this.ballAO = {};
    // 5) spark sprite for break / pocket burst FX
    try { this.sparkTex = new THREE.TextureLoader().load('assets/fx/spark_04.png'); } catch (_) { this.sparkTex = null; }
    this.bursts = [];
  }

  _ballAOPlane(id) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(this.r * 3.3, this.r * 3.3), new THREE.MeshBasicMaterial({ map: this.ballAoTex, transparent: true, depthWrite: false, toneMapped: false, opacity: 0.82 }));
    m.rotation.x = -Math.PI / 2; m.position.y = FELT_Y + 0.0018; m.renderOrder = 3; m.visible = false;
    this.scene.add(m); this.ballAO[id] = m; return m;
  }

  /** Soft 3D spark / glow burst on the felt or at a pocket mouth (v1.7: pooled additive particles). */
  _burst(x, z, color = 0xffd27a, n = 26, power = 1) {
    try {
      if (!this.sparkPool) return;
      const cnt = this._fxCount(n);
      const c = new THREE.Color(color);
      for (let i = 0; i < cnt; i++) {
        const a = Math.random() * Math.PI * 2, sp = (0.25 + Math.random() * 0.75) * power;
        this.sparkPool.spawn(
          x + (Math.random() - 0.5) * 0.012, FELT_Y + 0.03, z + (Math.random() - 0.5) * 0.012,
          Math.cos(a) * sp, 0.35 + Math.random() * 0.85 * power, Math.sin(a) * sp,
          0.42 + Math.random() * 0.26, c.r, c.g, c.b, 3.2, 1.5,
        );
      }
    } catch (_) {}
  }

  _updateFx(dt) {
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i]; b.t += dt;
      const k = b.t / b.life;
      const arr = b.pts.geometry.attributes.position.array;
      for (let j = 0; j < b.vel.length; j++) {
        const v = b.vel[j];
        arr[j * 3] += v.x * dt; arr[j * 3 + 1] += v.y * dt; arr[j * 3 + 2] += v.z * dt;
        v.y -= 3.2 * dt; v.x *= (1 - 1.5 * dt); v.z *= (1 - 1.5 * dt);
      }
      b.pts.geometry.attributes.position.needsUpdate = true;
      b.pts.material.opacity = Math.max(0, 0.95 * (1 - k));
      if (b.t >= b.life) {
        this.scene.remove(b.pts);
        try { b.pts.geometry.dispose(); b.pts.material.dispose(); } catch (_) {}
        this.bursts.splice(i, 1);
      }
    }
    // v1.7 pooled particle emitters (dust motes drift in update() so they also move during hit-stop)
    try { if (this.sparkPool) this.sparkPool.update(dt); } catch (_) {}
    try { if (this.dustPool) this.dustPool.update(dt); } catch (_) {}
  }

  /* =====================================================================================
     v1.7 — Steam-indie PBR resurface · diamond sights · volumetric dust/cones · pooled particles · cinema pass
     ===================================================================================== */
  _fxCount(n) { const low = this.app && this.app.gfxLow; return low ? Math.max(2, Math.round(n * 0.45)) : n; }

  _buildPoolV17() {
    try { this._ressurfaceTable(); } catch (e) { console.warn('[pool] table resurface failed', e); }
    try { this._buildSights(); } catch (e) { console.warn('[pool] sights failed', e); }
    try { this._buildPoolAtmosphere(); } catch (e) { console.warn('[pool] atmosphere failed', e); }
    try { this._buildCinema(); } catch (e) { console.warn('[pool] cinema failed', e); }
  }

  /** v1.7 — procedural wool baize PBR maps (albedo + normal + roughness). One shared set per table. */
  _buildBaizeTextures() {
    if (this._baize) return this._baize;
    const T = POCKET_TABLE; const hx = T.hx, hz = T.hz;
    const W = 512, H = 1024;
    let s = 0x5eed17; const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    const px = (x) => ((x + hx) / (2 * hx)) * W;
    const py = (z) => ((z + hz) / (2 * hz)) * H;   // canvas top row = far end (z = -hz), bottom = near end (z = +hz)

    // ---------- 1) albedo: deep tournament green + wool micro-fuzz + directional nap + chalk wear + markings
    const alb = document.createElement('canvas'); alb.width = W; alb.height = H;
    const a = alb.getContext('2d');
    const bg = a.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#06341c'); bg.addColorStop(0.5, '#083e22'); bg.addColorStop(1, '#06311a');
    a.fillStyle = bg; a.fillRect(0, 0, W, H);
    for (let i = 0; i < 90; i++) {
      const gx = rnd() * W, gy = rnd() * H, r = 30 + rnd() * 110;
      const gr = a.createRadialGradient(gx, gy, 0, gx, gy, r);
      gr.addColorStop(0, rnd() < 0.5 ? 'rgba(30,110,62,0.12)' : 'rgba(2,24,12,0.12)');
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      a.fillStyle = gr; a.fillRect(gx - r, gy - r, r * 2, r * 2);
    }
    for (let i = 0; i < 260; i++) {
      const gx = rnd() * W, gy = rnd() * H, len = 40 + rnd() * 180;
      a.strokeStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.030)' : 'rgba(0,0,0,0.045)';
      a.lineWidth = 1; a.beginPath(); a.moveTo(gx, gy); a.lineTo(gx + (rnd() - 0.5) * 6, gy + len); a.stroke();
    }
    for (let i = 0; i < 7000; i++) {
      const gx = rnd() * W, gy = rnd() * H;
      a.fillStyle = rnd() < 0.5 ? `rgba(210,255,225,${(0.018 + rnd() * 0.04).toFixed(3)})` : `rgba(0,20,10,${(0.02 + rnd() * 0.045).toFixed(3)})`;
      a.fillRect(gx, gy, 1 + rnd() * 1.2, 1 + rnd() * 1.2);
    }
    // v2.0: CC0 Fabric086 felt(ambientCG)를 albedo에 미세 섬유 결로 합성 (overlay · 낮은 알파)
    try {
      const fc = this.app.pbr && this.app.pbr.feltColor && this.app.pbr.feltColor.image;
      if (fc && fc.width) { a.save(); a.globalCompositeOperation = 'overlay'; a.globalAlpha = 0.30; a.drawImage(fc, 0, 0, W, H); a.restore(); }
    } catch (_) {}
    const spot = (x, z, r, alpha) => {
      const g = a.createRadialGradient(px(x), py(z), 0, px(x), py(z), r);
      g.addColorStop(0, `rgba(230,240,230,${alpha})`); g.addColorStop(0.65, `rgba(230,240,230,${(alpha * 0.55).toFixed(3)})`); g.addColorStop(1, 'rgba(230,240,230,0)');
      a.fillStyle = g; a.beginPath(); a.arc(px(x), py(z), r, 0, TAU); a.fill();
    };
    // head string + spots
    const hy = py(hz / 2);
    a.strokeStyle = 'rgba(225,240,225,0.10)'; a.lineWidth = 2; a.beginPath(); a.moveTo(0, hy); a.lineTo(W, hy); a.stroke();
    spot(0, hz / 2, 7, 0.24); spot(0, -hz / 2, 6, 0.20);
    // chalk / break-zone wear around the head spot (very subtle pale dust)
    spot(0, hz / 2, 46, 0.050); spot(0, hz / 2 - 0.16, 70, 0.032);
    for (let i = 0; i < 260; i++) {
      const ang = rnd() * TAU, rr = Math.pow(rnd(), 0.7) * 0.20;
      const x = Math.cos(ang) * rr * 0.8, z = hz / 2 + Math.sin(ang) * rr;
      a.fillStyle = `rgba(190,215,235,${(0.04 + rnd() * 0.05).toFixed(3)})`;
      a.fillRect(px(x), py(z), 1 + rnd() * 1.5, 1 + rnd() * 1.5);
    }
    spot(0, -hz / 2, 36, 0.05);   // faint rack wear at the foot spot
    const map = new THREE.CanvasTexture(alb);
    map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8; map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;

    // ---------- 2) height → tangent-space normal (woven fibre + fuzz)
    const HW = 256, HH = 512;
    let s2 = 0x1234abcd; const r2 = () => { s2 = (Math.imul(s2, 1664525) + 1013904223) >>> 0; return s2 / 4294967296; };
    const hn = new Float32Array(HW * HH);
    for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) {
      const weave = Math.sin(x * 1.9 + Math.sin(y * 0.11) * 1.5) * 0.5 + Math.sin(y * 2.3) * 0.5;
      hn[y * HW + x] = 128 + weave * 5 + (r2() - 0.5) * 16 + Math.sin(x * 0.05 + y * 0.03) * 8;
    }
    const ncv = document.createElement('canvas'); ncv.width = HW; ncv.height = HH;
    const nx = ncv.getContext('2d'); const nimg = nx.createImageData(HW, HH);
    for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) {
      const hl = hn[y * HW + Math.max(0, x - 1)], hr = hn[y * HW + Math.min(HW - 1, x + 1)];
      const hu = hn[Math.max(0, y - 1) * HW + x], hd = hn[Math.min(HH - 1, y + 1) * HW + x];
      const vx = (hl - hr) * 0.075, vy = -(hu - hd) * 0.075, vz = 1.0;
      const l = Math.hypot(vx, vy, vz); const i = (y * HW + x) * 4;
      nimg.data[i] = Math.round((vx / l * 0.5 + 0.5) * 255); nimg.data[i + 1] = Math.round((vy / l * 0.5 + 0.5) * 255);
      nimg.data[i + 2] = Math.round((vz / l * 0.5 + 0.5) * 255); nimg.data[i + 3] = 255;
    }
    nx.putImageData(nimg, 0, 0);
    const normalMap = new THREE.CanvasTexture(ncv);
    normalMap.colorSpace = THREE.NoColorSpace; normalMap.anisotropy = 4; normalMap.wrapS = normalMap.wrapT = THREE.ClampToEdgeWrapping;

    // ---------- 3) roughness (matte wool 0.90–0.96, worn/chalky areas slightly rougher)
    const RW = 128, RH = 256;
    let s3 = 0x0badee; const r3 = () => { s3 = (Math.imul(s3, 1664525) + 1013904223) >>> 0; return s3 / 4294967296; };
    const rcv = document.createElement('canvas'); rcv.width = RW; rcv.height = RH;
    const rx = rcv.getContext('2d'); const rimg = rx.createImageData(RW, RH);
    for (let y = 0; y < RH; y++) for (let x = 0; x < RW; x++) {
      const u = x / RW, v = y / RH;
      const centre = 1 - Math.abs(u - 0.5) * 2;                      // worn 
      const chalk = Math.max(0, 1 - Math.hypot((u - 0.5) * 1.5, (v - 0.75) * 4.5));
      let g = 238 + (r3() - 0.5) * 14 + Math.sin(y * 1.7 + x * 0.2) * 2.5;
      g += chalk * 6 - centre * 8;                                    // chalk dust rougher, polished centre slightly lower
      g = Math.max(224, Math.min(248, g));
      const i = (y * RW + x) * 4;
      rimg.data[i] = rimg.data[i + 1] = rimg.data[i + 2] = Math.round(g); rimg.data[i + 3] = 255;
    }
    rx.putImageData(rimg, 0, 0);
    const roughnessMap = new THREE.CanvasTexture(rcv);
    roughnessMap.colorSpace = THREE.NoColorSpace; roughnessMap.wrapS = roughnessMap.wrapT = THREE.ClampToEdgeWrapping;

    this._baize = { map, normalMap, roughnessMap };
    return this._baize;
  }

  /** v1.7 — procedural varnished walnut / mahogany PBR maps for the wooden frame & rails. Grain runs along U. */
  _buildWalnutTextures() {
    if (this._walnut) return this._walnut;
    // v2.0: CC0 월넛/마호가니 원목 (Poly Haven dark_wood 1K) — 있으면 실제 원목 맵 사용, 없으면 아래 절차적 폴백
    const P = this.app.pbr || {};
    if (P.walnutColor) {
      const map = P.walnutColor.clone(); map.needsUpdate = true; map.wrapS = map.wrapT = THREE.RepeatWrapping; map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
      const normalMap = P.walnutNormal ? P.walnutNormal.clone() : null;
      if (normalMap) { normalMap.needsUpdate = true; normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping; normalMap.colorSpace = THREE.NoColorSpace; normalMap.anisotropy = 4; }
      const roughnessMap = P.walnutRough ? P.walnutRough.clone() : null;
      if (roughnessMap) { roughnessMap.needsUpdate = true; roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping; roughnessMap.colorSpace = THREE.NoColorSpace; roughnessMap.anisotropy = 4; }
      this._walnut = { map, normalMap, roughnessMap, source: 'cc0' };
      return this._walnut;
    }
    const W = 512, H = 256;
    let s = 0x77a1c0; const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    const alb = document.createElement('canvas'); alb.width = W; alb.height = H;
    const a = alb.getContext('2d');
    const bg = a.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#241009'); bg.addColorStop(0.45, '#3d1f0f'); bg.addColorStop(0.7, '#32180c'); bg.addColorStop(1, '#200e08');
    a.fillStyle = bg; a.fillRect(0, 0, W, H);
    // long wavy cathedral grain
    for (let i = 0; i < 150; i++) {
      const y0 = rnd() * H, amp = 2 + rnd() * 7, fr = 0.006 + rnd() * 0.014, ph = rnd() * 6.28;
      a.strokeStyle = rnd() < 0.58 ? `rgba(20,8,3,${(0.10 + rnd() * 0.22).toFixed(3)})` : `rgba(232,160,92,${(0.05 + rnd() * 0.12).toFixed(3)})`;
      a.lineWidth = 0.7 + rnd() * 1.8;
      a.beginPath();
      for (let x = 0; x <= W; x += 8) { const y = y0 + Math.sin(x * fr + ph) * amp; if (x === 0) a.moveTo(x, y); else a.lineTo(x, y); }
      a.stroke();
    }
    // warm mahogany sheen streaks
    for (let i = 0; i < 12; i++) {
      const y0 = rnd() * H;
      const g = a.createLinearGradient(0, y0 - 14, 0, y0 + 14);
      g.addColorStop(0, 'rgba(190,110,52,0)'); g.addColorStop(0.5, `rgba(190,110,52,${(0.06 + rnd() * 0.07).toFixed(3)})`); g.addColorStop(1, 'rgba(190,110,52,0)');
      a.fillStyle = g; a.fillRect(0, y0 - 14, W, 28);
    }
    // pores
    for (let i = 0; i < 900; i++) { a.fillStyle = `rgba(12,5,2,${(0.10 + rnd() * 0.18).toFixed(3)})`; a.fillRect(rnd() * W, rnd() * H, 2 + rnd() * 6, 1); }
    // fine micro scratches on the varnish
    for (let i = 0; i < 26; i++) {
      const x0 = rnd() * W, y0 = rnd() * H, len = 14 + rnd() * 46, ang = (rnd() - 0.5) * 1.6;
      a.strokeStyle = `rgba(255,235,210,${(0.04 + rnd() * 0.08).toFixed(3)})`; a.lineWidth = 0.7;
      a.beginPath(); a.moveTo(x0, y0); a.lineTo(x0 + Math.cos(ang) * len, y0 + Math.sin(ang) * len); a.stroke();
    }
    const map = new THREE.CanvasTexture(alb); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8; map.wrapS = map.wrapT = THREE.RepeatWrapping;

    // normal map: grain ridges + pores
    const HW = 256, HH = 128;
    let s2 = 0x99c0de; const r2 = () => { s2 = (Math.imul(s2, 1664525) + 1013904223) >>> 0; return s2 / 4294967296; };
    const hn = new Float32Array(HW * HH);
    for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) {
      hn[y * HW + x] = Math.sin(y * 0.42 + Math.sin(x * 0.05) * 2.4) * 22 + (r2() - 0.5) * 40;
    }
    const ncv = document.createElement('canvas'); ncv.width = HW; ncv.height = HH;
    const nx = ncv.getContext('2d'); const nimg = nx.createImageData(HW, HH);
    for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) {
      const hl = hn[y * HW + Math.max(0, x - 1)], hr = hn[y * HW + Math.min(HW - 1, x + 1)];
      const hu = hn[Math.max(0, y - 1) * HW + x], hd = hn[Math.min(HH - 1, y + 1) * HW + x];
      const vx = (hl - hr) * 0.10, vy = -(hu - hd) * 0.10, vz = 1.0;
      const l = Math.hypot(vx, vy, vz); const i = (y * HW + x) * 4;
      nimg.data[i] = Math.round((vx / l * 0.5 + 0.5) * 255); nimg.data[i + 1] = Math.round((vy / l * 0.5 + 0.5) * 255);
      nimg.data[i + 2] = Math.round((vz / l * 0.5 + 0.5) * 255); nimg.data[i + 3] = 255;
    }
    nx.putImageData(nimg, 0, 0);
    const normalMap = new THREE.CanvasTexture(ncv); normalMap.colorSpace = THREE.NoColorSpace; normalMap.anisotropy = 4; normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;

    // roughness variation (varnish: 0.26–0.52) + micro scratches
    const RW = 128, RH = 64;
    let s3 = 0x314159; const r3 = () => { s3 = (Math.imul(s3, 1664525) + 1013904223) >>> 0; return s3 / 4294967296; };
    const rcv = document.createElement('canvas'); rcv.width = RW; rcv.height = RH;
    const rx = rcv.getContext('2d'); const rimg = rx.createImageData(RW, RH);
    for (let y = 0; y < RH; y++) for (let x = 0; x < RW; x++) {
      let g = 118 + Math.sin(y * 0.5 + Math.sin(x * 0.09) * 2.2) * 14 + (r3() - 0.5) * 22;
      g = Math.max(82, Math.min(150, g));
      const i = (y * RW + x) * 4;
      rimg.data[i] = rimg.data[i + 1] = rimg.data[i + 2] = Math.round(g); rimg.data[i + 3] = 255;
    }
    rx.putImageData(rimg, 0, 0);
    const roughnessMap = new THREE.CanvasTexture(rcv); roughnessMap.colorSpace = THREE.NoColorSpace; roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;

    this._walnut = { map, normalMap, roughnessMap };
    return this._walnut;
  }

  /** v1.7 — split the single-atlas GLB table into cloth cushions (baize, world-space UVs) and a procedural
   *  varnished walnut frame. Removes the cushion triangles from the original geometry so nothing z-fights. */
  _ressurfaceTable() {
    const mesh = this.tableMesh; if (!mesh || !mesh.geometry) return;
    const geo = mesh.geometry;
    const posA = geo.attributes.position, norA = geo.attributes.normal;
    if (!posA || !norA || !geo.index) return;
    const idx = geo.index.array; const cnt = posA.count;
    mesh.updateWorldMatrix(true, false);
    const mw = mesh.matrixWorld; const nm = new THREE.Matrix3().getNormalMatrix(mw);
    const wp = new Float32Array(cnt * 3), wn = new Float32Array(cnt * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < cnt; i++) {
      v.fromBufferAttribute(posA, i).applyMatrix4(mw); wp[i * 3] = v.x; wp[i * 3 + 1] = v.y; wp[i * 3 + 2] = v.z;
      v.fromBufferAttribute(norA, i).applyMatrix3(nm).normalize(); wn[i * 3] = v.x; wn[i * 3 + 1] = v.y; wn[i * 3 + 2] = v.z;
    }
    const nTri = idx.length / 3;
    const isCush = (a, b, c) => {
      // all three verts in the cushion band (below rail top 0.8078, above the felt) and inside the rail footprint
      for (const k of [a, b, c]) { const y = wp[k * 3 + 1]; if (y < 0.7595 || y > 0.8078) return false; }
      let xmin = 9, xmax = -9, zmin = 9, zmax = -9;
      for (const k of [a, b, c]) { const x = Math.abs(wp[k * 3]), z = Math.abs(wp[k * 3 + 2]); if (x < xmin) xmin = x; if (x > xmax) xmax = x; if (z < zmin) zmin = z; if (z > zmax) zmax = z; }
      // long side cushions (nose ≈ 0.564, rail wall starts 0.6048); ends (nose ≈ 1.124, rail wall 1.156)
      if (xmin >= 0.550 && xmax <= 0.6048 && zmax <= 1.052) return true;
      if (zmin >= 1.108 && zmax <= 1.156 && xmax <= 0.52) return true;
      return false;
    };
    const cPos = [], cNor = [], cUv = [], wPos = [], wNor = [], wUv = [], wIdxRaw = [];
    for (let t = 0; t < nTri; t++) {
      const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
      if (isCush(a, b, c)) {
        for (const k of [a, b, c]) {
          const x = wp[k * 3], y = wp[k * 3 + 1], z = wp[k * 3 + 2], nx = wn[k * 3], ny = wn[k * 3 + 1], nz = wn[k * 3 + 2];
          cPos.push(x, y, z); cNor.push(nx, ny, nz);
          // world-space cloth UVs: along-rail u, across-cushion v (weave follows the rail)
          if (Math.abs(x) > 0.5) cUv.push(z / 0.22 + 0.5, ((y - FELT_Y) + (0.604 - Math.abs(x)) * 0.7) / 0.22);
          else cUv.push(x / 0.22 + 0.5, ((y - FELT_Y) + (1.156 - Math.abs(z)) * 0.7) / 0.22);
        }
      } else {
        for (const k of [a, b, c]) {
          const x = wp[k * 3], y = wp[k * 3 + 1], z = wp[k * 3 + 2], nx = wn[k * 3], ny = wn[k * 3 + 1], nz = wn[k * 3 + 2];
          wPos.push(x, y, z); wNor.push(nx, ny, nz); wIdxRaw.push(a, b, c);
          // wood UVs: grain (u) runs along the long axis of each rail / leg
          let u, vv;
          if (y < 0.70) { u = (x + z) / 0.9; vv = y / 0.16; }
          else if (Math.abs(x) > 0.5 || Math.abs(z) < 1.0) { u = z / 0.9; vv = (ny > 0.55 ? x : y) / 0.16; }
          else { u = x / 0.9; vv = (ny > 0.55 ? z : y) / 0.16; }
          wUv.push(u, vv);
        }
      }
    }
    // cushion cloth mesh (world-space, added to the pocket-table overlay group)
    if (cPos.length) {
      const cgeo = new THREE.BufferGeometry();
      cgeo.setAttribute('position', new THREE.Float32BufferAttribute(cPos, 3));
      cgeo.setAttribute('normal', new THREE.Float32BufferAttribute(cNor, 3));
      cgeo.setAttribute('uv', new THREE.Float32BufferAttribute(cUv, 2));
      cgeo.computeBoundingSphere();
      const bz = this._baize || this._buildBaizeTextures();
      const P2 = this.app.pbr || {};
      const cc0FeltNC = tiled(P2.feltNormal, 4.0, 2.2);
      const cushMat = new THREE.MeshPhysicalMaterial({ map: bz.map, normalMap: cc0FeltNC || bz.normalMap, normalScale: new THREE.Vector2(cc0FeltNC ? 0.85 : 0.42, cc0FeltNC ? 0.85 : 0.42), roughnessMap: bz.roughnessMap, roughness: 1.0, metalness: 0.0, color: 0xe6efe6, envMapIntensity: 0.10, sheen: 1.0, sheenRoughness: 0.85, sheenColor: new THREE.Color(0x1d4a30) });
      this.cushionClothMat = cushMat;
      const cush = new THREE.Mesh(cgeo, cushMat);
      cush.receiveShadow = true; cush.castShadow = false; cush.renderOrder = 1;
      if (this.pocketOverlay) this.pocketOverlay.add(cush); else this.scene.add(cush);
      this.cushionMesh = cush;
    }
    // walnut frame geometry (non-indexed world-space) replaces the atlas mesh
    if (wPos.length) {
      const wgeo = new THREE.BufferGeometry();
      wgeo.setAttribute('position', new THREE.Float32BufferAttribute(wPos, 3));
      wgeo.setAttribute('normal', new THREE.Float32BufferAttribute(wNor, 3));
      wgeo.setAttribute('uv', new THREE.Float32BufferAttribute(wUv, 2));
      wgeo.computeBoundingSphere();
      const wt = this._walnut || this._buildWalnutTextures();
      const walnutMat = new THREE.MeshPhysicalMaterial({
        map: wt.map, normalMap: wt.normalMap, normalScale: new THREE.Vector2(0.4, 0.4), roughnessMap: wt.roughnessMap,
        roughness: wt.source === 'cc0' ? 0.9 : 1.0, metalness: 0.0, clearcoat: 0.55, clearcoatRoughness: 0.16, envMapIntensity: 1.05, color: 0xffffff,
      });
      this.poolWoodMat = walnutMat;
      // NOTE: the GLB mesh sits deep inside a rotated/scaled node hierarchy — the remapped geometry is already in
      // world space, so it lives on a fresh identity-transform mesh in the pocket overlay group and the atlas
      // mesh is simply hidden. (Assigning it back to the GLB mesh would transform it twice.)
      const wood = new THREE.Mesh(wgeo, walnutMat);
      wood.name = 'poolWoodFrame'; wood.castShadow = true; wood.receiveShadow = true; wood.renderOrder = 0;
      if (this.pocketOverlay) this.pocketOverlay.add(wood); else this.scene.add(wood);
      this.woodMesh = wood;
      mesh.visible = false;
    }
  }

  /** v1.7 — mother-of-pearl diamond sights inlaid on the rail tops (6 per long rail · 3 per short rail). */
  _buildSights() {
    const T = POCKET_TABLE;
    const geo = new THREE.CylinderGeometry(0.0068, 0.0072, 0.0016, 4);
    const mat = new THREE.MeshStandardMaterial({ color: 0xf3e8cf, roughness: 0.22, metalness: 0.05, envMapIntensity: 1.15, emissive: 0x2a2418, emissiveIntensity: 0.3 });
    const grp = new THREE.Group(); grp.name = 'railSights';
    const add = (x, z, sx, sz) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, 0.8158, z); m.scale.set(sx, 1, sz); m.rotation.y = Math.PI / 4;
      m.receiveShadow = false; grp.add(m);
    };
    const railX = 0.652, railZ = 1.196;   // measured centres of the flat rail tops (x 0.604..0.696 · z 1.156..1.246)
    for (const sx of [-1, 1]) for (const k of [0.25, 0.5, 0.75]) { add(sx * railX, T.hz * k, 1.7, 0.95); add(sx * railX, -T.hz * k, 1.7, 0.95); }
    for (const sz of [-1, 1]) { add(0, sz * railZ, 0.95, 1.7); add(-T.hx * 0.5, sz * railZ, 0.95, 1.7); add(T.hx * 0.5, sz * railZ, 0.95, 1.7); }
    this.railSights = grp;
    if (this.pocketOverlay) this.pocketOverlay.add(grp); else this.scene.add(grp);
  }

  /** v1.7 — pooled spark/dust emitters, floating dust motes under the pendant + soft volumetric light cones. */
  _buildPoolAtmosphere() {
    this.sparkPool = new ParticlePool(this.scene, { max: 192, size: 0.048, opacity: 0.95, renderOrder: 9 });
    this.dustPool = new ParticlePool(this.scene, { max: 160, size: 0.022, opacity: 0.85, renderOrder: 9 });
    this.dustMotes = new DustMotes(this.scene, {
      count: 56, box: { x: [-0.60, 0.60], y: [FELT_Y + 0.06, FELT_Y + 0.96], z: [-1.12, 1.12] },
      size: 0.010, color: 0xffe4bd, opacity: 0.36,
    });
    this.lightCones = [];
    for (const z of [-0.62, 0, 0.62]) {
      const cone = makeLightCone([0, FELT_Y + 1.03, z], [0, FELT_Y + 0.005, z], 0.022, 0.20, 0xffe0b2, 0.030, 4);
      if (cone) { cone.visible = false; this.scene.add(cone); this.lightCones.push(cone); }
    }
    this._lightBase = {
      spot: this.spotLights.map((l) => l.intensity), rim: this.rimLight ? this.rimLight.intensity : 0, fill: this.fillLight ? this.fillLight.intensity : 0,
    };
  }

  /** v2.0 — 실존 환경 소품: 레일 구석 파란 초크 큐브 · 램프 갓 발광부 · 뒷벽 큐 랙 실루엣 · CC0 빈티지 벽돌/원목 바닥 */
  _buildV20Props() {
    const P = this.app.pbr || {};
    const g = new THREE.Group(); g.name = 'PoolV20Props'; this.scene.add(g); this.propsV20 = g;
    // 1) 파란 초크 큐브 (당구장 레일 구석) + 초크 가루 자국
    const chalkMat = new THREE.MeshPhysicalMaterial({ color: 0x1e63d6, roughness: 0.92, metalness: 0.0, clearcoat: 0.05, clearcoatRoughness: 0.9, envMapIntensity: 0.25, sheen: 0.4, sheenColor: new THREE.Color(0x7fb0ff), sheenRoughness: 0.9 });
    const chalk = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.021, 0.024), chalkMat);
    const cx = 0.652, cz = -1.05;
    chalk.position.set(cx, 0.8158 + 0.0105, cz); chalk.rotation.y = 0.35; chalk.castShadow = true; chalk.receiveShadow = true; g.add(chalk);
    const dustTex = makeCanvasTex(64, 64, (x, w, h) => {
      const gr = x.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
      gr.addColorStop(0, 'rgba(40,110,230,0.42)'); gr.addColorStop(0.6, 'rgba(40,110,230,0.16)'); gr.addColorStop(1, 'rgba(40,110,230,0)');
      x.fillStyle = gr; x.fillRect(0, 0, w, h);
    });
    const smudge = new THREE.Mesh(new THREE.PlaneGeometry(0.10, 0.10), new THREE.MeshBasicMaterial({ map: dustTex, transparent: true, depthWrite: false, toneMapped: false, opacity: 0.8 }));
    smudge.rotation.x = -Math.PI / 2; smudge.position.set(cx + 0.012, 0.8168, cz + 0.03); g.add(smudge);
    this.chalkCube = chalk;
    // 2) 펜던트 램프 갓 아래 실제 발광부 (따뜻한 전구 3개)
    const bulbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffe4b8).multiplyScalar(2.6), toneMapped: true, side: THREE.DoubleSide });
    this.lampBulbs = [];
    for (const z of [-0.62, 0, 0.62]) {
      const bulb = new THREE.Mesh(new THREE.CircleGeometry(0.085, 24), bulbMat);
      bulb.rotation.x = Math.PI / 2; bulb.position.set(0, FELT_Y + 1.02, z);
      g.add(bulb); this.lampBulbs.push(bulb);
    }
    // 3) CC0 어두운 원목 바닥 + 빈티지 벽돌 뒷벽 + 큐 랙 실루엣
    const floorTex = tiled(P.floorColor, 5, 5);
    if (floorTex) {
      const floorMat = new THREE.MeshStandardMaterial({ map: floorTex, color: 0x8a7460, roughness: 0.72, metalness: 0.0, envMapIntensity: 0.3 });
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), floorMat);
      floor.rotation.x = -Math.PI / 2; floor.position.set(0, -0.092, 0); floor.receiveShadow = true;
      g.add(floor); this.poolFloor = floor;
    }
    const wallTex = tiled(P.brickColor, 4.0, 2.0);
    if (wallTex) {
      const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, normalMap: tiled(P.brickNormal, 4.0, 2.0), normalScale: new THREE.Vector2(0.7, 0.7), color: 0x5a4a40, roughness: 0.95, metalness: 0.0, envMapIntensity: 0.22 });
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 2.6), wallMat);
      wall.position.set(0, 1.15, -2.45); g.add(wall); this.poolWall = wall;
    }
    const rack = new THREE.Group();
    const silMat = new THREE.MeshStandardMaterial({ color: 0x140c07, roughness: 0.78, metalness: 0.05, envMapIntensity: 0.25 });
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.25, 0.035), silMat); rack.add(back);
    const railTop = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.045, 0.07), silMat); railTop.position.set(0, 0.50, 0.03); rack.add(railTop);
    const railBot = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.045, 0.07), silMat); railBot.position.set(0, -0.36, 0.03); rack.add(railBot);
    const cueMat = new THREE.MeshStandardMaterial({ color: 0x3a2412, roughness: 0.5, metalness: 0.0, envMapIntensity: 0.35 });
    for (let i = 0; i < 6; i++) {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.0075, 0.014, 1.42, 8), cueMat);
      c.position.set(-0.25 + i * 0.10, 0.04, 0.055); c.rotation.z = (i - 2.5) * 0.012; rack.add(c);
    }
    rack.position.set(-0.92, FELT_Y + 0.98, -2.42); g.add(rack); this.cueRack = rack;
  }

  /** v2.0 — GPU 자원 해제 (지오메트리 · 머티리얼 · 텍스처 · 컴포저 렌더타겟) */
  dispose() {
    try {
      this.scene.traverse((o) => {
        if (o.geometry && o.geometry.dispose) o.geometry.dispose();
        const ms = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
        for (const m of ms) {
          if (!m) continue;
          for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'bumpMap', 'emissiveMap', 'alphaMap', 'clearcoatRoughnessMap', 'aoMap']) {
            const t = m[k]; if (t && t.dispose && !t.userData || (t && t.dispose && t.userData && !t.userData.__shared)) { try { t.dispose && t.dispose(); } catch (_) {} }
          }
          try { if (m.dispose) m.dispose(); } catch (_) {}
        }
      });
    } catch (_) {}
    try { if (this.composer && this.composer.dispose) this.composer.dispose(); } catch (_) {}
    this.composer = null; this.bloomPass = null; this.cinemaPass = null;
  }

  /** v1.7 — post-processing: RenderPass → OutputPass (ACES + sRGB, identical to v1.6 colour) → CinematicPass (vignette + grain). */
  _buildCinema() {
    const renderer = this.app && this.app.renderer; if (!renderer) return;
    const w = this.app.width || innerWidth, h = this.app.height || innerHeight;
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(this.scene, this.camera));
    // v2.0 절제된 Bloom: 높은 threshold · 넓은 radius · 낮은 strength — 램프 발광부/사이트 하이라이트에만 미세하게
    const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.045, 0.62, 2.4);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
    const cpass = makeCinematicPass({ vignette: 0.30, grain: 0.030 });
    composer.addPass(cpass);
    this.composer = composer; this.bloomPass = bloom; this.cinemaPass = cpass;
    this._sizeComposer(w, h);
  }

  _sizeComposer(w, h) {
    if (!this.composer) return;
    try {
      const pr = Math.min(window.devicePixelRatio || 1, (w < 800 || h < 520) ? 1.25 : 1.6);
      this.composer.setPixelRatio(pr);
      this.composer.setSize(w, h);
      if (this.cinemaPass) this.cinemaPass.uniforms.uResolution.value.set(Math.max(1, Math.round(w * pr)), Math.max(1, Math.round(h * pr)));
    } catch (_) {}
  }

  /** v2.1.5 (#49938) — shadow-map budget: the hero spot's 2K shadow map only re-renders while balls / the cue
   *  are moving (strike / roll / sinking). Sitting in aim the table is static → the shadow pass is skipped. */
  _shadowBudget(renderer) {
    try {
      const sm = renderer.shadowMap;
      if (sm.autoUpdate) sm.autoUpdate = false;
      const dyn = (this.state === 'rolling' || this.state === 'striking' || this.state === 'strike' || (this.sinking && this.sinking.length) || this.cueAnim);
      let sig = (this.gfxHigh ? 1 : 0) * 1000003 + (dyn ? ++this._shadowSig : 0);
      if (!dyn) {
        for (let i = 0; i < this.balls.length; i++) {
          const m = this.balls[i] && this.balls[i].mesh; if (!m) continue;
          sig += Math.round(m.position.x * 3000) * 7 + Math.round(m.position.z * 3000) * 11 + Math.round(m.position.y * 3000) * 3;
        }
        sig += (this._gfxShadowStamp = this._gfxShadowStamp || 0);
      }
      if (sig !== this._shadowLast || (this._shadowWarm = (this._shadowWarm || 0) + 1) < 4) { sm.needsUpdate = true; this._shadowLast = sig; }
    } catch (_) {}
  }

  /** Render through the cinematic composer when graphics are HIGH; plain renderer otherwise (or on any failure). */
  render(renderer) {
    this._shadowBudget(renderer);
    if (this.composer && this.gfxHigh !== false && !this.cinemaBroken) {
      try {
        if (this.cinemaPass) this.cinemaPass.uniforms.uTime.value = (typeof performance !== 'undefined' ? performance.now() : 0) * 0.001;
        this.composer.render();
        return;
      } catch (e) { console.warn('[pool] composer render failed — fallback', e); this.cinemaBroken = true; }
    }
    renderer.render(this.scene, this.camera);
  }

  /** v1.7 — one soft light pulse (strong break / 8-ball pocket): spots + rim + fill ramp up and settle back. */
  _pulseLights(amt = 0.26) {
    this.lightPulseAmt = amt; this.lightPulseT = 0.0001; this.lightPulse = 1;
  }

  _updateLightPulse(dt) {
    if (!this.lightPulse || !this._lightBase) return;
    this.lightPulseT += dt;
    const k = this.lightPulseT / this.lightPulseDur;
    let factor = 1;
    if (k >= 1) { this.lightPulse = 0; this.lightPulseT = 0; factor = 1; }
    else factor = 1 + this.lightPulseAmt * Math.sin(Math.PI * k);
    try {
      for (let i = 0; i < this.spotLights.length; i++) this.spotLights[i].intensity = this._lightBase.spot[i] * factor;
      if (this.rimLight) this.rimLight.intensity = this._lightBase.rim * factor;
      if (this.fillLight) this.fillLight.intensity = this._lightBase.fill * factor;
    } catch (_) { this.lightPulse = 0; }
  }

  /** v1.7 — fine chalk dust puffs (pooled). `dirX/dirZ` bias the drift, `spread` widens it. */
  _spawnDustPuff(x, y, z, dirX, dirZ, n, spread, bright) {
    if (!this.dustPool) return;
    const cnt = this._fxCount(n);
    for (let i = 0; i < cnt; i++) {
      const a = Math.random() * Math.PI * 2, sp = spread * (0.25 + Math.random() * 0.9);
      this.dustPool.spawn(
        x + (Math.random() - 0.5) * 0.016, y + Math.random() * 0.012, z + (Math.random() - 0.5) * 0.016,
        dirX * sp + Math.cos(a) * sp * 0.7, 0.05 + Math.random() * 0.22 * bright, dirZ * sp + Math.sin(a) * sp * 0.7,
        0.34 + Math.random() * 0.30, 0.50 * bright, 0.56 * bright, 0.64 * bright, 0.35, 1.6,
      );
    }
  }

  /* -------------------- game lifecycle -------------------- */
  start(mode, opts = {}) {
    this.mode = mode;
    this.kind = POOL_MODES[mode].kind;
    this.table = this.kind === 'carom' ? CAROM_TABLE : POCKET_TABLE;
    this.r = this.table.r;
    this.rules = new PoolRules(mode, opts);
    this.physics = new PoolPhysics(this.table);
    this.rules.setup(this.physics, this.table);
    this.multi = opts.multi ? { slot: opts.slot | 0, names: (opts.names || []).slice() } : null;
    this.remoteAim = null; this.shotSeq = 0; this.placePos = null;
    this.remoteLine.visible = false; this.remoteDot.visible = false;
    this.pocketTableGroup.visible = this.kind === 'pocket';
    if (this.pocketOverlay) this.pocketOverlay.visible = this.kind === 'pocket';
    this._updateLampVisibility();
    this.caromGroup.visible = this.kind === 'carom';
    // ball meshes
    this._clearBallMeshes();
    this.balls = [];
    for (const b of this.physics.balls) this._spawnBallMesh(b);
    // state
    this.state = 'aim';
    this.cameraMode = 'low';
    this.aim = -Math.PI / 2; // toward -z (down the length of both tables)
    this.aimSmooth = this.aim; this.aimLag = 0; this.aiAim = null;
    this.power = 0.55;
    this.spin = { side: 0, vert: 0 };
    this.orbit.az = 0; this.orbit.el = 0.7; this.orbit.dist = this.kind === 'carom' ? 3.2 : 2.75;
    this.sinking = [];
    this.aiPending = false; this.aiTimer = 0;
    this.cueAnim = null;
    this.ballInHand = false;
    this.aimDirty = true;
    this.guide = null;
    this.orbitAzUser = 0; this.orbitElUser = 0;
    this.hard = !!opts.hard;
    this.state = 'aim';
    this.shotCam = null; this._camLock = false;
    this.shake = 0; this.slowmoT = 0;
    // v1.7 resets — hit-stop / match-point slow-mo / light pulse / particles
    this.hitStop = 0; this.timeScale = 1; this.matchSlow = null; this._cineW = 0; this._matchPocket = -1; this._dynFov = 0;
    this.lightPulse = 0; this.lightPulseT = 0;
    try { if (this.sparkPool) this.sparkPool.clear(); if (this.dustPool) this.dustPool.clear(); } catch (_) {}
    try { this._updateLightPulse(99); } catch (_) {}
    this.audioAmbience && this.audioAmbience();
    this._resetCameraBehindCue(true);
    this._pulseTargets();
    this._syncHud();
    this.app.audio.chalk && this.app.audio.chalk();
    if (this.rules.isAI()) this._scheduleAI();
  }

  /** v1.1: 3D home screen — the real table, racked balls and pendant lamp slowly orbiting. */
  enterHome() {
    this.mode = '8ball';
    this.kind = 'pocket';
    this.table = POCKET_TABLE;
    this.r = this.table.r;
    this.rules = new PoolRules('8ball', { solo: true, players: 1 });
    this.physics = new PoolPhysics(this.table);
    this.rules.setup(this.physics, this.table);
    this.multi = null; this.remoteAim = null;
    this.pocketTableGroup.visible = true;
    this.caromGroup.visible = false;
    if (this.pocketOverlay) this.pocketOverlay.visible = true;
    this.cameraMode = 'low';
    this._updateLampVisibility();
    this._clearBallMeshes();
    this.balls = [];
    for (const b of this.physics.balls) this._spawnBallMesh(b);
    // nice looking initial ball orientations
    for (const bm of this.balls) if (bm.id !== 0) bm.mesh.quaternion.setFromEuler(new THREE.Euler(0.3 + bm.id * 0.7, bm.id * 1.3, 0.4));
    this.state = 'home';
    this.cueAnim = null; this.guide = null; this.ballInHand = false;
    this.shotCam = null; this._camLock = false; this.callRing.visible = false;
    this.sinking = []; this.aiPending = false;
    this.cue.visible = false;
    this.guideGroup.visible = false;
    this.remoteLine.visible = false; this.remoteDot.visible = false;
    this.homeT = 0;
    this.orbitAzUser = 0; this.orbitElUser = 0;
    this.aim = -Math.PI / 2;
    this.aimSmooth = this.aim; this.aimLag = 0; this.aiAim = null;
    // v1.7: reset gameplay-feel state for the home diorama
    this.hitStop = 0; this.timeScale = 1; this.matchSlow = null; this._cineW = 0; this._matchPocket = -1; this.shake = 0; this._dynFov = 0;
    this.lightPulse = 0; this.lightPulseT = 0;
    try { if (this.sparkPool) this.sparkPool.clear(); if (this.dustPool) this.dustPool.clear(); this._updateLightPulse(99); } catch (_) {}
    this._updateLampVisibility();
    if (this.camera.parent !== this.scene) this.scene.add(this.camera);
    this._homeCamera(true);
  }

  stop() {
    this._clearBallMeshes();
    this.remoteLine.visible = false; this.remoteDot.visible = false;
    try { if (this.sparkPool) this.sparkPool.clear(); if (this.dustPool) this.dustPool.clear(); } catch (_) {}
    if (this.app.audio.stopLoop) this.app.audio.stopLoop('poolAmb');
  }

  _clearBallMeshes() {
    for (const bm of this.balls) if (bm.mesh) this.ballRoot.remove(bm.mesh);
    for (const s of this.sinking) if (s.mesh) this.ballRoot.remove(s.mesh);
    if (this.ballAO) { for (const id in this.ballAO) { const m = this.ballAO[id]; if (m) { this.scene.remove(m); try { m.geometry.dispose(); m.material.dispose(); } catch (_) {} } } this.ballAO = {}; }
    this.balls = []; this.sinking = [];
  }

  /** Pool ball mesh by id — shared with the hub diorama so geometry/materials are not duplicated. */
  makePocketBallMesh(id) {
    let mesh;
    if (id === 0) {
      const geo = new THREE.SphereGeometry(R_POOL, 48, 32);
      const mat = new THREE.MeshPhysicalMaterial({ map: this.cueBallTex, roughness: 0.05, metalness: 0.0, clearcoat: 1.0, clearcoatRoughness: 0.02, envMapIntensity: 1.6, specularIntensity: 1.0, roughnessMap: (this.app.pbr && this.app.pbr.ballScratch) || null });
      mesh = new THREE.Mesh(geo, mat);
    } else {
      const tpl = this.templates[id];
      mesh = new THREE.Mesh(tpl.geometry, tpl.material);
      mesh.scale.setScalar(R_POOL / tpl.radius);
    }
    mesh.castShadow = true; mesh.receiveShadow = true;
    return mesh;
  }

  _ballMeshFor(b) {
    // returns {mesh, geometryRadius?}
    if (this.kind === 'carom') {
      const geo = new THREE.SphereGeometry(R_CAROM, 48, 32);
      const texKey = b.id === 0 ? 'white' : b.id === 1 ? 'yellow' : 'red';
      const mat = new THREE.MeshPhysicalMaterial({ map: this.plainTex[texKey], roughness: 0.05, metalness: 0.0, clearcoat: 1.0, clearcoatRoughness: 0.02, envMapIntensity: 1.6, specularIntensity: 1.0, roughnessMap: (this.app.pbr && this.app.pbr.ballScratch) || null });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true; mesh.receiveShadow = true;
      return mesh;
    }
    return this.makePocketBallMesh(b.id);
  }

  _spawnBallMesh(b) {
    const mesh = this._ballMeshFor(b);
    mesh.position.set(b.x, FELT_Y + this.r, b.z);
    // random initial orientation so numbers are not all aligned
    if (b.id !== 0) mesh.quaternion.setFromEuler(new THREE.Euler(Math.random() * TAU, Math.random() * TAU, Math.random() * TAU));
    this.ballRoot.add(mesh);
    const ao = this._ballAOPlane(b.id);
    ao.position.set(b.x, FELT_Y + 0.0018, b.z); ao.visible = b.active;
    this.balls.push({ id: b.id, mesh, sunk: false });
  }

  _resetCameraBehindCue(instant = false) {
    // v1.1: low over-the-cue camera, dead-centre behind the cue ball along the aim line
    const cue = this.physics.getBall(this.rules.activeCueId());
    if (!cue) return;
    const portrait = this.portrait;
    const dist = (this.kind === 'carom' ? 1.02 : 0.92) * (portrait ? 1.22 : 1);
    const hgt = (this.kind === 'carom' ? 0.40 : 0.34) * (portrait ? 1.08 : 1);
    const dirX = Math.cos(this.aimSmooth), dirZ = Math.sin(this.aimSmooth);
    const want = new THREE.Vector3(cue.x - dirX * dist, FELT_Y + this.r + hgt, cue.z - dirZ * dist);
    const targetPos = new THREE.Vector3(cue.x + dirX * 1.30, FELT_Y + 0.05, cue.z + dirZ * 1.30);
    if (instant) { this.camView.pos.copy(want); this.camView.tgt.copy(targetPos); }
    this.camGoal = { pos: want, tgt: targetPos };
  }

  /* -------------------- aim guide prediction -------------------- */
  _computeGuide() {
    const cueId = this.rules.activeCueId();
    const cue = this.physics.getBall(cueId);
    if (!cue || !cue.active) { this.guide = null; return; }
    const sim = new PoolPhysics(this.table);
    sim.balls = this.physics.snapshot();
    const speed = powerToSpeed(this.power);
    const dx = Math.cos(this.aimSmooth), dz = Math.sin(this.aimSmooth);
    sim.strike(cueId, dx, dz, speed, this.spin.side, 0.42 + this.spin.vert * 0.85);
    const ev = { hits: [], cushions: [], pockets: [], ballsHit: [] };
    const pts = [[cue.x, cue.z]];
    const dt = 1 / 240;
    let t = 0, stages = 0, objInfo = null, cushionInfo = null;
    let prevCuePos = [cue.x, cue.z];
    let afterHitPt = null;
    const cueAfter = [];
    let objLine = null;
    let lastT = -1;
    let firstBallHit = false;
    const maxStages = 3;
    for (let i = 0; i < 240 * 1.6; i++) {
      sim.step(dt, ev); t += dt;
      const c = sim.getBall(cueId);
      if (stages === 0) {
        pts.push([c.x, c.z]);
      } else if (stages === 1 && cueAfter.length < 30) {
        cueAfter.push([c.x, c.z]);
      }
      let event = false;
      if (ev.hits.length && stages === 0) {
        event = true; stages = 1;
        const h = ev.hits[0]; const otherId = h.a === cueId ? h.b : h.a;
        firstBallHit = true;
        objInfo = { id: otherId, x: h.x, z: h.z, ghostX: c.x, ghostZ: c.z };
        afterHitPt = [c.x, c.z];
        // object ball prediction: clipped ray — stops at the first cushion OR the first other ball it would hit
        const o = sim.getBall(otherId);
        const odx = o.vx, odz = o.vz; const ol = Math.hypot(odx, odz) || 1;
        const dxn = odx / ol, dzn = odz / ol;
        const bx = this.table.hx - this.r - 0.004, bz = this.table.hz - this.r - 0.004;
        let Lmax = 0.34;   // v1.6: short, refined object-ball line
        if (dxn > 1e-6) Lmax = Math.min(Lmax, (bx - o.x) / dxn); else if (dxn < -1e-6) Lmax = Math.min(Lmax, (-bx - o.x) / dxn);
        if (dzn > 1e-6) Lmax = Math.min(Lmax, (bz - o.z) / dzn); else if (dzn < -1e-6) Lmax = Math.min(Lmax, (-bz - o.z) / dzn);
        // stop at any other active ball on the ray (excluding the cue and the object ball)
        for (const ob of sim.balls) {
          if (!ob.active || ob.id === otherId) continue;
          const rx = ob.x - o.x, rz = ob.z - o.z;
          const tp = rx * dxn + rz * dzn;
          if (tp <= 0 || tp > Lmax) continue;
          const perp2 = rx * rx + rz * rz - tp * tp;
          const rr = this.r * 2;
          if (perp2 < rr * rr) { const th = tp - Math.sqrt(rr * rr - perp2); if (th > 0 && th < Lmax) Lmax = th; }
        }
        objLine = { x0: o.x, z0: o.z, dx: dxn, dz: dzn, len: Math.max(0.04, Lmax) };
        // continue sim for cue deflect / object path limited
      } else if (ev.cushions.length && stages === 0) {
        event = true; stages = 1;
        cushionInfo = { nx: ev.cushions[0].nx, nz: ev.cushions[0].nz, x: c.x, z: c.z };
      }
      if (stages >= 1) {
        // after first event: collect a short cue deflection stub (v1.6: 0.20 s → tidy, short guide)
        if (t - lastT > 0.20 && lastT > 0) break;
        if (lastT < 0) lastT = t;
      }
      if (!sim.moving()) break;
    }
    if (!firstBallHit && cushionInfo && cueAfter.length === 0) {
      // direct cushion: the rest of pts is the bounce path (already appended to pts while stages==0 only)
      // re-run: use pts as straight part + append current cue pos segment
      const c = sim.getBall(cueId);
      pts.push([c.x, c.z]);
    }
    // v1.4: clip BOTH predicted lines to the table — they must never poke through a cushion
    const bx = this.table.hx - this.r - 0.002, bz = this.table.hz - this.r - 0.002;
    const clipRect = (p) => [Math.max(-bx, Math.min(bx, p[0])), Math.max(-bz, Math.min(bz, p[1]))];
    if (pts.length >= 2) {
      const a = pts[0]; let b = pts[pts.length - 1];
      // clip segment a→b against the inner rectangle (start is the cue ball, always inside)
      const ex = b[0] - a[0], ez = b[1] - a[1];
      let tmax = 1;
      if (ex > 1e-9) tmax = Math.min(tmax, (bx - a[0]) / ex); else if (ex < -1e-9) tmax = Math.min(tmax, (-bx - a[0]) / ex);
      if (ez > 1e-9) tmax = Math.min(tmax, (bz - a[1]) / ez); else if (ez < -1e-9) tmax = Math.min(tmax, (-bz - a[1]) / ez);
      tmax = Math.max(0, Math.min(1, tmax));
      pts.length = 0; pts.push(a, [a[0] + ex * tmax, a[1] + ez * tmax]);
    }
    if (cueAfter.length > 2) {
      // keep only the part before the first cushion bounce (straight, inside the table)
      let cut = cueAfter.length;
      for (let i = 1; i < cueAfter.length; i++) {
        if (Math.abs(cueAfter[i][0]) > bx || Math.abs(cueAfter[i][1]) > bz) { cut = i; break; }
      }
      cueAfter.length = Math.min(cueAfter.length, cut);
      if (cueAfter.length > 2) cueAfter.splice(2, cueAfter.length - 2, clipRect(cueAfter[cueAfter.length - 1]));
    }
    // v1.6: cap the dashed aim lines to a tidy length (cue line ≤ 0.70 m, after-contact stub ≤ 0.28 m)
    const capLine = (arr, maxL) => {
      if (!arr || arr.length < 2) return;
      let acc = 0;
      for (let i = 1; i < arr.length; i++) {
        const dx = arr[i][0] - arr[i - 1][0], dz = arr[i][1] - arr[i - 1][1]; const seg = Math.hypot(dx, dz);
        if (acc + seg > maxL && seg > 1e-6) { const k = Math.max(0, (maxL - acc) / seg); arr[i] = [arr[i - 1][0] + dx * k, arr[i - 1][1] + dz * k]; arr.length = i + 1; return; }
        acc += seg;
      }
    };
    capLine(pts, 0.70);
    capLine(cueAfter, 0.28);
    this.guide = { pts, cueAfter, objInfo, objLine, cushionInfo };
  }

  _updateGuideMeshes() {
    const g = this.guide;
    // v1.5: guides are shown in EVERY camera mode including the straight-down TOP view (v1.4 had
    // && this.cameraMode !== 'top' here, which silently hid the aim guide in top view).
    const showGuides = this.state === 'aim' && !this.rules.isAI() && !this.ballInHand && this.myTurn() && !this.hard;
    this.guideGroup.visible = showGuides && !!g;
    if (!showGuides || !g) return;
    const y = FELT_Y + 0.005;
    // v1.5 close-ball guard: when the object ball is nearly touching the cue ball (the contact point / ghost ball
    // centre sits within ~2.5 r of the cue ball), the full-size ghost ball used to overlap the cue ball itself.
    // Fade the ghost + short cue segment out in that case and keep the object-ball prediction line.
    let ghostHidden = false;
    if (g.objInfo) {
      const cue = this.physics.getBall(this.rules.activeCueId());
      if (cue && cue.active) {
        const d = Math.hypot(g.objInfo.ghostX - cue.x, g.objInfo.ghostZ - cue.z);
        ghostHidden = d < this.r * 2.5;
        if (g.cueAfter !== undefined && d < this.r * 2.08) g.cueAfter = null;   // no room for an after-contact path
      }
    }
    const ribbon = (mesh, pts, width) => {
      if (!pts || pts.length < 2) { mesh.visible = false; return; }
      const a = pts[0], b = pts[pts.length - 1];
      const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
      if (len < 0.004) { mesh.visible = false; return; }
      mesh.visible = true;
      mesh.position.set((a[0] + b[0]) / 2, mesh === this.guideGlow ? y - 0.001 : y, (a[1] + b[1]) / 2);
      mesh.rotation.z = -Math.atan2(dz, dx);
      mesh.scale.set(len, width, 1);
      // v1.4: dashed pattern follows the real length (≈ 4.6 cm dash + 3.2 cm gap)
      const am = mesh.material.alphaMap;
      if (am) am.repeat.x = Math.max(1, Math.round(len / 0.062));   // v1.9: round dots ≈ 3.6 cm pitch
    };
    ribbon(this.guideGlow, g.pts, 0.030);
    ribbon(this.guideCue, g.pts, 0.0052);
    ribbon(this.guideCueAfter, g.cueAfter, 0.0045);
    if (ghostHidden) { this.guideGlow.visible = false; this.guideCue.visible = false; this.guideCueAfter.visible = false; }
    if (g.objLine) {
      const L = g.objLine.len || 0.4;
      ribbon(this.guideObj, [[g.objLine.x0, g.objLine.z0], [g.objLine.x0 + g.objLine.dx * L, g.objLine.z0 + g.objLine.dz * L]], 0.0056);
      // v1.9: tangent line — the cue ball leaves along the line perpendicular to the object-ball path at the
      // ghost-ball centre (90° separation angle). Drawn both ways, short and faint.
      if (!ghostHidden && g.objInfo) {
        const tx = -g.objLine.dz, tz = g.objLine.dx, TL = 0.14;
        ribbon(this.guideTangent, [[g.objInfo.ghostX - tx * TL, g.objInfo.ghostZ - tz * TL], [g.objInfo.ghostX + tx * TL, g.objInfo.ghostZ + tz * TL]], 0.004);
      } else this.guideTangent.visible = false;
    } else { this.guideObj.visible = false; this.guideTangent.visible = false; }
    if (ghostHidden) {
      this.ghost.visible = false;
    } else if (g.objInfo) {
      this.ghost.visible = true;
      this.ghost.position.set(g.objInfo.ghostX, FELT_Y + 0.008, g.objInfo.ghostZ);
      this.ghost.scale.setScalar(this.r * 1.06);
    } else if (g.cushionInfo) {
      this.ghost.visible = true;
      this.ghost.position.set(g.cushionInfo.x, FELT_Y + 0.008, g.cushionInfo.z);
      this.ghost.scale.setScalar(this.r * 1.06);
    } else this.ghost.visible = false;
  }

  /** v1.2 hard mode: hide the aim guides (aim by feel). Restores them when switched off. */
  toggleGuide() { this.hard = !this.hard; this.aimDirty = true; this.app.audio.play('ui_select', { volume: 0.7 }); this._syncHud(); this.app.onBanner && this.app.onBanner(this.hard ? '하드 모드 — 가이드 숨김' : '가이드 표시', 1.6); }

  /** v2.0.5 — LERP/damping aim: `aim` is the target (drag · ◀▶ · tap · AI · online), `aimSmooth` is what the
   *  cue, aim guide and camera draw. Exponential damping ≈ 50 ms time-constant (was 67 ms): the target angle
   *  sticks to the drag without the over-eager twitch — slow drags are fine, fast swipes catch up in ~0.15 s,
   *  and the ◀▶ micro buttons keep their exact 0.0045 rad step. Tiny residuals snap so nothing drifts. */
  _updateAimSmoothing(dt) {
    const raw = this.aim - this.aimSmooth;
    const d = Math.atan2(Math.sin(raw), Math.cos(raw));            // shortest arc (−π..π)
    const step = Math.max(0, Math.min(0.1, Number(dt) || 0));
    const k = 1 - Math.exp(-step * 20);
    if (Math.abs(d) < 0.000015) { this.aimSmooth = this.aim; this.aimLag = 0; this.aimDirty = true; return; }
    this.aimSmooth += d * k;
    this.aimSmooth = Math.atan2(Math.sin(this.aimSmooth), Math.cos(this.aimSmooth));
    this.aimLag = Math.abs(d) * (1 - k);
    this.aimDirty = true;
  }
  setGuide(hard) { this.hard = !!hard; this.aimDirty = true; this._syncHud(); }

  /* -------------------- HUD sync -------------------- */
  _syncHud() {
    const h = this.rules.hud();
    this.app.onHud({
      mode: this.mode, modeName: POOL_MODES[this.mode].name,
      players: h.players, scores: h.scores, turn: h.turn, turnName: h.turnName, extra: h.extra,
      power: this.power, spin: this.spin, state: this.state, isAI: this.rules.isAI(), ballInHand: this.ballInHand,
      cameraMode: this.cameraMode, myTurn: this.myTurn(), online: !!this.multi,
      mySlot: this.multi ? this.multi.slot : 0,
      onEight: this.rules.phase === 'onEight', calledPocket: this.rules.calledPocket,
      pushOutAvailable: this.rules.pushOutAvailable, pushOutPending: this.rules.pushOutPending,
      shotCall: this.rules.shotCall,
      target: this.rules.target, camLock: !!this._camLock, hard: !!this.hard,
      foulStreak: this.rules.foulStreak ? this.rules.foulStreak[this.rules.turn] : 0,
      // v2.0.5: pull-drag feedback — drag back to the front (0%) = cancelled shot · full power reached
      pullCancel: !!this._pullCancel, fullPull: !!this._pullFull,
      pushOutCalled: this.rules.shotPushOut,
      balls: this.physics ? this.physics.balls.filter((b) => b.active && b.id !== 0).map((b) => b.id) : [],
      // v1.6 pool UX: potted tray + dim-in-place icons + 8-ball solid/stripe grouping
      potted: this.physics ? this.physics.balls.filter((b) => b.pocketed && b.id !== 0).map((b) => b.id) : [],
      allBalls: (this.mode === '9ball' ? [1, 2, 3, 4, 5, 6, 7, 8, 9] : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]),
      groups: (this.mode === '8ball' && this.rules.groups) ? this.rules.groups.slice() : null,
      openTable: this.mode === '8ball' ? !!this.rules.openTable : false,
      phase: this.rules.phase || '',
      bestStreak: this.rules.bestPotStreak || 0,
    });
  }

  /* -------------------- input from DOM buttons -------------------- */
  setPower(v) { if (this.multi && !this.myTurn()) return; this.power = clamp(v, 0.05, 1); this.aimDirty = true; this._syncHud(); }
  setSpin(side, vert) { if (this.multi && !this.myTurn()) return; this.spin.side = clamp(side, -0.5, 0.5); this.spin.vert = clamp(vert, -0.5, 0.5); this.aimDirty = true; this._syncHud(); }
  toggleCamera() { this.cameraMode = this.cameraMode === 'low' ? 'high' : this.cameraMode === 'high' ? 'top' : 'low'; this.aimDirty = true; this._updateLampVisibility(); this._syncHud(); }
  _updateLampVisibility() {
    // v2.1 (#49900): hide the pendant fixture AND its emissive bulbs (v2.0 props) whenever the view is from
    // straight above ('top') or the camera has risen to/above the lamp's lowest point (lampBottomY - 0.15).
    // Lights (spotLights / rim / fill / env) are never touched, so the table keeps its full lighting & shadows.
    const camY = this.camera ? this.camera.position.y : -Infinity;
    const hideY = this._lampHideY !== undefined ? this._lampHideY : (FELT_Y + 0.87);
    const aboveLamp = camY >= hideY;
    const showPendant = this.kind === 'pocket' && this.cameraMode !== 'top' && !this.shotCam && !aboveLamp;
    if (this.lamp) this.lamp.visible = showPendant;
    for (const b of this.lampBulbs || []) { if (b) b.visible = showPendant; }
    // v1.7: the volumetric light cones follow the pendant; the dust motes show in 3D views on HIGH graphics only
    const hi = this.gfxHigh !== false;
    const showCone = hi && showPendant;
    for (const c of this.lightCones || []) c.visible = showCone;
    if (this.dustMotes) this.dustMotes.setEnabled(hi && this.kind === 'pocket' && this.cameraMode !== 'top' && !aboveLamp);
  }
  beginCharge() { if (this.state !== 'aim' || this.rules.isAI() || this.ballInHand || !this.myTurn()) return; this.powerHeld = true; this.powerHoldT = 0; this.powerAtDown = this.power; }
  endCharge() {
    if (!this.powerHeld) return; this.powerHeld = false;
    if (this.state !== 'aim' || this.rules.isAI() || this.ballInHand || !this.myTurn()) return;
    if (this.powerHoldT < 0.09) this.power = 0.5; // quick tap
    this.power = clamp(this.power, 0.08, 1);
    this.shoot();
  }

  shoot() {
    if (this.state !== 'aim' || this.ballInHand || !this.myTurn()) return;
    const cueId = this.rules.activeCueId();
    const cue = this.physics.getBall(cueId);
    if (!cue || !cue.active) return;
    if (this._camLock) return;
    // v1.8: the shot always leaves along the exact target line — snap the damped visual aim so cue & guide match
    this.aimSmooth = this.aim; this.aimLag = 0; this._pullCancel = false; this._pullFull = false;
    this.state = 'striking';
    this.rules.beginShot(this.physics);
    this.shotSeq = this.rules.shots;
    const speed = powerToSpeed(this.power);
    const dx = Math.cos(this.aim), dz = Math.sin(this.aim);
    const vert = 0.42 + this.spin.vert * 0.85;
    this.cueAnim = { t: 0, power: this.power, fired: false, speed, dx, dz, vert, side: this.spin.side, cueId };
    this.aimDirty = true;
    this._syncHud();
    // sound: cue tip strike (v1.4: volume & pitch scale with power — break gets a meatier wood crack)
    const a = this.app.audio;
    // v1.4 layered real one-shots: leather/wood tip tick always, plus the recorded rack crack on a break
    a.play('pool_tip', { volume: 0.38 + this.power * 0.52, rate: 0.92 + this.power * 0.18, cutoff: 5200 + this.power * 7000 });
    // v1.8: mobile haptics — power-proportional short buzz (a break gets the triple pulse); no-op on iOS/desktop
    try {
      const pat = hapticPatternFor(this.power > 0.86 ? 'poolBreak' : 'poolShot', this.power);
      if (pat && typeof a.vibrate === 'function') a.vibrate(pat);
    } catch (_) {}
    if (this.mode !== 'carom' && this.power > 0.86) a.play('pool_break', { volume: 0.52 + this.power * 0.42, rate: 0.95 + Math.random() * 0.08, cutoff: 9000 });
    else if (this.mode === 'carom') a.play('pool_cue', { volume: 0.28 + this.power * 0.3, rate: 0.94 + this.power * 0.1, cutoff: 6500 });
    // v1.7: break-shot feel — stronger proportional shake, soft light pulse on a break, fine chalk dust off the tip.
    // (aim is never touched: shake stays 0 until the cue actually strikes.)
    this.shake = clamp(0.002 + this.power * 0.009, 0.002, 0.012);
    this.hitStop = 0; this.matchSlow = null; this._matchPocket = -1; this.timeScale = 1;
    if (this.kind === 'pocket' && this.power > 0.86) this._pulseLights(0.24);
    const tipX = cue.x + dx * (this.r + 0.004), tipZ = cue.z + dz * (this.r + 0.004);
    this._spawnDustPuff(tipX, FELT_Y + this.r + 0.008, tipZ, dx * 0.25, dz * 0.25, Math.round(6 + this.power * 12), 0.16 + this.power * 0.22, 0.9 + this.power * 0.5);
    if (this.multi) {
      const params = { seq: this.shotSeq, angle: this.aim, power: this.power, side: this.spin.side, vert: this.spin.vert, cueId, place: this.placePos };
      this.placePos = null;
      this.onShot && this.onShot(params);
    }
  }

  _scheduleAI() {
    this.aiPending = true; this.aiAim = null;
    this.aiTimer = 0.60 + Math.random() * 0.30;   // v1.6: snappier AI turn (0.6–0.9 s)
    this.app.onHud && this.app.onBanner('AI 생각 중...', 0.9);
  }

  /** v1.8 — AI humanisation: before the real strike the AI "lines up" with a smooth 0.6–1.1 s drift and
   *  micro-adjustments (fake aim adjustment), then settles exactly on its chosen line and shoots. */
  _beginAIAim() {
    const shot = chooseAIShot(this.rules, this.physics, this.table);
    this.aiPending = false;
    const raw = shot.angle - this.aim;
    this.aiAim = {
      t: 0, dur: 0.6 + Math.random() * 0.5, from: this.aim, delta: Math.atan2(Math.sin(raw), Math.cos(raw)),
      final: shot.angle, shot, ph1: Math.random() * TAU, ph2: Math.random() * TAU, f1: 1.0 + Math.random() * 0.8,
    };
  }
  _updateAIAim(dt) {
    const a = this.aiAim; if (!a) return;
    a.t += dt;
    const k = Math.max(0, Math.min(1, a.t / a.dur));
    const e = 1 - Math.pow(1 - k, 3);                         // ease-out towards the chosen line
    const env = Math.pow(1 - k, 1.4);                         // wobble fades to zero → ends exactly on target
    const wob = (Math.sin(k * Math.PI * 2 * a.f1 + a.ph1) * 0.050 + Math.sin(k * Math.PI * 2 * a.f1 * 2.3 + a.ph2) * 0.022) * env;
    this.aim = a.from + a.delta * e + wob;
    this.aimDirty = true;
    if (a.t >= a.dur) { this.aiAim = null; this.aim = a.final; this._doAIShoot(a.shot); }
  }

  _doAIShoot(preShot) {
    this.aiPending = false; this.aiAim = null;
    const shot = preShot || chooseAIShot(this.rules, this.physics, this.table);
    this.aim = shot.angle;
    this.aimSmooth = this.aim; this.aimLag = 0;
    this.power = speedToPower(shot.power);
    const side = shot.side ?? 0; const vert = (shot.vert ?? 0.42);
    this.spin.side = side; this.spin.vert = clamp((vert - 0.42) / 0.85, -0.5, 0.5);
    this.aimDirty = true;
    if (shot.callPocket != null && this.rules.phase === 'onEight') this.rules.callPocket(shot.callPocket);
    this.cueAnim = { t: 0, power: this.power, fired: false, speed: powerToSpeed(this.power), dx: Math.cos(this.aim), dz: Math.sin(this.aim), vert, side, cueId: this.rules.activeCueId() };
    this.state = 'striking';
    this.rules.beginShot(this.physics);
    this.app.audio.play(this.power > 0.86 ? 'pool_break' : 'pool_cue', { volume: 0.45 + this.power * 0.55 });
    this._syncHud();
  }

  /* -------------------- pointer input -------------------- */
  attachInput(el) {
    if (this._bound) return;
    this._bound = true;
    el.addEventListener('pointerdown', (e) => {
      try { el.setPointerCapture && el.setPointerCapture(e.pointerId); } catch (_) {}   // v2.0.5: guard synthetic/lost pointers
      const p = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), button: e.button, mode: null, power0: this.power, suspended: false, moved: 0 };
      this.pointers.set(e.pointerId, p);
      // v2.0.5 touch hit-zone rule: 1 finger = aim / pull ONLY · 2 fingers (or right mouse) = camera orbit ONLY.
      // When a second finger lands, the first finger is suspended (its mode cleared) so aim & camera never fight.
      if (this.pointers.size >= 2 || e.button === 2) {
        this.orbit.dragging = true; this.orbitPrev = { x: e.clientX, y: e.clientY };
        for (const q of this.pointers.values()) { q.mode = null; q.suspended = true; }
        this._pullCancel = false; this._pullFull = false;
      }
    });
    el.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId); if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (this.orbit.dragging) {
        // orbit camera (2-finger or right mouse) — never touches the aim angle
        this.orbitAzUser = (this.orbitAzUser ?? 0) + dx * 0.006;
        this.orbitElUser = clamp((this.orbitElUser ?? 0) + dy * 0.004, -0.45, 0.55);
        return;
      }
      if (p.suspended) return;   // v2.0.5: finger leftover from a pinch/orbit — ignored until lifted
      if (this.state === 'aim' && !this.rules.isAI() && !this.ballInHand && this.myTurn() && !this._camLock) {
        const tx = e.clientX - p.sx, ty = e.clientY - p.sy;
        p.moved = (p.moved ?? 0) + Math.abs(dx) + Math.abs(dy);
        // v1.4 drag feel: mostly horizontal = fine aim · pull DOWN = pull the cue back (power up), release to strike
        if (!p.mode && p.moved > 9) p.mode = Math.abs(ty) > Math.abs(tx) * 1.15 ? 'pull' : 'aim';
        if (p.mode === 'pull') {
          // v2.0.5 pull curve: 0 → 250 px maps to 0 → 100 % with a soft start (fine low power) and a firm top end.
          // Dragging back to the very front (pull < 14 px · 0%) flags a safe cancel — releasing there never shoots.
          const pull = Math.max(0, ty);
          const t = clamp(pull / 250, 0, 1);
          const ease = t * (0.6 + 0.4 * t);
          this._pullCancel = pull < 14;
          if (this._pullCancel) { this.power = 0.05; this._pullFull = false; }
          else {
            this.setPower(clamp(0.05 + 0.95 * ease, 0.05, 1));
            if (this.power >= 0.99 && !p.fullHit) {   // v2.0.5: full-power entry → short haptic + tension class
              p.fullHit = true; this._pullFull = true;
              try { const a = this.app.audio; const pat = hapticPatternFor('poolTension', 1); if (pat && a && typeof a.vibrate === 'function') a.vibrate(pat); } catch (_) {}
              try { this.app.audio.play('ui_select', { volume: 0.3 }); } catch (_) {}
            } else if (this.power < 0.99) this._pullFull = false;
          }
          this.aimDirty = true; this._syncHud();
        } else {
          // v2.0.5 fine aim drag: three stepped gains — slow drags get pixel-fine (1.1 mrad/px),
          // medium 1.9 mrad/px, fast swipes 2.8 mrad/px so the target angle sticks without twitching.
          const nowT = performance.now(); const dtm = Math.max(8, nowT - (p.tPrev || p.t)); p.tPrev = nowT;
          const speed = Math.abs(dx) / dtm;           // px/ms
          const gain = speed < 0.18 ? 0.0011 : speed < 0.6 ? 0.0019 : 0.0028;
          this.aim += dx * gain;
          this.aimDirty = true;
        }
      }
    });
    const up = (e) => {
      const p = this.pointers.get(e.pointerId);
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.orbit.dragging = false;
      // fingers that were part of an orbit stay parked (suspended) — a fresh touch is needed to aim again
      if (this.pointers.size === 1) { const rest = this.pointers.values().next().value; if (rest) { rest.mode = null; rest.suspended = true; } }
      if (!p) return;
      const dt = performance.now() - p.t;
      const tx = e.clientX - p.sx, ty = e.clientY - p.sy;
      const moved = p.moved ?? Math.hypot(tx, ty);
      if (p.mode === 'pull' && this.state === 'aim' && !this.rules.isAI() && !this.ballInHand && this.myTurn() && !this._camLock) {
        // v2.0.5 safe cancel: released at 0% (front) or dragged back → restore the previous power, no shot
        if (ty < 24 || this._pullCancel) {
          this._pullCancel = false; this._pullFull = false;
          this.power = clamp(p.power0, 0.05, 1); this.aimDirty = true; this._syncHud();
          this.app.onBanner && this.app.onBanner('샷 취소', 1.1);
          return;
        }
        this._pullCancel = false; this._pullFull = false;
        this.setPower(clamp(this.power, 0.05, 1));
        this.shoot();
        return;
      }
      this._pullCancel = false; this._pullFull = false;
      if (moved < 8 && dt < 350 && !p.suspended) this._handleTap(e.clientX, e.clientY, el);
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  _handleTap(cx, cy, el) {
    if (this.state !== 'aim') return;
    if (this.rules.isAI() || !this.myTurn()) return;
    const rect = el.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - rect.left) / rect.width) * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -FELT_Y);
    const pt = new THREE.Vector3();
    if (!ray.ray.intersectPlane(plane, pt)) return;
    const cueId = this.rules.activeCueId();
    const cue = this.physics.getBall(cueId);
    if (!this.ballInHand && this.rules.mode === '8ball' && this.rules.phase === 'onEight' && this.rules.calledPocket === null && this.kind === 'pocket') {
      let bi = -1, bd = 0.16;
      this.table.pockets.forEach((pk, i) => { const d = Math.hypot(pt.x - pk.x, pt.z - pk.z); if (d < bd) { bd = d; bi = i; } });
      if (bi >= 0) { this.callPocket(bi); return; }
    }
    if (this.ballInHand) {
      if (this._validCueSpot(pt.x, pt.z, cueId)) {
        this.physics.place(cueId, pt.x, pt.z);
        this.placePos = { x: +pt.x.toFixed(6), z: +pt.z.toFixed(6) };
        const bm = this.balls.find((b) => b.id === cueId);
        if (bm) { bm.mesh.visible = true; bm.mesh.position.set(pt.x, FELT_Y + this.r, pt.z); bm.sunk = false; }
        this.ballInHand = false; this.rules.ballInHand = false; this.rules.ballInHandKitchen = false;
        this.state = 'aim'; this.aimDirty = true; this._resetCameraBehindCue(false); this._syncHud();
        this.app.audio.play('pool_chalk', { volume: 0.4 });
      }
      return;
    }
    if (this.state === 'aim' && cue && cue.active) {
      const dx = pt.x - cue.x, dz = pt.z - cue.z;
      if (Math.hypot(dx, dz) > 0.04) { this.aim = Math.atan2(dz, dx); this.aimDirty = true; if (this.cameraMode === '3d') this._resetCameraBehindCue(false); }
    }
  }

  _validCueSpot(x, z, cueId) {
    const T = this.table; const r = this.r;
    if (Math.abs(x) > T.hx - r - 0.005 || Math.abs(z) > T.hz - r - 0.005) return false;
    // WPA: after a break foul the cue ball is played from behind the head string (kitchen, z > hz/2)
    if (this.rules && this.rules.ballInHandKitchen && z < T.hz * 0.5 - 1e-6) return false;
    for (const p of T.pockets) if (Math.hypot(x - p.x, z - p.z) < p.R + r) return false;
    for (const b of this.physics.balls) {
      if (!b.active || b.id === cueId) continue;
      if (Math.hypot(x - b.x, z - b.z) < 2 * r + 0.004) return false;
    }
    return true;
  }

  /* -------------------- per-frame update -------------------- */
  update(dt) {
    if (!this.ready || this.state === 'idle') return;
    if (this.state === 'home') {
      this.homeT += dt; this._homeCamera(false);
      try { if (this.dustMotes) this.dustMotes.update(dt); if (this.dustPool) this.dustPool.update(dt); if (this.sparkPool) this.sparkPool.update(dt); } catch (_) {}
      return;
    }
    dt = Math.min(dt, 0.05);
    this.clock += dt;
    // v1.7 — real-time effects keep running even during a hit-stop: light pulse, dust motes
    this._updateLightPulse(dt);
    try { if (this.dustMotes) this.dustMotes.update(dt); } catch (_) {}
    // ---- v1.7 hit-stop (20–45 ms): a tiny freeze-frame on a hard break / pot impact; never during aim
    if (this.hitStop > 0) {
      this.hitStop = Math.max(0, this.hitStop - dt);
      try { if (this.sparkPool) this.sparkPool.update(dt); if (this.dustPool) this.dustPool.update(dt); } catch (_) {}
      this._updateCamera(dt);
      this._applyShake(dt);
      return;
    }
    // power charging (hold)
    if (this.powerHeld && this.state === 'aim') {
      this.powerHoldT += dt;
      this.power = clamp(0.06 + this.powerHoldT / 1.25, 0.06, 1);
      this.app.onHud && this.app.onHud({ power: this.power, charging: true });
    }
    // AI scheduling (v1.8: after the short think → 0.6–1.1 s human-looking aim adjustment → strike)
    if (this.aiPending) {
      this.aiTimer -= dt;
      if (this.aiTimer <= 0 && this.state === 'aim' && !this.ballInHand) this._beginAIAim();
    }
    if (this.aiAim) {
      if (this.state === 'aim' && !this.ballInHand) this._updateAIAim(dt);
      else this.aiAim = null;
    }
    // v1.8: damped aim — the visual aim chases the target angle every frame while aiming
    this._updateAimSmoothing(dt);
    // cue strike animation
    if (this.state === 'striking' && this.cueAnim) {
      const ca = this.cueAnim; ca.t += dt;
      const pullT = 0.28, thrustT = 0.07;
      if (ca.t < pullT) ca.pull = (ca.t / pullT) * (0.12 + 0.30 * ca.power);
      else if (ca.t < pullT + thrustT) ca.pull = (0.12 + 0.30 * ca.power) * (1 - (ca.t - pullT) / thrustT);
      else {
        ca.pull = 0;
        if (!ca.fired) {
          ca.fired = true;
          this.physics.strike(ca.cueId, ca.dx, ca.dz, ca.speed, ca.side, ca.vert);
          this.state = 'rolling';
          this._startShotCamera();
          this._syncHud();
        }
      }
    }
    // physics while rolling (v1.7: match-point 0.30× slow-motion on the deciding 8-ball pot)
    if (this.state === 'rolling') {
      const ev = this._ev || (this._ev = { hits: [], cushions: [], pockets: [], ballsHit: [] });
      let ts = 1;
      const ms = this.matchSlow;
      if (ms) {
        ms.t += dt;
        if (ms.t < ms.hold) ts = 0.30;
        else if (ms.t < ms.hold + ms.ramp) ts = lerp(0.30, 1, (ms.t - ms.hold) / ms.ramp);
        else { this.matchSlow = null; ts = 1; }
      }
      this.timeScale = ts;
      const pdt = dt * ts;
      this.physics.step(pdt, ev);
      this.rules.ingest(ev);
      this._playPoolSounds(ev);
      // v1.6 tempo: once every ball is crawling (< 0.09 m/s) for 0.15 s, stop them & end the shot now
      let vmax = 0;
      for (const pb of this.physics.balls) { if (!pb.active) continue; const sp = Math.hypot(pb.vx, pb.vz); if (sp > vmax) vmax = sp; }
      if (vmax < 0.09) this._slowT += dt; else this._slowT = 0;
      if (vmax < 0.09 && this._slowT > 0.15) {
        for (const pb of this.physics.balls) { if (pb.active && Math.hypot(pb.vx, pb.vz) < 0.12) { pb.vx = 0; pb.vz = 0; pb.wx = 0; pb.wz = 0; pb.wy = 0; } }
        this._slowT = 0; this._finishShot();
      } else if (!this.physics.moving()) this._finishShot();
    }
    // v1.6 pocket drop: ① quickly guide the ball to the pocket mouth centre (inside the opening, never
    // across the green cushion) → ② straight vertical plunge while the ball darkens & shrinks into the hole
    for (let i = this.sinking.length - 1; i >= 0; i--) {
      const s = this.sinking[i]; s.t += dt;
      const SLIDE = 0.10, DROP = 0.34, TOTAL = SLIDE + DROP + 0.06;
      if (s.t < SLIDE) {
        const k = s.t / SLIDE, e = 1 - Math.pow(1 - k, 3);
        s.mesh.position.x = s.sx + (s.tx - s.sx) * e;
        s.mesh.position.z = s.sz + (s.tz - s.sz) * e;
        s.mesh.position.y = s.sy - 0.004 * e;
      } else {
        const kd = Math.min(1, (s.t - SLIDE) / DROP), ed = kd * kd;   // accelerate down like a real drop
        s.mesh.position.x = s.tx; s.mesh.position.z = s.tz;
        s.mesh.position.y = s.sy - 0.004 - 0.20 * ed;
        s.mesh.scale.setScalar(Math.max(0.45, 1 - 0.5 * ed));
        if (s.mat) s.mat.color.copy(s.baseCol).multiplyScalar(Math.max(0.04, 1 - 0.96 * kd));
      }
      s.mesh.rotation.x += dt * 3;
      if (s.t > TOTAL) { s.mesh.visible = false; this.sinking.splice(i, 1); }
    }
    // v1.4: spark / glow bursts
    this._updateFx(dt);
    // sync meshes with physics
    for (const bm of this.balls) {
      const b = this.physics.getBall(bm.id);
      if (!b) continue;
      const m = bm.mesh;
      if (!b.active) {
        if (!bm.sunk) {
          bm.sunk = true;
          const pk = this.table.pockets[b.pocketIndex];
          if (pk) {
            try { if (!bm.sinkMat) { bm.sinkMat = m.material.clone(); bm.sinkBase = m.material.color.clone(); } else { bm.sinkMat.color.copy(bm.sinkBase); } m.material = bm.sinkMat; } catch (_) {}
            this.sinking.push({ mesh: m, t: 0, sx: m.position.x, sy: m.position.y, sz: m.position.z, tx: pk.x, tz: pk.z, mat: bm.sinkMat || null, baseCol: bm.sinkBase || null });
          }
          else m.visible = false;
          const ao = this.ballAO && this.ballAO[bm.id]; if (ao) ao.visible = false;
        }
        continue;
      }
      bm.sunk = false;
      m.visible = true;
      m.position.set(b.x, FELT_Y + this.r, b.z);
      const ao = this.ballAO && this.ballAO[bm.id];
      if (ao) { ao.visible = this.caromGroup.visible ? false : true; ao.position.set(b.x, FELT_Y + 0.0018, b.z); }
      const w = Math.hypot(b.wx, b.wy, b.wz);
      if (w > 1e-4) {
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(b.wx / w, b.wy / w, b.wz / w), w * dt);
        m.quaternion.premultiply(q);
      }
    }
    // aim guide (recomputed whenever the target OR the damped visual aim moved)
    if ((this.aimDirty || this.aimLag > 0.0004) && this.state === 'aim' && !this.rules.isAI() && !this.ballInHand && this.myTurn()) {
      this.aimDirty = false;
      this._computeGuide();
    }
    this._updateGuideMeshes();
    this._updateTargetPulse(dt);
    this._updateCallRing();
    this._updateRemoteAim();
    this._updateCueMesh(dt);
    this._updateCamera(dt);
    // v1.4/v1.7: impact camera shake — proportional to impact speed, quick decay, strictly zero while aiming
    this._applyShake(dt);
  }

  _applyShake(dt) {
    if (this.state === 'aim' || this.state === 'over') { this.shake = 0; return; }
    if (this.shake > 0.0002) {
      const s = this.shake;
      this.camera.position.x += (Math.random() * 2 - 1) * s;
      this.camera.position.y += (Math.random() * 2 - 1) * s;
      this.shake *= Math.exp(-13 * dt);
      if (this.shake < 0.0002) this.shake = 0;
    }
  }

  /** v1.2: highlight the called pocket for the 8 ball */
  _updateCallRing() {
    const r = this.rules; if (!this.callRing) return;
    if (!r || r.mode !== '8ball' || r.phase !== 'onEight' || r.calledPocket === null || r.calledPocket === undefined || this.kind !== 'pocket') { this.callRing.visible = false; return; }
    const pk = this.table.pockets[r.calledPocket]; if (!pk) { this.callRing.visible = false; return; }
    this.callRing.position.set(pk.x * 0.94, FELT_Y + 0.012, pk.z * 0.94);
    this.callRing.visible = true;
  }

  /** v1.2 controls: call the 8-ball pocket / push out (9-ball) */
  callPocket(i) {
    if (this.state !== 'aim' || this.rules.isAI() || !this.myTurn() || this.ballInHand || this._camLock) return;
    if (this.rules.callPocket(i)) { this.aimDirty = true; this.app.audio.play('pool_chalk', { volume: 0.45 }); this._syncHud(); this.app.onBanner && this.app.onBanner(`${POCKET_NAMES[i] || '포켓'} 콜!`, 1.4); }
  }
  togglePushOut() {
    if (this.state !== 'aim' || this.rules.isAI() || !this.myTurn() || this.ballInHand || this._camLock) return;
    if (this.rules.pushOutPending) this.rules.cancelPushOut();
    else if (!this.rules.callPushOut()) return;
    this.app.audio.play('ui_select', { volume: 0.7 });
    this._syncHud();
    this.app.onBanner && this.app.onBanner(this.rules.pushOutPending ? 'PUSH OUT 콜 — 이번 샷은 자유롭게' : 'PUSH OUT 취소', 1.6);
  }

  /** v1.8 — 3D audio: camera-relative stereo pan + gentle distance gain for a point on the table. */
  _spatial(x, z, spread = 0.85) {
    try {
      this.camera.updateMatrixWorld();
      return spatialFromCamera(this.camera, x, FELT_Y + this.r, z, { panSpread: spread, ref: 0.9, rolloff: 0.22, minGain: 0.42 });
    } catch (_) { return { pan: 0, gain: 1 }; }
  }

  _playPoolSounds(ev) {
    const a = this.app.audio; if (!a) return;
    let n = 0;
    for (const h of ev.hits) {
      if (n++ > 4) break;
      const sp = h.speed;
      const name = sp > 2.6 ? 'pool_clack_hi' : sp > 0.9 ? 'pool_clack_med' : 'pool_clack_weak';
      // v1.8: velocity → volume / pitch / filter (slow = dull 'tok', fast = bright 'clack') + x-position stereo pan
      const sx = this._spatial(h.x, h.z, 1.6);
      a.play(name, { volume: clamp(0.25 + sp / 6, 0.2, 1), rate: clamp(0.9 + Math.random() * 0.18 + sp * 0.02, 0.85, 1.25), cutoff: clamp(1800 + sp * 1300, 1800, 9000), pan: sx.pan, atten: sx.gain });
      if (sp > 2.6) a.play('pool_clack_strong', { volume: clamp(0.2 + sp / 9, 0.2, 0.7), rate: clamp(0.86 + Math.random() * 0.16, 0.8, 1.15), pan: sx.pan, atten: sx.gain });
      // v1.4: subtle spark burst on hard ball-ball hits + break
      if (sp > 2.2) {
        this._burst(h.x, h.z, 0xfff0d0, sp > 3.4 ? 22 : 12, clamp(sp / 3.2, 0.6, 1.5));
        this.app.onPoolFx && this.app.onPoolFx({ type: 'hit', speed: sp, x: h.x, z: h.z });
      }
      // v1.7 game feel: speed-proportional camera shake + 20–45 ms hit-stop on a hard impact (break / smash)
      if (sp > 1.1) this.shake = Math.max(this.shake, clamp(sp * 0.0022, 0.0018, 0.012));
      if (sp > 3.0 && this.hitStop <= 0) this.hitStop = clamp(0.02 + (sp - 3.0) * 0.009, 0.02, 0.045);
    }
    for (const c of ev.cushions) {
      if (n++ > 7) break;
      if (c.speed < 0.12) continue;
      const sc = this._spatial(c.x, c.z, 1.6);
      if (c.speed > 1.4) a.play('pool_cushion_heavy', { volume: clamp(0.32 + c.speed / 6, 0.3, 0.92), rate: clamp(0.94 + Math.random() * 0.12, 0.88, 1.1), cutoff: clamp(3200 + c.speed * 1400, 3200, 11000), pan: sc.pan, atten: sc.gain });
      else a.play('pool_cushion', { volume: clamp(0.2 + c.speed / 4.5, 0.15, 0.85), rate: clamp(0.92 + Math.random() * 0.16, 0.85, 1.15), cutoff: 3600, pan: sc.pan, atten: sc.gain });
      // v1.7: fine felt dust kicked up off the cushion + a touch of shake on hard rebounds
      if (c.speed > 1.2) {
        this._spawnDustPuff(c.x, FELT_Y + this.r * 0.9, c.z, -(c.nx || 0) * 0.35, -(c.nz || 0) * 0.35, c.speed > 2.6 ? 7 : 4, 0.14 + c.speed * 0.05, 0.85);
        this.shake = Math.max(this.shake, clamp(c.speed * 0.0016, 0.0015, 0.008));
      }
    }
    for (const p of ev.pockets) {
      const pk = this.table.pockets[p.pocket];
      const pkSp = pk ? this._spatial(pk.x, pk.z, 1.4) : { pan: 0, gain: 1 };
      a.play('pool_pocket_drop', { volume: 0.82, rate: 0.95 + Math.random() * 0.1, pan: pkSp.pan, atten: pkSp.gain });
      a.play('pool_pocket', { volume: 0.45, rate: 0.96 + Math.random() * 0.08, pan: pkSp.pan, atten: pkSp.gain });
      if (pk) {
        this._burst(pk.x * 0.9, pk.z * 0.9, 0xffd27a, 30, 1.35);       // gold ring spark burst at the pocket mouth
        this.shake = Math.max(this.shake, 0.006);
        // v1.7 match-point slow-motion: the deciding 8-ball drop → 0.30× + dramatic pocket-side angle
        if (this.mode === '8ball' && p.id === 8) {
          this.matchSlow = { t: 0, hold: 0.9, ramp: 0.18 };
          this._matchPocket = p.pocket;
          this._pulseLights(0.32);
        }
        this.app.onPoolFx && this.app.onPoolFx({ type: 'pocket', pocket: p.pocket, kind: p.kind, id: p.id, points: this.kind === 'pocket' ? 1 : 0 });
      }
      // v1.3: the return-track rumble loop was removed (continuous hums are banned — clean one-shots only)
    }
  }

  _finishShot() {
    // v1.7 safety: a shot can never end stuck in slow-motion / hit-stop / shake
    this.matchSlow = null; this.timeScale = 1; this.hitStop = 0; this._cineW = 0; this._matchPocket = -1; this.shake = 0; this._dynFov = 0;
    const out = this.rules.endShot(this.physics, this.table);
    this.strikeReturn = out;
    // ball in hand / cue respawn
    const cueId = this.rules.activeCueId();
    const cue = this.physics.getBall(cueId);
    if (out.cueRespawn) {
      const bm = this.balls.find((b) => b.id === cueId);
      this.physics.place(cueId, 0, this.table.hz * 0.56);
      if (bm) { bm.mesh.visible = true; }
    }
    if (this.multi) {
      // online: the striker is the authority — publish the final snapshot, both sides apply it
      if (out.ballInHand || out.cueRespawn) { this.rules.ballInHand = true; }
      const result = this.buildResult(out);
      this.onShotEnd && this.onShotEnd(result);
      this.applyPoolResult(result);
      return;
    }
    if (out.ballInHand || out.cueRespawn) {
      this.ballInHand = true;
      this.rules.ballInHand = true;
      if (this.rules.isAI() || this.rules.mode === 'practice') {
        // AI / practice auto placement
        this._autoPlaceCue();
        this.ballInHand = false; this.rules.ballInHand = false;
      } else {
        this.app.onBanner('큐볼을 놓을 위치를 탭하세요', 2.0);
      }
    }
    if (out.message) this.app.onBanner(out.message, out.gameOver ? 0 : (out.turnChanged ? 1.0 : 1.3));
    this.state = 'aim';
    this.cueAnim = null;
    this.aimDirty = true;
    this._pulseTargets();
    this._resetCameraBehindCue(false);
    this._freezeShotCam();
    this._syncHud();
    if (out.gameOver) {
      this.state = 'over';
      this.app.onGameOver && this.app.onGameOver({ winner: out.winner, message: out.message, mode: this.mode, names: this.multi ? this.multi.names : null });
      return;
    }
    if (this.rules.isAI()) this._scheduleAI();
  }

  /* -------------------- v1.1 online pool sync -------------------- */
  buildResult(out) {
    const r6 = (v) => Math.round(v * 1e6) / 1e6;
    return {
      seq: this.shotSeq,
      balls: this.physics.balls.map((b) => ({ id: b.id, x: r6(b.x), z: r6(b.z), a: b.active ? 1 : 0, p: b.pocketed ? 1 : 0, pi: b.pocketIndex ?? -1 })),
      rules: this.rules.serialize(),
      out: { message: out.message || '', gameOver: !!out.gameOver, winner: out.winner ?? -1, foul: !!out.foul },
    };
  }

  /** Replay an opponent's shot locally (same params → same physics) before the snapshot arrives. */
  beginRemoteShot(p) {
    if (!p) return;
    const cueId = p.cueId ?? this.rules.activeCueId();
    if (p.place) {
      this.physics.place(cueId, p.place.x, p.place.z);
      const bm = this.balls.find((b) => b.id === cueId);
      if (bm) { bm.mesh.visible = true; bm.mesh.position.set(p.place.x, FELT_Y + this.r, p.place.z); bm.sunk = false; }
      this.ballInHand = false; this.rules.ballInHand = false; this.placePos = null;
    }
    this.aim = p.angle; this.aimSmooth = this.aim; this.aimLag = 0; this.aiAim = null; this.power = clamp(p.power, 0.05, 1);
    this.spin = { side: clamp(p.side || 0, -0.5, 0.5), vert: clamp(p.vert || 0, -0.5, 0.5) };
    this.shotSeq = p.seq;
    this.remoteAim = null; this.remoteLine.visible = false; this.remoteDot.visible = false;
    const dx = Math.cos(this.aim), dz = Math.sin(this.aim);
    const vert = 0.42 + this.spin.vert * 0.85;
    this.cueAnim = { t: 0, power: this.power, fired: false, speed: powerToSpeed(this.power), dx, dz, vert, side: this.spin.side, cueId };
    this.state = 'striking';
    this.matchSlow = null; this.timeScale = 1; this.hitStop = 0; this._cineW = 0; this._matchPocket = -1; this.shake = 0;
    this.rules.beginShot(this.physics);
    this.aimDirty = true;
    this.app.audio.play(this.power > 0.86 ? 'pool_break' : 'pool_cue', { volume: 0.35 + this.power * 0.45 });
    this._syncHud();
  }

  /** Apply the striker's authoritative snapshot (both clients end up 100% identical). */
  applyPoolResult(res, opts = {}) {
    if (!res || !res.balls) return;
    this.rules.applyState(res.rules);
    this.physics.balls = res.balls.map((b) => ({
      id: b.id, x: b.x, z: b.z, vx: 0, vz: 0, wx: 0, wy: 0, wz: 0,
      active: !!b.a, pocketed: !!b.p, pocketIndex: b.pi ?? -1,
      ...(b.p ? { pocketX: 0, pocketZ: 0 } : {}),
    }));
    this.sinking.length = 0;
    for (const bm of this.balls) {
      const b = this.physics.getBall(bm.id);
      if (!b) continue;
      if (b.active) {
        bm.sunk = false; bm.mesh.visible = true; bm.mesh.position.set(b.x, FELT_Y + this.r, b.z);
      } else {
        bm.sunk = true; bm.mesh.visible = false;
      }
    }
    const out = res.out || {};
    this.cueAnim = null; this.powerHeld = false; this.placePos = null;
    this.ballInHand = !!this.rules.ballInHand;
    this.state = out.gameOver ? 'over' : 'aim';
    // v1.7: never leave a remote snapshot in slow-motion / hit-stop
    this.matchSlow = null; this.timeScale = 1; this.hitStop = 0; this._cineW = 0; this._matchPocket = -1; this.shake = 0;
    this._freezeShotCam();
    this.aimDirty = true; this.guide = null;
    this._resetCameraBehindCue(false);
    this._syncHud();
    if (!opts.silent) {
      if (this.ballInHand && this.state === 'aim' && this.myTurn()) this.app.onBanner('큐볼을 놓을 위치를 탭하세요', 2.0);
      if (out.message) this.app.onBanner(out.message, out.gameOver ? 0 : 1.0);
      this._pulseTargets();
    }
    if (out.gameOver) {
      this.app.onGameOver && this.app.onGameOver({ winner: out.winner ?? this.rules.winner, message: out.message || '', mode: this.mode, names: this.multi ? this.multi.names : null });
      return;
    }
    if (this.rules.isAI()) this._scheduleAI();
  }

  /** Host's initial table snapshot when the room starts a match. */
  snapshotForStart() {
    return { balls: this.buildResult({}).balls, rules: this.rules.serialize() };
  }

  setRemoteAim(a) { this.remoteAim = a || null; }

  _updateRemoteAim() {
    const rm = this.remoteAim;
    const show = this.multi && !this.myTurn() && this.state === 'aim' && rm && (Date.now() - (rm.t || 0) < 3000);
    if (!show) { this.remoteLine.visible = false; this.remoteDot.visible = false; return; }
    const cue = this.physics.getBall(this.rules.activeCueId());
    if (!cue || !cue.active) { this.remoteLine.visible = false; this.remoteDot.visible = false; return; }
    const a = rm.a;
    const L = 0.26 + (rm.p ?? 0.5) * 0.5;
    const y = FELT_Y + this.r * 1.1;
    const x0 = cue.x + Math.cos(a) * (this.r + 0.01), z0 = cue.z + Math.sin(a) * (this.r + 0.01);
    const x1 = cue.x + Math.cos(a) * (this.r + 0.01 + L), z1 = cue.z + Math.sin(a) * (this.r + 0.01 + L);
    const pos = this.remoteLine.geometry.attributes.position;
    pos.setXYZ(0, x0, y, z0); pos.setXYZ(1, x1, y, z1); pos.needsUpdate = true;
    this.remoteLine.geometry.setDrawRange(0, 2);
    this.remoteLine.visible = true;
    this.remoteDot.position.set(x1, y, z1); this.remoteDot.visible = true;
  }

  _homeCamera(instant) {
    if (this._topBgActive) { this.scene.background = this._bgBeforeTop || this._envBg; this._topBgActive = false; }
    const cam = this.camera;
    const w = this.app.width || innerWidth, h = this.app.height || innerHeight;
    const portrait = w < h;
    const fov = portrait ? 62 : 40;
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
    cam.up.set(0, 1, 0);
    const t = this.homeT;
    const az = 0.58 + Math.sin(t * 0.085) * 0.66;
    const el = 0.44 + Math.sin(t * 0.06) * 0.05;
    const dist = (portrait ? 4.55 : 3.30) + Math.sin(t * 0.05) * (portrait ? 0.22 : 0.14);
    const subj = _pv1.set(0, FELT_Y + 0.06, 0);
    const pos = _pv2.set(Math.sin(az) * Math.cos(el) * dist, FELT_Y + 0.30 + Math.sin(el) * dist, Math.cos(az) * Math.cos(el) * dist);
    const dir = _pv3.copy(subj).sub(pos).normalize();
    const right = _pv4.crossVectors(dir, _UP).normalize();
    const shift = portrait ? 0 : 0.66;
    const tgt = _pv5.copy(subj).addScaledVector(right, -shift);
    cam.position.copy(pos); cam.lookAt(tgt);
    if (instant) { this.camView.pos.copy(pos); this.camView.tgt.copy(tgt); }
  }

  _autoPlaceCue() {
    const cueId = this.rules.activeCueId();
    const T = this.table; const r = this.r;
    const kitchen = !!this.rules.ballInHandKitchen;
    const z0 = kitchen ? T.hz * 0.62 : T.hz * 0.56;
    for (let ring = 0; ring < 6; ring++) {
      const rr = ring * 0.09;
      for (let a = 0; a < 12; a++) {
        const ang = (a / 12) * TAU;
        const x = Math.cos(ang) * rr, z = z0 - 0.25 + Math.sin(ang) * rr;
        if (this._validCueSpot(x, z, cueId)) {
          this.physics.place(cueId, x, z);
          const bm = this.balls.find((b) => b.id === cueId);
          if (bm) bm.mesh.visible = true;
          return;
        }
      }
    }
    this.physics.place(cueId, 0, z0);
    this.rules.ballInHandKitchen = false;
  }

  /* -------------------- v1.6 target-ball pulse (gold ring at the start of my turn) -------------------- */
  _buildTargetPulse() {
    const g = new THREE.Group(); g.visible = false;
    const geo = new THREE.RingGeometry(0.70, 1.0, 40);
    this._pulseRings = [];
    for (let i = 0; i < 16; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0, depthWrite: false, depthTest: false, side: THREE.DoubleSide, toneMapped: false, blending: THREE.AdditiveBlending });
      const m = new THREE.Mesh(geo, mat); m.rotation.x = -Math.PI / 2; m.renderOrder = 8; m.visible = false; g.add(m);
      this._pulseRings.push(m);
    }
    this.targetPulse = g; this.scene.add(g);
  }
  _legalTargetIds() {
    if (!this.rules || !this.physics) return [];
    const r = this.rules, m = this.mode;
    const active = this.physics.balls.filter((b) => b.active && b.id > 0).map((b) => b.id);
    if (m === '8ball') {
      if (r.phase === 'onEight') return active.filter((id) => id === 8);
      const g = r.groups ? r.groups[r.turn] : null;
      if (!r.openTable && g) return active.filter((id) => (g === 'solid' ? id < 8 : id > 8));
      return active.filter((id) => id !== 8);
    }
    if (m === '9ball') { const lo = active.length ? Math.min(...active) : null; return lo != null ? [lo] : []; }
    if (m === '3cushion' || m === '4ball') { const cueId = r.activeCueId(); return active.filter((id) => id !== cueId); }
    return [];
  }
  _pulseTargets() { this.pulseT = 0; }
  _updateTargetPulse(dt) {
    const g = this.targetPulse; if (!g) return;
    const DUR = 1.8;
    const show = this.state === 'aim' && this.myTurn() && !this.rules.isAI() && !this.ballInHand && this.pulseT <= DUR;
    g.visible = !!show;
    if (!show) { if (this.pulseT <= DUR) this.pulseT += dt; return; }
    this.pulseT += dt;
    const t = this.pulseT;
    const ids = this._legalTargetIds();
    const env = Math.min(1, t * 8), fade = Math.max(0, 1 - t / DUR);
    const wave = 0.5 + 0.5 * Math.sin(t * 2 * Math.PI * 2.4 - Math.PI / 2);
    for (let i = 0; i < this._pulseRings.length; i++) {
      const ring = this._pulseRings[i];
      if (i >= ids.length) { ring.visible = false; continue; }
      const b = this.physics.getBall(ids[i]);
      if (!b || !b.active) { ring.visible = false; continue; }
      ring.visible = true;
      const R = this.r * (1.45 + 0.90 * wave);
      ring.position.set(b.x, FELT_Y + 0.006, b.z);
      ring.scale.setScalar(R);
      ring.material.opacity = env * (0.70 + 0.30 * wave) * (0.25 + 0.75 * fade);
    }
  }

  _updateCueMesh(dt) {
    const cueId = this.rules.activeCueId();
    const cue = this.physics.getBall(cueId);
    const aimOk = this.state === 'aim' && this.myTurn() && !this.ballInHand;
    const show = cue && cue.active && ((aimOk && !(this.rules.isAI() && this.aiPending)) || this.state === 'striking');
    this.cue.visible = !!show;
    if (!show) return;
    const dx = Math.cos(this.aimSmooth), dz = Math.sin(this.aimSmooth);
    let pull = 0.02 + (this.power - 0.5) * 0.07;
    if (this.cueAnim) pull = this.cueAnim.pull ?? 0;
    else if (this.powerHeld) pull = (this.power - 0.5) * 0.09 + 0.03;
    // v2.0.5: full-power pull → the cue draws back further and trembles slightly (tension emphasis)
    else if (this._pullFull) pull += 0.03 + 0.006 * Math.sin(performance.now() * 0.045);
    // tip is at local z≈0; the shaft/butt extend toward local -z.
    // v1.1 FIX: rotation.y = atan2(dx, dz) maps local +z onto the aim direction, so the butt sits
    // behind the cue ball (-aimDir) and the blue tip faces the back of the cue ball (+aimDir).
    const g = this.cue;
    g.position.set(cue.x - dx * (this.r + 0.02 + pull), FELT_Y + this.r + 0.016, cue.z - dz * (this.r + 0.02 + pull));
    // the tip meets the ball slightly off-centre for side/vertical spin (matches the spin dial)
    const rx = -dz, rz = dx;   // shooter's right vector
    g.position.x += rx * (this.spin.side * this.r * 0.55) + dx * (-this.spin.vert * this.r * 0.20);
    g.position.z += rz * (this.spin.side * this.r * 0.55) + dz * (-this.spin.vert * this.r * 0.20);
    g.position.y += this.spin.vert * this.r * 0.55;
    g.rotation.set(0, Math.atan2(dx, dz), 0);
    // slight downward tilt toward ball center
    const elev = 0.035;
    g.rotateX(-elev);
  }

  /* -------------------- v1.2 shot-follow camera state machine -------------------- */
  /** Called the instant physics.strike() fires (t0). */
  _startShotCamera() {
    if (this.cameraMode === 'top') { this.shotCam = null; this._camLock = false; return; }
    const cue = this.physics.getBall(this.rules.activeCueId());
    const portrait = this.portrait;
    const dist = (this.kind === 'carom' ? 1.02 : 0.92) * (portrait ? 1.22 : 1);
    const hgt = (this.kind === 'carom' ? 0.40 : 0.34) * (portrait ? 1.08 : 1);
    const dirX = Math.cos(this.aimSmooth), dirZ = Math.sin(this.aimSmooth);
    const az0 = this.aimSmooth + (this.orbitAzUser ?? 0);
    const aimPos = cue && cue.active
      ? new THREE.Vector3(cue.x - Math.cos(az0) * dist, FELT_Y + this.r + hgt, cue.z - Math.sin(az0) * dist)
      : this.camera.position.clone();
    const aimTgt = cue && cue.active
      ? new THREE.Vector3(cue.x + dirX * 1.30, FELT_Y + 0.05, cue.z + dirZ * 1.30)
      : this.camView.tgt.clone();
    const c = this._shotCentroid();
    this.shotCam = {
      phase: 'recoil', t: 0, aimPos, aimTgt, dir: new THREE.Vector3(dirX, 0, dirZ),
      target: c.clone(), pos: aimPos.clone(), tgt: aimTgt.clone(), fov: this.baseFov,
      holdPos: null, holdTgt: null, holdFov: null, holdT: 0, retT: 0,
    };
    this._camLock = false;
    this._updateLampVisibility();
  }

  /** Centre of mass of the moving balls (falls back to the cue ball / last target). */
  _shotCentroid() {
    let n = 0, sx = 0, sz = 0;
    for (const b of this.physics.balls) {
      if (!b.active) continue;
      if (Math.hypot(b.vx, b.vz) > 0.03) { sx += b.x; sz += b.z; n++; }
    }
    if (!n) {
      const cue = this.physics.getBall(this.rules.activeCueId());
      if (cue && cue.active) { sx = cue.x; sz = cue.z; n = 1; }
      else if (this.shotCam) return this.shotCam.target.clone();
    }
    return new THREE.Vector3(sx / Math.max(1, n), FELT_Y + 0.05, sz / Math.max(1, n));
  }

  /** All balls stopped (or the shot ended): 0.45 s hold, then a 0.60 s smoothstep back to the aim view. */
  _freezeShotCam() {
    const sc = this.shotCam; if (!sc) return;
    if (sc.phase === 'hold' || sc.phase === 'return') return;
    sc.phase = 'hold'; sc.holdT = 0;
    sc.holdPos = sc.pos.clone(); sc.holdTgt = sc.tgt.clone(); sc.holdFov = sc.fov;
    this._camLock = true;
    this._syncHud();
  }

  _shotPose(sc, target) {
    const az = this.aimSmooth + Math.PI - 0.30;
    const el = 0.78, dist = this.portrait ? 2.9 : 2.6;
    const p = target.clone().add(new THREE.Vector3(Math.cos(az) * Math.cos(el) * dist, Math.sin(el) * dist, Math.sin(az) * Math.cos(el) * dist));
    return { pos: p, tgt: target.clone(), fov: this.baseFov };
  }

  _updateCamera(dt) {
    const cam = this.camera;
    const T = this.table;
    if (this.state === 'home') return;
    if (this.cameraMode === 'top') {
      // v1.5 — true 90° straight-down top view: camera exactly above the table centre, up vector aligned so the
      // table's long axis runs across the screen (landscape: horizontal · portrait: vertical) and the whole table
      // fills the view with an even margin. The HDRI env background (equirect wrap seam through the nadir) is
      // swapped for a solid dark backdrop in top view so no vertical seam line shows behind the table.
      if (!this._topBgActive) { this._bgBeforeTop = this.scene.background; this._topBgActive = true; }
      if (this.scene.background !== this._topBg) this.scene.background = this._topBg;
      const w = this.app.width, h = this.app.height;
      const landscape = w >= h;
      const halfLen = T.hz + 0.16, halfWid = T.hx + 0.16;
      const fovV = (this.baseFov || 44) * Math.PI / 180;
      const aspect = w / h;
      const fitH = (landscape ? halfWid : halfLen) / Math.tan(fovV / 2) + 0.12;
      const fitW = (landscape ? halfLen : halfWid) / (Math.tan(fovV / 2) * aspect) + 0.12;
      const height = Math.max(fitH, fitW, 1.2);
      if (cam.fov !== this.baseFov) { cam.fov = this.baseFov; cam.updateProjectionMatrix(); }
      cam.position.set(0, FELT_Y + height, 0.00001);
      if (landscape) cam.up.set(-1, 0, 0); else cam.up.set(0, 0, -1);
      cam.lookAt(0, FELT_Y, 0);
      cam.updateMatrixWorld();
      cam.up.set(0, 1, 0);
      this._updateLampVisibility();   // v2.1: top view → pendant + bulbs hidden (no white discs over the table)
      return;
    }
    if (this._topBgActive) { this.scene.background = this._bgBeforeTop || this._envBg; this._topBgActive = false; }
    cam.up.set(0, 1, 0);

    // ---------- v1.2 shot camera: recoil → 3/4 track → hold → return ----------
    const sc = this.shotCam;
    if (sc) {
      sc.t += dt;
      // target chases the moving balls' centroid, clamped to 0.6 m/s
      const c = this._shotCentroid();
      const dx = c.x - sc.target.x, dz = c.z - sc.target.z; const d = Math.hypot(dx, dz);
      if (d > 1e-5) { const st = Math.min(d, 0.6 * dt); sc.target.x += (dx / d) * st; sc.target.z += (dz / d) * st; }
      const portrait = this.portrait;
      if (sc.phase === 'recoil' || sc.phase === 'track') {
        const sp = this._shotPose(sc, sc.target);
        if (sc.t < 0.18) {
          // 0.18 s aim hold + recoil: +d · 0.05 · e^(−14 t)
          if (sc.phase === 'recoil' && sc.t >= 0.18) sc.phase = 'track';
          const rk = 0.05 * Math.exp(-14 * sc.t);
          sc.pos.copy(sc.aimPos).addScaledVector(sc.dir, rk);
          sc.tgt.copy(sc.aimTgt);
          sc.fov = sc.aimFov || this.baseFov;
        } else {
          // 0.90 s smoothstep from the aim pose into the 3/4 tracking pose
          if (sc.phase === 'recoil') sc.phase = 'track';
          const s = Math.max(0, Math.min(1, (sc.t - 0.18) / 0.90));
          const e = s * s * (3 - 2 * s);
          sc.pos.copy(sc.aimPos).lerp(sp.pos, e);
          sc.tgt.copy(sc.aimTgt).lerp(sp.tgt, e);
          sc.fov = lerp(this.baseFov, sp.fov, e);
        }
      } else if (sc.phase === 'hold') {
        sc.holdT += dt;
        sc.pos.copy(sc.holdPos); sc.tgt.copy(sc.holdTgt); sc.fov = sc.holdFov;
        if (sc.holdT >= 0.22) {   // v1.6: quicker return to aim
          // snapshot the current aim pose as the destination for the return leg
          const cue = this.physics.getBall(this.rules.activeCueId());
          const dist = (this.kind === 'carom' ? 1.02 : 0.92) * (portrait ? 1.22 : 1);
          const hgt = (this.kind === 'carom' ? 0.40 : 0.34) * (portrait ? 1.08 : 1);
          const dirX = Math.cos(this.aimSmooth), dirZ = Math.sin(this.aimSmooth);
          const az = this.aimSmooth + (this.orbitAzUser ?? 0);
          sc.retPos = cue && cue.active ? new THREE.Vector3(cue.x - Math.cos(az) * dist, FELT_Y + this.r + hgt, cue.z - Math.sin(az) * dist) : this.camView.pos.clone();
          sc.retTgt = cue && cue.active ? new THREE.Vector3(cue.x + dirX * 1.30, FELT_Y + 0.05, cue.z + dirZ * 1.30) : this.camView.tgt.clone();
          sc.phase = 'return'; sc.retT = 0;
        }
      } else {
        sc.retT += dt;
        const s = Math.max(0, Math.min(1, sc.retT / 0.38));
        const e = s * s * (3 - 2 * s);
        sc.pos.copy(sc.holdPos).lerp(sc.retPos, e);
        sc.tgt.copy(sc.holdTgt).lerp(sc.retTgt, e);
        sc.fov = lerp(sc.holdFov, this.baseFov, e);
        if (s >= 1) {
          this.camView.pos.copy(sc.retPos); this.camView.tgt.copy(sc.retTgt); this.camFov = this.baseFov;
          this.shotCam = null; this._camLock = false;
          this._updateLampVisibility();
          this._syncHud();
        }
      }
      // ---------- v1.7 dynamic FOV: speed widens slightly, closing on a target narrows for tension ----------
      if (sc.phase === 'recoil' || sc.phase === 'track') {
        let vmax = 0, fx0 = 0, fz0 = 0, fvx = 0, fvz = 0;
        for (const b of this.physics.balls) {
          if (!b.active) continue;
          const sp2 = Math.hypot(b.vx, b.vz);
          if (sp2 > vmax) { vmax = sp2; fx0 = b.x; fz0 = b.z; fvx = b.vx / (sp2 || 1); fvz = b.vz / (sp2 || 1); }
        }
        let near = 9;
        if (vmax > 0.35) {
          for (const b of this.physics.balls) {
            if (!b.active) continue;
            const rx = b.x - fx0, rz = b.z - fz0; const tp = rx * fvx + rz * fvz;
            if (tp <= this.r || tp > 1.2) continue;
            if (Math.abs(rx * fvz - rz * fvx) < this.r * 2.1) near = Math.min(near, tp);
          }
          for (const pk of this.table.pockets) {
            const rx = pk.x - fx0, rz = pk.z - fz0; const tp = rx * fvx + rz * fvz;
            if (tp <= 0 || tp > 1.2) continue;
            if (Math.abs(rx * fvz - rz * fvx) < pk.R + this.r * 2) near = Math.min(near, tp);
          }
        }
        const tension = vmax > 0.9 ? clamp(1 - near / 0.6, 0, 1) : 0;
        const widen = clamp(vmax * 0.9, 0, 4.5) * (1 - tension * 0.6);
        const dyn = widen - tension * 2.4;
        this._dynFov = dyn;
        sc.fov = clamp(sc.fov + dyn, 20, 70);
        // ---------- v1.7 match-point slow-motion dramatic angle (pocket-side low camera) ----------
        const wantCine = this.matchSlow ? 1 : 0;
        this._cineW += (wantCine - this._cineW) * (1 - Math.exp(-dt * 7));
        if (this._cineW > 0.003 && this.matchSlow && this._matchPocket >= 0) {
          const pk = this.table.pockets[this._matchPocket];
          if (pk) {
            const tx = pk.x, ty = FELT_Y + 0.04, tz = pk.z;
            const towardX = -pk.x, towardZ = -pk.z; const tl = Math.hypot(towardX, towardZ) || 1;
            const px2 = -towardZ / tl, pz2 = towardX / tl;   // perpendicular (toward the table's long axis side)
            const cx = pk.x + (towardX / tl) * 0.80 + px2 * 0.20, cz = pk.z + (towardZ / tl) * 0.80 + pz2 * 0.20, cy = FELT_Y + 0.34;
            const w = this._cineW;
            sc.pos.x = lerp(sc.pos.x, cx, w); sc.pos.y = lerp(sc.pos.y, cy, w); sc.pos.z = lerp(sc.pos.z, cz, w);
            sc.tgt.x = lerp(sc.tgt.x, tx, w); sc.tgt.y = lerp(sc.tgt.y, ty, w); sc.tgt.z = lerp(sc.tgt.z, tz, w);
            sc.fov = lerp(sc.fov, 40, w);
          }
        }
      } else { this._dynFov = 0; }
      if (Math.abs(cam.fov - sc.fov) > 0.02) { cam.fov = sc.fov; cam.updateProjectionMatrix(); }
      cam.position.copy(sc.pos);
      cam.lookAt(sc.tgt);
      this._updateLampVisibility();   // v2.1: shot camera may rise above the lamp → hide fixture + bulbs
      return;
    }

    if (Math.abs(cam.fov - this.baseFov) > 0.01) { cam.fov = this.baseFov; cam.updateProjectionMatrix(); }
    // 3D views: 'low' = chin-on-cue AIM_LOW, 'high' = 3/4 view
    const goalPos = _pv1, goalTgt = _pv2;
    const cue = this.physics.getBall(this.rules.activeCueId()) || this.physics.getBall(0);
    const dirX = Math.cos(this.aimSmooth), dirZ = Math.sin(this.aimSmooth);
    if (cue && cue.active) {
      if (this.cameraMode === 'low') {
        const az = this.aimSmooth + (this.orbitAzUser ?? 0);
        const dist = (this.kind === 'carom' ? 1.02 : 0.92) * (this.portrait ? 1.22 : 1);
        const hgt = (this.kind === 'carom' ? 0.40 : 0.34) * (this.portrait ? 1.08 : 1);
        goalPos.set(cue.x - Math.cos(az) * dist, FELT_Y + this.r + hgt, cue.z - Math.sin(az) * dist);
        goalTgt.set(cue.x + dirX * 1.30, FELT_Y + 0.05, cue.z + dirZ * 1.30);
      } else {
        const az = this.aimSmooth + 0.62 + (this.orbitAzUser ?? 0);
        const el = clamp(0.64 + (this.orbitElUser ?? 0), 0.3, 1.2);
        const dist = (this.kind === 'carom' ? 2.55 : 2.05) * (this.portrait ? 1.36 : 1);
        goalPos.set(cue.x - Math.cos(az) * Math.cos(el) * dist, FELT_Y + Math.sin(el) * dist, cue.z - Math.sin(az) * Math.cos(el) * dist);
        goalTgt.set(cue.x + dirX * 0.55, FELT_Y + 0.05, cue.z + dirZ * 0.55);
      }
    } else {
      goalPos.copy(this.camView.pos); goalTgt.copy(this.camView.tgt);
    }
    const k = 1 - Math.exp(-dt * 8.0);
    this.camView.pos.lerp(goalPos, k);
    this.camView.tgt.lerp(goalTgt, k);
    cam.position.copy(this.camView.pos);
    cam.lookAt(this.camView.tgt);
    this._updateLampVisibility();   // v2.1: camera-height check every frame (orbit / 3/4 above lamp → hidden)
  }

  /** v1.5 graphics quality (높음/낮음) — applied instantly without reload. v1.7: cinematic pass / dust / cones toggle too. */
  setGfxQuality(high) {
    this.gfxHigh = !!high;
    this._gfxShadowStamp = (this._gfxShadowStamp || 0) + 1000000;   // v2.1.5: next frame refreshes the shadow map
    // v1.7: low graphics turns the vignette+grain pass and the volumetric layer OFF (plain render, zero cost)
    try { if (this.cinemaPass) this.cinemaPass.enabled = this.gfxHigh; } catch (_) {}
    try { if (this.bloomPass) this.bloomPass.enabled = this.gfxHigh; } catch (_) {}
    try { if (this.sparkPool) this.sparkPool.setEnabled(true); if (this.dustPool) this.dustPool.setEnabled(true); } catch (_) {}
    try { this._updateLampVisibility(); } catch (_) {}
    const size = this.gfxHigh ? (this.app.isMobile ? 1024 : 2048) : 1024;
    for (const sp of this.spotLights || []) {
      if (!sp.castShadow || !sp.shadow) continue;
      if (sp.shadow.mapSize.x !== size) {
        sp.shadow.mapSize.set(size, size);
        if (sp.shadow.map) { try { sp.shadow.map.dispose(); } catch (_) {} sp.shadow.map = null; }
        sp.shadow.needsUpdate = true;
      }
    }
    const aniso = this.gfxHigh ? Math.min(8, this.app.maxAniso || 8) : 2;
    try { for (const k in (this.app.textures || {})) { const t = this.app.textures[k]; if (t && 'anisotropy' in t) { t.anisotropy = aniso; t.needsUpdate = true; } } } catch (_) {}
    try { for (const id in (this.templates || {})) { const m = this.templates[id].material; if (m && m.map) m.map.anisotropy = aniso; } } catch (_) {}
    try { if (this.poolClothMat && this.poolClothMat.map) { this.poolClothMat.map.anisotropy = aniso; this.poolClothMat.map.needsUpdate = true; } } catch (_) {}
    try { if (this.cushionClothMat && this.cushionClothMat.map) this.cushionClothMat.map.anisotropy = aniso; } catch (_) {}
    try { if (this.poolWoodMat && this.poolWoodMat.map) this.poolWoodMat.map.anisotropy = aniso; } catch (_) {}
  }

  resize(w, h, dpr) {
    // v1.8: defensive resize — NaN / zero / negative sizes (iOS rotation glitches) can never break the camera
    w = Number(w); h = Number(h);
    if (!Number.isFinite(w) || w <= 0) w = Math.max(1, this.app.width || 1);
    if (!Number.isFinite(h) || h <= 0) h = Math.max(1, this.app.height || 1);
    this.camera.aspect = w / h;
    this.portrait = w < h;
    this.baseFov = this.portrait ? 58 : 45;   // v1.9: +2~3° over v1.8 (56/42) — pocket mouths & corners never hidden behind the HUD
    if (this.cameraMode !== 'top' && this.state !== 'home') this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
    this._sizeComposer(w, h);
    // v1.1: on phone portrait the 3-lamp pendant hung too low in frame — lift & shrink it slightly
    if (this.lamp && this.lampBaseScale) {
      this.lamp.position.y = FELT_Y + 1.47 + (this.portrait ? 0.34 : 0);
      this.lamp.scale.copy(this.lampBaseScale).multiplyScalar(this.portrait ? 0.88 : 1);
    }
  }
}
