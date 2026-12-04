---
description: "How to run the Android transaction edit-conflict verification on the dedicated emulator."
---

# Android 거래 충돌 검증

> 옛 Android 평가 하네스 `eval-android-transaction-conflict.ts`는 삭제했다. 이 문서의 재현 명령은 그 하네스가 마지막으로 있던 커밋 [`6ec1574`](https://github.com/lshwan/speely/tree/6ec15744d726d937fcaefb6b3b9ae2457f6ea567/scripts/device/android)를 체크아웃해 실행한다. 기록된 결과는 그대로다.

프로젝트 전용 `Speely_Test_API36_16K` 에뮬레이터를 포트 5556으로 실행한 뒤:

```sh
SPEELY_ANDROID_AVD=Speely_Test_API36_16K npx tsx scripts/device/android/eval-android-transaction-conflict.ts
```

하네스는 별도 API/SQLite를 시작하고 최신 네이티브 디버그 APK를 빌드·설치한다. 합성 계정을 앱 UI로 만들고 별도로 로그인한 API 세션에서 원격 변경을 수행한다. 실제 네이티브 HTTP 충돌 처리, 최신값 선택/요청값 재저장, 추가 원격 변경 차단, 다른 행 편집 보존, 환불 상속을 검증한다. 앱 강제 종료·재실행 후 44,000원 및 독립 SQLite의 12건·원거래 버전·소유권·환불 연결·합계를 대조한다.

결과: `reports/android-transaction-conflict-eval.json`, 체크포인트 `reports/checkpoint109-validation.json`. 네 개 화면 흐름과 재시작/DB 대조를 통과했다. 모델 추론, 두 물리 기기, iOS 및 전체 회귀 결과가 아니다. 충돌 패널이 현재 스크롤 밖에 있던 문제는 체크포인트 110에서 최초 표시 시 초점·화면 이동으로 수정했다. 버튼 조작 전에 초점과 제목 노출을 검사하는 Android 재검증을 통과했다. 결과는 `reports/android-transaction-conflict-checkpoint110.json`에 보존했다.
