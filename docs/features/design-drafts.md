---
description: "Device-only encrypted diary design drafts: explicit save, 7-day restore on the same device/account/ledger, separate from server saves."
---

# 기기에 보관하는 디자인 초안

> 옛 Android 평가 하네스 `eval-android-design-draft.ts`는 삭제했다. 이 문서의 재현 명령은 그 하네스가 마지막으로 있던 커밋 [`6ec1574`](https://github.com/lshwan/speely/tree/6ec15744d726d937fcaefb6b3b9ae2457f6ea567/scripts/device/android)를 체크아웃해 실행한다. 기록된 결과는 그대로다.

편집 화면의 `디자인 기기에 보관`은 현재 다이어리 문서와 해당 문서를 편집하기 시작한 서버 ID·버전을 저장한다. 서버 저장과 별도이며 자동 저장이 아니다. 같은 기기·계정·가계부에서 7일 안에 복원할 수 있다. 복원 전 현재 편집을 바꾼다는 확인을 받는다.

기존 암호화 초안 저장소를 재사용하되 DB `speely-design-drafts`와 AAD `speely-design-draft-v1`로 수동·가져오기 초안과 분리한다. 비추출 WebCrypto 키 또는 iOS 네이티브 Keychain 키, 계정/가계부 결합과 CAS revision, 암호화된 삭제 표식, 7일 만료를 유지한다. 문서 스키마를 검사하며 소스 원문이나 거래 목록을 추가로 복사하지 않는다. 디자인에는 사용자가 작성한 메모와 필터가 포함될 수 있어 개인정보가 없다고 간주하지 않는다. 동일 출처의 악성 스크립트나 잠금 해제된 기기를 보호하는 장치라는 의미는 아니다.

처음 생성하는 디자인도 기기 초안과 서버 저장에서 같은 ID를 사용한다. 복원한 문서는 보관 당시 버전으로 저장하므로 그 사이 다른 기기에서 저장했다면 기존 디자인 충돌 비교를 거친다. 서버에 같은 문서가 더 높은 버전으로 저장된 것을 확인하면 해당 기기 초안을 정리한다. 다른 창에서 초안을 변경했다면 CAS가 삭제를 거절하며 다시 확인할 수 있다.

초안 읽기 실패는 현재 편집과 서버 저장을 막지 않는다. 정상 초안의 직접 삭제와 다시 읽기는 제공한다. 암호문이 손상되어 읽을 수 없는 초안은 별도 확인 후 삭제할 수 있다. 삭제 시점에 다시 복호화를 시도해 정상 초안이면 거부하며, 이후 변경도 CAS로 보호한다. 현재 편집과 서버 디자인은 유지한다. 계정 정보나 버전 자체가 손상된 경우는 자동 복구하지 않는다. 로컬 보관 작업의 실패는 화면에 표시한다. 서버 저장 응답을 확인하지 못한 동안에는 기존 요청 재시도를 우선하며 디자인 초안 조작을 잠근다. 미전송 서버 요청 자체를 영구 보존하는 기능은 아니다.

PC/모바일 Chromium에서 새로고침 후 복원, 첫 서버 저장이 한 문서만 만드는지, 보관 후 다른 창의 변경과 충돌, 명시적 재저장과 초안 정리를 실제 API로 시험했다. 관련 명령:

```sh
npx playwright test tests/e2e/design-draft.spec.ts tests/e2e/design-conflict.spec.ts
```

네이티브 프로세스 재시작, 실기기, 콜드 오프라인 시작은 별도 검증이 필요하다.

iOS 후속검증(106): 실제테마/글꼴선택·앱프로세스재시작복원·서버저장·두번째재시작초안제거 XCTest/독립DB검증 통과. 네이티브응답의 객체키순서 차이로 초안정리가 누락되던 문제는 스키마정규화 비교로 수정했다. 키순서만다른 문서는 같게, 요소배열순서나 값이 다른문서는 다르게 판단한다. `npx tsx scripts/device/ios/ios-suite.ts --only design-draft`로 재현한다(전용 시뮬레이터·임시 서버·검증기까지 실행, 기록은 `reports/ios-suite/<실행>/design-draft/`). Android/실기기/콜드오프라인은 별도다.


Android 후속 검증(107): 전용 `Speely_Test_API36_16K` 에뮬레이터를 포트 5556으로 실행한 상태에서 다음 명령으로 재현한다.

```sh
SPEELY_ANDROID_AVD=Speely_Test_API36_16K npx tsx scripts/device/android/eval-android-design-draft.ts
```

실제 네이티브 WebView에서 명시적 보관, 두 번의 강제 종료·재실행, 복원된 복숭아 테마/손글씨 설정, 서버 저장 후 초안 정리를 통과했다. 독립 SQLite로 소유자와 문서 한 개/revision 1을 확인하고 빌드에 기록된 웹 소스가 현재 소스와 일치하는지 검사했다. 결과는 `reports/android-design-draft-eval.json`, 화면은 `reports/android-design-draft-restored.png`다. 합성 계정이며 모델 추론, 실기기, 콜드 오프라인 및 손상 초안 복구 UI는 이 시험에 포함하지 않는다.

디자인 초안 손상 복구(108): `npx playwright test tests/e2e/design-draft-repair.spec.ts tests/e2e/design-draft.spec.ts`로 PC·모바일 8개 통과. 손상 암호문 삭제/재보관, 삭제 취소, 삭제 직전 정상 초안 생성 시 삭제 거부, 현재 테마·글꼴 및 서버 문서 불변을 검증했다. 네이티브 손상 복구는 별도 검증이 필요하다.
