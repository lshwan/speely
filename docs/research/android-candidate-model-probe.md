---
description: "Emulator probe for candidate on-device models on Android JNI before changing the default model: compatibility, resource use and results."
---

# Android 후보 모델 실행 시험

> 이 기록의 경로와 재현 스크립트(Android 후보 모델 추출 시험)는 제거되었다. 원문 읽기·열 제안·분류는 Jev가 맡고, 기기 모델은 다이어리 디자인 AI에만 쓴다. 아래는 당시 기록이며 현재 저장소에서 재실행할 수 없다.

기본 모델 변경 전에 JNI 호환성과 자원 부담을 확인하는 전용 에뮬레이터 시험이다. 실제 휴대폰 성능, 정확도, 배터리, 백그라운드 수집 또는 전체 앱 연동을 입증하지 않는다. 프롬프트 예제와 겹치는 합성 거래 한 건만 사용한다.

`NativeCandidateModelTest`는 emulator hardware와 `speelyCaptureTest=synthetic`을 확인한다. 후보를 `cache/candidate-probe.gguf`에서 읽고 호출자가 지정한 SHA-256과 대조한다. 기본 `files/speely-models/extractor-v1.gguf`는 변경하지 않는다. 앱과 동일한 context4096/batch128/threads4/GPU0, chat template, 출력 문법을 사용한다. 로딩 시간, 추론 시간, 해제 직전 프로세스 RSS/HWM을 기록한다. HWM은 프로세스 전체 누적값이며 모델 단독 메모리 측정이 아니다. 추론은180초 후 중단을 요청하며 네이티브 초기화 자체의 강제 제한은 없다.

## 재현

에뮬레이터 serial을 직접 지정해야 한다. 실제 휴대폰에는 설치하지 않는다. 모델과 실행 결과는 Git에 넣지 않는다.

```sh
JAVA_HOME='/Applications/Android Studio.app/Contents/jbr/Contents/Home' android/gradlew -p android :app:assembleDebug :app:assembleDebugAndroidTest
npx tsx experiments/native-probes/prepare-android-headless-probe.ts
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

출력1건의5,000원/다정카페/2026-08-01이 기대값과 일치했고 앱의 schema/evidence 검사도 통과했다. `npx tsx experiments/native-probes/verify-android-candidate-probe.ts`는 입력·출력·현재 소스·빌드·로그 SHA를 기록하고 실제 설치 APK를 다시 가져와 빌드와 일치함을 확인한다. 결과는 `reports/android-4b-native-probe.json`, 검증은 `reports/android-4b-native-probe-verification.json`이다. 재실행 전 이전 결과를 삭제해 오류 시 오래된 파일을 혼동하지 않아야 한다.

이 결과는 해당 JNI에서4B 파일을 실행할 수 있다는 증거다. 예제1건으로 추출 품질 통과를 주장하지 않는다. 54초와3.1GiB 수준의 프로세스 메모리는 기본 모델 채택에 부담이므로 앱 모델·다운로드 경로·최소 지원 사양은 변경하지 않았다. 실제 휴대폰의 지연/메모리/배터리, 다양한 실제 카드 자료, 다른 앱과 동시 실행 중 생존성, iOS·브라우저4B 검증은 남는다. S24 및 미보관60건은 변경하지 않았다.

## 2026-09-21 작은 학습 후보의 같은 JNI 시험

28층200회 LoRA 병합 Q8 후보도 같은 NativeCandidateModelTest1개를 통과했다. 모델은 .models/extraction-lora-v4-all28-200-q8.gguf, SHA256은175c797f800eba7b78b3b9ad9a707291361cc7c9177d75d0a3504f265ff07e24, 크기는639,447,008바이트다. 위 재현 절차의 push 모델과 candidateSha256 인자를 이 값으로 교체하고 결과는 기존4B 파일을 덮어쓰지 않도록 새 경로에 보관한다. 전용 에뮬레이터는4GB/4코어로 실행했다.

41170 종료0, 원본 reports/android-all28-native-probe.json 및 .cache/all28-native-probe-instrumentation.log, 독립 schema/evidence/현재 앱 프롬프트·문법 대조 reports/android-all28-native-probe-verification.json. 로딩1,577ms·추론14,804ms·총16,490ms다. 합성 예제1건·에뮬레이터 JNI 호환성 증거이며 기본 모델 채택·실물 기기 성능·실제 카드사 정확도 증거가 아니다. .cache/verify-all28-native-probe.ts는 이번 로컬 독립 검증 기록이고 기존4B 전용 검증기의 고정 기대값을 수정하지 않았다. 시험 후 에뮬레이터를 종료했고 S24에는 설치하거나 모델을 교체하지 않았다.

## 합성20건 네이티브 진단 하네스 (2026-09-21)

NativeCandidateSuiteTest는 동일한 별도 캐시 모델/SHA/에뮬레이터 제한으로 기존 extraction/holdout20건을 순차 실행한다. 현재 앱의 사용자 메시지 접미사와 사례별 연도 제한 문법을 사용한다. 사례별180초 중단, 누적 결과 기록, 이전 결과 파일 존재 시 거절을 적용한다. 마지막 사례까지 실행한 completed는 정확도 통과가 아니다. verify-native-candidate-suite.ts가 모델/fixture/현재 소스 지문, 사례 순서, 출력 스키마·기대 필드·근거를 확인해 별도로 채점한다. 일부 fixture의 기대 필드에 없는 카테고리 등은 전체 정확도를 입증하지 않는다.

```sh
npx tsx experiments/native-probes/prepare-native-candidate-suite.ts .cache/all28-android-suite-fixture.json
JAVA_HOME='/Applications/Android Studio.app/Contents/jbr/Contents/Home' android/gradlew -p android :app:assembleDebugAndroidTest
# 위 설치·모델 push 절차를 동일하게 사용한다. fixture는 다음 경로로 보낸다.
adb -s emulator-5556 push .cache/all28-android-suite-fixture.json /data/local/tmp/speely-headless-fixture.json
adb -s emulator-5556 shell run-as app.speely.diary cp /data/local/tmp/speely-headless-fixture.json cache/candidate-suite-fixture.json
# 기존 결과가 있다면 먼저 별도 보존한 후 emulator cache의 해당 결과만 제거한다.
adb -s emulator-5556 shell am instrument -w -r -e speelyCaptureTest synthetic -e candidateSha256 175c797f800eba7b78b3b9ad9a707291361cc7c9177d75d0a3504f265ff07e24 -e class app.speely.diary.NativeCandidateSuiteTest app.speely.diary.test/androidx.test.runner.AndroidJUnitRunner
adb -s emulator-5556 exec-out run-as app.speely.diary cat cache/candidate-suite-result.json > reports/android-all28-native-suite.json
npx tsx experiments/native-probes/verify-native-candidate-suite.ts reports/android-all28-native-suite.json .cache/all28-android-suite-fixture.json .models/extraction-lora-v4-all28-200-q8.gguf reports/android-all28-native-suite-verification.json
```

재실행 시 로컬 fixture/보고서 경로를 새 이름으로 지정해 이전 증거를 보존한다. 타입 검사·Android 테스트 APK 빌드가 통과했고 fixture 덮어쓰기, 단일 사례 보고서 오용, 검증 결과 덮어쓰기 거절도 확인했다. 실제20건 실행19135는 시작했으나 이 체크포인트에서는 아직 미완료다. .cache/all28-native-suite-sequence.log에 상태가 기록되며 현재 S24/기본 모델은 변경하지 않았다.

20건 후속 결과:19135 실행 종료0, 독립 채점19/20. holdout-cafe의 가맹점 앞 공백 한 건만 엄격 비교에 실패했고 근거 오류는 없었다. 기본 앱의 trim으로 처리되는 형태이나 점수를 바꾸지 않았다. reports/android-all28-native-suite-verification.json이 근거이며 전체85,469ms/초기화1,681ms다. 원본이 실행 중이거나 누락·중복ID·만료·모델SHA 변조가 있는5개 파생 보고서 거절도 별도로 확인했다. 시험 후 에뮬레이터를 종료했다. 카테고리 전체 정확도·실물 기기·UI 저장 완료로 확대하지 않는다.
