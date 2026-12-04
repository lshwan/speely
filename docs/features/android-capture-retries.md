---
description: "Android automatic reading of captured items: encrypted retry counters, 5/15-minute backoff, three-attempt budget, and what blocks a retry (account switch, import open, app hidden)."
---

# Android 자동 읽기 재시도

> 옛 Android 평가 하네스 `eval-android-auto-isolated.ts`, `eval-android-notification-storage.ts`는 삭제했다. 이 문서의 재현 명령은 그 하네스가 마지막으로 있던 커밋 [`6ec1574`](https://github.com/lshwan/speely/tree/6ec15744d726d937fcaefb6b3b9ae2457f6ea567/scripts/device/android)를 체크아웃해 실행한다. 기록된 결과는 그대로다.

자동 읽기 설정을 켜고 앱을 보고 있을 때, 아직 추출 결과가 없는 수집 항목을 차례로 읽는다. 읽을 때는 가린 원문을 Speely 서버를 거쳐 Jev로 보낸다. 이 안내 문구로 저장한 동의(`AUTO_READ_DISCLOSURE`)가 있어야 하며, 기기 내 읽기 시절의 동의로는 자동 읽기가 시작되지 않는다. 원문은 기존의 7일/최대 500건 암호화 대기함에 그대로 남고, 자동 추론 결과만으로 서버 거래를 등록하거나 원문을 삭제하지 않는다.

Jev 읽기 요청 전 네이티브 저장소가 시도 횟수·다음 시도 시각·시도 식별자를 암호화하여 저장한다. 첫 시도 시작 5분 뒤, 두 번째 시도 시작 15분 뒤부터 다시 시도할 수 있다. 세 번째 시도를 예약하면 자동 재시도 예산을 소진한다. 사용자가 대기함에서 `읽고 확인`을 눌러 직접 읽는 경로는 계속 사용할 수 있다. 앱을 다시 열거나 수집 설정을 다시 저장해도 기존 항목의 횟수를 초기화하지 않는다.

시간은 실패 완료 시각이 아니라 시도 예약 시각부터 센다. 실행 중에는 앱 전체의 자동 읽기 잠금으로 다음 추론을 시작하지 않는다. 계정 전환·가져오기 창 열기·앱 숨김이 예약 직후 발생하면 추론을 시작하지 않고 예약 횟수는 유지한다. 앱 프로세스가 종료돼도 다음 시도 시각과 횟수는 남는다. 완전히 꺼진 앱에서는 읽지 않는다. 서버 세션이 없는 백그라운드 작업은 Jev에 접근할 수 없다.

네이티브 저장소는 현재 계정과 자동 읽기 설정을 다시 확인하며, 예약과 저장은 동일한 저장소 잠금을 사용한다. 완료 결과는 예약 때 발급한 시도 ID가 현재 항목의 시도와 일치할 때만 저장한다. 과거 시도의 늦은 결과는 새 시도를 덮어쓰지 못한다. 추출이 끝난 항목은 다시 자동 읽지 않으며, 실패한 첫 항목이 뒤의 새 항목을 계속 막지 않는다.

예산을 소진한 항목은 확인 대기함에 직접 다시 읽으라는 안내를 표시한다. 재시도 대기 항목은 시도 횟수와 다음 시각을 표시한다. 모델 오류의 상세 내용이나 원문을 서버에 전송해 재시도 상태를 관리하지 않는다.

## 검증 명령과 한계

```sh
npm run typecheck
npx vitest run tests/domain/capture-reader.test.ts
SPEELY_NOTIFICATION_SUITE=retry npx tsx scripts/device/android/eval-android-notification-storage.ts
npx tsx scripts/device/android/eval-android-auto-isolated.ts
```

Android 명령은 전용 `Speely_Test_API35` 에뮬레이터가 `emulator-5556`으로 부팅된 상태에서 실행한다. 계측 하네스는 별도 프로세스에서 `prepareRetry`, 강제 종료, `resumeRetry` 순으로 실행한다. 실제 Android Keystore와 암호화 저장소를 사용하되 긴 대기 시간의 경계는 내부 시계 인수를 제어한다. 저장 결과도 계측용 합성 값이다. 이 시험은 실패 후 실제 모델 재추론 성공이나 15분 실제 벽시계 대기를 입증하지 않는다. 실제 모델의 정상 경로는 별도 자동 수집 UI 하네스로 검사한다.

수집 자체의 OS 백그라운드 전달·재부팅, 앱을 닫은 동안의 자동 추론, 실기기 절전 모드와 배터리 측정은 남아 있다. 기기 시계를 뒤로 변경하면 다음 재시도가 늦어질 수 있다. 자동 재시도 횟수 상한은 시각과 별개로 적용한다.

2026-09-09: 관련 TypeScript 단위 4개와 Android 계측 두 단계(0.520초/1.376초)가 통과했다. 결과는 `reports/android-capture-retry-eval.json`에 보존했다. 실제 모델 정상 흐름 회귀 결과는 `reports/android-auto-isolated-eval.json`에서 별도로 확인한다.

정상 흐름 첫 회귀에서는 실제 추론과 암호화 결과 저장까지 통과했지만, 페이지 재실행 후 검토 입력란을 찾는 기본 5초 검사에서 실패했다. 종료 후 실제 화면에서 정확한 가맹점/금액을 확인했고, 실패 보고서 `reports/android-auto-isolated-checkpoint55-failure.json`과 후속 화면 `reports/android-auto-checkpoint55-failure.png`를 보존했다. 확인 창 준비 경과 시간을 기록하고 최대 30초까지 검사하도록 하네스를 보완했다. 지연의 제품 원인을 해결했다고 주장하지 않는다.

보완 후 실제 모델 정상 경로 회귀는 7개 흐름이 통과했다. 검토 창 준비는 이번 실행에서 3,860ms였다. 독립 DB 검사에서 9,000원 SMS 거래 한 건과 정확한 소유자를 확인했고 실제 설치 모델 SHA/크기가 기본 모델과 일치했다. 이 정상 경로 통과를 실제 모델 실패 후 5분/15분 대기 재시도 성공으로 확대 해석하지 않는다.
