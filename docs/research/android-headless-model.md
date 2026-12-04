---
description: "Android model inference without UI: headless JNI test, shared foreground path, background output storage and WorkManager scheduling."
---

# Android 화면 없는 모델 실행 검증

> 옛 Android 평가 하네스 `android-settings-ui.ts`, `android-test-device.ts`, `eval-android-auto-isolated.ts`, `eval-android-auto.ts`는 삭제했다. 이 문서의 재현 명령은 그 하네스가 마지막으로 있던 커밋 [`6ec1574`](https://github.com/lshwan/speely/tree/6ec15744d726d937fcaefb6b3b9ae2457f6ea567/scripts/device/android)를 체크아웃해 실행한다. 기록된 결과는 그대로다.

> 이 기록의 경로와 재현 스크립트(Android 화면 없는 추출과 백그라운드 읽기 Worker)는 제거되었다. 원문 읽기·열 제안·분류는 Jev가 맡고, 기기 모델은 다이어리 디자인 AI에만 쓴다. 아래는 당시 기록이며 현재 저장소에서 재실행할 수 없다.

2026-09-12. 앱 화면/WebView 없이 실제 JNI 엔진을 호출하는 기술 검증1건을 완료했다. WorkManager 예약, 앱 종료 후 SMS→추론 자동 연결, 배터리/재부팅/제조사 정책 검증은 아직 아니다.

`HeadlessModelTest`는 실행 중인 resumed Activity가 없는지 확인하고 직접 com.capllama.LlamaContext를 만든다. 현재 앱 프롬프트/생성 문법/메시지 포맷을 `experiments/native-probes/prepare-android-headless-probe.ts`로 생성하며, 네이티브 플러그인과 같은 getFormattedChat 경로를 사용한다. context4096/batch128/threads4/GPU0/temperature0/maxTokens1400,추론120초 중단 요청 및 finally 해제를 적용했다. 로드 시간에는 이 추론 타이머가 적용되지 않으며 강제 프로세스 종료에서의 정리는 별도다.

시험은 앱 프롬프트 예시와 겹치는 삼성카드/다정카페/5000원 합성1건이다. 모델 정확도 일반화나 삼성카드 지원 자격으로 보고하지 않는다. 실제 카드 원장·사용자 자료를 읽거나 외부 서버에 전달하지 않았다.

## 확인한 결과

- 최초 계기 테스트 빌드는 Files.readString/writeString 미지원으로 실패했다(27650). Android 호환 readAllBytes/write로 수정한35062 종료0,타입67514 종료0이다.
- 전용 Android35 emulator-5556에 공개 기본 모델을 시험 준비용 adb 복사로 배치했다. 정상 앱 다운로드 경로 검증은 아니다. 기기 안 파일639446688바이트 및SHA256 `9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031`가 기본 모델과 일치했다(94821).
- 앱을 force-stop한 뒤 Activity를 열지 않고 instrumentation을 시작했다.76077 종료0,`OK (1 test)`,로딩 포함24479ms/타이머 만료false/거래1건이다.
- 기기 출력 파일을 `reports/android-headless-result.json`으로 가져와 실제 domain/extraction/extraction의 parseExtraction/validateEvidence를 적용했다. 스키마와 원문 근거 오류0이다. 로그 `.cache/android-headless-instrumentation.log`.

## 재현 순서

테스트 전용 에뮬레이터 및 현재 앱/계기 테스트 APK가 필요하다. 개인 실물기기에서 실행하지 않는다. 아래 adb는 모두 `-s emulator-5556`을 지정한다.

1. `npx tsx experiments/native-probes/prepare-android-headless-probe.ts`로 합성 fixture를 만든다.
2. `cd android` 후 Java21 환경에서 `./gradlew :app:assembleDebug :app:assembleDebugAndroidTest`로 빌드하고 두 APK를 테스트 장치에 설치한다.
3. 기본 모델을 `/data/local/tmp/speely-headless-model.gguf`에 adb push한 뒤 `run-as app.speely.diary`로 `files/speely-models/extractor-v1.gguf`에 복사하고 위 크기/해시를 확인한다. 디렉터리가 없으면 먼저 만든다.
4. `.cache/android-headless-fixture.json`을 `/data/local/tmp/speely-headless-fixture.json`에 push하고 `run-as`로 `cache/headless-fixture.json`에 복사한다. 기존 `cache/headless-result.json`은 시험 산출물로만 삭제하고 이전 호스트 보고서를 보존한다.
5. `adb -s emulator-5556 shell am force-stop app.speely.diary` 후 `adb -s emulator-5556 shell am instrument -w -r -e speelyCaptureTest synthetic -e class app.speely.diary.HeadlessModelTest app.speely.diary.test/androidx.test.runner.AndroidJUnitRunner`를 실행한다.
6. 정상 종료뿐 아니라 `OK (1 test)`와 개별 결과를 확인하고, `run-as app.speely.diary cat cache/headless-result.json`으로 결과를 가져온다. 앱의 parseExtraction과 fixture.raw에 대한 validateEvidence로 전체 거래를 검증한다.

## 다음 구현 경계

화면 없이 엔진을 호출할 수 있다는 근거를 확보했다. 실제 자동 처리에는 내구성 있는 작업 예약, 앱의 전경 추론과 동일 모델을 동시에 열지 않는 조정, 사용자 수집/자동읽기 철회·계정 변경·삭제 재검사, 중단/재시도 예산, 기기 결과의 원문 검증과 명시적 확인 저장을 연결해야 한다. raw 모델 출력을 검증된 거래로 바로 저장해서는 안 된다. 이후 앱이 닫힌 상태의 OS 문자 수신→작업 실행→재실행 후 확인 대기함까지 실제 기기로 검증한다.

## 2026-09-12 Android 전경 추론을 공통 실행 경로로 연결

`NativeInference`에 프로세스 전체에서 하나의 작업만 예약하는 실행 경로를 추가했다. `NativeInferencePlugin`을 등록하고 Android의 native-model.ts에서 이 경로로 호출한다. iOS는 기존 플러그인 경로를 유지한다. 이후 백그라운드 작업도 같은 예약을 사용해야 하며 현재 Worker는 아직 연결하지 않았다.

각 작업은 기본 모델 경로/크기와 입력 길이·토큰 한도를 검사하고 로드→추론→해제한다. 모델 해제와 예약 반환 뒤 성공 응답을 전달하므로 다음 작업이 이전 모델과 겹쳐 열리지 않는다. 기존 Android 방식처럼 화면에 모델을 계속 보관하지 않아 연속 추론의 재로드 비용은 생기며 기기 성능 검증은 별도다. 부분 출력은 끄고 원문/프롬프트/출력을 로그에 넣지 않는다.

취소는 작업 ID로 한정한다. 완료된 작업의 늦은 취소는 무시하고, 취소된 결과는 반환하지 않는다.120초 타이머가 취소를 요청하고100ms 간격의 감시가 JNI 시작 직전 취소와 실제 추론 시작 사이의 경합을 처리한다. 네이티브 모델 로드가 반환하기 전에는 직접 중단할 포인터가 없어 로드 자체의 엄격한120초 종료를 보장하지 않는다. JS는 모델 준비/추론 도중 로그아웃·해제된 세대의 늦은 결과를 버린다. release의 취소 응답은 JNI 해제 완료를 기다리는 보장이 아니며 그동안 새 예약은 거절된다.

검증:

- JS 네이티브 브리지 대역 수명주기3개 포함 전체237개/46파일·타입·웹 빌드 통과(28300). 준비 중 로그아웃의 뒤늦은 추론 시작 차단, 추론 중 해제의 정확한 취소 ID/늦은 결과 폐기, 완료된 요청의 취소 목록 제거를 확인했다.
- 초기 Android 기기 시험2개 통과 뒤 자동읽기 하네스가 AVD 이름을 거부했다(25814). 당시 Pixel_Fold_API_35였으며 이를 전용 프로필로 간주한 것은 부정확했다. 보호 조건은 바꾸지 않고 해당 에뮬레이터를 종료하고 `.cache/android-avd`의 Speely_Test_API35로 전환했다.
- 전용 기기 모델SHA가 기본 파일과 일치했다. 최종 취소 경합 보완 후 빌드82480 종료0,최종 instrumentation71439 종료0/`OK (2 tests)`이다. 실제 공통 경로 추론과 동시 예약 거절·이전 ID 취소 격리를 확인했다. 로그 `.cache/native-inference-final-instrumentation.log`; 전체 시험64.507초로 단일 추론 성능 수치가 아니다.
- 최종 앱의 실제 문자→자동 기기 추론→암호화 결과→재로딩→확인→실제API등록→대기함 정리/로그아웃7개 흐름이 모두 통과했다(82277). `reports/android-auto-native-inference-final.json`, `.cache/android-auto-native-inference-final.log`. 전용API/합성 계정이며 실제 SMS OS 경로를 사용한다. 권한은 fixture가 부여하므로 권한 UX 검증과 구분한다. 원문 표식이 앱 로그에 없는 것도 확인했다.

재현: 프로젝트 전용 AVD는 `ANDROID_AVD_HOME="$PWD/.cache/android-avd" "$HOME/Library/Android/sdk/emulator/emulator" -avd Speely_Test_API35 -port 5556 -no-window -no-audio -no-snapshot -memory 4096 -cores 4`로 연다. 위 계기 테스트와 `SPEELY_ANDROID_AUTO_REPORT=reports/android-auto-native-inference-final.json npx tsx scripts/device/android/eval-android-auto.ts`를 실행한다. 후자는 시험용 API8787/https://localhost 허용과 그 API를 가리키는 Android 디버그 빌드가 필요하다. 기존 보고서는 먼저 보존한다. 실제 휴대폰·앱 종료 중 Worker 자동 실행·다른 OS/기기 전체 지원을 주장하지 않는다.

## 2026-09-12 백그라운드 출력의 저장·확인 경계

Worker 연결에 앞서 원시 모델 출력을 `modelOutput` 문자열로 암호화 대기함에 보관하는 경로를 만들었다. 기존에 검증한 `extraction` 배열과 구분한다. 저장 시 계정/수집·자동읽기 활성/현재 시도ID/레코드 존재를 재검사하고,50000자·JSON 거래배열1–100건만 허용한다. 이 네이티브 구조 검사는 거래 사실 검증이 아니다. 완료한 레코드의 중복 결과는 덮어쓰지 않고 추가 자동읽기를 시작하지 않는다.

화면에서 결과를 열 때 `storedCaptureExtraction`이 앱의 parseExtraction/prepareExtractionReview를 다시 적용한다. 원문 없는 금액·가맹점은 null과 확인 사유로 바꾸고, 깨진 출력/빈 배열/초과 크기는 거부한다. 검증 전 출력을 원장에 자동 등록하지 않는다. 기존 전경 읽기의 저장 형식도 계속 지원한다. 결과가 잘못된 경우 화면에서 다시 읽을 수 있다.

검증: 전체239개/46파일·타입·빌드 통과(79682). 실제 Android 암호화 저장소의 CaptureModelOutputTest/CaptureRetryTest/CaptureOwnerTest4개 통과(`.cache/capture-output-instrumentation.log`). 시도ID 불일치/수집 중지 거절,중복 결과 보존,원문/출력 표식의 암호문 부재,저장 후 추가 읽기 차단을 확인했다. 빌드43246 종료0.

PC/모바일 브라우저4개도 통과했다(`reports/stored-model-output-browser.json`, `.cache/stored-model-output-browser-final.log`). 실제 ImportDialog에 합성 저장 결과를 주입하고 정상값 표시→명시적 등록→실제 API에서 정확히5000원1건을 조회했다. 근거 없는 금액/가맹점은 빈칸이며 자동 POST0건이다. 이 시험의 native 저장 결과 전달은 fixture이며 실제 Worker/OS 예약 결과라고 주장하지 않는다. 초기 React 모듈 default export 오류4건과 요청 관찰 경로 오기2건을 테스트에서 수정했으며 로그를 보존했다. 앱 검증을 느슨하게 바꾸지 않았다.

재현: `npx playwright test tests/e2e/stored-model-output.spec.ts`, `npx vitest run tests/domain/capture-reader.test.ts`, 전용 Android에 현재 앱/계기 테스트 APK 설치 후 `adb -s emulator-5556 shell am instrument -w -r -e speelyCaptureTest synthetic -e class app.speely.diary.CaptureModelOutputTest,app.speely.diary.CaptureRetryTest,app.speely.diary.CaptureOwnerTest app.speely.diary.test/androidx.test.runner.AndroidJUnitRunner`. 작업 예약/백그라운드 동의 설정/실제 모델 출력 저장까지의 전체 연결은 남아 있다.

WorkManager 공식 시작 문서(https://developer.android.com/develop/background-work/background-tasks/persistent/getting-started,2026-09-12 확인)는 Java Worker와 work-runtime2.11.2 구성을 제공한다. 정확한 실행 시점은 OS 조건에 따라 달라진다. 이번 체크포인트에서는 아직 의존성이나 Worker를 추가하지 않았다.

## 2026-09-12 WorkManager 연결: 첫 백그라운드 실행

`CaptureReadScheduler`/`CaptureReadWorker`를 추가했다. 새 알림을 암호화 저장하면 고유 일회 작업을 요청하고, 설정 저장 시 15분 주기 복구 작업도 등록한다. KEEP 정책으로 종료 순간 새 알림의 kick이 합쳐져도 주기 작업이 대기함을 다시 확인한다. 정확한 실행 시각은 보장하지 않는다. 배터리·저장 공간 부족 시 기다리며 네트워크 제약/원격 모델 호출은 없다. WorkManager 입력은 비어 있고 계정·원문·출력을 예약 DB에 넣지 않는다.

`backgroundRead`는 기본 false이며 기존 autoRead 사용자를 자동 전환하지 않는다. UI의 “앱을 닫아도 자동으로 읽기”를 켜고 수집 설정을 저장해야 한다. 설정 변경마다 epoch를 교체하고 실행 중 100ms마다 활성/소유자/epoch/작업 중지를 확인한다. 결과 저장은 같은 CaptureStore 잠금 안에서 재검사한다. 중지 시 backgroundRead와 epoch를 무효화하고 공개 suspend 경로에서 예약도 취소한다. 모델 설치는 선행 조건이며 백그라운드에서 다운로드하지 않는다. 전경과 동일한 NativeInference 예약을 먼저 잡아 모델이 바쁜 경우 읽기 횟수를 소비하지 않는다. 거래당 기존 3회/5·15분 대기 예산을 공유하고 WorkManager 재시도 대기도 추가된다.

빌드 시 domain/extraction/extraction의 프롬프트·토큰 한도·사용자 메시지 suffix와 생성된 grammar/noYearGrammar를 public/native/extraction.json으로 내보낸다. 생성물은 Git에서 제외하며 cap sync를 통해 앱에 포함한다. 카드사별 파서는 추가하지 않았다.

검증: 전체239개/46파일·타입·웹 빌드 통과(`.cache/background-check.log`,30539 종료0), PC·모바일 확인/등록4개 통과(`.cache/background-review-browser.log`,96793 종료0). Android 빌드45226/91607, 시험 추가 후73490/83873 종료0. 전용 Speely_Test_API35에서 WorkManager가 실제 Worker를 실행해 기기 0.6B 모델로 다정카페5000원 결과를 저장했다. 최초83185 시험은 모델 파일 부재로 실패했으며 `.cache/background-instrumentation.log`를 보존했다. 모델을 adb로 준비하고 SHA2569465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031을 확인한 뒤28565의2개 시험,38140의3개 시험이 통과했다(`.cache/background-revocation-instrumentation.log`). 세 검사는 옵션 비활성 시 시도0회, 실제 추론 결과 저장, 읽기 시도 시작 후 수집 중지 시 결과 저장0건이다. 앱 Activity는 열지 않았지만 instrumentation 프로세스에서 제약 없는 WorkRequest를 제출했으므로, OS 재시작/프로세스 사망/배터리 제약/실제 권한 UI까지 검증한 것은 아니다. 모델 다운로드 경로도 이 시험에서는 adb 준비로 대체했다.

현재 제한: 백그라운드 Worker는600자 이하 원문만 처리하며 긴 원문은 횟수 차감이나 잘라내기 없이 기존 전경 읽기에 남긴다. 긴 알림의 구간별 원문·출력 저장 프로토콜과 부분 실패 재개가 다음 필수 작업이다. 120초 취소는 JNI 로딩을 즉시 강제 중단한다는 뜻이 아니다. 모델 품질/다중 카드사 지원, 실제 폰·재부팅·강제 종료/절전 검증은 기존 미완료 상태를 유지한다. 새 설정 UI의 실제 기기 조작 검증도 별도로 필요하다.

재현: npm run build → npx cap sync android → JAVA_HOME을 Android Studio JBR로 지정해 android/gradlew -p android :app:assembleDebug :app:assembleDebugAndroidTest. 전용 AVD에 APK와 기기 모델을 준비한 뒤 `adb -s emulator-5556 shell am instrument -w -r -e speelyCaptureTest synthetic -e class app.speely.diary.CaptureBackgroundTest app.speely.diary.test/androidx.test.runner.AndroidJUnitRunner`. 테스트는 전용 앱의 WorkManager 작업/수집 설정/합성 대기함을 정리하므로 실제 사용자 기기에서 실행하지 않는다.

최종 UI에서 전경 자동 읽기를 끄면 백그라운드 옵션도 해제하도록 정리했다.31174의 최종 타입/웹 빌드와7926의 cap sync/Android 앱·시험 APK 빌드가 종료0으로 통과했다. 마지막 변경은 설정 저장 실패 검사와 공개 suspend의 예약 취소를 포함한다.3개 Worker 실행 검사는 그 직전 APK에서 실행했으며 Worker/저장 코드는 동일하다. 공개 플러그인 설정 경로는 최종 빌드 확인이며 실제 설정 UI 검증을 대체하지 않는다.

## 2026-09-12 긴 알림 구간 저장·재개

600자 이하 알림만 고르던 Worker를 구간 단위로 확장했다. CaptureSections는 공유 extractionSections와 동일한 일반 문단/줄 경계를 사용하며 카드사 파서는 없다. 원문 전체12000자·최대40구간을 유지하고,600자를 넘는 한 줄은 잘라 처리하지 않고 수동 확인 대상으로 남긴다. 공백/CRLF/경계 길이/초과 입력 등38개 합성 사례를 공유 TypeScript로 생성해 Android의 결과·원문 복원과 비교했다.

각 Worker는 한 구간을 추론하고 AES 대기함의 modelProgress에 저장한다. 성공한 구간의 연속 작업은 같은 읽기 회차로 이어지며 새 시도ID를 발급한다. 실패/프로세스 중단 뒤 새 시도는 기존3회·5/15분 예산을 소비한다.3회차 중 성공한 구간을 이어 읽는 것은 허용하지만 다시 실패하면 추가 자동 시도는 거부한다. 구간 건너뛰기/과거 시도ID/과거 설정 epoch는 저장을 거부한다. 전경 자동 읽기가 진행 중인 백그라운드 구간을 새 읽기 회차로 가로채지 않도록 연결했다. 전경에서 전체 읽기를 완료하면 부분 결과를 제거한다.

마지막 구간을 저장할 때만 modelOutput을 sections-v1 봉투로 확정한다. 전체50000자·100거래 한도를 유지하며 부분 결과로 거래를 등록하지 않는다. UI는 원문을 같은 규칙으로 나누고 출력 개수 일치와 각 구간의 정확한 원문 근거를 검사한다. 다른 구간의 가맹점/금액은 근거로 사용할 수 없다. 거래가 없는 안내 구간은 빈 배열로 보존할 수 있지만 전체 결과가 빈 거래이면 확인 결과로 채택하지 않는다. 기존 단일 modelOutput/검증된 extraction도 계속 읽는다. sections-v1은 이 문단 framing 계약을 뜻하므로 향후 경계 규칙 변경 시 버전/이전 저장 결과 호환을 함께 검토해야 한다.

첫 실제 Android 시험36173은10개 통과(106.392초):38개 공유 경계 사례,암호화 구간/시도 예산,기존 소유자/재시도/저장 경계,실제 단일·네 구간 모델 및 중지 경로.782자의 합성 알림을 네 실제 Worker가5000/6000/7000/8000원으로 읽었고 readAttempts는1을 유지했다. 결과를 adb로 가져와 실제 shared/storedCaptureExtraction에 통과시켜4건·각1/4~4/4구간·근거 오류0건을 확인했다(reports/capture-multi-review.json). 이 결과는 모델 대역이 아니다. WorkManager 최초 요청은 instrumentation이 제약 없이 제출하며 이후 구간은 실제 생산 scheduler의 제약/작업 체인을 사용한다. 전용 에뮬레이터 배터리는100%/충전 상태로 설정했다. OS 재부팅이나 실제 휴대폰 시험과 구분한다.

로그에서 독립 후속 작업이 직전 모델 해제보다 먼저 시작해 busy 재시도를 기다리는 경합을 확인했다. 추론 해제 완료 후 후속 작업을 요청하도록 수정했다. 자동 체크29421은242개/46파일·타입·빌드,브라우저9093은PC/모바일8개 통과(.cache/sections-check.log,.cache/sections-browser.log). 브라우저는 저장 결과 전달 fixture를 사용하지만 실제 ImportDialog/API/원장4건 등록을 검증하고 불완전3/4결과는 등록 버튼0개로 거부한다. 초기 빌드50599 및 최종 cap sync/Android 앱·시험 빌드75143은 종료0이다. 실제 설정 UI·재부팅/강제 종료/절전/물리 기기와 모델의 다양한 카드사 정확도는 여전히 남아 있다.

재현: `npx tsx scripts/device/android/prepare-capture-section-fixtures.ts`로 생성한 .cache/capture-section-fixtures.json을 전용 앱 files/capture-section-fixtures.json에 복사한다. 최신 앱/시험 APK와 기기 모델을 준비하고 `adb -s emulator-5556 shell am instrument -w -r -e speelyCaptureTest synthetic -e class app.speely.diary.CaptureSectionsTest,app.speely.diary.CaptureBackgroundTest,app.speely.diary.CaptureRetryTest,app.speely.diary.CaptureOwnerTest,app.speely.diary.CaptureModelOutputTest app.speely.diary.test/androidx.test.runner.AndroidJUnitRunner`. 테스트는 합성 대기함/설정을 정리한다. 원본 및 최종 로그는 .cache/sections-instrumentation.log와 .cache/sections-final-instrumentation.log에 구분한다.

최종34612 실행은10개 모두 통과했고 전체42.616초였다. 최종 실제 모델 출력을 다시 공유 검증기에 전달한 reports/capture-multi-review-final.json에서도4건/각 구간 대응/원문782자/readAttempts1/근거 오류0건을 확인했다. 모델 해제 경합 수정 전후 모두 결과는 맞았으며, 테스트 전체 소요시간은 실제 휴대폰의 추론 성능 보장 수치가 아니다.

## 2026-09-12 실제 설정 UI·프로세스 종료 후 SMS

scripts/device/android/eval-android-background.ts와 기존 isolated 하네스의 background 모드를 추가했다. 실제 설정 화면에서 기본-off 옵션을 켜고 저장·재로딩을 확인한 뒤 Home으로 이동하고 앱 자체의 getState().isActive=false를 확인한다. 전용 앱 프로세스를 kill -9로 종료하고 OS SMS를 보낸다. Speely Worker의 완료 로그를 기다려 암호화 대기함을 캡처하고 앱을 다시 연 뒤 대기함 내용이 정확히 같은지 비교한다. 이렇게 화면을 연 뒤 전경 추론이 끝난 경우를 구분한다. 실제 확인 화면으로9000원1건을 등록하고 독립 SQLite에서 해당 계정 소유·sms·purchase·금액/가맹점을 확인한다. 모델은 기기에 이미 설치된 실제0.6B이며639446688바이트/SHA2569465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031을 검사한다.

첫53042 시험은 Home 뒤 document.visibilityState가 visible로 남아 실패했다. native-activity의 App 이벤트/getState를 전경 읽기에 연결하고, 상태를 알기 전과 조회 실패 시 비활성으로 유지한다. 늦은 초기 상태가 새 pause 이벤트를 덮어쓰지 않게 하고, cleanup 후 이벤트/늦은 listener 등록을 정리한다. pause/cleanup은 그 읽기의 AbortController만 취소한다. extractLocally→extractNative→기존 request ID 취소로 신호를 전달한다. 이미 진행 중인 모델 다운로드/네이티브 로딩이 즉시 종료된다는 보장은 추가하지 않는다.

두 번째98869 시험은 문자 앱의 WorkManager 성공 로그까지 잡아 너무 일찍 앱을 열었다. Speely CaptureReadWorker만 필터링하도록 시험을 수정하고, 전경 tick에서 완료된 백그라운드 결과도 대기함에 갱신되도록 연결했다.40899의 최종 실제 배경 흐름7개와 독립 원장 검증은 통과했다(.cache/background-ui-final.log, 당시 reports/android-background-isolated-eval.json). 전체 체크는246개/47파일·타입·빌드 통과(.cache/native-activity-complete-check.log). 신규 상태/취소 단위검사는 bridge 대역이며 실제 UI 시험과 구분한다.

전경 회귀76640은 가입 버튼 클릭에서 멈췄다. CDP 캡처는 반복 타일처럼 보였으나 실제 OS 화면은 IME가 하단 버튼을 가리는 상태였고 DOM root는1개/버튼 hit-test는정상이었다(.cache/native-activity-display.png, .cache/android-auto-ui-1789192787719.png). 하네스가 IME가 열린 경우 실제 Back 동작으로 닫고 상태를 확인하게 했다. 이후70597은 input_method 전체 dump가 exec buffer를 초과한 ENOBUFS로 실패해 기기에서 mInputShown 한 줄만 가져오도록 수정했다.54135 재검증은 전경7흐름과 독립 원장9000원1건 모두 통과했다(.cache/native-activity-foreground-filtered.log, reports/android-auto-isolated-eval.json). 실패 로그와 개별 UI JSON은 .cache에 보존한다.

재현: 전용 Speely_Test_API35를 시작하고 기기 모델을 준비한 뒤 `SPEELY_ANDROID_CAPTURE_MODE=background npx tsx scripts/device/android/eval-android-auto-isolated.ts`. 전경은 foreground 값 또는 환경변수 생략. 하네스가 별도 임시 API/DB, debug native build, adb reverse와 합성 계정을 만들고 서버/포트 연결을 정리한다. PC dist/index 해시가 바뀌지 않는지도 검사한다. 이 디버그 APK는 종료된 시험 서버를 가리키므로 사용자 배포용 설치본이 아니다. 실제 SMS 권한 팝업은 fixture 부여로 대체하며, 제조사 기기/절전/재부팅/사용자 강제 종료 뒤 수신 지원을 주장하지 않는다. 프로세스 kill 시험은 Android 설정의 force-stop과 다르다. 초기 모델 준비 UX와 실제 기기·권한/재부팅 검증은 계속 남아 있다.

최종61985의 키보드 처리 포함 배경 재검증도7개 흐름·독립 SQLite9000원1건·모델 해시 모두 통과했다(.cache/background-ui-keyboard-final.log, reports/android-background-isolated-eval.json). 최종 하네스 타입 검사도 종료0이다. 전경/배경 각각의 임시 서버와 adb reverse는 하네스가 정리했으며 사용자4182 원장은 건드리지 않았다.

## 2026-09-12 최초 기기 모델 준비 UI

CapturePanel에 DeviceModelSetup을 연결했다. 모델 유무, 실제 다운로드 바이트 진행률, 확인 중/준비 완료와 실패 시 재시도를 보여준다.640MB/Wi-Fi 권장/앱을 열어 둘 안내와 오프라인 읽기·온라인 등록의 차이를 설명한다. 준비 버튼은 거래나 추론 없이 기존 인증 다운로드 ticket→NativeModelFiles.install→상태 재확인 경로를 사용한다. 모델이 이미 있으면 다운로드 요청을 하지 않는다. 수동 준비와 추론 중 준비는 같은 진행 중 Promise를 공유한다. 준비 화면 unmount 후 결과를 UI에 반영하지 않는다.

Android status에 downloading/downloadedBytes를 추가했고 실제 파일 쓰기 바이트를 보고한다. 기존 SIZE/SHA 검증과 atomic rename이 성공한 뒤에만 installed가 된다. 설치 완료 시 활성화된 백그라운드 수집의 작업을 다시 요청한다. 이 예약 요청 실패가 이미 검증 완료한 모델 다운로드를 실패로 바꾸지는 않는다. 준비 완료는 파일 설치 상태이며 모든 제조사 기기의 추론 성능 인증을 뜻하지 않는다.

검증: 최종13231은249개/47파일·타입·빌드 및 실제 Android UI8흐름이 통과했다(.cache/model-setup-final-check.log,.cache/model-setup-ui-final.log). SPEELY_ANDROID_PREPARE_MODEL=1 시험은 전용 앱을 force-stop한 후 모델/part 파일만 제거하고 시작한다. 실제 화면에서 준비 요청·진행률·완료를 확인한 다음 옵션 저장→Home/프로세스 kill→OS SMS→실제 기기 추론→확인·등록까지 연결했다. independent SQLite의 실제 거래는 해당 사용자 소유9000원1건이다. 다운로드는 전역/사용자 사용량 모두639446688바이트/1요청으로 집계됐고 파일 SHA2569465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031을 독립 검사했다(reports/model-setup-download-evidence.json,reports/android-background-isolated-eval.json). adb 모델 복사나 모델 대역으로 이 설치를 대체하지 않았다.

첫67713은 준비 UI에 도달하기 전 초기 화면5초 대기에서 실패했고 실패 로그/개별 UI JSON을 남겼다(.cache/model-setup-ui.log,.cache/android-auto-ui-1789193486716.json). 초기 화면 대기를30초로 늘린 최종 시험이 통과했으나 최초 지연의 세부 원인을 확정한 것은 아니다. PC·모바일 확인/등록 회귀8개도57584 종료0으로 통과했다(.cache/model-setup-browser.log). 설치 재사용/실패 확인/동시 준비 단위검사는 bridge 대역으로 구분한다. 공유 준비 함수를 iOS 추론 분기도 사용하지만 이번 실제 설치 재검증은 Android에 한정한다.

재현: 전용 AVD를 시작하고 `SPEELY_ANDROID_CAPTURE_MODE=background SPEELY_ANDROID_PREPARE_MODEL=1 npx tsx scripts/device/android/eval-android-auto-isolated.ts`. 모델 파일 제거는 검증된 전용 AVD에서만 이루어진다. 임시 API/DB와 준비 UI를 거친 다운로드 비용 카운터를 남기며 서버/adb reverse를 정리한다. 물리 기기,실제 권한 팝업,재부팅/제조사 절전 및 iOS 최초 설치 재검증은 남아 있다.

## 2026-09-12 실제 문자 권한 거절·재허용

`SPEELY_ANDROID_CAPTURE_MODE=background SPEELY_ANDROID_SMS_PERMISSION=ui npx tsx scripts/device/android/eval-android-auto-isolated.ts`는 전용 AVD 확인 후 앱을 force-stop하고 RECEIVE_SMS를 취소하며 user-set/user-fixed를 초기화한다. 권한을 미리 부여하지 않는다. 실제 수집 설정 저장에서 Android 권한 팝업의 거절 버튼을 누르고, 앱의 권한 부족 안내·저장 버튼 복구와 OS granted=false를 확인한다. 다시 저장한 뒤 실제 허용 버튼을 누르고 앱 상태·OS granted=true를 확인한다. 이후 기존 Home/프로세스 kill→새 OS SMS→실제 모델→명시적 확인·등록 흐름을 실행한다.

최종78156은 타입 검사·Android debug 빌드·9개 실제 흐름·독립 SQLite 소유자/9000원1건·설치 모델 SHA/크기 검사를 모두 통과하고 종료0이었다. reports/android-background-isolated-eval.json, .cache/android-permission-cleanup.log, .cache/android-permission-cleanup-typecheck.log에 근거가 있다. 별도 API/DB와 adb reverse는 종료 시 정리했고 PC 빌드 해시는 유지됐다. 이번에는 이미 설치된 모델을 사용했으며 최초 다운로드는 이전 체크포인트의 별도 근거다.

첫22659는 native tap selector timeout을 기록했고 후속 종료가 지연되어 UI 자식 프로세스를 명시적으로 종료했다(.cache/android-permission-ui.log, .cache/android-auto-ui-1789194188657.json). 진단 중 별도 uiautomator는 실행 중인 Playwright의 UiAutomation과 충돌해 실패했다. 시험 드라이버 종료 후에는 System UI 응답 없음 창이 확인되어 해당 시험용 시스템 창을 닫았고 실제 권한 UI의 동일 resource-id를 확인했다(.cache/android-permission-dialog.xml). 최초 실패의 정확한 원인을 앱 결함이나 잘못된 식별자로 확정하지 않는다. native tap에 명시적30초 대기를 추가한64461은9흐름이 통과했지만 device.close에서 시험 드라이버가 남았고, 그 프로세스를 종료하자 정상 종료했다. 최종 하네스는 permission UI 모드에서 시험용 com.microsoft.playwright.androiddriver만 종료한 다음 device.close하여78156에서 외부 개입 없이 종료했다.

이는 API35 전용 에뮬레이터의 최초 거절1회/재허용 경로 증거다. 영구 거절, 외부 설정에서 권한 철회·복구, 실제 휴대폰, 알림 접근 설정 UI, 재부팅/제조사 절전까지 검증한 것은 아니다. 모델 정확도와 실제 카드사별 입력 경로 검증도 별도 미완료다.

## 2026-09-12 실제 알림 접근 UI와 프로세스 종료 직후 유실 재현 — 실패 유지

재현: 전용 Speely_Test_API35에서 `SPEELY_ANDROID_CAPTURE_MODE=background SPEELY_ANDROID_CAPTURE_SOURCE=notification npx tsx scripts/device/android/eval-android-auto-isolated.ts`. SMS 권한을 취소하고 문자 발신 번호를 비운다. 실제 앱에서 Messages만 선택하고 설정 저장→Android의 Speely 알림 접근 스위치→별도 Allow 확인창을 거친다. 권한을 강제 허용하는 OS 명령은 사용하지 않는다. 초기 접근 취소만 시험 초기화용 OS 명령이다. 실제 OS 화면 구조의 resource-id/텍스트/현재 bounds를 읽는 android-settings-ui.ts가 화면을 조작하며 고정 좌표를 사용하지 않는다. Python3의 XML 파서가 필요하다. 별도 UiAutomator와 Playwright native tap을 동시에 실행하지 않는다.

최종85299는 타입 검사 후 실행됐고 **종료1/미통과**다(.cache/notification-ui-return-typecheck.log,.cache/notification-ui-return.log,reports/android-notification-ui-isolated-eval.json). 실제 설정 페이지/스위치·Allow/앱 복귀·접근 허용·listener 연결·SMS 권한 없음·설정 유지3흐름은 통과했다. Home 뒤 프로세스를 kill하고 OS 합성 문자를 보내자 Messages의 실제 결제 알림이 생성됐지만 Speely Worker 성공이180초 동안 없어 실패했다. 최종 DB .cache/android-auto-1789195204689.sqlite는 독립 조회상 거래0건이었다. 후속 실제 native bridge 조회도 enabled/autoRead/backgroundRead/notificationAccess/notificationConnected=true, packages=[com.google.android.apps.messaging], senders=[], pending=0이었다. API를 재시작하거나 등록을 대역으로 대신하지 않았다.

진단 .cache/notification-delivery-diagnostic.txt에는 Messages의 AUTOCAPTURECAFE 알림과 연결된 Speely listener가 있고, ActivityManager 로그에는 알림 도착 무렵 listener 프로세스 재생성이 확인됐다. 현재 onListenerConnected는 연결 상태만 바꾸고 이미 떠 있는 알림을 복구하지 않는다. 재연결 사이에 도착한 알림의 유실 가능성을 실제로 확인한 체크포인트이며 해결 완료로 보고하지 않는다. 다음 구현은 설정을 켠 이후의 선택된 앱 알림만 복구하고, 이미 확인·등록한 알림이 재연결 때 다시 대기함에 나타나지 않도록 해야 한다. 현재 CaptureStore는 대기 중 sourceId만 중복 검사하고 acknowledge 시 제거하므로 단순 active-notification 재생만 추가하면 안 된다. 알림 출처 제외 검증과 실제 모델/원장까지의 notification 경로는 아직 통과하지 않았다.

중간 실패도 보존했다.67879는 권한 취소가 Activity 시작 뒤 비동기로 프로세스를 종료해 WebView 대기에서 실패했다. 준비 하네스는 pid 부재가 확인된 경우에만 최대3회 재실행하며 해당 PID의 devtools socket을 기다리도록 수정했다.95722는 System UI 응답 없음 창에 가려 native tap이 실패했고 해당 시험용 시스템 창을 직접 정리했다(.cache/notification-settings-failure.xml).23639/48987도 Settings 스위치 native selector timeout이었으며 실제 XML에서 스위치/Allow dialog를 확인해 OS hierarchy 방식으로 전환했다.71569는 허용 후 Settings를 완전히 벗어나지 못해 앱 버튼 클릭에서 실패했다. 현재는 topResumedActivity가 Speely로 돌아온 것을 확인한 후 WebView를 조작한다. 최종 실패는 이 준비 문제들과 구분되는 알림 유실 재현이다. 제품 코드는 아직 변경하지 않았다.

## 2026-09-12 재연결 복구·처리 기록 구현, OS 본문 숨김 원인 정정

앞선 실패를 재연결 유실로만 설명한 것은 불완전했다. 실제 listener UID에서 getActiveNotifications를 조회한 NotificationListenerDiagnosticTest는 해당 Messages 알림의 posted가 선택 시작 이후인데도 textLength=37, textHasApproval=false, sensitiveContentPlaceholder=true, pending=0을 확인했다(.cache/notification-placeholder-evidence.json, .cache/notification-placeholder-diagnostic.log). 이는 OS가 본문을 `Sensitive notification content hidden`으로 대체했다는 직접 증거다. Android15의 민감 알림 제한은 [공식 변경 문서](https://developer.android.com/about/versions/15/behavior-changes-all)와 [AOSP redacted_notification_message 리소스](https://android.googlesource.com/platform/frameworks/base/+/HEAD/core/res/res/values/strings.xml)에서도 확인했다. 시스템 알림 원문이 보인다는 사실은 앱에도 같은 본문이 전달된다는 증거가 아니다. 이 사례에서 재연결 타이밍만이 원인이었다고 주장하지 않는다.

구현: onListenerConnected에서 active notifications를 확인한다. notificationSince는 계정·활성 상태·선택 앱별 시작 시각을 기록하고 계속 선택한 앱은 보존하며 새로 선택/재활성화/계정 변경 때 시작 시각을 갱신한다. 복구는 해당 시각 이후, 미래가 아닌7일 이내 게시물만 기존 선택·금융 문구 필터로 처리한다. 작업 대기 중 앱을 해제·재선택하면 최신 시작 시각도 다시 확인한다. 이전 버전 설정에 시작 시각이 없으면 과거 알림 복구를 하지 않고 다음 저장에서 초기화한다.

CaptureStore는 notification acknowledge 때 sourceId의 SHA256 digest와 처리 시각만 AES-GCM으로 보관한다. 원문/가맹점/금액은 처리 기록에 넣지 않는다. 처리 기록 추가와 대기함 삭제는 같은 SharedPreferences commit으로 저장한다. 이후 같은 sourceId가 callback이나 재연결 복구로 와도 다시 넣지 않는다. 기록은7일·최대10000개이고 상한에서 보호 기록을 버리는 대신 acknowledgement를 실패시켜 대기함을 보존한다. 재전송 시각이 다른 재사용 알림 ID는 별개로 처리한다. 명시적 대기함 삭제는 선택 앱의 복구 시작 시각도 앞으로 옮겨 삭제 직후 재등장하지 않게 한다. 계정 변경/수집 해제의 기존 clear는 처리 기록도 제거하고, clear 저장 실패는 예외로 보고한다. 원장 중복 검사는 별도로 유지한다.

OS가 내용을 가린 경우 Android의 현재 언어 redacted_notification_message 리소스와 본문을 비교해 상태 플래그만 기록하고 추출하지 않는다. 설정 화면은 숨김 사실과 SMS 권한 수집 또는 파일·표 가져오기 안내를 표시한다. 제조사가 이 내부 리소스를 제공하지 않으면 감지할 수 없으므로 모든 알림 접근 사용자에게도 일반 제한 안내를 보여준다. 추가 특권이나 민감 알림 보호 해제는 사용하지 않았다.

검증: 최종62845는249개/47파일·타입·웹 빌드와 실제 Android NotificationCaptureTest를 통과했다(.cache/notification-recovery-final-check.log,.cache/notification-recovery-final-storage.log). 복구·기존 선택 시각 이전/미래/미선택/다른 계정 제외·같은 게시물 반복·ack 후 재유입·새 시각의 재사용 ID·7일 경계·OS 리소스 숨김 감지·명시 삭제 후 재복구 차단을 실제 Keystore/저장소와 합성 callback으로 검사했다.14374는 별도 계정 격리 및 두 instrumentation 프로세스 사이 재시도 유지도 통과했다(.cache/notification-recovery-owner.log,.cache/notification-recovery-retry.log). 이 단위 범위의 복구 입력 배열은 OS 전달 대역임을 구분한다.

실제 숨김 UI 시험94702는4흐름·독립 DB0건·타입·debug 빌드와 정상 종료를 통과했다(reports/android-notification-hidden-eval.json,.cache/notification-hidden-ui.log). 재현은 `SPEELY_ANDROID_CAPTURE_MODE=background SPEELY_ANDROID_CAPTURE_SOURCE=notification SPEELY_ANDROID_NOTIFICATION_EXPECT_HIDDEN=1 npx tsx scripts/device/android/eval-android-auto-isolated.ts`. 실제 Settings 접근 허용/SMS권한 없음/프로세스 종료/OS Messages 알림/숨김 안내/대기함 비어 있음/로그아웃을 확인한다. 이 별도 모드는 원장0건을 명시적으로 기대하며 추론·등록 성공의 증거로 사용하지 않는다. 기존 정상 notification 추론·등록 하네스는 그대로 남고, 숨김 모드 없이 실행한14525는 여전히 Worker 대기180초에서 실패했다(.cache/notification-recovery-ui.log). 정상 알림의 실제 복구→모델→등록→두 번째 프로세스 종료 후 재등장 방지 E2E는 아직 통과하지 않았다. 다음에는 본문이 공개된 OS 합성 알림 경로를 별도로 검증해야 하며 원래 Messages 제약을 숨기면 안 된다.

시험 AVD의 부팅 후 System UI 응답 없음 창은 실행 전 실제 화면 구조로 확인·닫았다(.cache/notification-recovery-initial-screen.xml). 사용자4182 원장과 PC 빌드 해시는 변경하지 않았고 임시 API/adb reverse는 하네스가 정리했다. 실제 카드사/기기/OS별 알림이 숨김 처리되는 범위, 물리 기기, 재부팅·절전 및 기존 MVP 미완료는 남아 있다.

## 2026-09-12 Android14 공개 알림의 실제 모델·원장·재연결 검증

별도 androidTest APK에만 NotificationFixtureReceiver/Activity와 POST_NOTIFICATIONS를 추가했다. 실제 앱 목록에서 `Speely 알림 시험`을 선택하고 OS 접근 허용 UI를 거친다. fixture receiver는 전용 에뮬레이터·정확한 테스트 패키지·synthetic 인자를 검사하고 고정 합성 결제 알림을 NotificationManager로 게시한다. 제품 bridge/저장소/추론 결과를 직접 호출하거나 변경하지 않는다. 시험 송신 앱의 POST_NOTIFICATIONS만 초기화 명령으로 부여하며 Speely의 listener 접근은 실제 Settings UI로 허용한다. 테스트 종료 시 시험 알림과 채널을 정리한다. APK dex 검사에서 receiver 이름은 제품 APK에 없고 테스트 APK에만 있었다(.cache/notification-fixture-apk-isolation.json). 은행 앱이나 실제 카드사 내역을 검증한 것은 아니다.

API35 공개 fixture 시험64666도 notificationContentHidden=true/Worker180초 대기 실패였다(.cache/notification-public-clean-screen.log,.cache/android-notification-public-api35.json,.cache/notification-public-delivery.txt). Notification.VISIBILITY_PUBLIC은 listener에 대한 민감 내용 제한 해제 기능이 아니다. OS 보안 제한을 해제하거나 숨김 경로를 성공으로 바꾸지 않았다.

추가로 공식 `system-images;android-34;google_apis;arm64-v8a`를 설치하고 프로젝트 전용 `Speely_Test_API34`를 만들었다. android-test-device.ts는 이름/API34/4096페이지 크기를 확인한다. 최종97953은 **타입 검사·debug/test APK 빌드·11개 실제 흐름·독립 SQLite9000원1건/source=notification/소유자 일치·모델 SHA/크기·정상 종료**를 통과했다(reports/android-notification-public-eval.json,.cache/notification-public-final.log,.cache/notification-public-final-typecheck.log). 최초 모델도 UI를 통해 다운로드했고 DB 집계는639446688바이트/1요청이었다. 완료된 암호화 모델 결과가 Activity 재개 전 존재하는지 전후 파일 일치로 확인했으며, 등록 후 다시 프로세스를 종료·listener 재연결·5회 대기함 조회에서도 같은 알림은 재등장하지 않았다. API34에서의 합성 공개 알림→실제0.6B 모델→실제 확인 UI/API 원장 통과이며 API35나 실제 카드사에 확대 적용하지 않는다.

재현 준비(현재 Mac SDK 경로, 이미 존재하는 전용 AVD는 다시 생성하지 않는다):

```sh
JAVA_HOME='/Applications/Android Studio.app/Contents/jbr/Contents/Home' /Users/iseunghwan/Library/Android/sdk/cmdline-tools/15859902/bin/sdkmanager 'system-images;android-34;google_apis;arm64-v8a'
ANDROID_AVD_HOME="$PWD/.cache/android-avd" JAVA_HOME='/Applications/Android Studio.app/Contents/jbr/Contents/Home' /Users/iseunghwan/Library/Android/sdk/cmdline-tools/15859902/bin/avdmanager create avd --name Speely_Test_API34 --package 'system-images;android-34;google_apis;arm64-v8a' --device pixel_fold
ANDROID_AVD_HOME="$PWD/.cache/android-avd" /Users/iseunghwan/Library/Android/sdk/emulator/emulator -avd Speely_Test_API34 -port 5556 -no-window -no-audio -no-snapshot -memory 4096 -cores 4
```

별도 터미널에서 `SPEELY_ANDROID_AVD=Speely_Test_API34 SPEELY_ANDROID_CAPTURE_MODE=background SPEELY_ANDROID_CAPTURE_SOURCE=notification SPEELY_ANDROID_NOTIFICATION_PROVIDER=fixture SPEELY_ANDROID_PREPARE_MODEL=1 npx tsx scripts/device/android/eval-android-auto-isolated.ts`. 첫 옵션은 실제 전용 AVD 이름과 일치해야 하며, PREPARE_MODEL=1은 앱의 기존 모델을 제거해 최초 다운로드를 다시 검증한다. API35의 숨김 안내 시험은 이전 별도 명령을 유지한다.

중간 실패:59590은 Gradle의 비한정 assembleDebugAndroidTest가 외부 라이브러리 테스트까지 빌드하며 Kotlin 중복 의존성으로 실패했다. 필요한 :app:assembleDebugAndroidTest만 대상으로 수정했다.98541은 API35 System UI 응답 없음 창 때문에 실패해 화면 XML을 남기고 전용 시스템 창을 정리했다.33170은 API34 초기 화면 대기 실패였다. 조사 결과 동일 PID에 종료된 이전 WebView와 정상 가입 화면을 가진 현재 WebView가 함께 존재했다. 이전 대상은 native App.getState가 응답하지 않고 dead Handler 로그를 남겼다. androidCurrentPage는 현재 PID 안에서도 동작하는 native bridge를 확인해 페이지를 선택하도록 수정했다.42933은 모델 다운로드까지 통과한 뒤 SDK별 Settings 스위치 ID 차이로 실패했고 실제 XML에서 API34의 android:id/switch_widget을 확인해 반영했다(.cache/api34-notification-switch.xml,.cache/api34-notification-allow.xml). 최종97953은 이러한 준비 수정까지 포함한다.

이번 제품 코드는 변경하지 않았다. 실제 Android14 단말/카드 앱별 비공개 본문 처리, Android15 이상에서 가려지지 않는 알림의 범위, 재부팅·제조사 절전·전 카드사 정확도는 남아 있다. 전용 시험 API/adb reverse는 종료됐으며 이 테스트 APK의 임시 서버 주소를 사용자 베타 주소로 제공하면 안 된다.
