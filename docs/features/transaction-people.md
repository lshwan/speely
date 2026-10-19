---
description: "Transaction people fields: ownerId (recorder), payerId (card owner) and consumerId (actual spender), refunds, queries and iOS verification."
---

# 기록자·카드 소유자·실제 소비자

- `ownerId`: 거래를 가져오거나 기록한 계정. 기존 수정 권한과 중복 키의 소유자이며 다른 사람으로 바꾸지 않는다.
- `payerId`: 사용자가 지정한 카드 소유자. 같은 가계부 멤버 또는 미확인이다.
- `consumerId`: 사용자가 지정한 실제 소비자. 같은 가계부 멤버 또는 미확인이다.

과거 거래의 빠진 사람 정보를 기록자로 추정해 채우지 않는다. SMS·알림·파일·붙여넣기 추출도 미확인으로 시작한다. 가져오기 화면에서 개별 지정 또는 전체 내역에 일괄 적용할 수 있다. 수동 기록은 화면에 표시된 본인 기본값을 바꿀 수 있다. 기기 모델이 사람 ID를 생성하지 않는다.

분류 확인과 함께 사람 정보를 저장하거나, 거래 화면의 ‘사람 정보 수정’에서 별도로 수정한다. 사람 정보만 저장할 때 분류를 자동 확정하지 않는다. 서버가 기록자의 수정 권한·멤버 범위·수정 번호를 확인한다. 소비자로 지정되었다는 이유로 수정 권한을 얻지는 않는다. 재수집으로 사람 정보 수정을 덮어쓰지 않는다.

## 환불과 조회

원 결제에 연결된 환불은 원 결제의 카드 소유자·소비자를 따른다. 조회 시 현재 원 결제 정보를 적용하므로 원 결제의 사람 정보를 수정해도 환불이 다른 사람에게 남아 순소비가 왜곡되지 않는다. 연결된 환불의 사람 정보는 원 결제에서 수정한다. 연결이 없는 환불은 독립적으로 지정할 수 있다.

다이어리 직접 편집에서는 ‘기록한 사람’, ‘조회할 카드 소유자’, ‘조회할 실제 소비자’를 각각 선택한다. 여러 조건은 동시에 적용한다. 조회 선택의 ‘전체’는 미확인만 조회한다는 뜻이 아니다. 미확인 거래는 특정 사람 기준 합계에 포함하지 않는다.

서버 모델의 조회 계획은 기록자(recorder), 카드 소유자(cardHolder), 실제 소비자(spender) 별칭을 구분한다. 저장/API 필드 이름은 ownerId/payerId/consumerId를 유지한다. ‘내가 쓴’ 요청은 실제 소비자 조건으로 해석하도록 지시한다. 모델이 금액을 계산하지 않고 기존 권한 검사와 정수 합계 코드로 집계한다. 특정 소비자/카드 소유자 조회에서 제외한 미확인 거래 수를 설명한다. 모델에 거래 목록을 제공하지 않는다.

기존 저장 화면의 ownerId 조건은 기록자 기준으로 유지한다. 과거 화면의 의미를 추측해 새 소비자 조건으로 옮기지 않는다. 사용자는 사람 정보를 지정하고 새 필터를 저장할 수 있다. 그룹에서 나간 과거 멤버의 상세 편집/선택 UX는 별도 점검이 필요하다.

## 검증 범위

- `npm test`: 기록자/소유자/소비자 분리, 타인·외부 멤버 수정 차단, 낡은 수정 번호, 재수집 시 수정 보존, 원 결제 사람 수정 후 환불 반영, 미확인 제외 및 모델에 원장 비전송. AI 서비스 단위 시험은 모델 대역을 사용한다.
- `npx playwright test tests/e2e/core.spec.ts --grep 'card holder'`: 실제 API/SQLite와 PC·모바일 브라우저에서 지정 → 수정 → 필터 → 저장/재접속 통과.
- `SPEELY_SERVER_MODEL=<actual GGUF> npx playwright test tests/e2e/server-model.spec.ts --project=desktop`: 실제 4B 모델로 본인·배우자 소비 구분 및 미확인 제외 시험 통과(2026-09-08, `.cache/server-people-eval-v2.log`). 첫 실행에서는 소비자와 기록자 조건을 동시에 붙이는 오류가 있었고, 기록자 별칭과 지시를 수정한 뒤 같은 검증을 다시 통과했다. 이 제한된 질문의 성공이 모든 자연어 표현의 정확도를 보장하지는 않는다.

추가 iOS DB 검증에서는 ‘내가 쓴 돈’에 카드 소유자 본인 조건도 붙이는 오류를 발견했다. 지시문을 보강한 실제 브라우저 재시험도 소비자 대신 카드 소유자 조건을 고르는 오류로 실패했다(`.cache/server-independent-people-eval.log`). 과거 시험 성공을 새 기준 성공으로 사용하지 않는다.

모델의 payer/consumer 필드를 cardHolder/spender로 바꾸고 6개 질문을 같은 합성 원장에 연속 평가하는 `experiments/server-model/eval-server-people.ts`를 추가했다. 내 소비·배우자 소비·내 카드·내가 기록한 내역·전체를 구분하고 금액뿐 아니라 세 사람 필터를 모두 비교한다. 질문/기대값과 AI 서비스 소스 해시를 남기며 사례마다 결과를 기록한다. 개발용 합성 평가이며 실제 UI나 독립 최종 품질 평가가 아니다. 실행: `SPEELY_SERVER_MODEL=<actual GGUF> npx tsx experiments/server-model/eval-server-people.ts`. 결과: `reports/server-people-eval.json`.

2026-09-08 이 개발용 실제 4B 평가는 6/6 통과했다. 본인 소비 7,500원·배우자 소비 9,000원·본인 카드 14,000원·본인 기록 17,500원·전체 19,500원을 구분했다. 실행별 지연은 약 40~56초로, 현재 개발 Mac의 관측값이며 운영 서버 성능으로 사용하지 않는다. 강화된 실제 브라우저 흐름도 통과했다(`.cache/server-independent-people-eval-v2.log`, 3.7분). 브라우저에서는 저장/재접속, 본인 카페·배우자 카페·본인 전체 소비·본인 카드 질문과 각 역할 필터를 검증했다. iOS 재시험은 `.cache/ios-consumer-server-eval-v3.log`에서 진행 중이다.

Android 35 에뮬레이터의 새 사람 지정 UI는 아래 범위에서 통과했다. iOS의 새 사람 지정 UI, 실기기와 광범위한 자연어 질문은 별도 검증이 남아 있다. 공통 패턴 기여 데이터에는 이 사람 ID들을 추가하지 않았다.

### Android 재현 하네스

`npx tsx scripts/device/android/eval-android-people.ts`는 전용 `emulator-5556`이 부팅된 상태에서 실행한다. Android SDK/JDK 경로는 현재 macOS 개발 환경을 사용한다. 별도 SQLite/API를 만들고 Android Debug 앱을 빌드·설치한 뒤 실제 WebView를 조작한다. API·ADB 연결은 종료 시 정리하며 에뮬레이터 자체는 호출자가 종료한다. 설치된 앱은 임시 시험 서버를 가리키므로 이 APK는 배포용 베타가 아니다.

시나리오: 합성 배우자 멤버 준비 → A 기록·A 카드·B 소비 9,000원 → 연결 환불 1,000원 → B 기준 8,000원 저장 → 원 결제 소비자를 A로 수정 → B는 0원, A는 8,000원 → 앱 강제 종료/재실행 후 저장 필터·합계와 DB 확인. 실제 모델 추론과 실기기 시험은 포함하지 않는다.

첫 실행은 편집 상태가 유지되는 화면에서 존재하지 않는 ‘다이어리 꾸미기’ 버튼을 다시 찾는 시험 코드 오류로 실패했다. 중간 Android System UI 응답 없음 창에서 수동 Wait 조작도 있었으므로 무인 통과로 기록하지 않는다(`reports/android-people-first-failure.json`). 수정 후 재실행 결과를 별도로 기록한다.

수정 후 재실행은 수동 UI 개입 없이 네 단계 모두 통과했다(`reports/android-people-eval.json`, `.cache/android-people-eval-v2.log`, 2026-09-08). 실제 화면 캡처 `reports/android-people-screen.png`에서 재실행 후 8,000원·2건을 확인했다. WebView의 fullPage 캡처는 화면을 반복해 붙이는 문제가 보여 시각 검증 근거로 사용하지 않고, 다음 실행부터 viewport 캡처를 사용하도록 도구를 수정했다. 상태 표시줄의 흰 아이콘 대비는 추가 개선이 필요하다.


## 2026-09-08 실제 iOS 역할 조회 재검증

`reports/ios-server-eval.json`의 XCTest와 별도 `reports/ios-server-persistence.json` DB 검증이 모두 통과했다. 실제 4B 모델이 본인 소비를 소비자 필터로 저장하고 기록자·카드 소유자는 제한하지 않는지, 6개 위젯/복숭아 테마/6,500원/로그아웃 세션 삭제를 확인했다. `.cache/ios-consumer-server-eval-v3.log`, `.cache/ios-1788876681878.xcresult`. 전용 시뮬레이터는 종료했다. 이 결과는 공통 카테고리 추가 전 빌드이며 실제 두 휴대폰 또는 공통 카테고리 검증으로 확대하지 않는다.


## iOS 사람 지정 UI 하네스 (체크포인트 50)

`SPEELY_IOS_SUITE=people SPEELY_RUBY=/Users/iseunghwan/.rbenv/shims/ruby npx tsx scripts/device/ios/eval-ios.ts`는 전용 iOS 18.1 시뮬레이터에서 실행한다. 두 합성 계정과 배우자 멤버십은 격리 서버의 실제 회원가입·초대·참여 API로 준비한다. 결제·환불·사람 수정·대시보드 저장은 XCTest가 실제 앱 UI에서 입력한다. 이 준비 방식은 초대 UI, 실기기 또는 모델 추론의 검증이 아니다.

시나리오는 본인 카드/배우자 소비 9,000원, 배우자 카드/본인 소비 6,000원, 첫 결제에 연결한 1,000원 환불이다. 배우자 소비 조회를 저장하고 재실행하면 8,000원이어야 한다. 첫 구매 소비자를 본인으로 수정하면 연결 환불도 함께 이동하여 배우자 0원·본인 14,000원이 되어야 한다. 마지막에는 소비자 전체/카드 소유자 본인으로 저장한 뒤 재실행해 8,000원을 확인한다. `npx tsx scripts/device/ios/verify-ios-people.ts`는 현재 XCTest의 메서드/소스 SHA/통과 결과와 별도 읽기 전용 SQLite의 3건·사람 역할·연결 환불·저장 조회를 대조한다.

첫 실행은 설명 글자와 선택 상자에 같은 접근성 이름이 있는 것을 구분하지 못한 테스트 선택자 오류로 실패했다. 실제 DB에는 두 구매의 사람 정보가 정확했다(`reports/ios-people-checkpoint50-label-selection-failure.json`). 실제 선택 상자 Other 요소를 사용하고 선택값 반영까지 기다리도록 수정했다. 두 번째 실행에서는 배우자 소비 8,000원의 재실행까지 통과한 뒤 사람 정보 저장 버튼이 하단 메뉴 뒤에 있어 누르지 못했다(`reports/ios-people-checkpoint50-save-hittability-failure.json`). 당시 접근성 트리에서 메뉴 y=747, 저장 버튼 y=763/높이 18을 확인했다. 종료 후 홈 화면 캡처를 앱 실패 화면으로 사용하지 않는다.

제품에는 거래별 수정 접근성 이름과 44px 이상 선택/저장 터치 영역을 추가했다. 시험은 버튼이 가려져 있으면 최대 세 번의 실제 스와이프로 스크롤한 뒤 누를 수 있는지 검사한다. PC/모바일 웹의 기존 사람 흐름 두 시험은 통과했다(`.cache/checkpoint50-web-people.log`). iOS 최종 재검증 결과는 종료 후 추가한다.


세 번째 실행에서는 소비자 선택 상자도 하단 메뉴 뒤에 위치해 실패했다(`reports/ios-people-checkpoint50-select-hittability-failure.json`). 모바일에서 수정 영역을 열면 중앙으로 스크롤하도록 제품을 수정하고, 시험 선택 상자에도 필요한 경우 제한된 실제 스와이프를 적용했다. 네 번째 실행은 XCTest 1개/153.658초로 끝까지 통과했으며 로그에는 보완 스와이프 실행이 없었다(`reports/ios-people-eval.json`, `.cache/checkpoint50-ios-people-v4.log`). PC/모바일 웹 두 흐름도 최종 변경 후 다시 통과했다(`.cache/checkpoint50-web-people-v2.log`).

독립 DB 검사 첫 실행은 환불 입력의 과거 소비자 값 자체가 갱신되어야 한다고 잘못 가정해 실패했다(`reports/ios-people-checkpoint50-snapshot-verifier-failure.json`). 본 문서의 기존 명세는 조회 시 현재 원 결제 정보를 적용하는 방식이다. 검사기를 제품 디코더 호출 없이 SQLite의 같은 소유자/가계부 원 결제 JOIN으로 계산하도록 정정했다. 제품 저장/조회 의미는 바꾸지 않았다. 최종 `reports/ios-people-persistence.json`은 3건, 전체 14,000원, 본인 카드 8,000원, 배우자 카드 6,000원, 수정 후 배우자 소비 0원과 저장된 카드 소유자 조건을 확인했다. 최종 재실행 화면은 `reports/ios-people-restored.png`다. 실제 두 휴대폰·은행 입력·모델 추론 또는 배포 환경 검증으로 확대하지 않는다. 전용 시뮬레이터는 종료했다.
