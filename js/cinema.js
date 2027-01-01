/*
 * CUE & LANE v1.7 — shared cinematic helpers (lightweight, zero external assets):
 *  · CinematicShader / makeCinematicPass — one ShaderPass that merges a soft low-key vignette and an
 *    ultra-fine animated film grain (display-space, applied AFTER OutputPass so tone mapping/colours are untouched).
 *  · ParticlePool — fixed-size pooled additive particle system (one draw call, no per-burst allocations).
 *  · DustMotes — slow drifting dust particles inside a box volume (one draw call).
 *  · makeLightCone — soft volumetric light shaft (gradient + view-angle edge falloff, additive, depthWrite off).
 * All helpers are defensive: they never throw when WebGL context / scene is missing.
 */
import * as THREE from 'three';
import { ShaderPass } from '../vendor/jsm/postprocessing/ShaderPass.js';

/* ------------------------------ cinematic vignette + film grain ------------------------------ */
export const CinematicShader = {
  name: 'CLCinematicShader',
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uVignette: { value: 0.30 },
    uGrain: { value: 0.030 },
    uResolution: { value: new THREE.Vector2(1024, 768) },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uVignette;
    uniform float uGrain;
    uniform vec2 uResolution;
    varying vec2 vUv;

    float clHash(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    void main() {
      vec4 src = texture2D(tDiffuse, vUv);
      vec3 col = clamp(src.rgb, 0.0, 1.0);

      // --- subtle vignette: the centre stays 100% untouched, only the outer corners fall off a little
      vec2 q = (vUv - 0.5) * vec2(1.08, 1.0);
      float r = length(q);
      float vig = smoothstep(0.34, 0.82, r);
      col *= 1.0 - uVignette * vig;

      // --- ultra-fine animated film grain (luma-weighted so pure black stays clean and highlights do not pop)
      vec2 px = floor(vUv * uResolution * 0.82);
      float n = clHash(px + floor(fract(uTime) * 61.0) * vec2(37.0, 17.0)) - 0.5;
      float luma = dot(col, vec3(0.299, 0.587, 0.114));
      float gW = smoothstep(0.02, 0.22, luma) * (1.0 - smoothstep(0.86, 1.0, luma) * 0.55);
      col += n * uGrain * gW;

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), src.a);
    }
  `,
};

/** One lightweight ShaderPass = vignette + film grain. Tune with opts.vignette / opts.grain. */
export function makeCinematicPass(opts = {}) {
  const pass = new ShaderPass(CinematicShader);
  pass.uniforms.uVignette.value = opts.vignette !== undefined ? opts.vignette : 0.30;
  pass.uniforms.uGrain.value = opts.grain !== undefined ? opts.grain : 0.030;
  return pass;
}

/* ------------------------------ shared soft dot sprite ------------------------------ */
let _softDot = null;
export function softDotTexture() {
  if (_softDot) return _softDot;
  try {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.62)');
    g.addColorStop(0.7, 'rgba(255,255,255,0.16)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.NoColorSpace;
    _softDot = t;
  } catch (_) { _softDot = null; }
  return _softDot;
}

/* ------------------------------ pooled additive particles ------------------------------ */
export class ParticlePool {
  constructor(scene, opts = {}) {
    this.max = Math.max(8, opts.max || 160);
    this.cursor = 0;
    this.pos = new Float32Array(this.max * 3);
    this.col = new Float32Array(this.max * 3);
    this.vel = new Float32Array(this.max * 3);
    this.base = new Float32Array(this.max * 3);
    this.life = new Float32Array(this.max);
    this.maxLife = new Float32Array(this.max);
    this.grav = new Float32Array(this.max);
    this.drag = new Float32Array(this.max);
    for (let i = 0; i < this.max; i++) { this.pos[i * 3 + 1] = -999; }
    const geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3);
    this.aCol = new THREE.BufferAttribute(this.col, 3);
    if (this.aPos.setUsage) this.aPos.setUsage(THREE.DynamicDrawUsage);
    if (this.aCol.setUsage) this.aCol.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.aPos);
    geo.setAttribute('color', this.aCol);
    const mat = new THREE.PointsMaterial({
      size: opts.size || 0.03, map: opts.map !== undefined ? opts.map : softDotTexture(), vertexColors: true,
      transparent: true, opacity: opts.opacity !== undefined ? opts.opacity : 1.0, depthWrite: false,
      blending: THREE.AdditiveBlending, sizeAttenuation: true, toneMapped: false,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false; this.points.renderOrder = opts.renderOrder || 9;
    if (scene) scene.add(this.points);
    this.alive = 0; this._dirty = false;
  }

  /** Spawn one particle. Color is linear additive RGB (fade is applied to the colour with additive blending). */
  spawn(x, y, z, vx, vy, vz, life, r, g, b, gravity = 0, drag = 0) {
    const i = this.cursor; this.cursor = (this.cursor + 1) % this.max;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.base[i * 3] = r; this.base[i * 3 + 1] = g; this.base[i * 3 + 2] = b;
    this.col[i * 3] = r; this.col[i * 3 + 1] = g; this.col[i * 3 + 2] = b;
    this.life[i] = life; this.maxLife[i] = Math.max(0.001, life);
    this.grav[i] = gravity; this.drag[i] = drag;
    this._dirty = true;
  }

  update(dt) {
    let alive = 0;
    const step = Math.min(Math.max(dt, 0), 0.1);
    for (let i = 0; i < this.max; i++) {
      const L = this.life[i]; if (L <= 0) continue;
      const nl = L - step;
      if (nl <= 0) {
        this.life[i] = 0;
        this.col[i * 3] = this.col[i * 3 + 1] = this.col[i * 3 + 2] = 0;
        this.pos[i * 3 + 1] = -999;
        this._dirty = true; continue;
      }
      this.life[i] = nl; alive++;
      const i3 = i * 3;
      const d = Math.max(0, 1 - this.drag[i] * step);
      this.vel[i3] *= d; this.vel[i3 + 1] = this.vel[i3 + 1] * d - this.grav[i] * step; this.vel[i3 + 2] *= d;
      this.pos[i3] += this.vel[i3] * step; this.pos[i3 + 1] += this.vel[i3 + 1] * step; this.pos[i3 + 2] += this.vel[i3 + 2] * step;
      const k = nl / this.maxLife[i];
      const f = k * k * (3 - 2 * k);   // smooth fade-out
      this.col[i3] = this.base[i3] * f; this.col[i3 + 1] = this.base[i3 + 1] * f; this.col[i3 + 2] = this.base[i3 + 2] * f;
    }
    this.alive = alive;
    if (this._dirty || alive > 0) {
      this.aPos.needsUpdate = true; this.aCol.needsUpdate = true; this._dirty = false;
    }
  }

  clear() {
    this.life.fill(0); this.col.fill(0);
    for (let i = 0; i < this.max; i++) this.pos[i * 3 + 1] = -999;
    this.alive = 0; this._dirty = true;
    this.aPos.needsUpdate = true; this.aCol.needsUpdate = true;
  }

  setEnabled(b) { this.points.visible = !!b; }
}

/* ------------------------------ drifting dust motes ------------------------------ */
export class DustMotes {
  constructor(scene, opts = {}) {
    const n = this.count = Math.max(4, opts.count || 56);
    const b = opts.box || { x: [-0.6, 0.6], y: [0.1, 1.2], z: [-1.0, 1.0] };
    this.box = b;
    this.base = new Float32Array(n * 3);
    this.phase = new Float32Array(n * 3);
    this.speed = new Float32Array(n);
    const pos = new Float32Array(n * 3);
    let seed = 0x1a2b3c4d;
    const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    for (let i = 0; i < n; i++) {
      for (let a = 0; a < 3; a++) {
        const lo = b[['x', 'y', 'z'][a]][0], hi = b[['x', 'y', 'z'][a]][1];
        this.base[i * 3 + a] = lo + rnd() * (hi - lo);
        this.phase[i * 3 + a] = rnd() * Math.PI * 2;
      }
      this.speed[i] = 0.5 + rnd() * 0.9;
      pos[i * 3] = this.base[i * 3]; pos[i * 3 + 1] = this.base[i * 3 + 1]; pos[i * 3 + 2] = this.base[i * 3 + 2];
    }
    const geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(pos, 3);
    if (this.aPos.setUsage) this.aPos.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.aPos);
    const mat = new THREE.PointsMaterial({
      size: opts.size || 0.014, map: softDotTexture(), color: opts.color !== undefined ? opts.color : 0xffe7c4,
      transparent: true, opacity: opts.opacity !== undefined ? opts.opacity : 0.5, depthWrite: false,
      blending: THREE.AdditiveBlending, sizeAttenuation: true, toneMapped: false,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false; this.points.renderOrder = opts.renderOrder || 8;
    if (scene) scene.add(this.points);
    this.t = 0;
  }

  update(dt) {
    if (!this.points.visible) return;
    this.t += Math.min(Math.max(dt, 0), 0.1);
    const t = this.t, arr = this.aPos.array, b = this.box;
    const ySpan = Math.max(0.01, b.y[1] - b.y[0]);
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3, s = this.speed[i], ph = this.phase[i3];
      // slow upward drift + lazy sway; wraps inside the volume
      let y = this.base[i3 + 1] + ((t * 0.012 * s) % 1) * ySpan;
      if (y > b.y[1]) y = b.y[0] + (y - b.y[1]);
      arr[i3] = this.base[i3] + Math.sin(t * 0.22 * s + ph) * 0.06;
      arr[i3 + 1] = y + Math.sin(t * 0.31 * s + this.phase[i3 + 1]) * 0.015;
      arr[i3 + 2] = this.base[i3 + 2] + Math.cos(t * 0.19 * s + this.phase[i3 + 2]) * 0.06;
    }
    this.aPos.needsUpdate = true;
  }

  setEnabled(b) { this.points.visible = !!b; }
}

/* ------------------------------ volumetric light cone ------------------------------ */
/** Soft light shaft from `top` (lamp) down to `bottom` (lit surface). Additive, depthWrite off, view-angle edge fade. */
export function makeLightCone(top, bottom, topR, botR, color = 0xffe2b4, opacity = 0.06, order = 4) {
  const a = new THREE.Vector3(top[0], top[1], top[2]);
  const b = new THREE.Vector3(bottom[0], bottom[1], bottom[2]);
  const len = a.distanceTo(b);
  if (!(len > 0.01)) return null;
  const geo = new THREE.CylinderGeometry(topR, botR, len, 28, 1, true);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uOpacity: { value: opacity } },
    vertexShader: /* glsl */`
      varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vW;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        vec4 mv = viewMatrix * wp;
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uColor; uniform float uOpacity;
      varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vW;
      void main() {
        float edge = pow(abs(dot(normalize(vN), normalize(vV))), 2.1);
        float along = pow(clamp(vUv.y, 0.0, 1.0), 1.35);          // brightest near the lamp, fading down
        along *= 1.0 - smoothstep(0.84, 1.0, vUv.y) * 0.5;        // soft start at the lamp cap
        // fade out when the camera gets close to / inside the shaft so it never floods the frame
        float nearFade = smoothstep(0.55, 1.55, distance(vW, cameraPosition));
        float a = uOpacity * edge * along * nearFade;
        gl_FragColor = vec4(uColor, a);
      }
    `,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  const dir = a.clone().sub(b).normalize();   // cylinder +Y is the top (narrow) end
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  mesh.renderOrder = order;
  mesh.frustumCulled = false;
  mesh.userData.isLightCone = true;
  return mesh;
}
