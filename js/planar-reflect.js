/*
 * CUE & LANE v2.0 — 볼링 레인 실시간 평면 반사 (Planar Reflection)
 *  · 절반 해상도 WebGLRenderTarget에 레인 평면 기준 거울 카메라로 장면을 한 번 더 렌더 (핀 · 모니터 · 네온 · 조명 실시간 반영)
 *  · 오일 패턴 마스크(R 채널)로 반사 강도 혼합: 앞/중간 오일 구간은 선명 · 강하게 → 핀 근처 드라이 백엔드는 흐리고 매트하게
 *  · three.js Reflector(MIT)의 거울 카메라 + 경사 근평면 클리핑 수식을 사용, 반사 전용 반투명 오버레이로 합성
 *  · 그래픽 '낮음'에서는 scene 쪽에서 update()를 호출하지 않고 mesh.visible=false (60fps 방어)
 */
import * as THREE from 'three';

const _reflectorPlane = new THREE.Plane();
const _normal = new THREE.Vector3();
const _reflectorWorldPosition = new THREE.Vector3();
const _cameraWorldPosition = new THREE.Vector3();
const _rotationMatrix = new THREE.Matrix4();
const _lookAtPosition = new THREE.Vector3(0, 0, -1);
const _clipPlane = new THREE.Vector4();
const _view = new THREE.Vector3();
const _target = new THREE.Vector3();
const _q = new THREE.Vector4();

const REFLECT_VERT = /* glsl */`
  uniform mat4 uTextureMatrix;
  varying vec4 vReflCoord;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vView;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vView = cameraPosition - wp.xyz;
    vReflCoord = uTextureMatrix * wp;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const REFLECT_FRAG = /* glsl */`
  uniform sampler2D tReflect;
  uniform sampler2D tMask;
  uniform float uStrength;
  uniform float uUseMask;
  varying vec4 vReflCoord;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vView;

  void main() {
    float invW = 1.0 / max(0.0001, vReflCoord.w);
    vec2 uv = vReflCoord.xy * invW;
    if (uv.x < 0.002 || uv.x > 0.998 || uv.y < 0.002 || uv.y > 0.998) discard;

    vec4 m = texture2D(tMask, vUv);
    float mask = mix(1.0, m.r, uUseMask);
    // oiled front/middle = crisp mirror · dry back-end = softer, blurred reflection
    float dry = 1.0 - smoothstep(0.0, 0.55, mask);
    float blur = 0.0009 + 0.0032 * dry;
    vec3 refl = texture2D(tReflect, uv).rgb;
    if (dry > 0.02) {
      vec3 b = texture2D(tReflect, uv + vec2(blur, 0.0)).rgb
             + texture2D(tReflect, uv - vec2(blur, 0.0)).rgb
             + texture2D(tReflect, uv + vec2(0.0, blur * 2.4)).rgb
             + texture2D(tReflect, uv - vec2(0.0, blur * 2.4)).rgb;
      refl = mix(refl, b * 0.25, dry);
    }
    // subtle board wobble so the mirror never looks mathematically flat
    float wob = sin(vUv.y * 380.0 + vWorld.x * 21.0) * 0.00028;
    refl = mix(refl, texture2D(tReflect, uv + vec2(wob, 0.0)).rgb, 0.35);

    vec3 V = normalize(vView);
    float fres = pow(1.0 - clamp(V.y, 0.0, 1.0), 1.2);
    float strength = mask * (0.50 + 0.50 * fres) * uStrength;

    // lane edge feather (no hard rectangle border)
    float ex = smoothstep(0.0, 0.045, vUv.x) * smoothstep(0.0, 0.045, 1.0 - vUv.x);
    float ey = smoothstep(0.0, 0.010, vUv.y) * smoothstep(0.0, 0.018, 1.0 - vUv.y);
    strength *= ex * ey;

    gl_FragColor = vec4(refl * strength, 1.0);
  }
`;

export class PlanarReflection {
  /**
   * @param {object} o
   * @param {number} o.width   레인 오버레이 폭 (m)
   * @param {number} o.length  레인 오버레이 길이 (m)
   * @param {number} o.centerZ 레인 중심 z (m)
   * @param {number} o.y       반사 평면 높이 (레인 표면 바로 위, m)
   * @param {THREE.Texture|null} o.maskTexture  오일 마스크 (R = 반사 강도)
   */
  constructor({ width = 1.054, length = 18.95, centerZ = -9.475, y = 0.012, maskTexture = null, strength = 0.62, resolutionScale = 0.5, clipBias = 0.0004 } = {}) {
    this.width = width; this.length = length; this.centerZ = centerZ; this.y = y;
    this.strength = strength; this.resolutionScale = resolutionScale; this.clipBias = clipBias;
    this.enabled = true;
    this.disposed = false;
    this._firstUpdate = true;   // 첫 반사 패스에서는 섀도우 맵을 정상 생성해야 머티리얼 프로그램이 올바른 상태로 컴파일된다

    this.renderTarget = new THREE.WebGLRenderTarget(512, 256, {
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      type: THREE.HalfFloatType, depthBuffer: true, stencilBuffer: false,
      generateMipmaps: false,
    });
    this.renderTarget.texture.name = 'PlanarReflectionRT';
    this.virtualCamera = new THREE.PerspectiveCamera();
    this.textureMatrix = new THREE.Matrix4();

    const geo = new THREE.PlaneGeometry(width, length);
    this.mask = maskTexture;
    this.material = new THREE.ShaderMaterial({
      name: 'PlanarReflectionOverlay',
      uniforms: {
        tReflect: { value: this.renderTarget.texture },
        tMask: { value: maskTexture || null },
        uTextureMatrix: { value: this.textureMatrix },
        uStrength: { value: strength },
        uUseMask: { value: maskTexture ? 1.0 : 0.0 },
      },
      vertexShader: REFLECT_VERT,
      fragmentShader: REFLECT_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.name = 'PlanarReflectionLane';
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.set(0, y, centerZ);
    this.mesh.renderOrder = 4;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = true;
    this.mesh.visible = false;
    this._hidden = [];
  }

  setMask(tex) {
    this.mask = tex;
    this.material.uniforms.tMask.value = tex || null;
    this.material.uniforms.uUseMask.value = tex ? 1.0 : 0.0;
  }

  setSize(w, h, pixelRatio = 1) {
    const pr = Math.min(Math.max(pixelRatio || 1, 0.5), 2);
    const rw = Math.max(2, Math.floor(w * pr * this.resolutionScale));
    const rh = Math.max(2, Math.floor(h * pr * this.resolutionScale));
    try { this.renderTarget.setSize(rw, rh); } catch (_) {}
  }

  /** 매 프레임 호출: 거울 카메라로 반사 RT를 채운 뒤 오버레이를 켠다. */
  update(renderer, scene, camera) {
    if (this.disposed || !this.enabled || !renderer || !scene || !camera) { if (this.mesh) this.mesh.visible = false; return; }
    const scope = this.mesh;
    scope.visible = true;
    scope.updateMatrixWorld();

    _reflectorWorldPosition.setFromMatrixPosition(scope.matrixWorld);
    _cameraWorldPosition.setFromMatrixPosition(camera.matrixWorld);
    _rotationMatrix.extractRotation(scope.matrixWorld);
    _normal.set(0, 0, 1).applyMatrix4(_rotationMatrix);

    _view.subVectors(_reflectorWorldPosition, _cameraWorldPosition);
    if (_view.dot(_normal) > 0) { scope.visible = false; return; }   // camera below the plane
    _view.reflect(_normal).negate();
    _view.add(_reflectorWorldPosition);

    _rotationMatrix.extractRotation(camera.matrixWorld);
    _lookAtPosition.set(0, 0, -1).applyMatrix4(_rotationMatrix).add(_cameraWorldPosition);
    _target.subVectors(_reflectorWorldPosition, _lookAtPosition);
    _target.reflect(_normal).negate();
    _target.add(_reflectorWorldPosition);

    const vc = this.virtualCamera;
    vc.position.copy(_view);
    vc.up.set(0, 1, 0).applyMatrix4(_rotationMatrix).reflect(_normal);
    vc.lookAt(_target);
    vc.near = camera.near; vc.far = camera.far;
    vc.updateMatrixWorld();
    vc.projectionMatrix.copy(camera.projectionMatrix);

    this.textureMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0,
    );
    this.textureMatrix.multiply(vc.projectionMatrix);
    this.textureMatrix.multiply(vc.matrixWorldInverse);
    // NOTE: 정점 셰이더가 world 좌표(wp)에 곱하므로 여기서 scope.matrixWorld를 또 곱하지 않는다.

    // oblique near-plane clipping (three.js Reflector math) — clips everything below the lane plane
    _reflectorPlane.setFromNormalAndCoplanarPoint(_normal, _reflectorWorldPosition);
    _reflectorPlane.applyMatrix4(vc.matrixWorldInverse);
    _clipPlane.set(_reflectorPlane.normal.x, _reflectorPlane.normal.y, _reflectorPlane.normal.z, _reflectorPlane.constant);
    const pm = vc.projectionMatrix;
    _q.x = (Math.sign(_clipPlane.x) + pm.elements[8]) / pm.elements[0];
    _q.y = (Math.sign(_clipPlane.y) + pm.elements[9]) / pm.elements[5];
    _q.z = -1.0;
    _q.w = (1.0 + pm.elements[10]) / pm.elements[14];
    _clipPlane.multiplyScalar(2.0 / _clipPlane.dot(_q));
    pm.elements[2] = _clipPlane.x;
    pm.elements[6] = _clipPlane.y;
    pm.elements[10] = _clipPlane.z + 1.0 - this.clipBias;
    pm.elements[14] = _clipPlane.w;

    // render the mirror pass at half resolution
    const prevTarget = renderer.getRenderTarget();
    const prevXr = renderer.xr.enabled;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    const prevShadowNeeds = renderer.shadowMap.needsUpdate;
    const wasVisible = scope.visible;
    scope.visible = false;
    const hiddenPrev = this._hidden.map((o) => (o ? o.visible : false));
    for (const o of this._hidden) if (o) o.visible = false;
    renderer.xr.enabled = false;
    // 첫 반사 패스만 shadow map을 정상 갱신한다(아직 섀도우 텍스처가 없는데 program이 먼저 컴파일되면
    // 섀도우 sampler가 빈 텍스처를 받아 그릴 호가 통째로 실패한다). 이후 프레임은 본 렌더에서만 갱신해 비용을 아낀다.
    renderer.shadowMap.autoUpdate = this._firstUpdate ? prevShadowAuto : false;
    // v2.1.5: the mirror pass must not consume the shared shadow-map update flag (it is only for the main pass)
    if (!this._firstUpdate) renderer.shadowMap.needsUpdate = false;
    try {
      renderer.setRenderTarget(this.renderTarget);
      renderer.state.buffers.depth.setMask(true);
      renderer.clear();
      renderer.render(scene, vc);
      this._firstUpdate = false;
    } catch (e) {
      console.warn('[planar] reflection pass skipped', e && e.message);
      this.enabled = false;
    } finally {
      renderer.setRenderTarget(prevTarget);
      renderer.xr.enabled = prevXr;
      renderer.shadowMap.autoUpdate = prevShadowAuto;
      renderer.shadowMap.needsUpdate = prevShadowNeeds;
      scope.visible = wasVisible;
      for (let i = 0; i < this._hidden.length; i++) { const o = this._hidden[i]; if (o) o.visible = hiddenPrev[i]; }
    }
  }

  /** 반사 패스 동안 잠시 숨길 오브젝트(예: 오일 히트맵) 등록 */
  hideDuringPass(obj) { if (obj && !this._hidden.includes(obj)) this._hidden.push(obj); }

  dispose() {
    this.disposed = true;
    try { this.mesh.geometry.dispose(); } catch (_) {}
    try { this.material.dispose(); } catch (_) {}
    try { this.renderTarget.dispose(); } catch (_) {}
    try { if (this.mesh.parent) this.mesh.parent.remove(this.mesh); } catch (_) {}
  }
}
