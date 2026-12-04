---
description: "Encrypted transaction submission outbox (IndexedDB AES-GCM): retries after lost responses without duplicates, stale-writer protection, iOS Keychain and Android process-kill checks."
---

# 암호화된 거래 등록 대기함

> 옛 Android 평가 하네스 `eval-android-outbox.ts`는 삭제했다. 이 문서의 재현 명령은 그 하네스가 마지막으로 있던 커밋 [`6ec1574`](https://github.com/lshwan/speely/tree/6ec15744d726d937fcaefb6b3b9ae2457f6ea567/scripts/device/android)를 체크아웃해 실행한다. 기록된 결과는 그대로다.

검증한 거래를 서버로 보내기 전에 IndexedDB에 AES-GCM으로 암호화해 보관한다. 원문 대신 검증된 거래, 중복 판정 선택, 수집 항목 ID를 저장한다. 배치 ID와 거래 ID는 재전송 시 유지한다. 서버 저장 뒤 응답이 유실되어도 새로고침 후 가져오기 창에서 보관 요청을 확인하고 다시 보낼 수 있다.

계정·그룹·요청 ID·수정 번호를 인증 부가 데이터로 묶는다. 낡은 창에서 덮어쓰기/삭제하면 수정 번호 검사로 거절한다. 다른 계정·그룹의 요청은 복구 목록에 표시하지 않는다. 서버 권한 검사는 별도로 적용한다. 확실한 입력 오류는 대기 요청을 제거하고 수정으로 돌아가며, 결과가 불확실한 오류는 요청을 보존한다. 중복 확인 응답도 보존한다. 사용자가 기기 보관 요청을 삭제해도 서버에 이미 저장된 거래는 삭제하지 않는다.

웹·Android WebView 키는 계정별 non-extractable CryptoKey로 같은 출처의 IndexedDB에 저장한다. 이것은 브라우저 저장소에서 거래가 평문으로 남는 것을 줄이는 조치이며 하드웨어 KeyStore 보장이나 같은 출처의 악성 코드/XSS에 대한 보호가 아니다. 계정별 필터 역시 클라이언트 저장소의 접근 제어를 대신하지 않는다. 앱 삭제/브라우저 데이터 삭제 시 복구 요청과 키가 유실될 수 있다.

## 재현

- `npm run typecheck`
- `npm test`
- `npm run build`
- `npx playwright test tests/e2e/core.spec.ts`
- macOS + Xcode + CocoaPods: `npx tsx scripts/device/ios/ios-suite.ts --only outbox` (전용 시뮬레이터·임시 서버·검증기까지 실행, 기록은 `reports/ios-suite/<실행>/outbox/`)

웹 E2E는 실제 API가 저장한 응답을 차단한 뒤 페이지를 새로고침하고 복구·재전송한다. 별도 테스트는 실제 IndexedDB에서 계정/그룹 필터, 낡은 수정 번호의 덮어쓰기/삭제 거절, 암호문 변조 시 인증 실패를 검사한다. 이 테스트에는 모델 추론이 없다.

iOS 하네스는 격리된 실제 API/SQLite 앞에 시험용 HTTP 프록시를 둔다. 거래 저장 성공 응답을 끝까지 받은 후 클라이언트 연결을 끊는다. 앱 재실행의 `/api/me`가 관측되기 전에는 자동 네트워크 재시도가 결과를 가리지 않도록 성공 응답 차단을 유지한다. XCTest는 실제 앱 프로세스를 종료·재실행하고 보관 요청을 재전송한다. 별도 검증기는 동일 실행의 DB에서 정확히 한 거래인지 확인한다. 실행 결과는 `reports/ios-suite/<실행>/outbox/`의 report.json과 verification.json을 확인한다.

## 남은 범위

완전한 오프라인 시작/등록, 추출 전 편집 초안, 실기기 데이터 잔존/용량/삭제 정책은 별도 작업이다. iOS 시뮬레이터의 통과를 실제 iPhone 전체 지원이나 오프라인 기능 완료로 해석하지 않는다.

## iOS Keychain 수정

iOS 실제 시험에서 CryptoKey를 IndexedDB로 저장할 때 `The object can not be cloned` 오류가 나 전송 전에 멈췄다. `reports/ios-outbox-key-clone-failure.json`과 동일 이름의 PNG에 실패를 보존했다. iOS는 별도 `NativeOutboxCrypto` 브리지에서 계정별 AES-256 키를 Keychain의 `WhenUnlockedThisDeviceOnly` 항목으로 보관하도록 수정했다. 키 원문은 JavaScript로 내보내지 않고, CryptoKit에서 메타데이터 인증을 포함한 암·복호화를 수행한다. IndexedDB에는 암호문과 nonce·범위 메타데이터만 보관한다. 기존 웹 경로의 키를 평문으로 내보내는 우회는 추가하지 않았다.

수정 후 실제 iOS 앱 종료/복구 시험은 `.cache/ios-outbox-keychain-run.log`에서 진행하며 통과 전에는 미검증이다. 웹·모바일 브라우저의 복구/변조/수정 번호 회귀 시험 4개는 통과했다. Keychain 접근 가능성은 잠금 상태에 영향을 받으며, 같은 출처 악성 코드가 브리지를 호출하는 위험까지 막는 것은 아니다. 기기 초기화·앱 삭제·키 잔존 정책과 실기기 검증은 남아 있다.

시뮬레이터 재시험에서 Keychain이 `-34018`(application-identifier/keychain-access-groups 권한 없음)을 반환한 것을 securityd 로그로 확인했다. 하네스의 무서명 빌드를 시뮬레이터 전용 ad-hoc 서명으로 바꾸고 Debug/iphonesimulator 조건에만 `SpeelyUITests/Simulator.entitlements`를 적용한다. `SPEELYTEST`는 시험용 식별자이며 실제 팀/배포 인증서가 아니다. 실제 기기·스토어 서명 설정은 여전히 별도 준비 사항이다.

## Android 실제 프로세스 종료 검증

`npx tsx scripts/device/android/eval-android-outbox.ts`가 Android 35 전용 에뮬레이터에서 통과했다. 합성 8,100원 거래를 실제 API/SQLite가 저장한 뒤 응답을 차단하고, `am force-stop`/재실행 후 암호화된 대기 요청을 복구·재전송했다. DB 한 건 및 대기 요청 제거를 확인했다. 모델 추론은 포함하지 않는다. 결과: `reports/android-outbox-eval.json`.

하네스는 미리 부팅한 `emulator-5556`(작업 전용 `Speely_Test_API35`)을 대상으로 실행한다. 새 격리 DB/API와 시험용 프록시를 만들고, Android만 native sync한 뒤 JDK 21로 APK를 빌드·설치한다. 실행 중인 iOS 시험 앱의 프로젝트 자산을 다시 복사하지 않도록 `SPEELY_NATIVE_PLATFORM=android`를 사용한다. SDK/JDK 경로는 현재 macOS 환경 기준으로 스크립트에 명시되어 있다. 종료 시 API/프록시/adb reverse는 정리하며 에뮬레이터 종료는 실행자가 맡는다. 생성 APK는 종료된 시험 API를 가리키므로 사용자 베타 배포 빌드로 제공하지 않는다.

Android 하네스의 ADB 명령 대기는 기본 60초이며 `SPEELY_ADB_TIMEOUT_MS`로 1~60초 범위를 설정할 수 있다. 빌드 명령에는 10분 상한을 둔다. `SPEELY_ANDROID_OUTBOX_REPORT`로 실패 시험을 성공 결과와 다른 파일에 기록할 수 있다. 기기 미연결 상태에서 1초 ADB 상한을 적용한 실제 실패 시험이 제한 시간 내 종료했고, 별도 보고서와 격리 API 프로세스 종료를 확인했다(`reports/android-outbox-no-device-verification.json`). 빌드가 띄운 모든 하위 프로세스의 강제 종료까지 검증한 것은 아니다.

## iOS 완료된 복구 시험

Keychain/시뮬레이터 entitlement 수정 후 `reports/ios-outbox-eval.json`의 `testImportOutboxRestart`가 통과했다. 실제 서버의 저장 응답 1개를 차단하고 앱 종료/재실행 후 보관 요청을 복구·재전송했다. `npx tsx scripts/device/ios/verify-ios-outbox.ts`가 같은 실행의 SQLite에서 정확히 7,300원 거래 한 건을 확인했다(`reports/ios-outbox-persistence.json`). 시뮬레이터 시험이며 실기기·완전한 오프라인 시작을 검증한 것은 아니다. 자동 조작의 반복 60초 idle 대기는 성능 문제로 따로 남아 있으며 앱 처리 시간으로 해석하지 않는다.
