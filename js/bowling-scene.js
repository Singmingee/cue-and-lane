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
  }

  async init(RAPIER) {
    this.RAPIER = RAPIER;
    const loader = new GLTFLoader();
    const load = (u) => new Promise((res, rej) => loader.load(u, res, undefined, rej));
    const [alley, ballGltf] = await Promise.all([load('assets/models/bowling_alley.glb'), load('assets/models/bowling_ball.glb')]);
    this.scene.environment = this.app.envMap;
    this.scene.environmentIntensity = 0.45;
    this.scene.background = new THREE.Color(0x05070c);
    // ---- alley GLB
    this.alley = alley.scene;
    this.alley.position.set(AL.x, AL.y, AL.z);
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
      [0, 2.35, -2.5, 0xffe2b8, 26], [0, 2.35, -8.0, 0xffe2b8, 30], [0, 2.3, -12.6, 0xfff0d0, 26],
      [-4.5, 2.3, -6, 0xffd7a8, 16], [4.5, 2.3, -6, 0xffd7a8, 16],
    ];
    for (const [x, y, z, c, i] of lights) { const l = new THREE.PointLight(c, i, 16, 1.8); l.position.set(x, y, z); this.scene.add(l); }
    // accent neon
    const neonBlue = new THREE.PointLight(0x4aa8ff, 14, 8, 1.8); neonBlue.position.set(-1.2, 1.6, -12.8); this.scene.add(neonBlue);
    const neonPink = new THREE.PointLight(0xff5fa2, 14, 9, 1.8); neonPink.position.set(1.4, 1.6, -12.2); this.scene.add(neonPink);
    // pin-deck shadow light
    this.deckSpot = new THREE.SpotLight(0xfff2dd, 30, 6, 0.75, 0.5, 1.6);
    this.deckSpot.position.set(0, 1.9, -12.6); this.deckSpot.target.position.set(0, 0, -13.5);
    this.deckSpot.castShadow = true; this.deckSpot.shadow.mapSize.set(1024, 1024); this.deckSpot.shadow.camera.near = 0.3; this.deckSpot.shadow.camera.far = 4; this.deckSpot.shadow.bias = -0.0008;
    this.scene.add(this.deckSpot, this.deckSpot.target);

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

    // gutters + kickbacks + casing (dark wood / graphite)
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x2a2f38, roughness: 0.35, metalness: 0.55, envMapIntensity: 0.9 });
    const gutterMat = new THREE.MeshStandardMaterial({ color: 0x1b2028, roughness: 0.25, metalness: 0.7 });
    const casingMat = new THREE.MeshStandardMaterial({ color: 0x3a2a20, roughness: 0.6, metalness: 0.1 });
    for (const sx of [-1, 1]) {
      const gut = new THREE.Mesh(new THREE.BoxGeometry(LANE.gutterW, 0.03, laneLen + 2.2), gutterMat);
      gut.position.set(sx * (LANE.halfWidth + LANE.gutterW / 2), -LANE.gutterDepth - 0.015, -laneLen / 2 + 0.9); g.add(gut);
      // gutter inner lip (rounded illusion)
      const lip = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.045, laneLen + 2.2), darkMat);
      lip.position.set(sx * (LANE.halfWidth + 0.006), -0.0225, -laneLen / 2 + 0.9); g.add(lip);
      // kickback wall
      const kb = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.34, laneLen + 2.2), casingMat);
      kb.position.set(sx * (LANE.halfWidth + LANE.gutterW + 0.03), 0.03, -laneLen / 2 + 0.9); kb.castShadow = false; g.add(kb);
      // colored cap on kickback
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.035, laneLen + 2.2), new THREE.MeshStandardMaterial({ color: 0xe6482e, roughness: 0.4 }));
      cap.position.set(sx * (LANE.halfWidth + LANE.gutterW + 0.03), 0.215, -laneLen / 2 + 0.9); g.add(cap);
    }
    // casing under lane down to the alley floor (y = -0.48)
    const casing = new THREE.Mesh(new THREE.BoxGeometry(laneW + LANE.gutterW * 2 + 0.12, 0.44, laneLen + 2.2), casingMat);
    casing.position.set(0, -0.26, -laneLen / 2 + 0.9); g.add(casing);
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
    // pit: dark opening + pit cover behind the pin deck
    const pit = new THREE.Mesh(new THREE.BoxGeometry(laneW + 0.4, 0.04, 0.9), new THREE.MeshStandardMaterial({ color: 0x05060a, roughness: 0.9 }));
    pit.position.set(0, -0.06, -14.25); g.add(pit);
    const pitBack = new THREE.Mesh(new THREE.BoxGeometry(laneW + 0.4, 0.55, 0.04), new THREE.MeshStandardMaterial({ color: 0x0b0e14, roughness: 0.8 }));
    pitBack.position.set(0, 0.25, -14.52); g.add(pitBack);
    // pin deck side boards (kickbacks near pins)
    for (const sx of [-1, 1]) {
      const sb = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.5, 1.3), darkMat);
      sb.position.set(sx * (LANE.halfWidth + LANE.gutterW + 0.02), 0.05, -13.45); g.add(sb);
    }
  }

  _buildMasking() {
    const tex = canvasTex(1024, 512, (ctx, W, H) => {
      // retro masking unit above the pins
      const grd = ctx.createLinearGradient(0, 0, 0, H);
      grd.addColorStop(0, '#10131c'); grd.addColorStop(0.55, '#1b2233'); grd.addColorStop(1, '#0c0e15');
      ctx.fillStyle = grd; ctx.fillRect(0, 0, W, H);
      // diagonal stripes
      ctx.save(); ctx.beginPath(); ctx.rect(0, H * 0.62, W, H * 0.38); ctx.clip();
      ctx.fillStyle = '#1b2233'; ctx.fillRect(0, H * 0.62, W, H * 0.38);
      for (let x = -H; x < W + H; x += 96) {
        ctx.fillStyle = '#ffb703'; ctx.beginPath(); ctx.moveTo(x, H); ctx.lineTo(x + 46, H); ctx.lineTo(x + 46 + H * 0.38, H * 0.62); ctx.lineTo(x + H * 0.38, H * 0.62); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
      // neon title
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '900 116px "Arial Black", Arial, sans-serif';
      ctx.shadowColor = '#ff4fa0'; ctx.shadowBlur = 34; ctx.fillStyle = '#fff2f8';
      ctx.fillText('CUE & LANE', W / 2, H * 0.33);
      ctx.shadowColor = '#38d6ff'; ctx.shadowBlur = 24; ctx.strokeStyle = '#7fe7ff'; ctx.lineWidth = 4;
      ctx.strokeText('CUE & LANE', W / 2, H * 0.33);
      ctx.shadowBlur = 0; ctx.font = '900 54px "Arial Black", Arial, sans-serif'; ctx.fillStyle = '#ffe066';
      ctx.fillText('LANE 1  ★  OPEN PLAY  ★  ARCADE', W / 2, H * 0.55);
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.05), new THREE.MeshBasicMaterial({ map: tex }));
    m.position.set(0, 1.08, LANE.pitStart + 0.07); this.scene.add(m);
    const housing = new THREE.Mesh(new THREE.BoxGeometry(2.7, 1.1, 0.12), new THREE.MeshStandardMaterial({ color: 0x12151d, roughness: 0.6 }));
    housing.position.set(0, 1.08, LANE.pitStart - 0.01); this.scene.add(housing);
    // 3D live monitor above lane (shows live score via canvas texture)
    this.monCanvas = document.createElement('canvas'); this.monCanvas.width = 512; this.monCanvas.height = 256;
    this.monTex = new THREE.CanvasTexture(this.monCanvas); this.monTex.colorSpace = THREE.SRGBColorSpace;
    const mon = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.58), new THREE.MeshBasicMaterial({ map: this.monTex }));
    mon.position.set(0, 1.92, LANE.pitStart + 0.16); this.scene.add(mon);
    const monFrame = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.66, 0.06), new THREE.MeshStandardMaterial({ color: 0x0a0c12, roughness: 0.4, metalness: 0.4 }));
    monFrame.position.set(0, 1.92, LANE.pitStart + 0.12); this.scene.add(monFrame);
    this.monitorMesh = mon;
  }

  _buildPinsetter() {
    const metal = new THREE.MeshStandardMaterial({ color: 0x8a9099, roughness: 0.35, metalness: 0.85 });
    const yellow = new THREE.MeshStandardMaterial({ color: 0xffc21a, roughness: 0.45, metalness: 0.2 });
    const red = new THREE.MeshStandardMaterial({ color: 0xd9362b, roughness: 0.5 });
    // sweep bar (rake)
    const sw = new THREE.Group();
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.085, 0.05), yellow); bar.position.y = 0; sw.add(bar);
    const pad = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.16, 0.02), red); pad.position.set(0, -0.09, 0.02); sw.add(pad);
    for (const sx of [-1, 1]) { const arm = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 1.5), metal); arm.position.set(sx * 0.5, 0, -0.75); sw.add(arm); }
    sw.position.set(0, 1.25, -13.35); sw.visible = false; sw.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    this.scene.add(sw); this.sweep = sw;
    // rack/resetter plate with 10 cups
    const rk = new THREE.Group();
    const plate = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.05, 0.9), metal); rk.add(plate);
    const spots = pinSpots();
    for (const s of spots) { const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 0.1, 14), metal); cup.position.set(s.x, -0.06, s.z - (-13.55)); rk.add(cup); }
    rk.position.set(0, 1.25, -13.55); rk.visible = false; rk.traverse((o) => { if (o.isMesh) o.castShadow = true; });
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
  start(mode, opts = {}) {
    this.mode = mode; // classic | spare
    this.opts = opts;
    this.rules = new BowlingRules(mode, opts);
    if (!this.physics) this.physics = new BowlingPhysics(this.RAPIER);
    this.physics.clearBall();
    this.aim = { x: 0.0, power: 0.78, angle: 0, spin: 0.2 };
    this.timeScale = 1; this.slowmoT = 0; this.slowmoDone = false;
    this.pinsetter = null; this.ballReturn = null;
    this.camState = 'aim'; this.camFov = 34;
    this.camView.pos.set(this.aim.x * 0.4, 1.3, 2.75); this.camView.tgt.set(0, 0.05, -3.6);
    this.state = 'aim';
    this.aiPending = false;
    this.app.audio.startLoop('amb_bowling', { gain: 0.28 });
    this._beginBall(true);
  }

  stop() {
    this.app.audio.stopLoop('bowl_roll_loop'); this.app.audio.stopLoop('bowl_machine_loop'); this.app.audio.stopLoop('amb_bowling');
    if (this.physics) this.physics.clearBall();
    this.state = 'idle';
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
    this._startAIM();
  }

  _startAIM() {
    this.state = 'aim'; this.aimTime = 0;
    this.camState = 'aim';
    this._updateHud();
    if (this.rules.isAI()) { this.aiPending = true; this.aiTimer = 0.9 + Math.random() * 0.5; }
  }

  _updateHud() {
    const r = this.rules;
    const hud = {
      mode: this.mode, state: this.state,
      x: this.aim.x, power: this.aim.power, angle: this.aim.angle, spin: this.aim.spin,
      playerName: r.playerName(), isAI: r.isAI(), frame: r.frame, ball: r.ballInFrame,
      stage: r.stage, stageName: this.mode === 'spare' ? SPARE_STAGES[Math.min(4, r.stage)].name : '',
      message: this.hudMessage || '',
    };
    this.hudState = hud;
    this.app.onHud && this.app.onHud(hud);
  }

  _crtState() {
    const r = this.rules;
    if (this.mode === 'spare') {
      const standing = r.standingPins();
      const pinMap = Array.from({ length: 10 }, (_, i) => standing.includes(i + 1));
      return { mode: 'spare', stage: r.stage, stageResults: r.stageResults, stageName: SPARE_STAGES[Math.min(4, r.stage)].name, pinMap, ballInFrame: r.stageBalls, message: this.hudMessage || '', done: r.done };
    }
    const np = r.rolls.length;
    const fs = r.rolls.map((rr) => BowlingRules.frameScores(rr));
    return {
      mode: 'classic', players: Array.from({ length: np }, (_, i) => r.playerName(i)), rolls: r.rolls, frameScores: fs, totals: r.totals(),
      frame: r.frame, turnPlayer: r.turn, turn: r.turn, turnName: r.playerName(), message: this.hudMessage || '', done: r.done,
    };
  }

  _drawCRT() { this.app.crt && this.app.crt.drawScore(this._crtState()); }

  _drawMonitor() {
    if (!this.monCanvas) return;
    const ctx = this.monCanvas.getContext('2d'); const W = 512, H = 256;
    ctx.fillStyle = '#071711'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#0e3a2a'; ctx.fillRect(8, 8, W - 16, H - 16);
    ctx.fillStyle = '#bfeedd'; ctx.textBaseline = 'middle';
    const r = this.rules;
    if (r) {
      if (this.mode === 'spare') {
        ctx.font = 'bold 26px monospace'; ctx.textAlign = 'left'; ctx.fillText('SPARE CHALLENGE', 24, 38);
        ctx.font = 'bold 22px monospace'; ctx.fillText(`STAGE ${Math.min(5, r.stage + 1)}/5 · ${SPARE_STAGES[Math.min(4, r.stage)].name}`, 24, 78);
        ctx.font = 'bold 70px monospace'; ctx.fillText(`${r.stageResults.filter(Boolean).length} ✓`, 24, 160);
      } else {
        ctx.font = 'bold 24px monospace'; ctx.textAlign = 'left'; ctx.fillText(`FRAME ${Math.min(10, r.frame + 1)}/10`, 22, 36);
        ctx.textAlign = 'right'; ctx.fillText(r.playerName(), W - 22, 36);
        const t = r.totals();
        ctx.font = 'bold 84px monospace'; ctx.textAlign = 'center';
        ctx.fillStyle = '#ffe066'; ctx.fillText(`${t[r.turn] ?? 0}`, W / 2, 140);
        ctx.font = 'bold 20px monospace'; ctx.fillStyle = '#bfeedd'; ctx.fillText(t.length > 1 ? `P1 ${t[0]}  ·  P2 ${t[1]}` : `TOTAL ${t[0]}`, W / 2, 214);
      }
    }
    this.monTex.needsUpdate = true;
  }

  /* ------------------------- input ------------------------- */
  attachInput(el) {
    if (this.bound) return; this.bound = true;
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture && el.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), mode: null });
    });
    el.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId); if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
      if (this.state !== 'aim' || this.rules.isAI()) return;
      if (!p.mode) { const tx = e.clientX - p.sx, ty = e.clientY - p.sy; if (Math.abs(tx) + Math.abs(ty) < 8) return; p.mode = Math.abs(ty) > Math.abs(tx) * 0.8 ? 'throw' : 'move'; }
      if (p.mode === 'move') {
        this.aim.x = clamp(this.aim.x + dx * 0.0016, -0.40, 0.40);
        this._updateHud();
      } else if (p.mode === 'throw') {
        const up = clamp((p.sy - e.clientY), 0, 150);
        this.aim.power = clamp(up / 140, 0.05, 1);
        this.aim.angle = clamp((e.clientX - p.sx) * 0.045, -3.5, 3.5);
        this._updateHud();
      }
    });
    const up = (e) => {
      const p = this.pointers.get(e.pointerId); this.pointers.delete(e.pointerId);
      if (!p) return;
      if (p.mode === 'throw' && this.state === 'aim' && !this.rules.isAI()) {
        if (this.aim.power > 0.1) this._doThrow({ x: this.aim.x, speed: 5.0 + this.aim.power * 4.8, angleDeg: this.aim.angle, spin: this.aim.spin });
      }
    };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  }

  uiSetAim(delta) { Object.assign(this.aim, delta); this._updateHud(); }
  uiThrow() { if (this.state !== 'aim' || this.rules.isAI()) return; this._doThrow({ x: this.aim.x, speed: 5.0 + this.aim.power * 4.8, angleDeg: this.aim.angle, spin: this.aim.spin }); }

  /* ------------------------- throw & roll ------------------------- */
  _doThrow(shot) {
    this.state = 'rolling';
    this.rollTime = 0; this.settleT = 0; this.pinsHitThisRoll = 0;
    this.slowmoDone = false; this.timeScale = 1; this.slowmoT = 0;
    this.rollShot = shot;
    this.physics.launchBall(shot);
    this.camState = 'follow';
    this.ballReturn = null;
    this.app.audio.play('pool_cue', { volume: 0.4, rate: 1.1 });
    this.app.audio.startLoop('bowl_roll_loop', { gain: 0.4, rate: 0.8 + (shot.speed - 5) / 10 });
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
      // strike ball: pocket hit
      const base = { x: 0.10, speed: 8.3, angleDeg: 0, spin: 0.2 };
      shot = {
        x: clamp(base.x + (Math.random() * 2 - 1) * 0.055 * noise, -0.38, 0.38),
        speed: base.speed + (Math.random() * 2 - 1) * 0.25 * noise,
        angleDeg: base.angleDeg + (Math.random() * 2 - 1) * 0.45 * noise,
        spin: clamp(base.spin + (Math.random() * 2 - 1) * 0.12 * noise, -0.9, 0.9),
      };
    } else {
      const cx = standing.reduce((s, id) => s + pinX(id), 0) / Math.max(1, n);
      const x0 = clamp(cx + (Math.random() * 2 - 1) * 0.05 * noise, -0.38, 0.38);
      const ang = Math.atan2(cx - x0, 13.3) * 180 / Math.PI + (Math.random() * 2 - 1) * 0.4 * noise;
      shot = { x: x0, speed: 7.9 + (Math.random() * 2 - 1) * 0.2 * noise, angleDeg: ang, spin: 0 };
    }
    this.aim.x = shot.x; this.aim.angle = shot.angleDeg; this.aim.power = clamp((shot.speed - 5.0) / 4.8, 0.05, 1); this.aim.spin = shot.spin;
    this._updateHud();
    this._doThrow(shot);
  }

  /* ------------------------- frame update ------------------------- */
  update(dt) {
    if (!this.ready || this.state === 'idle') return;
    dt = Math.min(dt, 0.05);
    this.aimTime += dt;
    // pinsetter / rack animations
    if (this.pinsetter) this._updatePinsetter(dt);
    if (this.ballReturn) this._updateBallReturn(dt);
    // AI
    if (this.aiPending && this.state === 'aim' && !this.pinsetter) {
      this.aiTimer -= dt;
      if (this.aiTimer <= 0) { this.aiPending = false; this._scheduleAI(); }
    }
    // slow-mo handling
    if (this.slowmoT > 0) { this.slowmoT -= dt; this.timeScale = this.slowmoT > 0 ? 0.45 : 1; } else this.timeScale = 1;
    // physics
    if (this.state === 'rolling' || this.state === 'impact') {
      const pdt = dt * this.timeScale;
      this.rollTime += dt;
      this.physics.step(pdt);
      this._handleEvents(dt);
      this._syncPinsFromPhysics();
      this._syncBallFromPhysics(dt);
      // roll loop sound follows ball speed
      const bs = this.physics.ballState;
      if (!bs.inPit && !bs.inGutter) this.app.audio.updateLoop('bowl_roll_loop', { gain: clamp(0.12 + bs.speed / 12, 0.05, 0.6), rate: clamp(0.55 + bs.speed / 12, 0.5, 1.6) });
      else this.app.audio.updateLoop('bowl_roll_loop', { gain: 0.06, rate: 0.7 });
      // impact camera switch
      if (this.camState === 'follow' && bs.z < -11.6) { this.camState = 'impact'; }
      // settle check
      if (this.rollTime > 1.2 && this.physics.isSettled() && (bs.inPit || bs.inGutter || bs.z < -13.0 || bs.speed < 0.4)) this.settleT += dt; else this.settleT = 0;
      if (this.settleT > 0.75) this._finishRoll();
    }
    // pins meshes follow physics (also after settle) — except while the pinsetter is animating
    if (!this.pinsetter) this._syncPinsFromPhysics();
    // resting ball follows the chosen start position while aiming
    if (this.state === 'aim' && !this.ballReturn && this.ballGroup.visible) {
      this.ballMesh.position.set(this.aim.x, BALL_R + 0.001, 0.06);
      this.ballMesh.quaternion.identity();
    }
    this._updateCamera(dt);
  }

  _handleEvents(dt) {
    const a = this.app.audio; const ev = this.physics.contactEvents;
    for (const e of ev) {
      if (e.type === 'pinHit' && e.speed > 0.9) {
        this.pinsHitThisRoll++;
        const now = performance.now();
        if (!this.slowmoDone && e.speed > 2.2) {
          this.slowmoDone = true; this.slowmoT = 0.75; this.camState = 'impact';
        }
        if (now - this.lastPinSoundT > 45) {
          this.lastPinSoundT = now;
          const v = clamp(e.speed / 9, 0.2, 1);
          if (this.pinsHitThisRoll <= 2) a.play('bowl_pin_hit', { volume: 0.5 + v * 0.5, rate: clamp(0.9 + Math.random() * 0.2, 0.9, 1.2) });
          else a.play('bowl_pin_knock', { volume: 0.3 + v * 0.35, rate: 0.95 + Math.random() * 0.25 });
          if (this.pinsHitThisRoll === 3) a.play('bowl_pins_fx', { volume: 0.65 });
        }
      } else if (e.type === 'gutter' && e.speed > 0.5) {
        const now = performance.now();
        if (now - (this._lastGutter || 0) > 700) { this._lastGutter = now; a.play('bowl_gutter', { volume: 0.75 }); }
      } else if (e.type === 'pinPin') {
        const now = performance.now();
        if (now - this.lastPinSoundT > 70 && e.speed > 0.35) {
          this.lastPinSoundT = now; a.play('hit_plate', { volume: clamp(0.15 + e.speed * 0.15, 0.1, 0.4), rate: 0.85 + Math.random() * 0.4 });
        }
      }
    }
  }

  _syncPinsFromPhysics() {
    const L = LANE;
    for (const ps of this.physics.pinStates()) {
      const pm = this.pinMeshes[ps.id]; if (!pm) continue;
      if (ps.removed) { pm.wrap.visible = false; continue; }
      // hide pins that fell behind the pin curtain into the pit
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
    if (inPit) {
      // hide behind curtain once in the pit
      this.ballGroup.visible = false; return;
    }
    this.ballGroup.visible = true;
    this.ballMesh.position.set(t.x, t.y, t.z);
    this.ballMesh.quaternion.set(r.x, r.y, r.z, r.w);
  }

  _finishRoll() {
    const a = this.app.audio;
    a.stopLoop('bowl_roll_loop');
    const standingBefore = this.rules.standingPins();
    const fallen = this.physics.fallenPinIds();
    const pinsDown = fallen.length;
    const standingAfter = standingBefore.filter((id) => !fallen.includes(id));
    const out = this.rules.recordRoll(pinsDown, { standingAfter });
    this.lastOutcome = out;
    this.hudMessage = out.message || '';
    // ---- big CRT show selection
    let kind = null;
    if (out.strike) {
      const streak = this.rules.strikeStreak(this.rules.turn);
      kind = streak >= 3 ? 'turkey' : streak === 2 ? 'double' : 'strike';
    } else if (out.spare) kind = 'spare';
    else if (out.gutter) kind = 'gutter';
    else if (this.rules.mode === 'classic' && pinsDown > 0 && standingAfter.length > 0 && BowlingRules.isSplit(standingAfter)) kind = 'split';
    this._drawCRT(); this._drawMonitor();
    if (kind) {
      this.app.crt.play(kind);
      const list = CRT_SOUNDS[kind] || [];
      list.forEach((n, i) => setTimeout(() => { a.play(n, { volume: 0.85 }); if (n === 'ann_strike') a.play(kind === 'turkey' ? 'bowl_fanfare' : 'bowl_strike', { volume: 0.8 }); }, i * 350));
    } else if (pinsDown > 0) { a.play('pool_clack_med', { volume: 0.5 }); }
    this._updateHud();
    // ---- pinsetter sequence
    const frameOver = out.frameOver;
    const keepStanding = !frameOver && standingAfter.length > 0;
    this.state = 'pinsetter';
    this.pinsetter = {
      kind: frameOver ? 'sweep-all' : 'sweep-fallen', t: 0, dur: frameOver ? 2.4 : 1.9,
      fallen, keep: standingAfter, frameOver,
      onDone: () => { this.pinsetter = null; this._afterSettle(out); },
    };
    // physics: remove fallen pins right away (they are swept)
    this.physics.removePins(fallen);
    a.play('bowl_sweep', { volume: 0.6 });
    a.startLoop('bowl_machine_loop', { gain: 0.14, rate: 1 });
    this.camState = 'impact';
    this._updateHud();
  }

  _afterSettle(out) {
    this.app.audio.stopLoop('bowl_machine_loop');
    this.hudMessage = out.message || '';
    this._drawCRT(); this._drawMonitor(); this._updateHud();
    if (out.gameOver) {
      this.state = 'over';
      this.app.audio.play('ann_game_over', { volume: 0.85 });
      if (this.rules.winner === 0) this.app.audio.play('ann_victory', { volume: 0.9 });
      const total = this.rules.mode === 'spare' ? this.rules.stageResults.filter(Boolean).length : this.rules.totals()[0];
      this.app.onGameOver && this.app.onGameOver({
        mode: this.mode, winner: this.rules.winner,
        message: this.rules.mode === 'spare' ? `스페어 챌린지 ${total}/5 성공!` : (this.rules.players === 2 ? `최종 점수 ${this.rules.totals()[0]} : ${this.rules.totals()[1]}` : `최종 점수 ${total}점!`),
        score: total,
      });
      return;
    }
    this._beginBall();
  }

  /* ------------------------- pinsetter animation ------------------------- */
  _updatePinsetter(dt) {
    const ps = this.pinsetter; ps.t += dt; const k = clamp(ps.t / ps.dur, 0, 1);
    const sw = this.sweep, rk = this.rackPlate;
    if (ps.kind === 'rack-in') {
      // rack plate lowers pins into place (pins slide down from +0.35)
      rk.visible = true; sw.visible = false;
      const e = easeInOut(k);
      const y = lerp(1.05, 0.44, e);
      rk.position.set(0, y, -13.55);
      const drop = lerp(0.30, 0, e);
      for (let id = 1; id <= 10; id++) { const pm = this.pinMeshes[id]; if (pm.wrap.visible) { pm.wrap.position.set(0, drop, 0); pm.wrap.quaternion.identity(); } }
      if (k > 0.9) rk.visible = false;
      if (k >= 1) { ps.onDone(); }
      return;
    }
    // sweep phases
    const sweepIn = clamp(k / 0.22, 0, 1);          // drop bar in front of pins
    const sweepThrough = clamp((k - 0.22) / 0.33, 0, 1); // push back
    const sweepUp = clamp((k - 0.55) / 0.25, 0, 1);  // lift
    sw.visible = true; rk.visible = false;
    const barY = lerp(1.2, 0.13, easeInOut(sweepIn)) + easeInOut(sweepUp) * 1.05;
    const barZ = lerp(-13.42, -14.42, easeInOut(sweepThrough));
    sw.position.set(0, barY, barZ);
    // slide fallen pins with the bar
    if (sweepThrough > 0) {
      for (const id of ps.fallen) {
        const pm = this.pinMeshes[id]; if (!pm.wrap.visible) continue;
        pm.wrap.position.z = -14.0 - sweepThrough * 0.55;
        pm.wrap.position.y = -sweepThrough * 0.35;
        pm.wrap.rotation.x = -sweepThrough * 1.2;
        if (sweepThrough > 0.8) pm.wrap.visible = false;
      }
    }
    // standing pins get lifted & replaced mid-sequence (respot) for non-frame-over
    if (ps.keep && ps.keep.length && k > 0.58 && k < 0.95) {
      rk.visible = true;
      const kk = (k - 0.58) / 0.37;
      const lift = Math.sin(kk * Math.PI) * 0.16;
      rk.position.set(0, 0.44 + lift, -13.55);
      for (const id of ps.keep) {
        const pm = this.pinMeshes[id];
        const h = this.physics.pins.find((p) => p.id === id).home;
        pm.wrap.position.set(h.x, lift, h.z);
        pm.wrap.quaternion.identity();
      }
    } else if (ps.keep && ps.keep.length && k >= 0.95) {
      rk.visible = false;
      for (const id of ps.keep) {
        const pm = this.pinMeshes[id]; const h = this.physics.pins.find((p) => p.id === id).home;
        pm.wrap.position.set(h.x, 0, h.z); pm.wrap.quaternion.identity();
      }
    }
    if (k > 0.86) sw.visible = false;
    if (k >= 1) ps.onDone();
  }

  _updateBallReturn(dt) {
    const br = this.ballReturn; br.t += dt; const k = clamp(br.t / br.dur, 0, 1);
    // ball rolls back into place from the rack and settles on the approach spot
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
    let goalPos, goalTgt, goalFov = 34;
    const bs = this.physics.ballState;
    if (this.camState === 'aim') {
      goalPos = new THREE.Vector3(this.aim.x * 0.5, 1.3, 2.75);
      goalTgt = new THREE.Vector3(this.aim.x * 0.45, 0.05, -3.6);
      goalFov = 40;
    } else if (this.camState === 'follow') {
      const b = this.physics.ball;
      const z = b ? Math.max(bs.z, -11.2) : 0; const bx = b ? bs.x : 0;
      goalPos = new THREE.Vector3(bx * 0.45, 0.6, z + 2.35);
      goalTgt = new THREE.Vector3(bx * 0.5, 0.12, z - 3.2);
      goalFov = 40;
    } else {
      // impact view from the right gutter side, low, looking at the pins
      goalPos = new THREE.Vector3(1.22, 0.52, -12.15);
      goalTgt = new THREE.Vector3(0, 0.17, -13.55);
      goalFov = 40;
    }
    const k = 1 - Math.exp(-dt * (this.camState === 'follow' ? 7.5 : 4.2));
    this.camView.pos.lerp(goalPos, k); this.camView.tgt.lerp(goalTgt, k);
    this.camFov = lerp(this.camFov, goalFov, k);
    cam.fov = this.camFov; cam.updateProjectionMatrix();
    cam.position.copy(this.camView.pos);
    cam.lookAt(this.camView.tgt);
  }

  resize(w, h, dpr) { this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
}
