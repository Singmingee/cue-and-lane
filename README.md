# CUE &amp; LANE — 🎱 3D 당구 &amp; 🎳 3D 볼링 (v1.0)

일반 오락실 감성의 실사 3D 당구·볼링 웹 게임. 외부 CDN 없이 저장소 안의 `vendor/`(three.js 0.188.0 · Rapier3D 0.21.0)만으로 동작하며 GitHub Pages로 서빙됩니다.

- 라이브: https://singmingee.github.io/cue-and-lane/
- 에셋 출처/라이선스: [`assets/CREDITS.md`](assets/CREDITS.md)

## 🎱 3D 당구
- **모드 5종**: 8볼 · 9볼 · 3쿠션(캐롬) · 4구(캐롬) · 프리 연습. 상대: AI(쉬움/보통/어려움) · 2인 로컬 · 혼자.
- **물리**: `js/pool-physics.js` — 해석적 **Event-Driven TOI(Time-Of-Impact)** 엔진. 매 순간 가장 빠른 충돌(공↔공 · 공↔쿠션 세그먼트 · 포켓 턱 원호 · 포켓 홀)을 수학적으로 구해 그 시각으로 전진·해소하므로 터널링이 없습니다.
  - 슬라이딩→롤링 마찰 전이, Follow/Draw(상·하 당점), 사이드 English(쿠션 반사각·스핀 소모), 공↔공 throw, 포켓 턱(jaw) 원호·깔때기 캡처, 낙하 애니메이션.
  - 반지름: 포켓볼 `0.028575 m` · 캐롬 `0.03075 m` — **메쉬와 물리 반지름 1:1**.
- **실사 모델**: `pool_table.glb`(fizyman, CC BY 4.0) 실측 펠트 높이 `y=0.7614 m`·쿠션 6면(±0.584 × ±1.144 m)·포켓 6개 중심을 해석 물리와 1:1 정렬. `billiard_balls.glb`(György Pejović CC BY 4.0) 1~15번 공 개별 추출·정규화, 흰 큐볼은 절차적 텍스처. `pool_table_light.glb`(Iristhepie CC BY 4.0) 3구 펜던트. 배경·조명은 Poly Haven `billiard_hall` HDRI(CC0).
- **조작**: 드래그=조준 · 탭=조준점 · SHOOT 길게 눌러 파워 · 당점 미니 공 · 📷 3D↔탑뷰 · 두 손가락/우클릭 드래그 오빗. 예상 궤적선(수구 진행 + 고스트볼 + 목적구/수구 방향) 실시간 표시, 3D 큐대 후퇴→타격 애니메이션, AI 대전, 볼인핸드 탭 배치.

## 🎳 3D 볼링
- **모드**: 클래식 10프레임(혼자 · AI 대전 · 2인 로컬) · 스페어 챌린지(6-10 · 3-10 · 5-7 · 4-7-10 · 7-10, 5단계).
- **물리**: `js/bowling-physics.js` — **Rapier3D 0.21.0**.
  - 핀 10개 = USBC 13단 프로파일 **ConvexHull(16각)** 콜라이더. `pinLatheProfile()`의 `LatheGeometry` 메쉬와 같은 스테이션·같은 반지름(1:1 히트박스).
  - 저중심 CG `0.1468 m`, 실측 관성 `0.0142 kg·m²`, 반발 `e=0.670`, 질량 `1.588 kg`.
  - 공 CCD(`setCcdEnabled`), `timestep=1/240`(60fps당 4 서브스텝), `numSolverIterations=10`.
  - 투구 전 핀 10개 완전 sleep 고정(5초 방치 변위 0 mm), 공 접촉 시 개별 기상 → 연쇄 도미노. 2구째는 기울기 ≥60°/데크 이탈 기준으로 쓰러진 핀만 제거·서 있는 핀 리스폿.
  - 레인 마찰 3구간(오일 0.045 / 트랜지션 0.075 / 드라이 0.13) → **훅(커브)** 발생.
- **실사 모델**: `bowling_alley.glb`(Lazanja, CC BY 4.0) 멀티레인 볼링장을 실측 레인 위치에 정렬(선택 레인 메시 제거 후 같은 중심선·파울라인·표면 높이에 상세 레인 구축). `bowling_ball.glb`(MSerdar Tekin, CC BY 4.0) 반지름 `0.1085 m` 정규화.
- **연출**: 스윕 래크·리세터·볼 리턴 3D 애니메이션, 다이나믹 추적 카메라 → 임팩트 뷰(슬로모션), 레트로 CRT 전광판(Ping `Monitor.png` 프레임 + 실시간 10프레임 점수판 + 3D 모니터), 그리고 **STRIKE / DOUBLE / TURKEY / SPARE / GUTTER / SPLIT 6종 개그 애니메이션**(Canvas 2D + OpenGameArt `M_*.bmp` + Kenney 파티클 + 아나운서 보이스).
- **조작**: 화면 위로 스와이프(파워·방향) 또는 슬라이더(위치·파워·방향·훅) + THROW.

## 오디오
- 실녹음 CC0(Freesound) + OpenGameArt 아나운서(CC BY 4.0) + Kenney/OpenVFX(CC0). Web Audio API, 첫 터치 언락, 속도 비례 볼륨·피치(당구 클랙 약/중/강, 볼링 굴림 루프 속도 연동), 음소거 토글.

## 구조
```
index.html            로비·메뉴·HUD·CRT
css/style.css         반응형(1024×768 · 390×844 · 844×390 · safe-area)
js/main.js            렌더러/환경/화면 전환/HUD 배선
js/pool-physics.js    당구 해석 TOI 물리 (Node 테스트 가능)
js/pool-rules.js      8볼·9볼·3쿠션·4구·연습 규칙 + AI
js/pool-scene.js      당구 3D 씬·입력·카메라·큐 애니메이션
js/bowling-physics.js Rapier 볼링 물리 (Node 테스트 가능)
js/bowling-rules.js   10프레임 채점 · 스페어 챌린지
js/bowling-scene.js   볼링 3D 씬·핀세터·카메라
js/crt.js             CRT 전광판 + 빅쇼 애니메이션 6종
js/audio.js           Web Audio 매니저
vendor/               three.js 0.188.0 · rapier3d-compat 0.21.0 (로컬 번들)
assets/               models(경량 WebP GLB) · tex · hdr · sfx · ui · fx · CREDITS.md
```

## 테스트 (`/workspace/cue-and-lane-qa/`)
- `test_pool_physics.mjs` — 브레이크(터널링 0·이탈 0·중첩 ≤0.5 mm·NaN 0), 1:1 탄성 충돌 운동량, Draw/Follow, English, 포켓 캡처, 캐롬.
- `test_pool_rules.mjs` — 8볼 그룹/파울/조기 8번, 9볼 최저번호·9번 승리, 3쿠션≥3, 4구 득점/파울, AI.
- `test_bowling_physics.mjs` — 5초 방치 변위 <0.5 mm, 포켓 정타 10/10 연쇄, 10 m/s 터널링 0, 거터, 2구 리스폿, USBC 1:1 히트박스.
- `qa_*.py` — Playwright(SwiftShader) 라이브/로컬 브라우저 검증 + 스크린샷.
