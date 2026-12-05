---
description: "Google Play and App Store readiness checklist: icons and splash, versioning, SDK and deployment targets, permissions and the SMS declaration, data-safety and privacy-manifest answers, policy and deletion URLs, content rating, screenshots, and what only the user can do."
---

# 스토어 제출 준비 점검표

기준일 2026-10-23, 2026-12-04에 코드와 공개 주소를 다시 대조했다. 2026-12-05: 처리방침·계정 삭제 안내 페이지를 서버에 추가하고, 사용자가 승인한 답변(운영 주체, 보관 기간, 국외 이전, 분석·IP 신고)으로 데이터 보안·개인정보 라벨 답변을 확정했다. 각 항목은 **저장소에서 완료**, **사용자 필요**(무엇을 해야 하는지 포함), **미완료**(저장소 작업이 남음) 중 하나로 표시한다. 이 문서는 심사 통과를 보장하지 않으며 제출·업로드·서명 키 생성은 하지 않았다. 배경과 이전 판단은 [스토어 제출 준비](store-submission.md)를 따른다.

## 한눈에 보기

| 항목 | Google Play | App Store |
| --- | --- | --- |
| 앱 아이콘 | 저장소에서 완료(Q8), 실제 빌드 확인 필요 | 저장소에서 완료(Q8), 실제 빌드 확인 필요 |
| 스플래시 | 저장소에서 완료(Q8), 실제 빌드 확인 필요 | 저장소에서 완료(Q8), 실제 빌드 확인 필요 |
| 버전·빌드 번호 | 저장소에서 완료(1.0 / 1), 올리는 규칙은 아래 | 저장소에서 완료(1.0 / 1) |
| 대상/최소 SDK | 저장소에서 완료(target 36, min 23) | 사용자 필요(Xcode 26 빌드 호스트) |
| 권한 선언과 근거 | 사용자 필요(SMS 권한 신고서) | 해당 권한 없음 |
| 데이터 보안 양식 / 개인정보 라벨 | 답변 확정, 입력은 사용자 필요 | 답변 확정(`PrivacyInfo.xcprivacy`), 라벨 입력은 사용자 필요 |
| 개인정보 처리방침 URL | 저장소에서 완료(`/privacy`), 배포·자리표시 확정은 사용자 필요 | 같음 |
| 계정 삭제 URL·앱 내 경로 | 앱 내 완료, 웹 URL 저장소에서 완료(`/account-deletion`), 배포는 사용자 필요 | 앱 내 완료 |
| 콘텐츠 등급 | 사용자 필요(아래 답변) | 사용자 필요(아래 답변) |
| 스크린샷 | 사용자 필요(목록 아래) | 사용자 필요(목록 아래) |
| iPad 지원 | 해당 없음 | 저장소에서 완료(웹 레이아웃·태블릿 e2e·iPad 시뮬레이터 실행 경로), iPad 시뮬레이터 전체 실행은 미완료 |
| 접근성 | 저장소에서 완료(PR #57, 2026-10-23 병합), 실기기 TalkBack 점검은 사용자 필요 | 저장소에서 완료(PR #57), 실기기 VoiceOver 점검은 사용자 필요 |

## 아이콘과 스플래시 — 저장소에서 완료 (Q8)

2026-12-05: Capacitor 기본 이미지(파란 X)를 Speely 마크로 바꿨다. 원본은 `app/design/brand/`의 SVG 마크 세 개(`leaf`, `spark`, `letter-s`)다. 사용자가 2026-12-05 새 마크 디자인을 맡겼고("Q8: create one"), 기본값 `leaf`는 후보 중 작업자가 골랐다. 앱 안 헤더와 로그인 화면의 `BrandMark`(스파크)는 그대로 두었다. `spark`를 고르면 아이콘과 헤더 마크가 같아진다. 다만 `spark`는 기존 별·방사형(starburst) 로고와 닮았는지 확인한 뒤에만 고른다. 색은 `.brand` 잉크 `#48543b`와 캔버스 `#f7f4ee`. `npx tsx scripts/build/generate-brand-icons.ts`가 아래를 모두 다시 만든다. 마크를 바꾸려면 `scripts/build/brand-icons.ts`의 `selectedMark` 한 줄을 고치고 생성기를 다시 돌린다. 후보 비교: [icon-candidates.png](../brand/icon-candidates.png).

- Android 적응형 아이콘: 전경 `mipmap-*/ic_launcher_foreground.png`(108~432, 마크는 지름 66dp 안전 영역 안), 배경색 `@color/ic_launcher_background`(`values/brand_colors.xml`), Android 13 테마 아이콘용 `monochrome` 레이어. 구형 `ic_launcher.png`/`ic_launcher_round.png`(48~192).
- Android 스플래시: `drawable*/splash.png`(API 30 이하). 마크 영역은 Android 12+ 스플래시 아이콘 비율(240dp 아이콘의 안전 영역, 폰 폭의 약 36%)에 맞췄다. API 31 이상은 실행 테마가 `@color/splash_background` 배경과 `@mipmap/ic_launcher` 아이콘을 지정한다(실기기 확인 전).
- iOS: `AppIcon-512@2x.png` 1024×1024, 알파 채널 없음. `Splash.imageset` 2732×2732 세 장. 화면 비율로 잘리는 것(scaleAspectFill)을 감안해 폰에서 Android와 같은 비율로 보인다(iPad에서는 짧은 변의 약 22%).
- Play 등록정보 아이콘: `docs/brand/play-store-icon-512.png`(512×512, 32비트 PNG, 업로드는 사용자).
- 웹 파비콘: `app/design/brand/favicon.svg`.

`tests/tooling/brand-icons.test.ts`가 크기, 알파 채널 유무, 안전 영역, 파비콘과 색 리소스가 선택한 마크에서 생성됐는지 확인한다. 실제 Android/iOS 빌드에서 런처·스플래시·테마 아이콘 모양 확인은 아직 하지 않았다.

## 버전·빌드 번호 — 저장소에서 완료

| | 사용자 표시 버전 | 빌드 번호 | 위치 |
| --- | --- | --- | --- |
| Android | `versionName "1.0"` | `versionCode 1` | `android/app/build.gradle` |
| iOS | `MARKETING_VERSION = 1.0` | `CURRENT_PROJECT_VERSION = 1` | `ios/App/App.xcodeproj/project.pbxproj` |

첫 제출은 이대로 쓸 수 있다. 업로드마다 빌드 번호(`versionCode`, `CURRENT_PROJECT_VERSION`)를 1씩 올려야 하며 같은 번호는 다시 올릴 수 없다. 두 플랫폼의 표시 버전은 같게 유지한다. `package.json`의 `0.1.0`은 스토어에 쓰이지 않는다.

## 대상 SDK와 배포 대상

- **Android — 저장소에서 완료.** `compileSdk`/`targetSdk` 36, `minSdk` 23(`android/variables.gradle`). Play는 2026-08-31부터 신규 앱·업데이트에 API 36 이상을 요구한다(연장 신청 시 2026-11-01). [Google 대상 API 요건](https://developer.android.com/google/play/requirements/target-sdk)
- **iOS — 사용자 필요.** 배포 대상 iOS 14.0(Capacitor 7 최소). App Store Connect는 2026-04-28부터 Xcode 26·iOS 26 SDK로 빌드한 업로드만 받는다. 이 Mac은 macOS 15.5/Xcode 16.2(2026-12-04 재확인)이고 Xcode 26은 macOS 15.6 이상이 필요하다. 사용자는 macOS·Xcode를 올리거나 다른 빌드 호스트를 준비해야 한다. 이후 Xcode 26에서 시뮬레이터 빌드·UI 시험을 다시 돌려야 한다. [Apple SDK 요건](https://developer.apple.com/news/upcoming-requirements/)

## 권한

### Android 병합 Manifest(릴리스)

| 권한/구성요소 | 용도 | 상태 |
| --- | --- | --- |
| `INTERNET` | Speely 서버 통신 | 일반 권한, 신고 불필요 |
| `RECEIVE_SMS` | 새로 도착한 카드 승인 문자 읽기(사용자가 켠 경우) | **제한 권한 — 사용자 필요(신고서)** |
| `FinancialNotificationListener`(`BIND_NOTIFICATION_LISTENER_SERVICE`) | 사용자가 고른 카드·은행 앱 알림 읽기 | 사용자가 OS 설정에서 직접 허용; Play 권한 신고서 대상 아님, 사용자 데이터 정책의 공개·동의 요건은 적용 |
| `SmsCaptureReceiver`(`BROADCAST_SMS` 보호) | 문자 수신 브로드캐스트 | 시스템만 보낼 수 있음 |
| `WAKE_LOCK`, `ACCESS_NETWORK_STATE`, `RECEIVE_BOOT_COMPLETED`, `FOREGROUND_SERVICE` | `androidx.work:work-runtime`이 병합해 넣음 — `CaptureReadScheduler`가 WorkManager로 수집함 읽기를 예약 | 일반 권한, 신고 불필요 |

앞의 네 행은 앱 소스 Manifest, 마지막 행은 라이브러리 Manifest에서 온다. 제출 전 Play Console의 App bundle explorer에서 최종 목록이 이 표와 같은지 확인한다(사용자 필요). `READ_SMS`, `SEND_SMS`, 통화 기록, 위치, 연락처, 카메라, `POST_NOTIFICATIONS`는 요청하지 않는다. 알림 발행 권한은 debug Manifest의 시험용으로만 있다.

### SMS 권한에 대한 Play 정책 — 사용자 필요

Play는 SMS 권한 그룹을 제한하며 Play Console의 **권한 신고서(Permissions Declaration Form)** 로 신고해야 한다. 해당 예외는 **SMS 기반 자금 관리**(예: 예산을 추적·관리하는 앱)이고 `RECEIVE_SMS`가 포함되지만 Play 심사·승인을 거쳐야 한다. 예산 앱은 금융 문자가 아닌 문자나 개인 문자 이력을 외부로 보내거나 공유하면 안 되며, 시장조사·데이터 판매 용도는 금지다. 사용 방식이 바뀌면 다시 신고한다. [Google Play SMS 권한 정책](https://support.google.com/googleplay/android-developer/answer/10208820?hl=en)

앱이 이미 하는 것(신고서에 그대로 쓸 수 있는 근거):

- 기본은 꺼짐. 설정의 수집 화면에서 사용자가 자동 읽기를 켜야 하고, 켜기 전에 무엇을 읽고 어디로 보내는지 안내한다. 자동 업로드는 현재 안내문 버전(`AUTO_READ_DISCLOSURE` = `jev-1`)으로 저장한 동의에서만 동작한다.
- 새로 도착한 문자만 받는다. 기존 문자함은 읽지 않는다(`READ_SMS` 없음).
- 사용자가 고른 발신 번호의 문자만 받고, 그중 `승인`·`결제`·`취소`·`환불`이 없는 문자는 저장하지 않는다(알림도 같은 조건과 사용자가 고른 앱만). 원문은 기기 안에 암호화해 최대 7일/500건 보관한다.
- 원문은 Jev 읽기를 위해서만 Speely 서버를 거쳐 보내고 서버는 저장하지 않는다. 보내기 전 `redactIdentifiers`로 식별자를 가린다. 저장되는 것은 사용자가 확인한 거래 항목과 SHA-256 `sourceKey`뿐이다.

사용자가 할 일: 신고서에서 "SMS 기반 자금 관리"를 선택하고 위 근거를 적는다. 심사용 동영상(수집 안내 → OS 권한 요청 → 문자 도착 → Jev 읽기 → 사용자 확인 → 등록, 거절·철회 시 동작)을 실제 기기로 촬영하고, 심사용 계정을 준비한다.

## Android 데이터 보안 양식 답변 — 확정, 사용자 필요(입력)

코드 기준 답변이다(`.claude/rules/coding-style.md`의 개인정보 규칙과 일치). 서비스 제공자(TypeSafe Jev, 클라우드 호스팅)에게 Speely를 대신해 처리하도록 보내는 것은 Play 기준 "공유"가 아니다.

- 데이터 수집: 예. 공유: 아니요. 전송 중 암호화: 예(HTTPS만, `usesCleartextTraffic=false`). 삭제 요청: 예(앱 내 설정 › 계정 탈퇴, 웹 URL `https://speely.app/account-deletion`).
- 개인정보 처리방침 URL: `https://speely.app/privacy`.

| 데이터 유형 | 수집 | 처리 방식 | 필수/선택 | 목적 |
| --- | --- | --- | --- | --- |
| 개인 정보 › 이름 | 예 | 저장 | 필수 | 앱 기능, 계정 관리 |
| 개인 정보 › 이메일 주소 | 예 | 저장 | 필수 | 앱 기능, 계정 관리 |
| 개인 정보 › 사용자 ID | 예 | 저장 | 필수 | 앱 기능, 계정 관리 |
| 금융 정보 › 구매 기록(거래: 가맹점·금액·날짜·시간·카드사·할부·분류) | 예 | 저장 | 필수 | 앱 기능 |
| 금융 정보 › 기타 금융 정보(같은 거래 항목, 보수적으로 함께 신고) | 예 | 저장 | 필수 | 앱 기능 |
| 금융 정보 › 기타 금융 정보(분류용 가맹점 이름 익명 기록, 최대 90일) | 예 | 저장, 계정과 연결 안 함 | 필수(가입할 때 동의, 그 전 계정은 앱에서 한 번 동의) | 분석(분류 품질 개선) |
| 기기 또는 기타 ID(부하 분산기 접속 기록의 IP 주소, 30일) | 예 | 저장, 공유 안 함 | 필수 | 사기 방지, 보안, 규정 준수 |
| 앱 활동 › 기타 작업(일별 Jev 요청 횟수 — 당일만 보관, 모델 내려받기 월별 사용량) | 예 | 저장 | 필수 | 앱 기능(사용 한도) |
| 메시지 › SMS | 예 | 일시적 처리 | 선택 | 앱 기능 |
| 메시지 › 기타 인앱 메시지(카드·은행 앱 알림 원문) | 예 | 일시적 처리 | 선택 | 앱 기능 |
| 앱 활동 › 기타 사용자 생성 콘텐츠(다이어리 디자인, 가계부 질문, 카드 원문 붙여넣기) | 예 | 디자인은 저장, 질문·원문은 일시적 처리 | 선택 | 앱 기능 |
| 앱 정보 및 성능 › 기타 진단 데이터(요청 상태·지연·오류 분류, 계정 ID) | 예 | 저장 | 필수 | 앱 기능 |
| 앱 활동 › 앱 상호작용(요청 기록의 경로·결과, 계정 ID — 어떤 기능을 언제 썼는지) | 예 | 저장 | 필수 | 앱 기능 |

수집하지 않음: 위치, 연락처, 사진·동영상, 오디오, 파일(선택한 명세서 파일은 기기 안에서 읽고 열 머리글만 보냄 → 위 사용자 생성 콘텐츠에 포함), 캘린더, 건강, 웹 기록, 기기 고유 식별자(IMEI 등)·광고 ID, 비정상 종료 로그. IP 주소는 위에 "기기 또는 기타 ID"로 신고한다. 공통 소비 패턴 참여(`patterns-v1`, 선택)는 금액 구간·시간대·확정 분류만 쓰지만 계정·거래와 연결해 저장하므로(철회 시 삭제) 위 거래 항목에 포함된다.

2026-12-05 사용자 결정: 분류 익명 기록은 "분석", 계정과 연결 안 함. 부하 분산기의 IP 주소는 보안·사기 방지 목적으로 수집, 공유 안 함. Play에는 IP 전용 유형이 없고 위치로 파생하지 않으므로 "기기 또는 기타 ID"로 신고한다.

2026-12-05 사용자 결정: 가져오기마다 끄던 분류 제안 선택을 없앴다. 읽거나 가져온 내역은 항상 분류 제안을 받고, 동의는 가입할 때 받는다(`categories-v1`). 그 전에 가입한 계정은 처음 분류하기 전에 한 번 묻고, 동의 전에는 가맹점 이름을 보내지 않는다. 그래서 분류 익명 기록은 "필수"로 신고한다.

## iOS 개인정보 매니페스트와 라벨

**저장소에서 완료**: `ios/App/App/PrivacyInfo.xcprivacy`를 App 대상에 추가했다.

- 추적 없음, 추적 도메인 없음.
- 수집 유형: 이름, 이메일, 사용자 ID, 구매 기록(연결됨, 앱 기능), 기타 금융 정보(연결됨, 앱 기능), 기타 금융 정보(연결 안 됨, 분석 — 분류 익명 기록), 기타 사용자 콘텐츠(디자인), 기타 진단 데이터, 제품 상호작용(요청 기록, 연결됨, 앱 기능), 기타 데이터 유형(IP 주소, 연결됨, 앱 기능) — 모두 추적 아님.
- 필수 사유 API: 파일 타임스탬프 `C617.1`(앱 컨테이너 안의 파일). `NativeModelFilesPlugin`의 `attributesOfItem`과 기기 모델 프레임워크(`capllama`)의 `stat`이 내려받은 모델 파일 크기를 읽는다. Capacitor와 CapacitorCordova는 자체 매니페스트를 포함한다. `CantooCapacitorLlama`에는 매니페스트가 없어 앱 매니페스트에 함께 선언했다. `CapacitorApp`도 매니페스트가 없지만 필수 사유 API를 쓰지 않아 선언할 것이 없다.

**App Store Connect 라벨 답변(확정, 입력은 사용자 필요)** — 추적: 아니요. 모든 항목은 "추적에 사용" 아니요.

| 유형 | 사용자와 연결 | 목적 |
| --- | --- | --- |
| 연락처 정보 › 이름 | 예 | 앱 기능 |
| 연락처 정보 › 이메일 주소 | 예 | 앱 기능 |
| 식별자 › 사용자 ID | 예 | 앱 기능 |
| 구입 항목 › 구입 내역(사용자가 기록한 거래) | 예 | 앱 기능 |
| 금융 정보 › 기타 금융 정보(같은 거래) | 예 | 앱 기능 |
| 금융 정보 › 기타 금융 정보(분류 익명 기록) | 아니요 | 분석 |
| 사용자 콘텐츠 › 기타 사용자 콘텐츠(다이어리 디자인) | 예 | 앱 기능 |
| 진단 › 기타 진단 데이터 | 예 | 앱 기능 |
| 사용 데이터 › 제품 상호작용 | 예 | 앱 기능 |
| 기타 데이터 › 기타 데이터 유형(IP 주소) | 예(추적 ID로 서버 기록과 이어짐) | 앱 기능(보안·사기 방지) |

`PrivacyInfo.xcprivacy`는 이 표와 같다(IP 주소는 `NSPrivacyCollectedDataTypeOtherDataTypes`, 연결됨, 앱 기능).

**사용자 필요**: Xcode 26 보관(archive)에서 `App.app/PrivacyInfo.xcprivacy`가 들어 있는지 확인하고 "Generate Privacy Report"로 합쳐진 보고서를 본다. App Store Connect의 앱 개인정보 라벨을 위 라벨 답변 표대로 입력한다(매니페스트와 같다). Apple은 서버를 거쳐 실시간으로만 처리하고 저장하지 않는 데이터(카드 원문, 가계부 질문)를 "수집"으로 보지 않는다. 수출 규정 질문: 앱은 OS 표준 암호화(HTTPS, 기기 저장 암호화)만 쓰므로 면제 대상으로 답할 수 있다 — 법적 답변이므로 사용자가 확인 후 입력한다(`ITSAppUsesNonExemptEncryption`는 추가하지 않았다).

## 개인정보 처리방침과 계정 삭제 URL — 저장소에서 완료, 배포는 사용자 필요

2026-12-04까지 `https://speely.app/privacy`, `/account-deletion`은 404였다. 2026-12-05 서버가 두 정적 페이지를 내보낸다(`server/policy-pages/`, 스크립트·외부 자원 없음, 앱 CSP 그대로). 운영 서버에는 아직 배포하지 않았다.

- 처리방침 `https://speely.app/privacy`: 운영 주체(개인 개발자), 지원·삭제 연락처 `support@speely.app`, 항목별 보관 기간, Jev·Resend·Google Cloud 처리와 국외 이전. 앱은 가입 화면, 설정 › 내 계정, Android 문자·알림 가져오기 안내에서 이 주소로 연결한다.
- 계정 삭제 안내 `https://speely.app/account-deletion`: 앱·웹의 설정 › 계정 탈퇴 절차, 로그인할 수 없을 때 이메일 요청, 삭제·잔존 데이터와 기간.
- 앱 내 삭제: **저장소에서 완료.** 설정 › 계정 탈퇴(재인증, 공유 가계부 승계 선택, 본인 거래 삭제). [탈퇴 검토](../reviews/account-deletion-review.md)
- 사용자 필요(배포 전): 처리방침의 표시된 자리 — TypeSafe 법인명·이전 국가, Resend 법인명·소재국, 개인정보 보호책임자 성명, Cloud Logging `_Default` 버킷의 위치(Terraform이 정하지 않아 기본값 global; 서울로 고정하거나 그대로 적는다), Cloud Trace의 보관 위치(계정·가계부 ID가 담긴 span, 30일) — 를 채운다. 자리표시가 남아 있으면 `infra/scripts/deploy.sh`가 배포를 멈추고, `main`으로 가는 PR·푸시의 Vitest(`tests/server/policy-pages.test.ts`)가 실패한다. `support@speely.app` 받은편지함을 만든다(현재 `noreply@` 발신만 있음). 출시 전 한국 개인정보 법률 검토를 권장한다.
- `/.well-known/assetlinks.json`과 `apple-app-site-association`도 현재(2026-12-04) 403이다. 메일 링크를 앱으로 여는 App Link/Universal Link에 필요하다. 두 파일을 내보내는 서버 코드(`server/app-links/`)는 이미 있고, `SPEELY_ANDROID_CERT_FINGERPRINTS`(서명 키 SHA-256 지문)와 `SPEELY_IOS_APP_IDS`(Team ID 포함 앱 ID) 값만 비어 있다(사용자 필요).

## 콘텐츠 등급 — 사용자 필요(설문 입력)

IARC(Play)·Apple 설문 예상 답변: 폭력·성적 콘텐츠·욕설·약물·도박·공포 없음; 위치 공유 없음; 디지털 상품 구매 없음; 광고 없음; 사용자 간 상호작용은 초대한 사람끼리 가계부를 함께 쓰는 것뿐(공개 채팅·프로필 없음); 무제한 웹 접근 없음. 예상 등급: Play 전체이용가(IARC 3+), App Store 4+. 카테고리: 금융(Finance).

## 스크린샷 — 사용자 필요(촬영)

합성 계정과 합성 거래로 찍는다(실제 카드 내역 금지).

- Play: 휴대전화 스크린샷 2~8장(16:9 또는 9:16, 짧은 변 320px 이상), 그래픽 이미지 1024×500. 태블릿을 지원 대상으로 표시하면 7·10인치 스크린샷 추가.
- App Store: 6.9인치 iPhone(1320×2868 등)과 13인치 iPad(2064×2752 세로 또는 2752×2064 가로) 모두 필수. iPad는 지원한다(아래 iPad 지원). 13인치 화면은 iOS 시험 전용 iPad 시뮬레이터(`Speely_iOS_Suite_iPad`, iPad Pro 13인치 M4)가 같은 해상도라 거기서 찍을 수 있다.
- 권장 화면: 나의 다이어리, 소비 내역, 소비 가져오기(붙여넣기), 분류 확인, 함께 쓰기, 소비 이야기, 다이어리 꾸미기, 설정의 수집 안내(Android).

## iPad 지원 — 저장소에서 완료, iPad 시뮬레이터 전체 실행은 미완료

사용자 결정(2026-12-05): iPad를 지원한다. iOS 타깃은 이미 iPhone과 iPad(`TARGETED_DEVICE_FAMILY = "1,2"`), iPad 네 방향(`UISupportedInterfaceOrientations~ipad`)을 선언하므로 번들 설정은 바꾸지 않았다.

- 웹 화면: 701px 이상에서는 왼쪽 메뉴와 넓은 본문 레이아웃을 쓴다(휴대전화 한 줄 레이아웃이 늘어나지 않음). 터치 화면(`pointer:coarse`)에서는 입력란 글자를 16px로 두어 iPad에서도 입력할 때 화면이 확대되지 않는다.
- 시험: Playwright `tablet` 프로젝트(iPad Pro 11, `tests/e2e/tablet-*.spec.ts`)가 세로·가로에서 로그인, 직접 기록, 가져오기 대화상자와 파일 선택, 모든 가계부 화면의 가로 넘침·잘림·본문 폭·입력 확대를 검사한다. `npm run test:e2e`에 desktop·mobile과 함께 실행된다.
- iOS 시뮬레이터: `npx tsx scripts/device/ios/ios-suite.ts --device ipad`가 iPad Pro 13인치 시뮬레이터에서 전체 시험을 돌린다([iOS 검증](../validation/ios-validation.md)). 아직 실행하지 않았다(미완료, 사용자 또는 오케스트레이터가 실행).
- 남은 것: 실제 iPad 확인, 13인치 iPad 스크린샷 촬영(위 스크린샷).

## 접근성 — 저장소에서 완료(PR #57, 2026-10-23 병합)

`tests/e2e/accessibility.spec.ts`가 데스크톱·모바일 프로젝트에서 가입·로그인·비밀번호 찾기/재설정, 빈 가계부와 기록이 있는 가계부의 모든 화면, 공유 분류, 다이어리 꾸미기·위젯 편집·모든 테마·임의 위젯 색, 가져오기(붙여넣기·직접 기록·미리보기·등록 알림), 탈퇴 확인을 axe WCAG 2.2 AA 규칙으로 검사한다. axe가 보지 않는 입력란 테두리 대비(3:1), 위젯 도구의 초점 가림, 모바일 44px 터치 영역, 데스크톱 200%·400% 확대에서 가로 스크롤 없음도 확인한다. 가져오기 대화상자의 초점 가두기·복원은 `tests/e2e/import-keyboard.spec.ts`가 검사한다. Android·iOS 셸은 WebView 하나뿐이라 TalkBack·VoiceOver는 같은 웹 의미 구조를 읽는다. 실제 기기에서 TalkBack·VoiceOver로 훑어보는 수동 점검은 남아 있다(사용자 필요, 물리 기기).

## 사용자만 할 수 있는 일

1. Google Play 개발자 계정과 Apple Developer Program 가입(사업자/개인 결정 포함).
2. 서명 키: Play 앱 서명 업로드 키, Apple 배포 인증서·프로비저닝 프로필. 키 지문과 Team ID로 App Link/Universal Link 파일을 만든다.
3. Xcode 26 빌드 환경.
4. 브랜드 아이콘·스플래시 원본.
5. 처리방침의 남은 자리(Jev·Resend 법인과 국가, 보호책임자 성명), `support@speely.app` 받은편지함, 법률 검토.
6. 스토어 등록정보(이름, 짧은·긴 설명, 카테고리, 스크린샷), 데이터 보안 양식·개인정보 라벨·콘텐츠 등급·SMS 권한 신고서 입력.
7. 심사용 계정·서버와 SMS 심사 동영상.
8. 심사 제출.
