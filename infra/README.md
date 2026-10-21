# Speely 운영 인프라 (GCP, Terraform)

이 디렉터리는 운영 환경 하나를 Terraform으로 정의한다. 대상은 GCP 프로젝트 `speely`(번호 319912985421, 결제 계정 연결됨, 통화 KRW), 리전 `asia-northeast3`(서울)이고, 도메인은 변수 `domain` 하나로 정한다(예: `speely.app`). 이 저장소의 어떤 작업도 리소스를 만들거나 배포하지 않는다. 아래 명령 중 `apply`, 버킷 생성, 배포는 사용자가 직접 실행한다. 이 단계들은 과금이 발생하고 서비스를 공개한다.

## 외부 서비스

| 서비스 | 용도 | 관리 위치 |
| --- | --- | --- |
| Porkbun | `speely.app` 도메인 등록(registrar). 네임서버만 Cloud DNS로 위임하고 DNS 레코드는 두지 않는다. | porkbun.com → Domain Management |
| Google Cloud (`speely`) | VM, Cloud DNS, Secret Manager, Artifact Registry, 백업 버킷, 감시·예산 | 이 디렉터리의 Terraform |
| Resend | 인증·복구 메일 발송(`noreply@speely.app`), 무료 등급 월 3,000통·일 100통(서버 한도 `SPEELY_MAIL_DAILY_LIMIT` 기본 100) | resend.com → Domains, API Keys. 키는 Secret Manager `resend-api-key`에만 둔다. |
| Typesafe (Jev, `api.typesafe.ai`) | 카드 원문 읽기·표 열 제안·카테고리·가계부 질문·디자인 요청 확인 | 키는 Secret Manager `typesafe-api-key`에만 둔다. |

## 구성

```
인터넷 ──80/443──▶ 고정 IPv4 ──▶ e2-small VM (Container-Optimized OS)
                                   ├─ caddy 컨테이너: Let's Encrypt 인증서, HTTPS 종료, 127.0.0.1:8787로 프록시
                                   ├─ speely-server 컨테이너: Fastify가 웹 빌드(SPEELY_WEB_ROOT)와 /api를 제공
                                   ├─ speely-backup.timer: 매일 03:00 KST 온라인 암호화 백업 → GCS(7일 보관)
                                   └─ 영구 디스크 /mnt/disks/speely: ledger/(SQLite), backups/, models/, caddy/
SSH는 IAP 경유만 허용(35.235.240.0/20 → 22). OS Login 사용. 프로젝트 SSH 키는 차단.
```

- **DNS**: Cloud DNS 영역에 apex A 레코드를 둔다. Resend의 DKIM·SPF·반송 MX 레코드는 변수 값을 넣었을 때만 만들어진다.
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

  그 밖의 권한은 없다.
- **기본 compute 서비스 계정**: `<프로젝트 번호>-compute@developer.gserviceaccount.com`(이 프로젝트에서는 `319912985421-compute@…`)은 GCP 기본값으로 프로젝트 `roles/editor`를 받는다. 이 계정으로 실행되는 것이 없으므로 Terraform이 `google_project_iam_member_remove`로 그 권한을 제거한다. 계정 자체는 남는다. 나중에 이 계정으로 무언가를 실행하려면 필요한 역할만 따로 부여한다. 제거하는 바인딩을 이 리소스 밖에서 다시 추가하면 다음 apply가 다시 지운다.
- **서버 환경**:
  - `NODE_ENV=production`
  - `SPEELY_DB=/data/speely.sqlite`(영구 디스크, 백업 작업도 같은 값을 쓴다)
  - `SPEELY_ORIGINS=https://<domain>,https://localhost,capacitor://localhost`: 웹, Android Capacitor(`androidScheme: https`), iOS Capacitor
  - `SPEELY_PUBLIC_WEB_ORIGIN=https://<domain>`
  - `SPEELY_MAIL_PROVIDER=resend`
  - `SPEELY_MAIL_FROM=Speely <noreply@<domain>>`
  - `SPEELY_TRUST_PROXY=127.0.0.1`(Caddy 뒤에서 실제 클라이언트 IP로 요청 제한)
  - 모델 다운로드 월 한도 `SPEELY_MODEL_MONTHLY_BYTES`: 기본 8 GiB, 예산 보호용

  서버는 언어 모델을 실행하지 않는다. 디자인 AI는 기기에서 실행되고, 서버는 Jev로 요청을 확인하고 결과 스키마를 검증만 한다.
- **로그**:
  - Fastify 로거는 꺼져 있다.
  - Caddy에는 `log` 지시어가 없어 접근 로그를 남기지 않는다.
  - 요청 본문은 어디에도 기록되지 않는다.
- **감시**:
  - `/api/health` 업타임 체크를 5분마다 실행하고, `"ok":true`가 응답에 있는지 확인한다.
  - `alert_email`을 설정하면 장애 알림 메일을 보낸다.
  - 예산 기본값은 월 **40,000원**이다(`monthly_budget_amount`). 50/90/100%(20,000/36,000/40,000원)에 도달하면 결제 계정의 관리자·사용자 이메일로 알림이 간다. 예상 지출(약 35,500원)이 원래 목표 30,000원을 넘으므로, 30,000원으로 두면 정상적인 달에도 매번 100% 알림이 온다. 40,000원 기준에서 100% 알림은 예상보다 많이 썼다는 뜻이다.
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

| 항목 | USD/월 | 원/월 |
| --- | ---: | ---: |
| e2-small 온디맨드 (Seoul $0.0215/h) | 15.69 | 22,750 |
| 사용 중인 고정 IPv4 ($0.005/h) | 3.65 | 5,290 |
| pd-standard 10 GB 부팅 + 10 GB 데이터 ($0.052/GB) | 1.04 | 1,510 |
| Cloud DNS 영역 1개 + 질의 | 0.20 | 290 |
| 송신: 웹/API 약 5 GB | 0.60 | 870 |
| 송신: 모델 다운로드 한도 8 GiB를 모두 쓸 때 | 1.03 | 1,490 |
| GCS 백업 (1 GB 미만, 7일) | <0.05 | <70 |
| Artifact Registry (0.5 GB 무료 이내), Secret Manager (활성 버전 6개 무료 이내), 업타임 체크·예산·로그 무료 한도 | 0 | 0 |
| **합계 (부가세 전)** | **≈22.3** | **≈32,300** |
| **합계 (부가세 10% 포함)** | | **≈35,500** |

e2-small 온디맨드는 원래 목표 30,000원을 약 5,000원 넘는다. 사용자는 이 예상치를 받아들였다. 그래서 기본 구성은 e2-small을 유지하고, 예산 알림 기준을 40,000원으로 둔다. 비용을 줄이고 싶을 때의 선택지는 다음과 같다(`machine_type`은 변수다).

| 선택지 | 부가세 포함 월 예상 | 비고 |
| --- | ---: | --- |
| `machine_type = "e2-micro"` (1 GB RAM, $7.84) | ≈23,000원 | Node 서버와 Caddy만 돌리면 충분할 가능성이 높다. 메모리는 실측이 필요하다. |
| e2-small 1년 약정(CUD, $9.88) | ≈26,300원 | 약정은 1년간 해지할 수 없는 과금이다. 콘솔에서 사용자가 직접 구매한다. |
| `network_tier = "STANDARD"` | 송신·IP 소폭 절감 | 서울 리전에서 지원되는지 apply 전에 확인한다. |

모델 파일(약 640 MB)의 다운로드 1회는 약 110원이다. `model_monthly_bytes` 기본값 8 GiB는 전체 다운로드 약 13회에 해당한다. 사용자가 늘면 이 값과 예산을 함께 조정한다.

출처: [gcloud-compute.com asia-northeast3](https://gcloud-compute.com/asia-northeast3.html), [Compute Engine 가격](https://cloud.google.com/compute/all-pricing), [고정 IP 가격](https://cloud.google.com/vpc/network-pricing#ipaddress).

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
# billing_account_id를 채운다. 필요하면 machine_type과 alert_email도 정한다.
```

### 4. init, plan, apply

```sh
terraform -chdir=infra init -backend-config=backend.hcl
terraform -chdir=infra plan -out=production.tfplan
terraform -chdir=infra apply production.tfplan   # 과금 시작
rm infra/production.tfplan                        # 계획 파일에는 state 스냅샷(결제 계정, IP)이 들어 있다. git은 무시하지만 남겨 두지 않는다.
terraform -chdir=infra output name_servers
```

새 프로젝트의 첫 apply는 방금 켠 API가 전파되기 전에 일부 리소스를 만들려다 `SERVICE_DISABLED` 또는 `has not been used in project speely ... it is disabled` 403으로 실패할 수 있다. 몇 분 기다린 뒤 `plan -out=production.tfplan`과 `apply`를 다시 실행한다. 이미 만든 리소스는 그대로 두고 나머지만 만든다.

첫 apply에는 몇 분이 걸린다. 디스크 생성, API 활성화, VM 부팅이 포함되기 때문이다. VM은 이미지와 비밀값이 아직 없어서 서버 시작을 30초마다 재시도한다. 7번(비밀값)과 9번(첫 이미지 배포)을 마치면 정상으로 시작한다.

### 5. Porkbun 네임서버를 Cloud DNS로 변경

1. Porkbun → **Domain Management** → `speely.app` → **Details** → **Authoritative Nameservers** → **Edit**로 간다.
2. 기존 Porkbun 네임서버 4개(`*.ns.porkbun.com`)를 모두 지운다.
3. `terraform -chdir=infra output name_servers`의 4개 값을 넣는다(`ns-cloud-xN.googledomains.com`, 끝의 점은 빼도 된다).
4. Porkbun에서 DNSSEC(DS 레코드)를 켜 두었다면 바꾸기 전에 먼저 지운다. 그대로 두면 해석이 실패한다.
5. 전파를 확인한다. 몇 분에서 길면 하루가 걸린다.

```sh
dig NS speely.app +short
dig A speely.app @8.8.8.8 +short   # = terraform output static_ip
```

`.app`은 HSTS preload 목록에 있어서 브라우저가 HTTPS로만 접속한다. Caddy는 DNS가 VM IP를 가리키는 순간 Let's Encrypt 인증서를 자동으로 발급한다. 80/443이 열려 있으므로 이 조건을 충족한다. 그 전까지는 백오프하며 재시도하고, 백오프 간격은 길어질 수 있다. `dig`가 고정 IP를 돌려주기 시작하면 Caddy를 한 번 재시작해 바로 발급받게 하고, 로그에서 인증서 발급을 확인한다.

```sh
gcloud compute ssh speely --zone asia-northeast3-a --tunnel-through-iap --command \
  'sudo systemctl restart speely-caddy.service; sleep 30; sudo journalctl -u speely-caddy -n 50 --no-pager | grep -iE "certificate obtained|error"'
curl -sI https://speely.app/api/health | head -1   # HTTP/2 200
```

### 6. Resend 도메인

1. Resend → **Domains** → **Add Domain** → `speely.app`을 추가한다. 리전은 가까운 Tokyo(ap-northeast-1)를 권장한다.
2. Resend가 보여 주는 DNS 레코드를 `infra/terraform.tfvars`에 옮긴다.

   | Resend의 레코드 | 변수 |
   | --- | --- |
   | TXT `resend._domainkey`: `p=...` 값 전체 | `resend_dkim_public_key` |
   | TXT `send`: `v=spf1 include:amazonses.com ~all` | `resend_spf_value` |
   | MX `send`: 우선순위와 호스트를 함께, 예 `10 feedback-smtp.ap-northeast-1.amazonses.com` | `resend_bounce_mx_value` |

   호스트 이름이 `send`가 아니면 `resend_records_subdomain`을 바꾼다.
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

서버 사용자(uid 1000)가 메타데이터 서버에서 토큰을 받을 수 없는지 확인한다. 연결이 거부되어야 한다.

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

- 서버 로그는 `sudo journalctl -u speely-server`, 인증서 상태는 `sudo journalctl -u speely-caddy`로 본다.
- COS는 부팅할 때마다 `/etc`를 초기화하고 cloud-init(`user-data`)을 다시 적용한다. Terraform이 `user-data`를 바꾸면 메타데이터는 바로 갱신되지만, 반영하려면 VM을 재부팅해야 한다: `sudo reboot`.
- 데이터 디스크 `speely-data`에는 `prevent_destroy`가 걸려 있다. `terraform destroy`로 원장을 지울 수 없다.
- 백업 실패 알림은 아직 없다. 업타임 알림은 `alert_email`을 설정할 때만 동작한다.
