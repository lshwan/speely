---
description: "Cleaning up local data on this device after the account was deleted from another device: erasure keys, receipts, and web/Android/iOS verification."
---

# 다른 기기 탈퇴 후 현재 기기 정리

2026-09-10. 서버와 웹에 구현했고, 별도 브라우저 컨텍스트의 실제 로그인/탈퇴 API로 검증했다. 아래 추가 검증에서 Android 네이티브 앱의 전용 에뮬레이터 실행을 확인했다. iOS 직접 탈퇴도 아래 추가 검증에서 재실행했다. iOS 원격 탈퇴도 아래 추가 검증에서 확인했다.

## 동작

로그인한 기기는 임의256비트 확인 키와 계정ID를 먼저 로컬에 보관하고, 인증·CSRF가 있는 요청으로 키의 해시를 계정에 연결한다. 서버는 요청의 ownerId를 현재 로그인 계정과 비교하며, 쓰기 잠금 안에서 세션·만료·CSRF를 다시 확인한다. 응답이 유실되면 같은 키로 재시도한다. 기기 저장에 실패하면 등록 요청을 보내지 않는다. 이 키로는 로그인하거나 원장을 읽을 수 없다.

서버의 계정 삭제 트랜잭션은 연결된 기기 키 해시를 기존 삭제 완료 확인 테이블로 옮긴다. 이후 계정 삭제와 함께 키의 계정 연결을 cascade로 제거한다. 완료 기록에는 해시·만료 시각만 남으며 계정ID·거래 원문은 남기지 않는다. 기존과 같은7일 완료 확인 기간을 사용하고, 조회만으로 기간을 연장하지 않는다. 현재 기기의 명시적 탈퇴 확인 키와 같은 경우에도 중복 실패가 나지 않는다.

앱이 보이는 동안30초 간격과 네트워크/화면 복귀 시 한 계정씩 확인한다. 서버가 completed:true를 반환한 경우에만 지속적인 정리 재개 표시를 남기고 기존 AccountErasureGate로 해당 계정의 기기 자료를 정리한다. 확인 오류·미완료·401·일반 로그아웃만으로 삭제하지 않는다. 명시적 탈퇴 요청이 이미 있는 계정은 기존 ‘이전 탈퇴 요청 확인’ 경로를 유지한다.

다른 계정으로 로그인해 작업 중이면 이전 계정의 자동 정리를 미뤄 미저장 편집을 방해하지 않는다. 로그아웃 상태가 확인된 뒤 보관한 키들을 순서대로 확인한다. 정리가 끝나야 해당 계정의 기기 확인 키를 제거한다. 초기 로그인 조회가 실패한 경우에는 먼저 기존 연결 재시도 화면을 따른다.

## 제한

- 확인 키 연결 이전의 기기, 앱을 닫은 상태의 즉시 감지,7일이 지난 완료 기록이나 지워진 로컬 확인 키의 복구는 해결하지 않았다. 확인할 수 없는 상태를 탈퇴로 추정하지 않는다.
- Android의 앱 종료 중 수집 서비스 중지와 실물 기기의 백그라운드/재부팅 동작은 이번 웹 결과로 검증한 것이 아니다. 현재 계정의 포그라운드 세션 확인과 기존 정리 로직을 재사용하지만 네이티브 전체 실행이 필요하다.
- 서버는 계정별 확인 키100개와 등록 요청 분당20회 제한을 둔다. 기존 삭제 결과 조회도 분당20회 제한이다. 사용자가 로컬 키를 반복 삭제해 연결 한도에 도달하는 경우의 관리 UI는 아직 없다.
- 백업 복원 후 최신 삭제/철회 재적용은 별도 과제다. 이번 완료 키는 계정 연결이 제거되므로 재적용 원장으로 사용할 수 없다.

## 검증

서버 새6개 시험: 계정/CSRF 경계·다른 계정 재연결 거절·중복 등록·기기별 완료 기록·삭제 후 계정 연결 제거·늦은 삭제 실패 전체 롤백·로그아웃/만료 결과·계정별 키 수 제한·등록 중 세션 취소.

마지막 경합은 초기 미들웨어 인증 후 요청을 멈추고 실제 로그아웃을 실행했을 때 등록200이 나오는 것으로 재현했다. 트랜잭션 안의 인증 재확인으로401/등록0건으로 수정했다. 실패 근거는 .cache/device-erasure-revoked-before-fix.log이며 최종 전체 단위·서버178개/35파일·타입·빌드가 통과했다(.cache/device-erasure-final-check.log).

새 PC/모바일10개는 다음5개를 각각 확인한다: 다른 브라우저에서 실제 탈퇴/확인503 후 복구·일반 로그아웃 자료 보존·다른 계정 편집 보존 후 로그아웃 정리·키 등록 응답 유실의 동일 요청 재시도·키 저장 실패의 요청0건. 최종 reports/device-erasure-after-race-fix-validation.json, 세션48914 종료0,10통과/실패0/생략0/불안정 통과0. 기존 명시적 탈퇴 재시작6개도 초기 관련 실행에서 통과했다(reports/device-erasure-browser-validation.json의12개 중6개). 이를 모두 같은 실행/소스의16개 결과라고 합산하지 않는다.

정적5정책67개 소스 탐지0와 양성/음성 대조 검사 및 현재 해시 일치를 확인했다. 전체 보안 감사·실제 기기 결과를 대신하지 않는다. 기존 네이티브 탈퇴 검증 스크립트의 완료 기록1개 기대는 새 기기 키를 포함한 프로토콜에 맞춰 재검증해야 하며, 과거 네이티브 성공을 현재 변경의 성공으로 보고하지 않는다.

```sh
npm run check
npx playwright test tests/e2e/device-erasure.spec.ts tests/e2e/deletion-restart.spec.ts
SPEELY_SEMGREP_BIN=.cache/semgrep-venv/bin/semgrep python3 security/scan-static.py
```

## 로컬 베타

http://127.0.0.1:4182/ 를 최종 코드로 다시 실행했다(세션93540/PID21815). 기존 .cache/checkpoint89-beta.sqlite를 유지했고 계정·거래 등9개 테이블의 내용 해시가 재시작 전후 일치했다. health 정상 응답과 제공 index.html/현재 빌드 바이트 일치를 확인했다. 공개 배포나 스토어 제출은 하지 않았다.

## Android 네이티브 검증 추가

전용 Speely_Test_API36_16K_Table(API36/16KB)에 현재 앱을 빌드·설치하고 두 경로를 각각 실행했다. 원격 경로는 네이티브 앱에서 기기 키 연결·6,500원 거래 저장·초안 보관/재시작 복원·실제 에뮬레이터 SMS 수집을 진행한 뒤, 호스트의 별도 로그인 쿠키로 실제 탈퇴 API를 호출했다. 앱에는 확인 이벤트를 주입하지 않고 기존 주기 조회로 탈퇴를 감지하게 했다. 수집이 다시 켜진 상태에서 시작해 수집 비활성화·암호화 대기함 제거·수동 초안 레코드0·서버 거래 제거를 확인했다. 이후 앱 재시작과 추가SMS에서도 대기함이 생기지 않았고 이전 로그인은 거절됐다.

원격 실행 세션44200 종료0: reports/android-remote-erasure-eval.json / -verification.json. 기본 직접 탈퇴도 세션53127 종료0으로 같은 현재 빌드에서 다시 통과했다: reports/android-deletion-eval.json / -verification.json. 각 실행은 네 번의 앱 프로세스와 네 흐름을 사용하며 공통 준비/복구 흐름을 별개의 새 기능으로 합산하지 않는다. 오프라인 즉시 중지와 단순 세션 취소 시 자료 보존도 포함했다.

독립 검증은 현재 웹 빌드 해시, API36/16KB 전용 기기, 계정·세션·거래·기기 키 연결0행과 외래키 오류0을 대조했다. 원격 경로의 완료 기록1개는 삭제 전 네이티브 기기 키 해시와 일치한다. 직접 탈퇴 경로는 해당 키와 별도 명시적 탈퇴 키를 포함한2개를 요구하도록 검증기를 갱신했다. 두 최종 로그인 거절 화면을 직접 확인하고 전용 에뮬레이터를 종료했다. 타입 검사 통과.

```sh
SPEELY_ANDROID_AVD=Speely_Test_API36_16K_Table SPEELY_ANDROID_DELETION_CASE=remote npx tsx scripts/device/android/eval-android-deletion.ts
SPEELY_ANDROID_DELETION_REPORT=reports/android-remote-erasure-eval.json npx tsx scripts/device/android/verify-android-deletion.ts
SPEELY_ANDROID_AVD=Speely_Test_API36_16K_Table npx tsx scripts/device/android/eval-android-deletion.ts
npx tsx scripts/device/android/verify-android-deletion.ts
```

이 결과는 실제 Android 네이티브 앱이지만 전용 에뮬레이터의 합성 거래/문자 시험이다. 실제 휴대폰·다른 앱 알림·닫힌 앱의 즉시 감지·LLM 추론 정확도·iOS 원격 탈퇴를 검증한 것은 아니다. iOS의 기존 완료 기록 기대와 새 프로토콜 실행 확인이 남아 있다.


## iOS 직접 탈퇴 현재 빌드 재검증

2026-09-10 전용 Speely_Test_iOS18(iPhone 16/iOS18.1/arm64)에서 현재 앱의 testAccountDeletion을 다시 실행했다. 실제 UI의 6,500원 거래 저장 → 암호화 초안 보관 → 프로세스 재시작/초안 복원 → 직접 탈퇴 → 다시 재시작/이전 로그인 거절을 통과했다. 세션3202 종료0, XCTest1개 통과/실패0/생략0. 결과 번들은 .cache/ios-1788974174096.xcresult, 보고서는 reports/ios-deletion-eval.json 및 ios-deletion-verification.json이다.

검증기는 기기 확인 키 등록200 응답을 요구하고, 계정·세션·거래·기기 연결0행, 완료 기록2개(기기 확인과 명시적 탈퇴), 외래키 오류0 및 현재 웹 빌드/Swift 시험 소스 해시를 확인하도록 갱신했다. 이번에는 삭제 전 기기 키 해시를 별도로 저장해 대조하지 않았다. XCTest 첨부의 로그인 거절 화면을 직접 확인했다. 실행 후 홈 화면 캡처는 탈퇴 화면 증거로 사용하지 않는다. 전용 시뮬레이터 종료, 타입 검사 통과.

첫 시도 세션40307은 존재하지 않는 Ruby 경로로 시험 시작 전에 종료1이었다(.cache/ios-current-deletion.log). 설치된 경로를 확인한 뒤 재실행한 성공 로그는 .cache/ios-current-deletion-retry.log이다.

```sh
SPEELY_IOS_SUITE=deletion SPEELY_RUBY=/Users/iseunghwan/.rbenv/shims/ruby npx tsx scripts/device/ios/eval-ios.ts
npx tsx scripts/device/ios/verify-ios-deletion.ts
```

이번 검증은 합성 거래를 사용하는 시뮬레이터의 직접 탈퇴 경로다. 다른 기기의 탈퇴를 iOS가 주기 조회로 감지하는 경로, 물리 기기, 이번 UI 시험에서의 Keychain 직접 조회, 모델 추론 정확도는 검증 범위에 포함하지 않는다.


## iOS 원격 탈퇴 네이티브 검증

2026-09-10 현재 제품81cac1d 기준. eval-ios.ts에 remote-deletion을 추가하고 testRemoteAccountDeletion을 전용 iPhone16/iOS18.1 시뮬레이터에서 실행했다. 6,500원 거래 저장과 암호화 초안의 재시작 복원은 앱 UI에서 수행한다. 삭제 영향 미리보기의 실제 GET200을 준비 완료 신호로 삼아 테스트 전용 프록시가 별도 세션으로 로그인하고 실제 탈퇴 API를 호출한다. 앱에서는 탈퇴 확인/삭제 버튼을 누르지 않고 주기 조회에 따른 가입 화면 전환을 기다린다. 완료 이벤트나 성공 응답을 만들어 주입하지 않는다.

원격 세션92011 종료0, .cache/ios-1788974560520.xcresult XCTest1개 통과/실패0/생략0. reports/ios-remote-deletion-eval.json 및 ios-remote-deletion-verification.json. 테스트 전용 호스트가 삭제 전에 조회한 기기 키 해시1개와 서버 익명 완료 기록1개가 일치하며, 계정·세션·거래·기기 연결0과 외래키 오류0을 독립 확인했다. 재시작 후 이전 로그인 거절 화면의 XCTest 첨부를 직접 확인했다.

공통 Swift 시나리오 분리 후 직접 탈퇴도 같은 제품으로 재실행했다. 세션99198 종료0, .cache/ios-1788974679633.xcresult, reports/ios-deletion-eval.json 및 verification 통과. 직접 탈퇴는 완료 기록2개를 요구한다. 두 검증 모두 현재 Swift/웹 빌드 해시를 대조했다. 타입 검사 통과, 전용 시뮬레이터 종료. 제품 코드는 이번 체크포인트에서 변경하지 않았다.

```sh
SPEELY_IOS_SUITE=remote-deletion SPEELY_RUBY=/Users/iseunghwan/.rbenv/shims/ruby npx tsx scripts/device/ios/eval-ios.ts
SPEELY_IOS_SUITE=remote-deletion npx tsx scripts/device/ios/verify-ios-deletion.ts
SPEELY_IOS_SUITE=deletion SPEELY_RUBY=/Users/iseunghwan/.rbenv/shims/ruby npx tsx scripts/device/ios/eval-ios.ts
npx tsx scripts/device/ios/verify-ios-deletion.ts
```

제한: 활성 화면에서의 감지·가입 화면 복귀·재시작 로그인 거절 및 서버 자료 삭제를 입증한다. 이번 UI 시험에서 삭제 후 IndexedDB/Keychain을 직접 조회하지는 않았다. 물리 기기, 닫힌 앱의 즉시 감지, 완료 기록 만료/기기 키 유실, 실제 카드사 입력과 모델 추론 정확도는 별도 미완료 항목이다.


### 같은 계정의 실제 삭제 후 저장소 검증 완료 (2026-09-10)

원격 UI 실행27133은 종료0, XCTest 1개 통과/실패0으로 완료됐다. 실제 거래 저장·초안 복원 뒤 원격 탈퇴를 감지하고 재시작 후 이전 계정 로그인이 거절됐다. verify-ios-deletion.ts는 웹 빌드 증거와 서버 원장/계정 삭제를 재확인했다.

verify-ios-erased-storage.py는 이 실행의 같은 합성 계정으로 IndexedDB 5개를 읽기 전용 조회했다. 각각 해당 계정 행0·일반 키 없음·삭제 표시 있음을 확인했다. 다른 시험 계정의 자료는 남아 있으며 전체 저장소를 비운 결과가 아니다.

post-deletion Keychain 실행57865도 종료0, XCTest 1개 통과/실패0/생략0으로 완료됐다. Security API로 동일 계정의 일반 키 없음과 삭제 표시 존재를 확인했다. 원격 UI 보고서 및 계정 해시 연결, 6개 소스의 실행 전후/현재 해시 일치를 별도 확인했다. 결과는 reports/ios-post-deletion-keychain-validation.json, IndexedDB 결과는 reports/ios-erased-storage-verification.json이다. Swift 구문/TypeScript 검사도 종료0이었다. 시험 식별자 파일은 finally에서 제거하고 전용 시뮬레이터는 종료했다.

이 결과는 한 합성 계정의 시뮬레이터 삭제 검증이다. 실제 기기, 포렌식 복구 불가, 모든 공유 계정 조합의 증거를 대신하지 않는다. 전체 웹 회귀13287은 별도로 실행 중이며 아직 최종 결과를 확정하지 않았다.

재현 명령:

```sh
SPEELY_RUBY=/Users/iseunghwan/.rbenv/shims/ruby SPEELY_IOS_SUITE=remote-deletion npx tsx scripts/device/ios/eval-ios.ts
SPEELY_IOS_SUITE=remote-deletion npx tsx scripts/device/ios/verify-ios-deletion.ts
python3 scripts/device/ios/verify-ios-erased-storage.py
SPEELY_RUBY=/Users/iseunghwan/.rbenv/shims/ruby SPEELY_IOS_CRYPTO_CASE=post-deletion npx tsx scripts/device/ios/eval-ios-crypto.ts
```

저장소 조회 시 전용 시뮬레이터가 부팅되어 있어야 한다. Keychain 시험은 직전 성공 보고서의 합성 계정 UUID만 Documents의 임시 파일로 전달하고 finally에서 제거한다. 제품 조회 API는 추가하지 않았다. 일반 erasure 모드는 기존 독립 키 삭제 시험만 실행한다.
