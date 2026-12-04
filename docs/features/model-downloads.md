---
description: "On-device model file download: authentication, native download tickets, monthly global and per-account transfer budgets, model replacement compatibility."
---

# 기기 모델 다운로드 권한과 예산

> 옛 Android 평가 하네스 `eval-android-csv.ts`는 삭제했다. 이 문서의 재현 명령은 그 하네스가 마지막으로 있던 커밋 [`6ec1574`](https://github.com/lshwan/speely/tree/6ec15744d726d937fcaefb6b3b9ae2457f6ea567/scripts/device/android)를 체크아웃해 실행한다. 기록된 결과는 그대로다.

이 모델은 다이어리 디자인 AI에만 쓴다. 원문 읽기는 Jev가 맡으므로 모델이 없어도 가져오기는 동작한다. Qwen3-0.6B Q8_0은 현재 배포하는 가장 작은 모델이며 교체하지 않았다. 아래 기기 추론 검증 기록은 제거된 추출 경로에 대한 것이며 Android 백그라운드 작업은 더 이상 없다.

모델 파일은 `/models/extractor.gguf` 하나로 제공한다. 로그인하지 않은 GET/HEAD는 파일 확인·전송량 예약 전에 401로 거절한다. 웹 Wllama는 동일 출처 요청에 기존 HttpOnly 세션 쿠키를 사용한다. 모델 캐시 URL은 바꾸지 않는다.

네이티브 앱은 설치된 모델이 없을 때 인증·Origin·CSRF가 필요한 `POST /api/model-download-ticket`으로 60초 유효 토큰을 받는다. 토큰은 무작위 32바이트이며 서버 메모리에는 해시·세션 해시·만료 시각만 저장한다. 같은 세션에서 다시 발급하면 이전 토큰이 폐기된다. 요청 헤더 `x-speely-download-token`으로만 전달하며 URL에 넣지 않는다. 네이티브 다운로드 플러그인은 정해진 앱 서버 주소만 사용하고 리디렉션을 거절한다. 로그인 쿠키를 JS로 내보내지 않는다.

토큰의 첫 GET은 파일 검사 전에 토큰을 소모한다. HEAD는 토큰과 월간 예산을 소모하지 않는다. 서버 세션도 매번 확인하므로 로그아웃·비밀번호 변경으로 폐기된 세션의 토큰을 사용할 수 없다. 이미 시작된 전송까지 취소하는 것은 아니다. 앱 설치 실패/서버 재시작/만료 후에는 다시 설치를 시도해 새 토큰을 받는다. 메모리 티켓은 최대 1,024개이며 발급은 IP 기준 분당 5회로 제한한다.

권한 확인 뒤 기존 전체 파일 크기 예약 정책을 적용한다. Range/중단/조건부 GET도 전체 크기를 보수적으로 예약하며 기본 월간 100GiB를 넘기지 않는다. HEAD는 무료다. 이미 받은 로컬 파일은 계속 사용할 수 있다. 계정별 기본 월간 5GiB도 적용한다. 세션·기기·일회용 토큰을 바꾸어도 같은 사용자 ID의 예약량을 합산한다. 한 계정이 개인 한도에 도달하면 전체 예약량은 더 늘어나지 않으며, 다른 계정은 남은 전체 한도에서 받을 수 있다. 여러 계정을 만드는 남용과 실제 배포 환경 검증은 남아 있다.

검증: `npx vitest run tests/server/model-downloads.test.ts` 8개. 동시 전송 한도, Range·HEAD, 재시작과 월 경계, 파일 부재, 잘못된 운영 설정, 익명/CSRF 거절, 토큰 1회 동시 소비·로그아웃·만료·교체·위조·교차 출처 요청 차단을 실제 Fastify/SQLite와 작은 시험 파일로 검증한다. 이 시험을 실제 639MB 네이티브 설치나 모델 추론 검증으로 보고하지 않는다. 해당 연동 회귀는 별도 실행한다.

2026-09-09 Android 35 전용 에뮬레이터 실제 검증 통과: `npx tsx scripts/device/android/eval-android-download.ts`. 시험은 이 전용 기기의 모델 캐시만 지우고, 실제 639,446,688바이트 설치(플러그인 SHA-256 검증 포함) → 기기 모델 합성 원문 추론 → 확인 등록을 수행한다. 별도 SQLite에서 전체 파일 예약 1회와 정확한 9,000원 거래 1건을 확인했다. `reports/android-download-eval.json`. iOS 신규 설치 및 웹 실제 모델 다운로드 회귀 결과는 별도이며 실기기/운영 HTTPS 검증은 남아 있다.

iOS 18.1 시뮬레이터에서도 신규 설치→실제 기기 추론→저장을 확인했다(`reports/ios-download-persistence.json`, `.cache/ios-1788883206237.xcresult`). 전용 시뮬레이터 부팅 후 앱 데이터 컨테이너의 `Library/Application Support/SpeelyModels/extractor-v1.gguf`만 제거한 뒤 `SPEELY_IOS_SUITE=local SPEELY_RUBY=/Users/iseunghwan/.rbenv/shims/ruby npx tsx scripts/device/ios/eval-ios.ts` 및 `npx tsx scripts/device/ios/verify-ios-download.ts`를 실행했다. 독립 검증기는 실제 전체 파일 예약 1회와 6,500원/9,000원 두 거래를 확인한다. 첫 실행에서는 저장 후 화면 합계가 갱신되지 않아 실패했고, 그 원인은 아직 확정되지 않았다. 재시험 통과만으로 간헐적 갱신 문제 해결을 선언하지 않는다. 위 명령은 이전 `eval-ios.ts` 기록이다. 지금의 `npx tsx scripts/device/ios/ios-suite.ts --only local`은 원문을 실제 Jev로 읽으므로 기기 모델 다운로드는 다시 확인하지 않는다.

웹 실제 인증 다운로드 회귀도 통과했다. `SPEELY_REAL_MODEL=1 npx playwright test tests/e2e/local-model.spec.ts --project=desktop -g 'real browser model extracts'`는 새로운 브라우저 컨텍스트의 실제 다운로드 200과 추론, 재가져오기 중복 방지를 확인한다. `.cache/checkpoint40-web-model.log`, 1개/3.0분 통과.

위 기록의 `eval-android-download.ts`와 `local-model.spec.ts`는 원문 읽기를 Jev로 옮기면서 삭제했고, `verify-ios-download.ts`는 Jev 읽기와 저장을 확인하는 `verify-ios-local.ts`로 바꿨다. 지금 원문 읽기의 실제 회귀는 `tests/e2e/csv-model.spec.ts`와 `scripts/device/android/eval-android-csv.ts`다.


## 계정별 한도 (체크포인트 49)

전체 한도와 사용자 한도를 같은 SQLite 트랜잭션에서 확인·예약한다. 사용자 집계에는 사용자 ID·UTC 달·예약 바이트·요청 수만 저장하며 원문이나 사용 내역을 추가 수집하지 않는다. 세션 재발급과 서버 재시작으로 초기화되지 않는다. HEAD·권한 거절·파일 부재·한도 거절은 개인 한도를 쓰지 않는다. Range/중단/조건부 GET은 기존 전체 한도와 같이 파일 전체 크기를 예약한다. 개인/전체 한도 거절은 429와 다음 UTC 달까지의 Retry-After를 보낸다.

`SPEELY_MODEL_USER_MONTHLY_BYTES` 기본값은 `5368709120`(5GiB)다. 현재 기본 파일 기준 완전한 크기 예약 8회까지이며 다운로드 성공 8회를 보장하는 수치는 아니다. `0`이면 개인별 새 다운로드를 중단한다. 기존 전역 월간 예약량을 보존하며, 계정별 기록은 이 기능 적용 시점부터 쌓인다. 과거 전송의 사용자별 분포를 소급 추정하지 않는다. 작은 시험 파일을 이용한 Fastify/SQLite 검사 8개 통과 결과는 `.cache/checkpoint49-download-budget.log`에 있다. 실제 기기/운영 HTTPS 회귀 결과는 별도로 확인한다.


추가 실제 웹 연동: `reports/browser-user-download-budget.json`은 새 Chromium 프로필의 639,446,688바이트 인증 다운로드 뒤 별도 SQLite에서 전역·개인 사용량이 각각 같은 크기 1회로 기록되었음을 확인한다. 이 실행의 표 추출 자체는 실패했으며 다운로드 연동 통과와 구분한다.

## 2026-09-23 후보 모델 교체 전 호환성 점검

현재 `/models/extractor.gguf`는 기본 Qwen0.6B 파일을 전송한다. Android/iOS 다운로드 플러그인은639446688바이트와 SHA `9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031`을 검사하며, Android 추론과 백그라운드 작업도 같은 크기와 `extractor-v1.gguf` 경로를 사용한다. 웹 모델 캐시도 이 공용 URL에 연결된다. 후보 multitask 모델은639446976바이트와 다른 SHA이므로 **서버에서 기존 파일만 바꾸면 기존 설치본의 검증과 충돌한다.** 현재 서버 파일과 클라이언트 기본 모델을 교체하지 않았다.

후속 구현은 별도 버전 URL·네이티브 파일명·크기/SHA를 함께 도입하고 기존 URL의 기존 바이트를 보존해야 한다. 새 버전도 동일한 로그인/1회 토큰·로그아웃 재검증·전체/개인 전송 한도를 적용해야 한다. 다운로드 중단이나 해시 불일치가 기존 정상 모델/초안/수집 대기함을 손상시키지 않는지, 앱 업데이트 후 브라우저/Android/iOS 캐시가 맞는 버전을 사용하는지 검증해야 한다. 이는 현재 발견한 배포 경계와 후속 작업이며 구현 완료 기록이 아니다. 후보의 데스크톱/WASM/JNI 정확도 근거는 `local-training-experiment.md`를 따른다.
