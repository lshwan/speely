# Android 문자 권한 검증

수집 설정과 OS 권한은 별개다. 설정을 켰더라도 RECEIVE_SMS가 허용되지 않았다면 새 SMS를 받을 수 없다. 설정 화면은 네이티브 권한 상태를 표시하고, 수집을 원하지만 권한이 없으면 조치 안내를 제공한다. `문자 권한 상태 확인`은 OS 상태만 새로 읽으며 미저장 발신자/앱 선택을 초기화하지 않는다.

`npx tsx scripts/eval-android-permission.ts`는 전용 `emulator-5556`에 실제 APK와 새 테스트 API/계정을 준비한다. 기존 RECEIVE_SMS 권한과 사용자 선택 플래그를 초기화한 뒤 UI로 수집 설정을 저장한다. Android 권한 제어기의 실제 거절/허용 버튼을 접근성 트리로 찾아 누른다. 허용을 `pm grant`로 대신하지 않는다. 허용 후 합성 SMS를 OS 경로로 전달하고 선택 발신자의 내역이 대기함에 한 건 보이는지, 저장 파일에 원문 표식이 평문으로 남지 않는지 확인한다.

2026-09-09 거절/허용·합성 수집 2개 흐름은 통과했다(`reports/android-permission-before-revocation-eval.json`). 이후 OS 철회와 재실행 후 안내/기존 대기함 유지 검증을 추가한 최종 3개 흐름도 모두 통과했다(`reports/android-permission-eval.json`, `.cache/checkpoint42-permission-v3.log`). 최종 결과는 `reports/android-permission-eval.json`의 모든 결과를 확인한다. 철회는 시험 장치의 OS 권한을 명령으로 철회하며 설정 앱을 직접 조작한 증거와 구분한다.

현재 증거는 Android 35 전용 에뮬레이터 범위다. 처음 실행은 에뮬레이터 System UI 응답 없음 대화상자로 실패했고 실패를 보존했다. OS 대기 버튼 선택으로 시험 환경을 준비한 후 성공했다. 실기기·다른 Android 버전/제조사·알림 접근 권한 UX·백그라운드/재부팅·스토어 SMS 예외 승인까지 통과한 것은 아니다. 상세 제출 준비는 `store-submission.md`.
