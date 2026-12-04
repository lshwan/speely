---
description: "How to run the Android diary design save-conflict verification on the dedicated emulator."
---

# Android 디자인 충돌 검증

> 옛 Android 평가 하네스 `eval-android-design-conflict.ts`는 삭제했다. 이 문서의 재현 명령은 그 하네스가 마지막으로 있던 커밋 [`6ec1574`](https://github.com/lshwan/speely/tree/6ec15744d726d937fcaefb6b3b9ae2457f6ea567/scripts/device/android)를 체크아웃해 실행한다. 기록된 결과는 그대로다.

전용 Speely_Test_API36_16K 에뮬레이터가 포트 5556에서 실행된 상태에서:

```sh
SPEELY_ANDROID_AVD=Speely_Test_API36_16K npx tsx scripts/device/android/eval-android-design-conflict.ts
```

앱의 최초 저장 후 별도 인증 API 세션으로 디자인을 바꾼다. 최신값 선택에서는 한 문서/revision 2를 확인한다. 다음 충돌의 미리보기 뒤 서버를 다시 바꾸고, 오래된 재저장이 최신 revision 4를 덮어쓰지 않는지 확인한 후 명시적으로 재저장해 revision 5를 만든다. 앱 재실행에서 초록 테마/손글씨와 독립 DB의 정확한 전체 문서·소유자/그룹·거래 0건을 확인한다.

결과: reports/android-design-conflict-eval.json, reports/checkpoint120-validation.json. 합성 계정의 실제 네이티브/서버 검증이며 모델 추론·실기기·iOS 검증이 아니다. 긴 영역 캡처의 반복 현상 때문에 뷰포트 크기 캡처를 사용한다.
