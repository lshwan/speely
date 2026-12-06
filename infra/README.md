# Speely 운영 인프라 (GCP, Terraform)

이 디렉터리는 운영 환경 하나를 Terraform으로 정의한다. 대상은 GCP 프로젝트 `speely`(번호 319912985421, 결제 계정 연결됨, 통화 KRW), 리전 `asia-northeast3`(서울)이고, 도메인은 변수 `domain` 하나로 정한다(`speely.app`). 이 저장소의 어떤 작업도 리소스를 만들거나 배포하지 않는다. 아래 명령 중 `apply`, 버킷 생성, 배포는 사용자가 직접 실행한다. 이 단계들은 과금이 발생하고 서비스를 공개한다.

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
                                              │ 비공개 VPC, tcp 5432 (태그 speely → speely-database만)
                                              ▼
                    speely-database e2-micro VM (Container-Optimized OS, 외부 IP 없음, 고정 내부 IP)
                                   ├─ speely-database 컨테이너: PostgreSQL 17, 역할 speely · 데이터베이스 speely · 스키마 ledger
                                   └─ 영구 디스크 /mnt/disks/speely-database: postgres/ (데이터 디렉터리)
VM의 송신: Google API(Artifact Registry, Secret Manager, GCS, 로그)는 비공개 Google 액세스,
          Jev·Resend·COS 업데이트·수집기와 Postgres 이미지(Docker Hub, 처음 한 번)는 Cloud NAT. 수신은 부하 분산기 대역의 8787과 IAP SSH뿐이다.
SSH는 IAP 경유만 허용(35.235.240.0/20 → 22). OS Login 사용. 프로젝트 SSH 키는 차단.
```

- **엣지**: 전역 외부 애플리케이션 부하 분산기(`EXTERNAL_MANAGED`)가 TLS를 끝내고 VM으로 HTTP를 보낸다. 백엔드는 인스턴스 그룹 하나이고, `edge.tf`의 `server_backend_group` 한 곳에서 정한다. 나중에 관리형 인스턴스 그룹(MIG)으로 바꿀 때는 이 값만 바꾼다. 헬스 체크는 8787의 `/api/health`를 10초마다 확인한다.
- **CDN 범위**: CDN은 `/assets/*`(Vite가 내용 해시로 이름을 붙인 빌드 파일)를 받는 백엔드에만 켜져 있다. 캐시 모드는 `USE_ORIGIN_HEADERS`라서 서버가 `public`으로 표시한 응답만 저장한다. 서버는 웹 빌드의 `assets/` 안 파일에만 `Cache-Control: public, max-age=31536000, immutable`을 붙인다(`server/static-web.ts`). 그 밖의 모든 응답(API, 모델 다운로드, `index.html`, `speely-sw.js`, 오류)은 `no-store`다. `/api/*`, `/models/*`, 쿠키·세션·원장 자료는 라우팅에서 CDN이 없는 백엔드로 가고, 헤더에서도 `no-store`다. 두 조건이 모두 깨져야 캐시된다. 쿼리 문자열은 캐시 키에 넣지 않는다. 동적 압축(`AUTOMATIC`)은 CDN 백엔드에서만 동작하므로 API 응답은 압축하지 않고 보낸다.
- **Cloud Armor**: 기본값은 정책 없음(₩0)이다. 정책을 만든 뒤 `variables.tf`의 `cloud_armor_policy` 기본값을 정책 이름으로 바꾸고 apply하면 두 백엔드에 함께 붙는다.
- **클라이언트 IP**: 부하 분산기는 클라이언트가 보낸 `X-Forwarded-For` 뒤에 `<클라이언트 IP>, <부하 분산기 IP>`를 붙이고, Google 프런트엔드 대역(35.191.0.0/16, 130.211.0.0/22)에서 VM에 연결한다. 그래서 `SPEELY_TRUST_PROXY`는 이 두 대역과 부하 분산기 전역 IP만 신뢰한다(`locals.tf`의 `trusted_proxies`). Fastify는 오른쪽부터 신뢰하는 주소를 건너뛰고 처음 만나는 신뢰하지 않는 주소를 클라이언트로 본다. 클라이언트가 앞에 적은 값은 그보다 왼쪽에 있으므로 요청 제한 키를 바꿀 수 없다. 대역 밖의 주소에서 직접 연결하면 그 주소 자체가 클라이언트다(`tests/server/api.test.ts`). 대역을 빼면 모든 사용자가 프런트엔드 IP 하나로 묶이고, 홉 수(숫자)로 신뢰하면 대역 밖 연결이 IP를 위조할 수 있다.
- **연결 유지**: 부하 분산기의 백엔드 keepalive는 600초다. 서버가 먼저 연결을 닫으면 재사용과 겹쳐 502가 날 수 있어서 서버 keepalive를 620초로 둔다(`server/app.ts`).
- **응답 시간 제한**: HTTP에서 백엔드 시간 제한은 첫 바이트가 아니라 응답 전체에 적용된다. 동적 백엔드는 약 640 MB 모델 다운로드를 위해 1,800초다. Jev 호출은 서버 안에서 20초로 끊는다. 해시된 빌드 파일 백엔드는 기본 30초다.

- **DNS**: Cloud DNS 영역에 apex A 레코드를 둔다. 값은 부하 분산기 전역 IP다. 인증서용 DNS 승인 CNAME(`_acme-challenge.<domain>`)도 이 영역에 둔다. Resend의 DKIM TXT와 발신용 CNAME(`send`, `rsend`) 레코드는 `variables.tf`의 기본값으로 만든다.
- **이미지**: Artifact Registry `asia-northeast3-docker.pkg.dev/<project>/speely/server`에 저장한다. 배포는 `<git sha>` 태그와 `production` 태그를 함께 올리고, VM은 시작할 때마다 `production`을 받는다. 정리 정책(`registry.tf`)은 `production` 태그가 붙은 이미지를 오래되어도 지우지 않는다. VM이 시작할 때마다 이 태그를 받으므로, 지워지면 다음 재시작이 pull에서 실패한다(30일이 지난 운영 이미지가 이렇게 지워진 적이 있다). 그 밖에는 최근 빌드 약 5개(버전 15개: buildx 푸시 하나가 인덱스·amd64 매니페스트·attestation 세 버전이다)를 남기고, 나머지는 태그와 상관없이 30일이 지나면 지운다. 이 보호는 `tests/tooling/registry-cleanup-policy.test.ts`가 지킨다. 스테이징도 같은 정책을 쓴다.
- **데이터베이스 VM**: 원장을 옮겨 갈 PostgreSQL 서버다(`database.tf`). 서버와 야간 백업이 어느 원장을 여는지는 변수 `ledger_database`(`sqlite` 기본값, `postgres`)가 정한다. 전환과 되돌리기는 [원장을 Postgres로 옮기기](#원장을-postgres로-옮기기)를 따른다. 전환 전까지 이 VM의 데이터베이스는 비어 있다.
  - 수신은 두 겹으로 막는다. VPC 방화벽은 앱 VM 태그(`speely`)에서 오는 5432만 받고, VM의 iptables는 앱 서브넷에서 고정 내부 IP의 5432로 오는 것만 받는다. `pg_hba.conf`는 앱 서브넷의 역할 `speely`가 데이터베이스 `speely`에 비밀번호(scram-sha-256)로 접속하는 것만 허용한다. 슈퍼유저 `postgres`는 컨테이너 안에서 `postgres` OS 사용자로만(peer) 접속한다. 이미지가 처음 초기화할 때 요구하는 슈퍼유저 비밀번호는 시작할 때마다 무작위로 만들고 어디에도 두지 않는다.
  - 처음 빈 디스크로 시작할 때 `vm/database/create-ledger.sh`가 역할 `speely`(슈퍼유저·DB 생성·역할 생성 권한 없음), C 정렬·UTF-8 데이터베이스 `speely`, 그 안의 유일한 스키마 `ledger`를 만든다. 서버의 Postgres 어댑터는 이 정렬·인코딩과 스키마가 있어야만 연다.
  - 로그에는 오류 문장과 SQL이 남지 않는다(`log_min_messages=log`, `log_min_error_statement=panic`, `log_error_verbosity=terse`). 오류 문장에 원장 값(이메일, 가맹점명)이 들어갈 수 있기 때문이다. 시작·종료·체크포인트와 접속 거부(역할·데이터베이스 이름과 앱 VM의 내부 IP)만 남는다. 오류는 서버 로그가 코드로 남긴다.
  - 앱 VM과 데이터베이스 VM 사이는 VPC 안의 평문 연결이다.
  - 이미지는 Docker Hub의 `postgres:17.10-bookworm`을 digest로 고정해 Cloud NAT로 처음 한 번 받는다. postgres uid(999)는 iptables 규칙 때문에 메타데이터 서버에 닿지 않는다.
- **비밀값**: Secret Manager에 빈 슬롯 4개를 만든다. 값은 Terraform 파일과 state를 거치지 않는다.

  | 슬롯 | 컨테이너 환경변수 | 사용처 |
  | --- | --- | --- |
  | `typesafe-api-key` | `TYPESAFE_API_KEY` | 서버(Jev: 카드 원문 읽기, 표 열 제안, 카테고리, 가계부 질문, 디자인 요청 확인). 값이 없으면 운영 환경의 카드 원문 읽기가 실패한다. |
  | `resend-api-key` | `SPEELY_MAIL_API_KEY` | 서버(인증·복구 메일) |
  | `backup-key` | `SPEELY_BACKUP_KEY` | 백업 작업만(서버에는 주입하지 않음) |
  | `database-password` | `SPEELY_DATABASE_PASSWORD` | 데이터베이스 VM(역할 `speely`를 처음 만들 때). 서버는 Postgres로 전환한 뒤에 접속에 쓴다. |

  서버 컨테이너(uid 1000, 호스트 네트워크)는 호스트 iptables 규칙 때문에 메타데이터 서버의 HTTP 포트에 접근할 수 없다. 그래서 서비스 계정 토큰을 만들어 `backup-key`를 읽거나 버킷에 쓸 수 없다. DNS(같은 주소의 53번 포트)는 그대로 쓸 수 있다. 백업 컨테이너는 네트워크 없이 실행된다.

  VM은 부팅하거나 재시작할 때 메타데이터 토큰으로 값을 읽는다. 읽은 값은 tmpfs(`/run`)에 0600 권한으로만 쓴다.
- **런타임 서비스 계정** `speely-runtime`이 가진 권한:
  - 위 네 비밀값 읽기
  - 이미지 pull
  - 백업 버킷 객체 생성(`objectCreator`: 읽기·덮어쓰기·삭제 불가)
  - 로그·지표 쓰기
  - 추적 쓰기(`roles/cloudtrace.agent`): 수집기 컨테이너만 쓴다. 서버 uid는 메타데이터 서버에 닿지 않으므로 이 권한을 쓸 수 없다.
- **데이터베이스 서비스 계정** `speely-database`이 가진 권한: `database-password` 읽기, 로그 쓰기. 백업 버킷과 이미지 저장소에는 권한이 없다.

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
  - `SPEELY_TRUST_PROXY=35.191.0.0/16,130.211.0.0/22,<부하 분산기 IP>`: 위 **클라이언트 IP** 참고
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
  - VM의 `google-logging-enabled`는 켜 둔다. 컨테이너 stdout/stderr가 `cos_containers` 로그로 간다. 헬스 체크 로그와 Cloud NAT 로그는 끈다.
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
  - 한 요청이 부하 분산기 → 서버 요청 span → 세션 확인(`auth.session_check`), 데이터베이스 트랜잭션(`database.transaction`, 앞선 트랜잭션을 기다린 시간 포함), Jev·Resend 호출(`jev.request`, `mail.send`, 상대에게 `traceparent`를 보낸다), 모델 다운로드 스트리밍(`model.download_stream`)으로 한 waterfall에 나온다. 1시간마다의 삭제·철회 이력 전달은 요청과 별개의 작업으로 기록된다. 부하 분산기 자체는 span을 만들지 않으므로, 서버 요청 span의 부모는 부하 분산기 요청 로그 항목으로 이어진다.
  - span 속성도 허용 목록만 내보낸다(메서드, 경로 패턴, 상태, 계정·가계부 ID, 대상 호스트, Jev 기능·토큰 수, 결과, 크기). 예외 이벤트와 상태 메시지는 내보내기 전에 지운다.
  - 서버 컨테이너(uid 1000)는 메타데이터 서버에 막혀 있어 직접 Cloud Trace에 쓸 수 없다. 이 차단을 유지하려고 서버는 루프백의 OTLP/HTTP 수집기(`speely-otel-collector`, uid 10001, `otel/opentelemetry-collector-contrib` 0.162.0을 digest로 고정)로 보낸다. 수집기만 VM의 서비스 계정으로 `roles/cloudtrace.agent`를 쓴다. 수집기가 꺼져 있어도 서버는 계속 동작하고 span만 버린다.
  - **무료 한도 추정**: Cloud Trace는 월 250만 span까지 무료다. API 요청 하나가 span 2~5개(요청, 세션 확인, 트랜잭션, 외부 호출)를 만든다. 헬스 체크는 표본에서 뺀다. 하루 1만 요청이면 월 약 60만~150만 span이라 샘플링 1.0으로도 한도 안이다. 넘을 것 같으면 `trace_sample_ratio`를 낮춘다. 로그의 추적 ID는 표본과 관계없이 항상 남는다.
- **오류 알림**: 로그 기반 지표 `speely_server_errors`가 서버 컨테이너의 ERROR 이상 줄(5xx 응답과 처리하지 못한 오류)을 센다. `alert_email`을 설정하면 5분 동안 `server_error_alert_threshold`(기본 0)를 넘을 때 같은 메일로 알린다.
- **감시**:
  - `/api/health` 업타임 체크를 5분마다 실행하고, `"ok":true`가 응답에 있는지 확인한다.
  - `alert_email`을 설정하면 장애 알림 메일을 보낸다.
  - 예산 기본값은 월 **80,000원**이다(`monthly_budget_amount`). 50/90/100%(40,000/72,000/80,000원)에 도달하면 결제 계정의 관리자·사용자 이메일로 알림이 간다. 데이터베이스 VM을 포함한 예상 지출은 약 69,800원이므로 90% 알림은 예상을 넘기기 시작했다는 뜻이고, 100% 알림은 예상보다 많이 썼다는 뜻이다.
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
| Cloud NAT 게이트웨이 (VM 2대, VM당 $0.0014/h) | 2.04 | 2,960 |
| Cloud NAT 외부 IP 1개 (자동 할당, $0.005/h) | 3.65 | 5,290 |
| Cloud NAT 처리 데이터 ($0.045/GiB, Jev·Resend 약 1 GiB) | 0.05 | 70 |
| pd-standard 10 GB 부팅 + 10 GB 데이터 ($0.052/GB) | 1.04 | 1,510 |
| 데이터베이스 VM: e2-micro 온디맨드 | 7.84 | 11,370 |
| 데이터베이스 VM: pd-standard 10 GB 부팅 + 10 GB 데이터 | 1.04 | 1,510 |
| Cloud DNS 영역 1개 + 질의 | 0.20 | 290 |
| 송신: 웹/API 약 5 GB | 0.60 | 870 |
| 송신: 모델 다운로드 한도 8 GiB를 모두 쓸 때 | 1.03 | 1,490 |
| Cloud CDN (캐시 조회 $0.0075/1만 건, 해시된 빌드 파일만) | <0.05 | <70 |
| GCS 백업 (1 GB 미만, 7일) | <0.05 | <70 |
| Certificate Manager (인증서 100개까지 무료), Artifact Registry (0.5 GB 무료 이내), Secret Manager (활성 버전 6개 무료 이내), 업타임 체크·예산·로그 무료 한도 | 0 | 0 |
| **합계 (부가세 전)** | **≈43.8** | **≈63,500** |
| **합계 (부가세 10% 포함)** | | **≈69,800** |

데이터베이스 VM(VM, 디스크, Cloud NAT의 VM당 요금)이 부가세 포함 월 약 15,800원을 더한다. 합계는 `monthly_budget_amount` 기본값 80,000원 안이므로 100% 예산 알림은 다시 과다 지출을 뜻한다.

가장 큰 항목은 부하 분산기 전달 규칙(고정 월 약 26,500원)이다. 트래픽이 거의 없어도 나간다. VM에는 고정 IP가 없지만 Cloud NAT IP가 같은 값(월 5,290원)을 쓴다.

| 선택지 | 부가세 포함 월 예상 | 비고 |
| --- | ---: | --- |
| `machine_type = "e2-small"` (2 GB RAM, $15.69) | ≈82,300원 | 메모리가 부족해질 때. 예산도 함께 올린다. |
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
2. 버전 관리가 켜진 `gs://speely-tfstate`를 만든다. 이 버킷 이름은 `versions.tf`의 `backend "gcs"`에 적혀 있다.

### 3. 변수

운영 환경이 쓰는 설정값(프로젝트, 도메인, 머신 유형, 예산, Resend DNS 레코드, 로그·추적, 모델 한도 등)은 모두 `variables.tf`의 기본값으로 git에 있다. 저장소가 운영 환경의 기준이다. 설정을 바꾸려면 기본값을 고치는 PR을 낸다. `terraform.tfvars`에 설정값을 덮어쓰면 저장소와 운영 환경이 달라지므로 넣지 않는다.

git 밖에 두는 입력은 다음뿐이다.

| 입력 | 어디에 | 이유 |
| --- | --- | --- |
| `billing_account_id` | `infra/terraform.tfvars`(git 제외) | 결제 계정 ID다. 예산 하나에만 쓰는 계정 식별자라 저장소에 두지 않는다. |
| `alert_email` | `infra/terraform.tfvars`(git 제외) | 개인 메일 주소다. 비우면 업타임·오류 알림을 보내지 않는다. 운영 환경은 이 값을 설정해 두었다. |
| Typesafe·Resend API 키, 백업 키 | Secret Manager(아래 7번) | 비밀값이다. Terraform은 비밀 슬롯만 만들고 값은 모른다. |
| 사용자 인증 | `gcloud auth application-default login` | 사람마다 다르다. |

```sh
cp infra/terraform.tfvars.example infra/terraform.tfvars
# billing_account_id와 alert_email을 채운다.
```

### 4. init, plan, apply

state 버킷을 `-backend-config=backend.hcl`로 지정해 init한 기존 작업 공간은 `terraform -chdir=infra init -reconfigure`를 한 번 실행하고 `infra/backend.hcl`을 지운다. 버킷과 prefix가 같으므로 state는 옮겨지지 않는다.

```sh
terraform -chdir=infra init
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
2. Resend가 보여 주는 DNS 레코드를 `infra/variables.tf`의 기본값으로 옮긴다. 공개 DNS 값이라 비밀이 아니다.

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
openssl rand -hex 32 | tr -d '\n' | gcloud secrets versions add database-password --data-file=-
```

`database-password`는 데이터베이스 VM이 빈 디스크로 처음 시작할 때 역할 `speely`의 비밀번호가 된다. 그 뒤에 새 버전을 넣어도 역할의 비밀번호는 바뀌지 않는다. 교체는 운영 메모의 절차를 따른다.

`backup-key`를 잃으면 백업을 복원할 수 없다. 만든 직후 한 번 확인해서 비밀번호 관리자에 따로 보관한다.

```sh
gcloud secrets versions access latest --secret=backup-key
```

키를 교체해도 이전 키로 만든 백업은 자동으로 지워지지 않는다. 버킷의 7일 규칙으로만 지워진다.

### 8. (선택) 기기 디자인 모델 파일

이 파일은 기기 디자인 AI만 쓴다. 없으면 디자인 AI를 쓸 수 없고 직접 편집과 그 밖의 기능은 동작한다.

URL은 `/models/extractor.gguf`지만, 서버가 실제로 읽는 파일은 영구 디스크 `models/` 아래의 고정 이름 파일이다. 그 이름은 `server/model/model-downloads.ts`의 `registerModelDownloads` 안 `filename` 한 곳에서 정해진다. 현재 값은 `hf_Qwen_Qwen3-0.6B.Q8_0.gguf`다. 설치 전에 `grep -n "const filename=" server/model/model-downloads.ts`로 현재 이름을 확인한다. 다른 이름으로 두면 모든 모델 다운로드가 503으로 실패한다. 모델 가중치는 git과 이미지에 넣지 않는다.

VM의 `/tmp`는 작은 tmpfs라 640 MB 파일이 들어가지 않는다. 그래서 데이터 디스크의 업로드 디렉터리에 복사하고, 같은 디스크 안에서 `models/`로 옮긴다.

```sh
model_file="$(sed -n "s/.*const filename='\([^']*\)'.*/\1/p" server/model/model-downloads.ts)"   # hf_Qwen_Qwen3-0.6B.Q8_0.gguf
upload=/mnt/disks/speely/model-upload
gcloud compute ssh speely --zone asia-northeast3-a --tunnel-through-iap --command \
  "sudo install -d -m 0700 -o \"\$USER\" $upload"
gcloud compute scp --zone asia-northeast3-a --tunnel-through-iap ".models/$model_file" "speely:$upload/$model_file"
checksum="$(shasum -a 256 ".models/$model_file" | cut -d' ' -f1)"
gcloud compute ssh speely --zone asia-northeast3-a --tunnel-through-iap --command \
  "echo '$checksum  $upload/$model_file' | sha256sum -c - && sudo chown 1000:1000 $upload/$model_file && sudo chmod 0644 $upload/$model_file && sudo mv -f $upload/$model_file /mnt/disks/speely/models/$model_file && sudo rmdir $upload"
```

SHA-256이 다르면 `sha256sum -c`가 실패해 설치하지 않는다. 그때는 `sudo rm -r /mnt/disks/speely/model-upload`로 지우고 다시 복사한다.

### 9. 배포

```sh
infra/scripts/deploy.sh
curl -s https://speely.app/api/health      # {"ok":true}
```

`deploy.sh`는 다음 순서로 동작한다.

1. 커밋된 `HEAD`의 `server/policy-pages/`에 `[확인 필요]` 자리표시가 남아 있으면 아무것도 하지 않고 멈춘다.
2. 커밋된 `HEAD`로 `linux/amd64` 이미지를 빌드한다.
3. `<sha>`와 `production` 태그로 푸시한다.
4. IAP SSH로 `speely-server`를 재시작한다. VM은 재시작할 때 새 이미지를 받는다.

재시작은 이미 받아 둔 레이어를 다시 쓰므로 바뀐 레이어만 받고 곧 끝난다. 이미지 pull은 시작 단계(`ExecStartPre`) 안에 있으므로 `TimeoutStartSec`(`locals.tf`의 `container_start_timeout`, 10분)이 그 시간을 묶는다. 아래 **부팅** 참고.

작업 트리가 아니라 커밋된 `HEAD`만(`git archive`) 빌드하므로, 커밋하지 않은 파일은 이미지에 들어가지 않는다. 롤백하려면 이전 sha 이미지를 `production`으로 다시 태그하고 푸시한 뒤 재시작한다.

```sh
gcloud artifacts docker tags add <image>:<old sha> <image>:production
```

`production` 태그가 레지스트리에서 사라졌는데 VM은 아직 그 이미지로 돌고 있다면, VM을 재시작하기 전에 VM의 로컬 이미지를 되올린다. IAP SSH로 VM에서 `sudo docker save <image>:production > /tmp/server.tar`로 저장해(리디렉션이라 파일 주인이 접속한 사용자라서 scp로 읽을 수 있다) `gcloud compute scp --tunnel-through-iap`로 가져온 뒤, 로컬에서 `docker load -i server.tar`와 `docker push <image>:production`을 한다. 마지막으로 VM의 `sudo docker image inspect --format '{{.Id}}' <image>:production`과 레지스트리 매니페스트의 `config.digest`(`docker buildx imagetools inspect --raw <image>:production`)가 같은지 확인한다. 같으면 운영이 도는 이미지와 같다.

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

## 원장을 Postgres로 옮기기

전환은 서버를 잠시 멈추고 한 번에 한다. 실제 인프라에서 실행하기 전에 사용자의 승인을 받는다. 아래 `<database_address>`는 `terraform output -raw database_address`(내부 IP:5432)다.

### 준비 (전환 전, 서버는 SQLite 그대로)

1. 데이터베이스 VM이 적용돼 있고(`sudo journalctl -u speely-database`), `database-password`에 버전이 있다(7단계).
2. 이 변경이 들어간 이미지를 배포한다(9단계). 이미지에 복사 도구(`copy-ledger-to-postgres.ts`)와 `backup-retention.ts rotate-postgres`가 들어 있다.
3. `ledger_database = "sqlite"`인 채로 이 변경을 `terraform apply`한다. `user-data`가 바뀌므로(`/etc/speely/ledger.env`, 백업 스크립트) 앱 VM을 한 번 재부팅하고, 11단계로 SQLite 백업이 그대로 도는지 확인한다. 이렇게 하면 전환 당일에는 변수 하나만 바뀐다.

앱 VM 안에서 서버 이미지로 운영 도구를 돌리는 방법(데이터베이스는 앱 VM에서만 닿는다):

```sh
gcloud compute ssh speely --zone asia-northeast3-a --tunnel-through-iap
sudo -i
source /etc/speely/host.env
bash /etc/speely/fetch-secrets.sh /run/speely-operator.env SPEELY_DATABASE_PASSWORD=database-password
run_tool() {
  docker run --rm --network host --read-only --tmpfs /tmp --user "$APP_UID:$APP_UID" \
    --env-file /run/speely-operator.env \
    -e SPEELY_DATABASE_URL="postgres://speely@<database_address>/speely" -e SPEELY_DATABASE_SCHEMA=ledger \
    -v "$DATA_MOUNT/ledger:$LEDGER_DIRECTORY" "$SERVER_IMAGE" tsx "$@"
}
# 끝나면: rm -f /run/speely-operator.env
```

### 전환

1. 서버와 백업 타이머를 멈춘다: `systemctl stop speely-backup.timer speely-server.service`.
2. 멈춘 상태의 마지막 SQLite 백업을 만든다: `systemctl start speely-backup.service`, `journalctl -u speely-backup -n 20 --no-pager`. 버킷에 새 파일이 올라갔는지 확인한다.
3. 원장을 복사한다: `run_tool scripts/operations/copy-ledger-to-postgres.ts "$LEDGER_FILE"`.
   - 원본은 읽기 전용으로 열어 바꾸지 않는다. 대상 스키마 `ledger`가 비어 있어야 한다.
   - 버전이 최신이 아닌 원장, NUL 문자가 든 텍스트(표·열·행 수만 출력), 모르는 표, 이미 행이 있는 대상은 거부한다. 표마다 행 수와 SHA-256을 대조한 뒤에만 커밋하고, 어긋나면 아무것도 남기지 않는다.
   - 종료 코드 0과 출력의 표별 행 수를 확인해 기록한다. 출력에는 행 내용이 없다.
4. `rm -f /run/speely-operator.env`.
5. `terraform.tfvars`에 `ledger_database = "postgres"`를 넣고 `terraform plan`을 본다. 앱 VM(`google_compute_instance.server`)의 메타데이터 제자리 갱신만 있어야 한다. `terraform apply` 뒤 앱 VM에서 `sudo reboot`.
6. 확인:
   - `journalctl -u speely-server`의 `server.started`에 `"database":"postgres"`가 있다. `/api/health`가 응답하고, 로그인과 거래 조회가 된다.
   - `systemctl start speely-backup.service`로 Postgres 백업을 한 번 만들고, 버킷에 새 파일이 올라갔는지 본다. 그다음 `docs/features/backup-recovery.md`의 운영 백업 복원 훈련을 돌린다(복원본은 SQLite로 나온다).
   - `$DATA_MOUNT/ledger/speely.sqlite`는 그대로 남는다. 되돌리기에 쓰므로 지우지 않는다.

### 되돌리기

- **서버가 아직 Postgres로 한 번도 시작하지 않았을 때**(1~5단계에서 멈췄을 때: 복사가 실패했거나, plan이 예상과 달라 apply 전에 멈췄을 때): `ledger_database`가 이미 `postgres`라면 `sqlite`로 되돌려 apply하고 재부팅한다. 아니면 `systemctl start speely-server.service speely-backup.timer`로 다시 연다. SQLite 파일은 복사 때 바뀌지 않았으므로 전환 전과 같다. 다시 전환하려면 데이터베이스 VM의 psql(운영 메모)에서 `DROP SCHEMA ledger CASCADE; CREATE SCHEMA ledger AUTHORIZATION speely;`로 대상을 비운다. 복사 도구는 행이 있는 대상을 거부한다.
- **서버가 Postgres로 한 번이라도 시작한 뒤**(5단계의 재부팅 이후, 6단계의 확인 중을 포함해): 로그인 하나도 쓰기이므로 쓰기가 없었다고 가정하지 않고 항상 이 경로를 쓴다. 전환 전 SQLite 파일로 그냥 돌아가면 그 뒤의 거래·계정·동의 변경이 조용히 사라진다. 서버를 멈추고 `systemctl start speely-backup.service`로 최신 Postgres 백업을 만든다. 그 백업을 `docs/features/backup-recovery.md`의 복원 절차(복원, 대조, `reconcile`)로 새 SQLite 파일에 복원한다. 복원은 세션과 초대를 폐기하므로 사용자는 다시 로그인한다. 기존 `speely.sqlite`는 다른 이름으로 보관한다. 옆에 `speely.sqlite-wal`이나 `-shm`이 남아 있으면 같은 이름 규칙으로 함께 옮긴다. 남겨 두면 SQLite가 그 내용을 같은 경로의 복원본에 덮어쓴다. 그다음 복원본을 `$DATA_MOUNT/ledger/speely.sqlite`(소유자 `$APP_UID`, 0600)에 둔다. 그다음 `ledger_database = "sqlite"`로 apply하고 재부팅한다.

## 스테이징 (인수테스트)

스테이징은 GCP 프로젝트 `speely-staging`에 운영과 같은 `infra/`를 잠깐 올려 인수테스트를 돌리고, 시간당 과금되는 자원을 모두 지우는 환경이다. 만드는 데 오래 걸리고 거의 무료인 자원 몇 가지는 다음 실행을 위해 남긴다(아래 **남겨 두는 자원**). 목적과 규칙은 `docs/process/environments.md`에 있다. 진입점은 하나다: `infra/scripts/staging.sh`.

### 운영과 나누는 방법

- Terraform 코드는 운영과 같다. `infra/staging/`의 override 파일(`staging_override.tf`)과 `staging.tfvars`만 더한다. 스크립트가 `infra/*.tf`, `infra/vm/`, 잠금 파일, `infra/staging/*.tf`를 git에 올라가지 않는 `.cache/staging-infra/config/`에 모아 그곳에서 Terraform을 돌린다.
- override는 그 복사본에서만 local backend(`.cache/staging-infra/terraform.tfstate`)를 쓰고, 두 디스크의 `prevent_destroy`를 끄고, 백업 버킷에 `force_destroy`를 켠다. `infra/` 자체의 GCS backend와 `prevent_destroy`는 그대로다. `infra/`에 `*_override.tf`가 있으면 스크립트가 멈춘다. 이 파일을 `infra/`로 복사하지 않는다.
- 모든 gcloud 호출은 `CLOUDSDK_CORE_PROJECT=speely-staging`로 스테이징을 향한다. 운영 프로젝트에 쓰는 것은 아래 DNS 위임 레코드 하나뿐이다.

### 준비 (사용자가 직접)

- `gcloud auth login`. 계정에 `speely-staging`의 소유자 권한, 운영 프로젝트 `speely`의 DNS 관리자 권한(영역 `speely`), 운영 Artifact Registry 읽기 권한이 있어야 한다. `speely-staging`에는 결제 계정이 연결되어 있어야 한다.
- 로컬 도구: Terraform, Docker(buildx), jq, dig, openssl, `npm ci`를 마친 저장소.
- 업그레이드 리허설용: 운영 서버 이미지가 기록한 커밋(`SPEELY_RELEASE`)이 이 저장소에 있어야 한다. 없으면 up이 `git fetch origin`을 한 번 한다. 운영은 `main`에서 승격하고 후보는 `dev`에서 나오므로, 그 커밋이 이 체크아웃의 조상일 필요는 없다. 그 커밋의 Android 디버그 앱과 시뮬레이터용 iOS 앱을 이 Mac에서 빌드하므로 `phone` 단계와 같은 Android SDK와 JDK, `ios` 단계와 같은 Xcode와 iOS 18.3 시뮬레이터 런타임이 필요하다.
- 스테이징 전용 키 두 개. 운영 키 값은 쓰지 않는다. 각 키는 환경변수가 있으면 그것을, 없으면 macOS 키체인을 읽는다. 둘 다 없으면 무엇도 만들기 전에 멈춘다.

| 키 | 환경변수 | 키체인 서비스 이름 |
| --- | --- | --- |
| Typesafe(Jev) | `SPEELY_STAGING_TYPESAFE_API_KEY` | `speely-staging-typesafe-api-key` |
| Resend | `SPEELY_STAGING_RESEND_API_KEY` | `speely-staging-resend-api-key` |

키체인에는 값이 명령줄에 남지 않도록 프롬프트로 넣는다(`-w`를 마지막에 두면 값을 묻는다):

```sh
security add-generic-password -a "$USER" -s speely-staging-typesafe-api-key -w
security add-generic-password -a "$USER" -s speely-staging-resend-api-key -w
```

up 단계는 키를 stdin으로만 `gcloud secrets versions add --data-file=-`에 넘기고, 출력하거나 파일·tfvars에 쓰지 않는다. Resend 키는 전체 권한(full access) 키여야 한다. 서버가 그 키로 메일을 보내고, `acceptance` 단계가 같은 키를 인수테스트 프로세스의 환경변수 `SPEELY_ACCEPTANCE_RESEND_API_KEY`로만 넘겨 보낸 인증·복구 메일을 Resend에서 다시 읽는다. 키가 없으면 `acceptance` 단계는 어떤 케이스도 돌리기 전에 멈춘다. `backup-key`와 `database-password`는 운영과 같은 방법(`openssl rand -hex 32`)으로 새로 만든다. 같은 실행에서 up을 다시 돌리면 VM이 이미 쓰는 두 값은 그대로 둔다. 새 값을 넣을 때마다 그 비밀의 이전 버전은 폐기(destroy)한다. 사용 중지(disable)한 버전도 과금되기 때문이다.

- (선택) `SPEELY_STAGING_ALERT_EMAIL`: 업타임·오류 알림을 받을 주소. 없으면 알림 채널을 만들지 않는다. 로그 점검이 오류 지표를 확인하려고 ERROR 기록 하나를 일부러 쓰므로, 주소를 주면 알림 메일이 한 통 올 수 있다.

### 릴리스 후보

스테이징은 빌드하지 않는다. 시험할 서버 이미지를 digest로 받아 스테이징 레지스트리에 그대로 복사하고(`docker buildx imagetools create --prefer-index=false`, digest 대조. 이 플래그가 없으면 buildx가 단일 이미지 매니페스트를 새 인덱스로 감싸 digest가 바뀐다), 그 이미지가 내장한 웹 번들을 그대로 서빙한다. 예를 들어 운영에서 지금 도는 이미지의 digest는 읽기만으로 얻는다:

```sh
image=asia-northeast3-docker.pkg.dev/speely/speely/server
echo "$image@$(gcloud artifacts docker images describe "$image:production" --project speely --format='value(image_summary.digest)')"
```

### 같은 커밋 게이트

장애 주입(응답 유실, 재시도, 충돌, 중단, 한도)은 스테이징이 아니라 로컬 스위트가 다룬다. 그래서 `run`은 무엇도 만들기 전에 후보 이미지가 기록한 커밋(`SPEELY_RELEASE`, 위 이전 릴리스와 같은 방법으로 읽는다)에서 다음 셋이 모두 통과했는지 확인하고, 하나라도 없으면 빠진 것과 그것을 만들 명령을 적고 멈춘다. 우회 옵션은 없다(`docs/process/environments.md`가 허용하지 않는다).

- **CI**: 그 커밋의 `check.yml`(Validate) 실행 중 가장 최근의 push 실행(`dev`·`main` push. PR 실행은 병합 결과를 시험하므로 세지 않는다)이 끝났고, 모든 작업이 success다. `gh api`로 읽으므로 `gh auth login`이 되어 있어야 한다.
- **Android 기기 스위트**(`npm run test:device`)와 **iOS 시뮬레이터 스위트**(`npx tsx scripts/device/ios/ios-suite.ts`): 그 커밋에서 마지막으로 끝까지 돈 실행이 통과다.

두 기기 스위트는 이 Mac에서 돌므로, 끝까지 돈 실행마다 결과를 이 클론의 git 공통 디렉터리(`git rev-parse --git-common-dir`, 보통 `.git/`)의 `speely-suite-runs/<커밋>/<스위트>.json`에 남긴다. 모든 worktree가 같은 기록을 읽고 쓴다. 기록에는 커밋, 스위트, 결과(passed/failed), 끝난 시각만 있다. iOS 기록에는 정체 재시도를 한 사례의 이름(`stallRetried`)도 남는다. 시뮬레이터가 멈춘 사례를 한도 안에서 한 번 다시 돌려 통과한 실행은 스테이징 `ios` 단계처럼 통과로 기록한다. 같은 사례가 다시 멈추거나, 한도(실행마다 재시도한 사례 2개)를 넘어 멈추거나, 단언이 실패한 실행은 실패다. 규칙은 `docs/validation/ios-validation.md`의 정체 재시도에 있다. 같은 커밋에서 다시 돌면 마지막 실행이 앞의 기록을 바꾼다(통과 뒤 실패하면 게이트는 닫힌다). 기록은 git에 올라가지 않는다. 다음 실행은 아무것도 기록하지 않는다(실행 끝에 이유를 출력한다):

- 시작할 때 작업 트리가 커밋과 다른 실행(추적 파일 변경이나 무시되지 않은 새 파일. `.claude/`·`.trail/`의 에이전트 하네스 파일만 예외), 실행 중 체크아웃이 바뀐 실행
- 일부만 돈 실행: Android는 설정 파일 말고 다른 인자(파일, `--grep`, `--project` 등)를 준 실행, 건너뛴 테스트가 있는 실행, 테스트가 하나도 돌지 않은 실행(예: 폰 없이 준비 단계에서 실패). iOS는 `--only`를 준 실행. 둘 다 중단(Ctrl-C)된 실행. 커밋된 `.only`는 기기 설정의 `forbidOnly`가 막는다.

- Android에서 폰에 설치된 앱이 이 트리에서 빌드됐다고 보이지 않는 실행. 기기 스위트는 앱을 빌드하지 않고 설치된 앱을 시험하므로, 기록하기 전에 설치된 APK가 담은 두 빌드 증거를 이 트리와 맞춰 본다. `native-debug.ts`가 웹 빌드 때 쓰는 `assets/public/speely-web-build.json`(웹 소스)과, Gradle이 디버그 빌드마다 시작할 때 쓰는 `assets/speely-native-build.json`(`android/app/build.gradle`의 `writeSpeelyBuildEvidence`. git이 추적하는 파일과 무시되지 않은 새 파일 중 `android/` 아래의 것: Java, 리소스, 매니페스트, Gradle 파일. `src/test`·`src/androidTest`는 APK에 들어가지 않으므로 뺀다. 커밋된 `capacitor.config.json`, 그리고 APK에 컴파일되는 플러그인 Java를 고치는 postinstall 패치 `scripts/build/patch-native.mjs`)이다. Android 증거는 그 빌드가 컴파일하는 소스를 해시하므로, `native-debug.ts` 뒤에 Java를 고쳐 다시 빌드한 APK도 고친 내용으로 기록된다. 하나라도 없거나 다르면 기록하지 않고 다른 파일을 적는다. 네이티브 라이브러리와 빌드 도구는 이 증거에 들어가지 않는다. 또 이 증거는 트리가 담은 패치와 `package-lock.json`을 증명할 뿐, `node_modules`가 그것으로 설치됐는지(`npm ci`가 postinstall 패치를 다시 적용했는지)는 증명하지 못한다. 그래서 아래처럼 새로 만든 체크아웃에서 `npm ci` 뒤에 빌드한다. git 체크아웃의 최상위가 아닌 곳(예: `git archive`로 푼 이전 릴리스)에서 빌드한 APK에는 Android 증거가 없어서 기록되지 않는다.

그러므로 후보의 커밋을 깨끗하게 체크아웃한 곳(예: `git worktree add --detach <경로> <커밋>`)에서, `npm ci`로 의존성을 설치하고(postinstall 패치도 다시 적용된다), Android는 먼저 그 체크아웃의 스위트 빌드를 설치하고(`SPEELY_NATIVE_PLATFORM=android SPEELY_API_ORIGIN=http://127.0.0.1:4183 npx tsx scripts/build/native-debug.ts`, `android/gradlew -p android :app:assembleDebug`, `adb install -r android/app/build/outputs/apk/debug/app-debug.apk`. 디버그 Gradle 빌드는 `npx tsx`로 증거를 쓰므로 Gradle 프로세스의 `PATH`에 Node가 있어야 한다. Dock에서 연 Android Studio는 셸의 `PATH`를 받지 못할 수 있으니 터미널에서 빌드한다; `docs/process/device-runs.md`의 확인을 먼저 한다), 두 스위트를 인자 없이 돌린다.

### 업그레이드 리허설

실제 사용자는 빈 데이터베이스가 아니라 이전 릴리스의 앱과 데이터를 가지고 온다. 그래서 `run`은 후보를 바로 띄우지 않는다.

- **이전 릴리스**는 운영에서 지금 도는 이미지다. up이 운영 레지스트리에서 `production` 태그의 digest를 읽고(위 명령과 같다, 읽기만 한다), `docker buildx imagetools inspect`로 그 이미지 설정의 `SPEELY_RELEASE`(`deploy.sh`가 넣은 git 리비전)를 읽는다. 이미지 경로는 Terraform의 `server_image`와 같은 모양(`registry_host`/운영 프로젝트/`name`/server, `registry.tf`의 저장소 이름이 `local.name`인 동안)으로 만들고, 태그는 `release_tag`를 읽는다. 그 커밋이 이전 릴리스의 앱 빌드의 출처다. 이미지에 리비전이 없거나 fetch 뒤에도 커밋이 없으면 아무것도 만들기 전에 멈춘다.
- up은 그 이전 이미지를 스테이징 레지스트리의 `production` 태그로 그대로 복사해(digest 대조) 띄운다. 후보는 기록만 해 둔다.
- `previous`가 이전 릴리스의 앱으로 합성 데이터를 넣는다. 이전 커밋의 소스를 `git archive`로 `.cache/staging-infra/previous-release/<커밋>/`에 풀고 `npm ci`한다. 웹은 이전 이미지가 내장한 웹 번들을, 폰은 그 커밋의 빌드 스크립트(`acceptance:android-build`, 없는 오래된 커밋은 그 스크립트가 하는 `native-debug.ts`와 Gradle)로 만든 스테이징 주소의 디버그 앱을 쓴다. 패치한 안드로이드 JNI 라이브러리는 검증된 결과물(`.cache/native-android-ready`의 `manifest.json`과 `jni/`)만 넘긴다: 같은 커밋을 앞서 준비하며 남긴 것이 있으면 그것을, 없으면 이 체크아웃의 것을. 넘긴 뒤 이전 커밋의 `verify-native-android-ready.py`로 그 커밋의 입력(빌드 스크립트와 `package-lock.json`의 해시)과 맞는지 보고, 맞으면 이전 커밋의 준비 스크립트가 그대로 쓰고, 아니면 넘긴 것을 지워 빈 디렉터리에서 새로 빌드하게 한다. CMake 빌드 디렉터리(`.cache/private-native-android`)는 만든 체크아웃의 경로를 담고 있어 넘기지 않는다. 폰에 설치된 앱이 스테이징 주소용 빌드일 때만 지우고(앱 데이터도 지워진다) 이전 앱을 설치한다. 다른 서버용 앱이 있으면(예: 사용자의 베타) 아무것도 지우지 않고 멈춘다.
  - 케이스는 `tests/acceptance/upgrade-cases.ts`의 목록이다: 웹 [W04][W05][W06][W08][W09][W10][W12][W14][W15][W16][W18][W20][W22][W25](데스크톱), 폰 [P01][P03], iOS [I08][I09](시뮬레이터). iOS 시드는 이전 커밋 자신의 `test:acceptance:ios`로 돈다: 그 커밋의 전역 설정이 스테이징 주소로 iOS 앱을 빌드하고 그 커밋이 정한 시뮬레이터를 지웠다 띄운다. 그래서 시뮬레이터 선택은 각 트리의 iOS 설정(`scripts/device/ios/ios-simulator.ts`) 한 곳에만 있다. 시뮬레이터는 폰이 필요 없으므로 `--without-phone`에도 돈다. 이전 커밋의 소스는 `npm ci`부터 새로 준비하므로 iOS 네이티브 프레임워크(`prepare-native-ios.py`)도 매번 새로 빌드한다. 그래서 iOS 실행(`previous`의 시드, `upgraded`의 이전 앱 케이스) 하나하나가 앱 빌드를 포함해 실행 시간을 늘린다: 각 실행의 제한 시간은 빌드 제한(`previous_release_build_timeout_seconds`, 45분)에 목록의 케이스마다 이전 커밋의 iOS 케이스 제한 시간(`tests/acceptance/helpers/ios-settings.ts`의 `iosCaseTimeoutMs`, 지금 47분)을 더한 값이다(시드는 케이스 둘로 약 2시간 19분, 이전 앱 케이스는 하나로 약 1시간 32분). 넘으면 그 실행과 자식 프로세스를 멈추고 실패한다. 제한 시간을 넘기거나 실패한 iOS 실행 뒤에는 `scripts/device/ios/release-acceptance-simulator.ts`가 `Speely_iOS_Acceptance` 시뮬레이터를 지운다(멈춘 실행은 자기 teardown을 못 돌린다). 이 케이스들은 계정을 지우지 않고 `.cache/staging-infra/run/upgrade-accounts.jsonl`에 남긴다. 계정, 이메일 인증과 비밀번호 복구, 거래와 환불, 같은 결제 연결 결정, 사람, Jev 가져오기, 표 카테고리, 공유 원장과 멤버·초대, 이름을 바꾸고 보관했다 되살린 공유 카테고리, 규칙, 패턴 동의 기록, 다이어리와 다이어리에 저장한 Jev 답변, 명세서 파일(XLSX·CSV)에서 읽은 행, 탈퇴한 파트너가 넘긴 원장이 남는다. 동의한 계정들이 확정한 패턴 기여(W17)는 넣지 않는다: 남긴 계정의 API로 다시 읽을 수 없고, 남겨 두면 뒤의 W17이 보는 제안이 바뀐다.
  - 케이스와 목록은 이전 릴리스 자신의 트리에서 돈다. 그래야 각 케이스가 그 릴리스의 화면과 맞고, 그 케이스가 하나라도 실패하면 `previous`가 실패한다. 이 목록이 없는 오래된 이전 릴리스(리허설이 운영에 나가기 전)는 후보의 케이스와 목록으로 대신 돌고, 실행 로그에 그렇다고 적는다. 그때 시드 실패는 업그레이드 결함이 아니라 후보가 바꾼 화면일 수 있으므로, 스위트마다 `check-previous-seed.ts`가 리포트를 읽어 가른다. 실패(`failed`, `timedOut`)한 케이스는 `NOT BLOCKING`과 첫 오류 줄로 실행 로그에 적고 실행을 이어 간다. 막는 것은 목록의 케이스가 돌지 않았거나 끝나지 않은 경우, 실패 메시지가 스테이징의 5xx 응답이나 운영으로 가려던 요청을 담은 경우, 모든 케이스가 통과했는데 스위트가 실패한 경우다. 업그레이드 결함의 증거는 그대로 막는다: 남긴 데이터가 전환 뒤에 없거나 바뀌면 `upgraded`가, 이 단계의 5xx·ERROR·`log.rejected` 기록은 실행 전체를 보는 `logs`가 실패한다. 남긴 계정이 하나도 없으면(전환 뒤 비교할 것이 없다) 어느 경우든 스냅숏 전에 멈춘다. 이 판정의 대가: 화면이 달라 일찍 멈춘 케이스는 그만큼 덜 넣으므로, 전환 뒤 확인도 그만큼 덜 덮는다. 그래서 이런 릴리스에는 케이스 전에 `seed-previous-release.ts`가 화면 없이 API로만 계정 하나와 구매 내역을 넣는다(두 릴리스가 모두 받는 계약만: 분류 동의 없는 가입, 개인 가계부 저장). 이 시드가 거절되면 `previous`가 실패한다. 스냅숏(`--refused-accounts skip`)은 배포가 모든 비밀번호를 거절하는 남긴 계정을 `NOT SNAPSHOTTED`와 이름으로 적고 건너뛴다(가입 전에 멈춘 케이스의 계정이 그렇다). 단 API로 넣은 계정(`--required-email`)은 거절되거나 목록에 없으면 실패한다. 이전 릴리스 자신의 스펙이 돈 경우(`fail`)에는 그런 계정이 있으면 실패한다.
  - 이 목록이 없는 이전 릴리스에서는 이전 Android 앱을 빌드·설치하지 않고 폰 시드 케이스도 돌리지 않는다(사용자 결정: 오래된 앱 빌드가 시도마다 새 비호환에 막혔다). 서버, 웹 시드, 전환, 데이터 보존 확인과 후보의 모든 단계는 그대로 돈다. 실행 로그에 `SKIPPED`와 그 커밋, 다루지 못한 것(이전 Android 앱이 기기에 쓴 데이터 — 오프라인 초안, 캡처 대기열, 기기 키 — 가 앱 업데이트 뒤에도 남는지, 이전 앱과 후보 서버)을 적고, 커밋을 `.cache/staging-infra/run/previous-android-skipped`에 남긴다. 건너뛰기 전에 폰에 깔린 Speely 앱이 스테이징 주소용 빌드인지(`staging-test-phone-check.ts`, 폰은 바꾸지 않는다) 확인하고, 다른 서버용 앱이면 멈춘다: 뒤의 `phone`이 그 앱 위에 데이터를 남긴 채 후보를 설치하기 때문이다. 그 기록이 있으면 `upgraded`는 [P18]을 돌리지 않았다고 적고, 실행의 마지막 줄은 통과여도 전체 업그레이드 리허설이 아니라고 적는다. 다음 릴리스부터는 목록을 담고 있으므로 이 건너뜀은 저절로 끝난다. 끄고 켜는 옵션은 없다.
  - 같은 규칙으로, 목록이 없는 이전 릴리스는 iOS 앱도 빌드·시드하지 않는다. 목록은 있지만 iOS 케이스(`iosSeedCases`, `iosPreviousAppCases`)가 없으면 건너뛰지 않고, 이전 커밋 자신의 iOS 케이스를 후보의 iOS 목록으로 골라 돌린다. 실행 로그에 `SKIPPED`와 그 커밋, 다루지 못한 것(이전 iOS 앱이 넣는 데이터, 이전 iOS 앱과 후보 서버)을 적고 커밋을 `.cache/staging-infra/run/previous-ios-skipped`에 남긴다. 그 기록이 있으면 `upgraded`는 [I01]을 돌리지 않았다고 적고, 실행의 마지막 줄은 통과여도 전체 업그레이드 리허설이 아니라고 건너뛴 앱과 함께 적는다. 목록을 읽지 못하면 실패한다.
  - 끝으로 남긴 계정마다 로그인해 API가 보여 주는 저장 내용(`/api/me`, 이메일 인증, 원장별 거래·규칙·멤버·카테고리·다이어리)을 `upgrade-snapshot.json`에 읽어 두고, 읽은 세션(쿠키와 CSRF 토큰)도 같이 둔다.
- `switch`는 `deploy.sh`가 운영을 바꾸듯 `production` 태그를 후보 digest로 옮기고 서버를 재시작한다. 재시작 전에 앱 VM에서 새 이미지를 SSH로 미리 받아 두므로(최대 15분), 재시작의 `ExecStartPre` pull은 받아 둔 레이어만 확인하고 시작 제한 시간 안에 끝난다. 재시작 구간만 계획된 중단으로 기록된다.
- `upgraded`는 남긴 계정마다 전환 전의 세션 그대로 후보에서 다시 읽는다. 전환이 세션을 끊었으면 실패다. 읽어 둔 내용이 모두 그대로여야 한다: 필드가 늘어난 것은 괜찮지만, 목록(거래, 멤버, 규칙, 다이어리 등)은 개수까지 같아야 하고, 사라지거나 바뀌거나 중복된 행은 실패다. 그다음(`previous`가 이전 Android 앱을 건너뛰었으면 [P18]을 돌리지 않았다고 적고 건너뛴다) 폰에 아직 이전 앱이 있는지(설치 파일 SHA-256) 확인하고, 앱을 늦게 업데이트하는 사용자처럼 이전 앱으로 후보 서버에 목록의 이전 앱 케이스 [P18](기존 계정 로그인, 저장, 조회)을 돌린다. 이어서 이전 커밋의 iOS 케이스 [I01](가입, 수동 저장, Jev로 읽은 붙여넣기 카드 문자, 재실행 뒤 조회)을 그 커밋이 다시 빌드한 iOS 앱으로 후보 서버에 돌린다(`previous`가 이전 iOS 앱을 건너뛰었으면 돌리지 않았다고 적는다). 이 목록들에는 폰이나 시뮬레이터와 API만 쓰는 케이스만 넣는다. 전환 뒤 브라우저는 후보의 웹 앱이라 이전 릴리스의 케이스와 맞지 않기 때문이다.
- 이후 단계(`acceptance`, `phone` 등)는 모두 그 데이터 위에서 돈다. `phone`은 후보 앱을 이전 앱 위에 데이터를 남긴 채 설치한다(앱 업데이트와 같다). `ios`는 후보 iOS 앱을 같은 데이터 위에서 돌리지만, 시뮬레이터를 지우고 새로 설치하므로 이전 iOS 앱이 기기에 남긴 세션과 초안은 이어받지 않는다.
- 케이스 추적(`acceptance-test-logs.ts`)에는 이전 릴리스의 커밋과 후보의 커밋을 함께 넘긴다. 후보가 이전 릴리스와 같은 커밋에서 빌드됐으면(다시 빌드해 digest만 다른 경우 포함) 넘기지 않는다: 그 서버도 같은 `runtime.release`를 남기므로 빈틈이 모두 후보의 것이다. 추적기도 두 커밋이 같으면 거부한다. 서버 기록의 `runtime.release`가 그 커밋인 요청에서 빠진 체크포인트는 그 서버가 남기지 못한 것으로 따로 적고 실패로 세지 않는다. 후보가 응답한 요청과 다른 종류의 빈틈은 그대로 실패다.
- 리포트는 실행마다 따로 남는다: 케이스를 돌린 트리의 `reports/acceptance-results-previous-release-seed.json`, `reports/acceptance-phone-results-previous-release-phone-seed.json`, `reports/acceptance-phone-results-previous-app.json`, `reports/acceptance-ios-results-previous-release-ios-seed.json`, `reports/acceptance-ios-results-previous-ios-app.json`. iOS 실행의 첨부는 라벨마다 `test-results/acceptance-ios-<라벨>/`에 따로 남는다.
- 아직 다루지 않는 것: 기기에만 저장되는 암호화 초안과 오프라인 보관함을 이전 앱에서 만들어 후보 앱이 이어받는지는 확인하지 않는다.

### 실행

릴리스 후보의 커밋을 깨끗하게 체크아웃한 곳(예: `git worktree add --detach <경로> <커밋>`)에서 돌린다. `phone`과 `ios` 단계는 이 체크아웃에서 앱을 빌드하므로, `run`은 무엇도 만들기 전에(같은 커밋 게이트 바로 뒤) 체크아웃의 HEAD가 후보 이미지의 `SPEELY_RELEASE` 커밋과 정확히 같고 작업 트리가 깨끗한지(`.claude/`·`.trail/`의 에이전트 하네스 파일만 예외, 스위트 기록과 같다) 확인하고, 아니면 다른 커밋이나 바뀐 파일을 적고 멈춘다. `phone`과 `ios` 단계도 빌드 전에 같은 확인을 하므로, 다른 체크아웃에서 이어 돌린 `check --from …`도 멈춘다. 복원 점검은 백업의 스키마 버전을 이 체크아웃의 마이그레이션과 비교하고, `provision`이 둘이 다르면 멈춘다.

```sh
infra/scripts/staging.sh run --image REGISTRY/PATH@sha256:DIGEST   # 테스트 폰을 USB로 연결하고 SPEELY_PHYSICAL_SERIAL을 설정한 뒤
```

`run`은 먼저 위 같은 커밋 게이트를 확인하고(통과하지 않으면 아무것도 만들지 않고 멈춘다), up → 점검 단계 전부 → down 순서로 돌고, 어느 단계가 실패하거나 Ctrl-C로 끊겨도 down을 실행한다.

- 이전 릴리스가 업그레이드 리허설보다 오래되면(위 업그레이드 리허설) 이전 Android 앱 부분을 건너뛴 채로도 통과할 수 있다(종료 코드 0). 그때 `run`의 마지막 줄은 "NOT as a full upgrade rehearsal", `check`는 "NOT a full upgrade rehearsal"로 그 빈틈을 적는다.
- 출력은 처음부터 `.cache/staging-infra/run.log`에 쓰이고, 터미널은 그 로그를 따라 보여 준다.
- 터미널이 닫히거나 SSH가 끊겨도(SIGHUP) 아무 단계도 멈추지 않는다. 실행은 끝까지 가고 down까지 돈다. 결과는 로그 끝에 남는다.
- up이나 점검 중의 Ctrl-C나 `kill`(SIGTERM)은 지금 단계에 한 번만 전달되어 Terraform이 깨끗이 멈추고, 그다음 down이 돈다.
- down은 Ctrl-C와 SIGTERM을 무시한다. 각 단계(남기는 비밀 슬롯의 값 폐기, `terraform destroy`, 남은 자원 점검. `--all`이면 위임 삭제, 전체 `terraform destroy`, 남은 자원 점검)는 앞 단계가 실패해도 모두 돌고, destroy는 실패하면 한 번 다시 시도한다. 준비(Terraform 설정 조립, init)가 실패하면 destroy를 건너뛰고 남은 자원 점검(`--all`이면 `staging.tfvars`의 도메인으로 위임 삭제도)은 돈다. destroy가 실패하면 `.cache/staging-infra/run/`(합성 계정, 원장 종류, 시작 시각)을 지우지 않고 남긴다. 하나라도 실패하면 down은 실패로 끝난다. 그때는 `infra/scripts/staging.sh down`을 다시 돌린다. 점검 하나라도 실패하거나 down이 실패하면 0이 아닌 값으로 끝난다.

| 명령 | 하는 일 |
| --- | --- |
| `up --image …` | API 사용 설정 → 앱 VM이 이미 기록된 후보로 돌고 있으면(전환 뒤의 up 재실행) 아무것도 바꾸지 않고 멈춤 → 이전 릴리스 확인(운영 이미지 digest와 `SPEELY_RELEASE`, 읽기만) → 남겨 둔 자원 가져오기(이 체크아웃의 state에 없으면 `terraform import`) → 비밀 슬롯·레지스트리·DNS 영역(없을 때만) 생성 → DNS 위임 → 비밀값 → 이전 릴리스 이미지 복사(후보는 기록만) → 전체 apply → 인증서 ACTIVE(남겨 둔 인증서는 이미 ACTIVE)와 health 대기 → 로컬 `.models/`의 디자인 모델을 IAP로 복사하고 SHA-256을 맞춰 본 뒤 데이터 디스크에 설치 (모델 파일이 없으면 아무것도 만들기 전에 멈춘다). 끝에 걸린 시간(apply까지, 인증서 ACTIVE까지, 전체)을 출력한다 |
| `check [--from STEP]` | 점검 단계를 차례로. 실패하면 다시 시작할 명령을 출력한다 |
| `--without-phone` | `run`·`check`에서 `phone` 단계와 업그레이드 리허설의 폰 부분(이전 앱 빌드·설치, 폰 시드, 이전 앱 케이스)을 건너뛴다. 그 실행은 나머지가 모두 통과해도 인수테스트 통과가 아니다(`run`은 종료 코드 1과 요약의 NOT an acceptance pass, `check`는 나머지 단계가 모두 통과하면 종료 코드 3) |
| `STEP` | 점검 단계 하나 |
| `down` | 남기는 비밀 슬롯의 값 폐기 → 남기는 자원과 그 의존 대상(API 사용 설정)을 뺀 나머지를 `terraform destroy -target` → 남은 자원 점검 |
| `down --all` | DNS 위임 삭제 → 전체 `terraform destroy` → 남은 자원 점검(아무것도 남지 않아야 한다) |

점검 단계 (`logs`는 앞 단계 전부의 ERROR, `log.rejected`, 5xx를 보도록 케이스 뒤에 돌고, `blind`가 점검을 끝낸다):

| 단계 | 확인 |
| --- | --- |
| `previous` | 서버가 아직 이전 릴리스 digest인지, 테스트 폰이 지정됐는지 확인 → 이전 커밋 소스 준비 → 이전 웹 앱으로 시드 케이스 → 이전 커밋의 Android 앱을 빌드해 스테이징용 앱만 지우고 새로 설치, 폰 시드 케이스(이전 릴리스에 `upgrade-cases.ts`가 없으면 건너뛰고 그렇게 기록) → 남긴 계정의 저장 내용을 읽어 둔다 (위 업그레이드 리허설) |
| `switch` | `production` 태그를 후보로 옮기고(digest 대조) → 앱 VM에서 새 이미지를 미리 받기 → 서버 재시작(계획된 중단) → health → 후보 digest로 실행 중 |
| `upgraded` | 전환 전 세션으로 읽어 둔 내용이 후보에서도 그대로인지(목록은 개수까지) → 폰에 이전 앱이 그대로 있는지 → 이전 앱으로 [P18] (`previous`가 이전 Android 앱을 건너뛰었으면 돌리지 않았다고 적는다) |
| `provision` | 새로 만든 VM의 첫 부팅(`down --all` 뒤나 처음 실행이면 빈 프로젝트에서, 그 밖에는 남겨 둔 자원 위에서): 서비스 유닛, 비밀 이름(값은 보지 않는다), 재시작 0회, 후보 digest로 실행 중(마지막 `server.started`의 스키마가 이 체크아웃과 같다), 데이터베이스 VM 첫 초기화와 스키마 소유자 |
| `edge` | 공개 DNS가 부하 분산기 IP, 관리형 인증서 ACTIVE, HTTP→HTTPS, 보안 헤더, 웹 앱과 서비스 워커, health |
| `seed` | 합성 계정 가입, 합성 거래 3건 저장, 실제 Jev로 카테고리 요청과 결과 보고 |
| `acceptance` | `npm run test:acceptance`: 웹 인수테스트 전부(데스크톱·모바일, `tests/acceptance/web`)를 `SPEELY_ACCEPTANCE_BASE_URL=https://staging.speely.app`과 스테이징 Resend 키로 |
| `phone` | 필수. 스테이징 주소로 디버그 앱을 빌드해 `SPEELY_PHYSICAL_SERIAL` 테스트 폰(USB)에 한 번 설치하고, 폰 케이스 전체를 접은 상태(바깥 화면)로 한 번, 펼친 상태(안쪽 화면)로 한 번 돌린다(`npm run test:acceptance:phone`, 리포트 `reports/acceptance-phone-results-folded.json`·`-unfolded.json`). 각 회차 전에 폰이 보고하는 화면 크기(`wm size`, 세로로 긴 바깥 화면이면 접힘, 정사각형에 가까운 안쪽 화면이면 펼침)로 모양을 확인한다. 요청한 값이 아니라 폰이 보고한 값으로 본다. 먼저 adb(`cmd device_state`)로 바꿔 보고, 안 되면 운영자에게 폰을 접거나 펼치라고 한국어와 영어로 안내한 뒤 최대 5분 기다린다. 그 안에 확인되지 않으면 그 모양의 케이스는 돌리지 않고 실패한다. 회차가 끝날 때도 같은 모양인지 다시 보고, 바뀌었으면 그 회차가 실패다. 한 회차가 실패해도 다른 회차는 돌고, 하나라도 실패하면 단계가 실패한다. 끝나면 adb로 건 접힘 상태를 풀어 힌지에 돌려준다. 접히지 않는 폰(`cmd device_state print-states`가 상태 목록을 내지만 그중 접힘·펼침 상태가 없는 폰, 블라인드 세션과 같은 판정)이면 폰 케이스 전체를 그 폰의 한 모양으로 한 번만 돌리고(리포트 `reports/acceptance-phone-results-one-shape.json`), 모양 확인과 되돌리기는 하지 않는다. 이때는 회차 전과 끝, 그리고 실행의 마지막 줄에 "the phone cases ran in one shape (the test phone cannot fold): folded/unfolded layouts not covered"라고 남긴다. 케이스가 통과하면 단계는 통과하지만 접힘·펼침 화면은 검증되지 않은 실행이다. device-state 서비스가 없는 폰은 두 회차를 그대로 돌려 운영자 안내로 모양을 정하고, 목록이 비었거나 상태를 하나도 읽어 낼 수 없거나 그 밖의 이유로 상태 목록을 읽지 못하면 폰 케이스 없이 실패한다. 이 변경 뒤 Fold의 첫 실행에서는 두 회차를 도는지 확인한다(Fold가 한 모양으로 읽히면 두 화면을 검증하지 않고 통과한다). 시리얼이 없으면 실패한다. 회차마다 마지막 케이스 [P16]이 모델 전체를 받아 폰에서 디자인하므로 회차당 약 25분, 두 회차로 약 50분(접히지 않는 폰은 한 회차로 약 25분)이 더 걸린다 |
| `ios` | 필수(`--without-phone`과 무관). 후보 체크아웃의 iOS 앱을 스테이징 주소로 빌드해 전용 시뮬레이터 `Speely_iOS_Acceptance`(iPhone 16, iOS 18.3)에서 `npm run test:acceptance:ios`: 케이스마다 XCUITest 하나를 합성 계정으로 돌리고 남긴 기록을 API로 읽어 확인한다. macOS·Xcode가 필요하고, Ruby에 `xcodeproj` gem이 없으면 `SPEELY_RUBY`로 지정한다. XCUITest가 멈추면(XCTest 허용 시간 초과가 유일한 실패이고 xcodebuild 기록에 앱 유휴 대기 포기가 3번 이상 있을 때, 또는 xcodebuild 제한 시간 초과. 로컬 iOS 스위트와 같은 `scripts/device/ios/xcode-test-verdict.ts` 규칙) 새 계정으로 한 번만 다시 돌리고 결과 보고서에 `ios-stall-retry`로 남기며, 단언 실패는 다시 돌리지 않는다. 다시 돌린 케이스 수와 이름을 단계 끝과 실행의 마지막 통과 줄에 출력하고, 한 실행에서 3개 이상이면 실행이 실패한다. 시뮬레이터는 시작 전과 끝난 뒤 지운다 |
| `operations` | 백업 실행과 업로드, 스테이징 버킷에서 복원해 합성 거래까지 대조, 계정 삭제 후 개인정보 로그 업로드 |
| `reboot` | 앱 VM 리셋 → 새 boot id, health, 여전히 기록된 후보 digest로 실행 중, 데이터 유지 |
| `cutover` | 아래 Postgres 전환 절차를 그대로 리허설하고, 재부팅 뒤에도 기록된 후보 digest로 실행 중인지, 같은 데이터와 `rotate-postgres` 백업 복원을 확인 |
| `logs` | 실제 Jev로 분류를 한 번 더 요청하고 서버를 정상 종료해 분류 로그를 내보내고, 재시작한 서버가 여전히 기록된 후보 digest로 실행 중인지 본 뒤: 심각도 파싱, 부하 분산기·서버 trace 연결, `log.rejected` 0건, 예상 밖 ERROR 0건, 오류 지표, 분류 로그는 자기 버킷에만, 부하 분산기·서버(`http.request`)의 5xx 0건(심각도와 무관: 처리된 503은 WARNING `request.refused`로도 남는다). `up`·`switch`·`reboot`·`cutover`·`logs`가 서버를 일부러 내린 구간(실행 디렉터리의 `planned-outages`, 앞뒤 1분 여유)의 부하 분산기 5xx만 제외하고, 그 구간에도 서버가 직접 답한 5xx는 실패다 |
| `blind` | 블라인드 탐색 세션(`docs/process/exploratory-sessions.md`, Against staging). `phone` 단계가 설치한 후보의 스테이징 빌드가 폰에 그대로 있는지(SHA-256) 확인하고, `run-session.ts --target staging`으로 에이전트가 스테이징을 향한 폰을 몰게 한다. 합성 계정 둘을 스테이징의 실제 메일 흐름(Resend 테스트 수신 주소, 인증 메일)으로 가입시켜 브리프에 주고, 끝나면 지운다. 오라클은 스테이징 Cloud Logging(5xx, ERROR, `log.rejected`), 폰의 크래시·ANR, API로 읽는 원장 불변식, 운영 감시이고 하나라도 걸리면 실패다. 에이전트의 발견은 세션의 `triage.json`에 미분류로 남고, 모두 분류되기 전에는 요약이 승격 불가(NOT promotable)라고 적는다(`check-triage.ts`). 비용을 출력한다. 모델은 `SPEELY_BLIND_MODEL`(기본 `claude-opus-5-5`), 예산은 `SPEELY_BLIND_BUDGET_MINUTES`·`SPEELY_BLIND_MAX_TURNS`·`SPEELY_BLIND_MAX_BUDGET_USD`(기본 30분, 200턴, $20). `--without-phone`이면 건너뛴다 |

`run`은 무엇도 만들기 전에 블라인드 세션의 준비물을 읽기만으로 확인하고, 없으면 멈춘다: `CLAUDE_CODE_OAUTH_TOKEN`(`claude setup-token`) 또는 `ANTHROPIC_API_KEY`, `claude` CLI, 테스트 폰의 [ADB Keyboard](https://github.com/senzhk/ADBKeyBoard). 폰에 아무것도 설치하지 않는다.

`run`은 같은 때에 Android 앱을 빌드해 폰에 설치하는 단계(`previous`, `phone`)가 이 Mac에서 필요로 하는 두 가지도 확인하고, 하나라도 맞지 않으면 멈춘다. 확인 도구가 무엇이 맞지 않고 무엇을 할지 한 줄로 적고, 마지막 줄은 어느 확인이 거부했고 아무것도 만들지 않았다는 것만 적는다. `check`도 첫 단계 전에 같은 확인을 하고 "No step ran."으로 멈추되, `--from`으로 고른 범위에 `previous`와 `phone`이 없으면(예: `--from ios`) 둘 다 건너뛰고 그 이유를 출력한다. `--without-phone`이면 둘 다 건너뛴다.

- **Android 빌드의 JDK**: Gradle이 받는 Java 21–23(Capacitor가 21을 요구하고, Gradle 8.11은 23까지 돈다)이어야 한다. 셸의 `JAVA_HOME`, Android Studio에 들어 있는 JDK(`/Applications/Android Studio.app/Contents/jbr/Contents/Home`), macOS `/usr/libexec/java_home -v 21`이 가리키는 JDK 순으로 보고 처음 맞는 것을 쓴다(`scripts/build/android-build-jdk.ts`, 후보와 순서는 여기 한 곳). 셋 다 아니면 멈춘다. `phone` 단계의 빌드(`npm run acceptance:android-build`)와 이전 릴리스 앱의 빌드도 같은 JDK로 돈다.
- **테스트 폰의 앱**: `SPEELY_PHYSICAL_SERIAL` 폰에 스테이징이 아닌 서버(로컬 베타 등)용으로 빌드된 Speely 앱이 있으면 멈춘다(`scripts/build/staging-test-phone-check.ts`). 그 위에 설치하지도, 지우지도 않는다. 그 앱이 내 베타가 아니라 남은 테스트 빌드라면 직접 `adb -s <시리얼> uninstall app.speely.diary`로 지운 뒤(폰의 그 앱 데이터가 지워진다) 다시 돌린다. 앱이 없거나 스테이징용이면 통과한다.

통과한 확인은 `run.log`의 첫 줄("pre-create checks passed: …")에 적힌다.

`acceptance`는 앱 기능 인수테스트를 돌린다. 케이스와 기능별 범위는 `tests/acceptance/README.md`와 `tests/acceptance/coverage-map.md`에 있다. 실제 폰 케이스(`npm run test:acceptance:phone`)는 `phone` 단계가 스테이징 주소로 빌드한 앱을 테스트 폰에 설치해 돌린다. iOS 케이스(`npm run test:acceptance:ios`)는 `ios` 단계가 스테이징 주소로 빌드한 iOS 앱을 시뮬레이터에 설치해 돌린다.

### DNS와 인증서

`speely.app`은 운영 Cloud DNS 영역에 위임되어 있다. 스테이징은 자기 프로젝트에 `staging.speely.app` 영역을 만들고(Terraform), up이 운영 영역에 그 영역을 가리키는 NS 레코드 하나만 더한다(이미 있으면 갱신). 이 레코드는 실행 사이에도 남고, `down --all`만 지운다. 그래서 스테이징의 A 레코드와 인증서 확인 CNAME은 운영과 똑같이 Terraform이 관리한다. 운영 영역의 다른 레코드는 건드리지 않는다.

새 관리형 인증서는 위임이 퍼진 뒤 발급된다. 보통 15~60분이고, up은 최대 1시간 기다린다. down은 인증서를 남기므로, 그다음 up은 이미 ACTIVE인 인증서를 쓰고 이 대기가 없다.

### 남겨 두는 자원

`down`은 만드는 데 오래 걸리고 거의 무료인 자원만 남긴다(`infra/scripts/staging/common.sh`의 `kept_resources`):

- Certificate Manager 인증서 `speely-apex`, DNS 승인 `speely-apex`, 인증서 맵 `speely-edge`와 그 항목
- 스테이징 DNS 영역 `speely`, 그 안의 인증서 확인 CNAME, 운영 영역의 NS 위임 레코드
- Artifact Registry 저장소 `speely`(정리 정책이 `production` 태그와 최근 빌드 약 5개만 둔다)
- Secret Manager 슬롯 네 개. 값은 down이 모두 폐기하고, up이 매번 운영자의 환경변수·키체인과 새 난수로 다시 쓴다.

그 밖의 것, 특히 VM 2대, 디스크, 부하 분산기(전달 규칙, 프록시, URL 맵, 백엔드, 헬스 체크), 고정 IP, Cloud Router와 NAT, 백업 버킷은 매번 지운다. 남은 자원 점검은 시간당 과금되는 자원이나 이 목록 밖의 자원이 하나라도 있으면 실패한다.

`infra/scripts/staging.sh down --all`은 남겨 둔 자원과 운영 영역의 위임까지 지운다. 다음 경우에 쓴다:

- 주기적으로(한 달에 한 번쯤, 그리고 인증서·DNS·`edge.tf`·`dns.tf`를 바꾼 뒤): 다음 실행이 빈 프로젝트에서 인증서와 DNS 발급까지 다시 증명하도록.
- 스테이징을 더 쓰지 않을 때.

state는 체크아웃마다 `.cache/staging-infra/`에 있다. 다른 체크아웃(worktree)에서 남긴 자원은 up이 `terraform import`로 가져오고, 없는 자원은 새로 만든다.

### 운영과 다른 점

- 상태는 local backend다. 원격 state 버킷을 만들지 않는다. 남겨 둔 자원이 state에 없으면 up이 가져온다(위 **남겨 두는 자원**).
- 메일은 Resend에 확인된 `speely.app` 도메인의 `staging@speely.app`에서 나간다. `staging.speely.app`은 Resend 도메인이 아니라 DKIM·Resend CNAME을 두지 않는다.
- 기기 디자인 모델 파일을 올리지 않는다.
- `alert_email`은 `SPEELY_STAGING_ALERT_EMAIL`을 줄 때만 있다.

### 비용 (1회, 부가세 전)

시간당 과금은 up부터 down까지만 생긴다. 위 월 비용 표의 시간 단가로 계산하면 시간당 약 $0.06(약 85원)이다: VM 2대 $0.021, 전달 규칙 $0.025, Cloud NAT $0.008, 디스크 40 GB $0.003, 나머지(DNS 영역, 로그, 레지스트리, Secret Manager) 무료 한도 안이거나 1센트 미만. 한 사이클 1.5~3시간이면 약 $0.1~0.2(150~300원)다(새 인증서를 기다리는 첫 실행이 더 길다). 업그레이드 리허설이 한 사이클에 약 1시간 30분~1시간 40분(위 시간 단가로 약 $0.10)을 더한다. 첫 실제 실행 전의 추정이며, 첫 실행 뒤 이 자리에 실측값을 적는다: 이전 커밋 소스 준비(`npm ci`, 브라우저) 약 3분, 웹 시드 케이스 14개 약 22분, 이전 Android 앱 빌드 약 6분(이 체크아웃의 네이티브 라이브러리를 재사용하지 못하면 더 길고, `npm ci`와 빌드는 각각 45분에서 끊긴다), 폰 시드 약 4분, 이전 iOS 앱 시드 약 40분(네이티브 iOS 프레임워크를 매번 새로 빌드해 약 25분, 앱 빌드 약 8분, [I08][I09] 약 8분), 전환 약 2분, 대조 1분 남짓, 이전 앱 케이스 약 2분, 이전 iOS 앱 케이스 약 10분(앱을 다시 빌드하고 [I01]). 이전 iOS 두 실행은 위 제한 시간에서 끊긴다. `phone` 단계도 회차마다 [P18] 하나만큼(두 회차로 약 4분) 길어진다. `phone` 단계는 폰 케이스를 접은 상태와 펼친 상태로 한 번씩 돌리므로 한 회차의 두 배쯤 걸린다. 비용으로는 약 $0.05(약 65원)이다. Jev와 Resend 호출은 몇 건뿐이라 무시할 만하다.

실행 사이에 남겨 두는 자원의 월 비용은 약 $0.21(약 300원)이다: DNS 영역 $0.20, Artifact Registry 저장 $0.10/GB-월(이미지 하나 약 0.14 GB, 최대 5개. 무료 0.5 GB는 결제 계정 단위라 운영 저장소가 이미 쓴다) 약 $0.01~0.07, 인증서(프로젝트당 100개까지 무료)와 인증서 맵 $0, 값을 폐기한 비밀 슬롯 $0(Secret Manager는 활성 버전에만 과금), 위임 레코드 $0. `down --all` 뒤의 빈 프로젝트는 비용이 없다.

down은 끝에 인스턴스, 디스크, 스냅샷, 이미지, 주소, 전달 규칙, HTTPS·HTTP 대상 프록시, SSL 정책, 인스턴스 그룹, URL 맵, 백엔드 서비스, 헬스 체크, Cloud Router, Cloud NAT, 버킷, 비밀(과 남긴 슬롯의 값), Artifact 저장소, DNS 영역, 인증서, 인증서 맵, DNS 승인을 나열한다. 남기는 자원이 아닌 것이 하나라도 있으면 실패한다(`--all`이면 남기는 자원과 위임 레코드도 실패). 목록에는 gcloud의 표준 출력만 센다(상태 줄은 표준 오류로 나온다). 무엇이 보이거나 목록이 실패하면 30초 뒤 다시 본다. 다시 보는 횟수는 점검 전체에서 4번까지라 기다림은 2분을 넘지 않는다. API가 꺼져 있으면 그 종류는 없다고 출력한다. 실패하면 같은 down을 다시 돌린다.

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

`variables.tf`에서 `enable_github_deploy` 기본값을 `true`로, `github_repository`를 `"owner/name"`으로 바꾸고 apply한다. 그러면 다음이 만들어진다.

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
- **부팅**: 서버·수집기·데이터베이스 유닛은 시작 단계에서 이미지를 받는다(서버는 매번 pull해 `production` 태그의 새 이미지를 받고, 수집기와 데이터베이스는 digest로 고정한 이미지가 없을 때만 받는다). 서버는 수집기를 기다리지 않고 함께 시작한다(`Wants=`만 있고 `After=`는 없다). 수집기가 늦게 뜨는 동안의 span은 버린다. 새로 만든 VM(재생성, 부팅 디스크 교체, 관리형 인스턴스 그룹)에는 캐시된 레이어가 없어 전체 이미지를 받으므로 systemd 기본 시작 제한을 넘는다. 그래서 세 유닛 모두 `TimeoutStartSec`을 `container_start_timeout`(10분)으로 명시한다. 레지스트리에 닿지 않으면 pull이 바로 실패하거나 10분 뒤 `start-pre operation timed out`으로 실패하고, 유닛은 30초 뒤 다시 시도한다. 그동안 부하 분산기는 503을 준다. 원인은 `sudo journalctl -u speely-server`에서 본다.
- 데이터 디스크 `speely-data`에는 `prevent_destroy`가 걸려 있다. `terraform destroy`로 원장을 지울 수 없다.
- 데이터베이스 디스크 `speely-database-data`에도 `prevent_destroy`가 걸려 있다. 데이터베이스 VM 로그는 `sudo journalctl -u speely-database`로 본다. 운영자 psql은 `sudo docker exec -it -u postgres speely-database psql -d speely`로 연다.
- 첫 초기화가 중간에 멈췄을 때(재부팅·종료로 역할, 데이터베이스, `ledger` 스키마 가운데 일부만 생긴 경우), 서버의 Postgres 어댑터가 이 데이터베이스를 열지 않는다. 데이터베이스가 아직 비어 있는 전환 전에만, `sudo systemctl stop speely-database`, `sudo find /mnt/disks/speely-database/postgres -mindepth 1 -delete`, `sudo systemctl start speely-database` 순서로 처음부터 다시 초기화한다. 원장을 옮긴 뒤에는 이 절차를 쓰지 않는다.
- 적용 직후 한 번: Postgres는 LOG 줄을 stderr로 쓴다. Logs Explorer에서 `logName="projects/<project>/logs/cos_containers" AND labels."compute.googleapis.com/resource_name"="speely-database"`로 Postgres 줄 하나의 심각도를 확인한다. ERROR로 들어온다면 평소 줄이 ERROR로 보이는 것이므로, 기기 실행 감시(`.claude/rules/device-cloud-logs.md`)의 "모든 ERROR 기록" 질의에 `-labels."compute.googleapis.com/resource_name"="speely-database"`를 더해 데이터베이스 VM을 뺀다.
- `database-password` 교체: 새 버전을 넣고, 위 psql에서 `\password speely`로 같은 값을 입력한 뒤, 서버를 재시작한다. 비밀번호가 셸 기록에 남지 않는다.
- `ledger_database = "postgres"`이면 야간 백업은 Postgres 원장을 한 읽기 전용 스냅샷(`REPEATABLE READ READ ONLY`)으로 읽어 새 SQLite 파일로 복사하고(표마다 행 수·SHA-256 대조), 그 파일을 같은 SPEELYB1 형식으로 봉인해 같은 버킷에 올린다. 복사가 실패하거나 어긋나면 백업 파일을 만들지 않으므로 아무것도 올라가지 않는다. 출력은 표 이름·행 수·해시뿐이고, 드라이버 오류는 종류와 SQLSTATE만 남긴다.
- 백업 실패 알림은 아직 없다. 업타임 알림은 `alert_email`을 설정할 때만 동작한다.
