# Speely

한국 사용자를 위한 카드 소비 공유 가계부와 다이어리형 개인 대시보드.

**구현 진행 중입니다. 현재 상태를 완성된 베타 또는 실제 카드사 지원으로 해석하지 마세요.**

- [MVP 명세](docs/status/mvp-plan.md)
- [진행 상태와 검증 증거](docs/status/implementation-progress.md)
- [베타 완료 조건별 남은 작업](docs/status/beta-readiness.md)
- [사용성 테스트 절차 초안](docs/validation/usability-test.md)
- [암호화 백업·복원 절차](docs/features/backup-recovery.md)

## PC 사용성 테스트 한 번에 실행

이 작업 환경에는 기기 모델 파일이 준비되어 있습니다. 프로젝트 루트에서:

```sh
npx tsx scripts/operations/prepare-usability-fixture.ts
TYPESAFE_API_KEY=… npm run beta:local
```

빌드 후 `http://127.0.0.1:4180/`에서 화면과 API를 함께 실행합니다. 서버는 언어 모델을 실행하지 않고, 카드 원문은 실제 Jev가 읽습니다. 운영 키가 아닌 스테이징·개발 `TYPESAFE_API_KEY`가 없으면 시작하지 않습니다. 원장은 `.data/local-beta.sqlite`에 저장되고 종료 후에도 유지됩니다. 터미널에서 Ctrl+C로 종료하며 같은 명령으로 다시 시작합니다. 기존 5173 개발 화면과 데이터는 별개입니다. 이 주소는 해당 PC에서만 접속할 수 있으며 휴대폰 배포 주소가 아닙니다.

처음 받은 프로젝트라면 Node 24 이상에서 `npm ci`를 실행하고 다음 GGUF 파일을 준비해야 합니다. 실행 명령은 모델을 몰래 다운로드하거나 대역으로 바꾸지 않으며 파일이 없으면 시작 전에 이유를 표시합니다.

- `.models/hf_Qwen_Qwen3-0.6B.Q8_0.gguf`: 기기 디자인 AI용, 639,446,688바이트

`SPEELY_LOCAL_PORT`로 포트를, `SPEELY_LOCAL_DB`로 원장 파일을 지정할 수 있습니다. 웹 브라우저는 처음 디자인 AI를 사용할 때 이 모델을 로컬 서버에서 내려받습니다. 일반 브라우저 프로필을 사용하세요. 비공개 창에서는 모델 저장 공간 부족이 관측되었습니다.

[사용성 테스트 절차](docs/validation/usability-test.md)에 따라 기록·공유·꾸미기·질문을 확인할 수 있습니다. 이 실행 경로는 개발 중 기능의 사용성 시험용이며, [베타 완료 조건](docs/status/beta-readiness.md)을 모두 통과한 배포판은 아닙니다.

## 개발

Node.js 24 이상이 필요합니다.

```sh
npm ci
npm run typecheck
npm test
TYPESAFE_API_KEY=… npm run dev:server
```

API는 `http://127.0.0.1:8787`에서 실행되고 카드 원문은 실제 Jev가 읽습니다. 운영 키가 아닌 스테이징·개발 `TYPESAFE_API_KEY`가 없으면 시작하지 않습니다. `npm test`에는 키를 넣지 마세요. 첫 실행 시 `.data/speely.sqlite`를 생성합니다. 개발 데이터는 Git에 포함하지 않습니다. 다른 터미널에서 `npm run dev`를 실행하면 `http://127.0.0.1:5173`의 웹 화면이 API에 연결됩니다.

```sh
npm run build
npm run test:e2e
```

코드 서식은 Prettier(TS/JS), ruff(Python), Xcode의 swift-format(Swift)이 맡습니다. 저장소의 모든 TS/JS, Python, Swift 파일이 대상이며, CI가 `npm run format:check`로 확인합니다. ruff는 고정 버전을 로컬 가상환경에 설치합니다.

```sh
python3 -m venv .cache/format-tools && .cache/format-tools/bin/pip install -r scripts/review/format-requirements.txt
npm run format
npm run format:check
```

웹 E2E는 실제 테스트 DB/API와 실제 Jev(Typesafe)에 연결합니다. 합성 원문만 보내며, 운영 키가 아닌 스테이징·개발 키를 환경 변수로 넣어야 하고 키가 없으면 바로 실패합니다. 합성 Jev는 없습니다. 다만 화면 흐름만 보는 일부 시험은 Speely API의 Jev 응답을 브라우저에서 대역으로 바꿉니다. 연결 실패·한도·취소·지연처럼 실제 Jev로 일부러 만들 수 없는 경우와, 정해진 읽기 결과나 디자인 확인 결과가 필요한 화면 시험(`tests/e2e/helpers/jev-extraction.ts`, `design-guard.spec.ts` 등)이 그렇습니다.

```sh
TYPESAFE_API_KEY=… npx playwright test tests/e2e/csv-model.spec.ts --project=desktop
```

카드 원문 읽기는 Jev가 맡습니다. Android 에뮬레이터의 SMS 수신·암호화 대기함과 iOS 시뮬레이터의 회원가입·재실행 검증은 [iOS 재현 방법](docs/validation/ios-validation.md)을 참고하세요. 실제 카드사 원문, 수집 권한 UX, 실기기와 운영 배포 검증은 남아 있으며 현재 빌드는 완성된 베타가 아닙니다.

## 기기 디자인 AI

다이어리 꾸미기의 디자인 AI는 기기에서 실행합니다(웹은 wllama, Android·iOS는 기본 추론 플러그인). 모델은 내려받은 Qwen3-0.6B Q8_0이며 출력은 문법으로 제한되고, 서버는 저장할 때마다 대시보드 스키마로 다시 검증합니다. 서버는 언어 모델을 실행하지 않습니다.

생성 전에 앱은 식별자를 가린 요청 문장을, 생성 후에는 새로 만든 제목·메모 문구와 조회 가게 이름을 Speely 서버를 거쳐 Jev에 보내 다이어리 꾸미기 요청인지 확인합니다. 서버도 다시 식별자를 가리고, 요청 문장을 기록하거나 저장하지 않습니다. 호출은 Jev의 사용자별·서울 기준 하루 한도를 함께 씁니다. Jev가 거절하거나 연결·한도·시간 초과로 확인할 수 없으면 디자인 AI를 쓸 수 없고 직접 편집은 계속 동작합니다. 이 확인은 앱이 수행하므로 변조된 앱은 건너뛸 수 있지만, 결과는 여전히 서버가 검증하는 대시보드 스키마 안으로 제한됩니다.

실제 기기 모델과 실제 Jev로 디자인 품질을 확인하려면(합성 입력만, 키는 환경 변수로만):

```sh
SPEELY_REAL_MODEL=1 TYPESAFE_API_KEY=… npx playwright test tests/e2e/server-model.spec.ts --project=desktop
```

이전 서버 Qwen3-4B 모델과 비교한 0.6B의 디자인 품질은 아직 측정하지 않았습니다.

## Jev 소비 분류

API 서버 실행 환경에 `TYPESAFE_API_KEY`를 설정하면 `jev-1.14.0`으로 가맹점 카테고리를 제안합니다. 실행 중인 서버에 키를 추가했다면 서버를 재시작하세요. 앱이나 `VITE_` 환경 변수에 키를 넣지 마세요. 가입할 때(또는 가져오기 화면에서 한 번) 분류 제안에 동의하고, 무엇을 어떻게 보내는지는 [개인정보 처리방침](server/policy-pages/privacy.html)이 안내합니다. 원문 읽기에는 식별자를 가린 원문을, 분류에는 가맹점 이름만 Speely 서버를 거쳐 Jev로 보냅니다. 인터넷 또는 키가 없으면 직접 분류할 수 있습니다. 검증 결과와 호출 한도는 [Jev 평가·도입 기록](docs/research/jev-evaluation.md)을 참고하세요.

`tests/server/jev-egress.test.ts`는 운영 진입점(`server/index.ts`, `NODE_ENV=production`)을 띄우고 외부로 나가는 모든 `fetch` 요청을 로컬 기록 대역으로 돌린 뒤, 원문 읽기·열 제안·분류·조회·디자인 확인에 식별자와 합성 가계부 내역을 넣어 Jev로 보낸 요청에 식별자·가계부 내역·금액·가족 이름이 없고 허용된 필드만 있는지 확인합니다. `npm test`와 CI에서 네트워크와 실제 키 없이 실행됩니다. 빌드한 운영 이미지를 같은 방식으로 확인하려면(Docker 필요, 합성 키만 사용):

```sh
docker build -t speely-server:egress .
SPEELY_JEV_EGRESS_IMAGE=speely-server:egress npx vitest run tests/server/jev-egress.test.ts
```
