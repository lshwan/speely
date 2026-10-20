---
description: "Android emulator verification of the real server model: diary design generation, analysis chat, widget save, reconnect and logout."
---

# Android 실제 서버 모델 검증

> 이 기록의 경로와 재현 스크립트(서버 모델과 Android 채팅 하네스)는 제거되었다. 원문 읽기·열 제안·분류는 Jev가 맡고, 기기 모델은 다이어리 디자인 AI에만 쓴다. 아래는 당시 기록이며 현재 저장소에서 재실행할 수 없다.

2026-09-08, 전용 Android 35 에뮬레이터에서 실제 서버 Qwen3-4B 모델로 디자인 생성·분석 채팅·위젯 담기/저장·재접속·로그아웃을 검증했다. 결과는 `reports/android-chat-eval.json`이다. 합성 수동 소비 한 건을 사용했으며 카드사 추출 품질 시험과 구분한다.

## 재현

Node 24, Java 21, Android SDK, Android 앱 빌드 도구와 저장된 서버 GGUF가 필요하다. 현재 도구는 전용 `emulator-5556`, `app.speely.diary`를 대상으로 한다. 개인 기기에 실행하지 않는다. 에뮬레이터를 먼저 시작하고 아래 API를 별도 터미널에서 실행한다.

```sh
PORT=8791 SPEELY_DB=.cache/android-chat-20260908.sqlite SPEELY_SERVER_MODEL=.models/hf_unsloth_Qwen3-4B-Instruct-2507.Q4_K_M.gguf npx tsx server/index.ts
```

같은 프로젝트의 다른 터미널에서 디버그 API 주소를 넣어 동기화하고 APK를 만든다. `native-debug.ts`는 현재 Android/iOS를 모두 동기화하므로 iOS용 CocoaPods 도구도 필요하다. 다른 네이티브 빌드와 동시에 실행하지 않는다.

```sh
SPEELY_API_ORIGIN=http://127.0.0.1:8791 npx tsx scripts/build/native-debug.ts
cd android
./gradlew :app:assembleDebug
cd ..
adb -s emulator-5556 install -r android/app/build/outputs/apk/debug/app-debug.apk
adb -s emulator-5556 reverse tcp:8791 tcp:8791
adb -s emulator-5556 shell am start -n app.speely.diary/.MainActivity
npx tsx scripts/device/android/eval-android-chat.ts
```

시험은 로그인하지 않은 첫 화면에서 시작한다. 앞선 시험이 실패해 로그인 상태가 남았다면 앱의 설정에서 로그아웃한 뒤 다시 실행한다. 매번 새 합성 계정을 사용한다. DB 경로를 바꾸면 API와 검증 스크립트의 `SPEELY_DB`를 동일하게 지정해야 한다.

시험 종료 후 API 프로세스와 전용 에뮬레이터를 종료한다. 이 APK는 시험 서버가 실행되는 동안만 연결된다. 운영용 서명 베타나 공개 설치 파일이 아니다.

## 확인한 범위

- Android 네이티브 HTTP로 수동 카페 소비 5,500원을 실제 API에 등록.
- 실제 서버 모델이 기존 요소를 유지하면서 복숭아 테마를 생성.
- 실제 모델이 본인의 이번 달 카페 질문을 조회 조건으로 해석하고 서버가 5,500원을 계산.
- 답의 위젯을 다이어리에 담아 저장. WebView 재접속 후 테마·6개 요소와 DB의 상대 기간·소유자·카테고리·빈 가맹점 필터를 확인.
- 네이티브 로그아웃 후 가입 화면으로 돌아옴.

이 시험은 물리 기기, iOS 네이티브 채팅, 프로세스 강제 종료·오프라인 복구, 다양한 자연어 질문과 대화 맥락 보존, 실제 운영 호스트 성능을 입증하지 않는다.
