---
description: "Shared ledger categories: members create, rename and archive subcategories under fixed base categories, 40-category limit, revision conflicts."
---

# 함께 쓰는 카테고리

> 옛 Android 평가 하네스 `eval-android-categories.ts`는 삭제했다. 이 문서의 재현 명령은 그 하네스가 마지막으로 있던 커밋 [`6ec1574`](https://github.com/lshwan/speely/tree/6ec15744d726d937fcaefb6b3b9ae2457f6ea567/scripts/device/android)를 체크아웃해 실행한다. 기록된 결과는 그대로다.

가계부 설정에서 모든 현재 멤버가 공통 카테고리를 만들고 이름을 바꾸거나 보관할 수 있다. 예: 기본 분류 `식비` 안에 `아이 간식`, `주말 외식`. 기본 분류는 생성 후 고정하며 이름 변경은 같은 UUID의 표시 이름만 갱신한다. 총 40개(보관 포함) 한도다. 서로 다른 변경이 겹치면 revision으로 충돌을 알리고 최신 목록을 읽는다.

수동 입력, 추출 결과 확인, 거래 분류 수정, 개인 분류 규칙, 다이어리 조회 조건에 연결했다. Jev는 기본 분류만 제안하고 공통 카테고리는 사용자가 지정하거나 개인 규칙이 적용한다. 명시적으로 확정한 분류는 규칙이 덮어쓰지 않는다. 같은 기본 분류라도 서로 다른 공통 카테고리를 지정하는 규칙이 겹치면 자동 확정하지 않는다.

보관하면 새 거래 선택과 규칙 적용을 중지한다. 과거 거래·저장된 조회·환불 연결은 유지하며 과거 조회 조건에서는 보관한 카테고리도 고를 수 있다. 연결 환불은 원 결제의 현재 기본/공통 분류를 따른다. 원본 재전송은 사용자가 수정한 분류를 되돌리지 않는다. 공통 패턴 데이터에는 사용자 지정 이름이나 ID를 넣지 않고 기존 기본 분류만 사용한다.

기기 디자인 AI에는 현재 가계부의 카테고리 이름·기본 분류·임시 별칭을 제공하고 생성 문법도 이 별칭으로 제한한다. 계획의 별칭은 기기에서 실제 ID로 바꾸고 서버는 저장 시 대시보드 스키마로 다시 검증하며, 존재하지 않는 별칭이나 외부 가계부 ID는 거절한다. 표시 이름은 지시문으로 취급하지 않는다. 자연어 정확성은 스키마/권한 검사와 별개이므로 실제 모델 평가가 필요하다.

검증 경로:

- `tests/server/group-categories.test.ts`: 공유 권한, 수정 충돌, 보관/복구, 원본 재전송, 환불, 규칙 충돌, 외부 ID로 배치 변경 차단, 패턴 데이터 최소화, 모델 별칭(대역).
- `tests/server/api.test.ts`: 실제 HTTP 처리 계층의 CSRF, 그룹 경계, 엄격한 입력과 수정 충돌.
- `tests/e2e/core.spec.ts`의 `shared categories`: 두 계정으로 생성·가입·입력·이름 변경·조회 저장·보관·재접속 후 합계 보존. PC/모바일 Chromium 통과. 초기 시험의 선택 상자 locator 실패는 역할 기반 선택으로 고쳤다.
- 서버 모델 평가 스크립트는 서버 모델 경로와 함께 제거되었다. 기기 모델 디자인은 `SPEELY_REAL_MODEL=1 TYPESAFE_API_KEY=… npx playwright test tests/e2e/server-model.spec.ts`로 확인한다(합성 입력).

Android 35 전용 에뮬레이터에서 새 공통 카테고리 UI와 실제 API/SQLite를 연결한 생성·수정·보관·거래 지정·저장·앱 재실행 시험 3개 흐름이 통과했다(`reports/android-categories-eval.json`). 두 번째 멤버는 합성 DB로 만들었으며 실제 두 휴대폰 공유 시험은 아니다. iOS 18.1 전용 시뮬레이터에서도 생성·이름 변경·거래 선택·보관된 카테고리 조회 저장·앱 재실행 XCTest와 별도 SQLite 검증을 통과했다(`reports/ios-categories-eval.json`, `reports/ios-categories-persistence.json`). 실기기·실제 두 휴대폰 검증은 남아 있다.


제거된 서버 4B 모델의 진행 기록: 첫 평가 3/5, 지시문 보완 후 두 번째 평가 1/5였다. 이후 현재 가계부 별칭 enum과 작업별 위젯 생성 문법을 적용한 세 번째 평가는 5/5 통과했다(`reports/server-categories-eval-v3.json`). 합성 개발 사례의 실제 4B 모델/API 서비스/SQLite 증거이며 브라우저·네이티브 자연어 조작이나 보지 않은 질문의 품질 보장은 아니다. 현재 소스 해시 일치와 completed를 확인했다. 이 Mac의 요청별 지연은 약 45~70초였다. Android 하네스 `scripts/device/android/eval-android-categories.ts`의 두 번째 실행은 통과했다. 첫 실행에는 시스템 UI 응답 없음 창과 로딩 전 잘못된 설정 버튼 선택 문제가 있었다. Wait 조작 후 설정 선택을 수정했고 재시험 실행 자체는 추가 수동 개입 없이 통과했다. 첫 실패는 `reports/android-categories-first-failure.json`에 보존한다.
