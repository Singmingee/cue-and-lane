# CUE & LANE v2.0 — PBR 텍스처 · HDRI 가이드

v2.0은 `./assets/env/`의 HDRI 2종과 `./assets/textures/`의 CC0 PBR 세트를 자동으로 불러옵니다.
파일이 없거나 깨져 있으면 **절차적 폴백(기존 v1.9.6 소재)** 으로 조용히 내려가 장면이 깨지지 않습니다.
모든 경로는 GitHub Pages 서브패스(`/cue-and-lane/`)에서 안전한 **상대 경로 `./assets/...`** 를 사용합니다.

## 1. HDRI 환경맵 (`assets/env/`)

| 파일명 | 해상도·포맷 | 현재 출처 (CC0) | 교체 검색 키워드 | 용도 |
|---|---|---|---|---|
| `pub_billiard.hdr` | 1K `.hdr` (Radiance RGBE) | Poly Haven `billiard_hall` | Poly Haven "billiard hall", "warm bar", "pub" · indoor / artificial light | 당구장 IBL + 배경 |
| `bowling_alley.hdr` | 1K `.hdr` | Poly Haven `cinema_lobby` | Poly Haven "cinema lobby", "neon", "arcade" · indoor / artificial light | 볼링장 IBL (반사·환경광) |

- 라이선스: **CC0 1.0** (Poly Haven 전 에셋 CC0). 로그인/결제 불필요.
- 다운로드: https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/&lt;asset&gt;_1k.hdr
- 형식 검증: 첫 바이트가 `#?RADIANCE`(또는 `#?RGBE`)인지 확인. 404 HTML이면 로드가 실패하고 폴백 PMREM이 대신 생성됩니다.
- 추천 해상도: 1K (모바일 메모리 고려). 2K 이상으로 바꿔도 로더가 그대로 읽습니다.

## 2. CC0 PBR 텍스처 (`assets/textures/`)

| 파일 접두사 | 맵 파일 | 현재 출처 (CC0) | 검색 키워드 | 라이선스 | 적용 대상 |
|---|---|---|---|---|---|
| `felt_` | `_color.jpg` · `_normal.jpg` · `_rough.jpg` | ambientCG `Fabric086` | "felt", "wool fabric", "baize" | CC0 | 당구대 울 천 · 쿠션 · 캐롬 천 (그린/블루로 틴트) |
| `walnut_` | `_color.jpg` · `_normal.jpg` · `_rough.jpg` | Poly Haven `dark_wood` | "dark wood", "walnut veneer", "mahogany" | CC0 | 당구대 월넛/마호가니 프레임 · 캐롬 레일 |
| `leather_` | `_color.jpg` · `_normal.jpg` · `_rough.jpg` | Poly Haven `brown_leather` | "brown leather", "aged leather" | CC0 | 포켓 무광 에이징 가죽 림 |
| `brick_` | `_color.jpg` · `_normal.jpg` · `_rough.jpg` | Poly Haven `brick_wall_10` | "dark brick wall", "vintage brick" | CC0 | 당구장 빈티지 벽돌 뒷벽 |
| `floor_` | `_color.jpg` · `_normal.jpg` · `_rough.jpg` | Poly Haven `dark_wooden_planks` | "dark wooden planks", "old wood floor" | CC0 | 당구장 어두운 원목 바닥 |
| `maple_` | `_color.jpg` · `_normal.jpg` · `_rough.jpg` | Poly Haven `oak_wood_planks` | "oak wood planks", "maple lane", "coated pine" | CC0 | 볼링 레인 메이플 판자 결 |
| `oil_pattern_mask.png` | 256×1024 RGBA | 자체 생성 (절차적) | — | 프로젝트 | 오일 패턴 마스크 — R=평면 반사 강도 · G=clearcoat roughness · B=base roughness |
| `ball_scratch_roughness.png` | 512×512 (grayscale) | 자체 생성 (절차적) | — | 프로젝트 | 당구공·볼링공 레진 미세 스크래치 roughnessMap |
| `pin_wear_roughness.png` | 512×512 (grayscale) | 자체 생성 (절차적) | — | 프로젝트 | 볼링 핀 에나멜 사용감 roughnessMap |

- 해상도/포맷: 1K JPG(Color=RGB sRGB, Normal=OpenGL `+Y`, Rough=grayscale). 2K로 바꿔도 됩니다(모바일은 1K 권장).
- Poly Haven 텍스처 받는 주소: `https://api.polyhaven.com/files/<asset>` → `Diffuse` / `nor_gl` / `Rough` 의 `1k.jpg` URL.
- ambientCG 텍스처 받는 주소: `https://ambientcg.com/get?file=Fabric086_1K-JPG.zip` (`_Color.jpg`, `_NormalGL.jpg`, `_Roughness.jpg`).
- 없는 부위의 수동 보충 예시: 마블 레진 볼링공 알베도 `bowling_ball_marble.jpg`(2:1 equirect, 1024×512, sRGB)을 넣으면 절차적 마블 대신 쓸 수 있게 확장할 수 있습니다(현재는 절차적 1024×512 마블 사용).
- 파일을 바꾼 뒤에는 `?v=` 쿼리(현재 `2.0`)를 올리거나 브라우저 캐시를 지워 주세요.

## 3. 로더 동작 (`js/pbr-env.js`)

1. `pub_billiard.hdr` · `bowling_alley.hdr`를 `HDRLoader`(three r188에서 `RGBELoader`는 이 클래스의 폐기 별칭)로 비동기 로드 →
   `PMREMGenerator.fromEquirectangular()` 로 IBL 큐브맵 생성.
2. 실패/타임아웃(20 s) 시 HDRI별 실내 조명 패널을 절차적으로 만든 고해상도 PMREM 폴백 사용.
3. 텍스처 세트는 개별 `TextureLoader.loadAsync` — 실패한 파일은 `null`로 두고 기존 절차적 CanvasTexture 유지.
4. 로드 결과는 `window.__pbr` (`{ env: { pool: 'hdr'|'fallback', bowl: ... }, textures: {...}, loaded, total }`)로 확인할 수 있습니다.
