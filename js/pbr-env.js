/*
 * CUE & LANE v2.0 — 실사풍 PBR 에셋 매니저
 *  · HDRI 환경맵(IBL): ./assets/env/pub_billiard.hdr · ./assets/env/bowling_alley.hdr → RGBELoader → PMREMGenerator
 *    (파일 없음/실패 시에도 깨짐 0건: 정교한 실내 조명 패널 폴백 PMREM 생성)
 *  · CC0 PBR 텍스처: ./assets/textures/* (1K JPG · 절차적 마스크 PNG) → 자동 로드, 실패 항목은 null → 절차적 폴백 유지
 *  · 모든 경로는 GitHub Pages 서브패스(/cue-and-lane/) 안전한 상대 경로 ./assets/... 사용
 *  · 외부 핫링크 / CORS 의존 0건 (모든 파일 로컬)
 */
import * as THREE from 'three';
// three r188: RGBELoader.js is a deprecated alias that only console.warns and extends HDRLoader → import HDRLoader directly
import { HDRLoader as RGBELoader } from '../vendor/jsm/loaders/HDRLoader.js';

export const ENV_FILES = {
  pool: './assets/env/pub_billiard.hdr',
  bowl: './assets/env/bowling_alley.hdr',
};

export const PBR_FILES = {
  // v2.1.5 (#49938): the textures each scene really uses are WebP q90 (visually lossless at 1024², 65–80 % smaller)
  feltColor: 'felt_color.webp', feltNormal: 'felt_normal.webp', feltRough: 'felt_rough.jpg',
  walnutColor: 'walnut_color.webp', walnutNormal: 'walnut_normal.webp', walnutRough: 'walnut_rough.webp',
  leatherColor: 'leather_color.webp', leatherNormal: 'leather_normal.webp', leatherRough: 'leather_rough.jpg',
  brickColor: 'brick_color.webp', brickNormal: 'brick_normal.webp', brickRough: 'brick_rough.jpg',
  floorColor: 'floor_color.webp', floorNormal: 'floor_normal.jpg', floorRough: 'floor_rough.jpg',
  mapleColor: 'maple_color.webp', mapleNormal: 'maple_normal.jpg', mapleRough: 'maple_rough.jpg',
  oilMask: 'oil_pattern_mask.png',
  ballScratch: 'ball_scratch_roughness.webp',
  pinWear: 'pin_wear_roughness.webp',
};
/** v2.1.5 (#49938) — only the textures a sport's scene actually binds are fetched (lazy, per sport). */
export const SPORT_TEXTURES = {
  pool: ['feltColor', 'feltNormal', 'walnutColor', 'walnutNormal', 'walnutRough', 'leatherColor', 'leatherNormal', 'brickColor', 'brickNormal', 'floorColor', 'ballScratch'],
  bowl: ['mapleColor', 'pinWear', 'ballScratch'],
};
export const SPORT_KEYS = { pool: ['pool'], bowl: ['bowl'] };
const COLOR_KEYS = new Set(['feltColor', 'walnutColor', 'leatherColor', 'brickColor', 'floorColor', 'mapleColor']);
const CLAMP_KEYS = new Set(['oilMask']);
const TEX_DIR = './assets/textures/';

function withTimeout(promise, ms, label) {
  let t = 0;
  return Promise.race([
    promise.finally(() => clearTimeout(t)),
    new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout ' + label)), ms); }),
  ]);
}

/** 파일 없음/실패 시에도 장면이 무너지지 않는 실내 조명 패널 → PMREM 환경맵 (깨짐 0건). */
function makeFallbackEnv(renderer, kind) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const es = new THREE.Scene();
  es.background = new THREE.Color(kind === 'pool' ? 0x14100c : 0x04060b);
  const panel = (hex, k, w, h, pos, rot) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k), side: THREE.DoubleSide }));
    m.position.set(pos[0], pos[1], pos[2]); if (rot) m.rotation.set(rot[0], rot[1], rot[2]); es.add(m);
    return m;
  };
  if (kind === 'pool') {
    // 당구장: 천장 펜던트 3등(따뜻한 전구) + 우드 벽 간접조명 + 어두운 바닥
    panel(0xffe2b4, 2.6, 0.32, 1.8, [0, 2.6, -0.62], [Math.PI / 2, 0, 0]);
    panel(0xffe2b4, 2.6, 0.32, 1.8, [0, 2.6, 0], [Math.PI / 2, 0, 0]);
    panel(0xffe2b4, 2.6, 0.32, 1.8, [0, 2.6, 0.62], [Math.PI / 2, 0, 0]);
    panel(0xffb066, 0.7, 6, 0.5, [0, 1.2, -3.4], [0, 0, 0]);
    panel(0x8fb4ff, 0.45, 2.5, 0.4, [-3.2, 1.5, -1.6], [0, Math.PI / 2, 0]);
    panel(0xffa860, 0.5, 3.0, 0.5, [3.2, 1.4, 0.9], [0, -Math.PI / 2, 0]);
    panel(0x3a2618, 0.35, 8, 8, [0, -1.2, 0], [-Math.PI / 2, 0, 0]);
  } else {
    // 볼링장: 천장 웜 스트립 + 사이언 네온 월 + 어두운 바닥
    panel(0xffd9a6, 1.15, 1.3, 18, [0, 3.0, -8], [Math.PI / 2, 0, 0]);
    panel(0xffcf94, 0.75, 0.45, 16, [-1.5, 2.9, -8], [Math.PI / 2, 0, 0]);
    panel(0xffcf94, 0.75, 0.45, 16, [1.5, 2.9, -8], [Math.PI / 2, 0, 0]);
    panel(0x36d6ff, 0.9, 0.2, 16, [-2.5, 1.2, -8], [0, Math.PI / 2, 0]);
    panel(0x36d6ff, 0.9, 0.2, 16, [2.5, 1.2, -8], [0, -Math.PI / 2, 0]);
    panel(0xffa860, 0.7, 2.4, 0.5, [0, 2.7, 1.8], [Math.PI / 2, 0, 0]);
  }
  const rt = pmrem.fromScene(es, 0.04);
  try {
    es.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
    pmrem.dispose();
  } catch (_) {}
  return rt.texture;
}

/** HDRI 1개 로드 → PMREM. 실패하면 정교한 폴백 PMREM. 항상 { texture, source, file } 반환. */
async function loadEnv(renderer, kind, file) {
  const loader = new RGBELoader();
  try {
    const hdr = await withTimeout(loader.loadAsync(file), 20000, file);
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    hdr.colorSpace = THREE.LinearSRGBColorSpace;
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const rt = pmrem.fromEquirectangular(hdr);
    try { pmrem.dispose(); } catch (_) {}
    // 원본 equirect HDR은 PMREM으로 구워졌으니 GPU 메모리에서 해제
    try { hdr.dispose(); } catch (_) {}
    return { texture: rt.texture, source: 'hdr', file };
  } catch (e) {
    console.warn('[pbr] HDRI 적용 실패 → 실내 조명 폴백 환경맵 사용', kind, e && e.message);
    try { return { texture: makeFallbackEnv(renderer, kind), source: 'fallback', file }; } catch (e2) {
      console.warn('[pbr] fallback env failed', e2);
      return { texture: null, source: 'none', file };
    }
  }
}

/**
 * v2.0 부트스트랩: HDRI 2종 + CC0 PBR 텍스처 세트 로드.
 * @returns {Promise<{env:{pool:object,bowl:object}, textures:Object<string,THREE.Texture|null>, meta:object}>}
 */
export async function loadPbrAssets(renderer, { onProgress = null, sport = 'all' } = {}) {
  const report = (frac, label) => { try { if (onProgress) onProgress(Math.max(0, Math.min(1, frac)), label || ''); } catch (_) {} };
  const maxAniso = Math.min(8, (renderer && renderer.capabilities && renderer.capabilities.getMaxAnisotropy()) || 4);
  const envKinds = sport === 'pool' ? ['pool'] : sport === 'bowl' ? ['bowl'] : ['pool', 'bowl'];
  const texKeys = sport === 'pool' ? SPORT_TEXTURES.pool.slice() : sport === 'bowl' ? SPORT_TEXTURES.bowl.slice() : Object.keys(PBR_FILES);
  report(0, '환경광 불러오는 중');
  const envJobs = {};
  for (const k of envKinds) envJobs[k] = loadEnv(renderer, k, ENV_FILES[k]);
  report(0.2, '환경광 불러오는 중');

  const tl = new THREE.TextureLoader();
  let done = 0;
  const textures = {};
  const status = {};
  const jobs = texKeys.map(async (key) => {
    const file = TEX_DIR + PBR_FILES[key];
    try {
      const t = await withTimeout(tl.loadAsync(file), 20000, file);
      t.colorSpace = COLOR_KEYS.has(key) ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = CLAMP_KEYS.has(key) ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
      t.anisotropy = maxAniso;
      t.needsUpdate = true;
      textures[key] = t; status[key] = 'ok';
    } catch (e) {
      textures[key] = null; status[key] = 'missing';
      console.warn('[pbr] texture missing → procedural fallback:', key, file);
    }
    done++;
    report(0.2 + 0.65 * (done / Math.max(1, texKeys.length)), '텍스처 준비');
  });
  await Promise.all(jobs);
  const env = {};
  for (const k of envKinds) env[k] = await envJobs[k];
  report(1, '환경광 준비 완료');
  return {
    env,
    textures,
    meta: {
      env: Object.fromEntries(envKinds.map((k) => [k, env[k].source])), files: ENV_FILES,
      textures: status,
      loaded: texKeys.filter((k) => status[k] === 'ok').length,
      total: texKeys.length,
      sport,
    },
  };
}

/** PBR 텍스처를 원하는 타일 수로 복제(이미지 공유, GPU 업로드만 별도). tex 가 없으면 null. */
export function tiled(tex, rx = 1, ry = 1) {
  if (!tex) return null;
  const t = tex.clone(); t.needsUpdate = true;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  return t;
}
