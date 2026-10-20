# Speely

한국 사용자를 위한 카드 소비 공유 가계부와 다이어리형 개인 대시보드.

**구현 진행 중입니다. 현재 상태를 완성된 베타 또는 실제 카드사 지원으로 해석하지 마세요.**

- [MVP 명세](docs/status/mvp-plan.md)
- [진행 상태와 검증 증거](docs/status/implementation-progress.md)
- [베타 완료 조건별 남은 작업](docs/status/beta-readiness.md)
- [사용성 테스트 절차 초안](docs/validation/usability-test.md)
- [암호화 백업·복원 절차](docs/features/backup-recovery.md)

## PC 사용성 테스트 한 번에 실행

이 작업 환경에는 두 모델 파일이 준비되어 있습니다. 프로젝트 루트에서:

```sh
npx tsx scripts/operations/prepare-usability-fixture.ts
npm run beta:local
```

빌드 후 `http://127.0.0.1:4180/`에서 화면·API·실제 서버 모델을 함께 실행합니다. 원장은 `.data/local-beta.sqlite`에 저장되고 종료 후에도 유지됩니다. 터미널에서 Ctrl+C로 종료하며 같은 명령으로 다시 시작합니다. 기존 5173 개발 화면과 데이터는 별개입니다. 이 주소는 해당 PC에서만 접속할 수 있으며 휴대폰 배포 주소가 아닙니다.

처음 받은 프로젝트라면 Node 24 이상에서 `npm ci`를 실행하고 다음 두 GGUF 파일을 준비해야 합니다. 실행 명령은 모델을 몰래 다운로드하거나 대역으로 바꾸지 않으며 파일이 없으면 시작 전에 이유를 표시합니다.

- `.models/hf_Qwen_Qwen3-0.6B.Q8_0.gguf`: 기기 추출용, 639,446,688바이트
- `.models/hf_unsloth_Qwen3-4B-Instruct-2507.Q4_K_M.gguf`: 서버 생성·채팅용, 2,497,281,120바이트

`SPEELY_LOCAL_PORT`로 포트를, `SPEELY_LOCAL_DB`로 원장 파일을 지정할 수 있습니다. 서버 모델을 별도로 준비했다면 `SPEELY_SERVER_MODEL`로 경로를 지정합니다. 웹 브라우저는 처음 가져오기를 사용할 때 추출 모델을 이 로컬 서버에서 내려받습니다. 일반 브라우저 프로필을 사용하세요. 비공개 창에서는 모델 저장 공간 부족이 관측되었습니다.

[사용성 테스트 절차](docs/validation/usability-test.md)에 따라 기록·공유·꾸미기·질문을 확인할 수 있습니다. 이 실행 경로는 개발 중 기능의 사용성 시험용이며, [베타 완료 조건](docs/status/beta-readiness.md)을 모두 통과한 배포판은 아닙니다.

## 개발

Node.js 24 이상이 필요합니다.

```sh
npm ci
npm run typecheck
npm test
npm run dev:server
```

API는 `http://127.0.0.1:8787`에서 실행됩니다. 첫 실행 시 `.data/speely.sqlite`를 생성합니다. 개발 데이터는 Git에 포함하지 않습니다. 다른 터미널에서 `npm run dev`를 실행하면 `http://127.0.0.1:5173`의 웹 화면이 API에 연결됩니다.

```sh
npm run build
npm run test:e2e
```

웹 기본 E2E는 실제 테스트 DB/API에 연결하고 Jev 응답은 대역으로 바꿉니다. 실제 Jev E2E는 합성 원문으로만, 키를 넣고 별도로 실행합니다.

```sh
SPEELY_REAL_JEV=1 TYPESAFE_API_KEY=… npx playwright test tests/e2e/csv-model.spec.ts --project=desktop
```

Android 에뮬레이터의 실제 SMS 수신·암호화 대기함·기기 모델 추출·등록 및 iOS 시뮬레이터의 회원가입·재실행·기기 모델 붙여넣기 추출·등록을 검증했습니다. [iOS 재현 방법](docs/validation/ios-validation.md)을 참고하세요. 실제 카드사 원문, 수집 권한 UX, 실기기와 운영 배포 검증은 남아 있으며 현재 빌드는 완성된 베타가 아닙니다.

## 실제 작은 모델 평가

```sh
npm run eval:local
```

최초 실행 시 공개 Qwen3-0.6B Q8_0 모델 약 639MB를 `.models/`로 다운로드합니다. 입력은 합성 평가 사례이며 결과는 `reports/local-model-eval.json`에 저장합니다. 실제 스마트폰 성능이나 카드사 형식을 입증하는 테스트는 아닙니다.

## 서버 AI 개발 실행

대시보드·채팅 서버 모델은 기기 추출 모델 및 Jev 소비 분류와 별개입니다. `SPEELY_SERVER_MODEL`에 로컬 GGUF 파일 경로를 지정하면 API 호스트에서 추론합니다. 지정하지 않으면 AI 요청은 준비 중 오류를 반환하며 직접 편집은 동작합니다. 대시보드·채팅 요청은 외부 AI 공급자로 자동 전송하지 않습니다.

```sh
SPEELY_SERVER_MODEL=.models/hf_unsloth_Qwen3-4B-Instruct-2507.Q4_K_M.gguf npm run dev:server
SPEELY_SERVER_MODEL=.models/hf_unsloth_Qwen3-4B-Instruct-2507.Q4_K_M.gguf npx tsx experiments/server-model/eval-server.ts
```

이 서버 모델은 비교 평가 중입니다. 실제 모델 평가 결과는 `reports/server-model-eval.json`에 기록됩니다. 사용자별 하루 20회, 서버 전체 하루 200회 추론 시도로 제한하며 운영 비용 적합성은 아직 검증 중입니다.

## Jev 소비 분류

API 서버 실행 환경에 `TYPESAFE_API_KEY`를 설정하면 `jev-1.14.0`으로 가맹점 카테고리를 제안합니다. 실행 중인 서버에 키를 추가했다면 서버를 재시작하세요. 앱이나 `VITE_` 환경 변수에 키를 넣지 마세요. 가져오기 화면에서 외부 전송 안내를 확인하고 분류 제안을 선택할 수 있습니다. 원문 읽기에는 식별자를 가린 원문을, 분류에는 가맹점 이름만 Speely 서버를 거쳐 Jev로 보냅니다. 인터넷 또는 키가 없으면 직접 분류할 수 있습니다. 검증 결과와 호출 한도는 [Jev 평가·도입 기록](docs/research/jev-evaluation.md)을 참고하세요.
