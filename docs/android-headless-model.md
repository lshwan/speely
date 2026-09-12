# Android 화면 없는 모델 실행 검증

2026-09-12. 앱 화면/WebView 없이 실제 JNI 엔진을 호출하는 기술 검증1건을 완료했다. WorkManager 예약, 앱 종료 후 SMS→추론 자동 연결, 배터리/재부팅/제조사 정책 검증은 아직 아니다.

`HeadlessModelTest`는 실행 중인 resumed Activity가 없는지 확인하고 직접 com.capllama.LlamaContext를 만든다. 현재 앱 프롬프트/생성 문법/메시지 포맷을 `scripts/prepare-android-headless-probe.ts`로 생성하며, 네이티브 플러그인과 같은 getFormattedChat 경로를 사용한다. context4096/batch128/threads4/GPU0/temperature0/maxTokens1400,추론120초 중단 요청 및 finally 해제를 적용했다. 로드 시간에는 이 추론 타이머가 적용되지 않으며 강제 프로세스 종료에서의 정리는 별도다.

시험은 앱 프롬프트 예시와 겹치는 삼성카드/다정카페/5000원 합성1건이다. 모델 정확도 일반화나 삼성카드 지원 자격으로 보고하지 않는다. 실제 카드 원장·사용자 자료를 읽거나 외부 서버에 전달하지 않았다.

## 확인한 결과

- 최초 계기 테스트 빌드는 Files.readString/writeString 미지원으로 실패했다(27650). Android 호환 readAllBytes/write로 수정한35062 종료0,타입67514 종료0이다.
- 전용 Android35 emulator-5556에 공개 기본 모델을 시험 준비용 adb 복사로 배치했다. 정상 앱 다운로드 경로 검증은 아니다. 기기 안 파일639446688바이트 및SHA256 `9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031`가 기본 모델과 일치했다(94821).
- 앱을 force-stop한 뒤 Activity를 열지 않고 instrumentation을 시작했다.76077 종료0,`OK (1 test)`,로딩 포함24479ms/타이머 만료false/거래1건이다.
- 기기 출력 파일을 `reports/android-headless-result.json`으로 가져와 실제 shared/extraction의 parseExtraction/validateEvidence를 적용했다. 스키마와 원문 근거 오류0이다. 로그 `.cache/android-headless-instrumentation.log`.

## 재현 순서

테스트 전용 에뮬레이터 및 현재 앱/계기 테스트 APK가 필요하다. 개인 실물기기에서 실행하지 않는다. 아래 adb는 모두 `-s emulator-5556`을 지정한다.

1. `npx tsx scripts/prepare-android-headless-probe.ts`로 합성 fixture를 만든다.
2. `cd android` 후 Java21 환경에서 `./gradlew :app:assembleDebug :app:assembleDebugAndroidTest`로 빌드하고 두 APK를 테스트 장치에 설치한다.
3. 기본 모델을 `/data/local/tmp/speely-headless-model.gguf`에 adb push한 뒤 `run-as app.speely.diary`로 `files/speely-models/extractor-v1.gguf`에 복사하고 위 크기/해시를 확인한다. 디렉터리가 없으면 먼저 만든다.
4. `.cache/android-headless-fixture.json`을 `/data/local/tmp/speely-headless-fixture.json`에 push하고 `run-as`로 `cache/headless-fixture.json`에 복사한다. 기존 `cache/headless-result.json`은 시험 산출물로만 삭제하고 이전 호스트 보고서를 보존한다.
5. `adb -s emulator-5556 shell am force-stop app.speely.diary` 후 `adb -s emulator-5556 shell am instrument -w -r -e speelyCaptureTest synthetic -e class app.speely.diary.HeadlessModelTest app.speely.diary.test/androidx.test.runner.AndroidJUnitRunner`를 실행한다.
6. 정상 종료뿐 아니라 `OK (1 test)`와 개별 결과를 확인하고, `run-as app.speely.diary cat cache/headless-result.json`으로 결과를 가져온다. 앱의 parseExtraction과 fixture.raw에 대한 validateEvidence로 전체 거래를 검증한다.

## 다음 구현 경계

화면 없이 엔진을 호출할 수 있다는 근거를 확보했다. 실제 자동 처리에는 내구성 있는 작업 예약, 앱의 전경 추론과 동일 모델을 동시에 열지 않는 조정, 사용자 수집/자동읽기 철회·계정 변경·삭제 재검사, 중단/재시도 예산, 기기 결과의 원문 검증과 명시적 확인 저장을 연결해야 한다. raw 모델 출력을 검증된 거래로 바로 저장해서는 안 된다. 이후 앱이 닫힌 상태의 OS 문자 수신→작업 실행→재실행 후 확인 대기함까지 실제 기기로 검증한다.
