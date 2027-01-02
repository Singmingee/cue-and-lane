/*
 * CUE & LANE v1.2 — 3D bowling presentation on the real 4-lane "Bowling Club" (tiunov.se, CC BY 4.0).
 *  - The whole club (4 lanes, ball returns, 4 monitors, seating) is the play + home stage.
 *  - The playable lane L2 is shifted to x = 0 and the club is scaled in X so the lane mesh is EXACTLY
 *    LANE.width (1.054 m); the pin-deck / back-wall geometry behind the head pin is stretched so the
 *    deck ends at the USBC 19.16 m (head pin stays at 18.288 m).
 *  - Static pins of L2 are hidden → our USBC 13-station Lathe pins + Rapier hulls play on the deck.
 *  - 4 monitors: per-lane material clones. The play-lane monitor shows a crisp CanvasTexture scoreboard
 *    (classic / team league) and, on a gag outcome, a logo + typography + particle show painted into the
 *    same canvas (OpenGameArt M_*.png logos — no AI art). setShowMedia(kind, url) swaps in a downloaded
 *    GIF / image / video for any kind.
 *  - Camera v1.2: approach (FOV 30/34) → tracking dolly zoom (FOV 24) → impact crossfade (0.30 s, FOV 30→26)
 *    → 0.30× slow-mo (0.55 s + 0.15 s ramp) → 3D monitor zoom (v1.9.6: 0.52 s in / 0.55 s out).
 */
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/jsm/loaders/GLTFLoader.js';
import { BowlingPhysics, LANE, BALL_R, DECK_FIT, pinLatheProfile, pinSpots, ballSpeed, BOWL_SPEED, OIL_PATTERNS, oilLane, hookArcX } from './bowling-physics.js?v=2.1.5';
import { BowlingRules, SPARE_STAGES, pinX } from './bowling-rules.js?v=2.1.5';
import { CRT_SOUNDS, JINGLE_VOL, panFromX, hapticPatternFor } from './audio.js?v=2.1.5';
import { BALL_SKINS, findSkin } from './skins.js?v=2.1.5';
import { RETRO_POOLS, pickRetroClip, FunnyPicker, RETRO_FADE_SEC } from './funny-anims.js?v=2.1.5';
import { bowlingAIShot } from './bowling-ai.js?v=2.1.5';
import { EffectComposer } from '../vendor/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../vendor/jsm/postprocessing/OutputPass.js';
import { makeCinematicPass, ParticlePool, DustMotes, makeLightCone } from './cinema.js?v=2.1.5';
import { PlanarReflection } from './planar-reflect.js?v=2.1.5';
import { tiled } from './pbr-env.js?v=2.1.5';
import { pickShowKind, showOptionsFor, isBeerFrame, isCleanGame } from './bowl-outcome.js?v=2.1.5';

/* ---------------- Bowling Club model layout (assets/models/bowling_club_layout.json) ---------------- */
const CLUB = {
  playLane: 1,                 // 0-based index into the L1..L4 arrays → L2 = the open, centre pair lane
  laneCentreX: [-2.5692, -0.8435, 0.8436, 2.5692],  // monitor / lane centres in the model frame (L1..L4)
  laneWidthL2: 0.9413,         // visual lane width of L2 (LED strip to LED strip)
  laneCX: -0.8391,             // L2 centre x in the model frame
  headPinZ: -18.288,
  staticPins: ['Bowling_pin012', 'Bowling_pin010', 'Bowling_pin011', 'Bowling_pin007', 'Bowling_pin008', 'Bowling_pin009', 'Bowling_pin001', 'Bowling_pin002', 'Bowling_pin004', 'Bowling_pin006'],
  shutters: ['PinDeckShutter_L1', 'PinDeckShutter_L3', 'PinDeckShutter_L4'],
  monitorY: 1.2479, monitorZ: -17.6244, monitorW: 0.8703, monitorH: 0.555,
  signY: 1.7817, signZ: -17.6055, signW: 0.8948, signH: 0.2796,
};
const CLUB_SX = LANE.width / CLUB.laneWidthL2;          // 1.11973 → visual lane width == physics LANE.width
const CLUB_OFFX = -CLUB.laneCX * CLUB_SX;               // shift so lane L2's centre lands on x = 0
const CLUB_DECK_K = 1.5035;                             // pin deck/back wall stretch behind the head pin
const DECK = { rackZ: LANE.headPinZ - 0.35, sweepInZ: LANE.headPinZ + 0.145, sweepOutZ: LANE.pitStart - 0.42, setY: 0.46, upY: 1.42 };
const PS_PINSETTER_RATE = 0.62;   // v1.5: 1/1.6 speed → full pinsetter cycle ≈ 3.42 s (set rack ≈ 1.0 s)
const MON_FOV = 33;
// Monitor gag show: OpenGameArt "Bowling Game GUI Elements" logos (CC BY 3.0) + Korean typography,
// scanlines and particles — no AI-generated artwork. setShowMedia(kind, url) swaps in any downloaded
// GIF / image / video for a kind in one line.
const SHOW_DEF = {
  strike: { ko: '스트라이크!', sub: '10핀 모두 쓰러뜨림', img: 'M_Strike.png', accent: '#ffb347', dur: 2.8 },
  double: { ko: '더블!', sub: '2연속 스트라이크', img: 'M_Double.png', accent: '#5fe0c8', dur: 2.8 },
  turkey: { ko: '터키!', sub: '3연속 스트라이크', img: 'M_Turkey.png', accent: '#ff7a45', dur: 2.8 },
  spare: { ko: '스페어!', sub: '2구로 남은 핀 정리', img: 'M_Spare.png', accent: '#ffc46b', dur: 2.8 },
  open: { ko: '오픈!', sub: '일반 투구 · 다음 투구로 마무리', img: null, accent: '#8fd8ff', dur: 2.6 },
  gutter: { ko: '거터', sub: '아쉽게 옆으로 흘렀다', img: 'M_Gutter.png', accent: '#5aa9ff', dur: 2.4 },
  split: { ko: '스플릿!', sub: '핀 사이가 갈라졌다', img: null, accent: '#ffe066', dur: 2.4 },
  foul: { ko: '파울!', sub: '파울 라인 밟음 · 핀 리스폿', img: null, accent: '#ff6b6b', dur: 3.0 },
  clean: { ko: '클린 게임!', sub: '10프레임 전부 스트라이크 · 스페어', img: null, accent: '#7dffc0', dur: 3.0 },
  beer: { ko: '비어 프레임!', sub: '팀원 모두 스트라이크 실패 · 한 잔!', img: null, accent: '#ffb347', dur: 3.0 },
};
// v1.9 — every outcome plays ONE one-shot retro clip from the exact pool that matches it (js/funny-anims.js ·
// 34 Brunswick Frameworx MP4s in assets/crt/retro/). loop = false → the clip ends on its held last frame and
// the monitor fades to black (0.45 s) then back to the score board. setShowMedia(kind, url) still overrides.
const FUNNY_VER = '?v=2.1.5';
const RETRO_ZOOM_MAX = 8.7;   // v1.9.6: monitor zoom hold cap (s) — covers the longest 8.17 s clip + 0.45 s fade; tap skips

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = (t) => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
const easeInOutCubic = (t) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
// v1.5 — module-scope scratch vectors (no per-frame allocations in the camera loops)
const _UP_Y = new THREE.Vector3(0, 1, 0);
const _bA = new THREE.Vector3(), _bB = new THREE.Vector3(), _bPos = new THREE.Vector3(), _bTgt = new THREE.Vector3();
const _bC = new THREE.Vector3(), _bD = new THREE.Vector3(), _bE = new THREE.Vector3();
const PIN_ROLL_AXIS = new THREE.Vector3(1, 0, 0);   // v1.3: fallen pins roll/tumble around the lane's x axis
const PIT_HIDE_Y = DECK_FIT.pinHideY;               // v2.1.5 (#49954): deep pit (floor −0.98 m) → a pin is hidden once its base drops under −0.56 (completely below the deck line)
const BALL_HIDE_Y = DECK_FIT.ballHideY;             // v2.1.5 (#49976): a ball is hidden only after it has rolled off the deck and fallen deep into the pit

/* ---------------- v1.5 ball-return stands: smaller + slid outward off the play lane ----------------
 * The three house-ball return stands are baked into the merged club meshes in model space at
 * x = -1.7113 / -0.0023 / +1.7082, z 0.029..1.715, height 0.5885. In v1.4 the two stands flanking the play
 * lane (world x ≈ −0.98 / +0.94) stood tall and wide right in front of the throw camera. They are now shrunk
 * to ~62% width / 70% height and slid outward (world x ≈ −1.20 / +1.17 / +3.02) so the throwing view is clear. */
const BR_OLD = [-1.7113, -0.0023, 1.7082];
const BR_NEW = [-1.915, 0.205, 1.860];
const BR_SX = 0.62, BR_SY = 0.70, BR_SZ = 0.74, BR_ZC = 0.87;
const BR_BOX = { hx: 0.30, z0: -0.02, z1: 1.78, y1: 0.66 };
const BR_WORLD_X = BR_NEW.map((x) => x * CLUB_SX + CLUB_OFFX);
const hexA = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; };

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

/* -------------------- v1.3 bowling ball skin painter (equirect 2:1 sphere map) -------------------- */
function drawBallSkinTexture(ctx, w, h, L, seedStr) {
  // deterministic pseudo-random from the skin id so a skin always looks the same
  let seed = 2166136261;
  for (let i = 0; i < String(seedStr).length; i++) { seed ^= String(seedStr).charCodeAt(i); seed = Math.imul(seed, 16777619); }
  const rnd = () => { seed = Math.imul(seed ^ (seed >>> 15), 2246822507); seed ^= seed >>> 13; return ((seed >>> 0) % 100000) / 100000; };
  // base coat: poles → equator → poles so the gradient wraps a sphere seamlessly
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, L.base2); g.addColorStop(0.45, L.base); g.addColorStop(0.62, L.base2); g.addColorStop(1, L.base);
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  // broad marble swirls
  const band = (color, alpha, width, amp, f1, f2, yBase, phase) => {
    ctx.strokeStyle = hexA(color, alpha); ctx.lineWidth = width; ctx.lineCap = 'round';
    ctx.beginPath();
    for (let x = -8; x <= w + 8; x += 4) {
      const t = (x / w) * Math.PI * 2;
      const y = h * yBase + Math.sin(t * f1 + phase) * h * amp + Math.sin(t * f2 + phase * 1.7) * h * amp * 0.45;
      if (x === -8) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  };
  for (let k = 0; k < 3; k++) {
    const yb = 0.22 + k * 0.28 + rnd() * 0.05;
    band(L.swirl2, 0.55, 16 + rnd() * 16, 0.11, 1 + k, 3 + k, yb, rnd() * 6.28);
    band(L.swirl, 0.7, 5 + rnd() * 9, 0.09, 1.5 + k, 4 + k, yb + 0.05, rnd() * 6.28);
  }
  // fine pearl veins
  for (let k = 0; k < 5; k++) {
    const yb = 0.12 + rnd() * 0.76;
    band(L.swirl, 0.4, 1.5 + rnd() * 2.5, 0.07, 2 + rnd() * 2, 5 + rnd() * 2, yb, rnd() * 6.28);
  }
  // pearl sparkle specks
  for (let i = 0; i < 220; i++) {
    ctx.fillStyle = hexA(L.swirl, 0.25 + rnd() * 0.45);
    const r = 0.6 + rnd() * 1.6;
    ctx.beginPath(); ctx.arc(rnd() * w, rnd() * h, r, 0, Math.PI * 2); ctx.fill();
  }
  // soft lacquer glow at the equator
  const gl = ctx.createLinearGradient(0, h * 0.36, 0, h * 0.64);
  gl.addColorStop(0, 'rgba(255,255,255,0)'); gl.addColorStop(0.5, 'rgba(255,255,255,0.10)'); gl.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gl; ctx.fillRect(0, h * 0.36, w, h * 0.28);
}

export class BowlingGame {
  constructor(app) {
    this.app = app;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 4 / 3, 0.05, 90);
    this.state = 'idle';
    this.RAPIER = null;
    this.ready = false;
    this.bound = false;
    this.pinMeshes = {};
    this.ballMesh = null;
    this.aim = { x: 0.0, power: 0.62, angle: 0, spin: 0.15, z: 0.06 };
    this.pointers = new Map();
    this.timeScale = 1; this.slowmo = null; this.slowmoDone = false;
    this.rollTime = 0; this.settleT = 0; this.pinsHitThisRoll = 0;
    this.pinsetter = null;
    this.ballReturn = null;
    this.pinHome = {}; for (const s of pinSpots()) this.pinHome[s.id] = { x: s.x, z: s.z };
    this.camState = 'aim'; this.camFov = 30;
    this.camView = { pos: new THREE.Vector3(0, 1.58, 2.30), tgt: new THREE.Vector3(0, 0.10, -8.0) };
    this.zoom = null; this.impactBlend = null; this.impactT = 0; this.shake = 0;
    this.hudState = {};
    this.aimTime = 0; this.aiTimer = 0; this.aiPending = false;
    this.soundThrottle = {};
    this.lastPinSoundT = 0;
    this.multi = null;
    this.pendingResult = null;
    this._pendingGameOver = false; this._gameOverInfo = null; this._lastRollCtx = null;
    this._pendingBowlFx = null; this._shotOcclusion = false;   // v1.9.6
    this.shotSeq = 0;
    this.onShot = null;
    this.onShotEnd = null;
    this.homeT = 0;
    // v1.2
    this.show = null;          // { kind, t0, t, dur }
    this.showMedia = {};       // kind → { type:'video', el, tex } | { type:'image', el }  (setShowMedia override slot)
    this.showImg = {};         // kind → M_*.png logo images
    this.funnyPicker = new FunnyPicker();   // v1.6 — random clip per roll, avoids repeating the previous clip
    this.funnyVideo = null; this.funnyTex = null;   // v1.6 — ONE shared hidden <video> for all 35 funny clips
    this.bannerPlane = null;   // translucent lower-third (Korean result banner) floating just in front of the monitor glass
    this.playMonMat = null;
    this.monBox = null;        // world box of the play-lane monitor screen
    this._foulThisRoll = false;
    this._lastGutter = 0;
    // v1.4 — dark moody alley: bloom composer, hook-curve guide, contact AO, deck flash
    this.composer = null; this.bloomPass = null; this.bloomBroken = false;
    this.showGuide = true; this.deckFlash = 0; this._guideDots = null;
    this.oil = 'house'; this.oilMap = null; this.oilMapCanvas = null; this.oilMapTex = null;   // v1.9 oil condition + heatmap
    this.ballShadow = null; this.pinShadows = [];
    // ---- v1.7: game feel · cinematic vignette/grain · volumetric dust/cones · pooled particles · match-point slow-mo
    this.cinemaPass = null; this.hitStop = 0; this._matchPointRoll = false;
    this.envPulse = 0; this.envPulseT = 0; this.envPulseDur = 0.85; this.envPulseAmt = 0.24;
    this.sparkPool = null; this.dustPool = null; this.dustMotes = null; this.lightCones = [];
    this.ballHoles = null; this._dynFov = 0; this.gfxHigh = true; this.envLights = [];
    // ---- v1.8: damped aim-x (LERP) · AI fake aim adjustment · instanced side pins
    this.aimSmoothX = 0; this.aiAim = null; this.sidePinsMesh = null; this.sidePinCount = 0;
    this._composerWarm = false;   // v2.0: 첫 컴포저 렌더 전에는 평면 반사를 건너뛴다
  }

  setRapier(RAPIER) { if (RAPIER) this.RAPIER = RAPIER; }
  _myTurn() { return !this.multi || (this.rules && this.rules.turn === this.multi.slot); }

  async init(RAPIER, onProgress) {
    this.RAPIER = RAPIER || null;
    this.gfxHigh = !(this.app && this.app.gfxLow);
    const loader = new GLTFLoader();
    // v1.8: real byte progress for the loading % gauge (2 GLBs)
    let doneFiles = 0;
    const report = (frac) => { try { if (onProgress) onProgress(Math.max(0, Math.min(1, (doneFiles + frac) / 2))); } catch (_) {} };
    const load = (u) => new Promise((res, rej) => loader.load(u, (g) => { doneFiles++; report(0); res(g); }, (ev) => { try { if (ev && ev.total > 0 && ev.loaded >= 0) report(Math.min(0.98, ev.loaded / ev.total)); } catch (_) {} }, rej));
    report(0);
    const [club, ballGltf] = await Promise.all([load('assets/models/bowling_club_opt.glb'), load('assets/models/bowling_ball.glb')]);
    report(0);
    // v2.0: CC0 HDRI 환경맵 (bowling_alley.hdr → cinema_lobby PMREM) 우선, 없으면 _buildMoody의 절차적 폴백 사용
    this.hdriEnv = (this.app.envMaps && this.app.envMaps.bowl && this.app.envMaps.bowl.texture) || null;
    this.scene.environment = this.hdriEnv || this.app.envMap;
    this.scene.environmentIntensity = 0.55;
    this.scene.background = new THREE.Color(0x05070c);

    this._setupClub(club.scene);
    this._setupMonitors();
    this._setupLights();

    this._buildLane();          // procedural lane strip — NOT in this scene: cloned by the hub diorama
    this._buildPinsetter();
    this._buildPins();
    this._buildBall(ballGltf);
    this._buildShow();
    this._buildMoody();        // v1.4: UE5-style dark moody alley (lights · amber lanes · metal gutters · AO · bloom)
    this._buildGuide();        // v1.9: thin translucent hook-curve guide that matches the physics arc
    this._buildOilMap();       // v1.9: toggleable mini oil heatmap on the lane
    this._buildV17Polish();    // v1.7: volumetric pin-deck shaft + dust · cove light · rim lights · pooled particles
    this._buildPitMouth();     // v1.8: dark pit mouth behind the opened gutter ends (measured GLB layout)
    this._buildCoveCeiling(club.scene);   // v1.9: baked dotted-light ceiling → clean recessed cove-light ceiling
    try { this._buildV20Props(); } catch (e) { console.warn('[bowling] v2.0 props skipped', e); }   // v2.0: 평면 반사 · 리턴 범퍼/트림 · 예비 공 · 스위프 프레임
    this._mobile = !!this.app.isMobile;
    this.ready = true;
  }

  /* ------------------------- 4-lane Bowling Club ------------------------- */
  _setupClub(root) {
    this.club = root;
    root.scale.set(CLUB_SX, 1, 1);
    root.position.set(CLUB_OFFX, 0, 0);
    // stretch the pin deck + pit behind the head pin so row 4 (z = -19.080) sits on the deck and the
    // deck ends at the USBC 19.16 m; everything ahead of the head pin is untouched
    const z0 = CLUB.headPinZ, K = CLUB_DECK_K;
    const seen = new Set();
    root.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry;
      if (!g || seen.has(g)) return;
      seen.add(g);
      const pos = g.attributes.position, nor = g.attributes.normal;
      let touched = false;
      for (let i = 0; i < pos.count; i++) {
        const z = pos.getZ(i);
        if (z < z0) { pos.setZ(i, z0 + (z - z0) * K); touched = true; if (nor) { nor.setXYZ(i, nor.getX(i), nor.getY(i), nor.getZ(i) / K); const l = Math.hypot(nor.getX(i), nor.getY(i), nor.getZ(i)) || 1; nor.setXYZ(i, nor.getX(i) / l, nor.getY(i) / l, nor.getZ(i) / l); } }
      }
      if (touched) { pos.needsUpdate = true; if (nor) nor.needsUpdate = true; g.computeBoundingBox(); g.computeBoundingSphere(); }
      o.castShadow = false; o.receiveShadow = true;
      o.frustumCulled = true;
      const ms = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
      for (const m of ms) { m.side = THREE.FrontSide; this._tuneClubMaterial(m); m.needsUpdate = true; }
    });
    this.scene.add(root);
    // hide the static pins of the play lane (our dynamic USBC pins stand there); L1/L3/L4 keep their shutters
    for (const n of CLUB.staticPins) { const o = root.getObjectByName(n); if (o) o.visible = false; }
    // v1.4: open the three side lanes — hide their pin-deck shutters so live pins stand there too
    for (const n of CLUB.shutters) { const o = root.getObjectByName(n); if (o) o.visible = false; }
    // v1.5: shrink the 3 ball-return stands and slide them outward (vertices are baked in model space)
    {
      const seen2 = new Set();
      root.traverse((o) => {
        if (!o.isMesh) return;
        const g = o.geometry; if (!g || seen2.has(g)) return; seen2.add(g);
        // decorative house balls are separate nodes and get re-placed in _buildSideDressing
        if (/^Bowling_ball/.test(o.name || '') || (o.parent && /^Bowling_ball/.test(o.parent.name || ''))) return;
        const pos = g.attributes.position; if (!pos) return;
        let touched = false;
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
          if (y > BR_BOX.y1 || z < BR_BOX.z0 || z > BR_BOX.z1) continue;
          for (let k = 0; k < 3; k++) {
            if (Math.abs(x - BR_OLD[k]) <= BR_BOX.hx) {
              pos.setX(i, BR_NEW[k] + (x - BR_OLD[k]) * BR_SX);
              pos.setY(i, y * BR_SY);
              pos.setZ(i, BR_ZC + (z - BR_ZC) * BR_SZ);
              touched = true; break;
            }
          }
        }
        if (touched) { pos.needsUpdate = true; g.computeBoundingBox(); g.computeBoundingSphere(); }
      });
    }
    // v1.8 — remove the cap triangles that close the play lane's two gutter troughs at the measured end
    // face (z = −18.972) so a gutter ball drops into the dark pit mouth (see _buildPitMouth) instead of
    // sinking through a wall mesh.
    this.gutterExitTris = this._openGutterExit(root);
    root.updateMatrixWorld(true);
    this.clubRoot = root;
  }

  /** v1.8 — measured gutter end face (GLB vertex survey): z = −18.972 world, world |x| in [0.50 … 0.86].
   *  Drops those triangle caps from the club geometry (root-local coords: world x = local x · CLUB_SX + CLUB_OFFX). */
  _openGutterExit(root) {
    const CAP_Z = -18.972, TOL = 0.004;
    const bands = [[0.50, 0.86], [-0.86, -0.50]].map(([a, b]) => [(a - CLUB_OFFX) / CLUB_SX, (b - CLUB_OFFX) / CLUB_SX]);
    const seen = new Set();
    let removed = 0;
    root.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry;
      if (!g || !g.index || seen.has(g)) return;
      seen.add(g);
      const pos = g.attributes.position, idx = g.index.array;
      const atCap = (i) => Math.abs(pos.getZ(i) - CAP_Z) < TOL;
      const inBand = (i) => { const x = pos.getX(i); return bands.some(([lo, hi]) => x >= lo && x <= hi); };
      const keep = []; let cut = 0;
      for (let i = 0; i < idx.length; i += 3) {
        const a = idx[i], b = idx[i + 1], c = idx[i + 2];
        if (atCap(a) && atCap(b) && atCap(c) && inBand(a) && inBand(b) && inBand(c)) { cut++; continue; }
        keep.push(a, b, c);
      }
      if (cut) {
        removed += cut;
        g.setIndex(keep);
        g.computeBoundingBox(); g.computeBoundingSphere();
      }
    });
    return removed;
  }

  /** v1.8 — dark pit mouth: an interior-facing charcoal chamber right behind each opened gutter end
   *  (measured void: world x 0.50 … 0.83, z −18.86 … −19.78, y −0.44 … 0.14). BackSide → the opening
   *  reads as a deep dark hole; a gutter ball falls in and is hidden below the −0.2 pit line. */
  _buildPitMouth() {
    const mat = new THREE.MeshStandardMaterial({ color: 0x06070a, roughness: 0.97, metalness: 0.0, side: THREE.BackSide, envMapIntensity: 0.02 });
    const g = new THREE.Group(); g.name = 'GutterPitMouthV18';
    for (const sx of [-1, 1]) {
      // v2.1.5 (#49954): chamber deepened to the new deep pit floor (−0.98 m → top 0.14) so the gutter drop reads as a dark hole
      const topY = 0.14, botY = DECK_FIT.pitFloorY, h = topY - botY;
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.33, h, 0.92), mat);
      box.position.set(sx * 0.665, (topY + botY) / 2, -19.32);
      g.add(box);
    }
    this.pitMouthGroup = g;
    this.scene.add(g);
  }

  /** v1.2 PBR balance: matte lanes & walls (no plastic sheen), satin plastic, metal only on hardware. */
  _tuneClubMaterial(m) {
    const n = m.name || '';
    if (n === 'MonitorScreen') return;
    if (n === 'podsvetka' || n === 'Material_438') { m.envMapIntensity = 0.0; m.roughness = 0.6; return; }   // neon strips keep their own emissive
    if (n === 'metall') { m.roughness = 0.36; m.metalness = 0.55; m.envMapIntensity = 0.42; return; }        // ball-return rails, trims
    if (n === 'Material_25' || n === 'Material_154') { m.roughness = 0.52; m.metalness = 0.0; m.envMapIntensity = 0.26; return; } // oiled maple lane / wood floor
    if (n === 'plast' || n === 'material_8' || n === 'Material_28' || n === 'Material_957' || n === 'Material_191') { m.roughness = 0.58; m.metalness = 0.0; m.envMapIntensity = 0.22; return; } // ball-return plastic, monitor casing
    m.roughness = Math.max(m.roughness ?? 0.85, 0.82);   // walls, ceiling, seating, trim
    m.metalness = Math.min(m.metalness ?? 0, 0.04);
    m.envMapIntensity = 0.18;
    if (m.map) m.map.anisotropy = 4;
  }

  _setupMonitors() {
    this.monCanvas = document.createElement('canvas'); this.monCanvas.width = 1024; this.monCanvas.height = 584;
    this.monCtx = this.monCanvas.getContext('2d');
    this.monTex = new THREE.CanvasTexture(this.monCanvas); this.monTex.colorSpace = THREE.SRGBColorSpace;
    this.monTex.anisotropy = 8; this.monTex.generateMipmaps = false; this.monTex.minFilter = THREE.LinearFilter; this.monTex.magFilter = THREE.LinearFilter;
    this.monTex.flipY = false;   // the club's MonitorScreen UV runs v: top→bottom (0..1)
    this.laneMats = [];
    for (let i = 0; i < 4; i++) {
      const mesh = this.clubRoot.getObjectByName('MonitorScreen_L' + (i + 1));
      if (!mesh) { this.laneMats.push(null); continue; }
      if (i === CLUB.playLane) {
        // v1.9.6 — play-lane screen = UNLIT display: MeshBasicMaterial + toneMapped:false, colour 1:1.
        // (The old emissive MeshPhysicalMaterial multiplied the clip by 1.75→1.45 and the EffectComposer's
        //  OutputPass then ran ACES over the whole frame — that bleached the retro clips to pale beige.)
        const basic = new THREE.MeshBasicMaterial({ map: this.monTex, toneMapped: false, side: THREE.FrontSide });
        basic.color.setRGB(1, 1, 1);
        mesh.material = basic;
        this.laneMats.push(basic);
        this.playMonMesh = mesh; this.playMonMat = basic;
        this.monBox = new THREE.Box3().setFromObject(mesh);
        const c = this.monBox.getCenter(new THREE.Vector3()), s = this.monBox.getSize(new THREE.Vector3());
        this.monRect = { x: c.x, y: c.y, z: c.z, w: s.x, h: s.y };
        continue;
      }
      const mat = mesh.material.clone();
      // display-style: almost all brightness comes from the emissive map so the screen stays crisp
      mat.color.set(0x0a0a0a); mat.roughness = 0.42; mat.metalness = 0.0;
      mat.emissive = new THREE.Color(0xffffff); mat.emissiveIntensity = 1.45;   // v1.6: brighter, readable glass
      mat.toneMapped = false; mat.side = THREE.FrontSide;
      mesh.material = mat;
      this.laneMats.push(mat);
      const tex = this._idleMonitorTex(i);
      mat.map = tex; mat.emissiveMap = tex; mat.needsUpdate = true;
      // black sign box above each monitor — clean "LANE 0X" plate
      if (!this.laneMats[i].userData) { /* noop */ }
    }
    // LANE 01..04 sign plates on the black sign boxes above the monitors
    for (let i = 0; i < 4; i++) {
      const mat = this.laneMats[i]; if (!mat) continue;
      const mesh = this.clubRoot.getObjectByName('MonitorScreen_L' + (i + 1));
      const box = new THREE.Box3().setFromObject(mesh); const c = box.getCenter(new THREE.Vector3());
      const tex = this._signTex(i);
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(CLUB.signW * CLUB_SX * 0.98, CLUB.signH * 0.9),
        new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
      sign.position.set(c.x, CLUB.signY + 0.005, CLUB.signZ + 0.004);
      this.scene.add(sign);
      this.laneSigns = this.laneSigns || []; this.laneSigns.push(sign);
    }
    // lower-third banner plane (Pretendard Korean result text over the real clip playing on the glass)
    const mr = this.monRect;
    this.bannerCanvas = document.createElement('canvas'); this.bannerCanvas.width = 1024; this.bannerCanvas.height = 584;
    this.bannerCtx = this.bannerCanvas.getContext('2d');
    this.bannerTex = new THREE.CanvasTexture(this.bannerCanvas); this.bannerTex.colorSpace = THREE.SRGBColorSpace;
    this.bannerTex.minFilter = THREE.LinearFilter; this.bannerTex.magFilter = THREE.LinearFilter; this.bannerTex.generateMipmaps = false;
    this.bannerPlane = new THREE.Mesh(new THREE.PlaneGeometry(mr.w * 0.972, mr.h * 0.965),
      new THREE.MeshBasicMaterial({ map: this.bannerTex, transparent: true, depthWrite: false, toneMapped: false }));
    this.bannerPlane.position.set(mr.x, mr.y, mr.z + 0.012);
    this.bannerPlane.visible = false; this.bannerPlane.renderOrder = 9;
    this.scene.add(this.bannerPlane);
  }

  /** Swap the texture shown on the play-lane monitor glass (v1.9.6: unlit 1:1 display material). */
  _swapMonTex(tex) {
    if (!this.playMonMat) return;
    if (this.playMonMat.map !== tex) { this.playMonMat.map = tex; this.playMonMat.needsUpdate = true; }
  }

  _signTex(i) {
    // v1.7: 1024×288 brushed-metal plate — crisp LANE 0X, gold hairline inlay, corner screws, soft top light
    return canvasTex(1024, 288, (ctx, W, H) => {
      ctx.fillStyle = '#0a0c10'; ctx.fillRect(0, 0, W, H);
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#1a1e25'); g.addColorStop(0.32, '#0e1116'); g.addColorStop(0.62, '#0c0f14'); g.addColorStop(1, '#06080b');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      // brushed-metal horizontal streaks
      for (let k = 0; k < 130; k++) {
        const y = (k * 97) % H;
        ctx.strokeStyle = k % 2 ? 'rgba(255,255,255,0.030)' : 'rgba(0,0,0,0.10)';
        ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); ctx.stroke();
      }
      // gold double hairline frame
      ctx.strokeStyle = 'rgba(212,162,89,0.78)'; ctx.lineWidth = 3; ctx.strokeRect(10, 10, W - 20, H - 20);
      ctx.strokeStyle = 'rgba(212,162,89,0.26)'; ctx.lineWidth = 1.5; ctx.strokeRect(20, 20, W - 40, H - 40);
      // corner screws
      for (const [sx, sy] of [[34, 34], [W - 34, 34], [34, H - 34], [W - 34, H - 34]]) {
        ctx.fillStyle = '#2a3038'; ctx.beginPath(); ctx.arc(sx, sy, 6, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.beginPath(); ctx.arc(sx - 1.5, sy - 1.5, 2.2, 0, Math.PI * 2); ctx.fill();
      }
      const F = '"Arial Narrow", "Helvetica Neue", Arial, sans-serif';
      ctx.textBaseline = 'middle';
      // left: small brand lockup with tracking
      ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(243,241,235,0.78)'; ctx.font = `700 34px ${F}`;
      ctx.fillText('CUE & LANE', 58, H * 0.40);
      ctx.fillStyle = 'rgba(212,162,89,0.85)'; ctx.font = `600 17px ${F}`;
      ctx.fillText('B O W L I N G   C L U B', 60, H * 0.64);
      // right: big LANE 0X
      ctx.textAlign = 'right'; ctx.fillStyle = '#f3f1eb'; ctx.font = `800 132px ${F}`;
      ctx.fillText('LANE', W - 222, H / 2 + 6);
      const tw = ctx.measureText('LANE').width;
      ctx.fillStyle = '#d4a259'; ctx.fillText('0' + (i + 1), W - 58, H / 2 + 6);
      const tw2 = ctx.measureText('0' + (i + 1)).width;
      // gold underline bar under the lane number
      const ux = W - 58 - tw2 - 0.02 * W, uw = tw + tw2 + 10;
      ctx.fillStyle = 'rgba(212,162,89,0.85)'; ctx.fillRect(Math.min(ux, W - 58 - uw), H - 46, Math.max(60, uw), 5);
      // soft top sheen
      const sh = ctx.createLinearGradient(0, 0, 0, H * 0.5);
      sh.addColorStop(0, 'rgba(255,255,255,0.10)'); sh.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = sh; ctx.fillRect(14, 14, W - 28, H * 0.46);
    });
  }

  _idleMonitorTex(i) {
    const t0 = canvasTex(512, 292, (ctx, W, H) => {
      ctx.fillStyle = '#050907'; ctx.fillRect(0, 0, W, H);
      const g = ctx.createRadialGradient(W / 2, H / 2, 30, W / 2, H / 2, W * 0.62);
      g.addColorStop(0, '#0c2c20'); g.addColorStop(0.7, '#071711'); g.addColorStop(1, '#020705');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#8dffc4'; ctx.font = '700 44px "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
      ctx.fillText('CUE & LANE', W / 2, H * 0.34);
      ctx.fillStyle = '#ffe066'; ctx.font = '700 58px "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
      ctx.fillText('LANE 0' + (i + 1), W / 2, H * 0.57);
      ctx.fillStyle = 'rgba(190,255,220,0.65)'; ctx.font = '600 24px "Arial Narrow", Arial, sans-serif';
      ctx.fillText(i === CLUB.playLane ? 'OPEN PLAY' : 'NEXT UP', W / 2, H * 0.78);
    });
    t0.flipY = false;
    return t0;
  }

  _setupLights() {
    // v1.4 — UE5-style DARK MOODY night lounge rig: very low ambient, warm ceiling spots + cyan accents,
    // hard warm key with real PCF-soft shadows, and a hot pin-deck spot.
    this.ambient = new THREE.AmbientLight(0x93a4bd, 0.17);
    this.scene.add(this.ambient);
    this.scene.add(new THREE.HemisphereLight(0x33445e, 0x160f0a, 0.22));
    this.envLights = [];   // v1.7: tracked for the environment light pulse
    const add = (x, y, z, c, i, d = 10) => { const l = new THREE.PointLight(c, i, d, 1.9); l.position.set(x, y, z); this.scene.add(l); this.envLights.push(l); return l; };
    // warm pools down the centre lane line (ceiling lamp bases)
    add(0, 2.12, -2.2, 0xffc98a, 4.6, 9.5); add(0, 2.12, -6.6, 0xffc98a, 5.0, 10); add(0, 2.12, -11.2, 0xffd39c, 4.8, 10); add(0, 2.12, -15.4, 0xffcf95, 4.6, 9.5);
    // cyan / cool accents on the side walls + gutter LED wash
    add(-2.7, 1.95, -5.2, 0x37c8ff, 2.4, 7.5); add(2.7, 1.95, -5.2, 0x37c8ff, 2.4, 7.5);
    add(-2.7, 1.9, -12.0, 0x4fb6ff, 2.2, 7.5); add(2.7, 1.9, -12.0, 0x4fb6ff, 2.2, 7.5);
    // warm approach fill (kept low so the bowler's area falls off into shadow)
    add(0, 1.9, 2.0, 0xffb877, 3.0, 7.0); add(2.9, 1.8, 3.4, 0xffc48c, 1.8, 6.5);
    // key light from above: real PCF-soft contact shadows under the ball and the pins
    this.keyDir = new THREE.DirectionalLight(0xffe0b8, 1.05);
    this.keyDir.position.set(1.5, 5.6, 1.8); this.keyDir.target.position.set(0, 0, -8.0);
    this.keyDir.castShadow = true; { const ksz = this.app.gfxLow ? 1024 : (this.app.isMobile ? 1024 : 2048); this.keyDir.shadow.mapSize.set(ksz, ksz); }
    const sc = this.keyDir.shadow.camera; sc.left = -2.6; sc.right = 2.6; sc.top = 12; sc.bottom = -11; sc.near = 0.5; sc.far = 26;
    this.keyDir.shadow.bias = -0.0005; this.keyDir.shadow.normalBias = 0.02; this.keyDir.shadow.radius = 3;
    this.scene.add(this.keyDir, this.keyDir.target);
    // pin-deck hero spot (castShadow ON so standing pins throw long shadows down the deck)
    this.deckSpot = new THREE.SpotLight(0xffd9a0, 38, 8.5, 0.70, 0.6, 1.6);
    this.deckSpot.position.set(0, 2.05, LANE.headPinZ + 2.4); this.deckSpot.target.position.set(0, 0.1, LANE.headPinZ - 0.4);
    this.deckSpot.castShadow = true; this.deckSpot.shadow.mapSize.set(1024, 1024);
    this.deckSpot.shadow.camera.near = 0.4; this.deckSpot.shadow.camera.far = 9; this.deckSpot.shadow.bias = -0.0008; this.deckSpot.shadow.normalBias = 0.015;
    this.scene.add(this.deckSpot, this.deckSpot.target);
    // gold flash light for strike / spare celebration (starts dark)
    this.deckFlashLight = new THREE.PointLight(0xffc15a, 0, 6.5, 1.7);
    this.deckFlashLight.position.set(0, 0.55, LANE.headPinZ - 0.15);
    this.scene.add(this.deckFlashLight);
    // v2.0: 이방성(anisotropy) 반사가 레인을 하얗게 태우지 않도록 웜 톤 유지 — 천장 포인트 광을 0.70배로 낮춘다
    for (const l of this.envLights) l.intensity *= 0.70;
    // v1.7: remember the base intensities so the one-shot environment pulse always restores them exactly
    this._envBase = { points: this.envLights.map((l) => l.intensity), key: this.keyDir.intensity, deck: this.deckSpot.intensity };
  }

  /* ------------------------- procedural detailed lane (for the hub diorama) ------------------------- */
  _buildLane() {
    const tex = this.app.textures || {};
    const g = this.laneGroup = new THREE.Group();
    // v2.1.5 (#49938): this procedural lane strip is NOT part of the bowling scene (it was only cloned by the
    // unused 3D hub diorama). With lazy per-sport loading the base felt/wood/floor textures are not fetched for
    // bowling any more → skip building this unused group instead of downloading them.
    if (!tex.floor || !tex.floorN || !tex.wood || !tex.woodN) return;
    const laneMap = tex.floor.clone(); laneMap.needsUpdate = true; laneMap.wrapS = laneMap.wrapT = THREE.RepeatWrapping;
    laneMap.center.set(0.5, 0.5); laneMap.rotation = Math.PI / 2; laneMap.repeat.set(1.6, 9);
    const laneN = tex.floorN.clone(); laneN.needsUpdate = true; laneN.wrapS = laneN.wrapT = THREE.RepeatWrapping;
    laneN.center.set(0.5, 0.5); laneN.rotation = Math.PI / 2; laneN.repeat.set(1.6, 9);
    const laneMat = new THREE.MeshStandardMaterial({ map: laneMap, normalMap: laneN, color: 0xe8cfae, roughness: 0.22, metalness: 0.0, normalScale: new THREE.Vector2(0.6, 0.6), envMapIntensity: 0.9 });
    const laneLen = LANE.length, laneW = LANE.width;
    const lane = new THREE.Mesh(new THREE.BoxGeometry(laneW, 0.04, laneLen), laneMat);
    lane.position.set(0, -0.02, -laneLen / 2); lane.receiveShadow = true; g.add(lane);
    const decalTex = canvasTex(512, 2048, (ctx, W, H) => {
      ctx.clearRect(0, 0, W, H);
      const zToY = (z) => ((z + 6.2) / 6.2) * H;   // v1.5: un-mirrored (same fix as the moody lane decal); red foul line removed
      const xToU = (x) => ((x + laneW / 2) / laneW) * W;
      ctx.fillStyle = 'rgba(60,30,10,0.85)';
      for (const x of [-0.38, -0.25, -0.13, 0, 0.13, 0.25, 0.38]) { ctx.beginPath(); ctx.arc(xToU(x), zToY(-1.85), 7, 0, Math.PI * 2); ctx.fill(); }
      for (const x of [-0.46, -0.31, -0.155, 0, 0.155, 0.31, 0.46]) {
        const cx = xToU(x), cy = zToY(-4.6);
        ctx.beginPath(); ctx.moveTo(cx, cy - 34); ctx.lineTo(cx + 15, cy + 22); ctx.lineTo(cx - 15, cy + 22); ctx.closePath(); ctx.fill();
      }
    });
    decalTex.anisotropy = 8;
    const decal = new THREE.Mesh(new THREE.PlaneGeometry(laneW, 6.2), new THREE.MeshBasicMaterial({ map: decalTex, transparent: true, depthWrite: false, opacity: 0.62, color: 0x7a5a3a }));
    decal.rotation.x = -Math.PI / 2; decal.position.set(0, 0.0015, -3.1); decal.renderOrder = 2; g.add(decal);
    const sheen = new THREE.Mesh(new THREE.PlaneGeometry(laneW, laneLen), new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.035, roughness: 0.02, metalness: 0.0, envMapIntensity: 2.2, depthWrite: false }));
    sheen.rotation.x = -Math.PI / 2; sheen.position.set(0, 0.001, -laneLen / 2); g.add(sheen);
    const mkWood = (tint, rep) => {
      const m = tex.wood.clone(); m.needsUpdate = true; m.wrapS = m.wrapT = THREE.RepeatWrapping; m.repeat.set(rep[0], rep[1]);
      const n = tex.woodN.clone(); n.needsUpdate = true; n.wrapS = n.wrapT = THREE.RepeatWrapping; n.repeat.set(rep[0], rep[1]);
      return new THREE.MeshStandardMaterial({ map: m, normalMap: n, normalScale: new THREE.Vector2(0.7, 0.7), color: tint, roughness: 0.44, metalness: 0.06, envMapIntensity: 0.7 });
    };
    const casingMat = mkWood(0x4a3324, [2, 12]);
    const casingDark = mkWood(0x241711, [2, 12]);
    const rubberMat = new THREE.MeshStandardMaterial({ color: 0x111317, roughness: 0.78, metalness: 0.05, envMapIntensity: 0.4 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0x353b43, roughness: 0.33, metalness: 0.9, envMapIntensity: 1.05 });
    const ledMat = new THREE.MeshBasicMaterial({ color: 0xffd8a0 });
    const D = LANE.gutterDepth;
    const glen = laneLen + 2.9, gz = -laneLen / 2 + 1.15;
    for (const sx of [-1, 1]) {
      const gut = new THREE.Mesh(new THREE.BoxGeometry(LANE.gutterW, 0.03, glen), rubberMat);
      gut.position.set(sx * (LANE.halfWidth + LANE.gutterW / 2), -D - 0.015, gz); g.add(gut);
      const lip = new THREE.Mesh(new THREE.BoxGeometry(0.014, D + 0.014, glen), metalMat);
      lip.position.set(sx * (LANE.halfWidth + 0.007), -D / 2 - 0.007, gz); g.add(lip);
      const kb = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.30, glen), metalMat);
      kb.position.set(sx * (LANE.halfWidth + LANE.gutterW + 0.025), 0.02, gz); g.add(kb);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.024, glen), casingDark);
      cap.position.set(sx * (LANE.halfWidth + LANE.gutterW + 0.025), 0.182, gz); g.add(cap);
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.010, 0.008, glen - 0.3), ledMat);
      led.position.set(sx * (LANE.halfWidth + LANE.gutterW + 0.025 - 0.02), 0.166, gz); g.add(led);
    }
    const casing = new THREE.Mesh(new THREE.BoxGeometry(laneW + LANE.gutterW * 2 + 0.10, 0.44, glen), casingMat);
    casing.position.set(0, -0.26, gz); g.add(casing);
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(laneW + LANE.gutterW * 2 + 0.14, 0.30, 0.05), casingDark);
    fascia.position.set(0, -0.18, 2.56); g.add(fascia);
    const appMap = laneMap.clone(); appMap.needsUpdate = true; appMap.repeat.set(1.6, 1.5);
    const appMat = new THREE.MeshStandardMaterial({ map: appMap, normalMap: laneN, color: 0xffe4bd, roughness: 0.2, envMapIntensity: 1.0 });
    const app = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.04, 2.55), appMat);
    app.position.set(0, -0.02, 1.275); app.receiveShadow = true; g.add(app);
    const appCase = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.44, 2.55), casingMat);
    appCase.position.set(0, -0.26, 1.275); g.add(appCase);
    const pit = new THREE.Mesh(new THREE.BoxGeometry(laneW + 0.5, 0.04, 1.0), new THREE.MeshStandardMaterial({ color: 0x040507, roughness: 0.95 }));
    pit.position.set(0, -0.07, LANE.pitStart - 0.35); g.add(pit);
    const curtainMat = new THREE.MeshStandardMaterial({ color: 0x0a0c10, roughness: 0.92, metalness: 0.0 });
    const pitBack = new THREE.Mesh(new THREE.BoxGeometry(laneW + 0.9, 0.78, 0.04), curtainMat);
    pitBack.position.set(0, 0.32, LANE.pitEnd - 0.02); g.add(pitBack);
    for (const sx of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.78, 1.2), curtainMat);
      side.position.set(sx * (laneW / 2 + 0.22), 0.32, LANE.pitStart - 0.45); g.add(side);
    }
    for (const sx of [-1, 1]) {
      const sb = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.42, 1.15), casingDark);
      sb.position.set(sx * (LANE.halfWidth + LANE.gutterW + 0.02), 0.05, LANE.headPinZ - 0.45); g.add(sb);
    }
  }

  _buildPinsetter() {
    // realistic pinsetter hardware: a dark rake (sweep bar) + a hooded deck carrying 10 cups
    const steel = new THREE.MeshStandardMaterial({ color: 0x6f7680, roughness: 0.46, metalness: 0.65, envMapIntensity: 0.4 });
    const charcoal = new THREE.MeshStandardMaterial({ color: 0x14171b, roughness: 0.72, metalness: 0.25, envMapIntensity: 0.2 });
    const rubber = new THREE.MeshStandardMaterial({ color: 0x0c0d10, roughness: 0.92, metalness: 0.0, envMapIntensity: 0.1 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xc79a52, roughness: 0.42, metalness: 0.6, envMapIntensity: 0.5 });
    // ---- rake: wide dark bar with a rubber paddle, hanger arms reaching back into the machine
    const sw = new THREE.Group();
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.075, 0.05), charcoal); sw.add(bar);
    const edge = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.014, 0.054), brass); edge.position.y = 0.042; sw.add(edge);
    const pad = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.21, 0.022), rubber); pad.position.set(0, -0.105, 0.022); sw.add(pad);
    const pad2 = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.03, 0.024), rubber); pad2.position.set(0, -0.205, 0.022); sw.add(pad2);
    for (const sx of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.035, 1.45), steel); arm.position.set(sx * 0.47, 0.01, -0.73); sw.add(arm);
      const rod = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.1, 0.03), steel); rod.position.set(sx * 0.47, 0.55, 0.0); sw.add(rod);
      const knuckle = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.07), steel); knuckle.position.set(sx * 0.47, 0.02, 0.0); sw.add(knuckle);
    }
    sw.position.set(0, 1.30, DECK.sweepInZ); sw.visible = false;
    sw.traverse((o) => { if (o.isMesh) { o.castShadow = true; } });
    this.scene.add(sw); this.sweep = sw;
    // ---- deck / rack plate with 10 cups + hood
    const rk = new THREE.Group();
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.10, 0.09, 1.0), charcoal); hood.position.y = 0.085; rk.add(hood);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.03, 0.94), steel); plate.position.y = 0.02; rk.add(plate);
    const lipF = new THREE.Mesh(new THREE.BoxGeometry(1.10, 0.05, 0.03), charcoal); lipF.position.set(0, 0.04, -0.50); rk.add(lipF);
    for (const sx of [-1, 1]) { const side = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.08, 1.0), charcoal); side.position.set(sx * 0.55, 0.06, 0); rk.add(side); }
    const spots = pinSpots();
    for (const sp of spots) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.062, 0.085, 16, 1, true), steel); cup.material.side = THREE.DoubleSide;
      cup.position.set(sp.x, -0.035, sp.z - DECK.rackZ); rk.add(cup);
    }
    rk.position.set(0, DECK.upY, DECK.rackZ); rk.visible = false;
    rk.traverse((o) => { if (o.isMesh) { o.castShadow = true; } });
    this.scene.add(rk); this.rackPlate = rk;
  }

  _buildPins() {
    const prof = pinLatheProfile().map(([r, y]) => new THREE.Vector2(r, y));
    const geo = new THREE.LatheGeometry(prof, 40);
    geo.computeVertexNormals();
    const tex = canvasTex(512, 512, (ctx, W, H) => {
      // v1.7: enamel white lacquer + crisp neck stripes + very subtle wear (specks/scuffs) + base contact shading
      let s = 0x9a11; const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
      ctx.fillStyle = '#f9f6ef'; ctx.fillRect(0, 0, W, H);
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#fffdf8'); g.addColorStop(0.42, '#f6f2e8'); g.addColorStop(0.78, '#ebe5d8'); g.addColorStop(1, '#d7cfbe');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      // faint enamel brush streaks
      for (let i = 0; i < 46; i++) {
        ctx.strokeStyle = i % 2 ? 'rgba(255,255,255,0.05)' : 'rgba(120,110,95,0.035)';
        ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(rnd() * W, 0); ctx.lineTo(rnd() * W, H); ctx.stroke();
      }
      // two red neck stripes (same geometry as v1.6: 0.276 m and 0.298 m of the 0.381 m pin height)
      const y1 = H * (1 - 0.276 / 0.381), y2 = H * (1 - 0.298 / 0.381), sw = 20;
      ctx.fillStyle = '#d5281d';
      ctx.fillRect(0, y1 - sw / 2, W, sw); ctx.fillRect(0, y2 - sw / 2, W, sw);
      // stripe edge softness + tiny chips in the paint (subtle wear, stripes stay vivid)
      for (let i = 0; i < 46; i++) {
        const yy = (i % 2 ? y1 : y2) + (rnd() - 0.5) * sw + (rnd() < 0.5 ? -sw / 2 : sw / 2);
        ctx.fillStyle = `rgba(250,246,236,${(0.22 + rnd() * 0.3).toFixed(3)})`;
        ctx.fillRect(rnd() * W, yy, 2 + rnd() * 5, 1.4);
      }
      // subtle scuffs on the belly / lower body
      for (let i = 0; i < 90; i++) {
        const yy = H * (0.48 + rnd() * 0.42);
        ctx.strokeStyle = rnd() < 0.5 ? `rgba(120,110,96,${(0.05 + rnd() * 0.08).toFixed(3)})` : `rgba(255,255,255,${(0.06 + rnd() * 0.08).toFixed(3)})`;
        ctx.lineWidth = 0.8 + rnd() * 1.2; const x = rnd() * W, len = 4 + rnd() * 14;
        ctx.beginPath(); ctx.moveTo(x, yy); ctx.lineTo(x + len, yy + (rnd() - 0.5) * 4); ctx.stroke();
      }
      // base contact AO (pin bottom dips into a soft shadow)
      const ao = ctx.createLinearGradient(0, H * 0.86, 0, H);
      ao.addColorStop(0, 'rgba(0,0,0,0)'); ao.addColorStop(1, 'rgba(0,0,0,0.30)');
      ctx.fillStyle = ao; ctx.fillRect(0, H * 0.86, W, H * 0.14);
    });
    const mat = new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.22, metalness: 0.0, clearcoat: 1.0, clearcoatRoughness: 0.08, envMapIntensity: 1.5, roughnessMap: (this.app.pbr && this.app.pbr.pinWear) || null });
    this.pinGeo = geo; this.pinMat = mat;
    for (let id = 1; id <= 10; id++) {
      const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true;
      const wrap = new THREE.Group(); wrap.add(m); wrap.visible = false; this.scene.add(wrap);
      this.pinMeshes[id] = { wrap, mesh: m };
    }
    // v1.4: live pins on the side lanes (L1 / L3 / L4) so the alley reads as a busy 4-lane club
    // v1.8: all 30 decorative pins are drawn with ONE InstancedMesh — 1 draw call instead of 30 (+ shadows)
    this.sidePins = [];
    const sideLaneX = [-1.932, 1.879, 3.812];
    const spots = pinSpots();
    const pinCount = sideLaneX.length * spots.length;
    const inst = new THREE.InstancedMesh(geo, mat, pinCount);
    inst.name = 'SidePinsInstanced';
    inst.castShadow = true; inst.receiveShadow = true;
    const dummy = new THREE.Object3D();
    let pi = 0;
    for (const cx of sideLaneX) {
      for (const sp of spots) {
        dummy.position.set(cx + sp.x, 0, sp.z);
        dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(pi++, dummy.matrix);
        this.sidePins.push({ x: cx + sp.x, y: 0, z: sp.z });
      }
    }
    inst.instanceMatrix.needsUpdate = true;
    try { inst.computeBoundingSphere(); } catch (_) {}
    this.scene.add(inst);
    this.sidePinsMesh = inst; this.sidePinCount = pinCount;
  }

  _buildBall(gltf) {
    let src = null;
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => { if (o.isMesh && !src) src = o; });
    const geo = src.geometry.clone();
    geo.computeBoundingBox();
    const bb = geo.boundingBox, c = bb.getCenter(new THREE.Vector3()), sz = bb.getSize(new THREE.Vector3());
    geo.translate(-c.x, -c.y, -c.z);
    const radius = Math.max(sz.x, sz.y, sz.z) / 2;
    // v1.4: glass-like marbled ball — MeshPhysicalMaterial (clearcoat 1.0 · roughness 0.05 · metalness 0.1)
    // with a crisp CanvasTexture marble swirl so the ceiling lights snap sharply on the surface.
    // v1.9: high-resolution procedural marble (1024×512) — deep navy base, layered pearl bands, fine veins, flake
    // specks. The base bowling_ball.glb mesh already carries real drilled finger holes, so the decal holes stay
    // OFF for this ball (no doubled holes).
    const marbleTex = canvasTex(1024, 512, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#060c22'); g.addColorStop(0.36, '#0e1f4a'); g.addColorStop(0.54, '#0a1534'); g.addColorStop(0.72, '#122a5e'); g.addColorStop(1, '#070f28');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      // broad depth clouds (soft radial blooms beneath the swirls)
      for (let i = 0; i < 9; i++) {
        const cx = ((i * 0.37 + 0.11) % 1) * w, cy = (0.12 + (i * 0.213) % 0.76) * h, rr = 0.16 * w + (i % 3) * 0.05 * w;
        const cg = ctx.createRadialGradient(cx, cy, 4, cx, cy, rr);
        cg.addColorStop(0, i % 2 ? 'rgba(40,80,170,0.34)' : 'rgba(12,22,64,0.5)'); cg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = cg; ctx.fillRect(0, 0, w, h);
      }
      const band = (color, alpha, width, amp, f1, f2, yb, ph) => {
        ctx.strokeStyle = color; ctx.globalAlpha = alpha; ctx.lineWidth = width; ctx.lineCap = 'round';
        ctx.beginPath();
        for (let x = -8; x <= w + 8; x += 4) {
          const t = (x / w) * Math.PI * 2;
          const y = h * yb + Math.sin(t * f1 + ph) * h * amp + Math.sin(t * f2 + ph * 1.7) * h * amp * 0.42 + Math.sin(t * (f2 * 2.3) + ph * 0.6) * h * amp * 0.16;
          if (x === -8) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke(); ctx.globalAlpha = 1;
      };
      band('#1d3f8c', 0.55, 54, 0.12, 1.0, 3.2, 0.24, 0.4);
      band('#3f7fe0', 0.50, 26, 0.11, 1.3, 3.8, 0.26, 0.9);
      band('#9fd0ff', 0.52, 9, 0.10, 1.4, 4.1, 0.30, 2.1);
      band('#1a3a86', 0.6, 46, 0.11, 1.2, 3.6, 0.56, 3.7);
      band('#4f8fe0', 0.42, 20, 0.10, 1.5, 4.0, 0.58, 4.1);
      band('#cfe8ff', 0.48, 5, 0.09, 1.7, 4.6, 0.62, 5.0);
      band('#2d5fb8', 0.45, 30, 0.09, 2.0, 5.1, 0.80, 1.2);
      band('#7ab6ff', 0.40, 7, 0.08, 2.3, 5.6, 0.82, 2.6);
      // fine pearl veins
      for (let k = 0; k < 14; k++) band(k % 2 ? '#bfe0ff' : '#1b3f8f', 0.32, 1.2 + (k % 3), 0.06, 2.2 + (k % 4) * 0.6, 5.2 + (k % 3), 0.08 + ((k * 0.173) % 0.84), k * 1.7);
      // flake specks (two passes: tiny dense + a few bright sparkles)
      for (let i = 0; i < 520; i++) { ctx.fillStyle = `rgba(170,210,255,${(0.16 + Math.random() * 0.3).toFixed(3)})`; ctx.beginPath(); ctx.arc(Math.random() * w, Math.random() * h, 0.5 + Math.random() * 1.3, 0, Math.PI * 2); ctx.fill(); }
      for (let i = 0; i < 46; i++) { ctx.fillStyle = 'rgba(235,246,255,0.85)'; ctx.beginPath(); ctx.arc(Math.random() * w, Math.random() * h, 1.1 + Math.random() * 1.3, 0, Math.PI * 2); ctx.fill(); }
      // lacquer band glow at the equator
      const gl = ctx.createLinearGradient(0, h * 0.38, 0, h * 0.62);
      gl.addColorStop(0, 'rgba(255,255,255,0)'); gl.addColorStop(0.5, 'rgba(180,215,255,0.10)'); gl.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gl; ctx.fillRect(0, h * 0.38, w, h * 0.24);
    });
    marbleTex.wrapS = THREE.RepeatWrapping; marbleTex.anisotropy = 8;
    const mat = new THREE.MeshPhysicalMaterial({
      map: marbleTex, color: 0xffffff, roughness: 0.05, metalness: 0.0,
      clearcoat: 1.0, clearcoatRoughness: 0.03, envMapIntensity: 1.6,
      sheen: 0.25, sheenColor: new THREE.Color(0x6ea8ff),
      roughnessMap: (this.app.pbr && this.app.pbr.ballScratch) || null,
    });
    this.ballGroup = new THREE.Group();
    const mesh = new THREE.Mesh(geo, mat); mesh.scale.setScalar(BALL_R / radius);
    mesh.castShadow = true; mesh.receiveShadow = true;
    this.ballGroup.add(mesh); this.ballGroup.visible = false;
    this.scene.add(this.ballGroup);
    this.ballMesh = mesh;
    this.ballBaseMat = mat;          // v1.4: marble default mat (미드나잇 블루 — 스킨 없는 기본 공)
    this.ballTexCache = {};
    // v1.7: three finger-hole shade decals on the ball surface (children of the rolling mesh → they spin with it and
    // show on every skin, procedural or real GLB)
    try { this.ballHoles = this._buildBallHoles(mesh); } catch (e) { console.warn('[bowling] finger holes skipped', e); }
  }

  /** v1.7 — three drilled finger holes (soft dark ovals with a subtle rim) tangent to the ball surface. */
  _buildBallHoles(mesh) {
    // v1.9: deeper hole decal — pitch-black bore, visible inner wall (offset shadow), cut edge + soft rim light.
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const x = c.getContext('2d');
    // soft outer contact shadow
    let g = x.createRadialGradient(64, 64, 40, 64, 64, 64);
    g.addColorStop(0, 'rgba(0,0,0,0.42)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, 128, 128);
    // bore (deep black, slightly off-centre toward the light so the inner wall reads)
    g = x.createRadialGradient(58, 56, 3, 64, 64, 52);
    g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.5, 'rgba(2,3,6,0.98)'); g.addColorStop(0.78, 'rgba(6,9,16,0.9)'); g.addColorStop(0.9, 'rgba(28,34,48,0.55)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.beginPath(); x.arc(64, 64, 52, 0, Math.PI * 2); x.fill();
    // inner wall crescent (far side of the bore catches a little light)
    x.strokeStyle = 'rgba(120,140,170,0.34)'; x.lineWidth = 5; x.lineCap = 'round';
    x.beginPath(); x.arc(64, 64, 37, Math.PI * 0.08, Math.PI * 0.86); x.stroke();
    // bright cut-edge lip on the lit side
    x.strokeStyle = 'rgba(235,244,255,0.42)'; x.lineWidth = 2.4;
    x.beginPath(); x.arc(64, 64, 49, Math.PI * 1.08, Math.PI * 1.82); x.stroke();
    const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
    const mat = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false, opacity: 0.98, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const grp = new THREE.Group(); grp.name = 'fingerHoles';
    const inv = 1 / (mesh.scale.x || 1);
    grp.scale.setScalar(inv);
    const dirs = [[0.0, 0.54, 0.84], [-0.30, 0.30, 0.90], [0.30, 0.30, 0.90]];
    const Z = new THREE.Vector3(0, 0, 1), d = new THREE.Vector3();
    for (const dir of dirs) {
      d.set(dir[0], dir[1], dir[2]).normalize();
      const disc = new THREE.Mesh(new THREE.CircleGeometry(BALL_R * 0.175, 24), mat);
      disc.position.copy(d).multiplyScalar(BALL_R * 1.006);
      disc.quaternion.setFromUnitVectors(Z, d);
      disc.renderOrder = 2;
      grp.add(disc);
    }
    mesh.add(grp);
    return grp;
  }

  /** v1.3 shop skin: restyle the 3D bowling ball (clearcoat · colour · marble pearl texture) — instant.
   *  v1.6: skins with a `model` (.glb, CC BY 4.0 · radius 0.1085 m = BALL_R · origin-centred) mount the
   *  real 3D ball as a child of the rolling ball mesh so physics / spin / aim all drive it as before. */
  applyBallSkin(skinId) {
    const skin = findSkin('ball', skinId) || BALL_SKINS[0];
    this.ballSkin = skin.id;
    if (!this.ballMesh) return;
    if (skin.model) { this._applyBallModel(skin); return; }
    // procedural skin → detach the real model, show the procedural marble ball again
    if (this.ballGlbRoot) { this.ballMesh.remove(this.ballGlbRoot); this.ballGlbRoot = null; this.ballGlbId = null; }
    // v1.9: the base bowling_ball.glb mesh has REAL finger holes → the decal holes stay hidden for every procedural
    // skin (the old default showed 3 geometry holes + 3 decals = doubled holes). Real GLB model skins turn them on.
    if (this.ballHoles) this.ballHoles.visible = false;
    const L = skin.look;
    if (L.original) { this.ballBaseMat.visible = true; this.ballMesh.material = this.ballBaseMat; return; }
    this.ballTexCache = this.ballTexCache || {};
    let tex = this.ballTexCache[skin.id];
    if (!tex) {
      const c = document.createElement('canvas'); c.width = 512; c.height = 256;
      drawBallSkinTexture(c.getContext('2d'), 512, 256, L, skin.id);
      tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = THREE.RepeatWrapping; tex.anisotropy = 8;
      this.ballTexCache[skin.id] = tex;
    }
    const mat = new THREE.MeshPhysicalMaterial({
      map: tex, color: 0xffffff, roughness: Math.min(0.05, L.rough), metalness: 0.0,
      clearcoat: 1.0, clearcoatRoughness: Math.min(0.05, L.clearcoatRough), envMapIntensity: Math.max(1.6, L.env),
      roughnessMap: (this.app.pbr && this.app.pbr.ballScratch) || null,
    });
    if (this.matEnv) mat.envMap = this.matEnv;
    const old = this.ballMesh.material;
    this.ballMesh.material = mat;
    if (old && old !== this.ballBaseMat && old.dispose) { try { old.dispose(); } catch (_) {} }
  }

  /** v1.6 — real .glb bowling ball skin. The GLB geometry is already normalised to BALL_R (0.1085 m) around
   *  the origin, so we cancel the procedural mesh's own scale on the child and let the parent mesh carry it. */
  _applyBallModel(skin) {
    if (this.ballMesh.material) this.ballMesh.material.visible = false;
    this.ballGlbCache = this.ballGlbCache || {};
    this._ballGlbLoading = this._ballGlbLoading || {};
    const attach = (root) => {
      if (!this.ballMesh || this.ballSkin !== skin.id) return;   // skin changed while the file downloaded
      if (this.ballGlbRoot && this.ballGlbRoot !== root) this.ballMesh.remove(this.ballGlbRoot);
      const inv = 1 / (this.ballMesh.scale.x || 1);
      root.scale.setScalar(inv);
      root.position.set(0, 0, 0); root.rotation.set(0, 0, 0);
      root.visible = true;
      if (root.parent !== this.ballMesh) this.ballMesh.add(root);
      this.ballGlbRoot = root; this.ballGlbId = skin.id;
      if (this.ballHoles) this.ballHoles.visible = true;   // v1.9: smooth GLB skins get the deep 3-hole decals
    };
    const cached = this.ballGlbCache[skin.id];
    if (cached) { attach(cached); return; }
    if (this._ballGlbLoading[skin.id]) return;
    this._ballGlbLoading[skin.id] = true;
    const loader = new GLTFLoader();
    loader.load(skin.model, (gltf) => {
      const root = gltf.scene;
      root.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (!m) continue;
          m.envMapIntensity = 1.6;
          try { if (m.metalness !== undefined) m.metalness = 0.0; if (m.roughness !== undefined) m.roughness = Math.min(m.roughness, 0.05); } catch (_) {}
          if (this.matEnv && !m.envMap) m.envMap = this.matEnv;
          m.needsUpdate = true;
        }
      });
      this.ballGlbCache[skin.id] = root;
      attach(root);
    }, undefined, (e) => { console.warn('[bowling] ball model load failed', skin.id, e); this._ballGlbLoading[skin.id] = false; });
  }

  /** v1.9 — the scanned club's roof carries a texture of dotted light panels (the ":::::" ceiling). Hide every
   *  ceiling-only mesh (bounding-box centre above 2.05 m) and lay our own clean dark ceiling with warm recessed
   *  cove light washing in from both side walls and a couple of broad, soft pools down the lane. */
  _buildCoveCeiling(root) {
    try {
      if (!root) return;
      root.updateMatrixWorld(true);
      const box = new THREE.Box3(); const kill = [];
      root.traverse((o) => {
        if (!o.isMesh) return;
        box.setFromObject(o); if (box.isEmpty()) return;
        const cy = (box.min.y + box.max.y) / 2;
        if (cy > 2.05) kill.push(o);
      });
      for (const o of kill) o.visible = false;
      this._ceilingHidden = kill.length;
      const c = document.createElement('canvas'); c.width = 512; c.height = 256; const x = c.getContext('2d');
      x.fillStyle = '#0a0c11'; x.fillRect(0, 0, 512, 256);
      // warm cove wash from the left / right ceiling edges (indirect light tucked at the wall line)
      let g = x.createLinearGradient(0, 0, 104, 0); g.addColorStop(0, 'rgba(255,204,134,0.96)'); g.addColorStop(0.22, 'rgba(255,186,112,0.55)'); g.addColorStop(1, 'rgba(255,170,95,0)');
      x.fillStyle = g; x.fillRect(0, 0, 104, 256);
      g = x.createLinearGradient(512, 0, 408, 0); g.addColorStop(0, 'rgba(255,204,134,0.96)'); g.addColorStop(0.22, 'rgba(255,186,112,0.55)'); g.addColorStop(1, 'rgba(255,170,95,0)');
      x.fillStyle = g; x.fillRect(408, 0, 104, 256);
      // broad, soft ceiling light pools (no dots) — one over the approach, one down the lane
      for (const [ux, uy, rr, a] of [[0.5, 0.16, 150, 0.34], [0.5, 0.56, 168, 0.24], [0.3, 0.86, 110, 0.16], [0.7, 0.86, 110, 0.16]]) {
        const rg = x.createRadialGradient(512 * ux, 256 * uy, 4, 512 * ux, 256 * uy, rr);
        rg.addColorStop(0, `rgba(255,232,198,${a})`); rg.addColorStop(0.55, `rgba(255,220,176,${(a * 0.35).toFixed(3)})`); rg.addColorStop(1, 'rgba(255,220,176,0)');
        x.fillStyle = rg; x.fillRect(0, 0, 512, 256);
      }
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: true, side: THREE.DoubleSide });
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(8.6, 25.5), mat);
      plane.rotation.x = Math.PI / 2;          // face down
      plane.position.set(0, 2.02, -7.4);
      this.scene.add(plane);
      this.coveCeiling = plane;
    } catch (e) { console.warn('[bowling] cove ceiling skipped', e); }
  }

  /* ------------------------- monitor gag show (random funny clips + typography fallback) ------------------------- */
  _buildShow() {
    for (const k in SHOW_DEF) {
      const def = SHOW_DEF[k];
      if (def.img) { const im = new Image(); im.crossOrigin = 'anonymous'; im.src = 'assets/ui/' + def.img; this.showImg[k] = im; }
    }
    this._buildFunnyVideo();
  }

  /** v1.6 — one hidden muted <video> shared by all 35 funny clips (iOS Safari only keeps a tiny number
   *  of video decoders alive, so a single element that swaps its src is far safer than 35 videos). */
  _buildFunnyVideo() {
    if (this.funnyVideo) return;
    try {
      const v = document.createElement('video');
      v.muted = true; v.defaultMuted = true; v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', '');
      v.playsInline = true; v.loop = false; v.preload = 'auto'; v.crossOrigin = 'anonymous';
      v.style.cssText = 'position:fixed;left:-4px;top:-4px;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1';
      document.body.appendChild(v);
      const tex = new THREE.VideoTexture(v);
      tex.colorSpace = THREE.SRGBColorSpace; tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter; tex.flipY = false;   // MonitorScreen UV: v top→bottom
      this.funnyVideo = v; this.funnyTex = tex;
    } catch (e) { console.warn('[bowling] funny clip video unavailable', e); }
  }

  /**
   * v1.2 slot (kept for compatibility): swap any show kind to one specific downloaded GIF / image / video —
   *   __app.bowling.setShowMedia('strike', 'assets/crt/my_strike.mp4')  (null restores the random funny pool)
   */
  setShowMedia(kind, url) {
    if (!SHOW_DEF[kind]) return false;
    const old = this.showMedia[kind];
    if (old && old.type === 'video') { try { old.el.pause(); old.el.remove(); } catch (_) {} if (old.tex) old.tex.dispose(); }
    if (!url) { delete this.showMedia[kind]; return true; }
    if (/\.(mp4|webm|ogv)(\?|$)/i.test(url)) {
      const v = document.createElement('video');
      v.muted = true; v.defaultMuted = true; v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', '');
      v.playsInline = true; v.loop = false; v.preload = 'auto'; v.crossOrigin = 'anonymous'; v.src = url;
      v.style.cssText = 'position:fixed;left:-4px;top:-4px;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1';
      document.body.appendChild(v);
      const tex = new THREE.VideoTexture(v);
      tex.colorSpace = THREE.SRGBColorSpace; tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter; tex.flipY = false;   // MonitorScreen UV: v top→bottom
      this.showMedia[kind] = { type: 'video', el: v, tex };
    } else {
      const im = new Image(); im.crossOrigin = 'anonymous'; im.src = url;
      this.showMedia[kind] = { type: 'image', el: im };
    }
    return true;
  }

  _startShow(kind, opts = {}) {
    const def = SHOW_DEF[kind]; if (!def) return;
    this._stopShow();
    const e = this.showMedia[kind];
    if (e) { this._startOverrideShow(kind, def, e); return; }
    // v1.9: ONE retro clip that matches THIS outcome exactly (streak count · 7-10 split → ACES · foul → referee)
    const clip = pickRetroClip(kind, { ...(opts || {}), lastId: this.funnyPicker.lastId });
    if (clip) {
      this.funnyPicker.lastId = clip.id; this.funnyPicker.history.push(clip.id);
      if (this.funnyPicker.history.length > 64) this.funnyPicker.history.shift();
      this._startFunnyClip(kind, clip, def);
      return;
    }
    // no pool / no video element → built-in typography show
    this.show = { kind, t0: performance.now(), t: 0, dur: def.dur, usingVideo: false, phase: 'text' };
    this._drawShowFrame(kind, 0);
  }

  /** v1.9 — play ONE retro MP4 on the monitor glass, once (loop = false).
   *  · While the clip buffers, the typography card is painted (no black flash); 'playing' swaps in the VideoTexture.
   *  · The MP4 ends with the last frame held 0.45 s → 0.45 s fade to black; on 'ended' (or when its duration
   *    elapses) the monitor freezes that frame and runs the fade phase → score board fades back in.
   *  · A tap during the clip skips straight to the short fade (skipShow). */
  _startFunnyClip(kind, clip, def) {
    const dur = Math.max(1.0, clip.dur || def.dur);
    const t0 = performance.now();
    this._showSeq = (this._showSeq || 0) + 1;
    this.show = { kind, clipId: clip.id, clip, def, t0, t: 0, dur, usingVideo: false, phase: 'play', fadeT: 0, fadeDur: RETRO_FADE_SEC, inT: 0, token: this._showSeq, timers: [], playFailed: false, attempts: 0 };
    if (this.bannerPlane) this.bannerPlane.visible = false;   // v1.9.6: no Korean chip over the clip art
    this._drawShowFrame(kind, 0);
    this._buildFunnyVideo();
    this._armFunnyClip(clip, clip.file + FUNNY_VER, 0);
  }

  /** v2.1.5 (#49949) — clear pending playback timers of a show (skip / stop / fade / superseded clip). */
  _clearShowTimers(st) {
    if (!st) return;
    try { for (const t of (st.timers || [])) clearTimeout(t); } catch (_) {}
    st.timers = [];
  }

  /** v2.1.5 (#49949) — robust one-shot MP4 start on desktop + iOS/iPad Safari:
   *   wait for loadeddata/canplay (timeout) → play() → on reject retry once → safe typography fallback (never stuck).
   *   Every callback is bound to the show token so a skipped / superseded clip can never leak into the next roll. */
  _armFunnyClip(clip, url, attempt = 0) {
    const st = this.show;
    const v = this.funnyVideo, tex = this.funnyTex;
    if (!st || !v || !tex || st.clipId !== clip.id || st.token !== this._showSeq) return;
    const token = st.token;
    const alive = () => this.show === st && st.token === token && st.phase === 'play' && !st.usingVideo;
    st.attempts = attempt;
    const later = (fn, ms) => { const id = setTimeout(() => { try { if (alive()) fn(); } catch (_) {} }, ms); st.timers.push(id); return id; };
    try { v.onplaying = null; v.onended = null; v.onerror = null; } catch (_) {}
    let fresh = false;
    try {
      if (v.getAttribute('data-clip') !== url) {
        v.setAttribute('data-clip', url); v.src = url; fresh = true; try { v.load(); } catch (_) {}
      } else {
        try { v.currentTime = 0; } catch (_) {}
        if (v.ended || v.readyState < 2) { try { v.load(); } catch (_) {} fresh = true; }
      }
    } catch (_) {}
    const va0 = (v.videoWidth && v.videoHeight) ? v.videoWidth / v.videoHeight : (clip.w / clip.h);
    const na0 = this.monRect ? (this.monRect.w / this.monRect.h) : 1.568;
    const fit = () => {
      // fit the retro clip (512×320 = 1.6:1) to the monitor glass (≈1.568:1) without stretching
      const va = (v.videoWidth && v.videoHeight) ? v.videoWidth / v.videoHeight : va0;
      if (va < na0) { const r = va / na0; tex.repeat.set(1, r); tex.offset.set(0, (1 - r) / 2); }
      else if (va > na0) { const r = na0 / va; tex.repeat.set(r, 1); tex.offset.set((1 - r) / 2, 0); }
      else { tex.repeat.set(1, 1); tex.offset.set(0, 0); }
    };
    v.onplaying = () => {
      if (!alive()) return;
      if (performance.now() - st.t0 > 8000) return;   // far too late → keep the typography card instead
      st.usingVideo = true; st.playFailed = false;
      st.t0 = performance.now(); st.t = 0;
      fit();
      this._swapMonTex(tex);
      if (this.bannerPlane) this.bannerPlane.visible = false;   // v1.9.6: clip art stays 100% unobstructed
    };
    v.onended = () => {
      if (this.show !== st || st.token !== token || st.clipId !== clip.id) return;
      if (st.phase === 'play') this._beginRetroFade(RETRO_FADE_SEC);
    };
    const fail = (why) => {
      if (!alive()) return;
      if (attempt < 1) { later(() => this._armFunnyClip(clip, url, attempt + 1), 90); }
      else {
        st.playFailed = true;
        try { console.warn('[bowling] retro clip could not start → typography fallback', clip.id, why && (why.name || why)); } catch (_) {}
      }
    };
    v.onerror = () => fail('error');
    const tryPlay = () => {
      if (!alive()) return;
      let p = null;
      try { p = v.play(); } catch (e) { fail(e); return; }
      if (p && typeof p.catch === 'function') p.catch((e) => fail(e));
      later(() => { if (alive() && v.readyState < 2) fail('stalled'); }, 2400);
    };
    if (v.readyState >= 2) { tryPlay(); return; }
    let done = false;
    const once = () => {
      if (done || !alive()) return; done = true;
      try { v.removeEventListener('loadeddata', once); v.removeEventListener('canplay', once); } catch (_) {}
      tryPlay();
    };
    try { v.addEventListener('loadeddata', once); v.addEventListener('canplay', once); } catch (_) {}
    later(once, attempt === 0 ? 2600 : 3000);   // timeout → try play anyway (retry + safe fallback guard it)
  }

  /** v1.9 — freeze the clip's last frame on the monitor canvas and fade it to black over `dur` s. */
  _beginRetroFade(dur = RETRO_FADE_SEC) {
    const st = this.show; if (!st || st.phase === 'fade' || st.phase === 'in') return;
    st.phase = 'fade'; st.fadeT = 0; st.fadeDur = Math.max(0.08, Number(dur) || RETRO_FADE_SEC); st.inT = 0;
    this._clearShowTimers(st);
    try { if (this.funnyVideo) { this.funnyVideo.onended = null; this.funnyVideo.onplaying = null; this.funnyVideo.onerror = null; this.funnyVideo.pause(); } } catch (_) {}
    this._swapMonTex(this.monTex);   // canvas takes over: frozen video frame → black
  }

  /** v1.9 — one fade frame: last video frame + black overlay at alpha k. */
  _drawRetroFade(k) {
    const ctx = this.monCtx, W = this.monCanvas.width, H = this.monCanvas.height, v = this.funnyVideo;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.shadowBlur = 0;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    try {
      if (v && v.readyState >= 2 && v.videoWidth > 0) {
        const sc = Math.max(W / v.videoWidth, H / v.videoHeight), dw = v.videoWidth * sc, dh = v.videoHeight * sc;
        ctx.drawImage(v, (W - dw) / 2, (H - dh) / 2, dw, dh);
      }
    } catch (_) {}
    ctx.fillStyle = `rgba(0,0,0,${clamp(k, 0, 1).toFixed(3)})`; ctx.fillRect(0, 0, W, H);
    this.monTex.needsUpdate = true;
  }


  /** setShowMedia() override path (v1.2 API) — one fixed clip / image for a kind. */
  _startOverrideShow(kind, def, e) {
    let usingVideo = false, dur = def.dur;
    if (e.type === 'video' && e.tex) {
      const v = e.el;
      const va = (v.videoWidth && v.videoHeight) ? v.videoWidth / v.videoHeight : 1.568;
      const na = this.monRect.w / this.monRect.h;
      if (va < na) { const r = va / na; e.tex.repeat.set(1, r); e.tex.offset.set(0, (1 - r) / 2); }
      else { const r = na / va; e.tex.repeat.set(r, 1); e.tex.offset.set((1 - r) / 2, 0); }
      try { v.currentTime = 0; } catch (_) {}
      try { const p = v.play(); if (p && p.catch) p.catch(() => {}); } catch (_) {}
      usingVideo = true;
      dur = Math.min(2.4, Math.max(1.8, (isFinite(v.duration) && v.duration > 0 ? v.duration : 2.2)));
      this._swapMonTex(e.tex);
      if (this.bannerPlane) this.bannerPlane.visible = false;   // v1.9.6: never draw over a playing video
    }
    this.show = { kind, t0: performance.now(), t: 0, dur, usingVideo };
    if (!usingVideo) this._drawShowFrame(kind, 0);
    if (usingVideo) setTimeout(() => {
      if (!this.show || this.show.kind !== kind || !this.show.usingVideo) return;
      const v = e.el;
      if (v.error || v.readyState < 2) {   // the clip could not start → built-in typography show instead
        this.show.usingVideo = false; this.bannerPlane.visible = false; this._swapMonTex(this.monTex); this._drawShowFrame(kind, 0.5);
      }
    }, 900);
  }

  _stopShow() {
    if (!this.show) return;
    const st = this.show;
    this._clearShowTimers(st);
    const med = this.showMedia[st.kind];
    if (med && med.type === 'video') { try { med.el.pause(); } catch (_) {} }
    if (this.funnyVideo && st.clipId) { try { this.funnyVideo.onplaying = null; this.funnyVideo.onended = null; this.funnyVideo.onerror = null; this.funnyVideo.pause(); } catch (_) {} }
    this.show = null;
    if (this.bannerPlane) this.bannerPlane.visible = false;
    this._swapMonTex(this.monTex);
  }

  /** v1.9 — compact result chip (top-left) drawn on the plane just in front of the monitor glass.
   *  The retro clips carry their own title art, so the Korean result tag stays a small chip at the top
   *  instead of a lower third that would cover the animation. */
  _drawBanner(kind, t, defOverride) {
    const ctx = this.bannerCtx, W = 1024, H = 584, def = defOverride || SHOW_DEF[kind]; if (!ctx || !def) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
    ctx.globalAlpha = 1; ctx.shadowBlur = 0;
    const a = clamp(t * 6, 0, 1);
    const slide = (1 - easeOutCubic(clamp(t * 5, 0, 1))) * 26;
    const kF = '800 54px "Pretendard Variable", "Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
    const sF = '600 24px "Pretendard Variable", "Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
    ctx.font = kF; const kw = ctx.measureText(def.ko).width;
    ctx.font = sF; const sw = ctx.measureText(def.sub).width;
    const bw = Math.min(W - 56, Math.max(kw, sw) + 76), bh = 112, bx = 28, by = 24 - slide;
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(4,6,10,0.74)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(bx, by, bw, bh, 18); else ctx.rect(bx, by, bw, bh);
    ctx.fill();
    ctx.fillStyle = def.accent; ctx.fillRect(bx + 14, by + 18, 6, bh - 36);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = kF; ctx.shadowColor = hexA(def.accent, 0.8); ctx.shadowBlur = 16; ctx.fillStyle = '#fff6e2';
    ctx.fillText(def.ko, bx + 38, by + 64);
    ctx.shadowBlur = 0; ctx.font = sF; ctx.fillStyle = 'rgba(240,244,250,0.9)';
    ctx.fillText(def.sub, bx + 40, by + 96);
    ctx.globalAlpha = 1;
    this.bannerTex.needsUpdate = true;
  }

  /** One show frame painted into the monitor canvas (1024×584). */
  _drawShowFrame(kind, t) {
    const ctx = this.monCtx, W = this.monCanvas.width, H = this.monCanvas.height;
    const def = SHOW_DEF[kind]; if (!def) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1; ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';
    const bg = ctx.createRadialGradient(W / 2, H * 0.46, 30, W / 2, H * 0.5, W * 0.62);
    bg.addColorStop(0, '#1b2333'); bg.addColorStop(0.55, '#0c1119'); bg.addColorStop(1, '#04060a');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    const halo = ctx.createRadialGradient(W / 2, H * 0.42, 10, W / 2, H * 0.42, W * 0.42);
    halo.addColorStop(0, hexA(def.accent, 0.34 * Math.min(1, t * 6))); halo.addColorStop(1, hexA(def.accent, 0));
    ctx.fillStyle = halo; ctx.fillRect(0, 0, W, H);
    const med = this.showMedia[kind];
    const medEl = med && med.el;
    const medReady = medEl && (med.type === 'video' ? (medEl.readyState >= 2 && medEl.videoWidth > 0) : (medEl.complete && medEl.naturalWidth > 0));
    if (medReady) {
      // cover-crop the downloaded media into the monitor glass
      const mw = med.type === 'video' ? medEl.videoWidth : medEl.naturalWidth, mh = med.type === 'video' ? medEl.videoHeight : medEl.naturalHeight;
      const sc = Math.max(W / mw, H / mh), dw = mw * sc, dh = mh * sc;
      ctx.drawImage(medEl, (W - dw) / 2, (H - dh) / 2, dw, dh);
    } else {
      // light beams
      const bt = t * 0.55;
      for (let i = 0; i < 9; i++) {
        const a = bt + i * (Math.PI * 2 / 9) + 0.2, len = W * 0.75;
        const gr = ctx.createLinearGradient(W / 2, H * 0.42, W / 2 + Math.cos(a) * len, H * 0.42 + Math.sin(a) * len * 0.55);
        gr.addColorStop(0, hexA(def.accent, 0.22 * Math.min(1, t * 5))); gr.addColorStop(1, hexA(def.accent, 0));
        ctx.strokeStyle = gr; ctx.lineWidth = 26; ctx.beginPath(); ctx.moveTo(W / 2, H * 0.42); ctx.lineTo(W / 2 + Math.cos(a) * len, H * 0.42 + Math.sin(a) * len * 0.55); ctx.stroke();
      }
      // logo (OpenGameArt M_*.png) — pops in, then floats
      const img = this.showImg[kind];
      if (img && img.complete && img.naturalWidth) {
        const pop = 1 + 0.22 * Math.exp(-10 * t) + 0.012 * Math.sin(t * 5.0);
        const lw = W * 0.72 * pop, lh = lw * img.naturalHeight / img.naturalWidth;
        const ly = H * 0.40 - lh / 2 + Math.sin(t * 2.4) * 5;
        ctx.save();
        ctx.globalAlpha = Math.min(1, t * 9);
        ctx.shadowColor = hexA(def.accent, 0.85); ctx.shadowBlur = 34;
        ctx.drawImage(img, (W - lw) / 2, ly, lw, lh);
        ctx.restore();
      }
      // Korean headline (Pretendard): the hero for kinds with no logo, the caption otherwise
      const hero = !def.img;
      const pop = 1 + 0.16 * Math.exp(-9 * t);
      ctx.save();
      ctx.translate(W / 2, hero ? H * 0.44 : H * 0.68);
      ctx.scale(pop, pop);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const fs = hero ? 150 : 92;
      ctx.font = `800 ${fs}px "Pretendard", "Pretendard Variable", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif`;
      ctx.shadowColor = hexA(def.accent, 0.9); ctx.shadowBlur = hero ? 46 : 26;
      const tg = ctx.createLinearGradient(0, -fs / 2, 0, fs / 2);
      tg.addColorStop(0, '#ffffff'); tg.addColorStop(0.55, '#ffe9bd'); tg.addColorStop(1, def.accent);
      ctx.fillStyle = tg; ctx.fillText(def.ko, 0, 0);
      ctx.restore();
      ctx.save();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '600 32px "Pretendard", "Pretendard Variable", "Apple SD Gothic Neo", sans-serif';
      ctx.globalAlpha = Math.min(1, Math.max(0, (t - 0.12) * 6));
      ctx.fillStyle = 'rgba(236,240,246,0.84)';
      ctx.fillText(def.sub, W / 2, hero ? H * 0.70 : H * 0.88);
      ctx.restore();
      // spark / confetti burst (deterministic — same layout every frame)
      const burst = Math.min(1, t / 0.9);
      for (let i = 0; i < 90; i++) {
        const a = (i * 2.399963) % (Math.PI * 2), sp = 180 + (i % 11) * 42;
        const px = W / 2 + Math.cos(a) * sp * (0.35 + burst) * 1.55, py = H * 0.42 + Math.sin(a) * sp * (0.35 + burst) * 0.85 + 190 * t * t;
        const life = Math.max(0, 1 - t / (def.dur * 1.05));
        const sz = (i % 3 === 0) ? 9 : 6;
        ctx.save(); ctx.translate(px, py); ctx.rotate(t * 3 + i); ctx.globalAlpha = life * (0.55 + 0.4 * ((i % 5) / 5));
        ctx.fillStyle = i % 4 === 0 ? '#ffffff' : (i % 4 === 1 ? def.accent : (i % 4 === 2 ? '#ffe066' : '#ff9f5a'));
        ctx.fillRect(-sz / 2, -sz / 2, sz, sz * 1.7);
        ctx.restore();
      }
    }
    // CRT glass: scanlines + travelling glint + vignette (over downloaded media too)
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 2);
    const gx = ((t * 0.9) % 1.25 - 0.12) * W;
    const gl = ctx.createLinearGradient(gx - 140, 0, gx + 140, 0);
    gl.addColorStop(0, 'rgba(255,255,255,0)'); gl.addColorStop(0.5, 'rgba(255,255,255,0.16)'); gl.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gl; ctx.fillRect(gx - 140, 0, 280, H);
    const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.45, W / 2, H / 2, W * 0.62);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
    this.monTex.needsUpdate = true;
  }

  /* ------------------------- lifecycle ------------------------- */
  /** v1.2 home: the whole 4-lane club, racked pins, ball on the approach, breathing camera. */
  enterHome() {
    this.multi = null; this.pendingResult = null; this._pendingGameOver = false; this._gameOverInfo = null;
    this._pendingBowlFx = null;
    this.rules = null; this.state = 'home'; this.homeT = 0;
    this.aiAim = null; this.aimSmoothX = 0;
    this.pinsetter = null; this.ballReturn = null;
    this._stopShow();
    // v1.7: calm home state — no leftover hit-stop / pulse / particles
    this.hitStop = 0; this.slowmo = null; this.timeScale = 1; this.shake = 0; this._matchPointRoll = false; this._dynFov = 0;
    this.envPulse = 0; this.envPulseT = 0;
    try { if (this.sparkPool) this.sparkPool.clear(); if (this.dustPool) this.dustPool.clear(); this._updateEnvPulse(99); } catch (_) {}
    try { if (this.bloomPass) { this.deckFlash = 0; this.deckFlashArmed = false; if (this.deckFlashLight) this.deckFlashLight.intensity = 0; if (this.deckStripMat) this.deckStripMat.color.setHex(0xffc46a).multiplyScalar(2.2); } } catch (_) {}
    const spots = pinSpots(); const hm = {}; for (const s of spots) hm[s.id] = s;
    for (let id = 1; id <= 10; id++) {
      const pm = this.pinMeshes[id];
      pm.wrap.userData.pitGone = false;
      pm.wrap.visible = true; pm.wrap.position.set(hm[id].x, 0, hm[id].z);
      pm.wrap.quaternion.identity(); pm.wrap.scale.setScalar(1);
    }
    if (this.sweep) this.sweep.visible = false;
    if (this.rackPlate) this.rackPlate.visible = false;
    this.ballGroup.visible = true;
    this.ballMesh.position.set(0.02, BALL_R + 0.001, 0.34);
    this.ballMesh.quaternion.setFromEuler(new THREE.Euler(0.5, 0.9, 0.2));
    // v1.4: reset contact AO shadows for the home rack
    if (this.ballShadow) { this.ballShadow.visible = true; this.ballShadow.position.set(0.02, 0.0075, 0.34); this.ballShadow.scale.setScalar(1); this.ballShadow.material.opacity = 0.9; }
    for (let id = 1; id <= 10; id++) { const sh = this.pinShadows[id]; if (sh) { sh.visible = true; sh.position.set(this.pinHome[id].x, 0.008, this.pinHome[id].z); sh.scale.setScalar(1.15); sh.material.opacity = 0.85; } }
    if (this.guideGroup) this.guideGroup.visible = false;
    this.camState = 'home';
    this._drawMonitor(false);
  }

  _updateHomeCamera() {
    const cam = this.camera; const t = this.homeT;
    const w = this.app.width || innerWidth, h = this.app.height || innerHeight;
    const portrait = w < h;
    const fov = portrait ? 60 : 44;
    if (Math.abs(cam.fov - fov) > 0.05) { cam.fov = fov; cam.updateProjectionMatrix(); }
    const sway = Math.sin(t * 0.11);
    const breathe = Math.sin(t * 0.07);
    const pos = _bA.set(sway * (portrait ? 0.26 : 0.42), 1.42 + Math.sin(t * 0.09) * 0.06, 3.9 + breathe * 0.30);
    const subj = _bB.set(sway * 0.3, 0.72, -14.0);
    const dir = _bC.copy(subj).sub(pos).normalize();
    const right = _bD.crossVectors(dir, _UP_Y).normalize();
    const shift = portrait ? 0 : 0.70;
    const tgt = _bE.copy(subj).addScaledVector(right, -shift);
    cam.position.copy(pos); cam.lookAt(tgt);
  }

  start(mode, opts = {}) {
    this.mode = mode; // classic | spare
    this.opts = opts;
    this.rules = new BowlingRules(mode, opts);
    this.multi = opts.multi ? { slot: opts.slot | 0, names: (opts.names || []).slice() } : null;
    this.pendingResult = null; this._pendingGameOver = false; this._gameOverInfo = null; this._lastRollCtx = null;
    this._pendingBowlFx = null; this._shotOcclusion = false;
    this._shotSpeeds = [];
    this.shotSeq = 0;
    // v1.8: reset damped aim / AI aim adjustment
    this.aiAim = null; this.aimSmoothX = 0;
    this.app.audio.stopLoop('bowl_roll_loop');
    this._rollLoopOn = false;
    // v1.9: oil pattern condition — friction zones follow the chosen pattern (house / short / long)
    this.oil = (opts && OIL_PATTERNS[opts.oil]) ? opts.oil : 'house';
    if (!this.physics || this.physics._oil !== this.oil) {
      try { if (this.physics) this.physics.clearBall(); } catch (_) {}
      this.physics = new BowlingPhysics(this.RAPIER, { lane: oilLane(this.oil) });
      this.physics._oil = this.oil;
    }
    this.physics.clearBall();
    this._paintOilMap(this.oil);
    this.aim = { x: 0.0, power: 0.62, angle: 0, spin: 0.15, z: 0.06 };
    this.aimSmoothX = this.aim.x; this.aiAim = null;
    this.timeScale = 1; this.slowmo = null; this.slowmoDone = false;
    this.hitStop = 0; this.shake = 0; this._matchPointRoll = false; this._dynFov = 0;
    this.envPulse = 0; this.envPulseT = 0;
    try { if (this.sparkPool) this.sparkPool.clear(); if (this.dustPool) this.dustPool.clear(); this._updateEnvPulse(99); } catch (_) {}
    this.pinsetter = null; this.ballReturn = null; this.swing = null;
    this.camState = 'aim'; this.camFov = this._aimFov();
    this.camView.pos.set(this.aim.x * 0.60, 1.60, 4.42); this.camView.tgt.set(this.aim.x * 1.0, -0.92, -8.0);   // v2.1.0 aim pose
    this.zoom = null; this.impactBlend = null; this.impactT = 0; this.shake = 0;
    this.state = 'aim';
    this.aiPending = false;
    this._foulThisRoll = false;
    this._stopShow();
    this._beginBall(true);
    if (this.guideGroup) this.guideGroup.visible = false;
  }

  stop() {
    this.app.audio.stopLoop('bowl_roll_loop');
    this._rollLoopOn = false;
    this.aiAim = null;
    if (this.physics) this.physics.clearBall();
    this._stopShow();
    this._pendingBowlFx = null;
    this.state = 'idle';
    this.zoom = null;
  }

  /** v1.8 — LERP/damping aim-x: `aim.x` is the target (drag · uiSetAim), `aimSmoothX` is what the ball on the
   *  approach, the hook guide and the aim camera draw (≈ 62 ms time-constant → weighty but responsive). */
  _updateAimSmoothing(dt) {
    const tx = Number(this.aim && this.aim.x);
    const target = Number.isFinite(tx) ? tx : 0;
    const step = Math.max(0, Math.min(0.1, Number(dt) || 0));
    const k = 1 - Math.exp(-step * 16);
    const d = target - this.aimSmoothX;
    if (Math.abs(d) < 1e-5) this.aimSmoothX = target; else this.aimSmoothX += d * k;
  }

  // v2.1.0 (#49919): aim FOV narrowed (34→30.4 portrait · 30→26.8 landscape) so the pins read ~12% larger & sharper.
  _aimFov() { const w = this.app.width || innerWidth, h = this.app.height || innerHeight; return h > w ? 30.4 : 26.8; }

  _standingNow() { return this.rules.standingPins(); }

  _beginBall(first = false, skipRack = false) {
    const standing = this.rules.standingPins();
    this.physics.resetPinBodies(standing);
    this.physics.clearBall();
    for (let id = 1; id <= 10; id++) {
      const on = standing.includes(id);
      const pm = this.pinMeshes[id];
      pm.wrap.userData.pitGone = false;          // v1.3: fresh rack — clear the "dropped into the pit" flag
      pm.wrap.visible = on;
      pm.wrap.position.set(this.pinHome[id].x, 0, this.pinHome[id].z);
      pm.wrap.quaternion.identity(); pm.wrap.scale.setScalar(1);
      const sh = this.pinShadows[id]; if (sh) { sh.visible = on; sh.position.set(this.pinHome[id].x, 0.008, this.pinHome[id].z); sh.scale.setScalar(1.15); sh.material.opacity = 0.85; }
    }
    this.sweep.visible = false; this.rackPlate.visible = false;
    this.state = 'pinsetter';
    this._syncPinsFromPhysics();
    this._updateHud();
    this._drawMonitor();
    this.ballReturn = { t: 0, dur: 0.9 };
    this.ballGroup.visible = true;
    // v1.3 sound rule: NO ball-return / motor / rolling loop when the ball is placed on the approach.
    // Entering aim (or the rack set) must be silent apart from one soft landing tick below.
    if (skipRack) { this._afterRackIn(); return; }
    // deck descends from the machine and sets the rack on the deck (0.66 s)
    this.pinsetter = { kind: 'set', t: 0, set: standing.slice(), onDone: () => { this.pinsetter = null; this._afterRackIn(); } };
    // one very short, soft mechanical click when the deck starts down (no whirring sweep, no motor drone)
    this.app.audio.play('ui_click', { volume: 0.14, rate: 0.8 });
  }

  _afterRackIn() {
    if (this.state !== 'pinsetter') return;
    this._startAIM();
  }

  _startAIM() {
    this.state = 'aim'; this.aimTime = 0;
    this.camState = 'aim';
    // v1.7 safety: aiming never carries hit-stop / slow-motion / camera shake
    this.hitStop = 0; this.shake = 0; this.timeScale = 1; this.slowmo = null;
    this._updateHud();
    if (this.rules.isAI()) { this.aiPending = true; this.aiAim = null; this.aiTimer = 0.7 + Math.random() * 0.3; }   // v1.6 tempo: 0.7–1.0 s
  }

  _updateHud() {
    const r = this.rules; if (!r) return;
    const team = r.isTeam;
    const hud = {
      mode: this.mode, state: this.state, oil: this.oil,
      x: this.aim.x, power: this.aim.power, angle: this.aim.angle, spin: this.aim.spin,
      playerName: r.playerName(), isAI: r.isAI(), frame: r.frame, ball: r.ballInFrame,
      stage: r.stage, stageName: this.mode === 'spare' ? SPARE_STAGES[Math.min(4, r.stage)].name : '',
      message: this.hudMessage || '',
      game: (r.gameIndex | 0) + 1, games: r.games || 1,
      players: r.players, turn: r.turn, names: r.names || null,
      myTurn: this._myTurn(), canThrow: this._canThrow(),
      totals: this.mode === 'classic' ? r.totals() : [],
      averages: this.mode === 'classic' ? r.runningAverages() : [],
      isTeam: team, teamNames: team ? r.teamNames : null, teamCount: r.teamCount,
      teamTotals: team ? r.teamTotals() : null, teamAverages: team ? r.teamAverages() : null,
      turnTeam: team ? r.teamOf[r.turn] : -1, teamSize: team ? r.teamOf.filter((t) => t === r.teamOf[r.turn]).length : 0,
      standing: r.standingPins(),
      // v1.9: split badge — after the first ball of a frame the leave is an official split (head pin down, gap)
      split: (() => { try { if (this.mode !== 'classic' || r.ballInFrame !== 1) return false; const st = r.standingPins(); return !!(st && st.length > 1 && BowlingRules.isSplit(st)); } catch (_) { return false; } })(),
      rolls10: this.mode === 'classic' ? JSON.parse(JSON.stringify(r.rolls[0] || [])) : null,
      scores10: this.mode === 'classic' ? BowlingRules.frameScores(r.rolls[0] || []) : null,
      // v1.5: every player's roll sheet for the 2-row scoreboard (player + AI / 2P opponent)
      allRolls: this.mode === 'classic' ? JSON.parse(JSON.stringify(r.rolls || [])) : null,
      allScores: this.mode === 'classic' ? (r.rolls || []).map((rr) => BowlingRules.frameScores(rr)) : null,
    };
    this.hudState = hud;
    this.app.onHud && this.app.onHud(hud);
  }

  _canThrow() { return this.state === 'aim' && !!this.rules && !this.rules.isAI() && this._myTurn() && !this.pinsetter; }

  _crtState() {
    const r = this.rules;
    if (this.mode === 'spare') {
      const standing = r.standingPins();
      const pinMap = Array.from({ length: 10 }, (_, i) => standing.includes(i + 1));
      return { mode: 'spare', stage: r.stage, stageResults: r.stageResults, stageName: SPARE_STAGES[Math.min(4, r.stage)].name, pinMap, ballInFrame: r.stageBalls, message: this.hudMessage || '', done: r.done };
    }
    const np = r.players;
    const fs = r.rolls.map((rr) => BowlingRules.frameScores(rr));
    const st = {
      mode: 'classic', players: Array.from({ length: np }, (_, i) => r.playerName(i)), rolls: r.rolls, frameScores: fs,
      totals: r.totals(), grandTotals: r.totals(), averages: r.runningAverages(),
      game: (r.gameIndex | 0) + 1, games: r.games || 1,
      frame: r.frame, turnPlayer: r.turn, turn: r.turn, turnName: r.playerName(), message: this.hudMessage || '', done: r.done,
    };
    if (r.isTeam) {
      st.teams = r.teamRanking();
      st.turnTeam = r.teamOf[r.turn];
    }
    return st;
  }

  /** The 3D play-lane monitor: crisp CanvasTexture scoreboard (classic / team league / spare / idle). */
  _drawMonitor() {
    if (this.show) return;   // the retro clip / show owns the monitor while it runs
    this._paintMonitor();
  }

  /** Paint the score board into the monitor canvas (no show guard — also used for the fade-back-in). */
  _paintMonitor() {
    if (!this.monCanvas || !this.monCtx) return;
    const ctx = this.monCtx, W = this.monCanvas.width, H = this.monCanvas.height;
    if (!this.rules) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#04100b'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#0c3527'; ctx.fillRect(14, 14, W - 28, H - 28);
      ctx.fillStyle = '#bfeedd'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '700 150px "Arial Narrow", "Helvetica Neue", Arial, sans-serif'; ctx.fillText('CUE & LANE', W / 2, H * 0.40);
      ctx.fillStyle = '#d8a454'; ctx.font = '700 84px "Arial Narrow", "Helvetica Neue", Arial, sans-serif'; ctx.fillText('BOWLING  /  LANE 02', W / 2, H * 0.62);
      ctx.fillStyle = 'rgba(191,238,221,0.7)'; ctx.font = '600 46px "Arial Narrow", Arial, sans-serif'; ctx.fillText('TEN-PIN  ·  OPEN PLAY', W / 2, H * 0.79);
      this.monTex.needsUpdate = true; return;
    }
    ctx.setTransform(W / 660, 0, 0, H / 400, 0, 0);
    try { this.app.crt.drawScoreTo(ctx, this._crtState()); } catch (e) { console.warn('[bowling] monitor draw failed', e); }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.monTex.needsUpdate = true;
  }

  /* ------------------------- input: drag to move · flick up to throw ------------------------- */
  attachInput(el) {
    if (this.bound) return; this.bound = true;
    el.addEventListener('pointerdown', (e) => {
      if (this.show) { this.skipShow(); return; }   // v1.6: tap on the lane skips the monitor gag clip
      el.setPointerCapture && el.setPointerCapture(e.pointerId);
      const now = performance.now();
      this.pointers.set(e.pointerId, { sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, t0: now, moved: 0, mode: null, samples: [{ x: e.clientX, y: e.clientY, t: now }] });
    });
    el.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId); if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
      p.moved += Math.abs(dx) + Math.abs(dy);
      const tx = e.clientX - p.sx, ty = e.clientY - p.sy;
      if (!p.mode && p.moved > 10) p.mode = Math.abs(tx) > Math.abs(ty) * 1.1 ? 'move' : 'flick';
      if (p.mode === 'move' && this._canThrow()) {
        // walk the ball left / right along the approach (and up/down: forward past the foul line = foul)
        this.aim.x = clamp(this.aim.x + dx * 0.0017, -0.40, 0.40);
        this.aim.z = clamp(this.aim.z - dy * 0.0012, -0.06, 0.55);
        this._updateHud();
      }
      p.samples.push({ x: e.clientX, y: e.clientY, t: performance.now() });
      while (p.samples.length > 12) p.samples.shift();
    });
    const up = (e) => {
      const p = this.pointers.get(e.pointerId); this.pointers.delete(e.pointerId);
      if (!p) return;
      const now = performance.now();
      const dur = Math.max(1, now - p.t0);
      const dyTotal = p.sy - e.clientY, dxTotal = e.clientX - p.sx;
      const upward = p.mode === 'flick' || (p.mode === 'move' && dyTotal > 24);
      if (upward && this._canThrow() && dyTotal >= 24 && dur >= 60) {
        // v1.2 flick algorithm: power = 0.5·length + 0.5·speed, angle = lateral speed ratio, spin = curve
        const s = p.samples || [];
        let old = s[0]; for (const q of s) if (now - q.t <= 110) { old = q; break; }
        const dtWin = Math.max(16, now - old.t);
        const vUp = ((old.y - e.clientY) / dtWin) * 1000;           // px/s upward
        const vX = ((e.clientX - old.x) / dtWin) * 1000;
        const L = dyTotal;
        const power = clamp(0.5 * (L / 150) + 0.5 * (vUp / 900), 0.05, 1);
        const angleDeg = clamp((vX / Math.max(vUp, 1)) * 2.2, -3.5, 3.5);
        const mid = s[Math.floor(s.length / 2)] || { x: p.sx };
        const spinC = clamp((e.clientX - mid.x) / (0.18 * Math.max(40, L)), -0.6, 0.6);
        const spin = clamp(this.aim.spin - spinC, -0.9, 0.9);       // swipe bending right → right hook (+x) → negative spin
        this._doThrow({ x: this.aim.x, z: this.aim.z, speed: ballSpeed(power), angleDeg, spin });
      }
    };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  }

  uiSetAim(delta) { if (!this._myTurn()) return; Object.assign(this.aim, delta); this._updateHud(); }
  /** v1.6 tempo: tap / throw during the gag clip skips it immediately and returns to the scoreboard. */
  skipShow() {
    if (!this.show) return false;
    const st = this.show;
    if (st.phase === 'play' || st.phase === 'fade') {
      // v1.9: tap = short fade (0.22 s) from the current frame straight back to the score board
      st.phase = 'in'; st.inT = 0.10;
      this._clearShowTimers(st);
      try { if (this.funnyVideo) { this.funnyVideo.onended = null; this.funnyVideo.onplaying = null; this.funnyVideo.onerror = null; this.funnyVideo.pause(); } } catch (_) {}
      this._swapMonTex(this.monTex);
      if (this.bannerPlane) this.bannerPlane.visible = false;
      // v1.9.6 — skipped clip: don't keep the camera parked on the score board for the full clip length
      if (this.zoom) {
        if (this.zoom.phase === 'in') this.zoom.hold = Math.min(this.zoom.hold, 0.95);
        else if (this.zoom.phase === 'hold') this.zoom.hold = Math.min(this.zoom.hold, this.zoom.t + 0.95);
      }
    } else { this._stopShow(); this._paintMonitor(); this._firePendingGameOver(); }
    return true;
  }
  uiThrow() { if (this.show) { this.skipShow(); return; } if (!this._canThrow()) return; this._doThrow({ x: this.aim.x, z: this.aim.z, speed: ballSpeed(this.aim.power), angleDeg: 0, spin: this.aim.spin }); }
  /** Timing-gauge throw: power/spin locked by the player's taps (no sliders). */
  uiThrowGauge(power, spin) {
    if (this.show) { this.skipShow(); return; }
    if (!this._canThrow()) return;
    const p = clamp(power, 0.05, 1);
    this.aim.power = p; this.aim.spin = clamp(spin, -0.9, 0.9); this.aim.angle = 0;
    this._updateHud();
    this._doThrow({ x: this.aim.x, z: this.aim.z, speed: ballSpeed(p), angleDeg: 0, spin: this.aim.spin });
  }

  /* ------------------------- throw & roll ------------------------- */
  _doThrow(shot, remote = false) {
    this.rollShot = shot;
    // foul-line check: releasing on / past the foul line (z <= 0) is a foul delivery (USBC)
    this._foulThisRoll = (shot.z !== undefined ? shot.z : 0.06) <= 0;
    if (this.zoom) this._firePendingBowlFx();
    this.zoom = null; this.impactBlend = null; this.impactT = 0; this.shake = 0;
    if (this.guideGroup) this.guideGroup.visible = false;
    this.app.audio.play('pool_cue', { volume: 0.30, rate: 1.15 });
    // v1.8: mobile haptics — power-proportional short pulse on the local human's release (AI / remote / iOS = no-op)
    try {
      const human = !remote && !(this.rules && this.rules.isAI());
      if (human && this.aim.power >= 0.45 && typeof this.app.audio.vibrate === 'function') {
        const pat = hapticPatternFor('pinHit', this.aim.power);
        if (pat) this.app.audio.vibrate(pat);
      }
    } catch (_) {}
    // v1.3: the rolling loop is NOT started here — update() starts it only once the ball is really
    // rolling on the lane (speed > 0.5 m/s, before the pin deck) and stops it at the deck / stop.
    this._rollLoopOn = false;
    if (!remote && this.multi) {
      this.shotSeq = (this.rules.rollCount ? this.rules.rollCount() : 0) + 1;
      this.onShot && this.onShot({ seq: this.shotSeq, by: this.multi.slot, x: shot.x, z: shot.z, speed: shot.speed, angleDeg: shot.angleDeg, spin: shot.spin });
    }
    if (!remote) {
      // v1.4 release animation: back-swing → forward swing → the ball settles softly onto the lane
      this.state = 'swing';
      this.swing = { t: 0, dur: 0.66, shot };
      this.camState = 'aim';
      this._updateHud();
      return;
    }
    this._releaseShot(shot);
  }

  /** Actually launch the ball (after the v1.4 back/forward swing animation). */
  _releaseShot(shot) {
    this.state = 'rolling';
    try { this._shotSpeeds = this._shotSpeeds || []; this._shotSpeeds.push(shot.speed); } catch (_) {}
    this.rollTime = 0; this.settleT = 0; this.pinsHitThisRoll = 0;
    this.deckTime = 0; this._stillT = 0; this._soundCount = 0; this._lastGutter = 0;
    this.slowmoDone = false; this.slowmo = null; this.timeScale = 1;
    this.hitStop = 0; this.shake = 0; this._dynFov = 0;
    // v1.7 match-point detection: the final regulation roll of the 10th frame (the decisive strike moment)
    this._matchPointRoll = false;
    try {
      const r = this.rules;
      if (r && r.mode === 'classic' && r.frame === 9) {
        const f9 = (r.rolls && r.rolls[r.turn] && r.rolls[r.turn][9]) ? r.rolls[r.turn][9] : [];
        if (f9.length >= 2 || (f9.length === 1 && f9[0] !== 10)) this._matchPointRoll = true;
      }
    } catch (_) {}
    // v1.7: fine release-friction dust off a fast ball on the oiled lane
    try {
      const p = clamp((shot.speed - BOWL_SPEED.base) / BOWL_SPEED.span, 0, 1);
      if (p > 0.55) this._spawnDustPuff(shot.x, 0.03, (shot.z !== undefined ? shot.z : 0.06) - 0.16, 0, 0.35, Math.round(5 + p * 8), 0.16 + p * 0.2, 0.85 + p * 0.4);
    } catch (_) {}
    this.camState = 'follow';
    this.ballReturn = null;
    this.physics.launchBall(shot);
    this._updateHud();
  }

  _scheduleAI() {
    const r = this.rules;
    const standing = r.standingPins();
    // v1.6: realistic per-level dispersion + wild-release chance (see js/bowling-ai.js — unit-tested over
    // 30 simulated games per level: easy ≈ 90–115, medium ≈ 130–160, hard ≈ 175–215)
    const shot = bowlingAIShot({ level: r.aiLevel, standing, mode: r.mode });
    shot.z = 0.06;
    // v1.8 — humanisation: instead of snapping the ball and throwing, the AI slides its stance left/right
    // with tiny adjustments for 0.6–1.1 s, then settles exactly on the chosen line and throws.
    this.aiAim = {
      t: 0, dur: 0.6 + Math.random() * 0.5, from: this.aim.x, final: shot.x, shot,
      ph1: Math.random() * Math.PI * 2, ph2: Math.random() * Math.PI * 2, f1: 1.0 + Math.random() * 0.8,
      hudT: -1,
    };
  }

  _updateAIAim(dt) {
    const a = this.aiAim; if (!a) return;
    a.t += dt;
    const k = Math.max(0, Math.min(1, a.t / a.dur));
    const e = 1 - Math.pow(1 - k, 3);
    const env = Math.pow(1 - k, 1.4);
    const wob = (Math.sin(k * Math.PI * 2 * a.f1 + a.ph1) * 0.045 + Math.sin(k * Math.PI * 2 * a.f1 * 2.3 + a.ph2) * 0.020) * env;
    this.aim.x = clamp(a.from + (a.final - a.from) * e + wob, -0.40, 0.40);
    // HUD ~15 fps while the AI lines up (not every frame — avoids re-rendering the pin map each tick)
    const tick = Math.floor(a.t * 15);
    if (tick !== a.hudT) { a.hudT = tick; this._updateHud(); }
    if (a.t >= a.dur) {
      const shot = a.shot;
      this.aiAim = null;
      this.aim.x = shot.x; this.aim.angle = shot.angleDeg; this.aim.power = clamp((shot.speed - BOWL_SPEED.base) / BOWL_SPEED.span, 0.05, 1); this.aim.spin = shot.spin;
      this._updateHud();
      this._doThrow(shot);
    }
  }

  /** Replay another client's throw (online room). */
  applyRemoteShot(p) {
    if (!p) return;
    this.shotSeq = p.seq;
    this.aim.x = p.x; this.aim.power = clamp((p.speed - BOWL_SPEED.base) / BOWL_SPEED.span, 0.05, 1); this.aim.angle = p.angleDeg; this.aim.spin = p.spin; this.aim.z = p.z ?? 0.06;
    this._updateHud();
    this._doThrow({ x: p.x, z: p.z ?? 0.06, speed: p.speed, angleDeg: p.angleDeg, spin: p.spin }, true);
    this.shotSeq = p.seq;
  }

  /** Authoritative result from the thrower: arrives while the local replay still rolls, or after it settled. */
  applyRemoteBowlResult(res) {
    if (!res) return;
    if (this.state === 'rolling' || this.state === 'impact') { this.pendingResult = res; return; }
    if (this.state === 'await') { this._applyRemoteResult(res); return; }
  }

  _applyRemoteResult(res) {
    if (!res) return;
    try {
      this.rules.applyState(res.rules);
      // v2.1.5 (#49987) — the remote clip's streak must be read for the player who actually rolled (not a stale
      // local ctx): the thrower sends its player + frame with the result.
      if (res.player !== undefined) this._lastRollCtx = { p: res.player | 0, f: res.frame !== undefined ? (res.frame | 0) : this.rules.frame };
      this.physics.removePins(res.fallen || []);
      const out = {
        ...res.out, pins: res.pins | 0, frameOver: !!res.out.frameOver, gameOver: !!res.out.gameOver, gameEnd: !!res.out.gameEnd,
        strike: !!res.out.strike, spare: !!res.out.spare, gutter: !!res.out.gutter,
      };
      this._presentOutcome(out, res.fallen || [], res.standing || [], res.kind || null);
    } catch (e) {
      console.error('[bowling] remote result apply failed', e);
      this._beginBall();
    }
  }

  /* ------------------------- frame update ------------------------- */
  update(dt) {
    if (!this.ready || this.state === 'idle') return;
    if (this.state === 'home') {
      this.homeT += dt; this._updateHomeCamera();
      try { if (this.dustMotes) this.dustMotes.update(dt); if (this.dustPool) this.dustPool.update(dt); if (this.sparkPool) this.sparkPool.update(dt); } catch (_) {}
      return;
    }
    dt = Math.min(dt, 0.05);
    this.aimTime += dt;
    // v1.7 — real-time layers: environment light pulse · pooled particles · drifting dust motes
    this._updateEnvPulse(dt);
    try {
      if (this.sparkPool) this.sparkPool.update(dt);
      if (this.dustPool) this.dustPool.update(dt);
      if (this.dustMotes) this.dustMotes.update(dt);
    } catch (_) {}
    // v1.9 — retro clip state machine: play (one pass) → fade to black 0.45 s → score board fades back in
    if (this.show) {
      const st = this.show;
      if (st.phase === 'fade') {
        st.fadeT += dt; const k = clamp(st.fadeT / st.fadeDur, 0, 1);
        this._drawRetroFade(k);
        if (st.fadeT >= st.fadeDur) { st.phase = 'in'; st.inT = 0; }
      } else if (st.phase === 'in') {
        st.inT += dt; const k = clamp(st.inT / 0.24, 0, 1);
        this._paintMonitor();
        const c = this.monCtx; c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = `rgba(0,0,0,${(1 - k).toFixed(3)})`;
        c.fillRect(0, 0, this.monCanvas.width, this.monCanvas.height); this.monTex.needsUpdate = true;
        if (k >= 1) { this._clearShowTimers(st); this.show = null; if (this.bannerPlane) this.bannerPlane.visible = false; this._paintMonitor(); this._firePendingGameOver(); }
      } else if (st.phase === 'text') {
        st.t = (performance.now() - st.t0) / 1000;
        if (st.t >= st.dur) { this._stopShow(); this._paintMonitor(); this._firePendingGameOver(); }
        else this._drawShowFrame(st.kind, st.t);
      } else {
        st.t = (performance.now() - st.t0) / 1000;
        if (st.usingVideo) {
          this._drawBanner(st.kind, st.t, st.def);
          if (st.t >= st.dur + 0.25) this._beginRetroFade(RETRO_FADE_SEC);   // safety net if 'ended' never fired
        } else if (st.playFailed || st.t >= 7.0) {
          // v2.1.5: retries exhausted (network / codec) → safe typography fallback, never a frozen frame
          if (st.playFailed && st.t >= st.dur + 0.6 || st.t >= 8.5) {
            this._stopShow(); this._paintMonitor(); this._firePendingGameOver();
          } else this._drawShowFrame(st.kind, st.t);
        } else this._drawShowFrame(st.kind, st.t);
      }
    }
    if (this.pinsetter) this._updatePinsetter(dt);
    if (this.ballReturn) this._updateBallReturn(dt);
    if (this.aiPending && this.state === 'aim' && !this.pinsetter && !this.show) {
      this.aiTimer -= dt;
      if (this.aiTimer <= 0) { this.aiPending = false; this._scheduleAI(); }
    }
    // v1.8 — human-looking AI aim adjustment (0.6–1.1 s smooth slide) before the actual throw
    if (this.aiAim) {
      if (this.state === 'aim' && !this.pinsetter && !this.show) this._updateAIAim(dt);
      else this.aiAim = null;
    }
    // v1.8 — damped aim-x (ball on the approach · hook guide · aim camera)
    this._updateAimSmoothing(dt);
    // v1.4: back-swing → forward swing → release onto the lane
    if (this.state === 'swing' && this.swing) {
      const sw = this.swing; sw.t += dt; const k = clamp(sw.t / sw.dur, 0, 1);
      const sx = sw.shot.x, z0 = sw.shot.z !== undefined ? sw.shot.z : 0.06;
      if (k < 0.55) { const a = easeInOut(k / 0.55); this.ballMesh.position.set(sx, BALL_R + 0.34 * a, z0 + 0.66 * a); this.ballMesh.quaternion.setFromEuler(new THREE.Euler(-0.9 * a, 0, 0)); }
      else { const a = easeInOutCubic((k - 0.55) / 0.45); this.ballMesh.position.set(sx, BALL_R + 0.34 * (1 - a), z0 + 0.66 * (1 - a)); this.ballMesh.quaternion.setFromEuler(new THREE.Euler(-0.9 * (1 - a), 0, 0)); }
      if (this.ballShadow) this.ballShadow.visible = false;
      this._updateGuide();
      if (k >= 1) { const shot = sw.shot; this.swing = null; this._releaseShot(shot); }
      this._updateCamera(dt);
      return;
    }
    // slow-mo: 0.30× for 0.55 s, then a 0.15 s ramp back to 1.0
    if (this.slowmo) {
      const sm = this.slowmo; sm.t += dt;
      if (sm.t < sm.hold) this.timeScale = 0.30;
      else if (sm.t < sm.hold + sm.ramp) this.timeScale = lerp(0.30, 1, (sm.t - sm.hold) / sm.ramp);
      else { this.timeScale = 1; this.slowmo = null; }
    } else this.timeScale = 1;
    if (this.state === 'rolling' || this.state === 'impact') {
      // v1.7 hit-stop (22–45 ms): a tiny freeze-frame right as the ball smashes the rack; physics/timers pause,
      // the camera keeps rendering and the timer always drains in real time (never sticks).
      if (this.hitStop > 0) {
        this.hitStop = Math.max(0, this.hitStop - dt);
        this._updateCamera(dt);
        return;
      }
      const pdt = dt * this.timeScale;
      this.rollTime += dt;
      try {
        this.physics.step(pdt);
        this._handleEvents(dt);
        this._syncPinsFromPhysics();
        this._syncBallFromPhysics(dt);
      } catch (e) {
        console.error('[bowling] physics step failed — forcing settlement', e);
        try { this._syncPinsFromPhysics(); } catch (_) {}
        this._finishRoll(true);
        this._updateCamera(dt);
        return;
      }
      const bs = this.physics.ballState;
      const s = clamp((-bs.z) / 18.288, 0, 1);
      // v1.3 sound rule — rolling rumble ONLY while the thrown ball actually rolls down the lane:
      //   state 'rolling' && speed > 0.5 m/s && before the pin deck && not in the pit/gutter.
      // Aim state, impact, pin deck and stop are completely silent (loop stopped immediately).
      const nearDeck = bs.z < LANE.headPinZ + 2.2;
      const canRoll = this.state === 'rolling' && !bs.inPit && !bs.inGutter && !nearDeck && bs.speed > 0.5;
      if (canRoll) {
        // v1.8 — positional lane audio: pan follows the ball's x · oil zone (0–0.58) = soft low-pass rumble ·
        // dry backend (0.58–0.92) = slightly brighter, crisper friction · gentle distance fade down the lane
        const panRoll = panFromX(bs.x, 0.44, 0.9);
        const cutoffRoll = s < 0.58 ? lerp(2500, 1300, clamp(s / 0.58, 0, 1)) : lerp(1300, 4600, clamp((s - 0.58) / 0.34, 0, 1));
        const distG = 1 / (1 + s * 0.55);
        if (!this._rollLoopOn) { this.app.audio.startLoop('bowl_roll_loop', { gain: 0.20, rate: 0.8, cutoff: cutoffRoll, pan: panRoll }); this._rollLoopOn = true; }
        this.app.audio.updateLoop('bowl_roll_loop', { gain: clamp(0.05 + bs.speed / 22, 0.04, 0.32) * (1 - 0.3 * s) * distG, rate: clamp(0.62 + bs.speed / 13, 0.55, 1.5), cutoff: cutoffRoll, pan: panRoll });
      } else if (this._rollLoopOn) {
        this.app.audio.stopLoop('bowl_roll_loop', 0.05);
        this._rollLoopOn = false;
      }
      // impact switch 2.2 m before the head pin (≈0.27 s early) with a 0.30 s crossfade
      if (this.camState === 'follow' && bs.z < LANE.headPinZ + 2.2) this._toImpact();
      // ---- layered settle detection + hard timeout ----
      if (bs.z < LANE.headPinZ + 2.2 || bs.inPit || bs.inGutter) this.deckTime += dt; else this.deckTime = 0;
      let motion = 0;
      try {
        if (this.physics.ball) { const v = this.physics.ball.body.linvel(); motion = Math.max(motion, Math.hypot(v.x, v.y, v.z)); }
        for (const p of this.physics.pins) { if (p.removed) continue; const v = p.body.linvel(); motion = Math.max(motion, Math.hypot(v.x, v.y, v.z) * 3); }
      } catch (_) { motion = 0; }
      if (motion < 0.12) this._stillT += dt; else this._stillT = 0;
      let settled = true;
      try { settled = this.physics.isSettled(); } catch (_) { settled = true; }
      const calm = settled || this._stillT > 0.7;
      if (this.rollTime > 1.1 && calm && (bs.inPit || bs.inGutter || bs.z < LANE.headPinZ + 0.2 || bs.speed < 0.4)) this.settleT += dt; else this.settleT = 0;
      if (this.settleT > 0.30) this._finishRoll();   // v1.6 tempo: pins calm → move on promptly
      else if (this.deckTime > 3.3 || this.rollTime > 6.8) this._finishRoll(true);
    }
    if (!this.pinsetter) this._syncPinsFromPhysics();
    if (this.state === 'aim' && !this.ballReturn && this.ballGroup.visible) {
      this.ballMesh.position.set(this.aimSmoothX, BALL_R + 0.001, this.aim.z);
      this.ballMesh.quaternion.identity();
      if (this.ballShadow) { this.ballShadow.visible = true; this.ballShadow.position.set(this.aimSmoothX, 0.0075, this.aim.z); this.ballShadow.material.opacity = 0.9; this.ballShadow.scale.setScalar(1); }
    }
    // v1.4: hook-curve guide + pin-deck gold flash decay
    this._updateGuide();
    if (this.deckFlash > 0.001) {
      this.deckFlash = Math.max(0, this.deckFlash - dt * 1.7);
      const f = this.deckFlash;
      if (this.deckFlashLight) this.deckFlashLight.intensity = 46 * f * f;
      if (this.deckStripMat) this.deckStripMat.color.setHex(0xffc46a).multiplyScalar(2.2 + 9 * f);
    } else if (this.deckFlashArmed !== false) {
      this.deckFlashArmed = false;
      if (this.deckFlashLight) this.deckFlashLight.intensity = 0;
      if (this.deckStripMat) this.deckStripMat.color.setHex(0xffc46a).multiplyScalar(2.2);
    }
    this._updateCamera(dt);
  }

  _toImpact() {
    if (this.camState === 'impact') return;
    this.camState = 'impact'; this.impactT = 0;
    this.impactBlend = { t: 0, dur: 0.30, fromPos: this.camera.position.clone(), fromTgt: this.camView.tgt.clone(), fromFov: this.camera.fov };
  }

  _handleEvents(dt) {
    const a = this.app.audio; const ev = this.physics.contactEvents; if (!ev) return;
    for (const e of ev) {
      if (e.type === 'pinHit') {
        this.pinsHitThisRoll++;
        const now = performance.now();
        // v1.8: pin-position stereo pan (pin x → left/right) + short haptic on the first hard smash
        const pmHit = this.pinMeshes[e.pin];
        const hitX = pmHit ? pmHit.wrap.position.x : 0;
        const hitY = pmHit ? Math.max(0.08, pmHit.wrap.position.y + 0.22) : 0.24;
        const hitZ = pmHit ? pmHit.wrap.position.z : LANE.headPinZ;
        const pinPan = panFromX(hitX, 0.44, 0.9);
        if (this.pinsHitThisRoll === 1 && e.speed > 2.2) {
          try {
            const pat = hapticPatternFor('pinHit', clamp(e.speed / 9, 0, 1));
            if (pat && typeof a.vibrate === 'function') a.vibrate(pat);
          } catch (_) {}
        }
        // v1.7 game feel: impact-proportional camera shake + 22–45 ms hit-stop on the first heavy rack smash
        if (e.speed > 1.2) this.shake = Math.max(this.shake, clamp(e.speed * 0.0014, 0.002, 0.012));
        if (this.pinsHitThisRoll === 1 && e.speed > 2.4 && this.hitStop <= 0) this.hitStop = clamp(0.022 + (e.speed - 2.4) * 0.006, 0.022, 0.045);
        // v1.7: sparks + enamel dust at the pin when the ball first clatters into the rack
        if (this.pinsHitThisRoll <= 2 && e.speed > 2.2) {
          const px = hitX, py = hitY, pz = hitZ;
          if (this.sparkPool) {
            const cnt = this._fxCount(e.speed > 3.4 ? 12 : 6);
            for (let i = 0; i < cnt; i++) {
              const a = Math.random() * Math.PI * 2, sp = 0.25 + Math.random() * 0.7;
              this.sparkPool.spawn(px + (Math.random() - 0.5) * 0.05, py + Math.random() * 0.08, pz + (Math.random() - 0.5) * 0.05,
                Math.cos(a) * sp, 0.35 + Math.random() * 0.9, Math.sin(a) * sp, 0.32 + Math.random() * 0.3, 1.0, 0.8, 0.45, 2.0, 1.4);
            }
          }
          this._spawnDustPuff(px, py - 0.12, pz, 0, 0.2, 5, 0.22, 1.05);
        }
        if (!this.slowmoDone && e.speed > 2.2) {
          this.slowmoDone = true;
          // v1.7 match point: the final 10th-frame strike gets a longer 0.30× hold + a dramatic low angle
          const mp = this._matchPointRoll;
          this.slowmo = { t: 0, hold: mp ? 0.85 : 0.55, ramp: mp ? 0.24 : 0.15 };
          this._toImpact();
          this.shake = Math.max(this.shake, mp ? 0.011 : 0.006);
        }
        if (now - this.lastPinSoundT > 38) {
          this.lastPinSoundT = now;
          const v = clamp(e.speed / 9, 0.25, 1);
          const rr = this._soundCount % 3;
          // v1.4 layered real pin audio: heavy ball-pin crack → cascading multi-pin scatter (varied pitch / delay / layer)
          if (this.pinsHitThisRoll <= 2) {
            a.play('bowl_crack', { volume: 0.55 + 0.40 * v, rate: 0.93 + Math.random() * 0.14, pan: pinPan });
            a.play(rr === 0 ? 'bowl_scatter_a' : rr === 1 ? 'bowl_scatter_b' : 'bowl_scatter_c', { volume: 0.42 + 0.35 * v, rate: 0.93 + Math.random() * 0.14, pan: pinPan });
          } else {
            const sc = rr === 0 ? 'bowl_scatter_a' : rr === 1 ? 'bowl_scatter_b' : 'bowl_scatter_c';
            a.play(sc, { volume: 0.30 + 0.34 * v, rate: 0.90 + Math.random() * 0.24, pan: pinPan });
            if (rr === 1) a.play('bowl_pin_knock', { volume: 0.30 + 0.30 * v, rate: 0.95 + Math.random() * 0.25, pan: pinPan });
          }
          if (this.pinsHitThisRoll === 3) a.play('bowl_scatter_b', { volume: 0.62, pan: pinPan });
          this._soundCount = (this._soundCount || 0) + 1;
        }
      } else if (e.type === 'gutter' && e.speed > 0.4) {
        const now = performance.now();
        if (now - (this._lastGutter || 0) > 600) { this._lastGutter = now; a.play('bowl_gutter_thud', { volume: 0.78, rate: 0.96 + Math.random() * 0.08, pan: panFromX((this.physics.ballState && this.physics.ballState.x) || 0, 0.5, 0.9) }); }
      } else if (e.type === 'pinPin') {
        const now = performance.now();
        if (now - this.lastPinSoundT > 60 && e.speed > 0.3) {
          this.lastPinSoundT = now; a.play('hit_plate', { volume: clamp(0.15 + e.speed * 0.15, 0.1, 0.4), rate: 0.85 + Math.random() * 0.4 });
          this._soundCount = (this._soundCount || 0) + 1;
        }
      }
    }
  }

  _syncPinsFromPhysics() {
    if (!this.physics) return;
    for (const ps of this.physics.pinStates()) {
      const pm = this.pinMeshes[ps.id]; if (!pm) continue;
      const ud = pm.wrap.userData;
      if (ps.removed) { pm.wrap.visible = false; continue; }
      // v1.3: a knocked pin is NOT hidden when it crosses the deck end — it stays on screen while it tumbles
      // toward the pit and drops under gravity; it only disappears once it has fallen below the pit line
      // (y < PIT_HIDE_Y). Once gone it stays hidden until the next rack (hysteresis — no flicker at the line).
      pm.wrap.position.set(ps.x, ps.y, ps.z);
      pm.wrap.quaternion.set(ps.qx, ps.qy, ps.qz, ps.qw);
      if (ps.y < PIT_HIDE_Y) ud.pitGone = true;
      if (ud.pitGone) { pm.wrap.visible = false; const sh = this.pinShadows[ps.id]; if (sh) sh.visible = false; continue; }
      if (!this.pinsetter || this.pinsetter.kind !== 'rack-in') pm.wrap.visible = true;
      // v1.4: contact AO shadow follows each pin and fades as the pin leaves the deck
      const sh = this.pinShadows[ps.id];
      if (sh) {
        sh.visible = pm.wrap.visible;
        sh.position.set(ps.x, 0.008, ps.z);
        const sc = clamp(1.15 - Math.max(0, ps.y) * 2.2, 0.35, 1.15);
        sh.scale.setScalar(sc);
        sh.material.opacity = clamp(0.85 * sc, 0.15, 0.85);
      }
    }
  }

  _syncBallFromPhysics(dt) {
    const b = this.physics.ball;
    if (!this.ballGroup.visible) return;
    if (!b) return;
    const t = b.body.translation(), r = b.body.rotation();
    // v2.1.5 (#49976) — the ball is NOT hidden when it passes the pin deck. It keeps rolling on inertia off the
    // deck end and only disappears once it has really dropped deep into the pit (centre y < −0.63, ~0.5 m below
    // the deck line). A gutter ball falls through the open chute into the same deep pit and hides the same way.
    if (t.y < BALL_HIDE_Y) {
      this.ballGroup.visible = false;
      if (this.ballShadow) this.ballShadow.visible = false;
      this._ballPitDropT = 0;
      return;
    }
    this._ballPitDropT = (this.physics.ballState.inPit || t.y < BALL_R - 0.02) ? ((this._ballPitDropT || 0) + (dt || 0)) : 0;
    this.ballGroup.visible = true;
    this.ballMesh.position.set(t.x, t.y, t.z);
    this.ballMesh.quaternion.set(r.x, r.y, r.z, r.w);
    if (this.ballShadow) {
      const onFloor = t.y >= BALL_R - 0.03 && !this.physics.ballState.inGutter && t.z > LANE.pitStart;
      this.ballShadow.visible = onFloor;
      if (onFloor) {
        this.ballShadow.position.set(t.x, 0.0075, t.z);
        const h = clamp(1 - (t.y - BALL_R) * 3.0, 0.55, 1);
        this.ballShadow.scale.setScalar(h);
        this.ballShadow.material.opacity = 0.9 * h;
      }
    }
  }

  _finishRoll(force = false) {
    if (this.state !== 'rolling' && this.state !== 'impact') return;
    this.hitStop = 0;
    const a = this.app.audio;
    try { a.stopLoop('bowl_roll_loop'); } catch (_) {}
    this._rollLoopOn = false;
    let fallen = [], standingAfter = [];
    try {
      const standingBefore = this.rules.standingPins();
      fallen = this.physics.fallenPinIds();
      standingAfter = standingBefore.filter((id) => !fallen.includes(id));
    } catch (e) { console.error('[bowling] settle read failed', e); }
    const foul = !!this._foulThisRoll; this._foulThisRoll = false;
    const pinsDown = foul ? 0 : fallen.length;
    try {
      if (this.multi) {
        if (this._myTurn()) {
          const cTurn = this.rules.turn, cFrame = this.rules.frame;
          const out = this.rules.recordRoll(pinsDown, { standingAfter: foul ? this.rules.standingPins() : standingAfter, foul });
          this._lastRollCtx = { p: cTurn, f: cFrame };
          const kind = this._pickShowKind(out, pinsDown, standingAfter);
          const res = {
            seq: this.shotSeq, pins: pinsDown, foul, fallen, standing: standingAfter, kind, player: cTurn, frame: cFrame,
            out: { strike: !!out.strike, spare: !!out.spare, gutter: !!out.gutter, foul: !!out.foul, frameOver: !!out.frameOver, gameOver: !!out.gameOver, gameEnd: !!out.gameEnd, message: out.message || '' },
            rules: this.rules.serialize(),
          };
          this.onShotEnd && this.onShotEnd(res);
          this._presentOutcome(out, fallen, foul ? this.rules.standingPins() : standingAfter, kind);
        } else {
          this.state = 'await';
          if (this.pendingResult) { const pr = this.pendingResult; this.pendingResult = null; this._applyRemoteResult(pr); }
        }
        return;
      }
      const cTurn = this.rules.turn, cFrame = this.rules.frame;
      const out = this.rules.recordRoll(pinsDown, { standingAfter: foul ? this.rules.standingPins() : standingAfter, foul });
      this._lastRollCtx = { p: cTurn, f: cFrame };
      const kind = this._pickShowKind(out, pinsDown, standingAfter);
      this._presentOutcome(out, fallen, foul ? this.rules.standingPins() : standingAfter, kind);
    } catch (e) {
      console.error('[bowling] finish roll failed — recovering', e);
      this.state = 'aim'; this.camState = 'aim'; this.zoom = null; this.hudMessage = '';
      try { this._updateHud(); } catch (_) {}
    }
  }

  _pickShowKind(out, pinsDown, standingAfter) {
    const ctx = this._lastRollCtx;
    const p = ctx ? ctx.p : this.rules.turn;
    return pickShowKind(out, pinsDown, standingAfter, this.rules, p, {
      isBeerFrame: () => this._isBeerFrame(),
      isCleanGame: (pp, o) => this._isCleanGame(pp, o),
    });
  }

  /** v1.9 — beer frame (team league): this team's other members have all bowled this frame without a strike
   *  and the current bowler just struck. v2.1.5: logic lives in bowl-outcome.js (isBeerFrame) — unit-tested. */
  _isBeerFrame() { return isBeerFrame(this.rules, this._lastRollCtx); }

  /** v1.9 — clean game: the just-finished 10-frame game of player `p` had no open frame. v2.1.5: bowl-outcome.js. */
  _isCleanGame(p, out) { return isCleanGame(this.rules, p, out); }

  _presentOutcome(out, fallen, standingAfter, kind) {
    const a = this.app.audio;
    if (out.pins === undefined) out.pins = fallen.length;
    this.lastOutcome = out;
    this.hudMessage = out.message || '';
    this._drawMonitor();
    let showDur = 0;
    // v1.9.6 — DOM result pop + coin badge are DEFERRED until the monitor shot ends (they used to fire in the
    // screen centre right on top of the retro clip title art / characters).
    const fxKind = (kind === 'strike' || kind === 'double' || kind === 'turkey' || kind === 'spare' || kind === 'clean' || kind === 'beer') ? kind : null;
    // v1.4: pin-deck gold light flash on strike / spare
    if (fxKind) {
      this.deckFlashArmed = true;
      this.triggerDeckFlash(kind === 'spare' ? 0.8 : 1.25);
      // v1.7: gentle one-shot environment light pulse (ceiling pools · key · deck spot) + warm sparks
      this._pulseEnv(kind === 'spare' ? 0.18 : 0.28);
      this._spawnStrikeSparks(kind);
    }
    if (kind) {
      // v1.9: exact retro clip for this roll — streak count, remaining pins (7-10 split → ACES), or special event
      // v2.1.5: showOptionsFor() lives in bowl-outcome.js (unit-tested 1:1 with the clip picker)
      const showOpts = showOptionsFor(kind, this.rules, this._lastRollCtx ? this._lastRollCtx.p : this.rules.turn, standingAfter);
      this._startShow(kind, showOpts);
      showDur = this.show ? this.show.dur : SHOW_DEF[kind].dur;
      const list = CRT_SOUNDS[kind] || (kind === 'clean' ? ['jingle_turkey'] : kind === 'beer' ? ['jingle_strike'] : []);
      if (kind === 'foul') a.play('bowl_gutter', { volume: 0.45 });
      // v1.3: soft Kenney-chime jingle per outcome (no announcer voice!) + the pin-crash layer underneath
      list.forEach((n, i) => setTimeout(() => {
        if (n.startsWith('jingle_')) a.play(n, { volume: JINGLE_VOL });
        else a.play(n, { volume: 0.6 });
        if (n === 'jingle_strike' || n === 'jingle_turkey' || n === 'jingle_double') a.play('bowl_strike', { volume: 0.6 });
      }, i * 300));
      // v1.8: mobile haptics — strike triple pulse / spare double, only for the local human's own roll
      try {
        const human = this.multi ? this._myTurn() : !(this.rules && this.rules.isAI());
        if (human && (kind === 'strike' || kind === 'double' || kind === 'turkey' || kind === 'spare' || kind === 'clean' || kind === 'beer') && typeof a.vibrate === 'function') {
          const pat = hapticPatternFor(kind === 'spare' ? 'spare' : 'strike', 1);
          if (pat) a.vibrate(pat);
        }
      } catch (_) {}
      if (!list.length && out.pins > 0) {   // v1.6: OPEN roll — no jingle, keep the v1.5 pin-hit feedback
        if (!this._soundCount) a.play('bowl_pin_hit', { volume: 0.75 });
        a.play('pool_clack_med', { volume: 0.35 });
      }
    } else if (out.pins > 0) {
      if (!this._soundCount) a.play('bowl_pin_hit', { volume: 0.75 });
      a.play('pool_clack_med', { volume: 0.35 });
    }
    this._updateHud();
    this.state = 'pinsetter';
    // full pinsetter cycle (2.12 s): pick up standing pins → rake drops → sweeps dead wood into the pit
    // → rake rises → deck lowers the next rack → deck rises
    // v1.3: only fallen pins STILL visible around the deck join the rake push; pins that already dropped
    // into the pit stay hidden (they are never popped back on screen).
    const push = [];
    for (const id of (fallen || [])) {
      const pm = this.pinMeshes[id]; if (!pm || !pm.wrap.visible) continue;
      const pos = pm.wrap.position;
      push.push({ id, x: pos.x, y: pos.y, z: pos.z, vz: 0, vy: 0, dropped: false, done: false });
    }
    this.pinsetter = {
      kind: 'full', t: 0, fallen: (fallen || []).slice(), next: this.rules.standingPins().slice(), push,
      onDone: () => { this.pinsetter = null; this._afterSettle(out); },
    };
    try { this.physics.removePins(fallen || []); } catch (_) {}
    // v1.3: no sweep whirr and no motor drone during the pinsetter cycle — only one soft landing tick
    // when the next rack touches the deck (see _updatePinsetter).
    // camera flies to the 3D monitor for the score + CGI show, then eases back
    // v1.9: hold the monitor shot for the clip's real length (capped) so the whole one-shot clip plays on the glass
    this._startMonitorZoom(kind ? Math.min(RETRO_ZOOM_MAX, Math.max(1.55, showDur + RETRO_FADE_SEC + 0.3)) : 1.20);
    // v1.9.6: queue the DOM pop → shown the moment the camera glides back from the monitor
    if (fxKind) {
      if (this.show || this.zoom) this._pendingBowlFx = fxKind;
      else this._fireBowlFx(fxKind);
    }
    this._updateHud();
  }

  /** v1.9.6 — DOM strike pop / coin badge (main.js onBowlFx), fired once the retro clip + zoom are done. */
  _fireBowlFx(kind) {
    if (!kind) return;
    try { this.app.onBowlFx && this.app.onBowlFx(kind); } catch (_) {}
  }
  _firePendingBowlFx() {
    const k = this._pendingBowlFx; this._pendingBowlFx = null;
    if (k) this._fireBowlFx(k);
  }

  _startMonitorZoom(hold) {
    const cam = this.camera;
    this.camState = 'aim';
    this.impactBlend = null;
    this.zoom = { phase: 'in', t: 0, hold, fromPos: cam.position.clone(), fromTgt: this.camView.tgt.clone(), fromFov: cam.fov, fromPosTgt: this.camView.pos.clone() };
  }

  _afterSettle(out) {
    this.hudMessage = out.message || '';
    this._drawMonitor(); this._updateHud();
    if (out.gameOver) {
      this.state = 'over';
      try {
        // v1.3: soft chime instead of the old announcer voice (note: main.onGameOver also plays the result jingle)
        if (!this.app.onGameOver) this.app.audio.play(this.rules.winner === 0 ? 'jingle_victory' : 'jingle_gameover', { volume: JINGLE_VOL });
        const t = this.rules.totals();
        let message = '';
        if (this.rules.mode === 'spare') message = `스페어 챌린지 ${t[0]}/5 성공`;
        else if (this.rules.isTeam) {
          const rank = this.rules.teamRanking();
          message = rank.map((r, i) => `${i + 1}위 ${r.name} ${r.total}점 (평균 ${r.avg})`).join('   ·   ');
        } else if (this.rules.players > 1) message = Array.from({ length: this.rules.players }, (_, i) => `${this.rules.playerName(i)} ${t[i]}`).join('   ·   ');
        else message = this.rules.games > 1 ? `${this.rules.games}게임 총점 ${t[0]}점 · 평균 ${this.rules.averages()[0]}` : `최종 점수 ${t[0]}점`;
        const info = {
          mode: this.mode, winner: this.rules.winner, winnerTeam: this.rules.winnerTeam, message, score: t[0], totals: t,
          names: this.multi ? this.multi.names : null, games: this.rules.games,
          isTeam: this.rules.isTeam, teamRanking: this.rules.isTeam ? this.rules.teamRanking() : null, individualRanking: this.rules.individualRanking(),
          stats: this._statsPayload(),
        };
        // v1.9: if the final-retro clip (e.g. CLEAN GAME) is still playing, let it finish before the result card
        if (this.show) { this._pendingGameOver = true; this._gameOverInfo = info; return; }
        this.app.onGameOver && this.app.onGameOver(info);
      } catch (e) { console.error('[bowling] game over handling failed', e); }
      return;
    }
    this._beginBall(false, true);
  }

  /** v1.9 — result-card statistics: rules shot stats (strike / spare / best streak) + measured average ball speed. */
  _statsPayload() {
    try {
      if (!this.rules || !this.rules.shotStats) return null;
      const st = this.rules.shotStats(0);
      const sp = this._shotSpeeds || [];
      st.avgSpeedKmh = sp.length ? (sp.reduce((a, b) => a + b, 0) / sp.length) * 3.6 : 0;
      st.shots = sp.length;
      return st;
    } catch (_) { return null; }
  }

  /** v1.9 — deliver a deferred game-over result once the last retro clip has faded back to the score board. */
  _firePendingGameOver() {
    if (!this._pendingGameOver) return;
    this._pendingGameOver = false;
    const info = this._gameOverInfo; this._gameOverInfo = null;
    try { this.app.onGameOver && this.app.onGameOver(info); } catch (e) { console.error('[bowling] game over handling failed', e); }
  }

  /* ------------------------- pinsetter animation ------------------------- */
  _updatePinsetter(dt) {
    // v1.5: pinsetter cycle slowed to ~1.6× ("핀 가져가는 속도가 너무 빨라") — full cycle 2.12 s → 3.42 s
    // (deck down → pickup → rake drop/sweep/lift → rack down → rise), rhythmic and heavy like the real machine.
    const ps = this.pinsetter; const prevT = ps.t; ps.t += dt * PS_PINSETTER_RATE; const t = ps.t;
    const sw = this.sweep, rk = this.rackPlate;
    const setPins = (ids, y) => { for (const id of ids) { const pm = this.pinMeshes[id]; if (!pm) continue; pm.wrap.userData.pitGone = false; pm.wrap.visible = true; pm.wrap.position.set(this.pinHome[id].x, Math.max(0, y), this.pinHome[id].z); pm.wrap.quaternion.identity(); } };
    if (ps.kind === 'set') {
      const kd = clamp(t / 0.30, 0, 1), ku = clamp((t - 0.30) / 0.30, 0, 1);
      rk.visible = t < 0.62;
      if (prevT < 0.30 && t >= 0.30) this.app.audio.play('hit_plate', { volume: 0.16, rate: 0.78 });   // rack touches the deck — one soft tick
      if (t < 0.30) { const y = lerp(DECK.upY, DECK.setY, easeInOut(kd)); rk.position.set(0, y, DECK.rackZ); setPins(ps.set, y - DECK.setY); }
      else { const y = lerp(DECK.setY, DECK.upY, easeInOut(ku)); rk.position.set(0, y, DECK.rackZ); setPins(ps.set, 0); }
      if (t >= 0.62) { rk.visible = false; ps.onDone(); }
      return;
    }
    // ---- full cycle (2.12 s) ----
    // v1.3: one soft landing tick as the next rack is set on the deck (no whirr / no motor loop)
    if (prevT < 1.82 && t >= 1.82) this.app.audio.play('hit_plate', { volume: 0.18, rate: 0.82 });
    // v1.3: fallen pins are pushed by the rake and tumble on toward the pit — they only vanish after they
    // have really dropped below the pit floor line (never popped out on the lane).
    const rakeZ = (t >= 0.54 && t < 0.96) ? lerp(DECK.sweepInZ, DECK.sweepOutZ, easeInOut((t - 0.54) / 0.42)) : null;
    this._advanceSweepPins(ps, dt, rakeZ);
    const pinY = (id) => this.pinMeshes[id] && this.pinMeshes[id].wrap;
    if (t < 0.30) {
      // ① the deck picks the standing pins up out of the rake's way
      rk.visible = true;
      const k = t / 0.30;
      if (k < 0.5) { const y = lerp(DECK.upY, DECK.setY, easeInOut(k / 0.5)); rk.position.set(0, y, DECK.rackZ); }
      else { const y = lerp(DECK.setY, DECK.upY, easeInOut((k - 0.5) / 0.5)); rk.position.set(0, y, DECK.rackZ); setPins(ps.next, y - DECK.setY); }
      sw.visible = false;
    } else if (t < 0.54) {
      // ② the dark rake drops down in front of the pin deck
      rk.visible = false; sw.visible = true;
      const k = easeInOut((t - 0.30) / 0.24);
      sw.position.set(0, lerp(1.30, 0.135, k), DECK.sweepInZ);
    } else if (t < 0.96) {
      // ③ the rake pushes the fallen pins back into the pit
      sw.position.set(0, 0.135, rakeZ);
      // (the pins themselves are moved by _advanceSweepPins — pushed flush with the rake, then dropped)
    } else if (t < 1.16) {
      // ④ the rake lifts back up into the machine
      const k = easeInOut((t - 0.96) / 0.20);
      sw.position.set(0, lerp(0.135, 1.36, k), DECK.sweepOutZ);
      sw.visible = t < 1.14;
    } else if (t < 1.82) {
      // ⑤ the deck descends with the next rack (pins hang in the cups)
      sw.visible = false; rk.visible = true;
      const k = easeInOut((t - 1.16) / 0.66);
      const y = lerp(DECK.upY, DECK.setY, k);
      rk.position.set(0, y, DECK.rackZ);
      setPins(ps.next, y - DECK.setY);
    } else {
      // ⑥ the deck rises leaving the pins standing on the deck
      sw.visible = false;
      const k = easeInOut(clamp((t - 1.82) / 0.30, 0, 1));
      const y = lerp(DECK.setY, DECK.upY, k);
      rk.visible = t < 2.08; rk.position.set(0, y, DECK.rackZ);
      setPins(ps.next, 0);
      if (t >= 2.12) { rk.visible = false; ps.onDone(); }
    }
  }

  /**
   * v1.3 — natural fallen-pin exit.
   *  · while the rake sweeps (rakeZ given) any fallen pin ahead of it is carried flush with the rake face; it
   *    rolls/tumbles (quaternion spin) instead of snapping.
   *  · once its centre passes the deck end (z < pitStart) gravity takes over (vy -= 9.81·dt): it drops into the
   *    pit, keeps drifting a little, stops at the pit back stop, and is hidden ONLY when y < -0.35 (below the
   *    pit line, out of view). No pin ever pops out of existence on the lane.
   */
  _advanceSweepPins(ps, dt, rakeZ) {
    const pins = ps.push; if (!pins || !pins.length) return;
    const PIT_LINE = PIT_HIDE_Y, PIT_BACK = -19.58;
    for (const p of pins) {
      if (p.done) continue;
      const pm = this.pinMeshes[p.id]; if (!pm) { p.done = true; continue; }
      let moved = 0;
      if (rakeZ !== null && !p.dropped && p.z > rakeZ - 0.055) {
        const nz = rakeZ - 0.055;
        if (nz < p.z) { const dz = p.z - nz; p.z = nz; moved += dz; p.vz = -clamp(dz / Math.max(dt, 1e-4), 0, 1.8); }
      }
      if (p.z < LANE.pitStart) p.dropped = true;
      if (p.dropped) {
        p.vy -= 9.81 * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.vz *= Math.max(0, 1 - 1.2 * dt);
        if (p.z < PIT_BACK) { p.z = PIT_BACK; p.vz = 0; }
        moved += Math.abs(p.vz) * dt;
        if (p.y < PIT_LINE) { pm.wrap.position.set(p.x, p.y, p.z); pm.wrap.visible = false; p.done = true; continue; }
      }
      if (moved > 0) {
        const q = this._tumbleQ || (this._tumbleQ = new THREE.Quaternion());
        q.setFromAxisAngle(PIN_ROLL_AXIS, -moved / 0.09);
        pm.wrap.quaternion.premultiply(q);
      }
      pm.wrap.position.set(p.x, p.y, p.z);
    }
  }

  _updateBallReturn(dt) {
    const br = this.ballReturn; br.t += dt; const k = clamp(br.t / br.dur, 0, 1);
    const e = easeInOut(k);
    // v1.5: the ball comes off the ball-return rack (now slid outward to world x ≈ +1.17)
    const sx = lerp(1.05, this.aim.x, e), sz = lerp(0.66, this.aim.z, e), sy = BALL_R + 0.001 + Math.sin(k * Math.PI) * 0.06 + (1 - e) * 0.30;
    this.ballGroup.visible = true;
    this.ballMesh.position.set(sx, sy, sz);
    this.ballMesh.quaternion.setFromEuler(new THREE.Euler(-k * Math.PI * 2, 0, 0));
    if (k >= 1) { this.ballReturn = null; }
  }

  /* ------------------------- camera (v1.2 broadcast rig) ------------------------- */
  _monitorCamPose() {
    // v1.6: dead-frontal, edge-to-edge framing — the result clip / scoreboard fills the screen (98%)
    const r = this.monRect || { x: 0, y: 1.248, z: -17.624, w: 0.97, h: 0.555 };
    const aspect = this.camera.aspect || 4 / 3;
    const tf = Math.tan((MON_FOV * Math.PI / 180) / 2);
    const fill = 0.985;
    const dW = (r.w / fill) / (2 * tf * aspect);
    const dH = (r.h / fill) / (2 * tf);
    const d = Math.max(dW, dH);
    return {
      pos: new THREE.Vector3(r.x, r.y, r.z + d),
      tgt: new THREE.Vector3(r.x, r.y, r.z),
      fov: MON_FOV,
    };
  }

  _updateCamera(dt) {
    const cam = this.camera;
    const portrait = (this.app.height || innerHeight) > (this.app.width || innerWidth);
    const aimFov = portrait ? 30.4 : 26.8;   // v2.1.0 (#49919): pins ~12% larger in the aim view
    const bs = this.physics ? this.physics.ballState : { x: 0, z: 0 };
    let goalPos = _bA, goalTgt = _bB, goalFov, k, kf;
    if (this.camState === 'follow') {
      const hasBall = !!this.physics.ball;
      const z = hasBall ? bs.z : 0; const bx = hasBall ? bs.x : 0;
      const s = clamp((-z - 3) / 14.5, 0, 1);
      const D = lerp(3.20, 1.35, s), H = lerp(0.95, 0.48, s);
      goalPos.set(bx * 0.55, H, z + D);
      goalTgt.set(bx * 0.70, 0.10, z - 6.0);
      // v1.7 dynamic FOV: a fast ball widens the lens slightly; closing on the pin deck narrows for tension
      const spd = hasBall ? (bs.speed || 0) : 0;
      const nearDeck = clamp(1 - Math.abs(z - (LANE.headPinZ + 0.6)) / 3.2, 0, 1);
      const widen = clamp((spd - 3.0) / 6.5, 0, 1) * 3.2;
      const dyn = widen * (1 - nearDeck) - nearDeck * 1.8;
      this._dynFov = dyn;
      goalFov = lerp(30, 24, s) + dyn;
      k = 1 - Math.exp(-dt * 9.0); kf = 1 - Math.exp(-dt * 8.0);
    } else if (this.camState === 'impact') {
      this.impactT += dt;
      const punch = clamp(this.impactT / 0.5, 0, 1);
      if (this._matchPointRoll) {
        // v1.7 match-point: dramatic low side angle hugging the deck for the decisive strike
        goalPos.set(0.80, 0.40, LANE.headPinZ + 1.15);
        goalTgt.set(0, 0.22, LANE.headPinZ - 0.30);
        goalFov = lerp(30, 21.5, punch);
      } else {
        goalPos.set(0.95, 0.62, LANE.headPinZ + 1.85);
        goalTgt.set(0, 0.20, LANE.headPinZ - 0.30);
        goalFov = lerp(30, 26, punch);
      }
      this._dynFov = goalFov - 26;
      k = 1 - Math.exp(-dt * 6.5); kf = 1 - Math.exp(-dt * 6.5);
    } else {
      // APPROACH v1.2 (FOV 30/34, eye height 1.62): pulled back to z=4.40 so the ball on the approach
      // (z=0.06) stays in frame at the bottom edge while the 18 m lane compresses behind it
      // v1.4: pitched a touch lower so the ball on the approach stays visible above the slim bottom bar
      goalPos.set(this.aimSmoothX * 0.60, 1.60, 4.42);
      // v2.1.0 (#49919): pitch a touch lower (-0.72 → -0.92) so the narrower FOV keeps the ball on the
      // approach and the 4.5 m guide fully visible above the bottom dock while the pins grow ~12%.
      goalTgt.set(this.aimSmoothX * 1.0, -0.92, -8.0);
      goalFov = aimFov;
      this._dynFov = 0;
      k = 1 - Math.exp(-dt * 5.0); kf = 1 - Math.exp(-dt * 6.0);
    }
    this.camView.pos.lerp(goalPos, k); this.camView.tgt.lerp(goalTgt, k);
    this.camFov = lerp(this.camFov, goalFov, kf);
    const pos = _bPos.copy(this.camView.pos), tgt = _bTgt.copy(this.camView.tgt); let fov = this.camFov;
    // 0.30 s crossfade into the impact pose
    if (this.impactBlend) {
      const b = this.impactBlend; b.t += dt;
      const e = easeInOut(clamp(b.t / b.dur, 0, 1));
      pos.copy(b.fromPos).lerp(this.camView.pos, e); tgt.copy(b.fromTgt).lerp(this.camView.tgt, e); fov = lerp(b.fromFov, fov, e);
      if (b.t >= b.dur) this.impactBlend = null;
    }
    // ---- 3D monitor zoom: 0.52 s in (easeInOutCubic) → hold → 0.55 s out (easeOutCubic) (v1.9.6) ----
    const z = this.zoom;
    // v1.6: fade the HUD rails while the monitor zoom is on screen so nothing covers the result clip
    // v1.9.6: keep them hidden through the zoom-out too, and re-show only once the camera is back
    try {
      const scr = typeof document !== 'undefined' && document.getElementById && document.getElementById('screen-bowling');
      if (scr) scr.classList.toggle('mon-zoom', !!z && (z.phase === 'hold' || z.phase === 'out' || (z.phase === 'in' && z.t > 0.08)));
    } catch (_) {}
    if (z) {
      z.t += dt;
      const inDur = 0.52, outDur = 0.55;   // v1.9.6: snappier arrival so the clip is big & clear ~0.5 s in
      const m = this._monitorCamPose();
      if (z.phase === 'in') {
        const e = easeInOutCubic(clamp(z.t / inDur, 0, 1));
        pos.copy(z.fromPos).lerp(m.pos, e); tgt.copy(z.fromTgt).lerp(m.tgt, e); fov = lerp(z.fromFov, m.fov, e);
        if (z.t >= inDur) { z.phase = 'hold'; z.t = 0; }
      } else if (z.phase === 'hold') {
        pos.copy(m.pos); tgt.copy(m.tgt); fov = m.fov;
        if (z.t >= z.hold) { z.phase = 'out'; z.t = 0; }
      } else {
        const e = easeOutCubic(clamp(z.t / outDur, 0, 1));
        pos.copy(m.pos).lerp(this.camView.pos, e); tgt.copy(m.tgt).lerp(this.camView.tgt, e); fov = lerp(m.fov, this.camFov, e);
        if (z.t >= outDur) { this.zoom = null; this._firePendingBowlFx(); }
      }
    }
    // impact camera shake (v1.7: impact-speed proportional · quick decay · strictly zero while aiming)
    if (this.camState !== 'aim' && this.shake > 0.0002) {
      const s = this.shake;
      pos.x += (Math.random() * 2 - 1) * s; pos.y += (Math.random() * 2 - 1) * s;
      this.shake *= Math.exp(-15 * dt);
      if (this.shake < 0.0002) this.shake = 0;
    } else if (this.camState === 'aim') this.shake = 0;
    if (Math.abs(cam.fov - fov) > 0.02) { cam.fov = fov; cam.updateProjectionMatrix(); }
    cam.position.copy(pos);
    cam.lookAt(tgt);
  }

  /* =====================================================================================
     v2.0 — 실시간 평면 반사(Planar Reflection) · 실존 소품(볼 리턴 범퍼/트림 · 예비 공 · 스위프 바 금속 프레임)
     ===================================================================================== */
  _buildV20Props() {
    const P = this.app.pbr || {};
    const g = new THREE.Group(); g.name = 'BowlV20Props'; this.scene.add(g); this.propsV20 = g;
    // 1) 플레이 레인 실시간 평면 반사 (절반 해상도 RT · 오일 마스크 혼합) — 그래픽 높음에서만
    try {
      const pr = new PlanarReflection({
        width: LANE.width, length: 18.95, centerZ: -9.475, y: 0.012,
        maskTexture: this.oilMaskTex || null, strength: 1.15, resolutionScale: 0.5,
      });
      this.scene.add(pr.mesh);
      this.planarRefl = pr;
      if (this.oilMap) pr.hideDuringPass(this.oilMap);
      for (const m of this.amberLanes || []) pr.hideDuringPass(m);
      for (const d of this.amberDecals || []) pr.hideDuringPass(d);
      const w = this.app.width || innerWidth, h = this.app.height || innerHeight;
      const pratio = Math.min(window.devicePixelRatio || 1, (w < 800 || h < 520) ? 1.25 : 1.6);
      pr.setSize(w, h, pratio);
      pr.enabled = this.gfxHigh !== false;
      pr.mesh.visible = false;
    } catch (e) { console.warn('[bowling] planar reflection unavailable', e); this.planarRefl = null; }
    // 2) 볼 리턴 고무 범퍼 · 금속 트림 · 베벨 · 예비 공
    try {
      const rubberMat = new THREE.MeshPhysicalMaterial({ color: 0x0b0c0f, roughness: 0.86, metalness: 0.0, envMapIntensity: 0.35, sheen: 0.25, sheenRoughness: 0.8, sheenColor: new THREE.Color(0x33383f) });
      const metalTrim = new THREE.MeshPhysicalMaterial({ color: 0x8c95a1, roughness: 0.24, metalness: 0.92, envMapIntensity: 1.25, clearcoat: 0.3, clearcoatRoughness: 0.15 });
      const bevelMat = new THREE.MeshPhysicalMaterial({ color: 0x2a2f37, roughness: 0.34, metalness: 0.78, envMapIntensity: 1.05 });
      this.brBumpers = []; this.brTrims = [];
      for (const rx of BR_WORLD_X) {
        const frontZ = BR_ZC + 0.56 * BR_SZ;
        const bumper = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.07, 0.05), rubberMat);
        bumper.position.set(rx, 0.045, frontZ + 0.026); bumper.castShadow = false; bumper.receiveShadow = true; g.add(bumper); this.brBumpers.push(bumper);
        const trim = new THREE.Mesh(new THREE.BoxGeometry(0.41, 0.016, 0.022), metalTrim);
        trim.position.set(rx, 0.418, frontZ + 0.002); trim.castShadow = false; g.add(trim); this.brTrims.push(trim);
        for (const sx of [-1, 1]) {
          const cap = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.058, 0.56 * BR_SZ), bevelMat);
          cap.position.set(rx + sx * 0.179, 0.392, BR_ZC); g.add(cap); this.brTrims.push(cap);
        }
      }
      const spareGeo = new THREE.SphereGeometry(BALL_R, 32, 24);
      const spareCols = [0x1b2f7a, 0x7a1414, 0x111318];
      const sparePos = [[-1.74, 0.34], [1.72, 0.28], [-2.55, 0.5]];
      this.spareBalls = [];
      sparePos.forEach(([x, z], i) => {
        const m = new THREE.Mesh(spareGeo, new THREE.MeshPhysicalMaterial({ color: spareCols[i % 3], roughness: 0.05, metalness: 0.0, clearcoat: 1.0, clearcoatRoughness: 0.03, envMapIntensity: 1.6, roughnessMap: P.ballScratch || null, envMap: this.matEnv || null }));
        m.position.set(x, BALL_R + 0.003, z); m.castShadow = true; m.receiveShadow = true;
        g.add(m); this.spareBalls.push(m);
      });
    } catch (e) { console.warn('[bowling] v2.0 return props skipped', e); }
    // 3) 스위프 바 금속 프레임 (레이크 상하 레일 + 좌우 기둥)
    try {
      if (this.sweep) {
        const frameMat = new THREE.MeshPhysicalMaterial({ color: 0x9aa3ae, roughness: 0.26, metalness: 0.9, envMapIntensity: 1.15, clearcoat: 0.25, clearcoatRoughness: 0.18 });
        const addBar = (w, h, d, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), frameMat); m.position.set(x, y, z); m.castShadow = true; this.sweep.add(m); return m; };
        addBar(1.06, 0.022, 0.03, 0, 0.058, 0.012);
        addBar(1.06, 0.022, 0.03, 0, -0.222, 0.012);
        addBar(0.022, 0.30, 0.03, -0.52, -0.082, 0.012);
        addBar(0.022, 0.30, 0.03, 0.52, -0.082, 0.012);
        this.sweepFrame = true;
      }
    } catch (_) {}
  }

  /** v2.0 — GPU 자원 해제 (지오메트리 · 머티리얼 · 텍스처 · 평면 반사 RT · 컴포저) */
  dispose() {
    try { if (this.planarRefl) this.planarRefl.dispose(); } catch (_) {}
    try {
      this.scene.traverse((o) => {
        if (o.geometry && o.geometry.dispose) o.geometry.dispose();
        const ms = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
        for (const m of ms) {
          if (!m) continue;
          for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'bumpMap', 'emissiveMap', 'alphaMap', 'clearcoatRoughnessMap']) {
            const t = m[k]; if (t && t.dispose) { try { t.dispose(); } catch (_) {} }
          }
          try { if (m.dispose) m.dispose(); } catch (_) {}
        }
      });
    } catch (_) {}
    try { if (this.composer && this.composer.dispose) this.composer.dispose(); } catch (_) {}
    try { if (this.funnyVideo) { this.funnyVideo.pause(); this.funnyVideo.remove(); } if (this.funnyTex) this.funnyTex.dispose(); } catch (_) {}
    this.composer = null; this.bloomPass = null; this.cinemaPass = null; this.planarRefl = null;
  }

  /* =====================================================================================
     v1.4 — UE5-style DARK MOODY BOWLING ALLEY (lighting · amber oiled lanes · metal gutters · AO · bloom)
     ===================================================================================== */
  _buildMoody() {
    const renderer = this.app.renderer;
    // 1) v2.0: CC0 HDRI (bowling_alley.hdr = cinema_lobby) PMREM 우선 → 없을 때만 절차적 실내 패널 폴백
    if (this.hdriEnv) { this.moodyEnv = this.hdriEnv; this.envSource = 'hdr'; this.scene.environment = this.moodyEnv; this.scene.environmentIntensity = 0.55; }
    else try {
      if (renderer) {
        const pmrem = new THREE.PMREMGenerator(renderer);
        const es = new THREE.Scene(); es.background = new THREE.Color(0x03050a);
        const panel = (hex, k, w, h, pos, rot) => {
          const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k), side: THREE.DoubleSide }));
          m.position.set(pos[0], pos[1], pos[2]); if (rot) m.rotation.set(rot[0], rot[1], rot[2]); es.add(m);
        };
        panel(0xffd9a6, 1.15, 1.3, 18, [0, 3.0, -8], [Math.PI / 2, 0, 0]);
        panel(0xffcf94, 0.75, 0.45, 16, [-1.5, 2.9, -8], [Math.PI / 2, 0, 0]);
        panel(0xffcf94, 0.75, 0.45, 16, [1.5, 2.9, -8], [Math.PI / 2, 0, 0]);
        panel(0x36d6ff, 0.9, 0.2, 16, [-2.5, 1.2, -8], [0, Math.PI / 2, 0]);
        panel(0x36d6ff, 0.9, 0.2, 16, [2.5, 1.2, -8], [0, -Math.PI / 2, 0]);
        panel(0xffa860, 0.7, 2.4, 0.5, [0, 2.7, 1.8], [Math.PI / 2, 0, 0]);
        const rt = pmrem.fromScene(es, 0.035);
        this.moodyEnv = rt.texture; this.envSource = 'procedural';
        this.scene.environment = this.moodyEnv; this.scene.environmentIntensity = 0.55;
        try { pmrem.dispose(); } catch (_) {}
      }
    } catch (e) { console.warn('[bowling] moody env map skipped', e); }
    // v2.0: HDRI 환경맵은 scene.environment로만 적용한다 — 머티리얼에 반복 지정하면 EffectComposer(HalfFloat RT) 경로에서
    // 일부 GPU/소프트웨어 렌더러가 envMap 텍스처를 잘못 바인딩해 조명이 꺼진다. 절차적 폴백일 때만 명시 envMap을 쓴다.
    this.matEnv = this.envSource === 'hdr' ? null : (this.moodyEnv || null);

    // 2) daylight stucco → deep night-lounge charcoal; emissive ceiling discs & LED lines bloom softly
    const mats = {};
    this.club.traverse((o) => { if (o.isMesh && o.material) { const m = Array.isArray(o.material) ? o.material[0] : o.material; if (m.name && !mats[m.name]) mats[m.name] = m; } });
    this.moodyMats = mats;
    const dark = (name, col, rough, metal, env = 0.2) => {
      const m = mats[name]; if (!m) return;
      m.color.set(col); m.roughness = rough; m.metalness = metal; m.envMapIntensity = env;
      if (this.matEnv) m.envMap = this.matEnv;
      m.needsUpdate = true;
    };
    dark('Material_154', 0x1a1d23, 0.92, 0.0, 0.10);   // walls / ceiling stucco → deep charcoal
    dark('Material_25', 0x24262b, 0.88, 0.0, 0.12);    // floor / wall atlas → dark
    dark('Material_191', 0x22252c, 0.76, 0.05, 0.18);  // masking panels / seats / table tops
    dark('plast', 0x1c1f25, 0.52, 0.06, 0.30);         // lane divider casings
    dark('Material_179', 0x07080b, 0.85, 0.05, 0.1);   // black masking panel
    dark('Material_28', 0x2a2e35, 0.30, 0.70, 1.10);   // gutter rim → metallic (metalness 0.7 · roughness 0.3)
    dark('metall', 0x2b3138, 0.34, 0.78, 0.95);        // trims / steel hardware
    dark('Material_959', 0x24100f, 0.34, 0.20, 0.55);  // ball-return maroon body → dark semi-gloss plastic
    dark('Material_3530', 0x22262c, 0.30, 0.72, 0.95); // ball-return rail
    dark('Material_957', 0x1a1c20, 0.36, 0.25, 0.5);
    dark('Material_701', 0x2a2c30, 0.55, 0.10, 0.3);   // cups / teapots
    dark('material_8', 0x0e1014, 0.5, 0.1, 0.2);       // monitor casings
    dark('Material_571', 0x20242b, 0.2, 0.3, 0.8);
    dark('material', 0x050607, 0.95, 0.0, 0.05);       // pit interior
    dark('Material_4302', 0x0b4f95, 0.06, 0.10, 1.2);  // house balls (blue) — glossy
    dark('Material_4303', 0x7a1414, 0.06, 0.10, 1.2);  // house balls (red) — glossy
    const em = (name, col, ecol, k) => { const m = mats[name]; if (!m) return; m.color.set(col); m.emissive = new THREE.Color(ecol); m.emissiveIntensity = k; m.needsUpdate = true; };
    em('Material_438', 0x000000, 0xffd9a6, 1.12);       // ceiling lamp discs (warm white)
    em('podsvetka', 0x06222c, 0x2fd8ff, 1.7);          // gutter LED lines (cyan)

    this._buildAmberLanes();
    this._buildAO();
    this._buildSideDressing();
    this._buildBloom();
  }

  /** v1.4: subtle neon wall lines + tidy single-row house balls on the three ball-return racks. */
  _buildSideDressing() {
    try {
      const cyan = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x33d4ff).multiplyScalar(1.7), toneMapped: true });
      for (const sx of [-1, 1]) {
        const strip = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 0.045), cyan);
        strip.position.set(sx * 3.47, 1.24, -8.4); strip.rotation.y = sx > 0 ? -Math.PI / 2 : Math.PI / 2;
        this.scene.add(strip);
        const strip2 = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 0.03), cyan);
        strip2.position.set(sx * 3.47, 1.02, -2.2); strip2.rotation.y = strip.rotation.y;
        this.scene.add(strip2);
      }
      // tidy the decorative balls on each return into ONE clean row (v1.5: follows the shrunk / outward stands)
      const rets = BR_WORLD_X.slice();
      const buckets = [[], [], []];
      for (let i = 0; i <= 29; i++) {
        const o = this.club.getObjectByName(i === 0 ? 'Bowling_ball' : 'Bowling_ball' + String(i).padStart(3, '0'));
        if (!o) continue;
        let bi = 0, bd = 1e9;
        rets.forEach((rx, k) => { const d = Math.abs(o.position.x - rx); if (d < bd) { bd = d; bi = k; } });
        buckets[bi].push(o);
      }
      buckets.forEach((arr, bi) => {
        arr.sort((a, b) => a.position.z - b.position.z);
        arr.forEach((o, i) => {
          const z0 = 0.13 + i * 0.163;
          o.position.set(rets[bi], 0.292 * BR_SY, BR_ZC + (z0 - BR_ZC) * BR_SZ);
          o.scale.setScalar(0.86 * BR_SX);
        });
      });
    } catch (e) { console.warn('[bowling] side dressing skipped', e); }
  }

  /** v1.4 — four dark-amber OILED MAPLE lanes + metallic gutter channels laid over the club model. */
  _buildAmberLanes() {
    // v1.7 — polished maple/pine LANE: 39 boards · butt joints · grain streaks · subtle ball scuffs · scuff sheen.
    // Canvas top row = pin deck (far), bottom row = foul line (near); oil pattern roughness map is full-lane (no repeat).
    const LENGTH = 18.95;
    const zOfRow = (y, h) => -(1 - y / h) * LENGTH;
    let ws = 0x39b0a2; const wrnd = () => { ws = (Math.imul(ws, 1664525) + 1013904223) >>> 0; return ws / 4294967296; };
    const woodTex = canvasTex(512, 1024, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, w, 0);
      g.addColorStop(0, '#582909'); g.addColorStop(0.35, '#8c4b12'); g.addColorStop(0.55, '#763b0d'); g.addColorStop(1, '#4b2106');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      const boards = 39, bw = w / boards;
      for (let i = 0; i < boards; i++) {
        const tone = 0.84 + ((Math.sin(i * 12.9898) * 43758.5453) % 1 + 1) % 1 * 0.32;
        ctx.fillStyle = `rgba(${Math.round(120 * tone)},${Math.round(62 * tone)},${Math.round(14 * tone)},0.38)`;
        ctx.fillRect(i * bw, 0, bw, h);
        // board tone wanders along its length (kernel variation)
        for (let s = 0; s < 4; s++) {
          const y0 = (s + wrnd()) * h / 4, hh = h / 4 * (0.5 + wrnd() * 0.5);
          ctx.fillStyle = wrnd() < 0.5 ? 'rgba(255,200,120,0.022)' : 'rgba(20,8,2,0.035)';
          ctx.fillRect(i * bw + 0.5, y0, bw - 1, hh);
        }
        // crisp board seam (soft enough to read as a joined plank at 1024 px, not a barcode)
        ctx.fillStyle = 'rgba(14,6,2,0.46)'; ctx.fillRect(i * bw, 0, 1.0, h);
        // staggered butt joints (every board has 2–3 end joints)
        const joints = 2 + (i % 2);
        for (let j = 0; j < joints; j++) {
          const jy = ((j + 0.5 + ((i * 0.37) % 0.6)) / joints) * h + (wrnd() - 0.5) * 40;
          ctx.fillStyle = 'rgba(10,4,1,0.55)'; ctx.fillRect(i * bw, jy, bw, 1.2);
          ctx.fillStyle = 'rgba(255,205,130,0.06)'; ctx.fillRect(i * bw, jy + 1.2, bw, 1);
        }
        // fine grain streaks along each board
        for (let k = 0; k < 9; k++) {
          const gx = i * bw + ((k * 37 + i * 13) % 100) / 100 * bw;
          ctx.strokeStyle = k % 2 ? 'rgba(255,196,110,0.10)' : 'rgba(30,12,2,0.20)';
          ctx.lineWidth = 0.8;
          ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx + Math.sin(k + i) * 2, h); ctx.stroke();
        }
      }
      // subtle sheen bands along the length (oiled front/middle a touch brighter, back-end duller)
      const sh = ctx.createLinearGradient(0, 0, 0, h);
      sh.addColorStop(0, 'rgba(0,0,0,0.20)'); sh.addColorStop(0.28, 'rgba(255,210,140,0.015)'); sh.addColorStop(0.55, 'rgba(255,210,140,0.055)'); sh.addColorStop(0.86, 'rgba(255,215,150,0.025)'); sh.addColorStop(1, 'rgba(0,0,0,0.16)');
      ctx.fillStyle = sh; ctx.fillRect(0, 0, w, h);
      // subtle ball scuff marks: faint pale scratches + dull tracks, mostly on the oiled front/middle boards
      for (let i = 0; i < 34; i++) {
        const yy = h * (0.40 + wrnd() * 0.56);            // z ≈ -0.8 .. -11.4 m
        const zz = zOfRow(yy, h);
        const cx = w * (0.5 + (wrnd() - 0.5) * 0.55), len = 14 + wrnd() * 60, ang = (wrnd() - 0.5) * 0.5;
        ctx.strokeStyle = wrnd() < 0.5 ? `rgba(255,232,196,${(0.02 + wrnd() * 0.035).toFixed(3)})` : `rgba(24,10,3,${(0.035 + wrnd() * 0.05).toFixed(3)})`;
        ctx.lineWidth = 0.8 + wrnd() * 1.4;
        ctx.beginPath(); ctx.moveTo(cx, yy); ctx.lineTo(cx + Math.cos(ang) * len, yy + Math.sin(ang) * len * 0.35); ctx.stroke();
        if (zz < -13.5) ctx.globalAlpha = 1;
      }
      // faint twin ball-track sheen arcs across the middle boards (very low contrast)
      for (const ux of [0.40, 0.60]) {
        const gr = ctx.createLinearGradient((ux - 0.045) * w, 0, (ux + 0.045) * w, 0);
        gr.addColorStop(0, 'rgba(255,220,160,0)'); gr.addColorStop(0.5, 'rgba(255,220,160,0.028)'); gr.addColorStop(1, 'rgba(255,220,160,0)');
        ctx.fillStyle = gr; ctx.fillRect((ux - 0.045) * w, h * 0.36, 0.09 * w, h * 0.60);
      }
      // v2.0: CC0 메이플 판자 (Poly Haven oak_wood_planks 1K)를 실제 나뭇결로 overlay 합성
      try {
        const mc = this.app.pbr && this.app.pbr.mapleColor && this.app.pbr.mapleColor.image;
        if (mc && mc.width) { ctx.save(); ctx.globalCompositeOperation = 'overlay'; ctx.globalAlpha = 0.14; ctx.drawImage(mc, 0, 0, w, h); ctx.restore(); }
      } catch (_) {}
    });
    woodTex.wrapS = woodTex.wrapT = THREE.RepeatWrapping; woodTex.repeat.set(1, 3); woodTex.anisotropy = 8;
    // normal map: board grooves + long grain ripples (subtle, reacts to the pin-deck spot and ceiling pools)
    const laneNormalTex = (() => {
      const HW = 256, HH = 512; const c = document.createElement('canvas'); c.width = HW; c.height = HH;
      const x = c.getContext('2d'); const img = x.createImageData(HW, HH);
      let ns = 0x51ab; const r = () => { ns = (Math.imul(ns, 1664525) + 1013904223) >>> 0; return ns / 4294967296; };
      const hn = new Float32Array(HW * HH);
      const boards = 39, bw = HW / boards;
      for (let yy = 0; yy < HH; yy++) for (let xx = 0; xx < HW; xx++) {
        const bi = Math.floor(xx / bw), fx = (xx % bw) / bw;
        const groove = Math.min(fx, 1 - fx) < 0.07 ? -4.5 : 0;           // faint seam between boards
        const grain = Math.sin(fx * 6.283 + bi * 2.1) * 0.8 + Math.sin(yy * 0.045 + bi * 1.3) * 0.6 + (r() - 0.5) * 0.9;
        hn[yy * HW + xx] = 128 + groove + grain;
      }
      for (let yy = 0; yy < HH; yy++) for (let xx = 0; xx < HW; xx++) {
        const hl = hn[yy * HW + Math.max(0, xx - 1)], hr = hn[yy * HW + Math.min(HW - 1, xx + 1)];
        const hu = hn[Math.max(0, yy - 1) * HW + xx], hd = hn[Math.min(HH - 1, yy + 1) * HW + xx];
        const vx = (hl - hr) * 0.045, vy = -(hu - hd) * 0.045, vz = 1.0; const l = Math.hypot(vx, vy, vz);
        const i = (yy * HW + xx) * 4;
        img.data[i] = Math.round((vx / l * 0.5 + 0.5) * 255); img.data[i + 1] = Math.round((vy / l * 0.5 + 0.5) * 255);
        img.data[i + 2] = Math.round((vz / l * 0.5 + 0.5) * 255); img.data[i + 3] = 255;
      }
      x.putImageData(img, 0, 0);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1, 3); t.anisotropy = 4; return t;
    })();
    // v1.7 oil pattern (roughness): front + middle heavily oiled & glossy (low roughness), buff band, back-end dry & rough.
    // The physical friction zones in bowling-physics.js match: oil → z > -11.58 · transition -11.58..-13.72 · dry -13.72..-19.16
    const roughTex = (() => {
      const RW = 128, RH = 512; const c = document.createElement('canvas'); c.width = RW; c.height = RH;
      const x = c.getContext('2d'); const img = x.createImageData(RW, RH);
      let rs = 0x0a11c0; const r = () => { rs = (Math.imul(rs, 1664525) + 1013904223) >>> 0; return rs / 4294967296; };
      const boards = 39;
      const boardBias = new Float32Array(boards); for (let i = 0; i < boards; i++) boardBias[i] = (r() - 0.5) * 5;
      const OIL_END = -11.58, TRANS_END = -13.72;   // matches LANE.oilEndZ / oilTransitionZ
      for (let yy = 0; yy < RH; yy++) {
        const z = -(1 - yy / RH) * LENGTH;                 // canvas bottom = z 0 (foul line) → top = pin deck (z -LENGTH)
        for (let xx = 0; xx < RW; xx++) {
          const u = xx / RW; const cx = Math.abs(u - 0.5) * 2;   // 0 centre board · 1 outer board
          const bi = Math.min(boards - 1, Math.floor(u * boards));
          const streak = (r() - 0.5) * 4;
          let g;
          if (z >= OIL_END) {
            // oiled front + middle — crown: centre boards glossiest, outside boards a bit drier (roughness ≈ 0.16–0.30)
            g = 42 + 32 * Math.pow(cx, 1.6) + boardBias[bi] + streak * 0.5;
          } else if (z >= TRANS_END) {
            // buff / transition band: oil tapers into the dry back-end (0.30 → 0.58)
            const k = (OIL_END - z) / (OIL_END - TRANS_END);
            const oil = 42 + 32 * Math.pow(cx, 1.6) + boardBias[bi];
            g = oil + (152 + boardBias[bi] - oil) * k + streak * 0.6;
          } else {
            // backend: dry, rough wood (roughness ≈ 0.57–0.66) + grain noise
            g = 152 + boardBias[bi] + streak + Math.sin(u * 90 + yy * 0.05) * 3;
          }
          g = Math.max(22, Math.min(176, g));
          const i = (yy * RW + xx) * 4;
          img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.round(g); img.data[i + 3] = 255;
        }
      }
      x.putImageData(img, 0, 0);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.anisotropy = 4; return t;
    })();
    // v2.0 — Oiled Wood 극한 파라미터: clearcoat 1.0 + 오일 패턴 기반 clearcoatRoughnessMap(G) · 앞/중간 ~0.05 거울 → 백엔드 매트 + anisotropy
    const oilMaskTex = this._buildOilMaskTex();
    const laneMat = new THREE.MeshPhysicalMaterial({
      map: woodTex, normalMap: laneNormalTex, normalScale: new THREE.Vector2(0.11, 0.11), roughnessMap: roughTex, roughness: 1.0, metalness: 0.0,
      clearcoat: 1.0, clearcoatRoughness: 1.0, clearcoatRoughnessMap: oilMaskTex,
      anisotropy: 0.65, anisotropyRotation: 0.0,
      envMap: this.matEnv || null, envMapIntensity: 0.10,
      specularColor: new THREE.Color(0xffa850), specularIntensity: 0.55,
      color: 0xb07c48,
    });
    this.laneOverlayMat = laneMat;
    this.laneRoughTex = roughTex; this.laneNormalTex = laneNormalTex;
    const ZC = -LENGTH / 2;
    const centers = [-1.932, 0, 1.880, 3.812];
    const laneGeo = new THREE.PlaneGeometry(LANE.width, LENGTH);
    this.amberLanes = [];
    for (const cx of centers) {
      const m = new THREE.Mesh(laneGeo, laneMat);
      m.rotation.x = -Math.PI / 2; m.position.set(cx, 0.0035, ZC); m.receiveShadow = true; m.renderOrder = 1;
      this.scene.add(m); this.amberLanes.push(m);
    }
    // v1.4: regulation range markings — approach dots (1.85 m), 7 targeting arrows (4.6 m)
    // v1.5 FIX: the canvas row→z map was mirrored (zToY = (z / -6.2) * H), so the red foul line drawn for
    // z = -0.03 landed on the far EDGE of the decal at z ≈ -6.2 m — the red line across the middle of every lane.
    // The row map is now y = ((z + 6.2) / 6.2) * H (canvas bottom = foul line, top = 6.2 m down the lane) and the
    // red foul line is removed from the lane decal altogether.
    const decalTex = canvasTex(512, 2048, (ctx, W, H) => {
      ctx.clearRect(0, 0, W, H);
      const zToY = (z) => ((z + 6.2) / 6.2) * H;
      const xToU = (x) => ((x + LANE.width / 2) / LANE.width) * W;
      ctx.fillStyle = 'rgba(32,15,5,0.92)';
      for (const x of [-0.38, -0.25, -0.13, 0, 0.13, 0.25, 0.38]) { ctx.beginPath(); ctx.arc(xToU(x), zToY(-1.85), 8, 0, Math.PI * 2); ctx.fill(); }
      for (const x of [-0.46, -0.31, -0.155, 0, 0.155, 0.31, 0.46]) {
        const cx2 = xToU(x), cy2 = zToY(-4.6);
        ctx.beginPath(); ctx.moveTo(cx2, cy2 - 40); ctx.lineTo(cx2 + 17, cy2 + 24); ctx.lineTo(cx2 - 17, cy2 + 24); ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = 'rgba(32,15,5,0.6)';
      for (const x of [-0.50, 0.50]) { ctx.beginPath(); ctx.arc(xToU(x), zToY(-2.55), 5, 0, Math.PI * 2); ctx.fill(); }
    });
    decalTex.anisotropy = 8;
    const decalMat = new THREE.MeshBasicMaterial({ map: decalTex, transparent: true, depthWrite: false, toneMapped: false });
    this.amberDecals = [];
    for (const cx of centers) {
      const d = new THREE.Mesh(new THREE.PlaneGeometry(LANE.width, 6.2), decalMat);
      d.rotation.x = -Math.PI / 2; d.position.set(cx, 0.0052, -3.1); d.renderOrder = 2; this.scene.add(d); this.amberDecals.push(d);
    }
    // warm amber approach floor (foul line → ball return) so the bowler stands on oiled maple too
    try {
      const appMap = woodTex.clone(); appMap.needsUpdate = true; appMap.wrapS = appMap.wrapT = THREE.RepeatWrapping; appMap.repeat.set(14, 1.4);
      const appMat = new THREE.MeshPhysicalMaterial({ map: appMap, color: 0xd8b98c, roughness: 0.52, metalness: 0.0, clearcoat: 0.2, clearcoatRoughness: 0.4, envMap: this.matEnv || null, envMapIntensity: 0.2 });
      const ap = new THREE.Mesh(new THREE.PlaneGeometry(7.75, 1.88), appMat);
      ap.rotation.x = -Math.PI / 2; ap.position.set(0.94, 0.0032, 0.95); ap.receiveShadow = true; ap.renderOrder = 1;
      this.scene.add(ap);
    } catch (_) {}
    // glossy dark-metal gutter channels (half-pipe look: bottom + two side walls), metalness 0.7 · roughness 0.3
    const gutMat = new THREE.MeshPhysicalMaterial({ color: 0x232830, metalness: 0.7, roughness: 0.3, clearcoat: 0.4, clearcoatRoughness: 0.18, envMap: this.matEnv || null, envMapIntensity: 0.9 });
    this.gutterMat = gutMat;
    const GLEN = 19.5, GZC = -GLEN / 2;
    const gBot = new THREE.BoxGeometry(0.235, 0.012, GLEN);
    const gIn = new THREE.BoxGeometry(0.012, 0.05, GLEN);
    const gOut = new THREE.BoxGeometry(0.012, 0.11, GLEN);
    for (const cx of centers) {
      for (const sx of [-1, 1]) {
        const g = new THREE.Group();
        const b = new THREE.Mesh(gBot, gutMat); b.position.y = -0.032; b.receiveShadow = true; g.add(b);
        const iw = new THREE.Mesh(gIn, gutMat); iw.position.set(-0.111, -0.006, 0); iw.receiveShadow = true; g.add(iw);
        const ow = new THREE.Mesh(gOut, gutMat); ow.position.set(0.111, 0.022, 0); ow.receiveShadow = true; g.add(ow);
        g.position.set(cx + sx * 0.678, 0, GZC);
        this.scene.add(g);
      }
    }
    // pin-deck gold LED strip at the back of the deck (glows a little brighter on strike / spare)
    const stripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc46a).multiplyScalar(2.2), toneMapped: true });
    this.deckStripMat = stripMat;
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.98, 0.045), stripMat);
    strip.position.set(0, 0.44, LANE.headPinZ - 0.115);
    this.scene.add(strip);
  }

  /** v1.4 — strong contact AO decals: under the ball, under each of the 10 pins, around every ball return. */
  _buildAO() {
    const aoCanvas = document.createElement('canvas'); aoCanvas.width = aoCanvas.height = 128;
    const c = aoCanvas.getContext('2d');
    const gr = c.createRadialGradient(64, 64, 4, 64, 64, 62);
    gr.addColorStop(0, 'rgba(0,0,0,0.92)'); gr.addColorStop(0.45, 'rgba(0,0,0,0.55)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = gr; c.fillRect(0, 0, 128, 128);
    const aoTex = new THREE.CanvasTexture(aoCanvas);
    this.aoTex = aoTex;
    const aoMat = (op) => new THREE.MeshBasicMaterial({ map: aoTex, transparent: true, opacity: op, depthWrite: false, toneMapped: false });
    // ball contact shadow
    this.ballShadow = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.62), aoMat(0.9));
    this.ballShadow.rotation.x = -Math.PI / 2; this.ballShadow.position.set(0, 0.0075, 0.06); this.ballShadow.renderOrder = 3;
    this.scene.add(this.ballShadow);
    // 10 pin contact shadows
    for (let id = 1; id <= 10; id++) {
      const s = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.4), aoMat(0.85));
      s.rotation.x = -Math.PI / 2; s.renderOrder = 3;
      const h = this.pinHome[id]; s.position.set(h.x, 0.008, h.z); s.visible = false;
      this.scene.add(s); this.pinShadows[id] = s;
    }
    // ball-return base AO (3 returns, v1.5 follows the shrunk / outward stands)
    for (const rx of BR_WORLD_X) {
      const s = new THREE.Mesh(new THREE.PlaneGeometry(0.95 * BR_SX, 2.15 * BR_SZ), aoMat(0.8));
      s.rotation.x = -Math.PI / 2; s.position.set(rx, 0.009, BR_ZC); s.renderOrder = 2;
      this.scene.add(s);
    }
  }

  /** v1.4 — restrained UnrealBloom: only lamps / LED lines / monitors / deck strip bloom. Auto-fallback on error.
   *  v1.7: + one lightweight cinematic ShaderPass AFTER OutputPass (display-space vignette + fine film grain). */
  _buildBloom() {
    try {
      const renderer = this.app.renderer; if (!renderer) return;
      const w = this.app.width || innerWidth, h = this.app.height || innerHeight;
      const composer = new EffectComposer(renderer);
      composer.addPass(new RenderPass(this.scene, this.camera));
      // v1.6: very restrained bloom — high threshold & much lower strength so white pins keep their red stripes
      // and wood grain instead of blowing out to white; only true highlights / neon tips glow faintly.
      // v2.0 절제된 Bloom: 높은 threshold · 넓은 radius · 낮은 strength — 흰 핀은 날리지 않고 네온/LED/램프에만 은은하게
      const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.05, 0.55, 2.8);
      composer.addPass(bloom);
      composer.addPass(new OutputPass());
      const cpass = makeCinematicPass({ vignette: 0.28, grain: 0.028 });
      composer.addPass(cpass);
      this.composer = composer; this.bloomPass = bloom; this.cinemaPass = cpass;
      this.resize(w, h);
    } catch (e) {
      console.warn('[bowling] bloom composer unavailable — plain render', e);
      this.composer = null; this.bloomBroken = true;
    }
  }

  /** v1.9.6 — render the bowling stage.
   *  · Normal play: bloom + cinematic composer (v1.5 '그래픽 낮음' turns it off).
   *  · Monitor shot (zoom in/hold/out · retro clip · typography show): the composer is BYPASSED. EffectComposer's
   *    OutputPass runs ACES tone mapping over the final frame no matter what a material's toneMapped flag says,
   *    which bleached the saturated 512×320 retro clips into pale beige. A plain render honours the screen's
   *    toneMapped:false → the clip's own sRGB colours land on the glass 1:1, punchy and sharp. */
  /** v2.1.5 (#49938) — shadow-map budget: shadow maps only re-render when something that casts a shadow moved
   *  (ball on the approach, a rolling/raked pin, camera-independent lights). During the aim hold and the monitor
   *  clip zoom the scene is static → the two shadow passes (key dir + deck spot) are skipped completely. */
  _shadowBudget(renderer) {
    try {
      const sm = renderer.shadowMap;
      if (sm.autoUpdate) sm.autoUpdate = false;          // we drive shadow updates explicitly from here on
      const dyn = (this.state === 'rolling' || this.state === 'impact' || this.state === 'pinsetter' || this.pinsetter || this.ballReturn || this.state === 'swing');
      let sig = (this.gfxHigh ? 1 : 0) * 1000003 + (dyn ? ++this._shadowSig : 0);
      if (!dyn) {
        const b = this.ballMesh;
        if (b) sig += Math.round(b.position.x * 4000) * 7 + Math.round(b.position.y * 4000) * 13 + Math.round(b.position.z * 4000) * 17;
        sig += (this._gfxShadowStamp = this._gfxShadowStamp || 0);
      }
      if (sig !== this._shadowLast || (this._shadowWarm = (this._shadowWarm || 0) + 1) < 4) { sm.needsUpdate = true; this._shadowLast = sig; }
    } catch (_) {}
  }

  render(renderer) {
    const shot = !!(this.zoom || this.show);
    this._setShotOcclusion(shot);
    const composerOn = !shot && !!this.composer && this.gfxHigh !== false && !this.bloomBroken;
    // v2.0: 반사 패스 전에 메인 컴포저 렌더로 머티리얼 프로그램을 먼저 정상 컴파일해 둔다.
    // (첫 프레임부터 거울 카메라로 씬을 먼저 그리면 일부 렌더러에서 머티리얼 program이 깨진 상태로 캐시된다)
    // v2.1.5 (#49938): the half-res planar reflection re-renders the whole scene — while the alley is calm
    // (aim hold / monitor clip) it refreshes every 2nd frame (30 Hz); during the roll / impact it stays 60 Hz.
    const busy = (this.state === 'rolling' || this.state === 'impact');
    this._reflFrame = (this._reflFrame || 0) + 1;
    const reflDue = busy || (this._reflFrame % 2 === 0);
    const planarOn = composerOn && this._composerWarm && this.planarRefl && this.planarRefl.enabled && reflDue;
    if (planarOn) {
      try { this.planarRefl.update(renderer, this.scene, this.camera); }
      catch (e) { console.warn('[bowling] planar reflection failed — off', e); try { this.planarRefl.enabled = false; this.planarRefl.mesh.visible = false; } catch (_) {} }
    } else if (this.planarRefl) {
      if (!composerOn || !this.planarRefl.enabled) this.planarRefl.mesh.visible = false;
      // calm skipped frame: keep the previous reflection overlay visible (its RT still holds the last mirror image)
      else if (this.planarRefl.mesh.visible !== true) this.planarRefl.mesh.visible = true;
    }
    this._shadowBudget(renderer);
    if (composerOn) {
      try {
        if (this.cinemaPass) this.cinemaPass.uniforms.uTime.value = (typeof performance !== 'undefined' ? performance.now() : 0) * 0.001;
        this.composer.render(); this._composerWarm = true; return;
      }
      catch (e) { console.warn('[bowling] composer render failed — fallback', e); this.bloomBroken = true; }
    }
    this._composerWarm = false;
    renderer.render(this.scene, this.camera);
  }

  /** v1.9.6 — hide the volumetric light shaft + drifting dust motes while the monitor shot is on screen
   *  (they float between the zoomed camera and the glass and veiled the clip with a pale haze). */
  _setShotOcclusion(on) {
    this._shotOcclusion = on;
    const hi = this.gfxHigh !== false;
    try { for (const c of this.lightCones || []) c.visible = hi && !on; } catch (_) {}
    try { if (this.dustMotes) this.dustMotes.setEnabled(hi && !on); } catch (_) {}
  }

  /* =====================================================================================
     v1.7 — volumetric pin-deck shaft + dust motes · cove light · rim lights · pooled particles
     ===================================================================================== */
  _fxCount(n) { const low = this.app && this.app.gfxLow; return low ? Math.max(2, Math.round(n * 0.45)) : n; }

  _buildV17Polish() {
    try {
      this.sparkPool = new ParticlePool(this.scene, { max: 200, size: 0.055, opacity: 0.95, renderOrder: 9 });
      this.dustPool = new ParticlePool(this.scene, { max: 128, size: 0.022, opacity: 0.85, renderOrder: 9 });
      this.dustMotes = new DustMotes(this.scene, {
        count: 46, box: { x: [-0.58, 0.58], y: [0.12, 1.72], z: [LANE.headPinZ - 0.55, LANE.headPinZ + 2.75] },
        size: 0.016, color: 0xffe2b8, opacity: 0.55,
      });
      // soft volumetric shaft under the pin-deck hero spot
      const cone = makeLightCone([0, 2.0, LANE.headPinZ + 2.35], [0, 0.05, LANE.headPinZ - 0.35], 0.085, 0.92, 0xffe0ae, 0.055, 5);
      if (cone) { this.scene.add(cone); this.lightCones = [cone]; }
      // recessed cove light along both side walls (warm wash, sits just under the ceiling line)
      try {
        const coveMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd9a8).multiplyScalar(1.22), toneMapped: true });
        for (const sx of [-1, 1]) {
          const cove = new THREE.Mesh(new THREE.PlaneGeometry(16.4, 0.07), coveMat);
          cove.position.set(sx * 3.452, 2.12, -8.6); cove.rotation.y = sx > 0 ? -Math.PI / 2 : Math.PI / 2;
          this.scene.add(cove);
        }
      } catch (_) {}
      // sweep-bar silhouette behind the pin deck (dark bar with a thin brass rim, reads in front of the pit)
      try {
        const silMat = new THREE.MeshStandardMaterial({ color: 0x0b0d11, roughness: 0.62, metalness: 0.35, envMapIntensity: 0.3 });
        const rimMat = new THREE.MeshStandardMaterial({ color: 0x8a6a38, roughness: 0.34, metalness: 0.75, envMapIntensity: 0.8 });
        const bar = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.085, 0.05), silMat);
        bar.position.set(0, 0.70, LANE.headPinZ - 0.82); this.scene.add(bar);
        const rim = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.012, 0.054), rimMat);
        rim.position.set(0, 0.747, LANE.headPinZ - 0.82); this.scene.add(rim);
      } catch (_) {}
      // ball-return rim light strips (thin warm bevel highlights along the top edges of the 3 shrunk stands)
      try {
        const rimMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd7a2).multiplyScalar(1.05), toneMapped: true });
        for (const rx of BR_WORLD_X) {
          for (const sx of [-1, 1]) {
            const strip = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.010, 1.12 * BR_SZ), rimMat);
            strip.position.set(rx + sx * 0.176, 0.418, BR_ZC); this.scene.add(strip);
          }
          const front = new THREE.Mesh(new THREE.BoxGeometry(0.352, 0.010, 0.012), rimMat);
          front.position.set(rx, 0.418, BR_ZC + 0.56 * BR_SZ); this.scene.add(front);
        }
      } catch (_) {}
    } catch (e) { console.warn('[bowling] v1.7 polish skipped', e); }
    this._applyGfxV17();
  }

  _applyGfxV17() {
    const hi = this.gfxHigh !== false;
    try { if (this.cinemaPass) this.cinemaPass.enabled = hi; } catch (_) {}
    try { if (this.dustMotes) this.dustMotes.setEnabled(hi); } catch (_) {}
    try { for (const c of this.lightCones || []) c.visible = hi; } catch (_) {}
  }

  /** v1.7 — one-shot environment light pulse (strike / spare): ceiling pools + key + deck spot ramp up softly, then restore. */
  _pulseEnv(amt = 0.24) {
    this.envPulseAmt = amt; this.envPulseT = 0.0001; this.envPulse = 1;
  }

  _updateEnvPulse(dt) {
    if (!this.envPulse) return;
    this.envPulseT += dt;
    const k = this.envPulseT / this.envPulseDur;
    let f = 1;
    if (k >= 1) { this.envPulse = 0; this.envPulseT = 0; f = 1; }
    else f = 1 + this.envPulseAmt * Math.sin(Math.PI * k);
    try {
      if (this._envBase) {
        for (let i = 0; i < this.envLights.length; i++) this.envLights[i].intensity = this._envBase.points[i] * f;
        if (this.keyDir) this.keyDir.intensity = this._envBase.key * f;
        if (this.deckSpot) this.deckSpot.intensity = this._envBase.deck * f;
      }
    } catch (_) { this.envPulse = 0; }
  }

  /** v1.7 — fine friction dust (pooled additive). dirX/dirZ bias the drift. */
  _spawnDustPuff(x, y, z, dirX, dirZ, n, spread, bright) {
    if (!this.dustPool) return;
    const cnt = this._fxCount(n);
    for (let i = 0; i < cnt; i++) {
      const a = Math.random() * Math.PI * 2, sp = spread * (0.25 + Math.random() * 0.9);
      this.dustPool.spawn(
        x + (Math.random() - 0.5) * 0.02, y + Math.random() * 0.012, z + (Math.random() - 0.5) * 0.02,
        dirX * sp + Math.cos(a) * sp * 0.7, 0.05 + Math.random() * 0.24 * bright, dirZ * sp + Math.sin(a) * sp * 0.7,
        0.32 + Math.random() * 0.28, 0.56 * bright, 0.52 * bright, 0.48 * bright, 0.35, 1.6,
      );
    }
  }

  /** v1.7 — warm celebration sparks around the pin deck on a strike / spare. */
  _spawnStrikeSparks(kind) {
    if (!this.sparkPool) return;
    const n = kind === 'spare' ? 14 : 28;
    const cnt = this._fxCount(n);
    for (let i = 0; i < cnt; i++) {
      const a = Math.random() * Math.PI * 2, sp = 0.25 + Math.random() * 0.75;
      const x = (Math.random() - 0.5) * 0.72, z = LANE.headPinZ + (Math.random() - 0.5) * 0.8;
      const warm = Math.random();
      this.sparkPool.spawn(x, 0.12 + Math.random() * 0.42, z,
        Math.cos(a) * sp, 0.5 + Math.random() * 1.25, Math.sin(a) * sp * 0.7,
        0.5 + Math.random() * 0.4, 1.0, 0.66 + warm * 0.2, 0.28 + warm * 0.25, 1.7, 1.2);
    }
  }

  /** v1.4 — dotted brass/ivory predicted hook-curve guide on the lane (0 → ~10 m ahead).
   *  v1.5: bigger, brighter dots with a gold additive halo + stronger curvature so the bend is obvious at a glance. */
  _buildGuide() {
    const g = new THREE.Group(); g.visible = false;
    // v1.9: much thinner, translucent amber-gold dots — the maple grain shows right through, no neon glow
    const dotGeo = new THREE.CircleGeometry(0.019, 14);
    const glowGeo = new THREE.CircleGeometry(0.032, 14);
    this._guideDots = [];
    const N = 24;   // v2.0.5 (#49705): 24 thin dots packed into the short foul-line → arrow hint (4.5 m at ~0.19 m spacing)
    for (let i = 0; i < N; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xd9a03c, transparent: true, opacity: 0.32, depthWrite: false, toneMapped: true });
      const d = new THREE.Mesh(dotGeo, mat); d.rotation.x = -Math.PI / 2; d.renderOrder = 7; d.frustumCulled = false;
      g.add(d);
      const gm = new THREE.MeshBasicMaterial({ color: 0xb97a22, transparent: true, opacity: 0.05, depthWrite: false, toneMapped: true, blending: THREE.NormalBlending });
      const gl = new THREE.Mesh(glowGeo, gm); gl.rotation.x = -Math.PI / 2; gl.renderOrder = 6; gl.frustumCulled = false;
      g.add(gl);
      this._guideDots.push({ d, gl, mat, gm });
    }
    this.guideGroup = g;
    this.scene.add(g);
  }

  /** v1.9 — hook guide arc: calibrated against the Rapier physics (hook_probe: x(d) = −0.0259·(d/5)^2.25 at
   *  v 8 m/s · spin 0.3). Speed exponent −2.85 · spin exponent 0.88 · oil-pattern factor. Same sign convention
   *  as the physics: +spin (left curve on the dial) curls the ball to −x. */
  hookOffset(px, d) {
    return hookArcX(px.spin || 0, ballSpeed(px.power), d, this.oil);   // same function is unit-tested against the physics
  }

  _updateGuide() {
    const g = this.guideGroup; if (!g) return;
    const visible = this.showGuide && this.state === 'aim' && this.rules && !this.rules.isAI() && this._myTurn() && !this.pinsetter && !this.ballReturn;
    g.visible = visible;
    if (!visible) return;
    const x0 = this.aimSmoothX, z0 = this.aim.z - 0.14;
    // v2.0.5 (#49705): the guide now stops at the arrows — foul line → ~4.5 m (23% of the 19.16 m lane).
    // Only the launch direction / early break is hinted; the mid-lane skid and back-end hook are up to the player's read.
    const GUIDE_LEN = 4.5;
    this.guideLen = GUIDE_LEN;
    const zEnd = Math.max(z0 - GUIDE_LEN, -LANE.length);
    const n = this._guideDots.length;
    for (let i = 0; i < n; i++) {
      const k = (i + 1) / n;
      const z = z0 + (zEnd - z0) * k;
      const d = z0 - z;                       // distance travelled from the release point
      const x = clamp(x0 + this.hookOffset(this.aim, d), -LANE.halfWidth + 0.06, LANE.halfWidth - 0.06);
      const fade = Math.pow(1 - k, 0.85);      // v2.0.5: smooth fade-out all the way to zero at the arrow end
      const o = this._guideDots[i];
      o.d.position.set(x, 0.016, z); o.gl.position.set(x, 0.015, z);
      const sc = 0.72 + 0.34 * fade;
      o.d.scale.setScalar(sc); o.gl.scale.setScalar(sc);
      o.mat.opacity = 0.46 * fade;
      o.gm.opacity = 0.075 * fade;
    }
  }

  /** v1.9 — toggle the hook guide line (V key). Returns the new state. */
  toggleGuide() { this.showGuide = !this.showGuide; try { this._updateGuide(); } catch (_) {} return !!this.showGuide; }

  /** v1.9 — oil heatmap: a translucent colour map laid over the play lane (green = oiled, amber = buff, red = dry).
   *  Built once, repainted when the oil pattern changes, toggled from the HUD button. */
  _buildOilMap() {
    try {
      const c = document.createElement('canvas'); c.width = 256; c.height = 1024;
      this.oilMapCanvas = c;
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
      this.oilMapTex = tex;
      const len = LANE.length - 0.16;
      const geo = new THREE.PlaneGeometry(LANE.width * 0.985, len);
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.72, depthWrite: false, toneMapped: false });
      const m = new THREE.Mesh(geo, mat);
      m.rotation.x = -Math.PI / 2; m.position.set(0, 0.0125, -len / 2 - 0.04); m.visible = false; m.renderOrder = 5;
      this.scene.add(m); this.oilMap = m;
      this._paintOilMap(this.oil || 'house');
    } catch (e) { console.warn('[bowling] oil map unavailable', e); }
  }

  /** v2.0 — 오일 패턴 마스크 캔버스 (R = 평면 반사 강도 · G = clearcoat roughness · B = base roughness) */
  _buildOilMaskTex() {
    if (this.oilMaskCanvas) return this.oilMaskTex;
    const c = document.createElement('canvas'); c.width = 128; c.height = 512;
    this.oilMaskCanvas = c;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.NoColorSpace; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.anisotropy = 4;
    this.oilMaskTex = tex;
    this._paintOilMask(this.oil || 'house');
    return tex;
  }

  _paintOilMask(oil) {
    const c = this.oilMaskCanvas; if (!c) return;
    const O = OIL_PATTERNS[oil] || OIL_PATTERNS.house;
    const ctx = c.getContext('2d'), W = c.width, H = c.height;
    const img = ctx.createImageData(W, H);
    const L = LANE.length;
    const OIL_END = O.oilEndZ, TRANS_END = O.oilTransitionZ;
    let rs = 0x2027; const rnd = () => { rs = (Math.imul(rs, 1664525) + 1013904223) >>> 0; return rs / 4294967296; };
    const boards = 39; const boardBias = new Float32Array(boards); for (let i = 0; i < boards; i++) boardBias[i] = (rnd() - 0.5) * 10;
    for (let y = 0; y < H; y++) {
      const z = -(1 - y / H) * L;   // canvas top = pin deck (uv v=1) · bottom = foul line (v=0)
      for (let x = 0; x < W; x++) {
        const u = x / W; const cx = Math.abs(u - 0.5) * 2; const bi = Math.min(boards - 1, Math.floor(u * boards));
        const crown = Math.pow(cx, 1.6);
        const streak = (rnd() - 0.5) * 3;
        let g, refl, base;
        if (z >= OIL_END) {
          g = 13 + 9 * crown + boardBias[bi] * 0.3 + streak * 0.15;
          refl = 242 - 40 * crown + boardBias[bi] * 1.0;
          base = 42 + 32 * crown + boardBias[bi] + streak;
        } else if (z >= TRANS_END) {
          const k = (OIL_END - z) / (OIL_END - TRANS_END);
          const gOil = 13 + 9 * crown + boardBias[bi] * 0.3;
          g = gOil + (182 - gOil) * k;
          const rOil = 242 - 40 * crown;
          refl = rOil + (26 - rOil) * k;
          const bOil = 42 + 32 * crown + boardBias[bi];
          base = bOil + (152 + boardBias[bi] - bOil) * k;
        } else {
          g = 182 + boardBias[bi] * 1.2 + streak;
          refl = 26 + (x % 3) * 3;
          base = 152 + boardBias[bi];
        }
        const i = (y * W + x) * 4;
        img.data[i] = Math.max(0, Math.min(255, refl | 0));
        img.data[i + 1] = Math.max(0, Math.min(255, g | 0));
        img.data[i + 2] = Math.max(0, Math.min(255, base | 0));
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    if (this.oilMaskTex) this.oilMaskTex.needsUpdate = true;
  }

  _paintOilMap(oil) {
    const c = this.oilMapCanvas; if (!c) return;
    const ctx = c.getContext('2d'), W = c.width, H = c.height;
    const O = OIL_PATTERNS[oil] || OIL_PATTERNS.house;
    ctx.clearRect(0, 0, W, H);
    // canvas row 0 = far end (pin deck, z = −19.16) · bottom row = foul line (z = 0)
    const zToY = (z) => ((z + LANE.length) / LANE.length) * H;
    const heat = (fr) => { const t = clamp((fr - 0.04) / (0.135 - 0.04), 0, 1); const hue = 145 - 145 * t; return `hsla(${hue.toFixed(0)}, 92%, ${(52 - t * 8).toFixed(0)}%, 0.78)`; };
    for (const [z0, z1, fr] of O.zones) {
      const y0 = zToY(z1), y1 = zToY(z0);
      const g = ctx.createLinearGradient(0, y0, 0, y1);
      g.addColorStop(0, heat(fr)); g.addColorStop(1, heat(fr));
      ctx.fillStyle = g; ctx.fillRect(0, y0, W, y1 - y0);
      // board streaks so it reads as a lane pattern, not a flat block
      ctx.globalAlpha = 0.16;
      for (let b = 0; b < 39; b++) { if (b % 3 === 0) continue; ctx.fillStyle = b % 2 ? '#000' : '#fff'; ctx.fillRect((b / 39) * W, y0, W / 39, y1 - y0); }
      ctx.globalAlpha = 1;
    }
    // oil end line + labels (distance from foul line in feet)
    const yEnd = zToY(O.oilEndZ);
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 4; ctx.setLineDash([14, 10]);
    ctx.beginPath(); ctx.moveTo(0, yEnd); ctx.lineTo(W, yEnd); ctx.stroke(); ctx.setLineDash([]);
    ctx.font = 'bold 34px "Arial Narrow", Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(4, 10, 6, 0.86)'; ctx.fillText(`OIL ${O.ft} ft`, W / 2, Math.max(36, yEnd - 30));
    ctx.fillStyle = 'rgba(4, 10, 6, 0.8)'; ctx.fillText('DRY BACK-END', W / 2, zToY(-16.6));
    ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.font = 'bold 30px "Arial Narrow", Arial, sans-serif';
    ctx.fillText(`${O.name} · ${O.ft} ft`, W / 2, zToY(-4.0));
    if (this.oilMapTex) this.oilMapTex.needsUpdate = true;
    // v2.0: 같은 오일 패턴으로 clearcoat roughness · 평면 반사 강도 마스크 갱신
    try { this._paintOilMask(oil); if (this.planarRefl && this.oilMaskTex) this.planarRefl.setMask(this.oilMaskTex); } catch (_) {}
  }

  /** v1.9 — toggle the oil heatmap overlay. Returns true when it is now visible. */
  toggleOilMap() {
    if (!this.oilMap) return false;
    this.oilMap.visible = !this.oilMap.visible;
    if (this.oilMap.visible) this._paintOilMap(this.oil);
    return this.oilMap.visible;
  }

  /** v1.4 — gold light flash on the pin deck for strike / spare (plus coin floating badge handled in main). */
  triggerDeckFlash(strength = 1) {
    this.deckFlash = Math.min(1.4, strength);
  }

  /** v1.5 graphics quality (높음/낮음) — instant, no reload. v1.7: bloom + cinematic pass + dust/cone toggle too. */
  setGfxQuality(high) {
    this.gfxHigh = !!high;
    this._gfxShadowStamp = (this._gfxShadowStamp || 0) + 1000000;   // v2.1.5: next frame refreshes the shadow maps
    if (this.bloomPass) this.bloomPass.enabled = this.gfxHigh;
    this._applyGfxV17();
    // v2.0: 그래픽 낮음 → 실시간 평면 반사 자동 OFF
    if (this.planarRefl) { this.planarRefl.enabled = this.gfxHigh; if (!this.gfxHigh) this.planarRefl.mesh.visible = false; }
    const sz = this.gfxHigh ? (this.app.isMobile ? 1024 : 2048) : 1024;
    if (this.keyDir && this.keyDir.shadow && this.keyDir.shadow.mapSize.x !== sz) {
      this.keyDir.shadow.mapSize.set(sz, sz);
      if (this.keyDir.shadow.map) { try { this.keyDir.shadow.map.dispose(); } catch (_) {} this.keyDir.shadow.map = null; }
      this.keyDir.shadow.needsUpdate = true;
    }
    const aniso = this.gfxHigh ? Math.min(8, this.app.maxAniso || 8) : 2;
    try {
      this.scene.traverse((o) => {
        if (!o.isMesh || !o.material) return;
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of ms) for (const k of ['map', 'normalMap', 'roughnessMap', 'emissiveMap', 'bumpMap']) {
          if (m[k] && 'anisotropy' in m[k]) m[k].anisotropy = aniso;
        }
      });
    } catch (_) {}
  }

  resize(w, h) {
    // v1.8: defensive resize — NaN / zero sizes (iOS rotation glitches) can never break the aspect or composer
    w = Number(w); h = Number(h);
    if (!Number.isFinite(w) || w <= 0) w = Math.max(1, this.app.width || 1);
    if (!Number.isFinite(h) || h <= 0) h = Math.max(1, this.app.height || 1);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    if (this.composer) {
      try {
        const pr = Math.min(window.devicePixelRatio || 1, (w < 800 || h < 520) ? 1.25 : 1.6);
        this.composer.setPixelRatio(pr);
        this.composer.setSize(w, h);
        if (this.bloomPass) this.bloomPass.setSize(Math.max(2, Math.round(w * pr * 0.5)), Math.max(2, Math.round(h * pr * 0.5)));
        if (this.cinemaPass) this.cinemaPass.uniforms.uResolution.value.set(Math.max(1, Math.round(w * pr)), Math.max(1, Math.round(h * pr)));
      } catch (_) {}
    }
    if (this.planarRefl) {
      try {
        const pr = Math.min(window.devicePixelRatio || 1, (w < 800 || h < 520) ? 1.25 : 1.6);
        this.planarRefl.setSize(w, h, pr);
      } catch (_) {}
    }
  }
}
