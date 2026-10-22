---
description: "Load and rate-limit test: how scripts/operations/load-test runs MVP traffic, how to read its report, and how to run a capped remote run with approval."
---

# 부하 시험과 프록시 뒤 요청 제한 확인

운영은 전역 부하 분산기 뒤의 e2-micro VM 한 대와 SQLite다. 이 시험은 그 구성이 어디서 느려지고 깨지는지, 그리고 `SPEELY_TRUST_PROXY` 뒤에서 요청 제한이 실제 클라이언트 IP마다 걸리는지를 확인한다.

## 도구

`scripts/operations/load-test/load-test.ts`. 새 의존성 없이 Node 24 내장 `fetch`로 가상 사용자를 돌린다.

- k6, Locust: 별도 런타임이다. 시나리오를 다른 언어로 다시 써야 하고 `domain/contracts.ts`의 zod 계약을 쓸 수 없다.
- autocannon: 고정 요청을 반복하는 데 맞춰져 있다. 사용자마다 세션 쿠키, CSRF 토큰, 원장 ID를 들고 다니는 흐름을 짜려면 결국 같은 코드를 쓴다.
- 대신 부하 생성기 한 프로세스의 처리량에 한계가 있다. 로컬에서 수백 명 단위까지가 대상이고, 그보다 크면 생성기를 여러 대 띄운다.

## 트래픽

가상 사용자 한 명은 앱이 하는 대로 움직인다. Jev 경로(분류 제안, 카드 문자 읽기, 채팅)는 부르지 않는다. 임시 서버는 `TYPESAFE_API_KEY` 없이 뜬다.

| 단계 | 요청 | 근거 |
|---|---|---|
| 가입 | `POST /api/auth/register` | 합성 계정 `load-<n>-<uuid>@example.test` |
| 다른 기기 로그인 | `POST /api/auth/login` | 이 세션으로 이후 트래픽을 보낸다 |
| 시작 | `GET /api/me`, 원장 새로고침 4개, 명세서 가져오기 1회 | `App.tsx`의 `loadMe`·`refresh` |
| 10초마다 | `GET /api/me` | Android 자동 읽기 세션의 확인 주기(`useCaptureSession`) |
| 30초마다 | `GET /api/groups/:groupId/{transactions,dashboards,members,categories}` | `liveRefreshIntervalMs` |
| 60초마다 | 거래 1건 저장 | 직접 입력 |
| 180초마다 | 거래 `--import-rows`건 가져오기 | 파일 가져오기 |
| 끝 | `POST /api/account/delete` | 합성 계정을 지운다(보고서의 `cleanup`) |

한 명이 내는 요청은 분당 약 16건이다. 실제 사용자는 앱을 계속 열어 두지 않으므로 이보다 적다. "동시 사용자 N명"은 앱을 띄워 둔 사람 N명이다.

## 실행

기본 대상은 이 저장소의 서버를 새 프로세스로 띄운 임시 로컬 서버다. 빈 포트, `.cache/load-test/<시각>/`의 새 DB, Jev·메일 없음, `SPEELY_TRUST_PROXY=127.0.0.1`. 운영이나 실제 원장에는 닿지 않는다.

```
npx tsx scripts/operations/load-test/load-test.ts --stages 5,20,50 --stage-seconds 60 --import-rows 20
```

- `--stages`: 단계별 동시 사용자 수. 앞 단계 사용자는 다음 단계에도 남는다. 줄어들 수 없다.
- 임시 서버에서는 생성기가 부하 분산기 역할을 한다. 사용자마다 198.18.0.0/15의 합성 주소를 `X-Forwarded-For` 맨 오른쪽에 붙인다(`--client-addresses simulated`). 그래서 주소별 제한(가입·로그인 분당 10회, 비로그인 분당 180회)이 한 생성기에 몰리지 않는다.
- 결과는 `reports/load-test/<대상>_clients-<방식>_stages-<…>_stage-<초>s_import-<행>_<시각>.json`에 남고, 단계별 표가 터미널에 나온다. `--probe-only`는 부하와 계정 없이 요청 제한 확인만 하고 `…_probe-only_<시각>.json`에 남긴다.
- Ctrl-C(또는 SIGTERM·SIGHUP)를 한 번 보내면 남은 단계를 건너뛰고 계정 삭제와 요청 제한 확인까지 마친다(`interrupted: true`). 1초 넘게 지나 한 번 더 누르면 바로 끝난다. 이때는 계정이 남을 수 있다.

## 보고서 읽기

- `stages[].routes[]`: 경로별 요청 수, 초당 처리량, 오류율(4xx·5xx·연결 실패), 429·5xx·연결 실패 수, p50/p95/p99/최대 지연(ms). 요청이 끝난 시점의 단계에 들어간다.
- `firstDegradedStage`: 어떤 경로든 오류율 1% 초과나 p95 1초 초과가 처음 나온 단계. `null`이면 모든 단계가 버텼다. 깨지는 지점은 이 단계와 그 바로 앞 단계 사이다.
- `serverProcess`: 임시 서버만. 단계별 최대 RSS(MB)와 최대 CPU %. CPU %는 5초 간격 `ps` CPU 시간의 증가분을 그 사이 시간으로 나눈 값이다. 비밀번호 해시는 libuv 스레드 풀(기본 4개)에서 돌기 때문에 100%를 넘을 수 있고, 100%가 포화를 뜻하지는 않는다. 이벤트 루프 포화는 읽기 경로 p95가 함께 오르는 것으로 본다. Linux의 `ps`는 CPU 시간을 초 단위로만 주므로 5초 간격에서는 20% 단위로 움직이고 최대값이 최대 20%p 높게 나올 수 있다.
- `users.failed`: 가입·로그인·계정 조회에서 멈춘 사용자. `possiblyCreated`는 응답 없이 끊긴 가입이다(서버는 계정을 만들었을 수 있다). `accounts - accountsDeleted + possiblyCreated`가 0보다 크면 합성 계정이 남았을 수 있고 종료 코드가 1이다. 남은 계정은 `load-<번호>-<uuid>@example.test`로 찾는다.
- `rateLimits`: 아래 확인 결과. `evaded`나 `shared`면 종료 코드가 1이다.

## 요청 제한 확인

부하가 끝난 뒤 한 클라이언트가 비밀번호 찾기(`/api/auth/recovery/request`, 주소당 분당 3회)를 빈 본문으로 6번 보낸다. 매번 `X-Forwarded-For` 앞쪽에 다른 주소(203.0.113.x)를 적는다. 본문 검증에서 거절되므로 메일은 나가지 않는다.

- `spoofVerdict: held`: 6번 안에 429가 나왔다. 클라이언트가 적은 주소로는 새 버킷을 얻지 못한다. 이것만으로는 클라이언트마다 따로 세는지 알 수 없다. 모든 사용자가 프록시 주소 하나로 묶여도 `held`다.
- `evaded`: 429가 없다. 서버가 클라이언트가 적은 홉까지 믿거나, 요청마다 다른 프록시 주소를 클라이언트로 보고 있다.
- `distinctClientVerdict: separate`: 첫 클라이언트의 버킷이 찬 직후 다른 합성 주소의 첫 요청은 429가 아니다. `shared`면 모두가 한 주소(프록시 주소)로 묶였다는 뜻이다. `--client-addresses real`에서는 출발 주소가 하나뿐이라 `not-checkable`이다.

같은 판단을 `tests/tooling/load-test.test.ts`가 세 가지 신뢰 설정으로 확인한다. 프록시만 믿으면 held/separate, 클라이언트가 적은 대역까지 믿으면 evaded, 프록시를 믿지 않으면 shared다. `tests/server/api.test.ts`는 `infra/locals.tf`의 Google 프런트엔드 대역을 그대로 읽어 운영 설정으로 `createApp`을 띄운다. 주소를 바꿔 적어도 비로그인 분당 180회 예산이 실제 클라이언트 하나에 걸리고, 다른 클라이언트는 자기 예산을 갖는지 확인한다.

## 로컬 기준 측정 (2026-10-22, Apple M1, 임시 로컬 서버)

`--stages 50,200 --stage-seconds 40 --import-rows 20`. 실패한 사용자 0명, 합성 계정 200개 모두 삭제, `spoofVerdict: held`, `distinctClientVerdict: separate`.

| 단계 | 사용자 | 읽기 p95 (ms) | 저장·가져오기 p95 (ms) | 가입 p95 (ms) | 로그인 p95 (ms) | 서버 RSS 최대 |
|---|---|---|---|---|---|---|
| 0 | 50 | 5–7 | 9–13 | 427 | 456 | 260 MB |
| 1 | 200 (150명 동시 가입) | 5–7 | 8–12 | 1300 | 1647 | 389 MB |

`firstDegradedStage: 1`. 깨진 것은 읽기·쓰기가 아니라 동시에 몰린 가입·로그인이다. 비밀번호 해시가 스레드 풀 4개 앞에 줄을 서면서 지연이 동시 가입 수에 비례해 늘었다. 오류는 없었다. 원장 읽기와 저장은 200명(초당 약 70건)에서도 p99 15 ms 이하였다. e2-micro에서는 이 해시 비용이 몇 배가 되므로, 가입이 몰리는 순간이 가장 먼저 한계에 닿는다.

## 원격 실행 (오케스트레이터, 명시적 승인 후)

`--target`을 주면 루프백이라도 `--confirm-remote <호스트 이름>`이 있어야 하고, 사용자 8명·단계 3개·단계당 120초를 넘을 수 없다. SSH 터널(`localhost`)이나 로컬 베타(4183)도 실제 원장이기 때문이다. 확인 없이 도는 것은 스크립트가 직접 띄운 임시 서버뿐이다. 운영(speely.app)은 사용자가 그 실행을 승인했을 때만 대상이 된다. 합성 계정은 끝에 지우지만, 운영 DB와 개인정보 처리 로그에 가입·삭제 기록이 남는다.

부하 분산기를 거친 짧은 실행(임시 GCP VM 또는 승인된 운영):

```
npx tsx scripts/operations/load-test/load-test.ts --target https://<host> --confirm-remote <host> --stages 2,5,8 --stage-seconds 60 --import-rows 20
```

- `--client-addresses real`(기본)이라 모든 사용자가 생성기 주소 하나를 쓴다. 가입과 로그인은 경로마다 주소당 분당 10회이므로 8명이면 걸리지 않는다. 1분 안에 다시 돌리면 429가 나고, 스크립트는 `Retry-After`를 기다렸다 다시 보낸다. 그 429는 보고서에 그대로 남는다.
- 이 실행의 `spoofVerdict: held`는 클라이언트가 적은 `X-Forwarded-For`로 제한을 피할 수 없다는 것까지만 보여 준다. `evaded`라면 신뢰 목록이 클라이언트 홉까지 믿거나, 프런트엔드 대역이 빠져 요청마다 다른 프런트엔드 주소가 키가 된 것이다.
- 클라이언트마다 따로 세는지(모두가 127.0.0.1이나 프런트엔드 주소 하나로 묶이지 않는지)는 출발 주소가 둘 있어야 본다. 한 호스트에서 `--probe-only`를 돌리고, 60초 안에 다른 네트워크의 호스트(예: Cloud Shell)에서 같은 명령을 돌린다. 두 번째 결과의 `spoofedStatuses[0]`(터미널의 `first probe status`)이 429가 아니어야 한다. 429면 두 호스트가 한 버킷을 쓴다.

```
npx tsx scripts/operations/load-test/load-test.ts --probe-only --target https://<host> --confirm-remote <host>
```

깨지는 지점을 찾는 실행은 운영이 아닌 임시 VM에서만 한다. 부하 분산기를 거치면 생성기 주소 하나의 제한에 먼저 걸리므로, 같은 VPC에 생성기 VM을 하나 더 두고 임시 VM의 내부 주소로 직접 보낸다. 임시 VM의 `SPEELY_TRUST_PROXY`에 생성기 VM의 내부 IP를 넣는다.

```
npx tsx scripts/operations/load-test/load-test.ts --target http://<내부 IP>:<포트> --confirm-remote <내부 IP> --uncapped --client-addresses simulated --stages 10,25,50,100 --stage-seconds 120
```

`--uncapped`는 사설 주소(10/8, 172.16/12, 192.168/16) 대상에만 허용된다. 공개 주소는 항상 제한된다.

## e2-micro에서의 의미

- e2-micro는 vCPU 2개를 공유하지만 지속 가능한 몫은 vCPU 0.25개다. 짧은 버스트는 2 vCPU까지 쓰지만 크레딧이 떨어지면 지속 몫으로 내려간다. 로컬 Mac 숫자는 같은 코드의 상한이지 운영 예측이 아니다. 운영 여유를 판단할 때는 임시 VM 실행의 2분 이상 단계를 본다.
- 요청 처리와 SQLite 호출은 이벤트 루프 하나에서 동기로 돈다. 이것이 막히면 모든 경로의 p95가 함께 오른다. 비밀번호 해시(scrypt)는 비동기라 libuv 스레드 풀(기본 4개)에서 차례를 기다린다. 그래서 위 측정처럼 가입·로그인·계정 삭제만 느려지고 읽기는 그대로다. e2-micro에서는 이 대기열이 더 느리게 비므로, 가입이 몰리는 순간(출시 공지 직후)이 먼저 깨질 가능성이 크다.
- `transactions` 읽기는 원장 전체를 돌려준다. 사용자 수보다 원장당 행 수가 지연을 키운다. 오래 돈 실행일수록 이 경로의 p95를 따로 본다.
- 메모리는 966 MB 중 약 437 MB를 쓰고 있다(`infra/README.md`). `serverProcess`의 RSS 증가분이 남은 약 500 MB에 가까워지는 단계가 메모리 한계다.
