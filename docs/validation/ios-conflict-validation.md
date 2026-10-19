---
description: "How to run the iOS simulator transaction conflict verification (eval-ios conflict suite plus verifier)."
---

# iOS 거래 충돌 검증

```sh
SPEELY_IOS_SUITE=conflict npx tsx scripts/device/ios/eval-ios.ts
npx tsx scripts/device/ios/verify-ios-conflict.ts
```

전용 Speely_Test_iOS18 시뮬레이터와 별도 DB/API를 사용한다. 합성 계정·세 거래를 실제 API로 준비하고, 테스트 전용 프록시가 앱의 분류 저장 직전에 별도 인증 세션의 실제 API로 원격 변경을 두 번 수행한다. 원 API 응답을 변경하지 않는다.

XCTest는 쇼핑 분류 수정, 첫 충돌, 재저장 중 두 번째 충돌, 명시적 재저장과 다른 거래의 교통 편집 보존, 앱 강제 종료/재실행 후 11,000원을 검사한다. 독립 검증은 현재 Swift/웹 소스, 정확한 XCTest 노드, 409/409/200 및 SQLite 3건·원거래 revision 4/쇼핑·소유권·환불 연결·합계를 확인한다. 미저장 교통 편집은 화면에서만 보존되며 서버에 저장됐다고 주장하지 않는다.

보고서: reports/ios-conflict-eval.json, reports/ios-conflict-persistence.json, reports/checkpoint111-validation.json. 초기 자동화 선택자 실패 보고서도 보관한다. 합성 입력이며 기기 모델 추론/물리 기기 검증이 아니다. iOS 최신값 선택 및 사람 정보/디자인 충돌 분기, 상단 오류 배너의 상태 표시줄 겹침은 후속 작업이다.

체크포인트 112에서 상태 표시줄 겹침을 수정하고 같은 XCTest와 독립 검증을 통과했다. 첫 재실행 중 발견한 native 병렬 쿠키 조회 경쟁 구간도 요청 헤더 고정으로 수정했으며 비밀번호 변경/재로그인 회귀를 추가로 통과했다. 결과·실패 기록·패치 해시는 reports/checkpoint112-validation.json 참고.


최신값 선택 분기는 체크포인트117에서 별도로 검증했다.

```sh
SPEELY_IOS_SUITE=conflict-latest npx tsx scripts/device/ios/eval-ios.ts
npx tsx scripts/device/ios/verify-ios-conflict-latest.ts
```

앱 분류 저장의409 한 번 이후 최신값 선택은 추가 mutation을 보내지 않았고, 서버revision2/카페/원격소비자가 유지됐다. 다른행 미저장교통편집은 화면에서 유지되고 재실행합계11,000원 및 독립DB3건을 확인했다. 이 경로의 보고서는 reports/ios-conflict-latest-eval.json과 reports/ios-conflict-latest-persistence.json이며, 기존 재저장 보고서와 구분한다.


사람 정보 PUT의 명시적 재저장은 체크포인트118에서 통과했다.

```sh
SPEELY_IOS_SUITE=people-conflict npx tsx scripts/device/ios/eval-ios.ts
npx tsx scripts/device/ios/verify-ios-people-conflict.ts
```

두 원격수정 후 실제상태409/409/200, 최종원거래카드소유자현재계정/소비자null·분류카페·revision4, 다른행미저장편집과앱재시작11,000원을확인했다. 독립DB는원거래값과환불원결제연결을검사한다. 보고서는 reports/ios-people-conflict-eval.json과 reports/ios-people-conflict-persistence.json이다.


사람 정보의 서버 최신값 선택은 체크포인트 119에서 별도로 통과했다.

```sh
SPEELY_IOS_SUITE=people-conflict-latest npx tsx scripts/device/ios/eval-ios.ts
npx tsx scripts/device/ios/verify-ios-people-conflict-latest.ts
```

앱 PUT의 409 한 번 뒤 추가 쓰기 없이 서버 revision 2, 카드 소유자 null, 원격 세션이 지정한 소비자 값을 유지했다. 다른 행의 미저장 교통 편집 및 앱 재시작 11,000원도 확인했다. 보고서는 reports/ios-people-conflict-latest-eval.json과 reports/ios-people-conflict-latest-persistence.json이다.


디자인 충돌의 현재 편집 재저장은 체크포인트 121에서 통과했다.

```sh
SPEELY_IOS_SUITE=design-conflict npx tsx scripts/device/ios/eval-ios.ts
npx tsx scripts/device/ios/verify-ios-design-conflict.ts
```

별도 인증 세션의 두 원격 변경을 실제 API로 적용한다. 앱에서 두 미리보기를 각각 열어 확인한 뒤 재저장하여 HTTP 409/409/200, 디자인 한 개·revision 4·초록 테마/손글씨 및 재시작 유지와 독립 DB 전체 문서 일치를 검증한다. 최초 실패는 재충돌 후 닫힌 미리보기의 내부 문구를 기다린 테스트 조작 문제였고, 실패 증거는 reports/ios-design-conflict-before121.json에 보존했다. 최종 보고서는 reports/ios-design-conflict-eval.json과 reports/ios-design-conflict-persistence.json이다. 이 시험은 최신값 채택 분기나 실기기 검증을 포함하지 않는다.


디자인 충돌의 서버 최신값 선택은 별도 명령으로 검증한다.

```sh
SPEELY_IOS_SUITE=design-conflict-latest npx tsx scripts/device/ios/eval-ios.ts
npx tsx scripts/device/ios/verify-ios-design-conflict-latest.ts
```

실제 API에서 복숭아 테마로 변경한 뒤 앱의 이전 버전 저장에 409를 반환한다. 앱에서 최신 디자인 미리보기를 열고 최신값 사용을 선택하며, 재실행 후 복숭아 테마·기본 글꼴을 확인한다. verifier는 추가 쓰기가 없었는지(앱 변경 요청 상태 [409] 한 번), 전체 문서 값과 revision 2, 소유자·그룹·문서 한 개·거래 0건을 검사한다. 실행 결과는 reports/ios-design-conflict-latest-eval.json과 reports/ios-design-conflict-latest-persistence.json을 따른다. 테스트 파일을 실행 중 수정하면 소스 해시 검증이 실패하며, 보고서를 고쳐 맞추지 않고 동일 소스로 다시 실행한다.
