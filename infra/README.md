# Speely 운영 인프라 (GCP, Terraform)

이 디렉터리는 운영 환경 하나를 Terraform으로 정의한다. 대상은 GCP 프로젝트 `speely`(번호 319912985421, 결제 계정 연결됨, 통화 KRW), 리전 `asia-northeast3`(서울)이고, 도메인은 변수 `domain` 하나로 정한다(예: `speely.app`). 이 저장소의 어떤 작업도 리소스를 만들거나 배포하지 않는다. 아래 명령 중 `apply`, 버킷 생성, 배포는 사용자가 직접 실행한다. 이 단계들은 과금이 발생하고 서비스를 공개한다.

## 외부 서비스

| 서비스 | 용도 | 관리 위치 |
| --- | --- | --- |
| Porkbun | `speely.app` 도메인 등록(registrar). 네임서버만 Cloud DNS로 위임하고 DNS 레코드는 두지 않는다. | porkbun.com → Domain Management |
| Google Cloud (`speely`) | 전역 외부 애플리케이션 부하 분산기, Cloud CDN, Certificate Manager(관리형 인증서), Cloud NAT, VM, Cloud DNS, Secret Manager, Artifact Registry, 백업 버킷, 감시·예산 | 이 디렉터리의 Terraform |
| Resend | 인증·복구 메일 발송(`noreply@speely.app`), 무료 등급 월 3,000통·일 100통(서버 한도 `SPEELY_MAIL_DAILY_LIMIT` 기본 100) | resend.com → Domains, API Keys. 키는 Secret Manager `resend-api-key`에만 둔다. |
| Typesafe (Jev, `api.typesafe.ai`) | 카드 원문 읽기·표 열 제안·카테고리·가계부 질문·디자인 요청 확인 | 키는 Secret Manager `typesafe-api-key`에만 둔다. |

## 구성

```
인터넷 ──80──▶ 전역 IPv4 ──▶ HTTP 프록시: HTTPS로 301 리디렉션
       └─443─▶ 전역 IPv4 ──▶ HTTPS 프록시: Certificate Manager 관리형 인증서, TLS 1.2 이상에서 종료
                               └─ URL 맵 (호스트 <domain>)
                                    ├─ /assets/* ──▶ 백엔드 speely-hashed-assets (Cloud CDN, 원본 헤더 기준 캐시)
                                    └─ 그 밖의 모든 경로 ──▶ 백엔드 speely-dynamic (CDN 없음: /api, /models, 페이지)
                                         (두 백엔드 모두 [선택] Cloud Armor 정책 `cloud_armor_policy`)
                                              │ 35.191.0.0/16, 130.211.0.0/22 → tcp 8787만 허용
                                              ▼
                    인스턴스 그룹 speely ─▶ e2-micro VM (Container-Optimized OS, 외부 IP 없음)
                                   ├─ speely-server 컨테이너: Fastify가 0.0.0.0:8787에서 웹 빌드(SPEELY_WEB_ROOT)와 /api를 제공
                                   ├─ speely-otel-collector 컨테이너(uid 10001): 127.0.0.1:4318로 서버 span을 받아 Cloud Trace로 보냄
                                   ├─ speely-backup.timer: 매일 03:00 KST 온라인 암호화 백업 → GCS(7일 보관)
                                   └─ 영구 디스크 /mnt/disks/speely: ledger/(SQLite), backups/, models/
VM의 송신: Google API(Artifact Registry, Secret Manager, GCS, 로그)는 비공개 Google 액세스,
          Jev·Resend·COS 업데이트·수집기 이미지(Docker Hub, 처음 한 번)는 Cloud NAT. 수신은 부하 분산기 대역의 8787과 IAP SSH뿐이다.
SSH는 IAP 경유만 허용(35.235.240.0/20 → 22). OS Login 사용. 프로젝트 SSH 키는 차단.
```

- **엣지**: 전역 외부 애플리케이션 부하 분산기(`EXTERNAL_MANAGED`)가 TLS를 끝내고 VM으로 HTTP를 보낸다. 백엔드는 인스턴스 그룹 하나이고, `edge.tf`의 `server_backend_group` 한 곳에서 정한다. 나중에 관리형 인스턴스 그룹(MIG)으로 바꿀 때는 이 값만 바꾼다. 헬스 체크는 8787의 `/api/health`를 10초마다 확인한다.
- **CDN 범위**: CDN은 `/assets/*`(Vite가 내용 해시로 이름을 붙인 빌드 파일)를 받는 백엔드에만 켜져 있다. 캐시 모드는 `USE_ORIGIN_HEADERS`라서 서버가 `public`으로 표시한 응답만 저장한다. 서버는 웹 빌드의 `assets/` 안 파일에만 `Cache-Control: public, max-age=31536000, immutable`을 붙인다(`server/static-web.ts`). 그 밖의 모든 응답(API, 모델 다운로드, `index.html`, `speely-sw.js`, 오류)은 `no-store`다. `/api/*`, `/models/*`, 쿠키·세션·원장 자료는 라우팅에서 CDN이 없는 백엔드로 가고, 헤더에서도 `no-store`다. 두 조건이 모두 깨져야 캐시된다. 쿼리 문자열은 캐시 키에 넣지 않는다. 동적 압축(`AUTOMATIC`)은 CDN 백엔드에서만 동작하므로 API 응답은 압축하지 않고 보낸다.
- **Cloud Armor**: 기본값은 정책 없음(₩0)이다. 정책을 만든 뒤 `cloud_armor_policy = "<정책 이름>"` 한 줄을 넣고 apply하면 두 백엔드에 함께 붙는다.
- **클라이언트 IP**: 부하 분산기는 클라이언트가 보낸 `X-Forwarded-For` 뒤에 `<클라이언트 IP>, <부하 분산기 IP>`를 붙이고, Google 프런트엔드 대역(35.191.0.0/16, 130.211.0.0/22)에서 VM에 연결한다. 그래서 `SPEELY_TRUST_PROXY`는 이 두 대역과 부하 분산기 전역 IP만 신뢰한다(`locals.tf`의 `trusted_proxies`). Fastify는 오른쪽부터 신뢰하는 주소를 건너뛰고 처음 만나는 신뢰하지 않는 주소를 클라이언트로 본다. 클라이언트가 앞에 적은 값은 그보다 왼쪽에 있으므로 요청 제한 키를 바꿀 수 없다. 대역 밖의 주소에서 직접 연결하면 그 주소 자체가 클라이언트다(`tests/server/api.test.ts`). 대역을 빼면 모든 사용자가 프런트엔드 IP 하나로 묶이고, 홉 수(숫자)로 신뢰하면 대역 밖 연결이 IP를 위조할 수 있다.
- **연결 유지**: 부하 분산기의 백엔드 keepalive는 600초다. 서버가 먼저 연결을 닫으면 재사용과 겹쳐 502가 날 수 있어서 서버 keepalive를 620초로 둔다(`server/app.ts`).
- **응답 시간 제한**: HTTP에서 백엔드 시간 제한은 첫 바이트가 아니라 응답 전체에 적용된다. 동적 백엔드는 약 640 MB 모델 다운로드를 위해 1,800초다. Jev 호출은 서버 안에서 20초로 끊는다. 해시된 빌드 파일 백엔드는 기본 30초다.

- **DNS**: Cloud DNS 영역에 apex A 레코드를 둔다. 값은 부하 분산기 전역 IP다(전환 중 `vm_serves_apex` 단계에서만 VM 고정 IP). 인증서용 DNS 승인 CNAME(`_acme-challenge.<domain>`)도 이 영역에 둔다. 그래서 A 레코드가 어디를 가리키든 인증서를 발급할 수 있다. Resend의 DKIM TXT와 발신용 CNAME(`send`, `rsend`) 레코드는 변수 값을 넣었을 때만 만들어진다.
- **이미지**: Artifact Registry `asia-northeast3-docker.pkg.dev/<project>/speely/server`에 저장한다. 배포는 `<git sha>` 태그와 `production` 태그를 함께 올리고, VM은 시작할 때마다 `production`을 받는다. 정리 정책은 최신 5개를 항상 남기고, 그 밖의 이미지는 30일이 지나면 지운다.
- **비밀값**: Secret Manager에 빈 슬롯 3개를 만든다. 값은 Terraform 파일과 state를 거치지 않는다.

  | 슬롯 | 컨테이너 환경변수 | 사용처 |
  | --- | --- | --- |
  | `typesafe-api-key` | `TYPESAFE_API_KEY` | 서버(Jev: 카드 원문 읽기, 표 열 제안, 카테고리, 가계부 질문, 디자인 요청 확인). 값이 없으면 운영 환경의 카드 원문 읽기가 실패한다. |
  | `resend-api-key` | `SPEELY_MAIL_API_KEY` | 서버(인증·복구 메일) |
  | `backup-key` | `SPEELY_BACKUP_KEY` | 백업 작업만(서버에는 주입하지 않음) |

  서버 컨테이너(uid 1000, 호스트 네트워크)는 호스트 iptables 규칙 때문에 메타데이터 서버의 HTTP 포트에 접근할 수 없다. 그래서 서비스 계정 토큰을 만들어 `backup-key`를 읽거나 버킷에 쓸 수 없다. DNS(같은 주소의 53번 포트)는 그대로 쓸 수 있다. 백업 컨테이너는 네트워크 없이 실행된다.

  VM은 부팅하거나 재시작할 때 메타데이터 토큰으로 값을 읽는다. 읽은 값은 tmpfs(`/run`)에 0600 권한으로만 쓴다.
- **런타임 서비스 계정** `speely-runtime`이 가진 권한:
  - 위 세 비밀값 읽기
  - 이미지 pull
  - 백업 버킷 객체 생성(`objectCreator`: 읽기·덮어쓰기·삭제 불가)
  - 로그·지표 쓰기
  - 추적 쓰기(`roles/cloudtrace.agent`): 수집기 컨테이너만 쓴다. 서버 uid는 메타데이터 서버에 닿지 않으므로 이 권한을 쓸 수 없다.

  그 밖의 권한은 없다.
- **기본 compute 서비스 계정**: `<프로젝트 번호>-compute@developer.gserviceaccount.com`(이 프로젝트에서는 `319912985421-compute@…`)은 GCP 기본값으로 프로젝트 `roles/editor`를 받는다. 이 계정으로 실행되는 것이 없으므로 Terraform이 `google_project_iam_member_remove`로 그 권한을 제거한다. 계정 자체는 남는다. 나중에 이 계정으로 무언가를 실행하려면 필요한 역할만 따로 부여한다. 제거하는 바인딩을 이 리소스 밖에서 다시 추가하면 다음 apply가 다시 지운다.
- **서버 환경**:
  - `NODE_ENV=production`
  - `SPEELY_DB=/data/speely.sqlite`(영구 디스크, 백업 작업도 같은 값을 쓴다)
  - `SPEELY_ORIGINS=https://<domain>,https://localhost,capacitor://localhost`: 웹, Android Capacitor(`androidScheme: https`), iOS Capacitor
  - `SPEELY_PUBLIC_WEB_ORIGIN=https://<domain>`
  - `SPEELY_MAIL_PROVIDER=resend`
  - `SPEELY_MAIL_FROM=Speely <noreply@<domain>>`
  - `SPEELY_LISTEN_HOST=0.0.0.0`: 부하 분산기가 VM 내부 IP로 접속한다. VM에는 외부 IP가 없고, VPC 방화벽과 호스트 iptables가 8787을 Google 프런트엔드 대역에만 연다.
  - `SPEELY_TRUST_PROXY=35.191.0.0/16,130.211.0.0/22,<부하 분산기 IP>`(전환 중에는 Caddy용 `127.0.0.1`도): 위 **클라이언트 IP** 참고
  - 모델 다운로드 월 한도 `SPEELY_MODEL_MONTHLY_BYTES`: 기본 8 GiB, 예산 보호용
  - `SPEELY_LOG_LEVEL=info`(`server_log_level`), `SPEELY_GCP_PROJECT=<project>`(로그의 추적 필드를 `projects/<project>/traces/<id>` 형식으로 쓴다)
  - `SPEELY_OTLP_TRACES_ENDPOINT=http://127.0.0.1:4318/v1/traces`, `SPEELY_TRACE_SAMPLE_RATIO=1`(`trace_sample_ratio`)
  - `SPEELY_RELEASE`: 이미지에 들어간 git 리비전. `deploy.sh`가 빌드 인자로 넣는다.

  서버는 언어 모델을 실행하지 않는다. 디자인 AI는 기기에서 실행되고, 서버는 Jev로 요청을 확인하고 결과 스키마를 검증만 한다.
- **로그**:
  - 서버는 요청마다 한 줄, 업무 이벤트마다 한 줄씩 Cloud Logging 형식의 JSON을 stdout에 쓴다(`server/telemetry/`). 요청과 작업 중에 쓴 줄에는 다음이 붙는다(시작·종료 줄과 프로세스 상태 줄에는 추적 필드가 없다).
    - `severity`, `message`, `logging.googleapis.com/trace`·`spanId`: 부하 분산기가 보낸 `traceparent`(없으면 `X-Cloud-Trace-Context`)의 추적 ID를 이어 쓴다. 그래서 Logs Explorer에서 부하 분산기 항목과 서버 항목이 한 추적으로 묶인다. 헤더가 없으면(로컬 실행) 서버가 새로 만든다.
    - `operation`: 처리 중인 API(메서드, 경로 패턴, 쿼리를 뺀 실제 경로) 또는 백그라운드 작업 이름. 서비스·Jev·Resend 코드가 쓴 줄에도 붙으므로 접근 로그와 이어 보지 않아도 어느 API 호출에서 일어났는지 바로 보인다.
    - `runtime`: 배포 리비전(`SPEELY_RELEASE`), 인스턴스 이름, Node 버전, 가동 시간.
  - 요청 줄(`http.request`)에는 메서드, 경로 패턴, 상태, 지연 시간, 요청·응답 크기, 응답 Content-Type, HTTP 버전, 앱 종류와 버전(웹/Android/iOS, 앱이 보내는 `x-speely-client` 헤더 값. 이 헤더가 없는 이전 빌드는 `Origin`·`Sec-Fetch-Mode`로 짐작한 종류만 남고 버전은 없다), User-Agent 계열, 첫 번째 Accept-Language 태그, 세션 쿠키·CSRF 헤더가 있었는지(값은 쓰지 않는다), 요청 제한 한도와 남은 수, 불투명한 계정·가계부 ID, 세션 경과 시간이 들어간다. 5xx는 ERROR, 나머지는 INFO다. 부하 분산기 헬스 체크(`/api/health`)는 실패할 때만 남긴다.
  - 업무 이벤트: 가입·이메일 인증·로그인·로그인 거부(사유 분류)·비밀번호 재설정·계정 삭제·동의 변경, 가계부 생성·참여·탈퇴, 거래 저장(건수, 저장·중복 거래 ID, 중복 판단 수), 거래 수정(리비전), Jev 호출(기능, 결과, 상태, 지연, 모델, 시도 순번, 요청·응답 크기와 토큰 수(분류 호출은 제외, 아래 참고), 제공자 요청 ID), 메일 발송(템플릿 종류, 결과, 제공자 메시지 ID), 모델 다운로드, 요청 제한 초과, 삭제·철회 이력 전달, 입력 검증 실패(zod 필드 경로와 코드만), 거절 응답(상태와 고정 문구), 시작 설정 요약, 1분마다의 프로세스 상태(메모리, 이벤트 루프 지연, 열린 자원 수, 원장·WAL 파일 크기).
  - 예상하지 못한 오류는 ERROR로 스택과 함께 Cloud Error Reporting 형식(`@type`, `serviceContext`)으로 쓴다. 스택의 이메일·전화번호·카드번호 형태는 `redactIdentifiers`로 가린다.
  - 요청·업무 로그에 쓰지 않는 값: 요청·응답 본문, 카드·명세서 원문, 가맹점 이름(아래 분류 기록만 예외), 금액, 가구·사람 이름, 이메일, 비밀번호, 쿠키, CSRF 토큰, Authorization, 인증·재설정 토큰, Jev 질문과 답, zod 입력값, SQL 매개변수, IP(부하 분산기 로그에만 있다). 허용 목록(`server/telemetry/log-records.ts`)에 없는 기록은 `log.rejected`로 바뀌어 내용 없이 남는다.
  - 부하 분산기 요청 로그는 두 백엔드 모두 켠다(`log_config.enable = true`, 샘플링 비율 1.0, `edge.tf`의 `load_balancer_log_sample_rate`). 단, `/api/categories/` 경로는 아래 분류 기록 절의 제외 때문에 남지 않는다. 클라이언트 IP, 메서드, 쿼리를 포함한 URL 경로, 응답 상태, 지연 시간, 요청·응답 크기, User-Agent, Referer, CDN 캐시 적중 여부, 추적 ID를 기록한다. 그 밖의 헤더(쿠키 포함)와 본문은 기록하지 않는다. 경로에는 불투명한 ID만 들어간다. 인증·재설정 메일 토큰은 URL 조각(`#verify=…`, `#recover=…`)이라 부하 분산기에 오지 않고, 초대 토큰은 POST 본문, 모델 다운로드 티켓은 헤더로 보낸다. 쿼리 문자열을 읽는 서버 경로는 없다. 새 경로가 토큰을 경로나 쿼리로 받으면 이 결정을 다시 본다.
  - 로그는 Cloud Logging의 `_Default` 버킷에 들어가고 30일 보관된 뒤 지워진다. 장애를 거슬러 보기에 30일이면 충분하고, 늘리면 개인정보가 없는 로그라도 보관 비용과 범위만 커지므로 그대로 둔다.
  - **무료 한도 추정**: 서버 줄 하나는 약 0.8~1.5 KB다. 요청 하나가 요청 줄 1개와 업무 이벤트 0~2개를 남기므로, 하루 2만 요청(지금보다 훨씬 많은 양)이어도 하루 약 60 MB, 월 약 2 GB다. 프로세스 상태는 월 약 4만 줄(약 50 MB)이다. 부하 분산기 로그를 더해도 프로젝트당 월 50 GiB 무료 수집 한도 안이다.
  - VM의 `google-logging-enabled`는 켜 둔다. 컨테이너 stdout/stderr가 `cos_containers` 로그로 간다. 헬스 체크 로그와 Cloud NAT 로그는 끈다. 전환 중 Caddy에는 `log` 지시어가 없어 접근 로그를 남기지 않는다.
- **Jev 분류 기록(익명, 별도 버킷)**: 분류 정확도를 분석하려고 둔 유일한 예외다. 분류 화면의 안내 문구가 이 보관을 알린다.
  - 가맹점 하나마다 Jev에 보낸 가맹점 이름(`redactIdentifiers`를 거친 값), 선택지 목록 버전(`categoryExamplesVersion`), Jev 제안과 확신도·차순위 3개, 모델 ID, 서울 날짜를 남긴다. 사용자가 저장할 때 앱이 보낸 최종 분류(그대로/변경)는 별도 항목으로 남는다.
  - 계정·가계부·구성원 ID, 추적·span ID, IP, User-Agent, 앱 버전, 날짜보다 세밀한 시각은 넣지 않는다. 제안과 최종 분류는 앱이 분류 요청마다 새로 만든 무작위 묶음 ID로만 이어진다. 이 ID는 다른 ID에서 나오지 않고 어디에도 저장되지 않는다. 묶음 ID를 보내지 않는 이전 앱의 요청은 기록하지 않는다. 그 앱은 보관을 알리는 안내 문구를 보여 주지 않기 때문이다.
  - 쓰기 전에 사람을 가리킬 수 있는 문자열을 뺀다: 송금·이체·입금 같은 개인 간 거래, 한국 사람 이름처럼 보이는 문자열(가려진 `홍*동` 포함), 가림을 지나친 전화·계좌·카드 번호 조각. 빠진 개수만 날짜별로 남는다(`domain/merchant-anonymity.ts`).
  - 서버가 하루 동안 메모리에 모았다가 섞어서 한 번에 쓴다(가득 차거나 종료할 때는 더 일찍). 쓰는 순서와 시각이 요청 로그와 맞지 않으므로 Cloud Logging의 수신 시각으로도 계정을 이어 붙일 수 없다. 서버가 비정상 종료하면 그날 모은 항목은 사라진다.
  - `jsonPayload.logStream="jev-categorization"` 줄은 싱크 `jev-categorization`이 같은 이름의 로그 버킷으로 보내고, `_Default`에서는 제외한다(`logging.tf`). 보관 기간은 `jev_categorization_retention_days`(기본 90일)다. 접근 권한을 요청 로그와 따로 줄 수 있다.
  - 분류 요청(`/api/categories/suggest`, `/api/categories/feedback`)의 `http.request` 줄과 요청 스팬에 남는 것: 메서드, 경로 패턴, 상태, 지연 시간, 응답 Content-Type, HTTP 버전, 앱 종류(·버전), User-Agent 계열, 첫 언어 태그, 세션 쿠키·CSRF 헤더 유무, 추적 ID. 계정·가계부 ID, 세션 나이, 요청·응답 크기, 요청 제한 남은 수(`rateLimit`)는 남기지 않는다. 남은 수는 계정마다 따로 세므로 같은 계정의 앞뒤 요청 줄 사이에 끼워 맞출 수 있기 때문이다.
  - 분류용 Jev 호출은 요청 하나에 `jev.call` 한 줄(기능 `category`, 결과, 전체 지연, 모델, 실패했으면 첫 실패의 상태·오류 종류·제공자 요청 ID)만 남긴다. 가맹점마다 줄이나 `jev.request` 스팬을 만들면 그 개수가 묶음 크기가 되므로 만들지 않고, Jev에 `traceparent`도 보내지 않는다. 크기, 토큰 수, 시도 번호, 예약 요청 수도 남기지 않는다. 가맹점 이름, 묶음 ID는 어디에도 남지 않는다.
  - 부하 분산기 로그 제외(`logging.tf`의 `categorization-requests-from-load-balancer-log`): `/api/categories/` 경로의 부하 분산기 요청 로그는 수집하지 않는다. 그 로그에는 클라이언트 IP, 정확한 시각, 요청 크기가 남는다. 분류 기록 한 묶음으로 요청 본문을 그대로 다시 만들 수 있으므로, 그 크기로 부하 분산기 항목을 찾고 같은 IP의 다음 거래 저장 요청(서버 요청 줄에 계정 ID가 있다)으로 계정을 알아낼 수 있기 때문이다. 이 경로의 운영 상태는 크기 없는 서버 요청 줄로 본다.
  - 남는 연결 가능성: (1) 요청 지연 시간은 가맹점 수에 따라 길어진다. (2) 거래 저장 줄(`transactions.saved`)의 행 수와 시각을 보면, 한 묶음만 가져온 날에는 그날 분류한 계정 중 같은 행 수를 저장한 계정으로 범위를 좁힐 수 있다. 둘 다 정확한 연결은 아니지만 사용자가 적은 날에는 범위가 좁다. 두 버킷의 읽기 권한을 같은 사람에게 주지 않는 것이 이 위험에 대한 통제다.
  - **양 추정**: 항목 하나는 약 0.4 KB다. 하루 가맹점 2천 개면 월 약 25 MB로 수집 무료 한도에 영향이 없다. 30일을 넘는 보관은 GiB·월당 소액이 붙지만 이 양에서는 사실상 0이다.
  - 로컬과 테스트에서는 꺼져 있다. 운영에서도 `SPEELY_CATEGORIZATION_LOG=off`로 끌 수 있다.
- **추적(Cloud Trace)**:
  - 한 요청이 부하 분산기 → 서버 요청 span → 세션 확인(`auth.session_check`), SQLite 트랜잭션(`sqlite.transaction`), Jev·Resend 호출(`jev.request`, `mail.send`, 상대에게 `traceparent`를 보낸다), 모델 다운로드 스트리밍(`model.download_stream`)으로 한 waterfall에 나온다. 1시간마다의 삭제·철회 이력 전달은 요청과 별개의 작업으로 기록된다. 부하 분산기 자체는 span을 만들지 않으므로, 서버 요청 span의 부모는 부하 분산기 요청 로그 항목으로 이어진다.
  - span 속성도 허용 목록만 내보낸다(메서드, 경로 패턴, 상태, 계정·가계부 ID, 대상 호스트, Jev 기능·토큰 수, 결과, 크기). 예외 이벤트와 상태 메시지는 내보내기 전에 지운다.
  - 서버 컨테이너(uid 1000)는 메타데이터 서버에 막혀 있어 직접 Cloud Trace에 쓸 수 없다. 이 차단을 유지하려고 서버는 루프백의 OTLP/HTTP 수집기(`speely-otel-collector`, uid 10001, `otel/opentelemetry-collector-contrib` 0.162.0을 digest로 고정)로 보낸다. 수집기만 VM의 서비스 계정으로 `roles/cloudtrace.agent`를 쓴다. 수집기가 꺼져 있어도 서버는 계속 동작하고 span만 버린다.
  - **무료 한도 추정**: Cloud Trace는 월 250만 span까지 무료다. API 요청 하나가 span 2~5개(요청, 세션 확인, 트랜잭션, 외부 호출)를 만든다. 헬스 체크는 표본에서 뺀다. 하루 1만 요청이면 월 약 60만~150만 span이라 샘플링 1.0으로도 한도 안이다. 넘을 것 같으면 `trace_sample_ratio`를 낮춘다. 로그의 추적 ID는 표본과 관계없이 항상 남는다.
- **오류 알림**: 로그 기반 지표 `speely_server_errors`가 서버 컨테이너의 ERROR 이상 줄(5xx 응답과 처리하지 못한 오류)을 센다. `alert_email`을 설정하면 5분 동안 `server_error_alert_threshold`(기본 0)를 넘을 때 같은 메일로 알린다.
- **감시**:
  - `/api/health` 업타임 체크를 5분마다 실행하고, `"ok":true`가 응답에 있는지 확인한다.
  - `alert_email`을 설정하면 장애 알림 메일을 보낸다.
  - 예산 기본값은 월 **60,000원**이다(`monthly_budget_amount`, 사용자 승인). 50/90/100%(30,000/54,000/60,000원)에 도달하면 결제 계정의 관리자·사용자 이메일로 알림이 간다. 부하 분산기 뒤의 예상 지출은 약 54,000원이므로 90% 알림은 정상적인 달에도 올 수 있고, 100% 알림은 예상보다 많이 썼다는 뜻이다.
- **백업**:
  - `scripts/operations/backup-retention.ts rotate`가 Node SQLite 온라인 백업 API를 쓴다. 실행 중인 DB 파일을 그대로 복사하는 방식이 아니다.
  - 결과물은 AES-256-GCM 백업과 HMAC sidecar다. 로컬 `backups/`에서 168시간이 지난 관리형 백업은 지운다.
  - 최근 25시간 안에 만들어진 파일만 `ifGenerationMatch=0`(생성 전용)으로 업로드한다.
  - 버킷은 수명 주기 규칙으로 7일 뒤 삭제한다. soft delete는 0일이고 공개 접근은 차단한다.
  - 정책은 `docs/features/backup-recovery.md`를 따른다.
- **삭제·철회 이력**:
  - 서버는 계정 삭제·동의 철회마다 파일 하나를 `privacy-log/`(컨테이너 `/privacy-log`)에 쓴다. 계정 ID·시각과, 계정 삭제는 공유 가계부 승계(가계부 ID → 계정 ID)만 담는다. 이메일·원장 자료는 없다(`docs/features/backup-recovery.md`의 삭제·철회 이력).
  - 호스트의 `speely-privacy-log.path`가 새 파일을 보면 `privacy-log-upload.sh`가 버킷의 `privacy-log/`로 생성 전용 업로드를 한다. `speely-privacy-log.timer`가 15분마다 항목 시각(파일 이름) 기준 6일 안의 항목을 다시 보낸다(이미 있는 객체는 412로 건너뛴다). 업로드는 서버가 아니라 호스트가 한다(서버 uid는 메타데이터 서버에 접근할 수 없다). 그래서 런타임 계정은 지금처럼 `objectCreator`만 있으면 된다.
  - 버킷 수명 주기가 업로드 7일 뒤 지운다(업로드가 늦어지면 항목 시각 기준 최대 약 13일). 복원 시 재적용은 `docs/features/backup-recovery.md`를 따른다.

## 월 예상 비용 (서울 리전 목록가, 2026-10 확인)

가정은 다음과 같다. 실시간 환율과 실제 청구액이 아니다.

- 1 USD = 1,450원
- 인터넷 송신은 Premium 등급, 아시아 대상 약 $0.12/GB
- 한국 결제 계정에는 부가세 10%가 별도로 붙는다

운영 구성은 `machine_type = "e2-micro"`다. 실측 메모리는 966 MB 중 437 MB 사용이다.

| 항목 | USD/월 | 원/월 |
| --- | ---: | ---: |
| e2-micro 온디맨드 (Seoul $0.01074/h) | 7.84 | 11,370 |
| 부하 분산기 전달 규칙 (처음 5개까지 묶어 $0.025/h, 443·80 두 개) | 18.25 | 26,460 |
| 부하 분산기 처리 데이터 ($0.008/GB, 약 13 GB) | 0.10 | 150 |
| 부하 분산기 전역 IPv4 (전달 규칙에 붙은 고정 IP는 무료) | 0 | 0 |
| Cloud NAT 게이트웨이 (VM 1대, $0.0014/h) | 1.02 | 1,480 |
| Cloud NAT 외부 IP 1개 (자동 할당, $0.005/h) | 3.65 | 5,290 |
| Cloud NAT 처리 데이터 ($0.045/GiB, Jev·Resend 약 1 GiB) | 0.05 | 70 |
| pd-standard 10 GB 부팅 + 10 GB 데이터 ($0.052/GB) | 1.04 | 1,510 |
| Cloud DNS 영역 1개 + 질의 | 0.20 | 290 |
| 송신: 웹/API 약 5 GB | 0.60 | 870 |
| 송신: 모델 다운로드 한도 8 GiB를 모두 쓸 때 | 1.03 | 1,490 |
| Cloud CDN (캐시 조회 $0.0075/1만 건, 해시된 빌드 파일만) | <0.05 | <70 |
| GCS 백업 (1 GB 미만, 7일) | <0.05 | <70 |
| Certificate Manager (인증서 100개까지 무료), Artifact Registry (0.5 GB 무료 이내), Secret Manager (활성 버전 6개 무료 이내), 업타임 체크·예산·로그 무료 한도 | 0 | 0 |
| **합계 (부가세 전)** | **≈33.9** | **≈49,100** |
| **합계 (부가세 10% 포함)** | | **≈54,000** |

가장 큰 항목은 부하 분산기 전달 규칙(고정 월 약 26,500원)이다. 트래픽이 거의 없어도 나간다. VM 고정 IP(월 5,290원)는 없어지지만 Cloud NAT IP가 같은 값을 쓴다. 전환 중 `vm_serves_apex`·`apex_on_load_balancer` 단계에서는 VM 고정 IP가 남아 하루 약 170원이 더 든다.

| 선택지 | 부가세 포함 월 예상 | 비고 |
| --- | ---: | --- |
| `machine_type = "e2-small"` (2 GB RAM, $15.69) | ≈66,500원 | 메모리가 부족해질 때. 예산도 함께 올린다. |
| e2-micro 1년 약정(CUD) | 몇천 원 절감 | 약정은 1년간 해지할 수 없는 과금이다. 콘솔에서 사용자가 직접 구매한다. 다음 단계에서 MIG로 바꿀 계획이면 미룬다. |
| Cloud Armor 정책 | 정책 $5 + 규칙당 $1 + 요청 100만 건당 $0.75 | 기본은 없음. 붙이면 예산을 함께 올린다. |

모델 파일(약 640 MB)의 다운로드 1회는 약 110원이다. `model_monthly_bytes` 기본값 8 GiB는 전체 다운로드 약 13회에 해당한다. 사용자가 늘면 이 값과 예산을 함께 조정한다.

출처: [gcloud-compute.com asia-northeast3](https://gcloud-compute.com/asia-northeast3.html), [Compute Engine 가격](https://cloud.google.com/compute/all-pricing), [고정 IP 가격](https://cloud.google.com/vpc/network-pricing#ipaddress), [Cloud Load Balancing 가격](https://cloud.google.com/vpc/network-pricing#lb), [Cloud NAT 가격](https://cloud.google.com/nat/pricing), [Cloud CDN 가격](https://cloud.google.com/cdn/pricing), [Certificate Manager 가격](https://cloud.google.com/certificate-manager/pricing).

## 처음 설정 (사용자가 직접)

준비물은 `gcloud`, Terraform 1.9 이상(`versions.tf`의 `required_version`), Docker다. 이 Mac에는 아직 Terraform이 설치되어 있지 않으므로 먼저 설치한다. 모든 명령은 저장소 루트에서 실행한다.

```sh
brew install hashicorp/tap/terraform
terraform version   # 1.9 이상인지 확인
```

### 1. 로그인과 프로젝트

```sh
gcloud auth login
gcloud auth application-default login
gcloud config set project speely
gcloud billing projects describe speely   # billingAccountName = billingAccounts/<ID>, billingEnabled: true
gcloud billing accounts list              # 그 계정의 통화가 KRW인지 확인
```

결제 계정의 통화가 KRW가 아니면 `budget_currency`를 그 통화로 바꾸고 `monthly_budget_amount`를 환산한다.

### 2. Terraform state 버킷 (1회)

```sh
infra/scripts/bootstrap-state.sh speely asia-northeast3
```

이 스크립트는 다음을 한다. 반드시 `terraform init` 전에 실행한다.

1. Terraform이 시작하는 데 필요한 API를 켠다. 현재 `speely` 프로젝트에는 `cloudresourcemanager.googleapis.com`이 꺼져 있다. 이 API가 없으면 plan 단계의 프로젝트 조회와 모든 `google_project_iam_*` 리소스가 403(`has not been used in project speely`)으로 실패한다. 스크립트는 이 API와 `serviceusage`, `storage`, `compute`, `monitoring`, `billingbudgets`, `cloudbilling`을 켠다. 나머지 API는 Terraform(`apis.tf`)이 켠다.
2. 버전 관리가 켜진 `gs://speely-tfstate`를 만든다.
3. `infra/backend.hcl`을 쓴다. 이 파일은 git에서 제외된다.

### 3. 변수

```sh
cp infra/terraform.tfvars.example infra/terraform.tfvars
# billing_account_id를 채운다. 필요하면 alert_email도 정한다.
```

### 4. init, plan, apply

이미 운영 중인 환경(Caddy가 있는 VM)에서는 이 PR 이후 첫 plan 전에 반드시 `edge_cutover_stage = "vm_serves_apex"`를 넣고 아래 **엣지 전환** 절을 따른다. 기본값 `load_balancer_only`로 바로 apply하면 인증서가 준비되기 전에 A 레코드가 옮겨지고 VM의 공개 IP가 사라져 HTTPS가 끊긴다.

```sh
terraform -chdir=infra init -backend-config=backend.hcl
terraform -chdir=infra plan -out=production.tfplan
terraform -chdir=infra apply production.tfplan   # 과금 시작
rm infra/production.tfplan                        # 계획 파일에는 state 스냅샷(결제 계정, IP)이 들어 있다. git은 무시하지만 남겨 두지 않는다.
terraform -chdir=infra output name_servers
```

새 프로젝트의 첫 apply는 방금 켠 API가 전파되기 전에 일부 리소스를 만들려다 `SERVICE_DISABLED` 또는 `has not been used in project speely ... it is disabled` 403으로 실패할 수 있다. 몇 분 기다린 뒤 `plan -out=production.tfplan`과 `apply`를 다시 실행한다. 이미 만든 리소스는 그대로 두고 나머지만 만든다.

첫 apply에는 몇 분이 걸린다. 디스크 생성, API 활성화, VM 부팅, 부하 분산기 구성이 포함되기 때문이다. VM은 이미지와 비밀값이 아직 없어서 서버 시작을 30초마다 재시도한다. 7번(비밀값)과 9번(첫 이미지 배포)을 마치면 정상으로 시작한다.

### 5. Porkbun 네임서버를 Cloud DNS로 변경

1. Porkbun → **Domain Management** → `speely.app` → **Details** → **Authoritative Nameservers** → **Edit**로 간다.
2. 기존 Porkbun 네임서버 4개(`*.ns.porkbun.com`)를 모두 지운다.
3. `terraform -chdir=infra output name_servers`의 4개 값을 넣는다(`ns-cloud-xN.googledomains.com`, 끝의 점은 빼도 된다).
4. Porkbun에서 DNSSEC(DS 레코드)를 켜 두었다면 바꾸기 전에 먼저 지운다. 그대로 두면 해석이 실패한다.
5. 전파를 확인한다. 몇 분에서 길면 하루가 걸린다.

```sh
dig NS speely.app +short
dig A speely.app @8.8.8.8 +short   # = terraform output load_balancer_ip
```

`.app`은 HSTS preload 목록에 있어서 브라우저가 HTTPS로만 접속한다. 관리형 인증서는 위임이 끝난 뒤 DNS 승인 CNAME으로 발급된다. 보통 수십 분 걸린다. `ACTIVE`가 될 때까지 HTTPS 접속은 실패한다.

```sh
gcloud certificate-manager certificates describe speely-apex --format='value(managed.state)'   # ACTIVE
curl -sI https://speely.app/api/health | head -1   # HTTP/2 200
```

### 6. Resend 도메인

1. Resend → **Domains** → **Add Domain** → `speely.app`을 추가한다. 리전은 가까운 Tokyo(ap-northeast-1)를 권장한다.
2. Resend가 보여 주는 DNS 레코드를 `infra/terraform.tfvars`에 옮긴다.

   | Resend의 레코드 | 변수 |
   | --- | --- |
   | TXT `resend._domainkey`: `p=...` 값 전체 | `resend_dkim_public_key` |
   | CNAME `send` → `send.forge.rmta.net` | `resend_cname_records`의 `send` |
   | CNAME `rsend` → `rsend-apne1.forge.rmta.net`(Tokyo 리전) | `resend_cname_records`의 `rsend` |

   `resend_cname_records`는 `{ 호스트 = "대상" }` 형식이다. Resend가 보여 주는 호스트와 대상을 그대로 옮긴다. SPF TXT와 반송 MX는 Resend가 CNAME 대상 쪽에 두므로 이 영역에는 만들지 않는다. CNAME은 같은 이름의 다른 레코드와 함께 둘 수 없다.

3. plan과 apply를 다시 실행한 뒤 Resend에서 **Verify**를 누른다.
4. Resend → **API Keys** → **Create**로 키를 만든다. 권한은 *Sending access*, 도메인은 `speely.app`으로 한정한다.

발신 주소는 `Speely <noreply@speely.app>`로 고정된다(`mail_sender_name`, `domain`).

### 7. 비밀값 넣기 (파일을 거치지 않는다)

값은 터미널에서 직접 입력한다. 화면에 표시되지 않고, 셸 기록이나 파일에 남지 않는다.

```sh
read -rs value && printf '%s' "$value" | gcloud secrets versions add typesafe-api-key --data-file=- ; unset value
read -rs value && printf '%s' "$value" | gcloud secrets versions add resend-api-key --data-file=- ; unset value
openssl rand -hex 32 | tr -d '\n' | gcloud secrets versions add backup-key --data-file=-
```

`backup-key`를 잃으면 백업을 복원할 수 없다. 만든 직후 한 번 확인해서 비밀번호 관리자에 따로 보관한다.

```sh
gcloud secrets versions access latest --secret=backup-key
```

키를 교체해도 이전 키로 만든 백업은 자동으로 지워지지 않는다. 버킷의 7일 규칙으로만 지워진다.

### 8. (선택) 기기 디자인 모델 파일

이 파일은 기기 디자인 AI만 쓴다. 없으면 디자인 AI를 쓸 수 없고 직접 편집과 그 밖의 기능은 동작한다.

URL은 `/models/extractor.gguf`지만, 서버가 실제로 읽는 파일은 영구 디스크 `models/` 아래의 고정 이름 파일이다. 그 이름은 `server/model/model-downloads.ts`의 `registerModelDownloads` 안 `filename` 한 곳에서 정해진다. 현재 값은 `hf_Qwen_Qwen3-0.6B.Q8_0.gguf`다. 설치 전에 `grep -n "const filename=" server/model/model-downloads.ts`로 현재 이름을 확인한다. 다른 이름으로 두면 모든 모델 다운로드가 503으로 실패한다. 모델 가중치는 git과 이미지에 넣지 않는다.

```sh
model_file="$(sed -n "s/.*const filename='\([^']*\)'.*/\1/p" server/model/model-downloads.ts)"   # hf_Qwen_Qwen3-0.6B.Q8_0.gguf
gcloud compute scp --zone asia-northeast3-a --tunnel-through-iap ".models/$model_file" "speely:/tmp/$model_file"
gcloud compute ssh speely --zone asia-northeast3-a --tunnel-through-iap --command \
  "sudo install -m 0644 -o 1000 -g 1000 /tmp/$model_file /mnt/disks/speely/models/$model_file && rm /tmp/$model_file"
```

### 9. 배포

```sh
infra/scripts/deploy.sh
curl -s https://speely.app/api/health      # {"ok":true}
```

`deploy.sh`는 다음 순서로 동작한다.

1. 커밋된 `HEAD`로 `linux/amd64` 이미지를 빌드한다.
2. `<sha>`와 `production` 태그로 푸시한다.
3. IAP SSH로 `speely-server`를 재시작한다. VM은 재시작할 때 새 이미지를 받는다.

작업 트리가 아니라 커밋된 `HEAD`만(`git archive`) 빌드하므로, 커밋하지 않은 파일은 이미지에 들어가지 않는다. 롤백하려면 이전 sha 이미지를 `production`으로 다시 태그하고 푸시한 뒤 재시작한다.

```sh
gcloud artifacts docker tags add <image>:<old sha> <image>:production
```

### 10. 메타데이터 차단 확인 (1회)

서버 사용자(uid 1000)가 메타데이터 서버에서 토큰을 받을 수 없는지 확인한다. 연결이 거부되어야 한다. 수집기(uid 10001)는 이 규칙에 걸리지 않아야 하므로, 몇 분 뒤 Cloud Trace에 `speely-server` span이 보이는지도 확인한다.

로그 수집기가 서버 JSON을 해석하는지도 확인한다. Logs Explorer에서 서버 줄 하나가 `jsonPayload.runtime.instance`와 JSON의 `severity`를 그대로 가져야 한다. 둘 중 하나라도 없으면 `speely_server_errors`가 영원히 0이고 알림이 오지 않는다. 처음 실제 5xx나 ERROR 줄이 생기면 지표에 점이 찍히는지도 본다. 분류 기록은 `jev-categorization` 버킷에만 보이고 `_Default`에는 없어야 한다(서버가 하루 한 번 쓰므로 다음 날 확인한다). 분류를 한 번 실행한 뒤 `resource.type="http_load_balancer" AND httpRequest.requestUrl:"/api/categories/"`로 찾았을 때 결과가 없어야 한다(같은 시각의 서버 `http.request` 줄은 있어야 한다).

```sh
gcloud compute ssh speely --zone asia-northeast3-a --tunnel-through-iap --command \
  'sudo iptables -L OUTPUT -v --line-numbers | head -5; docker run --rm --network host --user 1000 curlimages/curl -m 3 -sS http://169.254.169.254/ ; echo "exit $?"'
```

### 11. 백업 확인

```sh
gcloud compute ssh speely --zone asia-northeast3-a --tunnel-through-iap --command \
  'sudo systemctl start speely-backup.service; sudo journalctl -u speely-backup -n 20 --no-pager'
gcloud storage ls gs://speely-speely-backups
```

이력 업로드는 `sudo systemctl status speely-privacy-log.path speely-privacy-log.timer`와 `gcloud storage ls gs://speely-speely-backups/privacy-log/`로 확인한다(탈퇴·철회가 없었다면 비어 있다).

종료 코드 2는 새 백업은 만들었지만 일부 오래된 파일을 정리하지 못했다는 뜻이다. 이때 유닛은 실패로 표시된다. 출력의 `skipped`를 확인한다. 복원 절차와 격리(quarantine)는 `docs/features/backup-recovery.md`를 따른다. 버킷 객체는 런타임 계정으로 읽을 수 없다. 내려받기는 소유자 계정으로 한다.

## 엣지 전환: Caddy가 있는 VM → 부하 분산기 (운영 중인 환경, 1회)

이 절은 VM이 고정 IP와 Caddy로 `speely.app`을 직접 서비스하던 운영 환경을 HTTPS 중단 없이 부하 분산기 뒤로 옮기는 순서다. 새로 만드는 환경은 이 절이 필요 없다(기본값 `load_balancer_only`로 처음 설정을 따른다). 단계는 `edge_cutover_stage` 변수 하나로 정한다. 각 단계는 앞 단계의 확인을 마친 뒤에만 진행한다. 모든 apply는 `plan -out`으로 바뀌는 내용을 먼저 읽는다.

| 단계 | apex A 레코드 | VM 고정 IP·Caddy | 하는 일 |
| --- | --- | --- | --- |
| `vm_serves_apex` | VM | 있음 | 부하 분산기·인증서·NAT를 만들고, 인증서가 `ACTIVE`가 되기를 기다린다 |
| `apex_on_load_balancer` | 부하 분산기 | 있음 | A 레코드를 옮기고, 예전 레코드를 캐시한 클라이언트는 계속 Caddy가 받는다 |
| `load_balancer_only` (기본값) | 부하 분산기 | 없음 | VM 고정 IP, 80/443 방화벽, Caddy를 없앤다 |

### 0. 이미지 먼저 배포

새 서버 이미지는 `SPEELY_LISTEN_HOST`를 읽고, 해시된 빌드 파일에만 캐시 헤더를 붙인다. 이 변경을 병합한 커밋에서 먼저 배포한다. 환경 변수가 아직 없으므로 동작은 이전과 같다(127.0.0.1에서 대기).

```sh
infra/scripts/deploy.sh
```

### 1. `vm_serves_apex`: 부하 분산기를 만들고 인증서를 기다린다

`infra/terraform.tfvars`를 다음처럼 고친다.

- `edge_cutover_stage = "vm_serves_apex"`를 넣는다.
- `monthly_budget_amount = 40000`이 있으면 `60000`으로 바꾼다. tfvars 값이 기본값보다 우선하므로 그대로 두면 부하 분산기 비용(약 54,000원) 때문에 정상적인 달에도 100% 알림이 온다.

```sh
terraform -chdir=infra plan -out=production.tfplan
```

계획에서 확인할 것:

- `google_compute_address.web`과 `google_compute_firewall.web`은 `[0]`으로 **이동(moved)**만 하고 다시 만들지 않는다.
- `google_compute_instance.server`는 `~ update in-place`(메타데이터만)다. `-/+`(교체)가 보이면 apply하지 않는다.
- `google_dns_record_set.apex`는 바뀌지 않는다.

```sh
terraform -chdir=infra apply production.tfplan && rm infra/production.tfplan
```

VM은 재부팅해야 새 `user-data`(0.0.0.0 대기, 부하 분산기 대역 iptables, 새 `SPEELY_TRUST_PROXY`)를 읽는다. 재부팅하는 1~2분 동안은 배포 때처럼 서비스가 멈춘다. 사용자가 적은 시간에 한다.

```sh
gcloud compute ssh speely --zone asia-northeast3-a --tunnel-through-iap --command 'sudo reboot'
```

확인(모두 통과해야 다음 단계로 간다):

```sh
gcloud certificate-manager certificates describe speely-apex --format='value(managed.state)'   # ACTIVE (수십 분 걸릴 수 있다)
gcloud compute backend-services get-health speely-dynamic --global   # healthState: HEALTHY
lb_ip="$(terraform -chdir=infra output -raw load_balancer_ip)"
curl -s --resolve "speely.app:443:$lb_ip" https://speely.app/api/health                     # {"ok":true}
curl -sI --resolve "speely.app:443:$lb_ip" https://speely.app/api/health | grep -i cache-control   # no-store
asset="$(curl -s --resolve "speely.app:443:$lb_ip" https://speely.app/ | grep -o '/assets/[^"]*\.js' | head -1)"
curl -sI --resolve "speely.app:443:$lb_ip" "https://speely.app$asset" | grep -iE 'cache-control|^age'  # public, max-age=31536000, immutable (두 번째 요청부터 age)
curl -sI "http://$lb_ip/" -H 'Host: speely.app' | head -1                                     # 301
curl -s https://speely.app/api/health                                                        # {"ok":true} (아직 Caddy 경유)
```

`ACTIVE`가 되지 않으면 `gcloud certificate-manager certificates describe speely-apex`의 `authorizationAttemptInfo`와 `dig CNAME _acme-challenge.speely.app +short`를 확인한다. 이 단계에서는 사용자 트래픽이 아직 Caddy로 가므로 기다려도 서비스에 영향이 없다.

### 2. `apex_on_load_balancer`: A 레코드를 옮긴다

`edge_cutover_stage = "apex_on_load_balancer"`로 바꾸고 plan → apply한다. 계획에는 `google_dns_record_set.apex`의 `rrdatas` 변경만 있어야 한다. VM은 바뀌지 않는다.

```sh
dig A speely.app @8.8.8.8 +short   # = load_balancer_ip
```

A 레코드 TTL은 300초다. 예전 값을 캐시한 클라이언트는 그동안 VM의 Caddy로 계속 접속하고 정상으로 응답받는다. 최소 1시간(일부 확인자가 TTL보다 오래 캐시하는 경우까지) 기다린다.

### 3. `load_balancer_only`: VM을 비공개로 만든다

`edge_cutover_stage`를 지우거나 `"load_balancer_only"`로 둔다. plan에서 확인할 것:

- `google_compute_instance.server`가 `~ update in-place`로 `access_config`만 없앤다(교체 `-/+`이면 멈춘다).
- `google_compute_address.web[0]`, `google_compute_firewall.web[0]`이 삭제된다.

apply한 뒤 Caddy를 멈춘다. 재부팅은 필요 없다. 다음 부팅부터 `user-data`에 Caddy가 없다.

```sh
gcloud compute ssh speely --zone asia-northeast3-a --tunnel-through-iap --command \
  'sudo systemctl stop speely-caddy.service; docker ps --format "{{.Names}}"'   # speely-server만
curl -s https://speely.app/api/health   # {"ok":true}
gcloud compute instances describe speely --zone asia-northeast3-a --format='value(networkInterfaces[0].accessConfigs)'   # 비어 있음
gcloud compute ssh speely --zone asia-northeast3-a --tunnel-through-iap --command \
  'docker run --rm --network host curlimages/curl -sS -m 5 -o /dev/null -w "%{http_code}\n" https://api.typesafe.ai/'   # NAT 경유 송신(응답 코드가 나오면 된다)
```

되돌리기: 2단계에서는 `vm_serves_apex`로 되돌리고 apply하면 A 레코드가 VM으로 돌아간다. 3단계 뒤에 되돌리려면 `apex_on_load_balancer`로 apply하고 VM을 재부팅해 고정 IP와 Caddy를 되살린 다음 `vm_serves_apex`로 A 레코드를 옮긴다. 고정 IP는 새 주소다. Caddy는 데이터 디스크 `caddy/`의 기존 인증서를 그대로 쓰고, 만료가 가까우면 HTTP-01로 다시 받는다.

Caddy 관련 코드(`vm/Caddyfile.tftpl`, cloud-init의 Caddy 유닛, `edge_cutover_stage`)는 전환을 마친 뒤 다음 단계(DB VM 분리) 작업에서 지운다.

## 운영 서버에 연결하는 네이티브 앱 빌드

웹은 같은 출처를 쓰지만, Android와 iOS 앱은 빌드할 때 서버 주소를 넣는다. `scripts/build/native-release.ts`가 `SPEELY_API_ORIGIN` 하나로 다음 두 곳을 함께 설정한다.

- 앱 API 호출: `VITE_API_ORIGIN`
- 네이티브 모델 다운로드: `capacitor.config.json`의 `plugins.NativeModelFiles.apiOrigin`
- 메일 링크를 앱에서 여는 웹 출처: `VITE_PUBLIC_WEB_ORIGIN` (`SPEELY_PUBLIC_WEB_ORIGIN`이 없으면 API 출처와 같다)

인증·비밀번호 재설정 메일 링크(`https://<domain>/#verify=…`, `/#recover=…`)는 Android App Links로 설치된 앱에서 열린다. 서버는 `android_app_link_fingerprints`에 넣은 서명 인증서 지문으로 `/.well-known/assetlinks.json`을 내보내고, 앱 매니페스트는 빌드 스크립트가 웹 자산에 넣은 출처(`.cache/native-web-origin`)의 `/` 경로를 검증 대상으로 선언한다. 디버그 빌드는 `SPEELY_PUBLIC_WEB_ORIGIN`을 줄 때만 링크를 받는다. 지문이 비어 있으면 파일을 내보내지 않고, 앱이 없거나 검증되지 않으면 링크는 브라우저의 웹에서 그대로 열린다. iOS는 `ios_app_link_app_ids`로 `apple-app-site-association`만 내보내며, 앱의 Associated Domains 권한은 Apple 팀이 정해진 뒤 추가한다.

```sh
SPEELY_NATIVE_PLATFORM=android SPEELY_API_ORIGIN=https://speely.app npx tsx scripts/build/native-release.ts
SPEELY_NATIVE_PLATFORM=ios     SPEELY_API_ORIGIN=https://speely.app npx tsx scripts/build/native-release.ts
```

스토어 제출 절차는 `docs/status/store-submission.md`를 따른다.

## (선택) GitHub Actions 키리스 배포

`enable_github_deploy = true`와 `github_repository = "owner/name"`을 설정하고 apply한다. 그러면 다음이 만들어진다.

- Workload Identity 풀과 공급자: 해당 저장소의 `github_deploy_ref` 브랜치만 허용
- `speely-deploy` 서비스 계정. 권한은 다음과 같다.
  - 이미지 push
  - VM OS Login(admin)
  - IAP 터널
  - compute 조회

워크플로에서는 아래처럼 인증한 뒤 `infra/scripts/deploy.sh`와 같은 단계를 실행한다.

```yaml
permissions: { id-token: write, contents: read }
steps:
  - uses: google-github-actions/auth@v2
    with:
      workload_identity_provider: <terraform output github_workload_identity_provider>
      service_account: <terraform output github_deploy_service_account>
```

## 운영 메모

- 서버 로그는 `sudo journalctl -u speely-server`로 본다. 인증서 상태는 `gcloud certificate-manager certificates describe speely-apex`, 백엔드 상태는 `gcloud compute backend-services get-health speely-dynamic --global`로 본다. 관리형 인증서는 Google이 자동으로 갱신한다.
- 부하 분산기 요청 로그는 `gcloud logging read 'resource.type="http_load_balancer"' --freshness=1h --limit=20`으로 본다.
- 서버 로그는 `gcloud logging read 'logName="projects/<project>/logs/cos_containers" AND jsonPayload.runtime.instance:*' --freshness=1h --limit=20`으로 본다. 앱은 5xx 오류 메시지 끝에 "오류 번호"로 응답 `x-trace-id`의 앞 8자리(16진수)를 보여 준다. 사용자가 알려 준 이 8자리는 Logs Explorer에서 `trace:"<8자리>"`로 찾는다(`:`는 부분 일치라 `projects/…/traces/<32자리>`에 걸린다). 항목의 추적 링크를 열면 Cloud Trace waterfall이 나온다.
- COS는 부팅할 때마다 `/etc`를 초기화하고 cloud-init(`user-data`)을 다시 적용한다. Terraform이 `user-data`를 바꾸면 메타데이터는 바로 갱신되지만, 반영하려면 VM을 재부팅해야 한다: `sudo reboot`.
- 데이터 디스크 `speely-data`에는 `prevent_destroy`가 걸려 있다. `terraform destroy`로 원장을 지울 수 없다.
- 백업 실패 알림은 아직 없다. 업타임 알림은 `alert_email`을 설정할 때만 동작한다.
