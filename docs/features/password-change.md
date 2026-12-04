---
description: "Password change flow: current-password check, 12–128 character rule, revoking other sessions and issuing a new session and CSRF token."
---

# 비밀번호 변경

> 옛 Android 평가 하네스 `eval-android-password.ts`는 삭제했다. 이 문서의 재현 명령은 그 하네스가 마지막으로 있던 커밋 [`6ec1574`](https://github.com/lshwan/speely/tree/6ec15744d726d937fcaefb6b3b9ae2457f6ea567/scripts/device/android)를 체크아웃해 실행한다. 기록된 결과는 그대로다.

설정에서 현재 비밀번호, 새 비밀번호, 새 비밀번호 확인을 입력한다. 기존 가입 규칙과 같은 12~128자를 적용한다. 변경 시 같은 계정의 모든 이전 로그인 세션을 삭제하고 요청한 기기에만 새로운 세션 쿠키와 CSRF 토큰을 발급한다. 거래·공유 멤버·기기 송신 대기함은 삭제하지 않는다.

`POST /api/auth/password`는 로그인·허용 Origin·CSRF·현재 비밀번호 확인을 요구한다. 사용자 ID는 본문에서 받지 않는다. 해시 계산 중 세션 종료나 다른 비밀번호 변경이 일어날 수 있으므로 SQLite 쓰기 트랜잭션 안에서 요청 세션과 기존 비밀번호 해시를 다시 확인한다. 비밀번호 갱신과 세션 교체는 원자적으로 처리한다. 로그인도 해시 검증 후 현재 저장된 해시를 재확인해 이전 비밀번호 검증이 뒤늦게 끝나 새 세션을 만드는 경합을 막는다.

응답을 확인할 수 없는 경우 변경을 자동 재전송하지 않는다. 화면은 비밀번호 입력을 비우고 `/me`를 다시 읽어 회전한 CSRF를 동기화한다. 세션 쿠키까지 받지 못한 경우에는 다시 로그인해야 할 수 있다. 단순 오입력은 비밀번호와 기존 세션을 유지한다. 네트워크가 끊기면 변경 완료 여부를 단정하지 않고 새 비밀번호 확인 안내를 표시한다.

검증:

- `tests/server/password.test.ts`: 현재 세션 교체·다른 세션 무효화·다른 계정 유지, 오입력/CSRF/본문 사용자 ID 차단, 동시 비밀번호 변경, 이전 비밀번호 로그인과 변경 경합, 해시 계산 중 로그아웃 후 세션 부활 차단. 실제 Fastify 처리와 SQLite/scrypt를 사용한다.
- `tests/e2e/core.spec.ts`의 password 사례: PC·모바일 각각 비밀번호 변경 및 확인 불일치, 다른 세션 종료, 새로운 CSRF로 카테고리 저장, 이전/새 비밀번호 로그인, 응답 본문 유실 후 재전송 없이 세션 회복. 4개 통과.

2026-09-09 기준 웹 UI와 API 검증에 더해 Android 35 에뮬레이터의 실제 비밀번호 변경·독립 세션 무효화·후속 쓰기·재실행·로그아웃·새 비밀번호 재로그인 2개 흐름도 통과했다(`reports/android-password-eval.json`). 비밀번호를 잊은 경우의 복구, 계정 삭제 및 백업 삭제 정책은 아직 남아 있다. 비밀번호 변경을 계정 복구/삭제 완료로 표시하지 않는다.


iOS 18.1 시뮬레이터의 비밀번호 변경·후속 쓰기·재실행·로그아웃·기존 비밀번호 거절·새 비밀번호 재로그인과 별도 DB 해시 검증이 통과했다. 시험 과정에서 재실행 시 이전 쿠키가 복구되는 실제 문제를 고쳤다. 상세 `ios-session-cookies.md`. 실기기/운영 HTTPS 검증은 별도다.

Android 재현: `npx tsx scripts/device/android/eval-android-password.ts` (전용 emulator-5556 필요). 합성 계정의 실제 앱/API/SQLite 검증이며 물리 기기 시험은 아니다.
