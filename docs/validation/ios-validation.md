---
description: "iOS simulator suite: the one command, the dedicated simulator, the per-case servers and records, what each case covers, the latest results and what still needs a physical iPhone."
---

# iOS 실행 검증

iOS 시험은 명령 하나로 전체를 실행한다. 전용 시뮬레이터에서 실제 네이티브 앱과 WKWebView를 XCUITest로 조작하고, 각 사례는 자기 임시 서버와 SQLite를 쓴다. Jev는 운영 키가 아닌 스테이징·개발 `TYPESAFE_API_KEY`로 실제 Jev(Typesafe)가 답하고, 키가 없으면 시험이 바로 실패한다. 운영 서버(`speely.app`)에는 요청하지 않는다. 시뮬레이터 통과는 iPhone 실기기 성능·메모리·배터리·서명 검증을 대신하지 않는다.

## 준비

- Xcode 16.2(16C5032a), iOS 18.3 시뮬레이터 런타임, Node 24, CocoaPods, `xcodeproj` gem이 있는 Ruby.
- `npm ci`가 기기 모델 플러그인 패치를 적용한다. `@cantoo/capacitor-llama` 0.1.6은 iOS 프레임워크를 포함하지 않으므로 네이티브 준비는 비교할 원본 없이 진행한다.
- 실제 카드 원문과 `.orca/drops/`는 쓰지 않는다. Jev에는 합성 원문만 보낸다. 실행 환경의 `TYPESAFE_API_KEY`만 사례 서버에 전달하고, 다른 공급자 키는 전달하지 않는다.

## 실행

```sh
npx tsx scripts/device/ios/ios-suite.ts                 # 전체
npx tsx scripts/device/ios/ios-suite.ts --only csv,jev  # 일부 사례
npx tsx scripts/device/ios/ios-suite.ts --ruby ~/.rbenv/shims/ruby
npx tsx scripts/device/ios/ios-suite.ts --device ipad   # iPad 시뮬레이터에서 전체
```

- **시뮬레이터**: `--device`(`iphone` 기본, `ipad`)가 고른다. 목록은 `scripts/device/ios/ios-simulator.ts`의 `suiteSimulators` 한 곳에 있다. `Speely_iOS_Suite`(iPhone 16, iOS 18.3) 또는 `Speely_iOS_Suite_iPad`(iPad Pro 13인치 M4, iOS 18.3)를 없으면 만들고, 시작 전 지우고 부팅한다. 끝나면(실패·SIGINT·SIGTERM 포함) 다시 지우고 종료한다. 사용자 기기와 다른 시뮬레이터는 건드리지 않는다. 다른 xcodebuild와 동시에 실행하지 않는다. 스테이징 같은 커밋 확인은 iPhone 전체 실행만 기록한다. `--device ipad` 실행은 결과를 남기지만 그 기록을 대신하지 않는다.
- **지운 뒤 늦은 부팅 화면**: iOS 18.3 시뮬레이터는 지운 뒤 처음 부팅하면 `simctl bootstatus`가 끝나고 약 35–55초 뒤에 Apple 로고 부팅 화면을 약 2초 동안 한 번 더 띄운다. 이때 열려 있는 앱 위를 덮어 그동안의 탭이 사라진다. 시뮬레이터 준비(`prepareSuiteSimulator`)는 화면을 캡처해 이 화면이 나타났다 사라질 때까지(최대 3분) 기다린 뒤 끝난다. 그래서 준비가 약 1분 길어진다.
- **빌드 한 번**: 앱을 고정 루프백 주소(`http://127.0.0.1:8796`, 시험 전환기)로 한 번 빌드한다. 사례마다 전환기를 그 사례의 서버나 장애 주입 프록시로 돌리고, 사례 사이에는 503을 답한다.
- **API 주소 확인**: 빌드된 앱, 그리고 사례마다 설치한 앱의 `capacitor.config.json`과 웹 자산이 전환기 주소만 가리키는지 시험 전에 확인한다. 다르면 실행을 멈춘다.
- **사례마다**: 앱과 시험 러너를 지우고 키체인을 초기화한 뒤 새 서버(`PORT=0`, 새 SQLite, `SPEELY_LOG_LEVEL=debug`, 실제 Jev)를 띄운다. 해당 테스트 메서드 하나만 실행하고, 결과 번들의 그 메서드가 `Passed`인지 확인한 뒤 검증기(`verify-ios-*.ts`)로 DB와 요청 기록을 따로 검사한다. 건너뛴 결과나 이전 결과는 통과로 세지 않는다.
- **정체 재시도**: 시뮬레이터가 멈춘 사례만 한 번 다시 돌린다. 멈춤은 xcodebuild 증거로만 판단한다(`scripts/device/ios/xcode-test-verdict.ts`, 스테이징 iOS 인수테스트와 같은 규칙). 테스트 메서드가 XCTest 허용 시간(15분)을 넘겼고 결과 번들의 실패가 그 초과 하나뿐이며, `xcodebuild.log`에 "App animations complete notification not received"(XCTest가 앱 유휴를 60초 기다리다 포기한 기록)가 3번 이상 있을 때, 또는 xcodebuild가 제한 시간(25분)을 넘겨 중지됐을 때다. 단언 실패가 하나라도 있으면 다시 돌리지 않고 실패로 남는다. 다시 돌리기 전에 멈춘 시도의 사례 폴더(xcodebuild 기록, `test.xcresult`, 서버 기록과 SQLite)를 `<사례>.stalled-attempt-1/`로 옮겨 남기고, 전용 시뮬레이터를 지우고 다시 부팅한 뒤 새로 설치한 앱과 새 서버로 처음부터 돌린다. 한도는 사례마다 시도 2번(재시도 1번), 실행마다 재시도한 사례 2개다. 같은 사례가 다시 멈추거나 한도를 넘은 멈춤은 그 사례의 실패다. 실행 끝 줄과 `summary.json`의 `stallRetried`(사례별 `stalledAttempts`)가 다시 돌린 사례를 적는다. 재시도 하나는 xcodebuild 제한 시간(25분)에 시뮬레이터 재부팅·앱 설치를 더해 최대 약 27분이 걸리므로, 재시도 2번을 다 쓰는 실행은 최대 약 55분 길어진다.

### 정체 원인 실험 (`--experiment`)

인증 화면 입력란 정체의 용의자를 하나씩 뺀 전체 실행이다. 실험 실행은 같은 커밋 기록(`suite-runs`)에 남지 않고, `summary.json`의 `experiment`와 빌드 기록의 `authFields`가 어떤 변형이었는지 적는다.

```sh
npx tsx scripts/device/ios/ios-suite.ts --experiment bare-auth-fields   # 3번
npx tsx scripts/device/ios/ios-suite.ts --experiment form-autofill-off  # 3번
npx tsx scripts/device/ios/ios-suite.ts --experiment text-auth-password # 3번
```

PR #95의 두 변형(6번)은 둘 다 판정 4번 이상(bare 16번, autofill-off 10번)으로 용의자가 아니었다. 그다음 남은 두 읽기, "인증 입력란"과 "실행 직후 첫 1–3번째 키보드"는 인증 입력란이 늘 첫 키보드여서 겹친다. `reports/ios-suite/` 22번 실행(앱 실행 1,623번, 키보드 열림 3,246번)을 `readIdleStallStarts`로 다시 세면 둘이 갈린다.

- 실행 안 1–3번째 키보드 열림: 인증 입력란 68/1,996(3.4%), 그 밖의 입력란 0/124. 그 밖 124번에서 인증과 같은 비율이면 약 4.2번이 기대되고, 0번일 확률은 약 1.4%다. 그 밖의 첫 번째 열림만 보면 0/72(모두 재실행 뒤 가계부·표 입력란: draft, local, table-draft, deletion; 같은 비율이면 약 2.5번 기대, 0번일 확률 약 8%).
- 옛 실행은 인증 입력란을 이름표가 아닌 질의로 적는다: `TextField (Element at index 0|1)`, `SecureTextField (First Match)`, `"hello@example.com" TextField`, `"가계부에서 사용할 이름" TextField`(가입 이름 칸의 placeholder). 이것들을 인증으로 세야 위 숫자가 나온다.
- 실행 후 20초 안 열림: 인증 68/1,995, 그 밖 0/74. 4번째 이후 열림 0.2%(2/1,126)는 모두 인증이 아닌 입력란이다.
- 재실행(launch 1, 2) 뒤의 인증 첫 열림도 7/83 멈춘다. 처음 설치한 실행만의 일도 아니다.
- 늦은 인증 포커스(4번째 이후, 20초 이후)는 22번 실행에 한 번도 없어 "인증 입력란이면 언제든"은 따로 보지 못했다. 이 실험의 판정과는 상관없다.
- 비밀번호 칸이 있는 다른 폼(비밀번호 변경 세 칸 0/66, 탈퇴 확인 0/9)은 멈추지 않았다. 둘 다 아이디(이메일) 칸이 없다.

그래서 키보드 예열은 원인을 없애지 못한다. 남은 인증 화면만의 차이는 이메일과 비밀번호 칸이 한 폼에 있는 것, 곧 WebKit이 로그인 폼으로 인식하는 것이다.

- `bare-auth-fields`: 이 실행의 `native-debug` 빌드에서만 가입·로그인 입력란의 `autoComplete`(nickname, email, new/current-password)와 이메일의 `type="email"`을 뺀다(`scripts/build/suite-auth-fields-plugin.ts`). 비밀번호의 `type="password"`는 시험이 SecureTextField로 찾으므로 남는다. iOS 전용(`SPEELY_NATIVE_PLATFORM=ios`) `native-debug` 빌드이면서 API 주소가 루프백(`http://127.0.0.1:<포트>`)일 때만 켜지고, 그 밖의 빌드(Android 휴대폰·에뮬레이터, 두 플랫폼 동시, HTTPS 주소, `native-release`, 웹 빌드)에서 켜면 빌드가 멈춘다. 웹 빌드 증거(`speely-web-build.json`)는 `authFields`를 적고, 증거 검사는 기본으로 `bare`를 거부한다. 이를 받아들이는 곳은 그 실험 실행의 빌드 확인과 사례 검증기(`suite-build-evidence.ts`, 보고서의 `authFields`와 대조)뿐이라 Android 같은 커밋 게이트·장치 검증·스테이징은 bare 빌드를 제품 빌드로 보지 않는다. 다음 일반 실행이 다시 빌드하면서 `ios/App/App/public`을 제품 입력란으로 되돌린다.
- `form-autofill-off`: 조용한 키보드 설정에 더해 시뮬레이터의 WebKit 연락처·카드 자동 완성(`com.apple.WebUI` `AutoFillFromAddressBook`, `AutoFillCreditCardData`, iOS 18.3 런타임에 있는 키)을 끈다. 예측(QuickType)·자동 수정·예측 막대·비밀번호 자동 완성은 이미 모든 실행에서 꺼져 있다.
- `text-auth-password`: `bare-auth-fields`에 더해 같은 빌드에서 비밀번호의 `type="password"`를 `type="text"`로 바꾼다(`authFields: bare-text-password`). `bare-auth-fields`와의 차이는 이 하나라 폼에 자격 증명 칸이 남지 않는다. 시험은 xcodebuild가 넘기는 `SPEELY_SUITE_AUTH_FIELDS`로 이를 알고 비밀번호를 `TextField "비밀번호"`로 찾는다(그 밖의 실행은 지금처럼 SecureTextField). 빌드 제한과 증거 기록은 `bare`와 같다.
- **세는 것**: 각 실행 `summary.json` → `idleStalls.stallStarts` 중 `Tap "이름"`, `Tap "이메일"`, `Tap "비밀번호"`로 시작한 것(인증 입력란 정체 시작). 전체 실행 하나에 인증 입력란 포커스가 약 90–95번 있다. 대조군은 PR #92 이후 같은 하네스의 일반 실행 `1793203995416`, `1793213593000`, `1793219889378`: 279번 중 10번(3.6%, 그 전 12번 실행 2.8%). 다른 입력란은 약 0.3%다.
- **판정(변형마다 3번, 인증 포커스 약 280번)**: 원인이 그대로면 2.8%로도 약 8번이 기대된다.
  - **1번 이하**: 그 용의자가 원인이다(원인이 그대로일 때 1번 이하일 확률 약 0.4%).
  - **4번 이상**: 그 용의자만으로는 아니다(원인이 사라져 다른 입력란 수준 0.3%가 됐다면 4번 이상일 확률 약 1%).
  - **2–3번**: 2번 더 돌려 5번(인증 포커스 약 465번)을 합쳐 다시 본다. 합계 4번 이하면 원인(원인이 그대로일 때 약 0.4%), 5번 이상이면 아니다(원인이 사라졌을 때 약 1.4%).
- **결과가 말하는 것**:
  - `form-autofill-off`가 없앤다: 하네스만의 수정이다. 그 두 설정을 조용한 키보드에 넣는다.
  - `bare-auth-fields`만 없앤다: 입력란의 자동 완성 힌트가 WebKit→UIKit 입력 종류로 넘어가며 시작하는 표시가 원인이고, 시뮬레이터 설정으로는 닿지 않는다. 제품 입력란을 바꾸면 실제 사용자의 비밀번호 자동 완성이 사라지므로 제품 결정이다. 이름·이메일 정체만 사라지고 비밀번호 정체가 남으면 비밀번호 칸(보안 입력)의 자동 완성 경로를 따로 의심한다.
  - 둘 다 없애지 못한다(PR #95 결과): 힌트와 자동 완성이 아니다. 인증 화면에만 남는 차이는 비밀번호 칸이 있는 폼 자체(WebKit의 로그인 폼 인식)다.
  - `text-auth-password`가 없앤다(1번 이하, 또는 5번 합계 4번 이하): 비밀번호 칸이 있는 로그인 폼을 WebKit이 열 때 시작하는 표시가 원인이다. 이름·이메일 정체도 함께 사라져야 한다(그 칸들은 비밀번호 칸보다 먼저 포커스되므로 폼 인식 말고는 설명이 없다). 제품 폼에서 비밀번호 칸을 뺄 수는 없으니 시뮬레이터 설정이나 하네스에서 그 표시를 끄는 길을 찾고, 없으면 제품 결정으로 올린다. 이 PR 자체는 정체를 고치지 않는다.
  - 이 변형은 비밀번호 칸의 보안 입력과 자동 대문자 같은 키보드 특성도 바꾼다. 그래서 "자격 증명 폼"이라는 읽기는 이름·이메일 정체까지 사라질 때만 선다.
  - 비밀번호 정체만 사라지고 이름·이메일 정체가 남는다(비밀번호 칸 0번, 이름·이메일 4번 이상; 예: 6번, 모두 `Tap "이름"`/`Tap "이메일"`): 아래 "4번 이상" 가지로 읽지 않는다. 비밀번호 칸의 정체는 그 칸 자신(보안 입력 또는 WebKit의 비밀번호 입력란 처리) 때문이고, 이름·이메일 정체는 폼 인식과 무관한 다른 원인이다. 두 갈래를 따로 판정한다.
    - 비밀번호 칸(3번에 약 100번 포커스; 22번 실행 24/718, 최근 9번 12/297): 3번에 0번이면 그 칸만의 원인이 사라진 것이다(원인이 그대로면 약 3–4번 기대, 0번일 확률 약 2–3%). 1번 이상이면 사라지지 않은 것으로 보고, 이 가지가 아니다. 이름·이메일 때문에 2번 더 돌렸으면 비밀번호 칸도 5번 합계로 보고, 그 합계가 1번 이상이면 "못 없앤다" 가지다.
    - 이름·이메일(3번에 약 180번 포커스, 원인이 그대로면 약 6번 기대): 4번 이상이면 남은 것이다(원인이 사라져 0.3%가 됐다면 4번 이상일 확률 약 0.2%). 2–3번이면 2번 더 돌려 5번(약 300번) 합계 5번 이상이면 남은 것, 4번 이하면 사라진 것이다(원인이 그대로일 때 4번 이하 약 3%, 사라졌을 때 5번 이상 약 0.2%). 1번 이하면 위 "없앤다" 가지다.
  - `text-auth-password`도 못 없앤다(4번 이상, 또는 5번 합계 5번 이상, 비밀번호 칸 정체도 남을 때): 폼의 입력 종류가 아니다. 인증 화면 자체(실행 직후 처음 그려지는 화면, 레이아웃)가 남는다. 다음 실험은 인증이 아닌 입력란을 실행 직후 인증 화면 위에서 여는 것이다.
- **정체를 고쳤다고 할 조건**: 고치는 PR은 실험 변형이 아니라 일반 실행(`--experiment` 없음)으로 판정한다. 같은 하네스로 3번 돌려 인증 입력란 정체 시작이 1번 이하이고(지금 2.8–3.6%면 약 8–10번 기대), 그 3번 모두 정체 재시도 없이 통과해야 한다. 2–3번이면 2번 더 돌려 5번 합계 4번 이하일 때만 고쳤다고 한다.

### 로그인된 채로 시작하는 사례 (시작 세션 주입)

**결정(사용자)**: 정체 원인 실험 세 가지는 모두 원인을 없애지 못했다(변형마다 3번, PR #96 판정 기준 4번 이상이면 아님).

| 변형 | 실행 (`reports/ios-suite/`) | 인증 입력란 정체 시작 |
|---|---|---|
| `bare-auth-fields` | 1793231177958, 1793246070261, 1793261433084 | 5 + 6 + 5 = 16 |
| `form-autofill-off` | 1793239103745, 1793253915543, 1793268885865 | 3 + 5 + 2 = 10 |
| `text-auth-password` | 1793278029705, 1793283426140, 1793290981986 | 2 + 5 + 0 = 7 |

`text-auth-password`의 정체는 이름·이메일·비밀번호에 고루 있어 "비밀번호만 사라짐" 가지도 아니다. 인증 탭에서만 XCTest의 유휴 대기를 건너뛰는 길은 막혔다: Xcode 16.2 XCTest에는 한 동작의 유휴 대기를 끄는 공개 API가 없고, 키보드 정체는 시작되면 그 앱 프로세스가 끝날 때까지 이후 모든 대기를 60초씩 멈추게 하므로(9번 실행의 정체 시작 39번 중 프로세스 안에서 풀린 7번은 모두 선택 메뉴였다) 탭 하나의 대기를 건너뛰어도 다음 단계가 멈춘다. 1793283426140의 `카테고리 이름` 정체도 같은 프로세스에서 앞선 `비밀번호` 정체가 이어진 것이다. 그래서 정체 노출을 줄인다: 인증 흐름이 주제가 아닌 사례는 로그인된 채로 시작해 인증 화면 키보드를 열지 않는다. 정체를 숨기지는 않는다. 인증 사례는 그대로 실제 폼을 쓰고, 어디서든 정체는 세고 예산을 넘으면 실행이 실패한다.

- **방법**: 사례 서버를 띄우고 픽스처를 준비한 뒤, 하네스가 실제 공개 API로 계정을 만들거나(`POST /api/auth/register`, 이름은 검증기가 찾는 이름, 이메일은 `ios-seeded-<uuid>@example.test`) 픽스처가 만든 계정으로 로그인한다(`POST /api/auth/login`). 정상 자격 증명 검사를 그대로 거친다. 받은 세션은 시험 전환기(`scripts/device/ios/api-switchboard.ts`)가 앱에 건넨다. 앱이 그 세션을 스스로 보내기 전까지 앱 요청(CORS 사전 요청 제외)에 그 세션 쿠키를 붙이고, 응답에 서버가 발급한 `Set-Cookie` 줄을 그대로 더한다. 앱이 자기 쿠키 저장소에서 그 세션을 처음 보내는 순간부터는 아무것도 바꾸지 않는다. 앱은 다시 연 사용자처럼 `/api/me`로 세션을 복원한다(`scripts/device/ios/seeded-session.ts`).
- **제품과 서버는 바뀌지 않는다**: 서버 경로·플래그·앱 코드는 그대로다. 전환기는 iOS 시뮬레이터 시험에만 있는 하네스이고, 앱 빌드(`native-debug`, 베타, 릴리스)는 이 기능과 무관하게 바이트 단위로 같다. 그래서 빌드 증거에 따로 적을 것이 없다.
- **시험이 아는 법**: xcodebuild가 시험 러너에 `SPEELY_SUITE_SESSION=seeded`를 넘기면 `startSignedUp`/`startSignedIn`이 폼 대신 "Seeded session: signed in without the auth form" 활동 안에서 로그인 화면(`설정 열기`)을 30초까지 기다린다. 이 값이 없는 실행(스테이징 iOS 인수테스트 포함)은 지금처럼 폼으로 가입·로그인한다.
- **확인**: 앱이 끝까지 그 세션을 스스로 보내지 않으면(쿠키가 저장되지 않으면) 사례가 실패한다("The app never sent the seeded session back from its own cookie store"). `report.json`의 `seededSession`이 계정 id, 세션을 붙인 요청 수, 전달 여부를 적는다.
- **기록에서 가르기**: `idle-stalls.json`의 앱 실행 기록마다 `seededSession`이 주입으로 시작한 사례의 실행(위 활동을 남긴 실행과 그 뒤의 재실행)인지 적고, `summary.json` → `idleStalls.seededLaunches`가 그런 실행 수와 그 안의 정체 시작 수를 센다. 나머지는 실제 폼 사례의 실행이다.

| 묶음 | 사례 | 이유 |
|---|---|---|
| 실제 폼 | `local` | 가입이 주제(첫 화면과 가입 폼 자체를 확인) |
| 실제 폼 | `session-restart` | 세션 복원이 주제 |
| 실제 폼 | `password` | 비밀번호 변경, 로그아웃, 옛·새 비밀번호 로그인이 주제 |
| 실제 폼 | `deletion`, `remote-deletion` | 계정 탈퇴와 탈퇴 뒤 로그인 거절이 주제 |
| 새 계정 주입 | `draft`, `duplicate`, `missing-year`, `file`, `file-utf16`, `csv`, `import-draft`, `extraction-failure`, `table`, `jev`, `table-batch`, `table-draft`, `table-cancel`, `categories`, `design-save`, `design-draft`, `outbox`, `refresh` | 가입은 시작 조건일 뿐이다. 가입 폼은 `local`과 인증 사례가 맡는다 |
| 픽스처 계정 로그인 주입 | `people`, `conflict`, `conflict-latest`, `people-conflict`, `people-conflict-latest`, `design-conflict`, `design-conflict-latest` | 픽스처가 공개 API로 만든 계정의 원장이 시작 조건이다. 로그인 폼은 `password`와 `deletion`이 맡는다 |
| 해당 없음 | `key-erasure` | UI 없는 암호화 단위 시험 |

- **기대치(지난 25번 일반·실험 실행의 기록으로 계산)**: 주입으로 사라지는 것은 그 사례들의 인증 입력란 정체 시작이다(53번, 실행당 약 2.1번). 남는 것은 실제 폼 사례 다섯 개의 인증 정체(포커스 564번에 25번, 실행당 약 1.0번, 사례마다 재시도로 이어짐)와 인증이 아닌 정체(선택 메뉴와 그 밖의 입력란, 14번, 실행당 약 0.56번, 대부분 주입 사례 안)다. 그래서 실행당 정체 시작은 약 3.7번에서 약 1.6번으로 줄 것으로 본다.
- **받아들일 조건(이 변경, 오케스트레이터 실행)**: 이 변경은 주입 실행만으로 판정한다. 실제 폼 사례 다섯 개의 정체는 이 변경이 고친다고 하지 않는 것이라 판정에 넣지 않는다. `--experiment` 없는 일반 실행 3번에서:
  - (a) 주입 사례는 모든 시도의 `report.json`에서 `seededSession.delivered`가 `true`이고, 단언 실패로 끝난 주입 사례가 없다. 재시도 한도가 받아내지 못한 정체로 끝난 사례는 (a)에 반하지 않는다.
  - (b) 3번의 `summary.json` → `idleStalls.seededLaunches.stallStarts` 합계가 3번 이하다. 같은 곳의 `keyboardFocusStallStarts`(주입 실행에서 키보드 포커스로 시작한 정체, 기대 0번 가까이)를 따로 함께 보고한다.

  ```sh
  npx tsx scripts/device/ios/ios-suite.ts   # 3번, 매번 새로
  ```

  - **(b)의 근거(포아송 근사)**: 주입이 제대로 되면 주입 실행에 남는 정체는 인증이 아닌 정체뿐이라 3번 합계 λ ≲ 0.56 × 3 ≈ 1.7이고, 3번 이하일 확률은 e^−1.7·(1 + 1.7 + 1.7²/2 + 1.7³/6) ≈ 91%다. 정체가 인증 폼에서 주입 사례의 첫 키보드 열림으로 옮겨 갈 뿐이라면 λ ≈ (2.1 + 0.56) × 3 ≈ 8이고, 3번 이하일 확률은 e^−8·(1 + 8 + 32 + 85.3) ≈ 4%다.
- **실행 전체 통과(같은 커밋 게이트)는 여전히 실제 폼 사례에 노출된다**: 게이트가 요구하는 실행 전체 통과에는 실제 폼 사례 다섯 개의 정체(실행당 약 1.0번)가 그대로 걸린다. 실행당 정체 시작 λ ≈ 1.6, 정체마다 그 사례를 한 번 다시 돌리고(실행당 2개까지), 다시 돌린 시도가 또 멈출 확률을 실제 폼 사례 약 0.2(25번 / 125번 시도), 주입 사례 약 0.02로 두면, 일반 실행 하나가 게이트를 통과할 확률은 약 e^−1.6·(1 + 1.6 × 0.87 + 1.28 × 0.76) ≈ 68%(3번 연속 약 31%)다. 선택 메뉴 정체는 프로세스 안에서 풀리기도 해 재시도로 이어지지 않을 수 있으므로 이 값은 낮은 쪽 추정이다. 실행 전체를 늘 통과시키려면 실제 폼 사례의 정체가 따로 풀려야 한다.
- **실험 변형**: `--experiment` 세 가지는 그대로 돌아간다. 다만 이제 인증 폼은 실제 폼 사례 다섯 개(실행당 인증 포커스 약 23번)에서만 열려, 위 판정 규칙의 숫자(3번에 약 280번)는 맞지 않는다. 세 실험은 모두 결론이 났으므로 다시 돌리지 않는다.

## 기록

`reports/ios-suite/<실행 시각>/` 아래에 남는다(git 제외).

- `summary.json`: 시뮬레이터, Swift 소스 해시, 선택한 사례와 결과.
- `native-debug.log`, `setup-tests.log`, `build-*.log`: 웹 자산·테스트 대상·빌드 로그.
- `<사례>/server.log`: 그 사례 서버의 debug 기록 전체(`.claude/rules/device-cloud-logs.md`).
- `<사례>/report.json`: 요청 경로·상태 추적, DB 경로, 픽스처 정보, 시작 세션 주입(`seededSession`), 결과 요약.
- `<사례>/test.xcresult`, `xcodebuild.log`, `verification.json`·`verification.log`.

## 사례

| 사례 | 확인하는 흐름 |
|---|---|
| `local` | 가입, 수동 기록, 붙여넣은 문자를 Jev로 읽어 등록, 재실행 후 합계; 설치된 비공개 네이티브 프레임워크 |
| `session-restart`, `password` | 8회 재실행 세션 유지, 비밀번호 변경·재로그인 |
| `draft`, `duplicate` | 수동 기록 초안 복구, 같은 거래 확인 화면(연결/별도 결제) |
| `missing-year`, `file`, `file-utf16`, `import-draft` | 문자 파일 선택과 Jev 읽기, UTF-16, 달력에 없는 월·일(02/30)은 날짜를 비워 둠, 가져오기 초안 복구 |
| `csv`, `table`, `jev`, `table-batch`, `table-draft`, `table-cancel` | CSV·XLSX 표의 열 지정·Jev 열 제안·행 묶음·초안·분류 제안 취소 |
| `extraction-failure` | 일부 구간을 읽지 못한 원문 표시와 등록 0건 |
| `categories`, `people`, 충돌 6종 | 공통 카테고리, 사람 정보, 거래·사람·디자인 충돌의 재저장과 최신값 선택 |
| `design-save`, `design-draft` | 디자인 저장 응답 유실 후 재시도, 디자인 초안 복구 |
| `outbox`, `refresh` | 저장 응답 유실 뒤 재실행 재전송, 새로고침 실패 복구 |
| `deletion`, `remote-deletion`, `key-erasure` | 계정 탈퇴, 다른 기기 탈퇴 후 저장소 삭제, 계정별 키 삭제 |

Android 기기 시험에 있고 iOS에 없는 흐름: 개인 규칙, 분류 확인함에서의 카테고리 변경, 초대·공유 화면, 백업, 오프라인 첫 실행, Jev 사용량 거절. 앱에는 거래 한 건 삭제 기능이 없어 원장 삭제는 계정 탈퇴 사례로만 확인한다.

## 결과

2026-10-23, 커밋 `d3f3592`·`11c693d`(`origin/dev` `d8032ec` 위), 전용 시뮬레이터 `Speely_iOS_Suite`(iPhone 16, iOS 18.3), Xcode 16.2(16C5032a), macOS 15.5. 같은 Mac에서 다른 작업 두 개가 함께 실행 중이었다.

- **전체 실행** `reports/ios-suite/1792753185456/`(`d3f3592`): 31개 중 29개 통과. `remote-deletion`은 아래 키보드 정체로 실패했다. `table-draft`는 초안을 이어 쓴 뒤 가져오기 화면이 첫 화면보다 두 화면쯤 길어, 등록 버튼을 끌어 올리는 횟수 8번이 모자라 버튼이 드러나지 않았다는 검사에서 실패했다. 끌기 한도를 16번으로 늘렸다(`11c693d`).
- **단독 재실행** `reports/ios-suite/1792758288496/`(`--only table-draft,remote-deletion`, `11c693d`): 2개 모두 통과. 이로써 31개 사례가 모두 이 브랜치에서 한 번 이상 통과했다.
- 그 전 전체 실행 `reports/ios-suite/1792743869202/`(`2c35c52`)도 31개 중 29개 통과였다. 키보드 정체로 실패한 `conflict`와 `deletion`은 단독 재실행 `reports/ios-suite/1792747930593/`에서 통과했다.
- **`categories` 수정**: 공통 카테고리를 보관한 뒤 "소비 가져오기"·"다이어리 꾸미기"를 누르면 열리지 않던 실패는 앱 결함이 아니었다. 끌어 올린 컨트롤이 상태 표시줄 아래에 있어도 XCUITest는 누를 수 있다고 판단하고, 그 위치를 누르면 iOS가 화면을 맨 위로 올릴 뿐 버튼은 눌리지 않았다(실패 녹화에서 확인). `tapRevealed`가 컨트롤 중심이 상태 표시줄 아래로 올 때까지 끌도록 고쳤고(`2c35c52`), 단독 실행 `reports/ios-suite/1792743649526/`과 위 전체 실행에서 통과했다. 원인과 배제한 가설은 `.trail/learnings/2026-10-23-ios-suite-a-tap-under-the-shlee472.md`에 있다.
- **키보드 정체(환경 결함)**: 입력란을 눌러 키보드가 뜬 뒤 XCTest가 앱이 유휴가 되기를 기다리며 60초마다 "App animations complete notification not received"를 남기고 진행하지 못한다. 앱 메인 스레드는 유휴였고(spindump) 앱에 CSS 애니메이션은 없다. 공유 Mac의 전체 실행마다 31개 중 2–5개가 무작위로 걸렸고(`1792753185456` 1개, `1792743869202` 2개, `1792734207221` 5개), 걸린 사례는 모두 `--only`로 단독 재실행해 통과했다. 테스트 메서드의 XCTest 한도 15분이 정체를 실패로 끝내고, 메서드 밖의 설치·실행 시간까지 포함한 xcodebuild 실행은 25분이 지나면 중지해 실패로 기록한다. 이런 정체는 이제 위 **정체 재시도** 규칙으로 한 번 다시 돌린다.
- 더 이전 전체 실행(`1792734207221`)의 `csv`(표 미리보기 누름이 반영되지 않음)와 `table-batch`(선택 메뉴가 열리지 않음) 실패는 원인을 확정하지 못했다. 두 사례는 단독 재실행과 위 전체 실행에서 통과했다.
- **서버 기록**: 사례마다 debug `server.log`가 남는다. 5xx와 ERROR 기록은 0건이다. 모든 사례 서버가 시작할 때 `log.rejected`를 2건 남긴다: Fastify의 "Server listening at …" 문자열(INFO)과 모델 파일 정적 경로(`.models`)가 없다는 문자열 경고(WARNING). 앱 서버 자체의 기록 결함으로, 이 브랜치는 `server/`를 바꾸지 않아 따로 맡긴다. 운영 서버 요청은 0건이다. 앱의 API 주소는 매 사례 루프백 전환기만 가리키는지 확인했고, 서버는 사례마다 임시로 띄웠다.
- 실행이 끝날 때마다 전용 시뮬레이터를 지우고 종료했다.

## 남은 검증

- 실제 iPhone 실행(서명·Keychain·파일 앱·키보드·성능). 이 문서의 통과는 시뮬레이터 결과다.
- 추출·열 제안·분류의 정확도. 실제 Jev가 답하지만 합성 사례 몇 개는 정확도를 측정하지 않는다.
- 기기 모델 디자인 생성. 디자인 사례는 저장·충돌만 다루며 iOS에서 모델을 실행하지 않는다.
- CSV를 표가 아닌 원문으로 Jev에 읽히는 경로의 iOS 확인. 서버는 이제 CSV·TSV 구간을 칸마다 나누어 가맹점·금액을 따로 고르게 하지만(실제 Jev로 웹에서 확인하는 `csv-model.spec.ts`는 아직 통과 기록이 없다), iOS 시험은 Android처럼 열 지정 경로로만 CSV를 확인한다.

## 이전 기록

아래는 `scripts/device/ios/eval-ios.ts`(제거됨)와 사례별 환경변수로 실행하던 때의 기록이다. 그 명령은 위 `ios-suite.ts --only <사례>`로 대체되었고, 기록에 적힌 `reports/ios-*.json` 경로는 당시 결과다.

### 실제 서버 모델 디자인·채팅 시험

> 서버 모델과 이 iOS 시험(`SPEELY_IOS_SUITE=server`, `testNativeServerModel`)은 제거되었다. 디자인 AI는 기기 모델로, 가계부 질문은 Jev로 옮겼다. 아래는 당시 기록이다. 기기 디자인 경로(`@cantoo/capacitor-llama`)의 iOS 빌드·실행은 아직 검증하지 않았다.

기기 내 추출 시험과 별도로 선택한다. 실제 서버 GGUF가 있어야 하며 모델 대역을 사용하지 않는다.

```sh
SPEELY_NATIVE_PLATFORM=ios SPEELY_IOS_SUITE=server SPEELY_SERVER_MODEL=.models/hf_unsloth_Qwen3-4B-Instruct-2507.Q4_K_M.gguf npx tsx scripts/device/ios/eval-ios.ts
npx tsx scripts/device/ios/verify-ios-server.ts
```

Ruby/CocoaPods 경로가 필요한 환경에서는 기존 절차와 같이 `SPEELY_RUBY` 및 PATH를 지정한다. 하네스는 새 API/DB를 만들고 `testNativeServerModel`만 선택해 실행한다. 시험 결과 노드가 정확히 이 이름으로 통과했는지 확인하며 결과는 `reports/ios-server-eval.json`에 별도로 기록한다. 기본 기기 추출 시험 결과인 `ios-eval.json`을 덮어쓰지 않는다.

2026-09-08 실제 iOS 18.1 시뮬레이터에서 수동 6,500원 입력 → 실제 서버 모델 테마 생성 → 본인 이번 달 소비 질의 → 다이어리 담기/저장 → 앱 종료/재실행 → 로그아웃이 통과했다. 별도 DB 검증은 복숭아 테마, 6개 요소, 본인/이번 달 조회 조건, 거래 금액, 로그아웃 세션 삭제를 확인한다. 결과는 `reports/ios-server-persistence.json`이다.

이 과거 통과의 사람 조건은 기록자 기준이었다. 소비자 구분 도입 뒤에는 `verify-ios-server.ts`가 기록자 전체(`ownerId:null`)·카드 소유자 전체·실제 소비자 본인(`consumerId`)을 요구한다. 과거 보고서는 `reports/ios-server-before-consumer-eval.json`, `reports/ios-server-before-consumer-persistence.json`으로 보존했다.

새 기준 첫 실행은 편집 패널이 상단 저장 버튼을 가려 실패했다(`reports/ios-consumer-save-obscured-failure.json`). 편집 패널 안에 저장 버튼을 추가한 재실행은 XCTest 화면 조작을 통과했지만 DB 검증에서 카드 소유자까지 본인으로 제한한 모델 오류가 발견됐다(`.cache/ios-consumer-payer-overfilter.log`). 따라서 새 소비자 의미의 iOS 연동 전체는 아직 통과가 아니다. 현재 `ios-server-persistence.json`은 이 실패를 기록하며, 검증 도구는 실패 때도 새 보고서를 써서 과거 성공 파일을 최신 성공으로 오인하지 않게 한다. 서버 지시문을 수정하고 별도 실제 모델 평가 후 iOS 재시험이 필요하다.

이 시험에서 두 문제가 발견되어 수정됐다.

- Capacitor iOS의 HTTP 구현은 `connectTimeout`을 URLRequest 응답 대기에도 사용한다. 15초 제한으로 모델 요청이 중단됐다. iOS 디자인/채팅에만 서버 추론 대기 시간인 120초를 적용하며 일반 연결과 Android 연결 제한은 유지한다. 회귀 검사는 `tests/client/native-api.test.ts`에 있다.
- 모바일 채팅의 큰 최소 높이 때문에 입력창이 하단 메뉴와 겹쳤다. 채팅을 사용 가능한 화면 높이에 맞추고 메시지 목록만 내부 스크롤하도록 했다. 키보드 높이 감지는 채팅 화면에서만 동작한다. PC/모바일 제어 시험과 최종 iOS 입력·전송·담기 흐름으로 확인했다.

중간 재실행에서 XCTest의 키보드 유휴 대기가 반복되어 해당 실행을 중단하고 전용 시뮬레이터를 재시작했다. 이것만으로 그 지연의 원인을 확정하지 않는다. 이후 새 시험의 정확한 테스트 노드 통과와 DB 검증을 확인했다. 운영 기기 성능·다양한 질문·오프라인 복구는 여전히 별도 검증이다.


### 2026-09-08 실제 iOS 역할 조회 재검증

`reports/ios-server-eval.json`의 XCTest와 별도 `reports/ios-server-persistence.json` DB 검증이 모두 통과했다. 실제 4B 모델이 본인 소비를 소비자 필터로 저장하고 기록자·카드 소유자는 제한하지 않는지, 6개 위젯/복숭아 테마/6,500원/로그아웃 세션 삭제를 확인했다. `.cache/ios-consumer-server-eval-v3.log`, `.cache/ios-1788876681878.xcresult`. 전용 시뮬레이터는 종료했다. 이 결과는 공통 카테고리 추가 전 빌드이며 실제 두 휴대폰 또는 공통 카테고리 검증으로 확대하지 않는다.


### 공통 카테고리 — 2026-09-09

`SPEELY_IOS_SUITE=categories SPEELY_RUBY=/Users/iseunghwan/.rbenv/shims/ruby npx tsx scripts/device/ios/eval-ios.ts`로 실행한다. 이 하네스는 iOS 자산만 동기화하며 잘못된 suite 이름은 API/시뮬레이터 시작 전에 거절한다. 화면 시험 후 `npx tsx scripts/device/ios/verify-ios-categories.ts`로 해당 XCTest·소스 해시 및 실제 SQLite를 별도 검증한다.

세 번째 실행은 생성·이름 변경·거래 선택·보관·보관된 카테고리 조회 저장·앱 재실행을 통과했다. 한 개의 revision 3 카테고리, 확정된 6,500원 거래, 같은 그룹의 저장된 this-month 필터가 같은 ID를 사용하는지 DB 검증도 통과했다. 결과 `reports/ios-categories-eval.json`, `reports/ios-categories-persistence.json`, `.cache/ios-1788880057919.xcresult`, 화면 `reports/ios-categories-diary.png`. 시뮬레이터는 종료했다.

첫 시험은 커서 맨 앞에서 삭제 키를 보내 새 이름이 기존 이름 앞에 붙었다. 전체 선택 후 교체로 수정했다. 두 번째 시험은 고정 하단 탐색 아래에 있는 보관 버튼을 바로 탭하다 실패했다. 사용자가 하듯 스크롤해 보인 뒤 탭하도록 수정했다. 두 실패 결과는 별도 보존하며 제품 저장 오류로 보고하지 않는다. 이 시험은 실제 iOS 시뮬레이터/앱/API/SQLite와 합성 수동 거래이며 실제 카드사, 실기기, 기기 모델 추출 및 서버 LLM 시험은 아니다.


2026-09-09 공통 카테고리/쿠키 수정 후 서버 모델 회귀: `reports/ios-server-eval.json`의 정확한 XCTest와 `reports/ios-server-persistence.json` 모두 통과. 실제 4B 생성과 본인 소비 조회·저장·재실행·로그아웃, DB의 역할/분류 조건을 확인했다. xcresult `.cache/ios-1788882099522.xcresult`. 시작 연결 실패 UI 수정 전 네이티브 빌드이며 해당 신규 UI의 네이티브 검증은 아니다.

비밀번호 재현: `SPEELY_IOS_SUITE=password SPEELY_RUBY=/Users/iseunghwan/.rbenv/shims/ruby npx tsx scripts/device/ios/eval-ios.ts` 뒤 `npx tsx scripts/device/ios/verify-ios-password.ts`. 쿠키 저장 수정과 실제 통과/실패 증거는 `ios-session-cookies.md`를 참조한다.


조회 실패 복구 시험: `SPEELY_IOS_SUITE=refresh SPEELY_RUBY=/Users/iseunghwan/.rbenv/shims/ruby npx tsx scripts/device/ios/eval-ios.ts` 뒤 `npx tsx scripts/device/ios/verify-ios-refresh.ts`. 실제 거래 저장 직후 읽기 한 번만 실패시키며, 복구 UI/재실행/DB 한 건 및 쓰기 횟수를 검사한다. 모의 LLM을 쓰지 않는 수동 합성 거래의 실제 네이티브/API 시험이다. 실행 결과는 `reports/ios-refresh-eval.json`과 `reports/ios-refresh-persistence.json`을 함께 확인하며 파일/하네스 존재만으로 통과를 판단하지 않는다.


### 실제 파일 선택과 기기 모델 (체크포인트 51)

```sh
SPEELY_IOS_SUITE=file SPEELY_RUBY=/Users/iseunghwan/.rbenv/shims/ruby npx tsx scripts/device/ios/eval-ios.ts
npx tsx scripts/device/ios/verify-ios-file.ts
```

전용 시뮬레이터의 Files 로컬 제공자 저장소에 합성 `speely-synthetic-card.txt`를 준비한다. 제품에 문서 공유 권한을 추가하지 않는다. XCTest는 앱의 파일 선택 버튼 → 나의 iPhone → 시험 폴더 → 실제 파일 아이콘을 선택한다. 파일 본문을 앱에 직접 주입하거나 기기 모델을 대역으로 바꾸지 않는다. 파일의 두 문단을 실제 기본 0.6B 모델이 읽고 사용자가 확인하는 화면에서 2건 등록한 뒤 앱을 종료/재실행한다. 시험 종료 시 준비한 파일을 삭제한다.

첫 실행은 simctl의 개별 공유 컨테이너 조회 명령이 코드 117로 실패해 UI 시험 전에 종료됐다(`.cache/checkpoint51-ios-file.log`). 실제로 동작하는 groups 목록에서 정확한 제공자 ID의 경로를 고르도록 수정했다. 다음 실행은 폴더 이름 글자를 탭한 뒤 폴더 안으로 이동하지 못해 실패했다(`reports/ios-file-checkpoint51-selection-failure.json`). 녹화와 접근성 트리의 실제 Folder 셀/아이콘을 확인해 아이콘을 탭하도록 정정했다. 실패 녹화의 40초 프레임은 `reports/ios-file-picker-failure.png`다.

최종 XCTest 1개/76.161초 통과(`reports/ios-file-eval.json`, `.cache/checkpoint51-ios-file-v3.log`, `.cache/ios-1788893615189.xcresult`). 별도 읽기 전용 DB 검증에서는 테스트식당 9,000원/다정카페 5,000원, 날짜/시각/카드사/통화, source=file, 전체 파일 원문과 행 번호에 연결된 해시를 확인했다. 사람 ID를 추정하지 않고 null로 유지했다. 설치된 실제 GGUF 파일의 639,446,688바이트와 SHA256도 확인했다(`reports/ios-file-persistence.json`). 이번 실행은 기존 모델 캐시를 사용했으며 새 다운로드 시험이 아니다. 재실행 화면 `reports/ios-file-restored.png`에는 14,000원/2건과 분류 확인 대기 2건이 보인다. 분류를 별도 확정한 시험으로 보고하지 않는다.

이는 합성 두 문단 txt의 실제 iOS 파일 선택·기기 모델·저장 경로 검증이다. 실제 카드사 파일·표 형식, CSV/TSV·다른 인코딩, iCloud/타사 파일 제공자, 실제 iPhone은 추가 검증이다. 전용 시뮬레이터는 종료했다.


### 2026-09-09 체크포인트 59: 최신 조회 수정 후 iOS 복구 회귀

체크포인트 58의 최신 조회 응답 제한이 포함된 코드를 새로 네이티브 빌드하고 전용 iOS 18.1 시뮬레이터의 testImportRefreshRecovery를 실행했다. XCTest 1개 통과, 건너뛴 시험 0개다. 실제 API가 7,300원 한 건을 저장한 다음 원장 조회 한 번만 503으로 실패시키고, 읽기 전용 복구 버튼과 앱 종료/재실행으로 합계 유지를 확인했다. 별도 SQLite 검증과 요청 계수 모두 저장 1회/정확한 거래 한 건을 확인했다.

reports/ios-refresh-eval.json 및 reports/ios-refresh-persistence.json, 실행 로그 .cache/checkpoint59-ios-refresh.log, 종합 증거 reports/checkpoint59-validation.json. 기존 보고서는 before-checkpoint59 이름으로 보존했다. 실제 XCTest 첨부 화면을 추출해 reports/ios-refresh-checkpoint59.png에서 7,300원/1건을 직접 확인했다. 종료 후 simctl로 찍은 홈 화면은 시험 화면 증거로 사용하지 않았다. 제품/하네스 소스 및 네이티브 복사 index 해시도 기록했다. 시험 서버와 전용 시뮬레이터는 종료했다.

이는 최신 조회 실패 복구의 네이티브 회귀이며, 이전 응답 순서 역전 자체의 iOS 시험이나 과거 간헐 오류 원인 확정은 아니다. 합성 수동 입력 시험으로 실제 카드사·LLM 품질·실기기 증거를 대체하지 않는다. 전체 베타는 미완료다.


### 2026-09-09 체크포인트 66: 입력 유지의 iOS 실제 앱 회귀

기존 testImportRefreshRecovery를 강화해 직접 기록 입력→붙여넣기 탭 왕복→가맹점 유지→닫기/재열기→가맹점/카드/금액 유지 검사를 추가했다. 최신 코드의 실제 iOS 18.1 네이티브 빌드에서 이 XCTest 1개가 통과했다. 이후 7,300원 실제 저장→강제 조회 503 한 번→읽기 전용 복구→앱 재실행까지 이어 통과했다. 별도 SQLite 검증은 정확한 가맹점/금액 한 건과 실제 쓰기 1회/실패 조회 1회를 확인했다.

reports/ios-refresh-eval.json, ios-refresh-persistence.json 및 checkpoint66-validation.json. 이전 59 통과 보고서는 checkpoint59-passed 이름으로 보존했다. xcresult .cache/ios-1788900975154.xcresult, 로그 .cache/checkpoint66-ios-refresh.log. XCTest 첨부 화면을 추출한 reports/ios-import-session-checkpoint66.png를 직접 확인해 7,300원/1건 표시를 검증했다. 소스 해시가 실행 중 변경되지 않았음을 확인했다. 시험 서버와 전용 시뮬레이터는 종료했다.

미제출 입력은 같은 실행 세션의 창/탭 전환에 보존된다. 저장 전에 앱 프로세스를 종료했을 때 복구하는 기능을 구현·검증한 것이 아니다. 실제 iPhone·Android의 이번 변경 검증, 실제 카드사/모델 품질·오프라인 시작·운영 등 전체 완료 조건은 남아 있다.


### 2026-09-09 체크포인트 69: iOS 초안의 앱 종료 후 복구

새 testManualDraftRestart와 SPEELY_IOS_SUITE=draft를 추가했다. 최신 앱의 실제 iOS 18.1 시뮬레이터에서 가맹점만 작성→명시적 초안 보관→앱 프로세스 종료/실행→초안 이어쓰기→카드/금액 보완→9,100원 저장→두 번째 종료/실행→합계 유지·복원할 초안 없음까지 XCTest 1개/45.233초 통과했다. scripts/device/ios/verify-ios-draft.ts로 별도 SQLite에 IOS DRAFT CAFE/9,100원 한 건임을 확인했다.

reports/ios-draft-eval.json, ios-draft-persistence.json, checkpoint69-validation.json. xcresult .cache/ios-1788901916191.xcresult, 로그 .cache/checkpoint69-ios-draft.log. 실제 XCTest 첨부 화면을 추출한 reports/ios-draft-checkpoint69.png에서 9,100원/1건을 직접 확인했다. 전용 시뮬레이터와 시험 API는 종료했다.

재현: SPEELY_IOS_SUITE=draft SPEELY_RUBY=/Users/iseunghwan/.rbenv/shims/ruby npx tsx scripts/device/ios/eval-ios.ts 후 npx tsx scripts/device/ios/verify-ios-draft.ts. 실제 네이티브 UI와 저장 경로를 사용했으며 모델 대역/추론은 없다. 이번 실행에서 기기 저장소 전체의 원문 잔존 스캔을 한 것은 아니다. 실기기·Android 초안·오프라인 콜드 시작·붙여넣기/파일 초안 등은 남아 전체 목표는 미완료다.

최신 초안 회귀(체크포인트77): SPEELY_IOS_SUITE=draft 실행의 testManualDraftRestart 통과(57.871초), verify-ios-draft 독립 SQLite 한 건/9,100원 통과. xcresult .cache/ios-1788915461785.xcresult, screenshot reports/ios-draft-checkpoint77.png, reports/checkpoint77-validation.json. iOS18.1 전용 시뮬레이터이며 실제 모델 추론은 포함하지 않는다.

### CSV 입력 경로 (81)

`SPEELY_IOS_SUITE=csv SPEELY_RUBY=/Users/iseunghwan/.rbenv/shims/ruby npx tsx scripts/device/ios/eval-ios.ts` 후 `SPEELY_IOS_SUITE=csv npx tsx scripts/device/ios/verify-ios-file.ts`. 실제 Files의 합성CSV 두 승인 행→기본 네이티브 모델→14,000원 저장/재실행 통과(108.588초). 설치모델 SHA/원문sourceKey와 독립SQLite필드를 확인했다. reports/checkpoint81-validation.json. iOS18.1 시뮬레이터이며 물리기기·실제카드사·환불CSV·여러 줄 셀·iCloud 검증은 아니다.

2026-09-09 소스 증거 강화(102): 이후 eval-ios 결과는 빌드 직후의 웹소스manifest snapshot을 webBuildEvidence로 저장한다. verify-ios-file은 이를 현재 src/shared/빌드설정36개와 대조한다. snapshot 없는 구보고서는 이 강화된 검증에서 거절되며 과거시험이 무효라는 뜻은 아니다. 최신 import-draft 실제시뮬레이터/기기모델/독립DB와 해시대조 통과. 네이티브바이너리/환경/운영보안 전체에 대한 인증은 아니다.


### 2026-09-09 Android 공통 화면 변경 이후 iOS 탈퇴 재검증

현재 웹 자산으로 iOS 앱을 새로 빌드·설치하고 전용 Speely_Test_iOS18에서 실제 XCTest 탈퇴 흐름을 재실행했다. 합성 계정 가입·6,500원 거래 저장·암호화 초안 보관·앱 재시작/복원·탈퇴·다시 시작한 앱의 이전 로그인 거절을 통과했다. 세션89198 종료0, .cache/ios-1788959669623.xcresult, reports/ios-deletion-eval.json. verify-ios-deletion.ts도 현재 웹 빌드/XCTest 해시, 실제 저장/탈퇴 HTTP200과 이전 로그인401, 격리 DB 계정/세션/거래 등0행·완료 기록1행·외래키 오류0을 확인했다.

마지막 실제 화면 첨부를 내보내 직접 확인했다(.cache/ios-current-deletion-attachments/D6E51406-5CAB-49EC-BA2B-1DE010C1F4F5.png). 로그인 거절 문구와 입력/버튼은 표시되며, 브랜드의 문자✳가 iOS에서 녹색 이모지로 렌더링되는 플랫폼 차이를 발견했다. app/App.tsx의 브랜드 기호를 명시적인 도형으로 통일하는 시각 수정은 후속 작업으로 남긴다. 현재 전체 회귀의 대상 소스를 유지하기 위해 이 실행에서는 수정하지 않았다.

전용 시뮬레이터289C949B-D212-4938-B4D2-2B8B795B413E 종료. 실제 iPhone·공유 거래 삭제·다른 기기 정리·직접 Keychain 사후 조회를 이번 UI 시험으로 주장하지 않는다. 전체 웹 회귀 세션31842는 진행 중이고 중간 점검에서148개 대상 소스 변경0을 확인했다. 제품 코드 변경 없이 현재 iOS 흐름의 재검증 증거를 추가했다.
### 2026-09-12 최신 엑셀 자동 표 확인·원문 초안 복원

`SPEELY_IOS_SUITE=table-draft SPEELY_RUBY=/Users/iseunghwan/.rbenv/shims/ruby npx tsx scripts/device/ios/eval-ios.ts`와 `SPEELY_IOS_SUITE=table-draft npx tsx scripts/device/ios/verify-ios-file.ts`가 통과했다. iOS18.1 전용 시뮬레이터의 testNativeTableDraftRestart는148.414초, XCTest1개/실패0이다. 결과는 reports/ios-table-draft-eval.json 및 .cache/ios-1789203542870.xcresult, 실행 로그는 .cache/ios-table-draft-current.log와 ios-table-draft-current-verify.log에 있다.

실제 Files에서 합성 XLSX 선택→worker로 원문 읽기→자동 표 확인→원문 초안 보관→앱 종료/재실행→표 확인·원문 복원과 미리보기 비활성 확인→실제 기기 모델 열 제안→명시적 열 확인→실제 모델 식비/카페 제안→9000원을9100원으로 사용자가 수정→거래 초안 보관/재실행/복원→2건 등록→재실행 합계14100원 유지와 처리한 초안 제거를 검증했다.100개 빈 행 뒤 원본 행 번호도 독립 검증했다. 이 시험은 새 자동 표 확인 UX에 맞춰 수동 ‘표 구조 확인’ 열기 단계를 제거하고 원문 초안 재실행 단계를 추가했다.

독립SQLite .cache/ios-1789203542870.sqlite의2건·원문 해시와 sourceKey·소유자·분류 suggested·합계14100원이 통과했다. 설치된 실제0.6B 모델639446688바이트와 SHA256도 확인했다. 열 제안 후 명시적 열 선택이 있으므로 무수정 열 추론 정확도 통과로 주장하지 않는다. 모델은 기존 설치 파일을 사용했으며 최초 다운로드 UI, 실제 아이폰·카드사별 XLS 명세서 전체는 이번 범위가 아니다. 종료 후 전용 시뮬레이터를 종료했고 사용자 S24·PC 베타·개인 원장은 변경하지 않았다.
### 2026-09-12 모델 없는 상태의 다운로드·CSV 실제 추출

`SPEELY_IOS_SUITE=csv SPEELY_IOS_FRESH_MODEL=1 SPEELY_RUBY=/Users/iseunghwan/.rbenv/shims/ruby npx tsx scripts/device/ios/eval-ios.ts` 후 `SPEELY_IOS_SUITE=csv npx tsx scripts/device/ios/verify-ios-file.ts`가 통과했다. testNativeCSVImport는43.376초/실패0이며 .cache/ios-1789203880082.xcresult, reports/ios-csv-eval.json에 기록됐다. 독립 검증은 실제 모델639446688바이트·지정SHA256, 다운로드 사용량1회/639446688바이트, 실제SQLite2건/14000원 및 각 거래의 원문해시sourceKey·소유자·날짜·금액을 확인했다. .cache/ios-fresh-csv.log와 ios-fresh-csv-verify.log가 실행 로그다.

새 SPEELY_IOS_FRESH_MODEL=1 옵션은 csv/table/table-draft에만 허용하고, Speely_Test_iOS18의 앱 프로세스를 종료한 뒤 확인된 시뮬레이터 컨테이너의 지정 모델 파일만 삭제한다. 기존 테스트 앱이 설치된 전용 시뮬레이터가 필요하다. 계정·초안·설정 전체를 초기화하는 새 설치 시험이 아니라 모델 부재→실제 인증 다운로드→실제 native 추출 시험이다. 최초 다운로드는 기존 내역 읽기 버튼에서 시작하며 Android의 별도 다운로드 진행률 화면까지 iOS에서 검증했다고 주장하지 않는다. 종료 후 시험 API와 시뮬레이터는 종료했고 실제 사용자 기기는 변경하지 않았다.
### 2026-09-12 설정의 모델 준비·진행률·재실행 사용 통과

`SPEELY_IOS_SUITE=model-setup SPEELY_IOS_FRESH_MODEL=1 SPEELY_RUBY=/Users/iseunghwan/.rbenv/shims/ruby npx tsx scripts/device/ios/eval-ios.ts` 후 `SPEELY_IOS_SUITE=model-setup npx tsx scripts/device/ios/verify-ios-file.ts`가 통과했다. 최종17131 종료0의 testNativeModelSetupCSV는74.677초, XCTest1개/실패0이다. reports/ios-model-setup-eval.json과 ios-model-setup-persistence.json, .cache/ios-1789204913686.xcresult, .cache/ios-model-setup-reboot.log 및 ios-model-setup-reboot-verify.log가 증거다.

iOS18.1 전용 시뮬레이터에서 새 합성 계정→설정→모델 부재 안내→명시적 다운로드→실제 수신 바이트에 따른 진행률 문구 변화→준비 완료와 다운로드 버튼 제거→앱 종료/재실행→Files CSV 두 행→실제 기기 모델 추출→등록→재실행 합계 유지까지 통과했다. 독립 검증은 시험 전용 프록시가 실제639446688바이트를1회 전달했고 다운로드 사용량1회, 설치된 모델의 크기/SHA, 별도SQLite2건/14000원·원문sourceKey·소유자·날짜/금액이 맞는지 확인했다. 프록시는 실제 원본 모델을 약32MiB/s로 늦춰 진행률을 관찰한 것이며 모델 대역이 아니다. 성공 뒤 전용 시뮬레이터를 종료했다.

앞선 두 실패는 ProgressIndicator 유형을 찾던 시험 오류다. 실제 iOS 웹 progress는 접근성Other 유형/숫자값으로 노출됐고 화면 문구59%도 있었다.12943 실행은 이름/이메일 입력부터 XCTest의 애니메이션 완료 알림 대기가 매 동작60초씩 반복됐다. 앱·runner의1초 프로세스 샘플과 화면/진행 로그를 확인한 뒤 해당 xcodebuild만SIGINT로 중단했고 종료75/하네스1로 기록했다. 전용 시뮬레이터 재부팅 후 같은 제품/시험 소스로 최종 통과했다. 실패·중단 기록을 성공으로 덮지 않았다. 실제 iPhone, 느린 실제 통신망, 다운로드 중 사용자 취소/프로세스 사망 복구, 모든 카드사 정확도를 이번 결과로 주장하지 않는다.


### 2026-09-12 뒤쪽 거래 묶음 선택 시험 추가 (진행 중)

SPEELY_IOS_SUITE=table-batch와 testNativeTableBatch를 추가했다. 실제 XLSX에 앞쪽100개 거래와 마지막 식당/카페2개, 합계 행을 넣는다. 실제 Files 선택→기기 모델 열 제안/명시적 수정→100건 선택/확인→마지막2건 선택 시 확인 해제→재확인→기기 모델 분류→2건 저장/재실행14,000원을 검사하도록 했다. 독립 검증은 원본102/103행 sourceKey·실제SQLite2건·식비/카페 제안·기본 모델 SHA를 요구한다. 아직 이 새 흐름이 실제 통과한 것은 아니다.

타입54217 종료0, Swift frontend 구문 검사56106 종료0. 첫 실행30656은 선택 도우미가 묶음 선택 후에도 선택값이 남는다고 기대하는 차이를 코드 검토에서 발견해 xcodebuild91994에SIGINT를 보내 중단했다. xcodebuild75/하네스1, .cache/ios-table-batch-eval.log를 보존했다. 시간 초과로 재시작한 것이 아니다. 도우미의 expectedValue 인자를 추가해 이 메뉴만 실제 안내 문구 복귀를 확인하게 했으며 기존 일반 메뉴 검사는 유지한다.

수정 후50791 실행 중이며 .cache/ios-table-batch-recheck.log를 추적한다. 종료 후 아래 독립 검증과 전용 시뮬레이터 종료가 필요하다. 현재 결과를 통과로 보고하지 않으며 시험 API를 사용하는 iOS 산출물은 사용자 배포판이 아니다. S24 설치판/원장은 변경하지 않았다.

```sh
SPEELY_IOS_SUITE=table-batch SPEELY_RUBY=/Users/iseunghwan/.rbenv/shims/ruby npx tsx scripts/device/ios/eval-ios.ts
SPEELY_IOS_SUITE=table-batch npx tsx scripts/device/ios/verify-ios-file.ts
```


#### iOS 묶음 선택 개수의 접근성 검사 수정

50791은 실제 Files 입력·기기 모델 제안·열 확인·앞100건 선택/확인 뒤 XCTest968행에서 종료1했다(240.430초). ‘100개 선택 · 3개 제외’ 전체 StaticText를 찾지 못했다. xcresult(.cache/ios-1789209953872.xcresult)의 첨부를 .cache/ios-table-batch-failure-attachments로 내보내 실제 접근성 트리에서 숫자와 ‘개 선택 ·’ 문구가 별도 StaticText로 노출되는 것을 확인했다. 시험 종료 뒤 별도 스크린샷은 홈 화면이므로 실패 순간 앱 화면 증거로 쓰지 않는다.

reports/ios-table-batch-count-label-failure.json과 .cache/ios-table-batch-recheck.log에 실패를 보존했다. 문구 전체 찾기를 실제 ‘행 포함’ Switch 중 value=1인 항목 수100→2로 바꿨다. 기존2행 해제/102·103행 선택 및 재확인 없이는 미리보기 비활성 조건은 유지한다. Swift 구문 검사 종료0. 수정 후9231/.cache/ios-table-batch-count-recheck.log가 실행 중이다. 최종 실제 통과·독립SQLite/출처 검증·전용 시뮬레이터 정리는 아직 남았다. 제품 소스는 바꾸지 않았다.


#### iOS 카드사 입력란 포커스 재현과 시험 수정

9231은222.396초에959행 typeText에서 keyboard focus 없음으로 종료1했다. 실패 당시 입력란 frame은 y798~844이고 대화상자 하단은814여서 일부가 가려졌지만 isHittable이었다. xcresult .cache/ios-1789210370550.xcresult와 .cache/ios-table-batch-focus-failure 첨부, reports/ios-table-batch-focus-failure.json에 보존했다. 이전 개수 검사에 도달하기 전의 별도 실패다.

해당 입력을 기존 tapVisibleControl 도우미로 바꿔 화면 안에 전체 영역이 들어오도록 이동하고 중앙을 탭한다. 입력 후 시험카드 값 일치도 요구한다. Swift 구문 검사 종료0,7255/.cache/ios-table-batch-focus-recheck.log 재실행 중이다. 제품 변경 없이 시험 조작을 수정했으며 최종 통과·독립 검증은 아직 미완료다.


#### 2026-09-12 iOS 뒤쪽 묶음 실제 최종 통과

7255는 testNativeTableBatch를316.589초/실패0으로 완료해 종료0했다. Files XLSX→실제 기기 모델 열 제안과 명시적 열 확인→앞100건 선택/확인→뒤2건으로 교체/확인 해제→재확인→실제 모델 식비·카페 제안→등록→재실행까지 통과했다. 독립 검증36316도 종료0이며 원본104행 중102/103행 출처, 실제SQLite2건/14,000원, 소유자/미확정 소비자, suggested 분류와 기본 모델 SHA를 대조했다.

보고서 reports/ios-table-batch-eval.json과 ios-table-batch-persistence.json, 로그 .cache/ios-table-batch-focus-recheck.log와 ios-table-batch-verify.log, .cache/ios-1789210693359.xcresult와 .cache/ios-1789210693359.sqlite가 근거다. 웹 소스68개도 현행 파일과 일치한다. 최종 검증 후 전용 Speely_Test_iOS18을 shutdown했고 시험API/합성파일은 하네스 finally가 정리했다. 앞선 실패 보고서/첨부는 보존했다. 실제 iPhone·다른 카드사·전체102건 분류 정확도를 이 성공으로 확대하지 않는다. iOS 시험 산출물은 종료된 격리 API를 사용하며 사용자 배포판이 아니다.

#### 2026-09-20 네이티브 가져오기 취소 경계 수정 후 CSV 회귀

`SPEELY_IOS_SUITE=csv npx tsx scripts/device/ios/eval-ios.ts` 69564 종료0, testNativeCSVImport45.565초/1통과/실패0. 최신local-model.ts로 Files의 합성CSV를 선택하고 실제 기본GGUF 모델 추출→2건등록→14,000원 확인→앱재실행까지 통과했다. `.cache/ios-1789912812681.xcresult`, `reports/ios-csv-eval.json`이 근거다.

`SPEELY_IOS_SUITE=csv npx tsx scripts/device/ios/verify-ios-file.ts` 독립 대조에서 SQLite2건/14,000원, 원문전체hash·행번호, 사람미확정, 모델SHA9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031 및웹68개소스 일치가 확인됐다. `verify-ios-installed-native.py`도 설치framework UUID/Metal바이트가 privatebuild와 일치하고 원upstream과다름을 확인했다. 로그 `.cache/ios-native-boundary-csv-verify.log`, `ios-native-boundary-framework-verify.log`.

XCTest 캡처 `.cache/ios-native-boundary-attachments/ADE6E326-E675-498E-B4B4-A2D3A65C670A.png`를 직접 열어14,000원/2건/분류확인2건 화면을 확인했다. 전용시뮬레이터는 종료했다. 이 정상흐름은실제모델 검증이며, 새 취소경합의 단위대역검증과 구분한다. 실물iPhone·새카드사 지원·사용자배포판을 입증하지 않는다.

#### 2026-09-20 최초 모델 설치부터 CSV 저장까지 재검증

취소 후 다운로드/추론 시작을 막는 8030668 수정 후, 최초 설치 시험을 다시 수행했다. 첫 실행은 XCTest의 탭 후 60초 idle 대기 때문에 다운로드가 끝난 다음 중간 진행률을 찾다가 실패했다. 실제 75% 화면 및 1회/639446688바이트 수신은 관측했으나 전체 성공으로 세지 않았다. 실패 보고서는 reports/ios-model-setup-idle-failure.json이다.

시험 전용 전송을 4MiB/s로 조정한 재실행34564는 종료0이었다. 모델 부재→진행률 변화→설치 완료→앱 재실행→Files CSV→실제 모델 추출→2건/14,000원 등록→재실행까지 통과했다. .cache/ios-1789913662612.xcresult, reports/ios-model-setup-eval.json 및 ios-model-setup-persistence.json이 근거다. 독립 검증은 웹 소스68개, 다운로드1회/639446688바이트, 모델SHA, 원문 전체 해시·행번호, SQLite2건/14,000원과 사람 미확정을 확인했다. 설치 framework UUID와 Metal 바이트도 비공개 로그 패치 빌드와 일치한다.

XCTest 첨부 .cache/ios-model-setup-final-attachments/B89B7AF2-86F2-4339-B5DA-879319B9D750.png를 직접 열어 재실행 후14,000원/2건/분류 확인2건 화면을 확인했다. 전용 시뮬레이터는 종료했다. 이 결과는 합성 CSV와 iOS18.1 시뮬레이터 범위다. 실물 iPhone, 카드사별 품질, 로그아웃 경합 자체의 실기기 검증을 대신하지 않는다.

### 카드사 일괄 수정 네이티브 검증 준비 (2026-09-21)

`testNativeTableImport`에 실제 XLSX 미리보기의 카드사 일괄 수정→첫 거래 하나카드 유지→둘째 거래 우리카드 개별 수정→원문 보존 확인을 추가했다. `verify-ios-file.ts`의 table 경로도 두 거래의 수정된 카드사를 SQLite에서 확인하도록 바꿨다. 다른 CSV/표 초안/취소/batch 경로의 카드사 기대값은 기존대로다.

현재는 준비/컴파일 단계다. iOS 웹 자산 동기화 후 일반 simulator 대상으로 build-for-testing한72239는 x86_64 링크 오류65였다. 비공개 모델 프레임워크는 arm64라 Intel 시뮬레이터를 지원하지 않는다. `ARCHS=arm64 ONLY_ACTIVE_ARCH=YES`를 지정한87927은 TEST BUILD SUCCEEDED, 종료0이다. 타입 검사2824도 종료0. 로그는 .cache/ios-bulk-issuer-build.log 및 ios-bulk-issuer-arm64-build.log다. 기존 중복 헤더와 Pod script 출력 경고는 남아 있다.

실제 XCTest는 아직 실행하지 않았다. 진행 중인 MLX 학습19525가 종료한 뒤 `SPEELY_IOS_SUITE=table npx tsx scripts/device/ios/eval-ios.ts`와 `SPEELY_IOS_SUITE=table npx tsx scripts/device/ios/verify-ios-file.ts`를 순서대로 실행해야 한다. 기존 보고서를 새 테스트의 통과 증거로 사용하지 않는다. 학습 중 다른 Metal 모델 작업을 시작하지 않는다. 물리 iPhone 검증도 별도다.

실행 결과: 최초90007은136.628초 후 전체 선택 메뉴를 찾는 XCTest1053행에서 실패했다. 실패 계층에서 두 거래의 하나카드 적용과 둘째 입력란 포커스를 확인했지만 메뉴가 없었다. reports/ios-bulk-issuer-selection-failure.json 및 .cache/ios-1789917506348.xcresult로 보존했다. 임시 선택 메뉴 대신 입력 끝을 터치하고 실제 삭제 키로 기존 문자를 지운 뒤 우리카드를 입력하도록 하네스를 수정했다.

재실행47582 종료0, .cache/ios-1789917822828.xcresult에서 실제 XLSX 선택→기기 모델 열 제안/분류→명시적 표 확인→카드사2건 일괄 수정→둘째 개별 수정→저장→프로세스 재실행을 통과했다.49496의 독립 검증도 종료0으로 SQLite에 테스트식당9,000원/하나카드, 다정카페5,000원/우리카드, 합계14,000원·출처키/행번호·사람 미확정·원문 미저장·현재 웹68개 소스를 확인했다. 기본 GGUF SHA와 설치 framework UUID/Metal 바이트도 비공개 패치 빌드와 일치했다.

reports/ios-bulk-issuer-eval.json 및 ios-bulk-issuer-persistence.json에 결과 사본을 보존했다. .cache/ios-bulk-issuer-pass-attachments/2B65C95E-711F-480B-B445-E595F794C703.png를 직접 열어 재시작 후14,000원/2건 화면을 확인했고 전용 시뮬레이터를 종료했다. 새로 학습한 어댑터가 아니라 기존 앱 기본 모델을 사용한 iOS18.1 시뮬레이터 시험이다. 물리 iPhone 및 실제 카드사 지원으로 확대하지 않는다.

### 2026-09-23 Jev 파일 분류·저장·재실행

`SPEELY_IOS_SUITE=jev SPEELY_RUBY=/Users/iseunghwan/.rbenv/shims/ruby npx tsx scripts/device/ios/eval-ios.ts` 실행56662 종료0. 새 `testNativeJevTableImport`는 iOS18.1 arm64 시뮬레이터에서 실제 파일 선택기로 합성 XLSX를 열고 명시적으로 열을 선택한 뒤 실제 Jev 분류, 두 거래 등록, 프로세스 종료·재실행을 통과했다(87.277초). 이 시험은 로컬 모델 열 제안/추출을 실행하지 않으며 물리 iPhone 증거가 아니다.

독립 SQLite 확인: 테스트식당9,000원/식비, 다정카페5,000원/카페, 합계14,000원이며 합계 행은 제외됐다. `/api/categories/suggest` HTTP200과 실제 provider 예약2건을 확인했다. 저장 상태는 `suggested`로 보존된다. 웹 소스70개 및 XCTest 소스 해시가 현재 파일과 일치한다. 타입 검사도 통과했다. 개인 카드 자료와 실제 사용자 원장은 사용하지 않았다.

비공개 근거: `reports/ios-jev-eval.json`, `reports/ios-jev-eval-verified.json`, `.cache/ios-1790161276880.xcresult`. 보고서 SHA256 `a13d2c613e1935fd531bb0b9983064c2afdad58c189505a3abc63f12a090935e`. 시험 후 전용 시뮬레이터를 종료했고 native-debug의 임시 Capacitor 설정은 복원됐다. 이전 native 분류 취소/모델 결합 시험은 새 Jev 시험으로 대체 검증됐다고 간주하지 않는다.

### 2026-09-23 Jev 분류 취소와 늦은 응답

이전 `table-cancel` 하네스는 로컬 분류의 진행/취소 문구를 기다렸으므로 Jev 흐름에 맞게 수정했다. 현재는 기기 모델 추론 없이 열을 명시적으로 선택하고 실제 Jev API를 사용한다. 시험 전용 `category-delay-proxy.ts`가 첫 실제 응답을 요청 시작 후20초까지 보류한다. 공급자 응답이나 분류값을 대역으로 만들지 않으며, 키·본문을 기록하지 않는다.

`SPEELY_IOS_SUITE=table-cancel SPEELY_RUBY=/Users/iseunghwan/.rbenv/shims/ruby npx tsx scripts/device/ios/eval-ios.ts` 실행60178 종료0. iOS18.1 시뮬레이터 XCTest121.689초 통과:26개 합성 행 선택→Jev 분류 시작→중지→늦은 응답 무시→원문과26개 선택 유지→2개 행만 다시 선택→실제 분류→저장→앱 재실행. 자동으로 다음 묶음이 전송되지 않았으며 첫 묶음10개와 명시적 재시도2개만 서버 예약에 기록됐다. 취소는 이미 서버가 수신한 요청의 비용 취소를 의미하지 않는다.

`SPEELY_IOS_SUITE=table-cancel npx tsx scripts/device/ios/verify-ios-file.ts` 독립 확인도 종료0: 실제 category HTTP200 응답2회/지연1회, 예약12건, SQLite 정확히2행/14,000원/식비·카페/원문 해시 기반 출처키, 웹70개 및 XCTest 현재 소스 일치. 타입 검사 통과. 원장에 취소한26건이나 부분 결과가 추가되지 않았다. 로컬 추출 정확도·물리 iPhone·실제 카드사 검증으로 확대하지 않는다.

근거: `reports/ios-table-cancel-eval.json`, `reports/ios-table-cancel-persistence.json`, `.cache/ios-1790161850625.xcresult`. 기존 `jev` 정상 경로는 이전 체크포인트에서 통과했으며 이번 변경 후 재실행하지 않았다. 검증 스크립트의 새 `jev`/`table-cancel` 경로는 로컬 GGUF 실행을 검증했다고 표현하지 않는다.
