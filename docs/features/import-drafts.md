---
description: "Encrypted file/paste import drafts per account and ledger: what is stored (raw text, edited rows, dedupe keys), explicit save only, resume after reload."
---

# 파일·붙여넣기 초안

`원문과 확인 내역 보관`을 누르면 현재 계정·가계부별로 한 초안을 이 기기에 암호화해 보관한다. 원문, 파일/붙여넣기 출처, 추출 근거, 사용자가 수정한 거래 필드·사람·카테고리·환불 연결·클라이언트 ID·중복 방지 키를 포함한다. 실제 파일 핸들이나 카드사 로그인 정보는 저장하지 않는다. 원문 없이 거래가 생성된 것처럼 복원하지 않는다.

자동 보관은 하지 않는다. 새로고침 후 `가져오기 초안 이어 쓰기`를 눌러야 내용을 화면에 불러온다. 원문만 보관한 경우에는 이후 다시 읽어야 한다. 모델 결과를 보관한 경우 수정값을 그대로 불러오고 다시 검토할 수 있다. 원문을 새로 입력하거나 파일을 바꾸면 이전 확인 내역은 초기화된다.

수동 초안과 별도의 IndexedDB `speely-import-drafts`를 사용한다. 공통 암호화 모듈은 브라우저/Android WebCrypto AES-GCM 비추출 키와 iOS의 기존 Keychain 브리지를 사용한다. 계정·가계부·revision·시각을 AAD로 결합한다. 수동 초안은 기존 데이터베이스·AAD를 그대로 유지한다. 같은 revision에 대한 원자적 비교로 다른 창의 변경을 덮어쓰지 않는다. 삭제는 암호화된 null과 증가된 revision을 남겨 오래된 쓰기의 복원을 막는다.

7일 후에는 불러오지 않으며 다음 읽기에서 null로 바꾼다. OS가 정확히 7일에 실행해 지우는 방식이나 기기 저장장치의 포렌식 삭제 보장은 아니다. 계정·그룹 정보, 저장 시각, revision 등 외부 메타데이터는 암호문 밖에 있다. 동일 출처의 악성 코드나 잠금 해제된 기기에서의 공격을 해결하는 기능은 아니다.

등록 성공 시 원문 기반 sourceKey가 보관 초안과 일치하면 초안을 정리한다. 정리 실패는 송신 대기함을 유지하므로 같은 요청을 다시 확인할 수 있다. 원문과 추출 근거를 서버 거래 요청에 보내지 않는다. 공통 패턴 선택 동의와 별개이며 그 데이터로 전송하지 않는다.

검증: PC/모바일 Chromium의 실제 IndexedDB 격리·만료·경합·암호문 저장 시험, 파일/붙여넣기 원문 보관·복원·삭제 UI, 데스크톱 실제 WASM 모델 결과의 수정→보관→새로고침→등록→초안 정리. 네이티브 프로세스 재시작, 실제 카드사 표, 콜드 오프라인 시작, 손상된 가져오기 초안의 삭제 UI는 아직 별도 검증/작업이 필요하다.

체크포인트92에서 Android16/16KB 전용 에뮬레이터의 실제 시스템 파일 선택·네이티브 모델·프로세스 종료/재실행을 검증했다. 수정9,100/5,000원과 원문 복원, 저장 후 두 번째 재실행14,100원/초안 제거 및 독립SQLite 소유자/키 검증 통과. iOS와 물리 기기의 동등한 검증은 아직 남아 있다.

체크포인트93에서 손상된 가져오기 초안의 명시적 삭제/복구UI를 추가했다. PC/모바일에서 현재 원문 유지·재보관·다른 창의 정상초안 보존을 검증했다. 계정/가계부 또는 revision 메타데이터 자체 손상 및 저장소 접근 불가는 임의 초기화 없이 오류로 남긴다.

2026-09-09 추가 네이티브 증거: iOS18.1 XCTest `SPEELY_IOS_SUITE=import-draft npx tsx scripts/device/ios/eval-ios.ts` 및 `SPEELY_IOS_SUITE=import-draft npx tsx scripts/device/ios/verify-ios-file.ts` 통과(98). 실제CSV/기본GGUF→9,100원수정 보관→프로세스재시작 복원→14,100원등록→재시작 초안없음. reports/ios-import-draft-eval.json, ios-import-draft-persistence.json. 최초94의91009000 자동입력 실패는 ios-import-draft-before98.json에 보존. 위 명령과 보고서는 이전 `eval-ios.ts` 기록이다. 지금은 `npx tsx scripts/device/ios/ios-suite.ts --only import-draft`로 실행하고 기록은 `reports/ios-suite/<실행>/import-draft/`에 남는다.
