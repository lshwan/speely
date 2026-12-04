---
description: "Android notification access for capturing card-payment notifications: how the app detects whether its notification listener is allowed, what the settings screen shows when access is off, bulk-notification limits, and delivery tests."
---

# Android 알림 접근 상태

> 옛 Android 평가 하네스 `eval-android-notification-storage.ts`, `eval-android-notification.ts`는 삭제했다. 이 문서의 재현 명령은 그 하네스가 마지막으로 있던 커밋 [`6ec1574`](https://github.com/lshwan/speely/tree/6ec15744d726d937fcaefb6b3b9ae2457f6ea567/scripts/device/android)를 체크아웃해 실행한다. 기록된 결과는 그대로다.

수집 설정과 실제 알림 접근 허용을 구분한다. 네이티브 `FinancialCapture.status()`는 이 앱의 `FinancialNotificationListener` 접근 허용 여부만 반환한다. 다른 앱의 접근 허용 목록을 JS나 서버로 전달하지 않는다.

API 27 이상은 `NotificationManager.isNotificationListenerAccessGranted(ComponentName)`을 사용한다. API 23~26은 AndroidX의 호환 구현에서 사용한 OS 설정에서 해당 컴포넌트를 직접 비교한다. null/빈 설정은 미허용이다. 현재 API 23~26 실동작은 별도 검증이 남아 있다. [Android 공식 API](https://developer.android.com/reference/android/app/NotificationManager#isNotificationListenerAccessGranted(android.content.ComponentName)), [AndroidX 호환 구현](https://android.googlesource.com/platform/frameworks/support/+/c86c04c3f52ef216ff67d87be1a3c64c2fab934d/core/core/src/main/java/androidx/core/app/NotificationManagerCompat.java)

화면은 허용 필요/허용됨과 미허용 시 조치 안내를 표시한다. 알림 접근 상태 확인 버튼은 OS 상태를 다시 읽으며 미저장 앱 선택을 바꾸지 않는다. 이미 허용된 상태에서 수집 설정을 저장할 때는 불필요하게 OS 설정 화면을 열지 않는다. 접근 허용은 실제 알림 전달·앱별 원문 품질이나 백그라운드 동작까지 보장하는 표시가 아니다.

재현 하네스: `npx tsx scripts/device/android/eval-android-notification.ts`. 전용 Android 35 에뮬레이터에 새 계정/API/APK를 준비한다. 미허용에서 설정 저장 → 실제 설정 앱 열림/돌아오기, OS 명령에 의한 허용·철회, 상태 갱신과 재실행 후 선택 보존을 확인한다. 최종 실행의 2개 흐름이 통과했다(`reports/android-notification-eval.json`, `.cache/checkpoint43-notification-final.log`). 새 프로세스 PID와 일치하는 WebView에 연결하는 `scripts/device/android/android-current-page.ts`를 사용한다. 이 하네스는 실제 설정 화면의 허용 스위치 조작, 은행 앱 알림 수집, 기기 LLM을 검증하지 않는다.


## 대량 알림의 저장 작업 제한 (체크포인트 46)

알림마다 스레드를 생성하던 경로를 1개 작업 스레드와 최대 64개 대기 작업으로 제한했다. 각 원문은 스케줄링 전에 12,000자, 알림 식별 키는 1,024자로 제한한다. 대기 한도 초과·과도한 입력·저장 실패는 기존 `captureError` 안내로 연결한다. 금융 관련 단어가 없는 알림과 묶음 요약은 저장 작업을 만들지 않는다. 실제 저장 직전에는 같은 `CaptureStore` 잠금 안에서 앱 선택 여부를 다시 읽고, 저장소가 현재 소유자/수집 활성 여부를 재검사한다. 앱 선택 해제나 계정 변경 전에 대기했던 작업이 이전 설정으로 저장되지 않도록 했다.

`CaptureWorkQueueTest`는 실행 중인 작업을 잠근 상태에서 대기 한도, 거절된 작업 미실행, 순서, 단일 실행을 결정적으로 확인한다. `npx tsx scripts/device/android/eval-android-notification-storage.ts`는 전용 `Speely_Test_API35`/`emulator-5556`에서 실제 Android Keystore·SharedPreferences를 사용한다. 실제 수집 콜백에 합성 알림을 직접 전달해 동일 알림 중복 방지, ID 재사용 시각 구분, 선택되지 않은 앱/묶음 요약 제외, 암호문 원문 부재, 대기 중 선택 해제·소유자 변경 반영, 과도한 원문/키 거절을 검증했다. 두 검증 모두 통과했으며 결과는 `reports/android-notification-storage-eval.json`과 Gradle `CaptureWorkQueueTest` XML에 기록했다.

콜백 직접 호출은 OS의 알림 전달, 실제 은행 앱 형식, 화면 조작, 실제 64개 알림 폭주를 Android에서 재현한 시험이 아니다. 이 메모리 작업 대기열은 영속적인 작업 스케줄러가 아니므로 저장 전에 OS가 프로세스를 종료하는 경우까지 유실 방지를 보장하지 않는다. 원문이 암호화 저장된 뒤의 대기함 정책(7일/500건)은 기존과 같다.


## OS 연결 상태와 실제 전달 시험 (체크포인트 47, 진행 중)

네이티브 상태 응답에 `notificationConnected`를 추가했다. 이 값은 OS의 `onListenerConnected`/`onListenerDisconnected`와 서비스 종료를 반영하며, 접근 허용 여부와 별개다. 설정 화면은 접근이 허용된 경우 연결됨/연결 대기 중을 표시한다. 기존 상태 확인 버튼이 두 값을 함께 다시 읽는다. 연결 상태는 알림 전달 경로의 상태이며, 모든 은행 형식의 인식 정확도를 보장하지 않는다.

`SPEELY_NOTIFICATION_SUITE=delivery npx tsx scripts/device/android/eval-android-notification-storage.ts`는 실제 NotificationManager로 합성 승인/부분취소와 일반 공지를 발행하고, OS 리스너 연결 뒤 금융 알림 두 개가 실제 암호화 대기함에 들어오는지 검증한다. 직접 콜백 시험과 별도의 `NotificationDeliveryTest`다. 알림 발행 권한은 debug manifest에만 추가했으며 release manifest의 권한을 늘리지 않았다. 이 시험도 실제 카드사 앱의 샘플 또는 사용자 설정 화면에서의 권한 허용을 증명하지 않는다. 결과 전까지 통과로 취급하지 않는다.


최종 OS 전달 계측 시험은 통과했다(`reports/android-notification-delivery-eval.json`, `.cache/checkpoint47-notification-delivery.log`). 별도의 실제 네이티브 화면 시험도 연결됨 표시·접근 철회 시 표시 제거·재실행 후 선택 유지까지 포함한 2개 흐름이 통과했다(`reports/android-notification-eval.json`, `.cache/checkpoint47-notification-ui-v3.log`). 첫 화면 시험은 System UI 응답 없음 대화상자로 가려 실패했고, 종료 후 덤프에서 이를 확인해 Wait로 복구했다. 두 번째는 설정에서 돌아오는 전환이 끝나기 전의 즉시 판정 때문에 실패했다. 설정에서 실제 앱으로 복귀한 상태를 최대 10초 기다리도록 하네스를 고친 뒤 최종 시험이 통과했다. 두 실패 보고서를 보존했다.

`processReleaseMainManifest`의 실제 병합 결과에는 POST_NOTIFICATIONS가 없음을 확인했다(`reports/android-release-permissions.json`). 배포용 서명 APK 생성/스토어 제출을 완료했다는 뜻은 아니다.


## 실제 휴대폰(S24) 기기 시험

`npm run test:device`의 `tests/device/capture.spec.ts`가 설치된 앱의 실제 수집 경로를 시험한다. 합성 카드 알림은 `adb shell cmd notification post`로 발행한다. 실제 NotificationManagerService가 알림을 게시하고 앱의 실제 리스너로 전달하므로, 사용자 휴대폰에 다른 앱을 설치하지 않으며 어떤 APK에도 시험용 코드를 넣지 않는다. 이 알림은 셸 패키지(`com.android.shell`) 이름으로 발행된다. 앱 선택 목록은 런처 앱만 보여 주므로 시험은 셸 패키지 하나만 네이티브 수집 설정으로 선택한다. 실제 카드 앱은 선택하지 않으므로 사용자의 실제 알림은 수집되지 않는다.

이 기기 시험이 확인하는 항목은 다음과 같다.
- 알림 접근 미허용 시 실제 설정 화면이 열리고, 허용·연결 상태가 표시된다.
- 공개 문구가 화면에 표시된다.
- 알림이 대기함 한 줄로 들어오고, Jev가 읽은 정확한 금액이 원장에 한 건 등록된다.
- 리스너 재연결 시 Android가 같은 알림을 다시 전달해도 대기함과 원장에 각각 한 건만 남는다. 등록 전과 등록 후 모두 확인한다.
- 이전 공개 버전(`AUTO_READ_DISCLOSURE` 불일치)으로 저장된 동의는 자동 읽기를 막는다. 이 상태는 `run-as`로 설정 파일의 버전만 바꿔 만든다.
- 접근을 철회하면 이후 알림이 수집되지 않는다.

시험이 끝나면 고정 장치가 기존 알림 접근과 문자 권한, 그리고 앱이 멈춘 상태에서 수집 설정 파일과 암호화된 수집 저장소 파일을 시험 전 상태로 되돌린다. 시작할 때 설치된 앱의 대기함에 내역이 있으면 시험을 거부한다. 중단된 이전 실행의 백업 파일(`*.device-suite.bak`)이 남아 있어도 거부한다. 이 백업이 사용자 원래 파일의 유일한 사본일 수 있으므로 손으로 되돌린 뒤 다시 실행한다.

합성 알림은 시험 뒤에도 알림 창에 남는다. 사용자 휴대폰의 다른 알림 리스너(예: 연결된 시계)에도 전달된다. 내용은 `시험카드 승인`과 합성 금액뿐이며, 알림 창에서 지우면 된다.

루팅하지 않은 휴대폰에서는 문자를 주입할 수 없다. `SMS_RECEIVED`는 통신 스택만 보낼 수 있는 보호된 브로드캐스트이고, 수신기도 `BROADCAST_SMS`를 요구한다. 그래서 문자 경로는 다음까지만 기기에서 시험한다.
- 실제 `RECEIVE_SMS` 권한 철회·허용이 화면 상태에 반영된다.
- 발신 번호 설정이 유지된다.
- 셸이 위조한 문자 전달을 Android가 거부한다.

`SmsSelectionTest`(에뮬레이터)는 수신기 아래 단계인 발신자 선택과 중복 방지만 시험한다. 수신기의 `onReceive`와 PDU 해석은 어느 시험도 다루지 않는다.
