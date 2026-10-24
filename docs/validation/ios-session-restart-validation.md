---
description: "How to run the iOS simulator repeated app-restart session case of the iOS suite, and what its verifier checks."
---

# iOS 인증 반복 재시작 검증

전체 iOS 시험과 같이 `scripts/device/ios/ios-suite.ts`가 전용 시뮬레이터·사례별 임시 서버·실제 Jev(운영 키가 아닌 `TYPESAFE_API_KEY`)로 실행하고 사례의 검증기까지 실행한다. 기록은 `reports/ios-suite/<실행>/<사례>/`(report.json, server.log, verification.json, xcresult)에 남는다. 아래의 체크포인트별 보고서 경로는 이전 `eval-ios.ts` 실행 기록이다. 준비와 범위는 [ios-validation.md](ios-validation.md) 참고.

```sh
npx tsx scripts/device/ios/ios-suite.ts --only session-restart
```

전용 Speely_iOS_Suite에서 합성 계정과 7,300원 거래를 실제 UI로 만든다. 프로세스를 8회 종료·재실행하고 서버 금액이 다시 나타나는지 확인한다. App의 refresh는 거래/디자인/구성원/카테고리 조회를 Promise.all로 기다린 후 거래를 표시하므로 단순 빈 초기 화면으로 통과하지 않는다.

독립 verifier는 정확한 XCTest 노드, 테스트 Swift/웹 소스/native HTTP 구현/postinstall 패치 해시, 각 조회의 9회 이상 성공과 등록 POST 한 번, SQLite 거래 한 건·7,300원·소유권·세션 한 개를 확인한다. 체크포인트113은 39개 그룹 조회 전부200을 확인했다.

결과: reports/ios-session-restart-eval.json, reports/ios-session-restart-persistence.json. 모델 추론, 물리 기기, 고부하 또는 비밀번호 회전과 겹치는 모든 요청을 검증한 것은 아니다. 이전112의 비밀번호 변경/재로그인 검증은 당시 실행의 별도 증거다.
