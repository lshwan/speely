---
description: "Encrypted manual-entry drafts: explicit save, resume and delete per account/ledger, revision checks, cleared after the transaction is saved."
---

# 수동 기록 초안

> 옛 Android 평가 하네스 `eval-android-draft.ts`는 삭제했다. 이 문서의 재현 명령은 그 하네스가 마지막으로 있던 커밋 [`6ec1574`](https://github.com/lshwan/speely/tree/6ec15744d726d937fcaefb6b3b9ae2457f6ea567/scripts/device/android)를 체크아웃해 실행한다. 기록된 결과는 그대로다.

직접 기록의 **작성 중인 기록 보관**을 누른 경우에만 입력한 수동 필드를 기기에 보관한다. 미완성 금액·날짜도 초안으로 저장할 수 있다. 같은 계정과 가계부에서 가져오기 → 직접 기록 → **보관한 초안 이어 쓰기**로 복원하고, **보관한 초안 삭제**로 제거한다. 초안을 이어서 거래로 저장하면 해당 초안도 제거한다. 다른 초안을 덮어쓰는 동시 요청은 revision 비교로 거부한다.

한 계정·가계부당 한 개이며 저장 시각으로부터 7일이 지나면 복원하지 않는다. 앱이 꺼져 있을 때 타이머 삭제를 보장하지 않으며, 다음 초안 조회 때 암호화된 빈 값으로 교체한다. 삭제 후에도 revision 표식을 유지해 오래된 창이 이전 초안을 되살리지 못하게 한다. 이 표식은 원문을 포함하지 않는다.

브라우저/Android WebView에서는 IndexedDB에 저장한 비추출 AES-256-GCM 키를 사용하고, iOS에서는 기존 NativeOutboxCrypto의 Keychain 키 경로를 사용한다. 새 초안 DB는 speely-manual-drafts다. 계정·가계부·revision·저장 시각을 인증 데이터에 묶는다. 금융 문자열은 암호문에만 저장한다. 동일 출처에서 실행되는 악성 코드/XSS 또는 잠금 해제된 사용자 기기를 방어한다는 의미는 아니다. iOS 18.1 시뮬레이터에서는 명시적 보관→앱 종료/실행→복원→거래 저장→다시 종료/실행 후 초안 제거까지 통과했다(체크포인트 69). Android 16/16KB 전용 에뮬레이터도 보관→강제 종료/재실행→복원→9,200원 등록→두 번째 재실행 후 거래 유지·초안 제거를 통과했다(체크포인트 70). 실기기는 아직 검증하지 않았다.

현재 붙여넣기·파일 원문과 LLM의 수정 중인 추출 결과는 이 영구 초안에 포함하지 않는다. 기존 같은 세션 메모리 보존과, 서버 제출을 시도한 요청의 암호화 송신 대기함은 별도 기능이다. 오프라인 상태의 최초 앱 시작·로그인 상태 복구는 아직 구현하지 않았다. 초안을 읽지 못하면 수동 기록 화면에서 오류와 초안 다시 확인 버튼을 표시한다. 기존 등록 대기함 조회와 분리돼 새 소비 등록은 계속 가능하며 초안 보관은 성공적으로 재조회하기 전까지 비활성화한다. 재조회는 현재 입력을 덮어쓰지 않는다. 영구 손상된 암호문 자체의 복구/제거 도구는 아직 남아 있다.

검증: npx playwright test tests/e2e/manual-draft.spec.ts. 실제 브라우저 IndexedDB/WebCrypto, 미완성 원문 보관→페이지 새로고침→명시적 복원→9,100원 실제 API 저장→재조회 시 초안 없음, DB 암호문 검색, 계정/가계부 분리·stale writer·삭제 후 재생성 거부·인증 메타데이터 변조 감지·7일 만료를 확인한다. 만료는 시험 내부 시계 제어이며 7일을 실제로 기다린 시험이 아니다. 브라우저 프로세스 종료나 네이티브 강제 종료의 초안 시험을 대체하지 않는다.

Android 재현: 전용 Speely_Test_API36_16K 에뮬레이터를 포트 5556에 실행한 뒤 `SPEELY_ANDROID_AVD=Speely_Test_API36_16K npx tsx scripts/device/android/eval-android-draft.ts`. 하네스는 AVD 이름·SDK·페이지 크기를 확인한 후 앱을 빌드/설치한다. 실제 WebView UI와 별도 SQLite 한 건을 검증하며 모델 추론은 수행하지 않는다. 결과는 reports/android-draft-eval.json에 기록한다.

최신 Android 회귀(76): SDK36/16KB, 412×915 CSS px에서 보관·두 번의 강제 종료/재실행·9,200원 한 건·초안 제거와 입력창 가로 넘침 검사가 통과했다. 앱 프로세스마다 해당 PID의 WebView 소켓으로 시험 연결을 새로 선택한다. reports/android-draft-checkpoint76-after.json. 이전 70 결과는 checkpoint70 이름으로 보존했다.
