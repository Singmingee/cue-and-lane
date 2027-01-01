/*
 * CUE & LANE — 3D bowling presentation.
 *  - Real multi-lane alley GLB (Lazanja) aligned 1:1 with the physics lane (GLB lane mesh removed,
 *    our detailed lane built on the exact same centreline / foul line / surface height).
 *  - USBC 13-station LatheGeometry pins (identical stations as the Rapier ConvexHull).
 *  - Real marble bowling ball GLB normalised to r = 0.1085 m.
 *  - Sweep rake + pinsetter + ball-return animations, dynamic camera, CRT scoreboard + big shows.
 */
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/jsm/loaders/GLTFLoader.js';
import { BowlingPhysics, LANE, BALL_R, pinLatheProfile, pinSpots } from './bowling-physics.js';
import { BowlingRules, SPARE_STAGES, pinX } from './bowling-rules.js';
import { CRT_SOUNDS } from './audio.js';

const AL = { x: 7.763, y: 1.44, z: 12.069 }; // alley GLB offset → chosen lane (x=-7.763) lands on x=0, lane top y=0, foul line z=0
const ZS = LANE.zs;
// pin-deck relative anchors (all follow LANE.headPinZ / LANE.pitStart after the 60 ft realism stretch)
const DECK = {
  rackZ: LANE.headPinZ - 0.35,
  sweepInZ: LANE.headPinZ - 0.22,
  sweepOutZ: LANE.pitStart - 0.36,
  camImpactZ: LANE.headPinZ + 1.05,
  camImpactTgtZ: LANE.headPinZ - 0.35,
};
const MON = { w: 2.06, h: 1.16, y: 2.36, z: LANE.pitStart + 0.20 };   // 3D overhead monitor (big, readable)
const MON_CAM = { pos: new THREE.Vector3(0.34, MON.y - 0.04, MON.z + 2.78), tgt: new THREE.Vector3(0, MON.y - 0.02, MON.z), fov: 34 };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = (t) => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

export class BowlingGame {
  constructor(app) {
    this.app = app;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 4 / 3, 0.05, 90);
    this.state = 'idle';
    this.mark2 = null;
    this.RAPIER = null;
    this.ready = false;
    this.bound = false;
    this.pinMeshes = {};
    this.ballMesh = null;
    this.aim = { x: 0.0, power: 0.78, angle: 0, spin: 0.2 };
    this.pointers = new Map();
    this.swipe = null;
    this.timeScale = 1; this.slowmoT = 0; this.slowmoDone = false;
    this.rollTime = 0; this.settleT = 0; this.pinsHitThisRoll = 0;
    this.pinsetter = null;
    this.ballReturn = null;
    this.camState = 'aim'; this.camFov = 34;
    this.camView = { pos: new THREE.Vector3(0, 1.35, 2.6), tgt: new THREE.Vector3(0, 0.15, -8) };
    this.hudState = {};
    this.aimTime = 0; this.aiTimer = 0; this.aiPending = false;
    this.soundThrottle = {};
    this.lastPinSoundT = 0;
    // ---- v1.1: online multiplayer + 3D home
    this.multi = null;            // { slot, names } in an online room
    this.pendingResult = null;    // authoritative result that arrived while the local replay still rolls
    this.shotSeq = 0;
    this.onShot = null;           // (params) => void
    this.onShotEnd = null;        // (result) => void
    this.homeT = 0;
  }

  setRapier(RAPIER) { if (RAPIER) this.RAPIER = RAPIER; }
  _myTurn() { return !this.multi || (this.rules && this.rules.turn === this.multi.slot); }

  async init(RAPIER) {
    this.RAPIER = RAPIER || null;
    const loader = new GLTFLoader();
    const load = (u) => new Promise((res, rej) => loader.load(u, res, undefined, rej));
    const [alley, ballGltf] = await Promise.all([load('assets/models/bowling_alley.glb'), load('assets/models/bowling_ball.glb')]);
    this.scene.environment = this.app.envMap;
    this.scene.environmentIntensity = 0.45;
    this.scene.background = new THREE.Color(0x05070c);
    // ---- alley GLB (stretched in Z by LANE.zs so the head pin sits at the real USBC 60 ft)
    this.alley = alley.scene;
    this.alley.scale.set(1, 1, ZS);
    this.alley.position.set(AL.x, AL.y, AL.z * ZS);
    this.alley.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = false; o.receiveShadow = false;
        if (o.material) {
          o.material.side = THREE.FrontSide; o.material.envMapIntensity = 0.6;
          const nm = (o.material.name || '') + ' ' + (o.material.map && o.material.map.name || '');
          if (/PinsAlley/i.test(nm)) { o.material.map = null; o.material.color.set(0x1b2233); o.material.roughness = 0.85; o.material.metalness = 0.0; o.material.needsUpdate = true; }
        }
      }
    });
    this.scene.add(this.alley);
    // ---- lighting (warm arcade glow)
    this.scene.add(new THREE.HemisphereLight(0xfff1dc, 0x2a2320, 0.7));
    const lights = [
      [0, 2.35, -2.5 * ZS, 0xffe2b8, 26], [0, 2.35, -8.0 * ZS, 0xffe2b8, 30], [0, 2.3, -12.6 * ZS, 0xfff0d0, 26],
      [-4.5, 2.3, -6 * ZS, 0xffd7a8, 16], [4.5, 2.3, -6 * ZS, 0xffd7a8, 16],
    ];
    for (const [x, y, z, c, i] of lights) { const l = new THREE.PointLight(c, i, 18, 1.8); l.position.set(x, y, z); this.scene.add(l); }
    // accent neon
    const neonBlue = new THREE.PointLight(0x4aa8ff, 12, 9, 1.8); neonBlue.position.set(-1.2, 1.6, LANE.pitStart + 0.9); this.scene.add(neonBlue);
    const neonPink = new THREE.PointLight(0xffb066, 10, 9, 1.8); neonPink.position.set(1.4, 1.6, LANE.pitStart + 1.2); this.scene.add(neonPink);
    // pin-deck shadow light
    this.deckSpot = new THREE.SpotLight(0xfff2dd, 30, 7, 0.75, 0.5, 1.6);
    this.deckSpot.position.set(0, 2.1, LANE.headPinZ + 1.2); this.deckSpot.target.position.set(0, 0, LANE.headPinZ - 0.35);
    this.deckSpot.castShadow = true; this.deckSpot.shadow.mapSize.set(1024, 1024); this.deckSpot.shadow.camera.near = 0.3; this.deckSpot.shadow.camera.far = 5; this.deckSpot.shadow.bias = -0.0008;
    this.scene.add(this.deckSpot, this.deckSpot.target);
    // soft warm wash in front of the monitor so the bezel & masking panel read on every device
    const monLight = new THREE.PointLight(0xffe6c4, 5.5, 6, 1.6); monLight.position.set(0, MON.y + 0.2, MON.z + 1.5); this.scene.add(monLight);

    this._buildLane();
    this._buildMasking();
    this._buildPinsetter();
    this._buildPins();
    this._buildBall(ballGltf);
    this.ready = true;
  }

  /* ------------------------- procedural detailed lane ------------------------- */
  _buildLane() {
    const tex = this.app.textures;
    const g = this.laneGroup = new THREE.Group(); this.scene.add(g);
    // maple lane surface: real CC0 wood floor texture, boards running along the lane
    const laneMap = tex.floor.clone(); laneMap.needsUpdate = true; laneMap.wrapS = laneMap.wrapT = THREE.RepeatWrapping;
    laneMap.center.set(0.5, 0.5); laneMap.rotation = Math.PI / 2; laneMap.repeat.set(1.6, 9);
    const laneN = tex.floorN.clone(); laneN.needsUpdate = true; laneN.wrapS = laneN.wrapT = THREE.RepeatWrapping;
    laneN.center.set(0.5, 0.5); laneN.rotation = Math.PI / 2; laneN.repeat.set(1.6, 9);
    const laneMat = new THREE.MeshStandardMaterial({ map: laneMap, normalMap: laneN, color: 0xe8cfae, roughness: 0.22, metalness: 0.0, normalScale: new THREE.Vector2(0.6, 0.6), envMapIntensity: 0.9 });
    const laneLen = LANE.length, laneW = LANE.width;
    const lane = new THREE.Mesh(new THREE.BoxGeometry(laneW, 0.04, laneLen), laneMat);
    lane.position.set(0, -0.02, -laneLen / 2); lane.receiveShadow = true; g.add(lane);
    // decals: foul line, arrows, dots, range finders (one crisp canvas drawn across lane, 0..-6.2 m)
    const decalTex = canvasTex(512, 2048, (ctx, W, H) => {
      ctx.clearRect(0, 0, W, H);
      const zToY = (z) => (z / -6.2) * H; // z=0 → 0 ; z=-6.2 → bottom
      // foul line at z = -0.02
      ctx.fillStyle = '#b8321f'; ctx.fillRect(0, zToY(-0.02) - 5, W, 10);
      // dots row at z=-1.83 (6 ft): 7 dots
      const xToU = (x) => ((x + laneW / 2) / laneW) * W;
      ctx.fillStyle = 'rgba(60,30,10,0.85)';
      for (const x of [-0.38, -0.25, -0.13, 0, 0.13, 0.25, 0.38]) { ctx.beginPath(); ctx.arc(xToU(x), zToY(-1.85), 7, 0, Math.PI * 2); ctx.fill(); }
      // arrows at z=-4.6 (15 ft): 7 arrows
      for (const x of [-0.46, -0.31, -0.155, 0, 0.155, 0.31, 0.46]) {
        const cx = xToU(x), cy = zToY(-4.6);
        ctx.beginPath(); ctx.moveTo(cx, cy - 34); ctx.lineTo(cx + 15, cy + 22); ctx.lineTo(cx - 15, cy + 22); ctx.closePath(); ctx.fill();
      }
      // approach dots at z = +1.2 (behind foul line) — drawn on approach instead
    });
    decalTex.anisotropy = 8;
    const decal = new THREE.Mesh(new THREE.PlaneGeometry(laneW, 6.2), new THREE.MeshBasicMaterial({ map: decalTex, transparent: true, depthWrite: false, opacity: 0.62, color: 0x7a5a3a }));
    decal.rotation.x = -Math.PI / 2; decal.position.set(0, 0.0015, -3.1); decal.renderOrder = 2; g.add(decal);
    // oil sheen gradient (glossy front, drier back) — subtle transparent overlay
    const sheen = new THREE.Mesh(new THREE.PlaneGeometry(laneW, laneLen), new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.035, roughness: 0.02, metalness: 0.0, envMapIntensity: 2.2, depthWrite: false }));
    sheen.rotation.x = -Math.PI / 2; sheen.position.set(0, 0.001, -laneLen / 2); g.add(sheen);

    // v1.1: gutters·kickbacks·casing — dark walnut / brushed metal / dark rubber (real PBR maps) so the
    // procedural lane melts into the photoreal alley GLB instead of reading as flat orange/grey boxes.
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
      // rubber gutter channel + slim brushed-metal inner lip
      const gut = new THREE.Mesh(new THREE.BoxGeometry(LANE.gutterW, 0.03, glen), rubberMat);
      gut.position.set(sx * (LANE.halfWidth + LANE.gutterW / 2), -D - 0.015, gz); g.add(gut);
      const lip = new THREE.Mesh(new THREE.BoxGeometry(0.014, D + 0.014, glen), metalMat);
      lip.position.set(sx * (LANE.halfWidth + 0.007), -D / 2 - 0.007, gz); g.add(lip);
      // kickback wall: brushed metal, dark walnut cap, recessed warm LED line
      const kb = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.30, glen), metalMat);
      kb.position.set(sx * (LANE.halfWidth + LANE.gutterW + 0.025), 0.02, gz); g.add(kb);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.024, glen), casingDark);
      cap.position.set(sx * (LANE.halfWidth + LANE.gutterW + 0.025), 0.182, gz); g.add(cap);
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.010, 0.008, glen - 0.3), ledMat);
      led.position.set(sx * (LANE.halfWidth + LANE.gutterW + 0.025 - 0.02), 0.166, gz); g.add(led);
    }
    // walnut casing down to the alley floor
    const casing = new THREE.Mesh(new THREE.BoxGeometry(laneW + LANE.gutterW * 2 + 0.10, 0.44, glen), casingMat);
    casing.position.set(0, -0.26, gz); g.add(casing);
    // vertical walnut fascia in front of the approach (under the foul-line edge)
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(laneW + LANE.gutterW * 2 + 0.14, 0.30, 0.05), casingDark);
    fascia.position.set(0, -0.18, 2.56); g.add(fascia);
    // approach strip (z 0 .. 2.55) with wood texture
    const appMap = laneMap.clone(); appMap.needsUpdate = true; appMap.repeat.set(1.6, 1.5);
    const appMat = new THREE.MeshStandardMaterial({ map: appMap, normalMap: laneN, color: 0xffe4bd, roughness: 0.2, envMapIntensity: 1.0 });
    const app = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.04, 2.55), appMat);
    app.position.set(0, -0.02, 1.275); app.receiveShadow = true; g.add(app);
    const appCase = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.44, 2.55), casingMat);
    appCase.position.set(0, -0.26, 1.275); g.add(appCase);
    const appDecal = canvasTex(512, 256, (ctx, W, H) => {
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = 'rgba(60,30,10,0.85)';
      for (const x of [-0.38, -0.25, -0.13, 0, 0.13, 0.25, 0.38]) { ctx.beginPath(); ctx.arc(((x + 1) / 2) * W, 26, 7, 0, Math.PI * 2); ctx.fill(); }
    });
    const appDec = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 1.0), new THREE.MeshBasicMaterial({ map: appDecal, transparent: true, depthWrite: false }));
    appDec.rotation.x = -Math.PI / 2; appDec.position.set(0, 0.0015, 2.05); g.add(appDec);
    // pit: dark curtain + pit floor behind the pin deck
    const pit = new THREE.Mesh(new THREE.BoxGeometry(laneW + 0.5, 0.04, 1.0), new THREE.MeshStandardMaterial({ color: 0x040507, roughness: 0.95 }));
    pit.position.set(0, -0.07, LANE.pitStart - 0.35); g.add(pit);
    const curtainMat = new THREE.MeshStandardMaterial({ color: 0x0a0c10, roughness: 0.92, metalness: 0.0 });
    const pitBack = new THREE.Mesh(new THREE.BoxGeometry(laneW + 0.9, 0.78, 0.04), curtainMat);
    pitBack.position.set(0, 0.32, LANE.pitEnd - 0.02); g.add(pitBack);
    for (const sx of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.78, 1.2), curtainMat);
      side.position.set(sx * (laneW / 2 + 0.22), 0.32, LANE.pitStart - 0.45); g.add(side);
    }
    // pin deck side boards (dark walnut) beside the pins
    for (const sx of [-1, 1]) {
      const sb = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.42, 1.15), casingDark);
      sb.position.set(sx * (LANE.halfWidth + LANE.gutterW + 0.02), 0.05, LANE.headPinZ - 0.45); g.add(sb);
    }
  }

  _buildMasking() {
    // v1.1: real-alley masking panel — dark walnut + charcoal, warm indirect LED, minimal LANE 01 sign
    // (the old yellow/black hazard stripes are gone) and the big 3D overhead monitor that the camera flies to.
    const tex = this.app.textures;
    const panelM = (() => {
      const m = tex.wood.clone(); m.needsUpdate = true; m.wrapS = m.wrapT = THREE.RepeatWrapping; m.repeat.set(3, 1.4);
      const n = tex.woodN.clone(); n.needsUpdate = true; n.wrapS = n.wrapT = THREE.RepeatWrapping; n.repeat.set(3, 1.4);
      return new THREE.MeshStandardMaterial({ map: m, normalMap: n, normalScale: new THREE.Vector2(0.6, 0.6), color: 0x2a1f18, roughness: 0.5, metalness: 0.05, envMapIntensity: 0.5 });
    })();
    const charcoal = new THREE.MeshStandardMaterial({ color: 0x111418, roughness: 0.5, metalness: 0.3, envMapIntensity: 0.6 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xd4a259, roughness: 0.32, metalness: 0.9, envMapIntensity: 1.2 });
    const panelW = 3.30, panelH = 1.86, panelY = 1.50, panelZ = LANE.pitStart - 0.03;
    const panel = new THREE.Mesh(new THREE.BoxGeometry(panelW, panelH, 0.10), panelM);
    panel.position.set(0, panelY, panelZ); this.scene.add(panel);
    const band = new THREE.Mesh(new THREE.BoxGeometry(panelW, 0.14, 0.12), charcoal);
    band.position.set(0, panelY + panelH / 2 - 0.07, panelZ + 0.01); this.scene.add(band);
    const inlay = new THREE.Mesh(new THREE.BoxGeometry(panelW, 0.012, 0.125), brassMat);
    inlay.position.set(0, panelY + panelH / 2 - 0.15, panelZ + 0.01); this.scene.add(inlay);
    // warm indirect LED under the panel edge
    const led = new THREE.Mesh(new THREE.BoxGeometry(panelW - 0.16, 0.026, 0.026), new THREE.MeshBasicMaterial({ color: 0xffd8a0 }));
    led.position.set(0, panelY - panelH / 2 + 0.015, panelZ + 0.07); this.scene.add(led);
    // minimal lane sign
    const signTex = canvasTex(512, 128, (ctx, W, H) => {
      ctx.fillStyle = '#0d0f12'; ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(212,162,89,0.8)'; ctx.lineWidth = 2; ctx.strokeRect(5, 5, W - 10, H - 10);
      ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      ctx.fillStyle = '#f3f1eb'; ctx.font = '700 58px "Arial Narrow", "Helvetica Neue", Arial, sans-serif'; ctx.fillText('LANE', 30, H / 2 + 2);
      ctx.fillStyle = '#d4a259'; ctx.fillText('01', 182, H / 2 + 2);
      ctx.fillStyle = 'rgba(243,241,235,0.55)'; ctx.font = '600 24px "Arial Narrow", Arial, sans-serif'; ctx.textAlign = 'right';
      ctx.fillText('CUE & LANE', W - 26, H / 2 + 3);
    });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.02, 0.255), new THREE.MeshBasicMaterial({ map: signTex }));
    sign.position.set(-1.02, panelY + 0.60, panelZ + 0.062); this.scene.add(sign);
    // ---- 3D overhead monitor (1280×720 canvas, crisp on iPad/phone) ----
    this.monCanvas = document.createElement('canvas'); this.monCanvas.width = 1280; this.monCanvas.height = 720;
    this.monCtx = this.monCanvas.getContext('2d');
    this.monTex = new THREE.CanvasTexture(this.monCanvas); this.monTex.colorSpace = THREE.SRGBColorSpace;
    this.monTex.anisotropy = 8; this.monTex.generateMipmaps = false; this.monTex.minFilter = THREE.LinearFilter;
    const mon = new THREE.Mesh(new THREE.PlaneGeometry(MON.w, MON.h), new THREE.MeshBasicMaterial({ map: this.monTex, toneMapped: false }));
    mon.position.set(0, MON.y, MON.z); this.scene.add(mon);
    // CRT housing behind + raised bezel bars around the glass + brass trim
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(MON.w + 0.16, MON.h + 0.16, 0.12), charcoal);
    bezel.position.set(0, MON.y, MON.z - 0.07); this.scene.add(bezel);
    const bezelMat = new THREE.MeshStandardMaterial({ color: 0x1b1f24, roughness: 0.36, metalness: 0.72, envMapIntensity: 1.0 });
    const barT = new THREE.Mesh(new THREE.BoxGeometry(MON.w + 0.20, 0.06, 0.08), bezelMat); barT.position.set(0, MON.y + MON.h / 2 + 0.05, MON.z - 0.004); this.scene.add(barT);
    const barB = new THREE.Mesh(new THREE.BoxGeometry(MON.w + 0.20, 0.09, 0.09), bezelMat); barB.position.set(0, MON.y - MON.h / 2 - 0.062, MON.z - 0.004); this.scene.add(barB);
    for (const sx of [-1, 1]) {
      const barS = new THREE.Mesh(new THREE.BoxGeometry(0.07, MON.h + 0.12, 0.08), bezelMat);
      barS.position.set(sx * (MON.w / 2 + 0.062), MON.y, MON.z - 0.004); this.scene.add(barS);
    }
    const trim = new THREE.Mesh(new THREE.BoxGeometry(MON.w + 0.10, 0.012, 0.02), brassMat);
    trim.position.set(0, MON.y - MON.h / 2 - 0.108, MON.z + 0.02); this.scene.add(trim);
    this.monitorMesh = mon;
  }

  _buildPinsetter() {
    const metal = new THREE.MeshStandardMaterial({ color: 0x8a9099, roughness: 0.35, metalness: 0.85 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xd4a259, roughness: 0.4, metalness: 0.5 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x15181c, roughness: 0.55, metalness: 0.3 });
    // sweep bar (rake)
    const sw = new THREE.Group();
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.085, 0.05), brass); bar.position.y = 0; sw.add(bar);
    const pad = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.16, 0.02), dark); pad.position.set(0, -0.09, 0.02); sw.add(pad);
    for (const sx of [-1, 1]) { const arm = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 1.5), metal); arm.position.set(sx * 0.5, 0, -0.75); sw.add(arm); }
    sw.position.set(0, 1.25, DECK.sweepInZ); sw.visible = false; sw.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    this.scene.add(sw); this.sweep = sw;
    // rack/resetter plate with 10 cups
    const rk = new THREE.Group();
    const plate = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.05, 0.9), metal); rk.add(plate);
    const spots = pinSpots();
    for (const s of spots) { const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 0.1, 14), metal); cup.position.set(s.x, -0.06, s.z - DECK.rackZ); rk.add(cup); }
    rk.position.set(0, 1.25, DECK.rackZ); rk.visible = false; rk.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    this.scene.add(rk); this.rackPlate = rk;
  }

  _buildPins() {
    const prof = pinLatheProfile().map(([r, y]) => new THREE.Vector2(r, y));
    const geo = new THREE.LatheGeometry(prof, 40);
    geo.computeVertexNormals();
    const tex = canvasTex(256, 256, (ctx, W, H) => {
      ctx.fillStyle = '#f8f5ee'; ctx.fillRect(0, 0, W, H);
      // vertical gradient shading bands (lathe v runs along height)
      const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#fffdf7'); g.addColorStop(0.5, '#f3efe4'); g.addColorStop(1, '#ddd6c6');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      // red neck stripes: v in lathe corresponds to point index; profile y: stripes at y=0.276 & 0.298 → v ≈ those
      ctx.fillStyle = '#d92b20';
      ctx.fillRect(0, H * (1 - 0.276 / 0.381) - 5, W, 10);
      ctx.fillRect(0, H * (1 - 0.298 / 0.381) - 5, W, 10);
    });
    const mat = new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.22, metalness: 0.0, clearcoat: 0.85, clearcoatRoughness: 0.12, envMapIntensity: 0.9 });
    for (let id = 1; id <= 10; id++) {
      const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true;
      const wrap = new THREE.Group(); wrap.add(m); wrap.visible = false; this.scene.add(wrap);
      this.pinMeshes[id] = { wrap, mesh: m };
    }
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
    const mat = src.material.clone();
    mat.envMapIntensity = 1.4; mat.roughness = 0.12; mat.metalness = 0.15;
    if ('clearcoat' in mat) { mat.clearcoat = 1.0; mat.clearcoatRoughness = 0.05; }
    this.ballGroup = new THREE.Group();
    const mesh = new THREE.Mesh(geo, mat); mesh.scale.setScalar(BALL_R / radius);
    mesh.castShadow = true; mesh.receiveShadow = true;
    this.ballGroup.add(mesh); this.ballGroup.visible = false;
    this.scene.add(this.ballGroup);
    this.ballMesh = mesh;
  }

  /* ------------------------- lifecycle ------------------------- */
  /** v1.1: 3D home — the real multi-lane alley, racked pins and marble ball, breathing camera. */
  enterHome() {
    this.multi = null; this.pendingResult = null;
    this.rules = null; this.state = 'home'; this.homeT = 0;
    this.pinsetter = null; this.ballReturn = null;
    const spots = pinSpots(); const hm = {}; for (const s of spots) hm[s.id] = s;
    for (let id = 1; id <= 10; id++) {
      const pm = this.pinMeshes[id];
      pm.wrap.visible = true; pm.wrap.position.set(hm[id].x, 0, hm[id].z);
      pm.wrap.quaternion.identity(); pm.wrap.scale.setScalar(1);
    }
    if (this.sweep) this.sweep.visible = false;
    if (this.rackPlate) this.rackPlate.visible = false;
    this.ballGroup.visible = true;
    this.ballMesh.position.set(0.15, BALL_R + 0.001, 0.95);
    this.ballMesh.quaternion.setFromEuler(new THREE.Euler(0.5, 0.9, 0.2));
    this.camState = 'home';
    this._drawMonitor(false);
  }

  _updateHomeCamera() {
    const cam = this.camera; const t = this.homeT;
    const w = this.app.width || innerWidth, h = this.app.height || innerHeight;
    const portrait = w < h;
    const fov = portrait ? 52 : 36;
    if (Math.abs(cam.fov - fov) > 0.05) { cam.fov = fov; cam.updateProjectionMatrix(); }
    const sway = Math.sin(t * 0.11);
    const breathe = Math.sin(t * 0.07);
    const pos = new THREE.Vector3(sway * (portrait ? 0.32 : 0.60), 1.16 + Math.sin(t * 0.09) * 0.08, 2.60 + breathe * 0.40);
    const subj = new THREE.Vector3(sway * 0.36, 0.17, -12.6);
    const dir = subj.clone().sub(pos).normalize();
    const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
    const shift = portrait ? 0 : 0.62;
    const tgt = subj.clone().addScaledVector(right, -shift);
    cam.position.copy(pos); cam.lookAt(tgt);
  }

  start(mode, opts = {}) {
    this.mode = mode; // classic | spare
    this.opts = opts;
    this.rules = new BowlingRules(mode, opts);
    this.multi = opts.multi ? { slot: opts.slot | 0, names: (opts.names || []).slice() } : null;
    this.pendingResult = null; this.shotSeq = 0;
    if (!this.physics) this.physics = new BowlingPhysics(this.RAPIER);
    this.physics.clearBall();
    this.aim = { x: 0.0, power: 0.78, angle: 0, spin: 0.2 };
    this.timeScale = 1; this.slowmoT = 0; this.slowmoDone = false;
    this.pinsetter = null; this.ballReturn = null;
    this.camState = 'aim'; this.camFov = 34;
    this.camView.pos.set(this.aim.x * 0.4, 1.3, 2.75); this.camView.tgt.set(0, 0.05, -3.6);
    this.state = 'aim';
    this.aiPending = false;
    this.zoom = null; this.pendingResult = null; this._showOn = false;
    this._beginBall(true);
  }

  stop() {
    this.app.audio.stopLoop('bowl_roll_loop'); this.app.audio.stopLoop('bowl_machine_loop');
    if (this.physics) this.physics.clearBall();
    this.state = 'idle';
    this.zoom = null;
  }

  _standingNow() {
    return this.rules.standingPins();
  }

  _beginBall(first = false) {
    const standing = this.rules.standingPins();
    this.physics.resetPinBodies(standing);
    this.physics.clearBall();
    for (let id = 1; id <= 10; id++) {
      const on = standing.includes(id);
      this.pinMeshes[id].wrap.visible = on;
      this.pinMeshes[id].wrap.position.set(0, 0, 0);
      this.pinMeshes[id].wrap.quaternion.identity();
      this.pinMeshes[id].wrap.scale.setScalar(1);
    }
    // spawn animation: pins drop in with rack plate
    this.pinsetter = { kind: 'rack-in', t: 0, dur: 0.75, onDone: () => { this.pinsetter = null; this._afterRackIn(); } };
    this.rackPlate.visible = true;
    this.state = 'pinsetter';
    this._syncPinsFromPhysics();
    this._updateHud();
    this._drawMonitor();
    this._drawCRT();
    this.app.audio.play('bowl_sweep', { volume: 0.45 });
    this.app.audio.startLoop('bowl_machine_loop', { gain: 0.16, rate: 1 });
    // ball appears via return rail
    this.ballReturn = { t: 0, dur: 0.9 };
    this.ballGroup.visible = true;
  }

  _afterRackIn() {
    this.app.audio.stopLoop('bowl_machine_loop');
    if (this.state !== 'pinsetter') return;   // a roll that started meanwhile must not be clobbered
    this._startAIM();
  }

  _startAIM() {
    this.state = 'aim'; this.aimTime = 0;
    this.camState = 'aim';
    this._updateHud();
    if (this.rules.isAI()) { this.aiPending = true; this.aiTimer = 0.9 + Math.random() * 0.5; }
  }

  _updateHud() {
    const r = this.rules; if (!r) return;
    const hud = {
      mode: this.mode, state: this.state,
      x: this.aim.x, power: this.aim.power, angle: this.aim.angle, spin: this.aim.spin,
      playerName: r.playerName(), isAI: r.isAI(), frame: r.frame, ball: r.ballInFrame,
      stage: r.stage, stageName: this.mode === 'spare' ? SPARE_STAGES[Math.min(4, r.stage)].name : '',
      message: this.hudMessage || '',
      game: (r.gameIndex | 0) + 1, games: r.games || 1,
      players: r.players, turn: r.turn, names: r.names || null,
      myTurn: this._myTurn(), canThrow: this._canThrow(),
      totals: this.mode === 'classic' ? r.totals() : [],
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
    return {
      mode: 'classic', players: Array.from({ length: np }, (_, i) => r.playerName(i)), rolls: r.rolls, frameScores: fs,
      totals: r.gameTotals ? r.gameTotals() : r.totals(),
      grandTotals: r.totals(), game: (r.gameIndex | 0) + 1, games: r.games || 1,
      frame: r.frame, turnPlayer: r.turn, turn: r.turn, turnName: r.playerName(), message: this.hudMessage || '', done: r.done,
    };
  }

  /** The 3D overhead monitor: live CRT scoreboard + the gag show animation drawn onto the same glass. */
  _drawMonitor(show = false) {
    if (!this.monCanvas || !this.monCtx) return;
    const ctx = this.monCtx, W = this.monCanvas.width, H = this.monCanvas.height;
    if (!this.rules) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#04100b'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#0c3527'; ctx.fillRect(14, 14, W - 28, H - 28);
      ctx.fillStyle = '#bfeedd'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '700 118px "Arial Narrow", "Helvetica Neue", Arial, sans-serif'; ctx.fillText('CUE & LANE', W / 2, H * 0.40);
      ctx.fillStyle = '#d8a454'; ctx.font = '700 62px "Arial Narrow", "Helvetica Neue", Arial, sans-serif'; ctx.fillText('BOWLING  /  LANE 01', W / 2, H * 0.62);
      ctx.fillStyle = 'rgba(191,238,221,0.7)'; ctx.font = '600 34px "Arial Narrow", Arial, sans-serif'; ctx.fillText('TEN-PIN  ·  OPEN PLAY', W / 2, H * 0.78);
      this.monTex.needsUpdate = true; return;
    }
    ctx.setTransform(W / 660, 0, 0, H / 400, 0, 0);
    try { this.app.crt.drawScoreTo(ctx, this._crtState()); } catch (e) { /* never break the game for a draw error */ }
    if (show && this.app.crt.anim) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.app.crt.renderShowTo(ctx, W, H);
    }
    this.monTex.needsUpdate = true;
  }
  _drawCRT() { this._drawMonitor(false); }

  /* ------------------------- input: drag to move · flick up to throw ------------------------- */
  attachInput(el) {
    if (this.bound) return; this.bound = true;
    el.addEventListener('pointerdown', (e) => {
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
        // walk the ball left / right along the approach
        this.aim.x = clamp(this.aim.x + dx * 0.0017, -0.40, 0.40);
        this._updateHud();
      }
      if (p.samples.length > 14) p.samples.shift();
      p.samples.push({ x: e.clientX, y: e.clientY, t: performance.now() });
    });
    const up = (e) => {
      const p = this.pointers.get(e.pointerId); this.pointers.delete(e.pointerId);
      if (!p) return;
      const now = performance.now();
      if (p.mode === 'flick' && this._canThrow()) {
        const dur = Math.max(24, now - p.t0);
        const dyTotal = p.sy - e.clientY, dxTotal = e.clientX - p.sx;
        if (dyTotal < 36) return;                         // must be an upward flick
        const vUp = dyTotal / dur;                        // px / ms  → ball speed
        const power = clamp((vUp - 0.22) / 1.5, 0.08, 1);
        // swipe tilt = launch angle (deg)
        const angleDeg = clamp((dxTotal / Math.max(1, dyTotal)) * 7.5, -3.5, 3.5);
        // curve = horizontal speed late in the swipe minus early → hook
        const s = p.samples || [];
        let curve = 0;
        if (s.length >= 4) {
          const mid = Math.floor(s.length / 2);
          const v1 = (s[mid].x - s[0].x) / Math.max(8, s[mid].t - s[0].t);
          const v2 = (s[s.length - 1].x - s[mid].x) / Math.max(8, s[s.length - 1].t - s[mid].t);
          curve = v2 - v1;
        }
        const spin = clamp(-curve * 4.5, -0.9, 0.9);      // bending right at the end → right hook (−spin)
        this._doThrow({ x: this.aim.x, speed: 4.6 + power * 4.4, angleDeg, spin });
      }
    };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  }

  uiSetAim(delta) { if (!this._myTurn()) return; Object.assign(this.aim, delta); this._updateHud(); }
  uiThrow() { if (!this._canThrow()) return; this._doThrow({ x: this.aim.x, speed: 4.6 + this.aim.power * 4.4, angleDeg: 0, spin: this.aim.spin }); }
  /** Timing-gauge throw: power/spin locked by the player's taps (no sliders). */
  uiThrowGauge(power, spin) {
    if (!this._canThrow()) return;
    const p = clamp(power, 0.05, 1);
    this.aim.power = p; this.aim.spin = clamp(spin, -0.9, 0.9); this.aim.angle = 0;
    this._updateHud();
    this._doThrow({ x: this.aim.x, speed: 4.6 + p * 4.4, angleDeg: 0, spin: this.aim.spin });
  }

  /* ------------------------- throw & roll ------------------------- */
  _doThrow(shot, remote = false) {
    this.state = 'rolling';
    this.rollTime = 0; this.settleT = 0; this.pinsHitThisRoll = 0;
    this.deckTime = 0; this._stillT = 0; this._soundCount = 0; this._lastGutter = 0;
    this.slowmoDone = false; this.timeScale = 1; this.slowmoT = 0;
    this.zoom = null;
    this.rollShot = shot;
    this.physics.launchBall(shot);
    this.camState = 'follow';
    this.ballReturn = null;
    this.app.audio.play('pool_cue', { volume: 0.30, rate: 1.15 });
    this.app.audio.startLoop('bowl_roll_loop', { gain: 0.30, rate: 0.8, wanted: true });
    if (!remote && this.multi) {
      this.shotSeq = (this.rules.rollCount ? this.rules.rollCount() : 0) + 1;
      this.onShot && this.onShot({ seq: this.shotSeq, by: this.multi.slot, x: shot.x, speed: shot.speed, angleDeg: shot.angleDeg, spin: shot.spin });
    }
    this._updateHud();
  }

  _scheduleAI() {
    const r = this.rules;
    const level = r.aiLevel;
    const noise = level === 'easy' ? 1 : level === 'medium' ? 0.45 : 0.16;
    const standing = r.standingPins();
    const n = standing.length;
    let shot;
    if (n === 10 || (this.mode === 'classic' && this.rules.ballInFrame === 0 && n === 10)) {
      // strike ball: pocket hit (right of head pin, slight entry angle, hook)
      const base = { x: 0.105, speed: 8.05, angleDeg: 0, spin: 0.30 };
      shot = {
        x: clamp(base.x + (Math.random() * 2 - 1) * 0.035 * noise, -0.30, 0.30),
        speed: base.speed + (Math.random() * 2 - 1) * 0.20 * noise,
        angleDeg: base.angleDeg + (Math.random() * 2 - 1) * 0.35 * noise,
        spin: clamp(base.spin + (Math.random() * 2 - 1) * 0.10 * noise, -0.9, 0.9),
      };
    } else {
      const cx = standing.reduce((s, id) => s + pinX(id), 0) / Math.max(1, n);
      const zToPins = 18.288;
      const x0 = clamp(cx + (Math.random() * 2 - 1) * 0.04 * noise, -0.36, 0.36);
      const ang = Math.atan2(cx - x0, zToPins) * 180 / Math.PI + (Math.random() * 2 - 1) * 0.35 * noise;
      shot = { x: x0, speed: 7.7 + (Math.random() * 2 - 1) * 0.2 * noise, angleDeg: ang, spin: 0 };
    }
    this.aim.x = shot.x; this.aim.angle = shot.angleDeg; this.aim.power = clamp((shot.speed - 4.6) / 4.4, 0.05, 1); this.aim.spin = shot.spin;
    this._updateHud();
    this._doThrow(shot);
  }

  /** Replay another client's throw (online room). */
  applyRemoteShot(p) {
    if (!p) return;
    this.shotSeq = p.seq;
    this.aim.x = p.x; this.aim.power = clamp((p.speed - 4.6) / 4.4, 0.05, 1); this.aim.angle = p.angleDeg; this.aim.spin = p.spin;
    this._updateHud();
    this._doThrow({ x: p.x, speed: p.speed, angleDeg: p.angleDeg, spin: p.spin }, true);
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
    if (this.state === 'home') { this.homeT += dt; this._updateHomeCamera(); return; }
    dt = Math.min(dt, 0.05);
    this.aimTime += dt;
    if (this.pinsetter) this._updatePinsetter(dt);
    if (this.ballReturn) this._updateBallReturn(dt);
    if (this.aiPending && this.state === 'aim' && !this.pinsetter) {
      this.aiTimer -= dt;
      if (this.aiTimer <= 0) { this.aiPending = false; this._scheduleAI(); }
    }
    if (this.slowmoT > 0) { this.slowmoT -= dt; this.timeScale = this.slowmoT > 0 ? 0.45 : 1; } else this.timeScale = 1;
    if (this.state === 'rolling' || this.state === 'impact') {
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
      if (!bs.inPit && !bs.inGutter) this.app.audio.updateLoop('bowl_roll_loop', { gain: clamp(0.06 + bs.speed / 20, 0.05, 0.5), rate: clamp(0.6 + bs.speed / 13, 0.55, 1.55) });
      else this.app.audio.updateLoop('bowl_roll_loop', { gain: 0.04, rate: 0.6 });
      if (this.camState === 'follow' && bs.z < LANE.headPinZ + 1.6) this.camState = 'impact';
      // ---- v1.1 soft-lock fix: layered settle detection + hard timeout ----
      if (bs.z < LANE.headPinZ + 2.2 || bs.inPit || bs.inGutter) this.deckTime += dt; else this.deckTime = 0;
      let motion = 0;
      try {
        if (this.physics.ball) { const v = this.physics.ball.body.linvel(); motion = Math.max(motion, Math.hypot(v.x, v.y, v.z)); }
        for (const p of this.physics.pins) { if (p.removed) continue; const v = p.body.linvel(); motion = Math.max(motion, Math.hypot(v.x, v.y, v.z) * 3); }
      } catch (_) { motion = 0; }
      if (motion < 0.12) this._stillT += dt; else this._stillT = 0;
      let settled = true;
      try { settled = this.physics.isSettled(); } catch (_) { settled = true; }
      const calm = settled || this._stillT > 0.7;     // jitter watchdog
      if (this.rollTime > 1.1 && calm && (bs.inPit || bs.inGutter || bs.z < LANE.headPinZ + 0.2 || bs.speed < 0.4)) this.settleT += dt; else this.settleT = 0;
      if (this.settleT > 0.7) this._finishRoll();
      else if (this.deckTime > 4.2 || this.rollTime > 8.0) this._finishRoll(true);   // guaranteed settlement
    }
    if (!this.pinsetter) this._syncPinsFromPhysics();
    if (this.state === 'aim' && !this.ballReturn && this.ballGroup.visible) {
      this.ballMesh.position.set(this.aim.x, BALL_R + 0.001, 0.06);
      this.ballMesh.quaternion.identity();
    }
    // monitor glass: show the gag animation while it runs, then restore the scoreboard
    const showOn = !!(this.app.crt && this.app.crt.anim);
    if (showOn) { this._drawMonitor(true); this._showOn = true; }
    else if (this._showOn) { this._showOn = false; this._drawMonitor(false); }
    this._updateCamera(dt);
  }

  _handleEvents(dt) {
    const a = this.app.audio; const ev = this.physics.contactEvents; if (!ev) return;
    for (const e of ev) {
      if (e.type === 'pinHit') {
        this.pinsHitThisRoll++;
        const now = performance.now();
        if (!this.slowmoDone && e.speed > 2.2) { this.slowmoDone = true; this.slowmoT = 0.7; this.camState = 'impact'; }
        if (now - this.lastPinSoundT > 38) {
          this.lastPinSoundT = now;
          const v = clamp(e.speed / 9, 0.25, 1);
          if (this.pinsHitThisRoll <= 2) a.play('bowl_pin_hit', { volume: 0.55 + v * 0.45, rate: clamp(0.9 + Math.random() * 0.2, 0.9, 1.2) });
          else a.play('bowl_pin_knock', { volume: 0.35 + v * 0.35, rate: 0.95 + Math.random() * 0.25 });
          if (this.pinsHitThisRoll === 3) a.play('bowl_pins_fx', { volume: 0.7 });
          this._soundCount = (this._soundCount || 0) + 1;
        }
      } else if (e.type === 'gutter' && e.speed > 0.4) {
        const now = performance.now();
        if (now - (this._lastGutter || 0) > 600) { this._lastGutter = now; a.play('bowl_gutter', { volume: 0.7 }); }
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
    const L = LANE;
    if (!this.physics) return;
    for (const ps of this.physics.pinStates()) {
      const pm = this.pinMeshes[ps.id]; if (!pm) continue;
      if (ps.removed) { pm.wrap.visible = false; continue; }
      const inPit = ps.z < L.pitStart - 0.02 || ps.y < -0.18;
      if (inPit) { pm.wrap.visible = false; continue; }
      if (!this.pinsetter || this.pinsetter.kind !== 'rack-in') pm.wrap.visible = true;
      pm.wrap.position.set(ps.x, ps.y, ps.z);
      pm.wrap.quaternion.set(ps.qx, ps.qy, ps.qz, ps.qw);
    }
  }

  _syncBallFromPhysics(dt) {
    const b = this.physics.ball;
    if (!this.ballGroup.visible) return;
    if (!b) return;
    const t = b.body.translation(), r = b.body.rotation();
    const inPit = this.physics.ballState.inPit || t.z < LANE.pitStart - 0.05;
    if (inPit) { this.ballGroup.visible = false; return; }
    this.ballGroup.visible = true;
    this.ballMesh.position.set(t.x, t.y, t.z);
    this.ballMesh.quaternion.set(r.x, r.y, r.z, r.w);
  }

  _finishRoll(force = false) {
    if (this.state !== 'rolling' && this.state !== 'impact') return;
    const a = this.app.audio;
    try { a.stopLoop('bowl_roll_loop'); } catch (_) {}
    let fallen = [], standingAfter = [];
    try {
      const standingBefore = this.rules.standingPins();
      fallen = this.physics.fallenPinIds();
      standingAfter = standingBefore.filter((id) => !fallen.includes(id));
    } catch (e) { console.error('[bowling] settle read failed', e); }
    const pinsDown = fallen.length;
    try {
      if (this.multi) {
        if (this._myTurn()) {
          const out = this.rules.recordRoll(pinsDown, { standingAfter });
          const kind = this._pickShowKind(out, pinsDown, standingAfter);
          const res = {
            seq: this.shotSeq, pins: pinsDown, fallen, standing: standingAfter, kind,
            out: { strike: !!out.strike, spare: !!out.spare, gutter: !!out.gutter, frameOver: !!out.frameOver, gameOver: !!out.gameOver, gameEnd: !!out.gameEnd, message: out.message || '' },
            rules: this.rules.serialize(),
          };
          this.onShotEnd && this.onShotEnd(res);
          this._presentOutcome(out, fallen, standingAfter, kind);
        } else {
          this.state = 'await';
          if (this.pendingResult) { const pr = this.pendingResult; this.pendingResult = null; this._applyRemoteResult(pr); }
        }
        return;
      }
      const out = this.rules.recordRoll(pinsDown, { standingAfter });
      const kind = this._pickShowKind(out, pinsDown, standingAfter);
      this._presentOutcome(out, fallen, standingAfter, kind);
    } catch (e) {
      console.error('[bowling] finish roll failed — recovering', e);
      this.state = 'aim'; this.camState = 'aim'; this.zoom = null; this.hudMessage = '';
      try { this._updateHud(); } catch (_) {}
    }
  }

  _pickShowKind(out, pinsDown, standingAfter) {
    let kind = null;
    if (out.strike) {
      const streak = this.rules.strikeStreak(this.rules.turn);
      kind = streak >= 3 ? 'turkey' : streak === 2 ? 'double' : 'strike';
    } else if (out.spare) kind = 'spare';
    else if (out.gutter) kind = 'gutter';
    else if (this.rules.mode === 'classic' && pinsDown > 0 && standingAfter.length > 0 && BowlingRules.isSplit(standingAfter)) kind = 'split';
    return kind;
  }

  _presentOutcome(out, fallen, standingAfter, kind) {
    const a = this.app.audio;
    if (out.pins === undefined) out.pins = fallen.length;
    this.lastOutcome = out;
    this.hudMessage = out.message || '';
    this._drawMonitor(false);
    let showDur = 0;
    if (kind) {
      this.app.crt.play(kind);
      showDur = this.app.crt.durationOf(kind);
      const list = CRT_SOUNDS[kind] || [];
      list.forEach((n, i) => setTimeout(() => { a.play(n, { volume: 0.85 }); if (n === 'ann_strike') a.play(kind === 'turkey' ? 'bowl_fanfare' : 'bowl_strike', { volume: 0.8 }); }, i * 350));
    } else if (out.pins > 0) {
      if (!this._soundCount) a.play('bowl_pin_hit', { volume: 0.75 });   // guarantee a pin sound whenever a pin went down
      a.play('pool_clack_med', { volume: 0.35 });
    }
    this._updateHud();
    const frameOver = !!out.frameOver;
    this.state = 'pinsetter';
    this.pinsetter = {
      kind: frameOver ? 'sweep-all' : 'sweep-fallen', t: 0, dur: frameOver ? 2.2 : 1.7,
      fallen: (fallen || []).slice(), keep: (standingAfter || []).slice(), frameOver,
      onDone: () => { this.pinsetter = null; this._afterSettle(out); },
    };
    try { this.physics.removePins(fallen || []); } catch (_) {}
    a.play('bowl_sweep', { volume: 0.55 });
    a.startLoop('bowl_machine_loop', { gain: 0.14, rate: 1, wanted: true });
    // camera flies to the real 3D overhead monitor for the score + gag show, then eases back
    this._startMonitorZoom(Math.max(1.75, showDur + 1.15));
    this._updateHud();
  }

  _startMonitorZoom(hold) {
    const cam = this.camera;
    this.camState = 'aim';   // base view to return to after the zoom
    this.zoom = { phase: 'in', t: 0, hold, fromPos: cam.position.clone(), fromTgt: this.camView.tgt.clone(), fromFov: cam.fov };
  }

  _afterSettle(out) {
    try { this.app.audio.stopLoop('bowl_machine_loop'); } catch (_) {}
    this.hudMessage = out.message || '';
    this._drawMonitor(this._showOn); this._updateHud();
    if (out.gameOver) {
      this.state = 'over';
      try {
        this.app.audio.play('ann_game_over', { volume: 0.7 });
        if (this.rules.winner === 0) this.app.audio.play('ann_victory', { volume: 0.8 });
        const t = this.rules.totals();
        let message = '';
        if (this.rules.mode === 'spare') message = `스페어 챌린지 ${t[0]}/5 성공`;
        else if (this.rules.players > 1) message = Array.from({ length: this.rules.players }, (_, i) => `${this.rules.playerName(i)} ${t[i]}`).join('   ·   ');
        else message = this.rules.games > 1 ? `${this.rules.games}게임 총점 ${t[0]}점 · 평균 ${this.rules.averages()[0]}` : `최종 점수 ${t[0]}점`;
        this.app.onGameOver && this.app.onGameOver({
          mode: this.mode, winner: this.rules.winner, message, score: t[0], totals: t,
          names: this.multi ? this.multi.names : null, games: this.rules.games,
        });
      } catch (e) { console.error('[bowling] game over handling failed', e); }
      return;
    }
    this._beginBall();
  }

  /* ------------------------- pinsetter animation ------------------------- */
  _updatePinsetter(dt) {
    const ps = this.pinsetter; ps.t += dt; const k = clamp(ps.t / ps.dur, 0, 1);
    const sw = this.sweep, rk = this.rackPlate;
    if (ps.kind === 'rack-in') {
      rk.visible = true; sw.visible = false;
      const e = easeInOut(k);
      const y = lerp(1.05, 0.44, e);
      rk.position.set(0, y, DECK.rackZ);
      const drop = lerp(0.30, 0, e);
      for (let id = 1; id <= 10; id++) { const pm = this.pinMeshes[id]; if (pm.wrap.visible) { pm.wrap.position.set(pm.wrap.position.x, drop, pm.wrap.position.z); pm.wrap.quaternion.identity(); } }
      if (k > 0.9) rk.visible = false;
      if (k >= 1) { ps.onDone(); }
      return;
    }    const sweepIn = clamp(k / 0.22, 0, 1);
    const sweepThrough = clamp((k - 0.22) / 0.33, 0, 1);
    const sweepUp = clamp((k - 0.55) / 0.25, 0, 1);
    sw.visible = true; rk.visible = false;
    const barY = lerp(1.2, 0.13, easeInOut(sweepIn)) + easeInOut(sweepUp) * 1.05;
    const barZ = lerp(DECK.sweepInZ, DECK.sweepOutZ, easeInOut(sweepThrough));
    sw.position.set(0, barY, barZ);
    if (sweepThrough > 0) {
      for (const id of ps.fallen) {
        const pm = this.pinMeshes[id]; if (!pm || !pm.wrap.visible) continue;
        pm.wrap.position.z = LANE.pitStart + 0.06 - sweepThrough * 0.55;
        pm.wrap.position.y = -sweepThrough * 0.35;
        pm.wrap.rotation.x = -sweepThrough * 1.2;
        if (sweepThrough > 0.8) pm.wrap.visible = false;
      }
    }
    if (ps.keep && ps.keep.length && k > 0.58 && k < 0.95) {
      rk.visible = true;
      const kk = (k - 0.58) / 0.37;
      const lift = Math.sin(kk * Math.PI) * 0.16;
      rk.position.set(0, 0.44 + lift, DECK.rackZ);
      for (const id of ps.keep) {
        const pm = this.pinMeshes[id];
        const pp = this.physics.pins.find((p) => p.id === id);
        if (!pm || !pp) continue;
        pm.wrap.position.set(pp.home.x, lift, pp.home.z);
        pm.wrap.quaternion.identity();
      }
    } else if (ps.keep && ps.keep.length && k >= 0.95) {
      rk.visible = false;
      for (const id of ps.keep) {
        const pm = this.pinMeshes[id]; const pp = this.physics.pins.find((p) => p.id === id);
        if (!pm || !pp) continue;
        pm.wrap.position.set(pp.home.x, 0, pp.home.z); pm.wrap.quaternion.identity();
      }
    }
    if (k > 0.86) sw.visible = false;
    if (k >= 1) ps.onDone();
  }

  _updateBallReturn(dt) {
    const br = this.ballReturn; br.t += dt; const k = clamp(br.t / br.dur, 0, 1);
    const e = easeInOut(k);
    const sx = lerp(0.55, this.aim.x, e), sz = lerp(1.55, 0.06, e);
    this.ballGroup.visible = true;
    this.ballMesh.position.set(sx, BALL_R + 0.001 + Math.sin(k * Math.PI) * 0.01, sz);
    this.ballMesh.quaternion.setFromEuler(new THREE.Euler(-k * Math.PI * 2, 0, 0));
    if (k >= 1) { this.ballReturn = null; }
  }

  /* ------------------------- camera ------------------------- */
  _updateCamera(dt) {
    const cam = this.camera;
    let goalPos, goalTgt, goalFov = 40;
    const bs = this.physics ? this.physics.ballState : { x: 0, z: 0 };
    if (this.camState === 'follow') {
      const hasBall = !!this.physics.ball;
      const z = hasBall ? Math.max(bs.z, LANE.headPinZ + 2.0) : 0; const bx = hasBall ? bs.x : 0;
      goalPos = new THREE.Vector3(bx * 0.45, 0.6, z + 2.35);
      goalTgt = new THREE.Vector3(bx * 0.5, 0.12, z - 3.2);
    } else if (this.camState === 'impact' && this.zoom) {
      goalPos = new THREE.Vector3(1.22, 0.52, DECK.camImpactZ);
      goalTgt = new THREE.Vector3(0, 0.17, DECK.camImpactTgtZ);
    } else if (this.camState === 'impact') {
      goalPos = new THREE.Vector3(1.22, 0.52, DECK.camImpactZ);
      goalTgt = new THREE.Vector3(0, 0.17, DECK.camImpactTgtZ);
    } else {
      goalPos = new THREE.Vector3(this.aim.x * 0.5, 1.3, 2.75);
      goalTgt = new THREE.Vector3(this.aim.x * 0.45, 0.05, -3.6);
    }
    const k = 1 - Math.exp(-dt * (this.camState === 'follow' ? 7.5 : 4.2));
    this.camView.pos.lerp(goalPos, k); this.camView.tgt.lerp(goalTgt, k);
    this.camFov = lerp(this.camFov, goalFov, k);
    let pos = this.camView.pos, tgt = this.camView.tgt, fov = this.camFov;
    // ---- 3D overhead monitor zoom (ease-in-out in → hold → out) ----
    const z = this.zoom;
    if (z) {
      z.t += dt;
      const inDur = 0.85, outDur = 0.85;
      const mPos = MON_CAM.pos, mTgt = MON_CAM.tgt, mFov = MON_CAM.fov;
      if (z.phase === 'in') {
        const e = easeInOut(clamp(z.t / inDur, 0, 1));
        pos = z.fromPos.clone().lerp(mPos, e); tgt = z.fromTgt.clone().lerp(mTgt, e); fov = lerp(z.fromFov, mFov, e);
        if (z.t >= inDur) { z.phase = 'hold'; z.t = 0; }
      } else if (z.phase === 'hold') {
        pos = mPos.clone(); tgt = mTgt.clone(); fov = mFov;
        if (z.t >= z.hold) { z.phase = 'out'; z.t = 0; }
      } else {
        const e = easeInOut(clamp(z.t / outDur, 0, 1));
        pos = mPos.clone().lerp(this.camView.pos, e); tgt = mTgt.clone().lerp(this.camView.tgt, e); fov = lerp(mFov, this.camFov, e);
        if (z.t >= outDur) this.zoom = null;
      }
    }
    if (Math.abs(cam.fov - fov) > 0.02) { cam.fov = fov; cam.updateProjectionMatrix(); }
    cam.position.copy(pos);
    cam.lookAt(tgt);
  }

  resize(w, h, dpr) { this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
}
