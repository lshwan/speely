---
description: "Android capture inbox: acknowledging or clearing captured SMS/notification items is scoped to the capturing account under the CaptureStore lock; account-switch and late-stop isolation rules."
---

# Android 확인 대기함의 계정별 삭제

> 옛 Android 평가 하네스 `eval-android-auto-isolated.ts`, `eval-android-notification-storage.ts`, `verify-android-deletion.ts`는 삭제했다. 이 문서의 재현 명령은 그 하네스가 마지막으로 있던 커밋 [`6ec1574`](https://github.com/lshwan/speely/tree/6ec15744d726d937fcaefb6b3b9ae2457f6ea567/scripts/device/android)를 체크아웃해 실행한다. 기록된 결과는 그대로다.

수집된 원문과 추출 결과는 기기의 암호화 대기함에 보관한다. 서버에 거래를 등록한 후, 등록 요청을 시작한 계정 ID와 수집 항목 ID를 함께 네이티브 `acknowledge`에 전달한다. 네이티브 저장소는 현재 수집 계정과 요청 계정이 일치하는지 확인한 뒤 해당 항목만 제거한다. 같은 항목을 다시 확인 처리하는 것은 허용하지만 다른 계정이나 누락된 계정의 요청은 저장소를 변경하지 않는다.

명시적인 대기함 전체 삭제 브리지도 같은 계정 검사를 적용한다. 설정 변경 시 내부적으로 수행하는 대기함 초기화는 기존 동작을 유지한다. 검사와 삭제는 계정 전환이 사용하는 `CaptureStore.class` 잠금 안에서 수행하므로, 먼저 확인한 계정이 실제 삭제 시점에 바뀌는 틈을 만들지 않는다.

이전 구현은 확인 처리 시 항목 ID만 받고 전체 삭제 브리지에도 계정 인수가 없었다. UUID가 쉽게 추측된다는 주장이 아니라, 비동기 호출에서 요청 계정과 현재 저장소 계정을 명시적으로 결합하지 않았던 경로를 보완한 것이다. 이 검사는 서버 인증이나 같은 출처 악성 코드에 대한 독립적인 보안 경계를 대신하지 않는다.

## 재현

전용 Android 에뮬레이터 `Speely_Test_API35`를 `emulator-5556`으로 부팅한 상태에서:

```sh
SPEELY_NOTIFICATION_SUITE=owner npx tsx scripts/device/android/eval-android-notification-storage.ts
npx tsx scripts/device/android/eval-android-auto-isolated.ts
```

첫 명령은 실제 Android Keystore/암호화 SharedPreferences로 잘못된 계정·빈 계정·누락 계정의 항목/전체 삭제 거절, 거절 전후 암호문 동일성, 정상 계정의 반복 확인 처리, 저장소 잠금을 기다리는 요청과 계정 전환의 경합을 시험한다. `reports/android-capture-owner-eval.json`에서 1개 계측 시험 통과를 확인했다. 합성 기록을 쓰며 API·화면·모델 추론은 포함하지 않는다.

두 번째 명령은 별도 SQLite/API를 만들고 해당 주소로 Android 디버그 앱을 빌드한다. 실제 에뮬레이터 SMS, 실제 기기 내 모델, 확인 등록 UI, 등록 후 대기함 비움, DB 한 건 및 설치 모델 해시를 검사한다. 결과는 `reports/android-auto-isolated-eval.json`에 기록한다. 종료 시 시험 API를 닫으므로 이 APK는 사용자 베타 배포용이 아니다. 실제 카드사·실기기·앱이 꺼진 상태의 추론과 재시도를 입증하지 않는다.

2026-09-09 실행 결과: 실제 자동 수집 UI 6개 흐름과 별도 SQLite 대조가 통과했다. 문자 출처 9,000원 1건, 계정 일치, 등록 후 대기함 비움과 로그아웃을 확인했다. 설치된 기본 모델은 639,446,688바이트이며 SHA-256 `9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031`과 일치했다. OS 문자 권한은 시험 준비 명령으로 허용했으므로 이 실행을 권한 요청 UI 검증으로 세지 않는다.

네이티브 디버그 빌드는 `.cache/native-web`으로 출력한다. PC 로컬 서버가 사용하는 `dist`와 분리해 실행 중인 미리보기를 덮어쓰지 않는다. 자동 수집 하네스는 네이티브 빌드 전후 PC 진입 파일 해시를 대조한다.


## 2026-09-09 수집 설정 재활성화의 인증 확인

이전 체크포인트 c2bb872는 세션 무효화 감지·비파괴 수집 중지와 실제 네이티브 검증으로 진행됐다. 이번에는 설정 저장 직전에 서버의 현재 계정이 화면 계정과 같은지 확인한다. 인증 오류·통신 실패·계정 불일치 시 네이티브 configure를 호출하지 않는다. 확인을 기다리는 동안 화면이 해제되거나 계정이 바뀐 요청도 적용하지 않는다. 저장에는 연결이 필요하지만 별도 ‘새 알림 수집 즉시 중지’는 인증 호출 없이 기존 소유자 조건부 suspend를 사용하므로 연결 없이 중지할 수 있다. 보관 자료 삭제를 이 버튼에 연결하지 않았다.

전체 단위·서버152개/28파일, 타입·빌드 및 기존 PC/모바일 탈퇴 재시작6개 통과(reports/capture-settings-web-regression.json). 전용 Android SDK36/16KB 실제 설치 앱에서 격리 세션 취소 후 수집 재활성화 시도를 했다. 실제 인증 오류 안내, 네이티브 enabled:false 유지 및 암호화 대기함 바이트 동일을 확인했다. 즉시 중지 버튼 조작 후 꺼진 체크 상태, 재시작·재로그인·초안 복원·실제 탈퇴까지 이어3개 흐름 통과(실행 세션26672 종료0). reports/android-deletion-eval.json 및 독립 verify-android-deletion.ts 검증 통과.

계정 불일치·화면 해제 경쟁은 의존성을 주입한 단위 시험이며 실제 네이티브 계정 전환 경쟁 시험으로 세지 않는다. 즉시 중지는 실제 무효 세션 상태에서 조작했으나 네트워크를 물리적으로 끊은 시험은 아니다. 인증 확인 직후의 서버 세션 취소와 네이티브 적용 사이에는 원격 원자성이 없으며 이전 포그라운드 재확인 경로가 중지한다. 앱 종료 중 원격 삭제 감지·자료 정리, 실물 권한/백그라운드, 백업 재적용 등의 미완료 상태를 유지한다.


## 2026-09-09 API 연결 차단 상태의 Android 즉시 중지

전용 SDK36/16KB 에뮬레이터의 API 연결용 adb reverse 포트를 제거한 뒤 해당 포트가 없고 health 조회가 실패함을 확인했다. 수집이 켜져 있고 실제 합성 SMS가 암호화 대기함에 있는 상태에서 즉시 중지 버튼을 눌렀다. 네이티브 enabled:false 및 대기함 암호화 파일의 바이트 동일을 확인하고 실제 화면을 확인했다. 포트를 복원하고 인증을 거쳐 다시 켠 후 enabled:true와 대기함 동일을 확인했다. 이어 세션 취소·재활성화 거절·재로그인·초안 복원·탈퇴까지 통과했다.

실행 세션93049 종료0, reports/android-deletion-eval.json의4개 흐름과 독립 scripts/device/android/verify-android-deletion.ts 검증 통과. 화면 근거 reports/android-capture-offline-stop.png. 실제 모델 추론/실물 휴대폰/비행기 모드/앱 종료 후 중지 시험으로 세지 않는다. API에 도달할 수 없는 전용 에뮬레이터의 네이티브 동작을 검증했다. 타입 검사 통과, 시험 후 전용 에뮬레이터 종료. 제품 소스 변경 없이 네이티브 시험을 확장했으며 당시 실행 중인 전체 웹 회귀의 검사 대상 소스148개는 최종 대조에서 변경0개였다.


## 2026-09-09 Android 늦은 수집 중지의 계정 격리

진행 중인 전체 웹 회귀 세션31842의 대상 소스를 유지하면서 Android 저장소 계정 경계를 보강했다. 플러그인의 수집 중지 연산을 CaptureStore.suspendForOwner로 옮겨 실제 저장소 코드와 같은 잠금을 계측 시험에서 사용한다. 누락·빈 값·다른 소유자의 중지는 현재 설정을 변경하지 않고, 올바른 소유자의 중지만 enabled/autoRead를 끈다. 기존 암호화 큐는 보존하며 커밋 실패는 플러그인 오류로 전달한다.

실제 Android Keystore/SharedPreferences 계측 시험에 중지 검증을 추가했다. 저장소 잠금을 잡은 상태에서 이전 계정 중지 요청을 대기시킨 뒤 새 계정으로 전환하고 잠금을 풀었다. 새 계정의 수집/자동 읽기가 켜진 상태로 유지됨을 확인했다. 올바른 계정의 반복 중지와 새 enqueue 차단, 암호화 큐의 바이트 보존도 확인했다. 전용 SDK36/16KB 기기, 세션6803 종료0, CaptureOwnerTest1개 통과, reports/android-capture-owner-eval.json의 소스9개 해시가 현재 파일과 일치함을 독립 확인했다. 해시는 실행 후 수집한 값이며 실행 전후 해시 증거로 표현하지 않는다.

같은 네이티브 변경으로 실제 UI/서버 시험도 재실행했다. 연결 차단 상태의 중지, 재연결·인증 활성화, 세션 취소 후 재활성화 거절, 초안 복원·탈퇴 등4개 흐름 통과(세션89140 종료0, reports/android-deletion-eval.json), verify-android-deletion.ts 독립 DB 검증 통과. 전용 에뮬레이터 종료. 실물 계정 전환 UI/OS 잠금·앱 종료 중 원격 감지 검증은 아니다.

전체 웹 재실행은 reports/full-regression-1788958683554 접두어로 여전히 진행 중이다. 데스크톱 공유 카테고리는 요청 여유 대기53초를 포함해 통과했지만 전체 완료 결과로 세지 않는다. 최종 상태는 세션31842와 reports/full-regression-active.json으로 확인해야 한다.
