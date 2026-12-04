---
description: "Running and verifying the app on Android 16 with 16KB page size (dedicated API 36 AVD): reproduction steps and results."
---

# Android 16 / 16KB 실제 실행 검증

> 옛 Android 평가 하네스 `eval-android-auto-isolated.ts`, `eval-android-notification-storage.ts`는 삭제했다. 이 문서의 재현 명령은 그 하네스가 마지막으로 있던 커밋 [`6ec1574`](https://github.com/lshwan/speely/tree/6ec15744d726d937fcaefb6b3b9ae2457f6ea567/scripts/device/android)를 체크아웃해 실행한다. 기록된 결과는 그대로다.

API 36으로 컴파일했다는 사실과 Android 16에서 실행했다는 사실을 분리한다. 이 환경은 전용 AVD `Speely_Test_API36_16K`이며 공식 SDK 패키지 `system-images;android-36;google_apis_ps16k;arm64-v8a` revision 7을 사용한다. 실제 `ro.build.version.sdk=36`, `getconf PAGE_SIZE=16384`를 확인했다. 호스트는 macOS이며 가상 기기에 RAM 4096MB/CPU 4개를 배정했다. 실물 휴대폰의 최소 메모리나 성능 보장은 아니다.

공식 [Android 도구 배포 페이지](https://developer.android.com/studio)에서 Mac ARM 도구 15859902를 확인하고 다운로드 SHA-256 `835b62a26162b229b441d1f6d4680383815a270809eb33522c0d480fa5002c4e`를 검증했다. 명령행 도구는 SDK의 `cmdline-tools/15859902`에 설치했다. 작업 폴더에서 avdmanager를 바로 실행했을 때 SDK 이미지를 찾지 못한 실패는 `.cache/checkpoint57-avd-create.log`에 보존했다. 올바른 SDK 디렉터리 배치 후 생성은 통과했다. 도구의 devices.xml 관련 진단은 남았지만 AVD 생성 종료 코드는 0이었다.

이미지 메타데이터의 최소 emulator 35.4.9보다 기존 35.2.10이 낮아 SDK 도구로 emulator를 갱신했다. 설치 후 확인한 버전은 37.1.11이다. 기존 AVD를 삭제하거나 개인 휴대폰에 설치하지 않았다.

## 재현

현재 macOS 작업 환경의 프로젝트 루트에서 다음과 같이 실행한다. SDK 도구/이미지가 이미 설치돼 있고 AVD가 생성돼 있는 상태의 명령이다.

```sh
ANDROID_AVD_HOME="$PWD/.cache/android-avd" "$HOME/Library/Android/sdk/emulator/emulator" -avd Speely_Test_API36_16K -port 5556 -no-window -no-audio -no-snapshot -memory 4096 -cores 4
```

다른 터미널에서:

```sh
SPEELY_ANDROID_AVD=Speely_Test_API36_16K npx tsx scripts/device/android/eval-android-auto-isolated.ts
```

하네스는 첫 부팅 완료를 기다린 뒤 AVD 이름, OS, 메모리 페이지 크기를 검사한다. 실제 설치한 앱의 targetSdk도 `dumpsys package`로 확인한다. 별도 API/SQLite·새 시험 계정과 합성 SMS를 사용하며 실제 기기 모델 다운로드·추론·확인 등록·대기함 제거·로그아웃을 조작한다. DB와 설치 모델 해시는 독립적으로 대조한다. 대상 기기가 다르거나 페이지 크기가 맞지 않으면 기기에 시험 자료를 넣지 않는다. 이 대상 검사에 대한 단위 3개는 통과했다.

기존 Android 35 AVD는 환경 변수를 생략했을 때만 선택한다. 단순히 API 36이라는 이름을 붙여 환경 검증을 통과시키지 않는다. 실제 SDK/페이지 크기는 보고서 `device`에 기록하고, Android 35 과거 보고서를 Android 16 증거로 재명명하지 않는다.

계측 저장소 시험도 같은 환경 변수로 선택할 수 있다:

```sh
SPEELY_ANDROID_AVD=Speely_Test_API36_16K SPEELY_NOTIFICATION_SUITE=retry npx tsx scripts/device/android/eval-android-notification-storage.ts
```

이 계측 명령은 실제 모델 추론을 포함하지 않는다. 성공 범위와 남은 항목은 실제 실행 보고서를 확인한다. 합성 문자 한 흐름의 통과만으로 금융 앱 알림, SMS 권한 요청 UX, 모든 카드사, 모든 Android 16 기기, 공유·채팅 전체 회귀를 완료했다고 해석하지 않는다.

처음의 좁은 화면 시험은 설정 이동 단계에서 실패했다. 자동 수집 하네스가 넓은 화면의 `설정` 버튼만 찾았고, 실제 휴대폰 화면에는 `설정 열기` 버튼이 있었다. 실패 보고서 `reports/android-auto-isolated-checkpoint57-first-failure.json`과 실제 화면을 보존했다. 하네스가 두 기존 접근성 이름을 모두 사용하도록 수정했다. 이 실패를 Android 16 모델 추론 실패로 분류하지 않는다. 첫 실행은 모델 추론까지 진행하지 못했다.


## 이번 실행 결과

- 실제 문자 → 실제 기기 모델 → 확인 등록·대기함 정리·로그아웃 7개 흐름 통과. 확인 창 준비 2,054ms. 설치 APK targetSdk 36, OS SDK 36, 페이지 16,384바이트를 각각 확인했다.
- 읽기 전용 DB 대조에서 올바른 소유자의 sms 출처 거래 9,000원 한 건, 실제 설치 모델 639,446,688바이트와 기본 SHA 일치를 확인했다. 새 기기의 인증된 모델 다운로드 예약도 1회/같은 바이트였다. `reports/android-auto-isolated-eval.json`, `reports/android-api36-model-download.json`.
- OS가 발행한 합성 알림 → 실제 리스너 → Android Keystore/암호화 저장 계측 1개 통과(9.238초). `reports/android-notification-delivery-eval.json`.
- 재시도 예약 후 강제 종료/새 계측 프로세스에서 횟수·대기 경계·상한·과거 결과 거절 2단계 통과. 내부 시계를 제어하고 합성 저장 결과를 사용하며 실제 실패 모델 재추론은 아니다. `reports/android-capture-retry-eval.json`.

각 이전 Android 35 성공 보고서는 별도 파일로 보존했다. 시험 API와 전용 에뮬레이터는 종료했으며 PC 사용자 서버는 유지했다. 실제 금융 앱·실기기·권한 요청/철회 UI·다른 핵심 화면·완전한 백그라운드/오프라인 입력·배포 서명과 운영 환경은 여전히 남는다.
