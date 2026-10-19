---
description: "App store submission preparation: Android SMS permission justification, account deletion and privacy disclosures, Jev disclosure, SDK and bundle checks."
---

# 스토어 제출 준비 — 미완료 초안

정책 대조 기준일은2026-09-09이며, 구현 상태 설명은2026-09-23에 갱신했다. 이번 갱신은 정책 재조회가 아니다. 아래 항목은 심사 통과 증거가 아니며 실제 제출은 사용자 검토 후 진행한다.

## Android 수집 권한

현재 앱 Manifest는 `RECEIVE_SMS`를 요청하고 `READ_SMS`, `SEND_SMS`, 통화 기록 권한을 요청하지 않는다. 새 승인 문자를 받는 기능이며 기존 문자함 전체를 가져오는 기능으로 설명하지 않는다. 앱 알림은 별도 알림 접근 설정과 사용자가 선택한 앱 목록을 사용한다.

Google Play는 SMS 기반 예산 관리 기능을 예외 심사 대상으로 명시하지만, 자동 승인이 아니라 사용 목적 신고와 심사를 요구한다. 비금융/개인 문자 이력 외부 전송, SMS 기반 시장조사와 데이터 판매는 허용되지 않는 용도에 포함된다. 익명화라는 명칭만으로 이 제한을 피할 수 있다고 가정하지 않는다. 가계부 핵심 기능과 향후 별도 데이터 사업은 정책 적합성을 따로 확인해야 한다. [Google Play SMS 권한 정책](https://support.google.com/googleplay/android-developer/answer/10208820?hl=en)

제출 전 준비할 자료:

- 새 결제 문자 수집 → 기기 모델 → 사용자 확인 → 원장 등록까지의 실제 동작 영상과 심사용 계정.
- 수집 선택·목적 안내 → OS 권한 요청 → 거절/철회 후 동작을 보여 주는 실제 기기 영상. 현재 에뮬레이터 시험의 사전 권한 부여를 이 증거로 사용하지 않는다.
- 최종 병합 Manifest 및 앱 번들의 실제 권한 목록, 권한 신고서, 실제 지원 카드사/입력 경로별 표.
- 개인정보 처리방침/데이터 안전성 신고/철회 및 삭제 경로의 실제 구현과 일치 여부.

## 계정 삭제와 개인정보

Apple은 앱에서 계정을 만들 수 있다면 앱 안에서 삭제를 시작할 수 있는 경로를 요구한다. 단순 비활성화로 대체할 수 없으며 법적으로 유지해야 하는 자료를 제외한 관련 데이터 삭제를 다뤄야 한다. [Apple 계정 삭제 안내](https://developer.apple.com/support/offering-account-deletion-in-your-app/)

현재 비밀번호 변경과 앱 안의 계정 탈퇴 경로가 구현되어 있다. 사용자는 본인이 등록한 거래를 삭제하고 공유 합계에도 반영하는 정책을 확정했으며, 다른 작성자의 거래는 보존한다. 재인증·명시적 공유 관리자 선택·파생 기여 삭제·완료 응답 유실 후 확인·현재 기기 자료 정리와 Android/iOS 자동 시험 근거는 [현재 베타 안내](beta-current-status.md) 및 [탈퇴 검토](../reviews/account-deletion-review.md)를 따른다.

전체 삭제 수명주기가 완료된 것은 아니다. 다른 기기의 삭제 감지와 계정별 자료 정리는 웹 및 Android 에뮬레이터·iOS 시뮬레이터에서 구현·검증했지만, 실제 휴대폰의 잔존 자료, 닫힌 앱의 즉시 감지, 완료 확인 기록 만료/확인 키 유실 후 처리는 미완료다. 범위는 [기기 자료 정리](../features/device-erasure.md)를 따른다. 백업 복원 후 최신 삭제·동의 철회 재적용도 남아 있다.

사용자는2026-09-12에 백업7일 보관과 이메일 인증 후 일회용 비밀번호 재설정 링크 방식을 확정했다. 관리형 백업 생성·정리 도구와 이메일 인증/복구 API·화면·발송 어댑터는 구현했으며, 실제 발송 서비스·발신 도메인·휴대폰 링크 연결과 운영 백업 저장/스케줄은 별도 준비가 필요하다. 복원용 최소 이력의 별도 보관 결정은 백업7일 정책과 구분한다. [복구 구현 및 연결 범위](../reviews/account-recovery-review.md), [백업 복원과 삭제 재적용](../reviews/backup-deletion-reconciliation-review.md)을 따른다. 개인정보 정책 문서를 게시하는 것만으로 이 미완료 항목을 충족했다고 주장하지 않는다.

## Jev 도입에 따른 제출 설명 갱신 (2026-09-23)

소비 분류는 이제 외부 TypeSafe Jev API를 사용하므로 ‘모든 AI 처리가 기기 안에서 끝난다’고 설명하면 현재 구현과 다르다. 카드 원문 추출과 표 열 제안은 기기 모델이 수행하고, 카테고리 제안은 앱 → Speely 서버 → TypeSafe 순서로 요청한다. 대시보드·채팅 모델은 별도 서버 모델이다. 아래는 코드 기준 자료이며 법률 검토나 스토어 신고 완료를 뜻하지 않는다.

| 데이터/동작 | 현재 구현 | 제출 전 확인할 범위 |
| --- | --- | --- |
| 분류 입력 | 가맹점 이름만 외부 API 입력에 포함; 계정 ID·원문·카드번호·금액·날짜 필드를 넣지 않음 | 가맹점 이름 자체의 개인정보 가능성, 실제 운영 로그/백업·공급자 처리 조건 |
| 선택과 안내 | 가져오기 화면에 외부 전송 안내와 기본 켜짐 선택 항목, 미리보기에서 재분류 버튼 | 공개 배포에 필요한 동의·고지 문구와 실제 선택 흐름 검토; UI 선택을 법적 동의 완료로 단정하지 않음 |
| 자동 수집 알림 | 백그라운드 읽기는 기기에서 수행; 확인 화면에서 Jev 요청을 선택 | 수집 권한 설명과 분류의 외부 전송 설명을 혼동하지 않는 실기기 영상 |
| 실패·오프라인 | 기존 미리보기를 유지하고 수동 분류 또는 재시도 가능 | 공급자 장애/오프라인 화면의 실제 제출판 검증 |
| 자격 증명 | `TYPESAFE_API_KEY`는 API 프로세스에만 제공; S24 설치 APK 자산에도 실제 키가 없음을 검사 | 운영 비밀 관리 및 키 교체 절차 |
| 호출 집계 | 계정·서울(KST) 날짜·예약 호출 수만 자체 SQLite에 저장; 과거 날짜 정리, 탈퇴 시 식별 연결 제거 | 공급자 측 보관/삭제는 이 집계 삭제와 별개이며 운영 계약 확인 필요 |
| 공통 소비 패턴 | 별도 선택 동의와 기존 데이터 경계를 유지 | Jev 요청을 공통 패턴 참여나 별도 사업 목적 동의로 해석하지 않음 |

따라서 개인정보 처리방침·스토어 데이터 신고·심사 동영상에는 실제 외부 처리 경로를 반영해야 한다. 실제 공급자 조건과 운영 주체/연락처/게시 주소를 확정한 신고서는 아직 없고, 자동으로 제출하지 않았다. SDK가 추가되지 않았어도 외부 HTTP 호출을 데이터 흐름 설명에서 누락하지 않는다. 실제 검증 범위는 [Jev 평가 및 도입](../research/jev-evaluation.md)을 따른다.

## 제출 자료 상태

| 자료 | 상태 |
| --- | --- |
| 핵심 기능 설명·기술 검증 | 프로젝트 문서 존재, 실제 카드사 자료 보강 필요 |
| 권한 신고/OS 권한 UX | 미제출, 실기기 검증 필요 |
| 계정 삭제·운영 개인정보 문서 | 앱 내 탈퇴·다른 기기 감지/정리 자동 시험 존재; 실기기·기록 만료·백업 재적용·운영 문서 미완료 |
| 서명된 배포 빌드·심사용 서버/계정 | 미준비 |
| 스크린샷·지원 연락처·정책 URL | 확정/운영 주소 필요 |
| 개발자 계정·제출 주체·스토어 등록 | 사용자 계정/사업 정보 필요, 임의 생성하지 않음 |

MVP에서 실제 광고 SDK나 유료 기능을 연결할 때는 최종 데이터 수집/결제 구현을 기준으로 신고를 갱신한다. 현재 미구현 기능을 스토어 설명에서 지원한다고 쓰지 않는다.

## SDK 및 빌드 환경 점검 (2026-09-09)

Google Play는 2026년 8월 31일부터 일반 신규 앱/업데이트에 Android 16(API 36) 이상을 요구한다. Speely의 compile/target SDK를 35에서 36으로 올리고 Android Gradle Plugin을 8.7.2에서 8.10.1로 변경했다. AGP 8.10은 API 36과 현재 Gradle 8.11.1 조합을 지원한다. [Google 대상 API 요건](https://developer.android.com/google/play/requirements/target-sdk), [AGP 호환성](https://developer.android.com/build/releases/agp-8-10-0-release-notes)

새 설정에서 `:app:assembleDebug :app:testDebugUnitTest :app:bundleRelease`가 통과했다. SDK 36 revision 2는 빌드 과정에서 설치됐다. Android 35에서 수행했던 기존 UI 시험은 API 36 OS에서의 실행 증거가 아니며 새 OS의 권한·알림·화면/키보드·모델 회귀를 추가해야 한다. CI에도 Android 컴파일/단위 시험 작업을 추가했지만 원격 CI 실행 결과는 아직 없다.

현재 AAB의 64비트 네이티브 라이브러리 3개는 ELF LOAD 정렬이 모두 16KB이고 가상 주소와 파일 오프셋도 정렬 조건을 만족한다. 이는 실제 16KB 기기 실행이나 Play가 생성한 APK의 ZIP 정렬 시험을 대신하지 않는다. 현재 모델 라이브러리 ABI는 arm64-v8a/x86_64이며, Manifest의 minSdk 23만으로 모든 Android 6 이상 기기나 32비트 기기의 추출 지원을 주장하지 않는다. [Android 16KB 안내](https://developer.android.com/guide/practices/page-sizes)

Apple은 2026년 4월 28일부터 App Store Connect 업로드에 Xcode 26 이상 및 해당 26 SDK를 요구한다. 이 Mac은 macOS 15.5/Xcode 16.2이고, Xcode 26은 macOS 15.6 이상을 요구하므로 현재 iOS 시뮬레이터 빌드를 제출용으로 사용할 수 없다. macOS/Xcode 업데이트 또는 별도 적합한 빌드 호스트가 필요하다. OS 업데이트나 개발자 계정 연결은 수행하지 않았다. [Apple 업로드 요건](https://developer.apple.com/news/upcoming-requirements/), [Xcode 시스템 요건](https://developer.apple.com/xcode/system-requirements)

## 배포용 자산 준비와 실제 번들 검사

HTTPS 시험 서버가 준비되면 프로젝트 루트에서 다음을 실행한다. 주소는 실제 운영자가 준비한 origin을 사용하며 스크립트가 서버를 생성하거나 계정을 연결하지 않는다.

```sh
SPEELY_NATIVE_PLATFORM=android SPEELY_API_ORIGIN="$SPEELY_HTTPS_TEST_ORIGIN" npx tsx scripts/build/native-release.ts
```

이 명령은 production 모드 웹을 `.cache/release-web`에 빌드하고 선택한 네이티브 플랫폼으로 복사한다. PC의 `dist`를 덮어쓰지 않는다. HTTP 주소·URL 사용자 정보·경로/쿼리를 거절하며, 실제 비 HTTPS 입력 거절 시험은 통과했다. 유효한 운영 주소를 연결한 배포 빌드는 아직 실행하지 않았다. 플랫폼 서명은 별도 설정해야 한다. iOS는 `SPEELY_NATIVE_PLATFORM=ios`로 자산을 준비한 뒤 적합한 Xcode/개발자 서명으로 아카이브해야 한다.

Android 번들 생성 후:

```sh
python3 scripts/build/inspect-android-bundle.py
```

검사기는 AAB의 실제 네이티브 바이너리·내장 Capacitor 설정·서명 파일 존재와 함께 Gradle이 만든 동반 XML Manifest를 읽는다. AAB의 protobuf Manifest를 직접 해독한 검사는 아니다. 결과는 `reports/android-bundle-inspection.json`에 저장한다. 현재 결과는 target 36, 디버그 해제, 백업/평문 통신 금지, 시험용 알림 권한 제외, ELF 정렬은 통과했으나 **HTTPS API 미설정과 서명 없음으로 종료 코드 1**이다. 릴리스 이름의 번들이 생성됐다는 이유로 설치 가능한 제출판이라고 제공하지 않는다.

남은 계정 삭제 수명주기, 개인정보/권한 신고, 운영 주소·서명·실기기 및 사용자 최종 검토는 별도 제출 차단 항목이다. 계정 삭제 정책과 앱 내 삭제 경로는 이미 구현되었으므로 결정 대기 항목으로 취급하지 않는다. API 36/16KB의 전용 에뮬레이터 근거는 아래 문서를 따르며 실물 기기 검증으로 확대하지 않는다. 공개 배포/스토어 제출은 수행하지 않았다.

Android 16/16KB의 실제 기기 모델 수집 흐름과 OS 합성 알림/재시도 저장소 계측은 이후 통과했다. 자세한 범위는 [Android 16 검증](../validation/android-16-validation.md)에서 확인한다. 전체 권한/화면 회귀, 실기기, 서명/운영 서버 등 제출 차단 항목은 유지한다.
