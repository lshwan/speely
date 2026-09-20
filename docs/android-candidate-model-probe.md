# Android 후보 모델 실행 시험

기본 모델 변경 전에 JNI 호환성과 자원 부담을 확인하는 전용 에뮬레이터 시험이다. 실제 휴대폰 성능, 정확도, 배터리, 백그라운드 수집 또는 전체 앱 연동을 입증하지 않는다. 프롬프트 예제와 겹치는 합성 거래 한 건만 사용한다.

`NativeCandidateModelTest`는 emulator hardware와 `speelyCaptureTest=synthetic`을 확인한다. 후보를 `cache/candidate-probe.gguf`에서 읽고 호출자가 지정한 SHA-256과 대조한다. 기본 `files/speely-models/extractor-v1.gguf`는 변경하지 않는다. 앱과 동일한 context4096/batch128/threads4/GPU0, chat template, 출력 문법을 사용한다. 로딩 시간, 추론 시간, 해제 직전 프로세스 RSS/HWM을 기록한다. HWM은 프로세스 전체 누적값이며 모델 단독 메모리 측정이 아니다. 추론은180초 후 중단을 요청하며 네이티브 초기화 자체의 강제 제한은 없다.

## 재현

에뮬레이터 serial을 직접 지정해야 한다. 실제 휴대폰에는 설치하지 않는다. 모델과 실행 결과는 Git에 넣지 않는다.

```sh
JAVA_HOME='/Applications/Android Studio.app/Contents/jbr/Contents/Home' android/gradlew -p android :app:assembleDebug :app:assembleDebugAndroidTest
npx tsx scripts/prepare-android-headless-probe.ts
# 별도 터미널: emulator -avd Speely_Test_API34 -port 5556 -memory 6144 -no-snapshot -no-window -no-audio
adb -s emulator-5556 shell getprop sys.boot_completed
# 위 결과가 1인 것을 확인한 뒤 설치한다.
adb -s emulator-5556 install -r android/app/build/outputs/apk/debug/app-debug.apk
adb -s emulator-5556 install -r android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb -s emulator-5556 push .models/hf_unsloth_Qwen3-4B-Instruct-2507.Q4_K_M.gguf /data/local/tmp/speely-candidate-probe.gguf
adb -s emulator-5556 shell run-as app.speely.diary cp /data/local/tmp/speely-candidate-probe.gguf cache/candidate-probe.gguf
adb -s emulator-5556 push .cache/android-headless-fixture.json /data/local/tmp/speely-headless-fixture.json
adb -s emulator-5556 shell run-as app.speely.diary cp /data/local/tmp/speely-headless-fixture.json cache/headless-fixture.json
adb -s emulator-5556 shell am instrument -w -r -e speelyCaptureTest synthetic -e candidateSha256 3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597 -e class app.speely.diary.NativeCandidateModelTest app.speely.diary.test/androidx.test.runner.AndroidJUnitRunner
adb -s emulator-5556 exec-out run-as app.speely.diary cat cache/candidate-probe-result.json
```

Gradle 루트의 `assembleDebugAndroidTest`는 부속 Cordova 모듈 테스트까지 포함해 Kotlin 중복 클래스 오류가 발생했다. 위 앱 범위 빌드는 통과했다. 첫 cold boot 직후 package service 준비 전 설치는 실패했으며 boot complete 후 재시도했다. 큰 바이너리를 `adb shell cat` stdin으로 보내던 시도는 송신 파일 EOF에도 수신 파일이886,042,495바이트에서 멈췄다. 전송 프로세스를 명시적으로 중단하고 `adb push`로2,497,281,120바이트를 전송했다. 시간 초과를 추론 실패로 집계하지 않는다.

## 2026-09-20 결과

6GB로 실행한 ARM64 API34 전용 에뮬레이터에서 `OK (1 test)`/61.045초로 종료했다. 게스트 MemTotal6,070,952KiB, 모델2,497,281,120바이트. 로딩4,083ms/추론54,409ms/해제 포함58,597ms. 해제 직전 프로세스 RSS3,200,904KiB, 누적 HWM3,225,676KiB였다. 서로 다른 하드웨어인 PC 결과와 직접 속도 비교하지 않는다.

출력1건의5,000원/다정카페/2026-08-01이 기대값과 일치했고 앱의 schema/evidence 검사도 통과했다. `npx tsx scripts/verify-android-candidate-probe.ts`는 입력·출력·현재 소스·빌드·로그 SHA를 기록하고 실제 설치 APK를 다시 가져와 빌드와 일치함을 확인한다. 결과는 `reports/android-4b-native-probe.json`, 검증은 `reports/android-4b-native-probe-verification.json`이다. 재실행 전 이전 결과를 삭제해 오류 시 오래된 파일을 혼동하지 않아야 한다.

이 결과는 해당 JNI에서4B 파일을 실행할 수 있다는 증거다. 예제1건으로 추출 품질 통과를 주장하지 않는다. 54초와3.1GiB 수준의 프로세스 메모리는 기본 모델 채택에 부담이므로 앱 모델·다운로드 경로·최소 지원 사양은 변경하지 않았다. 실제 휴대폰의 지연/메모리/배터리, 다양한 실제 카드 자료, 다른 앱과 동시 실행 중 생존성, iOS·브라우저4B 검증은 남는다. S24 및 미보관60건은 변경하지 않았다.
