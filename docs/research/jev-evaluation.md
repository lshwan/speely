---
description: "Evaluation and adoption of TypeSafe Jev: merchant categories (with in-context examples), and since 2026-10 every former local-model job except diary design — extraction, column suggestion, ledger chat — with what leaves the device, quotas and measured results."
---

# Jev 소비 분류 평가

## 이전 검토 이력

2026-09-21 사용자가 TypeSafe Jev 비교를 제안했고, 공식 문서 확인 후 기존 방식으로 계속 진행하도록 요청했다. 따라서 Jev를 앱에 연결하지 않고 준비 중인 평가 코드를 정리했다. API 키 연결·실제 요청·개인 자료 전송은 수행하지 않았다. 임시 dry-run은 네트워크 요청0회였다.

[공식 소개](https://docs.typesafe.ai/introduction)와 [Choice 문서](https://docs.typesafe.ai/primitives/choice)에 따르면 Jev는 주어진 선택지와 확률·신뢰도를 반환한다. 카테고리 제안의 후보이지만 현재 가맹점 문자열 누락이라는 추출 문제를 해결한 근거는 없다. [모델 문서](https://docs.typesafe.ai/models)는 영어 외 언어의 자체 평가를 권장한다. 한국어 성능 비교는 수행하지 않았다.

기존 기기 내 작은 모델을 유지한다. 진행 중인240건 합성 추출 평가 → 결과 무결성 검증 → 기본/학습 후보 모델의 표 열 선택·분류22건 비교 → Android 일괄 카드사 수정 UI 재시험을 이어간다. 실제 카드사·실물 기기와 운영/스토어 준비의 미완료 범위는 유지한다.

## 2026-09-23 실제 API 평가

사용자가 Jev 권한을 얻고 JEV_KEY로 분류 평가를 요청하여 보류를 해제했다. 환경변수의 키를 서버측 CLI에서만 읽었다. 실제 카드 명세서·사용자 거래·식별자는 전송하지 않았으며 고정된 합성 가맹점 이름74개만 보냈다. 앱에 API를 연결하거나 로컬 추출 모델을 교체하지 않았다.

공식 [HTTP API](https://docs.typesafe.ai/api)와 [모델 문서](https://docs.typesafe.ai/models)를 확인하고 `POST https://api.typesafe.ai/v1/systemone`의 Choice를 사용했다. 모델은 `jev-1.13.0`으로 고정했고 모든 응답에서도 같은 버전을 확인했다. API 키는 Authorization 헤더에만 사용하며 리디렉션을 거절한다. 요청당45초 제한, 최대74회, 자동 재시도 없음, HTTP 오류 시 중단한다. 별도 SDK나 의존성은 추가하지 않았다.

### 비교 방법과 결과

기존 한국어 tableCategoryPrompt의 분류 정책·예시를 유지하고 JSON 출력 요구만 Choice 선택 요구로 바꿨다. 같은10개 카테고리를 제공했고 정답은 요청에 포함하지 않았다. 가맹점명만 입력했으므로 시간·금액·장소·개인 규칙을 이용한 맥락 분류는 이번 평가 범위 밖이다.

| 평가 집합 | 앱 기본 로컬 모델 | 이전 추출 학습 후보 | 다중 작업 로컬 후보 | Jev 1.13.0 |
| --- | --- | --- | --- | --- |
| 기존 분류 진단14건 | 13/14 | 13/14 | 13/14 | 14/14 |
| 합성 test 분류60건 | 미평가 | 미평가 | 60/60 | 60/60 |

Jev 총74/74. 기존14건의 기본 모델은 이름에 포함된 명령, 이전 후보는 백화점, 다중 작업 후보는 택시에서 틀렸으며 Jev는 이 사례들을 모두 맞췄다. 백화점·결제대행·불명확한 법인명·알 수 없는 이름은 기타로 반환했다. 잘못된 업종을 억지로 추측하지 않는 것은 성공으로 채점한다. 기타 답변의 높은 confidence는 실제 구매 품목을 안다는 뜻이 아니다.

합성 자료는 업종을 명시한 이름이 많고 학습 자료와 어휘/형식 계열이 겹친다. 따라서74/74를 실제 한국 카드 소비의100% 정확도나 일반적인 모델 우위로 해석하지 않는다. 실제 명세서와 사람이 확인한 정답, 브랜드/약칭, 복합 업종, 금액·시간 맥락, 사용자 규칙은 추가 평가가 필요하다. 추출된 가맹점명의 누락을 Jev가 복원했다는 증거도 없다.

응답 시간은 네트워크 포함 중앙값272ms/p95399ms,74회 합계21.395초다. 동시성1의 개발 환경 측정이며 운영 SLA가 아니다. 입력55,907토큰/출력7,252토큰. 공식 문서의 입력100만토큰당$0.042, 출력 무료 기준 추정$0.002348094이며 실제 청구서 확인 값은 아니다. 같은 입력 길이로1만건이면 약$0.3173,10만건이면 약$3.1731이다. 서버 등 다른 운영비와 환율은 포함하지 않았다.

실행 세션99727 종료0. 타입 검사12517 종료0, fixture 검증74건/네트워크0회 통과. 보고서 `reports/jev-category-v1.json` 및 재채점/해시 대조 `reports/jev-category-v1-verification.json`에 기록했다. 결과 SHA256은4bcff87e3abf3d1eb5229de86e3a3886f0b544db18c0a2ba2a87c65b5e244e9f이며 평가 전후 소스 변경은 없다. 키와 보고서는 Git에 넣지 않는다.

```sh
# TYPESAFE_API_KEY는 환경변수에 별도로 설정한다. 매번 새로운 보고서 경로 필요.
npx tsx experiments/server-model/eval-jev-category.ts --validate-fixtures
SPEELY_JEV_REPORT=reports/jev-category-new.json npx tsx experiments/server-model/eval-jev-category.ts
```

현재 판단: 서버 측 분류 후보로 유망하다. 기존 기기 내 추출은 유지하고, 실제 자료 평가 및 외부 전송 정책을 확정한 뒤 앱 통합 여부를 결정한다. 공식 문서는 고객 요청/응답으로 학습하지 않는다고 설명하지만, 일반 계정의 무보관을 보장한다고 해석하지 않는다. 이번 실행에서는 합성 자료만 전송했다.

## Engine adoption — 2026-09-23

The user selected Jev as the spending category engine. The application now calls `POST /api/categories/suggest`, using server-only `JEV_KEY` and pinned `jev-1.13.0`. No client environment variable or SDK key is bundled. Set `JEV_KEY` in the API process environment; restart an already-running API process if its environment lacks the key.

- On-device extraction and table column detection remain local. Their category output is no longer used by the foreground import flow. Jev receives only a merchant string, never the source statement, account ID, amount, date, card number or household context. Merchant text can itself contain personal information: the UI asks users to remove it first and explains external TypeSafe processing. This is data minimization, **not anonymization** or a zero-retention claim.
- Table and foreground text imports request Jev suggestions by default with a visible opt-out. Existing captured notifications are locally read, then start at `기타` when opened; the user can request Jev in the review screen. Background notification reading does not silently upload data. Already saved/manual categories are preserved. User rules still apply in the existing ledger flow, and imported suggestions still require confirmation.
- Requests carry at most 10 merchants; client/server deduplicate within the operation and restore original order. No server merchant cache or raw upstream logging. Reject invalid models, categories, probabilities or incomplete replies. No automatic retries or fallback to the previous category model. Network failure preserves review data; offline users can assign categories manually.
- Existing authentication, Origin and CSRF checks apply. Each batch has a 20-second provider deadline, with checks between calls and before returning to detect revoked sessions. Browser cancellation aborts the client request; an already accepted provider batch may continue up to its deadline. Native HTTP results are discarded after cancellation. Account teardown cancels active client classification jobs.
- Durable SQLite reservations limit each account to 500 and the service to 10,000 merchant calls per Seoul (KST) calendar day, matching the AI quota, including failures. Endpoint rate limit: 30 batches/minute per IP. Only account/day/count metadata is stored, old days are removed on the next reservation; account deletion folds counts into an unlinked total. These are initial safeguards, not a complete production billing system.

Validation: all 309 unit/integration tests, typecheck and web production build passed. Desktop/mobile browser regression suite: 20/20, including explicit API doubles for invalid replies, cancellation, and text-import retry preserving extracted fields. **Actual Jev API through the browser and server: 2/2**, desktop and mobile viewport; only synthetic merchants, separate E2E database, no user ledger writes. Four actual merchant classifications across these two flows. Physical Android/iOS installation of this change has not been verified. Real merchant ground-truth accuracy and production provider/legal review remain pending; the earlier 74/74 synthetic result is not a real-world guarantee.

Physical follow-up: S24 updated to the verified `aea2aeb` APK on 2026-09-23. Native Capacitor HTTP called actual Jev with two synthetic merchants (교통/카페, 917ms), with unchanged ledger and 60-row private preview. This is native transport evidence, not physical UI classification of real user statements. See `beta-current-status.md` for APK identity and recovery evidence. iOS physical verification is still pending.

Regression isolation (at the time): default Playwright servers cleared an inherited `JEV_KEY`, and provider calls needed an explicit opt-in. Every harness now runs against the real Jev with a non-production `TYPESAFE_API_KEY`, and there is no synthetic Jev. Full fingerprinted regression was started with source snapshot `reports/full-regression-1790159917226-source.json` (223 files). Terminal results must be checked before claiming the full suite passed.

2026-09-23 additional local static scan: pinned Semgrep1.176.1 controls5/5, app/shared/server84 files, findings0, no source changes. This includes the Jev adapter and remains limited to five syntactic policies, not native code or full taint/security assurance. Reproduce with `SPEELY_SEMGREP_BIN=.cache/semgrep-venv/bin/semgrep python3 security/scan-static.py` in this workspace, or install the pinned CI tool first. The initial unqualified invocation could not find `semgrep`; the verified local virtualenv run succeeded. Default regression remains running; no full-suite pass is claimed yet.

2026-09-23 source credential scan at commit `fdc14cb`: pinned checksum-verified Gitleaks8.30.1 inspected568 tracked/nonignored current files, both fabricated-secret controls passed, findings0. Every recorded input hash was rechecked before this documentation update. Reports are `reports/secret-scan.json` and `reports/secret-scan-summary.json`; reproduce with `python3 security/scan-secrets.py`. This does not scan Git history or ignored private data. The actual key absence checks for the web/Android artifacts are separate evidence above.

2026-09-23 iOS follow-up: actual Jev classification through native HTTP passed in the iOS18.1 simulator. Synthetic XLSX → explicit column selection → 식비/카페 preview → save two rows totaling14,000KRW → terminate/relaunch. Independent database, provider reservation count2, HTTP200 and current70 web source hashes verified. This isolates the Jev/file/save path; local extraction and physical iPhone were not tested. That run used the earlier `eval-ios.ts` with server-side `JEV_KEY`; the case now runs as `npx tsx scripts/device/ios/ios-suite.ts --only jev` against the real Jev with a non-production `TYPESAFE_API_KEY`; that run has not been repeated since. Detailed evidence is in `ios-validation.md`.

Full default regression completed 2026-09-23 20:09 KST: `npm run check` (309 unit/integration tests, typecheck, production build) and `npx playwright test` passed. Chromium desktop/mobile viewport:254 passed,18 opt-in tests skipped,0 failures/flaky/global errors;30.3min includes deliberate registration rate-limit waits. All223 fingerprinted source files were unchanged, independently rehashed after completion. Reports: `reports/full-regression-1790159917226-{validation,browser,source,independent}.json`. Default suite has no Jev key and uses explicit doubles where appropriate; actual Jev browser/native evidence remains separately identified above. This completes the previously pending regression, not physical iPhone, all-card-issuer or full MVP qualification.

Native cancellation follow-up: the iOS18.1 `table-cancel` suite passed against real Jev with a test-only delayed first response. Cancelling26 selected synthetic rows discarded the late first batch, retained raw text/selection and sent no further automatic batches. An explicit two-row retry saved only14,000KRW and correct categories after app restart. Independent API/SQLite/source verification passed;12 provider reservations reflect10 already-accepted cancelled-batch merchants plus2 retried merchants. This is cancellation/result-discard evidence, not provider-side cancellation or physical iPhone qualification. Reproduction and limitations: `ios-validation.md`.

## All local-model jobs on Jev — 2026-10-21

The user moved every job a GGUF model did onto Jev, except diary design, which keeps the server GGUF model. Every call goes through the Speely server's one `JevClient` with server-only `TYPESAFE_API_KEY` (never `JEV_KEY`, never a client key). The model is pinned to `jev-1.14.0` in `domain/jev-model.ts`, and responses naming another model are rejected. Screenshot import stays out of scope: Jev can only choose among candidates it is given.

Jev never writes text; it answers noul (yes-probability) and choice questions. Each job is built from those:

| Job | Jev primitive | Validation kept |
| --- | --- | --- |
| Card text extraction (paste, file, SMS/notification capture) | Text split on whitespace; one noul per segment per field (merchant, amount, date, time), so a field is its yes-segments in order, copied from the source. Choices for purchase/refund, installments, currency, and issuer (only issuers named in the text). A multiple-payments noul re-reads a section line by line. | `prepareExtractionReview`: exact integer won, real dates, evidence present in the source; empty, non-contiguous or invalid fields are refused for manual entry |
| Table column suggestion | One choice per field among the column numbers plus `none`; headers only, no rows | `validateTableMapping` |
| Merchant categories | One choice among the 10 categories, with structured criteria `{what, not_for, examples}` | `categorySchema` |
| Ledger chat | One request: an answerable noul, plus choices for period, result kind, category, one person and their role, and optional group category / shop | Aliases checked against the household; custom dates parsed from the request; fixed-form title and clarification |

What leaves the device: raw card text, column headers, merchant names and chat questions now go to Jev after `redactIdentifiers` on the client and again on the server. The server does not store them, with one exception: merchant names sent for categorization are kept with the suggested and final category in an anonymous log (no account, trace or time finer than the day; person-like names dropped) for up to 90 days, as the category agreement and the privacy policy say. Ledger rows, amounts and household names the user did not type are not sent. Chat offers every word of the question as a possible shop without consulting the ledger. It offers a member or group category only when the question already names it, so the option's presence tells Jev that the typed word is a name in this household; nothing else about the household is sent. Android auto-read uploads only after the user saves the setting under the Jev disclosure (`AUTO_READ_DISCLOSURE = "jev-1"`); an older on-device consent does not authorize it. The closed-app WorkManager reader is retired, because it has no session to reach the server: capture is read in the app. This needs an APK rebuild.

Quotas: one `category_usage` table counts every Jev request in Seoul days. The limits are 1,500 per account and 30,000 for the service (`server/model/jev-client.ts`). A job reserves its requests up front and returns the ones it did not send. A 100-row statement takes at most about 80 extraction and 100 category requests, so the account limit covers several full imports a day. At about 2k input tokens per request, the service limit is about $2.5/day at $0.042/Mtok.

Measured on real Jev, synthetic data only:
- Extraction: per-segment reads were correct on all 5 synthetic SMS cases (about 3k tokens and 200 ms each). A 100-segment, 500-question request took 52.8k tokens and 579 ms with no wrong answer.
- Column suggestion: 4 of 4 correct.
- Chat: 12 of 12 synthetic questions produced the exact expected query, roles included, on two runs. One explicit date became a one-day range. A prediction request and a prompt injection were both refused with the clarification. Rerun: `TYPESAFE_API_KEY=… npx tsx experiments/server-model/eval-jev-chat.ts`.
- Categories with in-context examples (`domain/jev-category-examples.ts`, version `category-examples-1`): the 74-case synthetic eval scored 74/74 with and without examples, at 14.9% 기타 both ways, all expected 기타. That set is saturated. On 59 public brands outside the example set, 기타 fell from 30.5% to 20.3% and accuracy rose from 45/59 to 53/59, with no answer getting worse. Input tokens per request rose from about 750 to 2.2k.

```sh
SPEELY_JEV_REPORT=reports/jev-category-examples.json npx tsx experiments/server-model/eval-jev-category.ts --examples
```

Not yet verified: real statements and real merchants (the user runs those locally), the Android build, and the instrumented tests after the native change.
