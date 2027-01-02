# CUE & LANE — THIRD-PARTY NOTICES (v2.0 실사풍 WebGL 에셋)

v2.0에서 새로 로컬에 내려받아 사용하는 **CC0 (Public Domain / Creative Commons Zero 1.0)** 에셋 목록입니다.
모든 파일은 로그인·결제 없이 내려받을 수 있는 공개 배포처에서 직접 받아 `./assets/env/` · `./assets/textures/`에 저장했으며,
외부 핫링크나 CORS 의존은 0건입니다. 다운로드 직후 모든 파일의 바이너리 매직 헤더(`#?RADIANCE`, `FFD8FF`, `89504E47`)를 검증했습니다.

## HDRI 환경맵 (Poly Haven — CC0 1.0)

| 저장 파일 | 원본 에셋 | 배포처 | 라이선스 | 해상도/포맷 | 용도 |
|---|---|---|---|---|---|
| `assets/env/pub_billiard.hdr` | **Billiard Hall** (`billiard_hall`) | https://polyhaven.com/a/billiard_hall | CC0 1.0 | 1K `.hdr` (1,629,669 B) | 당구장 IBL · 배경 |
| `assets/env/bowling_alley.hdr` | **Cinema Lobby** (`cinema_lobby`) | https://polyhaven.com/a/cinema_lobby | CC0 1.0 | 1K `.hdr` (1,682,194 B) | 볼링장(네온 라운지) IBL |

> `bowling_alley.hdr`는 Poly Haven에 실제 볼링장 HDRI가 없어, 네온 조명·천장 패널이 있는 실내 로비 HDRI(`cinema_lobby`)를
> 볼링장 환경광으로 채택해 저장했습니다(파일명만 `bowling_alley.hdr`).

## PBR 텍스처 (Poly Haven — CC0 1.0, 1K JPG)

| 저장 파일 | 원본 에셋 | 맵 | 비고 |
|---|---|---|---|
| `assets/textures/walnut_color.jpg` · `walnut_normal.jpg` · `walnut_rough.jpg` | **Dark Wood** (`dark_wood`) · https://polyhaven.com/a/dark_wood | Diffuse / nor_gl / Rough | 당구대 월넛·마호가니 프레임 |
| `assets/textures/leather_color.jpg` · `leather_normal.jpg` · `leather_rough.jpg` | **Brown Leather** (`brown_leather`) · https://polyhaven.com/a/brown_leather | Diffuse / nor_gl / Rough | 포켓 무광 에이징 가죽 림 |
| `assets/textures/brick_color.jpg` · `brick_normal.jpg` · `brick_rough.jpg` | **Brick Wall 10** (`brick_wall_10`) · https://polyhaven.com/a/brick_wall_10 | Diffuse / nor_gl / Rough | 당구장 빈티지 벽돌 뒷벽 |
| `assets/textures/floor_color.jpg` · `floor_normal.jpg` · `floor_rough.jpg` | **Dark Wooden Planks** (`dark_wooden_planks`) · https://polyhaven.com/a/dark_wooden_planks | Diffuse / nor_gl / Rough | 당구장 어두운 원목 바닥 |
| `assets/textures/maple_color.jpg` · `maple_normal.jpg` · `maple_rough.jpg` | **Oak Wood Planks** (`oak_wood_planks`) · https://polyhaven.com/a/oak_wood_planks | Diffuse / nor_gl / Rough | 볼링 레인 메이플 판자 결 |

## PBR 텍스처 (ambientCG — CC0 1.0, 1K JPG)

| 저장 파일 | 원본 에셋 | 맵 | 비고 |
|---|---|---|---|
| `assets/textures/felt_color.jpg` · `felt_normal.jpg` · `felt_rough.jpg` | **Fabric 086** (`Fabric086`) · https://ambientcg.com/a/Fabric086 | Color / NormalGL / Roughness | 당구대 울 바이즈 천(엔진에서 토너먼트 그린으로 틴트) |

## 자체 제작 (프로젝트 소유 · CC0와 무관하게 이 프로젝트에서 생성)

| 저장 파일 | 내용 |
|---|---|
| `assets/textures/oil_pattern_mask.png` | 볼링 오일 패턴 마스크 256×1024 RGBA (R=평면 반사 강도 · G=clearcoat roughness · B=base roughness). 하우스/숏/롱 패턴은 런타임에 같은 방식으로 다시 그립니다. |
| `assets/textures/ball_scratch_roughness.png` | 당구공·볼링공 레진 미세 사용 스크래치 roughness 맵 512×512 |
| `assets/textures/pin_wear_roughness.png` | 볼링 핀 에나멜 사용감 roughness 맵 512×512 |

## 관련 코드 라이브러리

- **three.js** r188 — MIT License (저장소 `vendor/three.module.js` 등) · `Reflector` 예제의 거울 카메라·경사 클리핑 수식을 `js/planar-reflect.js`에 적용 (MIT).
- 그 밖의 모델·사운드·영상·폰트 출처는 `assets/CREDITS.md` 참고.
