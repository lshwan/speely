---
description: "Android RECEIVE_SMS permission handling: capture settings vs OS permission, the permission-status check in settings, and real-device denial behaviour."
---

# Android 문자 권한 검증

> 옛 Android 평가 하네스 `eval-android-permission.ts`는 삭제했다. 이 문서의 재현 명령은 그 하네스가 마지막으로 있던 커밋 [`6ec1574`](https://github.com/lshwan/speely/tree/6ec15744d726d937fcaefb6b3b9ae2457f6ea567/scripts/device/android)를 체크아웃해 실행한다. 기록된 결과는 그대로다.

수집 설정과 OS 권한은 별개다. 설정을 켰더라도 RECEIVE_SMS가 허용되지 않았다면 새 SMS를 받을 수 없다. 설정 화면은 네이티브 권한 상태를 표시하고, 수집을 원하지만 권한이 없으면 조치 안내를 제공한다. `문자 권한 상태 확인`은 OS 상태만 새로 읽으며 미저장 발신자/앱 선택을 초기화하지 않는다.

`npx tsx scripts/device/android/eval-android-permission.ts`는 전용 `emulator-5556`에 실제 APK와 새 테스트 API/계정을 준비한다. 기존 RECEIVE_SMS 권한과 사용자 선택 플래그를 초기화한 뒤 UI로 수집 설정을 저장한다. Android 권한 제어기의 실제 거절/허용 버튼을 접근성 트리로 찾아 누른다. 허용을 `pm grant`로 대신하지 않는다. 허용 후 합성 SMS를 OS 경로로 전달하고 선택 발신자의 내역이 대기함에 한 건 보이는지, 저장 파일에 원문 표식이 평문으로 남지 않는지 확인한다.

2026-09-09 거절/허용·합성 수집 2개 흐름은 통과했다(`reports/android-permission-before-revocation-eval.json`). 이후 OS 철회와 재실행 후 안내/기존 대기함 유지 검증을 추가한 최종 3개 흐름도 모두 통과했다(`reports/android-permission-eval.json`, `.cache/checkpoint42-permission-v3.log`). 최종 결과는 `reports/android-permission-eval.json`의 모든 결과를 확인한다. 철회는 시험 장치의 OS 권한을 명령으로 철회하며 설정 앱을 직접 조작한 증거와 구분한다.

현재 증거는 Android 35 전용 에뮬레이터 범위다. 처음 실행은 에뮬레이터 System UI 응답 없음 대화상자로 실패했고 실패를 보존했다. OS 대기 버튼 선택으로 시험 환경을 준비한 후 성공했다. 실기기·다른 Android 버전/제조사·알림 접근 권한 UX·백그라운드/재부팅·스토어 SMS 예외 승인까지 통과한 것은 아니다. 상세 제출 준비는 `store-submission.md`.

## 2026-09-12 SMS 저장 직전 선택 재검사

SMS 비동기 저장이 기다리는 동안 사용자가 발신자를 해제하면 저장 직전에 이를 재확인한다. 설정 변경과 같은 CaptureStore 잠금 안에서 검사/저장을 수행하고 기존 계정·수집 활성 상태 검사도 유지한다. 이전 계정의 저장 실패는 새 계정의 captureError를 바꾸지 않는다. 분할 SMS는 합치기 전12000자 한도를 검사해 과도한 원문 할당을 제한한다.

실제 Android35 에뮬레이터에서 SmsSelectionTest와 기존 CaptureOwnerTest2개가 통과했다(39849, `.cache/sms-selection-instrumentation.log`). 저장 잠금을 잡은 상태에서 발신자를 해제한 뒤 대기 작업을 풀어 저장0건을 확인했다. 재선택 후 정상/동일 문자2회 호출은1건이며 실제 암호문에 표식이 없었다. 계정 전환 후 이전 계정 저장/오류 표시는 새 계정에 영향을 주지 않았다. 이 테스트는 receiver의 저장 진입점을 직접 호출하며 실제 OS SMS 전달은 다음 UI 시험으로 구분한다.

기존 권한 화면/OS 합성 SMS 시험23040은 거절·허용/암호화 수집2개 통과 후 권한 철회와 재시작의 WebView 화면 확인에서 실패했다(`reports/android-permission-sms-selection.json`). 실패를 보존하고 실패 시 OS UI XML을 남기도록 하네스를 개선했다. 동작이나 대기 시간을 바꾸지 않은 재실행26266은3개 흐름 모두 통과했다(`reports/android-permission-sms-selection-diagnostic.json`). 첫 실패 원인은 확정하지 못했으므로 완전한 안정성 해결로 보고하지 않는다. 최신 `reports/android-permission.png`도 직접 확인했다.

Android 단위/앱/계기 테스트 빌드132작업 통과(51815), 타입 검사 통과(85682). 재현 명령은 `adb -s emulator-5556 shell am instrument -w -r -e speelyCaptureTest synthetic -e class app.speely.diary.SmsSelectionTest,app.speely.diary.CaptureOwnerTest app.speely.diary.test/androidx.test.runner.AndroidJUnitRunner` 및 `SPEELY_ANDROID_PERMISSION_REPORT=reports/android-permission-sms-selection-diagnostic.json npx tsx scripts/device/android/eval-android-permission.ts`. 설치된 앱/테스트 APK와 테스트 전용 에뮬레이터가 필요하며 실제 사용자 기기에서 실행하지 않는다.

앱 종료 중 LLM 추론, 실물 휴대폰/재부팅/제조사별 제약, 실제 카드사 문자 형식 검증은 여전히 남는다. 이번 변경은 저장 선택/계정 격리 수정이며 백그라운드 추론 완성이 아니다.

## 2026-09-23 S24 실제 SMS 권한 거절

연결된 S24(Android16)의 설치 베타에서 native FinancialCapture.status/sources를 읽었다. 수집/전경 자동 읽기/백그라운드 읽기가 모두 꺼져 있었고 선택 발신자0·앱0·설정 소유자 없음, 문자 권한prompt·알림 접근false였다. 미리보기는 기존60건을 유지했다. 단말 식별자와 사용자 금융 값은 보고서에 기록하지 않았다.

기존 페이지에서 native requestSmsPermission을 호출하고 실제 OS 접근성 계층의 `com.android.permissioncontroller:id/permission_deny_button`(허용 안함)을 확인한 뒤 터치했다. native callback과 후속status는 prompt-with-rationale, RECEIVE_SMS appops는ignore였다. 수집 설정은 계속 꺼져 있고 미리보기 원문/각 입력값을 요청 전후 비교해 완전히 같음을 확인했다. 첫 거절 이력은 OS에 남으므로 최초prompt 상태로 되돌렸다고 주장하지 않는다. 다음 사용 시 사용자가 권한을 허용할 수 있다.

실제 S24 OS 권한 거절→native callback 복귀 시험이며, CapturePanel의 설정 저장 버튼 전체 흐름·권한 허용·실제 SMS 수신/모델/원장 등록·재부팅 시험은 아니다. 원장은 수정하지 않았다. 임시 OS 화면 XML은 기기에서 제거하고 로컬 사본은600 권한으로 보관했다. 근거: `reports/s24-capture-readiness-20260923.json`, `reports/s24-sms-denial-20260923.json`. 최초 로컬 조사 스크립트는 TSX가 주입한 __name 때문에 권한 호출 전에 실패했으며 JS 식 평가로 수정한53976 실행은 종료0이다. 제품 코드 수정은 없었다.
