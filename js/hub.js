/*
 * CUE & LANE v1.1 — 3D hub stage.
 * A clean, grounded diorama: the real pool table (racked billiard balls + 3-pendant lamp) as the hero on the
 * left, and a real bowling-lane strip (cloned detailed lane + USBC lathe pins + marble ball GLB) receding to
 * the right, on a dark arcade floor under the real billiard-hall HDRI. Everything is a clone of already loaded
 * assets → geometry/materials/textures are shared (no extra GPU memory, single WebGL context).
 */
import * as THREE from 'three';
import { FELT_Y, POCKET_TABLE } from './pool-scene.js?v=2.1.5';
import { rackPositions } from './pool-rules.js?v=2.1.5';
import { pinSpots, BALL_R } from './bowling-physics.js?v=2.1.5';

// bowling lane strip placement: head pin lands at (3.3, 0, -4.5) with the lane running back-right
const LANE_ROT = -0.25;
const PIN_TARGET = { x: 3.35, z: -4.6 };

export class HubStage {
  constructor(app) {
    this.app = app;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, 4 / 3, 0.03, 240);
    this.t = 0;
    this.ready = false;
    this.portrait = false;
    this.width = 1024; this.height = 768;
  }

  init() {
    const pool = this.app.pool, bowl = this.app.bowling;
    const tex = this.app.textures;
    this.scene.environment = this.app.envMap;
    this.scene.environmentIntensity = 0.95;
    this.scene.background = this.app.envMap;
    this.scene.backgroundBlurriness = 0.68;
    this.scene.backgroundIntensity = 0.45;

    // ---- dark arcade floor (CC0 wood floor texture, tinted charcoal) so the diorama is grounded
    const fMap = tex.floor.clone(); fMap.needsUpdate = true; fMap.wrapS = fMap.wrapT = THREE.RepeatWrapping; fMap.repeat.set(5, 5);
    const fN = tex.floorN.clone(); fN.needsUpdate = true; fN.wrapS = fN.wrapT = THREE.RepeatWrapping; fN.repeat.set(5, 5);
    // v1.2: deeper charcoal floor + slightly lower roughness → richer contrast against the lit felt & lane
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(26, 26), new THREE.MeshStandardMaterial({ map: fMap, normalMap: fN, color: 0x2b2521, roughness: 0.64, metalness: 0.06, envMapIntensity: 0.45 }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(1.5, -0.021, -3); this.scene.add(floor);

    // ---- pool table hero
    const table = pool.pocketTableGroup.clone(true);
    table.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
    this.scene.add(table);
    this.tableBox = new THREE.Box3().setFromObject(table);

    // pendant lamp (three shades) hanging over the felt
    const lamp = pool.lamp.clone(true);
    lamp.visible = true;
    lamp.position.y = FELT_Y + 1.50;
    this.scene.add(lamp);

    // racked billiard balls (8-ball rack) + cue ball — same ball geometry/materials as play
    this.balls = new THREE.Group();
    this.scene.add(this.balls);
    const add = (id, x, z) => {
      const m = pool.makePocketBallMesh(id);
      m.castShadow = false; m.receiveShadow = false;
      m.position.set(x, FELT_Y + POCKET_TABLE.r, z);
      if (id !== 0) m.quaternion.setFromEuler(new THREE.Euler(0.42 + id * 0.61, id * 0.93, 0.27));
      this.balls.add(m);
    };
    for (const b of rackPositions('8ball', POCKET_TABLE)) add(b.id, b.x, b.z);
    add(0, 0.02, POCKET_TABLE.hz * 0.56);

    // ---- bowling lane strip diorama (cloned from the playable lane + pins + marble ball)
    const laneWrap = new THREE.Group();
    const lg = bowl.laneGroup.clone(true);
    lg.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
    laneWrap.add(lg);
    for (const s of pinSpots()) {
      const pm = bowl.pinMeshes[s.id].mesh.clone(true);
      pm.position.set(s.x, 0, s.z); pm.visible = true;
      laneWrap.add(pm);
    }
    const ball = bowl.ballMesh.clone(true);
    ball.position.set(0.10, BALL_R + 0.001, -9.6);
    ball.quaternion.setFromEuler(new THREE.Euler(0.4, 0.8, 0.2));
    laneWrap.add(ball);
    // place the wrap so the head pin lands on PIN_TARGET
    const rz = -18.288;
    const offX = Math.sin(LANE_ROT) * rz, offZ = Math.cos(LANE_ROT) * rz;   // rotated (0,0,rz)
    laneWrap.rotation.y = LANE_ROT;
    laneWrap.position.set(PIN_TARGET.x - offX, 0, PIN_TARGET.z - offZ);
    this.scene.add(laneWrap);
    this.laneWrap = laneWrap;
    this.alleyBox = new THREE.Box3().setFromObject(laneWrap);
    // walking path between the lane and the pool table: a slim dark runner
    const runner = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.012, 12), new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.9 }));
    runner.position.set(1.75, -0.008, 2.5); runner.rotation.y = LANE_ROT; this.scene.add(runner);

    // ---- lights (no shadow maps here: keeps the hub light on iPad)
    const warm = 0xffe6c0;
    for (const z of [-0.62, 0, 0.62]) {
      const sp = new THREE.SpotLight(warm, 15, 4.6, 0.9, 0.6, 1.5);
      sp.position.set(0, FELT_Y + 1.06, z);
      sp.target.position.set(0, FELT_Y - 0.2, z);
      this.scene.add(sp, sp.target);
    }
    this.scene.add(new THREE.HemisphereLight(0xfff2dd, 0x141210, 0.36));
    // soft editorial rim: cool back light + warm front fill so the table and lane separate from the floor
    const rim = new THREE.PointLight(0xbcd4ff, 6, 14, 1.8); rim.position.set(5.5, 2.6, -5.5); this.scene.add(rim);
    const front = new THREE.PointLight(0xffd9b0, 4.5, 12, 1.8); front.position.set(-3.2, 1.4, 3.6); this.scene.add(front);
    // pin deck wash + lane fill
    const pinSpot = new THREE.SpotLight(0xfff0d8, 26, 9, 0.52, 0.55, 1.5);
    pinSpot.position.set(PIN_TARGET.x - 0.9, 2.4, PIN_TARGET.z + 2.6);
    pinSpot.target.position.set(PIN_TARGET.x, 0.15, PIN_TARGET.z - 0.3);
    this.scene.add(pinSpot, pinSpot.target);
    const laneFill = new THREE.PointLight(0xffd7a8, 9, 9, 1.8); laneFill.position.set(2.2, 1.5, -0.5); this.scene.add(laneFill);
    const laneFill2 = new THREE.PointLight(0xffe2b8, 7, 8, 1.8); laneFill2.position.set(2.6, 1.3, 3.2); this.scene.add(laneFill2);
    this.ready = true;
  }

  resize(w, h) {
    this.width = w; this.height = h; this.portrait = w < h;
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }

  update(dt) {
    this.t += dt;
    const cam = this.camera, t = this.t;
    const portrait = this.portrait;
    const fov = portrait ? 60 : 36;
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
    const o = this.camOverride;
    // slow cinematic orbit / pan: pool table hero on the right, bowling lane receding at the far right
    const az = o ? o.az : -0.10 + Math.sin(t * 0.06) * 0.18;
    const el = o ? o.el : 0.275 + Math.sin(t * 0.045) * 0.03;
    const dist = o ? o.dist : (portrait ? 9.0 : 7.8) + Math.sin(t * 0.04) * 0.22;
    const subj = o ? new THREE.Vector3(...o.subj) : new THREE.Vector3(0.15, FELT_Y + 0.08, -0.4);
    const pos = new THREE.Vector3(
      subj.x + Math.sin(az) * Math.cos(el) * dist,
      FELT_Y + 0.35 + Math.sin(el) * dist,
      subj.z + Math.cos(az) * Math.cos(el) * dist,
    );
    const dir = subj.clone().sub(pos).normalize();
    const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
    const shift = o ? (o.shift ?? 0) : (portrait ? 0 : 1.36);
    const tgt = subj.clone().addScaledVector(right, -shift);
    cam.position.copy(pos);
    cam.lookAt(tgt);
  }
}
