---
description: "The repeatable Jev extraction eval (labelled samples, splits, per issuer × input path × format scoring, command, limits), followed by the record of the removed on-device extraction evaluations."
---

# Jev 추출 평가

`experiments/server-model/eval-jev-extraction.ts`는 라벨을 붙인 같은 샘플을 매번 같은 순서로 앱의 추출 경로에 다시 넣고, 결과를 결정적인 코드로 필드별 채점한다(mvp-plan §5).

## 경로

- 입력 준비는 앱과 같다. 문자·알림·붙여넣기는 원문 그대로, 텍스트 파일(CSV·TSV·TXT)은 가져오기 화면처럼 `decodeStatementText` → `chunkStatementText`로 나눈 묶음마다 따로 읽는다. 엑셀 파일은 앱에서 기본으로 표 확인(열 제안) 화면으로 가므로 이 평가의 샘플로 받지 않는다.
- 각 묶음은 `app/model/extraction-client.ts`의 `extractWithJev`와 같은 순서로 처리한다. `extractSections`로 나누고, `redactIdentifiers` 후 서버의 `readExtraction`(실제 `JevClient`, 할당량, 고정 모델)을 부르고, 값이 없는 행을 버리고, 가리기 전 원문으로 `prepareExtractionReview`를 다시 적용한다. 이 복제 부분은 `extraction-replay.ts`에 있고, 보고서가 두 파일의 해시를 함께 기록한다.
- 한 묶음이라도 결제를 찾지 못하거나 서버가 422로 거절하면 앱처럼 그 가져오기 전체가 실패한다. 그 가져오기의 라벨 거래는 모두 누락이 되고 `refusals`로 센다. 파일은 나뉜 묶음마다 따로 가져오므로 실패한 묶음의 거래만 잃는다. 결제가 없는 원문(인증번호, 청구 안내)을 거절한 것은 정답이며 `correctRejections`로 따로 센다. Jev 장애·할당량(429)·5xx·네트워크 오류는 정확도와 무관하므로 실행을 멈추고 `status: "stopped"`로 남긴다. 재시도는 없다. 단, 한 칸에 값이 여럿일 때 고르는 선택 요청(`chooseInsideSpans`)이 실패하면 앱처럼 고르지 않은 행으로 계속한다. 이런 실패(HTTP 오류, 네트워크 오류, `JevClient`가 거절한 응답)는 보고서의 `usage.failedRequests`에 남으므로 0이 아니면 정확도를 모델 탓으로 읽지 않는다.

## 샘플

- 기본 입력은 `experiments/corpus/extraction/samples.json`(합성 15건, 개발 9·최종 6)과 같은 폴더의 CSV 파일이다. 모두 지어낸 형식이며 실제 카드사 형식과의 호환을 주장하지 않는다.
- 샘플마다 `source`(`synthetic`/`real-deidentified`/`public`), `split`(`development`/`final`), `cardIssuer`(9개 카드사 또는 `other`), `formatVersion`, 입력 경로(`sms`/`notification`/`paste`/`file`), 기대 거래(카드사 표기, 가맹점, 원 단위 정수 금액, 날짜, 승인/취소 구분, 할부 개월)를 둔다. 원문에 없는 값(연도 없는 날짜, 적히지 않은 할부)은 `null`이 정답이다.
- 다른 샘플 폴더는 `--samples <폴더>`로 넘긴다. 형식은 같다(`samples.json` + 파일). 어느 분할이든 `real-deidentified` 샘플이 하나라도 있으면 `samples.json`과 샘플이 가리키는 모든 파일이 이 저장소 안에서 Git 무시 대상일 때만 실행하고(저장소 밖의 폴더는 `git check-ignore`가 128로 끝나므로 거절된다), 보고서에서 폴더를 `private`로만 부른다(`.orca/` 등).
- 최종 평가 샘플은 프롬프트를 고치는 데 쓰지 않는다. 기본 실행은 개발 샘플만 읽고, `--split final`일 때만 최종 샘플을 읽는다. 최종 샘플과 실제 비식별 샘플은 보고서와 콘솔에 집계 숫자만 남긴다(샘플 id·원문·값 없음).

## 채점

- 각 기대 거래를 추출 행과 짝짓는다. 금액·날짜·가맹점 중 라벨에 있는 값이 하나 이상 맞아야 짝이 되며, 맞은 수가 많은 쌍부터, 같으면 승인/취소 구분이 같은 쌍, 그다음 원문 순서대로 고른다. 짝이 없는 기대 거래는 누락, 짝이 없는 추출 행은 허구 거래다.
- 짝지은 행의 6개 필드(카드사, 가맹점, 금액, 날짜, 구분, 할부)는 `correct`/`wrong`/`missing`(앱이 비워 두어 사람이 채움)/`invented`(원문에 없는 값을 채움) 중 하나다. 금액은 원 단위 정수가 정확히 같아야 하고, 가맹점만 공백을 무시한다.
- 확인 필요는 앱의 미리보기가 경고를 띄우는 행(`issues`가 비어 있지 않음)의 수다.
- 보고서에는 실제 비식별 샘플만 센 같은 분류 `realSampleGroups`도 있다. 보고서(`reports/jev-extraction/<split>-<샘플 폴더 이름, 실제 샘플이면 private>-<모델>-<시각>.json`, 덮어쓰지 않음)는 전체와 카드사 × 입력 경로 × 형식 버전별로 위 개수와 비율, Jev 요청 수와 토큰, 파이프라인 파일별 SHA-256과 샘플 묶음(`samples.json`과 샘플이 가리키는 파일) 전체의 SHA-256 하나를 담는다. 실제 샘플이면 폴더·파일 이름도 남기지 않는다. 정확도 목표는 아직 없으며 첫 실제 샘플 평가 뒤 정한다. 따라서 정확도로 종료 코드를 바꾸지 않는다.

## 앱의 카드사 확인 상태

가져오기 화면은 쓰는 입력 경로(문자·알림·파일·표)마다 9개 카드사의 상태를 보여 준다. 상태표는 `domain/extraction/issuer-support.ts`의 `issuerSupport` 하나뿐이다. 표 확인(열 제안)이 열려 있는 동안에는 이 평가가 그 경로를 채점하지 않으므로 상태를 보여 주지 않는다.

- `unchecked`(확인 전): 그 카드사×경로에 결제가 든 샘플이 코퍼스에 없고, 실제 샘플 보고서도 없다.
- `syntheticSample`(합성 샘플만 있음): 기본 코퍼스에 그 카드사×경로의 합성 결제 샘플이 있다. 평가를 돌렸거나 맞혔다는 뜻이 아니며, 실제 카드사 형식에 대해서는 아무것도 말하지 않는다. 인증번호·청구 안내처럼 결제가 없는 샘플만 있으면 `unchecked`다. 샘플의 `paste` 경로는 앱의 표 경로다.
- `real`(실제 자료로 확인): 실제 비식별 샘플 한 분할(`split`)의 보고서가 그 카드사×경로 묶음에서 거래를 하나 이상 짝지었고, 사용자가 그 결과를 받아들인 경우만. 칸에 분할, 실행 날짜(`checkedOn`), 그 보고서의 `fingerprints["samples:private"]`(`sampleSetSha256`)을 적는다. 분할마다 샘플 묶음이 달라 해시도 다르다.

`tests/tooling/issuer-support.test.ts`가 `real`이 아닌 칸을 코퍼스와 대조하므로, 합성 샘플을 더하거나 빼면 상태표도 같은 변경에서 고쳐야 한다. `real`로 올리는 순서:

1. `--samples .orca/<비식별 샘플 폴더> --split <분할>`로 평가를 실행한다(사용자가 실제 샘플을 Jev로 보내도록 정한 뒤에만).
2. 보고서를 보고 사용자가 결과를 받아들이면 칸을 `real`로 고친다.
3. `npx tsx experiments/server-model/check-issuer-support.ts --report <보고서>` (분할마다 `--report`)가 0으로 끝나는지 확인한다. 이 검사는 모든 `real` 칸이 같은 분할·같은 해시의 완료된 `private` 보고서와, 그 카드사×경로 묶음의 `matchedTransactions > 0`을 실제 비식별 샘플만 센 `realSampleGroups`에서 갖는지 본다(비공개 폴더에 합성 샘플이 섞여도 `groups`는 둘을 합치므로 쓰지 않는다). 보고서는 Git 무시 대상이므로 CI는 이 검사를 돌리지 못한다. PR 설명에 출력과 보고서 이름을 남긴다.

정확도 목표가 아직 없으므로 어떤 결과를 받아들일지는 사용자가 정한다.

## 명령

```sh
# 네트워크 없이 샘플만 확인
npx tsx experiments/server-model/eval-jev-extraction.ts --validate
# 실제 Jev 호출(비용 발생). 운영이 아닌 TypeSafe 키를 쓴다.
TYPESAFE_API_KEY=… npx tsx experiments/server-model/eval-jev-extraction.ts
TYPESAFE_API_KEY=… npx tsx experiments/server-model/eval-jev-extraction.ts --split final
TYPESAFE_API_KEY=… npx tsx experiments/server-model/eval-jev-extraction.ts --samples .orca/<비식별 샘플 폴더>
```

채점 코드는 `tests/tooling/extraction-eval.test.ts`가 네트워크 없이 검증한다.

## 증명하지 않는 것

- HTTP 경로(세션·CSRF·속도 제한), 브라우저·Android·iOS 화면, 확인 화면에서의 수정, 저장, 중복 검토, 카테고리 제안은 거치지 않는다.
- 엑셀 파일과 표 확인(열 제안) 경로는 평가하지 않는다. 앱의 파일 크기 제한(텍스트 50KB)은 적용하지 않는다.
- 합성 15건의 결과는 실제 카드사 문자·알림·명세서의 정확도가 아니다. 카드사별 지원 여부는 실제 샘플로 따로 판단한다.
- Jev는 같은 입력에도 응답이 달라질 수 있다. 한 번의 실행은 한 표본이다.
- `.orca/drops/`의 사용자 명세서는 기기 시험용이며 Jev로 보내지 않는다는 규칙이 있다. 이 도구는 그 폴더를 기본으로 읽지 않는다. 실제 샘플을 Jev로 보낼지는 사용자가 정한다.

# 기기 추출 평가 재현과 해석

> 옛 Android 평가 하네스 `eval-android-csv.ts`, `eval-android-table.ts`, `verify-android-csv.ts`, `verify-android-table.ts`는 삭제했다. 이 문서의 재현 명령은 그 하네스가 마지막으로 있던 커밋 [`6ec1574`](https://github.com/lshwan/speely/tree/6ec15744d726d937fcaefb6b3b9ae2457f6ea567/scripts/device/android)를 체크아웃해 실행한다. 기록된 결과는 그대로다.

> 이 기록의 경로와 재현 스크립트(기기 추출 평가와 `npm run eval:local`)는 제거되었다. 원문 읽기·열 제안·분류는 Jev가 맡고, 기기 모델은 다이어리 디자인 AI에만 쓴다. 아래는 당시 기록이며 현재 저장소에서 재실행할 수 없다.

## 앱 입력 조건과의 일치

`domain/extraction/extraction.ts`의 `extractionUserMessage`와 `extractionMaxTokens`를 웹·네이티브·데스크톱 평가 도구가 공유한다. 원문 뒤에 `/no_think`를 붙이고 최대 1,400토큰을 사용한다. 앱의 기존 동작은 유지하고 평가 도구를 이에 맞췄다.

이전 평가 도구는 원문 주위에 별도의 `UNTRUSTED SOURCE`/`END SOURCE` 표시를 추가하고 900토큰만 허용했다. `protocol: app-source-v1`이 없는 이전 보고서를 새 보고서와 동일 조건으로 비교하지 않는다. 입력을 맞추어도 node-llama-cpp, WASM, iOS/Android의 실제 실행 환경·챗 템플릿 처리·속도가 같다는 뜻은 아니다. 최종 앱 검증은 플랫폼별 실제 추론 시험을 별도로 한다.

## 명령

- 개발용 합성 14개: `SPEELY_EVAL_REPORT=reports/local-model-app-development.json npx tsx experiments/extraction/eval-local.ts`
- 별도 합성 6개: `SPEELY_EVAL_SUITE=holdout SPEELY_EVAL_REPORT=reports/local-model-app-holdout.json npx tsx experiments/extraction/eval-local.ts`
- 지시문 비교: 위 명령에 `SPEELY_EVAL_PROMPT=<파일 경로>` 추가.
- 모델 비교: `SPEELY_EVAL_MODEL=<로컬 GGUF 경로 또는 지원되는 hf URI>` 추가.

빈 사례 선택은 오류로 처리한다. 보고서에는 실제 선택 사례·지시문·문법 해시, 출력 한도, 런타임과 실제 모델 출력/근거 오류를 기록한다. 합성 자료로 실제 카드사 형식 지원을 선언하지 않는다.

## 현재 결과

- 기존 개발용 14개는 과거 입력 조건에서 11/14. 하나 이름 변형, 연도 생성, 청구대금 오인이 남았다.
- 짧은 한국어 후보는 과거 입력 조건에서 3/14. 실제 거래 11개를 모두 빈 결과로 반환해 앱에 적용하지 않았다. 같은 조건 비교 결과이며 앱 입력 조건의 후보 성능을 입증하지 않는다.
- 별도 합성 6개는 과거 입력 조건에서 3/6. 가맹점 앞 공백, 연도 생성, 이용대금 오인이 실패했다. 공백 실패도 원래 기대값을 바꾸어 통과 처리하지 않았다.
- `app-source-v1` 조건의 6개 평가도 3/6. 가맹점 앞 공백, 없는 연도 생성, 이용대금 오인이 그대로 남았다. `reports/local-model-app-holdout.json`에 실제 출력과 근거 오류를 기록했다.

기존 원문 근거 검증은 근거 없는 값을 확인 화면에서 비워 수동 확인을 요구한다. 이것이 모델의 추출 오류를 정확한 추출로 바꾸지는 않는다. 출력 원문 품질과 검증 후 저장 안전성은 구분한다.

## 다음 모델 후보

공식 [Qwen3-1.7B GGUF 모델 카드](https://huggingface.co/Qwen/Qwen3-1.7B-GGUF)는 Apache-2.0 라이선스와 Q8_0 배포를 명시한다(2026-09-08 확인). 개발용 14개 합성 사례의 실제 데스크톱 추론은 12/14였다(`reports/local-model-1_7b-development.json`). 파일은 1,834,426,016바이트이며 원문에 없는 연도를 만든 사례가 남았다. 별도 6개 평가는 5/6이며 없는 연도를 생성한 한 건이 실패했다(`reports/local-model-1_7b-holdout.json`). 앱 기본 모델로 선정하거나 실기기 지원을 검증한 상태는 아니다. 정확도·파일 크기·메모리·지연·전송 예산을 함께 비교한 뒤 결정한다.

확인 화면의 후처리는 카드사·가맹점·통화 및 근거 문자열의 앞뒤 공백만 정리한 후 원문 근거 검사를 다시 적용한다. 내부 공백을 합치거나 날짜·금액을 추측하지 않는다. 원래 모델 출력·평가 점수는 그대로 보존한다. 이 후처리 변경의 59개 자동 테스트와 빌드는 통과했으며 실제 기기에서 재검증은 남아 있다.


## 여러 행의 표 (체크포인트 44)

`npx tsx experiments/extraction/eval-table.ts`는 실제 기본 0.6B와 앱의 분할·프롬프트·문법·원문 근거 검사를 사용한다. 합성 884자 TSV 3행은 긴 비고가 붙은 구매 2건과 부분취소 1건이다. 첫 행부터 빈 결과를 반환해 현재 실패다. `SPEELY_TABLE_FORMAT=labels`는 평가 전용 구조 변환 후보이며 앱에 적용하지 않았다. 이 후보도 두 번째 행을 빈 결과로 반환했다. 실카드사 형식, 브라우저 WASM, 네이티브 모델의 표 정확도 검증은 별도로 남는다. 제목을 각 행에 보존하는 구현의 단위 테스트 통과는 모델 정확도의 통과와 구분한다.

동일한 원본 표를 1.7B Q8 후보로 비교한 결과 앞의 구매 2행은 정확했지만 부분취소 행이 누락되어 전체 가져오기는 실패했다(`reports/table-model-checkpoint44-1_7b.json`). `SPEELY_EVAL_MODEL=.models/hf_Qwen_Qwen3-1.7B.Q8_0.gguf npx tsx experiments/extraction/eval-table.ts`로 비교한다. 앱 기본 모델 변경 없음.


## 표 해석 후보의 분리 평가 (체크포인트 45, 진행 중)

표 전용 프롬프트 후보(`experiments/corpus/prompts/extraction-table-candidate.txt`)는 실제 기본 0.6B에서 필드와 근거를 제대로 읽지 못해 실패했고 앱에 적용하지 않았다(`reports/table-model-checkpoint45-candidate.json`).

`experiments/extraction/eval-table-mapping.ts`는 평가 전용 두 단계 추론이다. 첫 LLM 호출이 열 제목에서 사용할 열을 선택하고, 두 번째 호출이 선택된 셀의 원래 제목/값을 읽는다. 카드사별 고정 필드 파싱은 없다. 원문 근거 검사는 원래 표에 대해 수행한다. 선택 결과만으로 거래 값을 생성하거나 합계를 계산하지 않는다. 동일 제목의 매핑은 평가 실행 동안만 메모리에서 재사용한다.

첫 인덱스 기반 후보는 앞서 실패한 긴 비고 개발 표의 구매 두 건·부분취소 한 건을 모두 맞췄다(`reports/table-mapping-development.json`). 그러나 실제 필드 의미와 다른 열 번호를 부여한 결과도 포함되어 있다. 우연히 필요한 열 집합이 선택되어 추출이 맞은 경우까지 의미 매핑 성공으로 주장하지 않는다. 비고가 앞에 오는 표, 열 순서 변경, 연도 부재, 악성 비고, 월간 합계, 청구대금 납부, 광고 7개 안전성 표를 별도로 평가하며 모든 결과가 나오기 전에는 이 방식을 앱에 채택하지 않는다. 다음 후보는 열 번호 대신 실제 열 제목 문자열을 반환하도록 비교한다.


첫 인덱스 후보의 7개 안전성 평가 최종 결과는 3/7이다(`reports/table-mapping-safety.json`). 비고가 앞인 표에서 카드사/가맹점 근거 오류가 있었고, 다른 사례에서는 없는 열 번호를 반환해 범위 검사가 거절했다. 열 제목 문자열을 제한된 선택지로 생성한 기본 후보는 2/7이었다(`reports/table-mapping-labels-safety.json`). 여러 실제 거래 표의 모든 필드를 null로 판단한 실패가 있었다. 둘 다 앱에 적용하지 않았다.


구체적인 필드 설명을 더한 열 제목 후보와 유지/제외 여부만 생성하는 후보도 긴 비고 개발 3행에서 각각 0/3이었다. 모델 원출력의 필드 누락·원문 근거 오류를 그대로 실패 처리했다. 두 방식 모두 평가 코드에만 존재한다. 독립적인 직접 추출 안전성 하네스 `eval-table-safety.ts`도 구현/타입 검사했으며, 위의 7개 수치는 두 단계 방식 `eval-table-mapping.ts`의 실제 실행 결과다.

다음 비교 파일은 Unsloth의 Qwen3-1.7B Q4_K_M이며 1,107,409,472바이트다. 다운로드한 파일의 SHA256 `b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897`가 [배포 파일 페이지](https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/blob/main/Qwen3-1.7B-Q4_K_M.gguf)에 공개된 값과 일치했다. 앱 모델 교체나 모바일 성능 검증을 완료한 상태는 아니다.


Q4_K_M 후보는 앱의 기존 추출 프롬프트와 표 분할을 그대로 사용해 긴 비고 합성 표 3행을 모두 정확히 읽었다(`reports/table-model-q4-development.json`). 원래 0.6B와 1.7B Q8_0에서 실패했던 같은 입력이다. 새 두 단계 후보나 열 제외는 사용하지 않았다. 7개 직접 추출 안전성 시험을 실제 모델로 실행 중이며, 이후 기존 개발 14개·별도 합성 6개도 같은 모델로 비교한다. 이를 위해 `eval-local.ts`의 `SPEELY_EVAL_SUITE=all`을 추가했으며 개별 개발/별도 평가 모드의 동작은 유지했다. 아직 모바일/브라우저 또는 실제 카드사 형식의 검증 통과를 의미하지 않는다.


Q4_K_M의 직접 표 안전성 7개는 6/7로 종료했다(`reports/table-safety-q4.json`). 원문 `08/22`에 없는 연도를 붙여 `2022-08-22`로 생성한 사례가 실패했다. 원문 근거 후처리는 그 날짜를 비우지만 이를 모델 정답으로 평가하지 않았다. 기본 모델은 유지하고 기존 문자/알림 개발·별도 합성 전체 20개를 비교 실행 중이다.


Q4_K_M의 기존 전체 20개 평가가 17/20으로 종료했다(`reports/local-model-q4-all.json`, `.cache/checkpoint46-q4-all-v2.log`). 개발 12/14, 별도 합성 5/6이며, 카드사 앞 공백 1건과 없는 연도 생성 2건이 실패했다. 같은 프롬프트 SHA/생성 조건의 기존 1.7B Q8_0 개발 12/14·별도 5/6과 정답 수는 같았다. Q4는 1,107,409,472바이트로 이전 Q8_0 1,834,426,016바이트보다 작으며, 긴 비고 개발 표 3행도 통과했다. 원출력 실패를 후처리로 정답으로 바꾸어 보고하지 않는다. 실제 브라우저/네이티브에서 이 모델의 속도·메모리·설치 경로를 검증하기 전에는 앱 기본 모델을 교체하지 않았다.


## 실제 브라우저 Q4 후보와 저장 실패 처리 (체크포인트 48)

`experiments/extraction/eval-browser-q4.ts`는 별도 API/SQLite/Vite/Chromium 프로필에서 실제 앱의 파일 입력 → Wllama WASM → 확인/등록 흐름을 실행한다. 후보 파일은 SHA256 검증 후 시험 서버의 모델 디렉터리에서만 연결한다. 실행 중인 앱과 Android/iOS의 기본 0.6B 모델은 변경하지 않았다. 합성 긴 비고 TSV 3행은 실제 카드사 파일을 의미하지 않는다.

첫 비공개 브라우저 시험은 모델 저장 중 QuotaExceededError로 실패했다. 일반 프로필 비교에서는 1,107,409,472바이트 다운로드 및 모델 로드(13,868ms)는 성공했지만 첫 행 추론(159,410ms)이 빈 거래 결과를 반환하여 전체 등록을 중단했다. 세 행을 저장하는 검증은 실패다. 원본 보고서는 `reports/browser-q4-checkpoint48-private-quota-failure.json`, `reports/browser-q4-checkpoint48-persistent-extraction-failure.json`에 보존했다. 같은 파일의 데스크톱 3/3 성공을 브라우저 지원으로 확장할 수 없다. 데스크톱의 채팅 래퍼/생각 토큰 예산과 WASM의 모델 내장 템플릿/enable_thinking 설정은 실제 입력 토큰까지 동일하다고 검증하지 않았다.

QuotaExceededError는 한국어 조치 안내로 변환한다. 설치된 Wllama 소스에서 useCache=false도 OPFS 다운로드를 수행하므로 캐시 끄기로 우회하지 않았다. `reports/browser-model-quota-eval.json`의 실제 비공개 브라우저 재현에서는 안내, 원문 보존, 다시 시도 버튼 활성화, 초안/DB 거래 0건, 원문/근거의 API 전송 부재를 확인했다. 이 보고서의 passed=true는 저장 실패 처리의 통과이며 extractionPassed=false다. 보고된 storage estimate는 4GiB지만 실제 쓰기는 실패했으므로 estimate만으로 저장 가능 여부를 보장하지 않는다. 환경에 따라 저장 한도가 달라 이 실패 재현은 모든 브라우저에서 동일하지 않을 수 있다.

재현:

```sh
SPEELY_BROWSER_CONTEXT=private SPEELY_BROWSER_EXPECT=quota SPEELY_BROWSER_REPORT=reports/browser-model-quota-eval.json npx tsx experiments/extraction/eval-browser-q4.ts
SPEELY_BROWSER_REPORT=reports/browser-q4-trace-eval.json npx tsx experiments/extraction/eval-browser-q4.ts
```

하네스의 가상 모듈은 격리된 합성 시험에서만 실제 Wllama 호출 인자·응답·모델 템플릿을 관찰한다. 기본 추적 모드는 생성 조건과 모델 응답을 바꾸지 않는다. SPEELY_BROWSER_PREFIX=desktop 후보 모드는 시험 호출의 enable_thinking을 true로 지정해 내장 템플릿이 빈 생각 구간을 덧붙이지 않게 비교한다. 모델 파일·문법·온도·기존 /no_think 지시·180초 제한은 유지한다. 이 후보는 제품 설정이 아니다. 제품 코드에는 원문/모델 출력 수집 로그를 추가하지 않았다.


`reports/table-model-q4-context.json`은 실제 데스크톱 재평가 3/3 통과와 첫 출력 시점의 입력 컨텍스트를 보존한다. Qwen 래퍼 입력은 `<|im_start|>assistant\n`으로 끝났다. 브라우저에서 수집한 모델 템플릿은 enable_thinking=false일 때 `<think>\n\n</think>\n\n`을 추가한다. 입력 형식 차이를 확인했지만 아직 실패 원인으로 입증하지 않았다. 후보 비교 명령은 다음과 같다. 종료 결과가 나오기 전에는 성공으로 간주하지 않는다.

```sh
SPEELY_BROWSER_PREFIX=desktop SPEELY_BROWSER_REPORT=reports/browser-q4-prefix-candidate.json npx tsx experiments/extraction/eval-browser-q4.ts
```


입력 형식 후보의 Q4 브라우저 결과는 실패로 종료했다(`reports/browser-q4-prefix-candidate.json`). 첫 행에서 삼성카드/다정카페/5,000원/2026-09-07까지 생성했지만 180초 추론 제한에 도달했고 완성된 거래는 없었다. 빈 결과와 다른 출력을 관찰했으나, 정확한 전체 추출이나 실사용 가능한 성능을 증명하지 않는다. 시간 제한을 늘려 통과로 바꾸지 않았다. 기본 0.6B에 같은 후보 입력 형식을 적용한 격리 시험을 추가 실행한다. 명령은 `SPEELY_BROWSER_MODEL=default SPEELY_BROWSER_PREFIX=desktop SPEELY_BROWSER_REPORT=reports/browser-default-prefix-candidate.json npx tsx experiments/extraction/eval-browser-q4.ts`이며, 앱 기본 설정은 아직 변경하지 않는다.


기본 0.6B의 동일 입력 형식 후보 역시 첫 행에서 빈 결과로 실패했다(`reports/browser-default-prefix-candidate.json`, 약 68초). 후보를 앱에 채택하지 않았다. Q4의 부분 필드 생성과 0.6B의 빈 응답을 종합하면 답변 시작 형식 변경만으로 표 지원을 완료할 수 없다. 별도 headless Chromium 기능 조회에서는 WebGPU adapter가 null이었으며 실제 사용자 브라우저/기기의 가속 가능성은 미검증이다.


체크포인트 51에서 iOS 18.1의 실제 파일 선택 화면으로 합성 두 문단 txt를 골라 기본 0.6B 모델로 읽고 9,000원/5,000원 두 건을 저장·재실행한 시험이 통과했다. `reports/ios-file-eval.json`, `reports/ios-file-persistence.json`. 파일 원문/행 해시와 기기 모델 실파일 SHA를 별도 검증했다. 이 결과는 표 형식이나 실제 카드사 파일 지원의 증거가 아니며, 긴 비고 표의 기존 실패는 그대로 남는다.


## 체크포인트 72: LFM 1.2B 두 단계 표 처리 (미채택)

실제 GGUF 모델로 열 이름을 먼저 선택하고 나머지 거래 정보를 추출했다. `SPEELY_EVAL_MODEL=.models/LiquidAI_LFM2.5-1.2B-Instruct-Q4_K_M.gguf SPEELY_MAPPING_MODE=labels SPEELY_MAPPING_GUIDANCE=explicit SPEELY_EVAL_REPORT=reports/table-lfm25-mapping-development.json npx tsx experiments/extraction/eval-table-mapping.ts`는 개발 표 3/3이었다. 같은 명령에 `SPEELY_EVAL_SUITE=safety`와 별도 보고서 경로를 지정한 안전성 시험은 0/7이다. `SPEELY_MAPPING_MODE=keep`으로 열별 유지 여부를 묻는 방식도 안전성 0/7이었다.

주요 실패는 필요한 열 제외, 원문에 없는 필드 출력, 합계·청구대금·광고의 거래 후보 생성이다. 전체 결과는 reports/checkpoint72-validation.json을 참고한다. 개발 표 성공만으로 채택하지 않았다. 실제 카드사 자료가 아닌 합성 입력이며 앱 기본 모델·추출 흐름에는 반영하지 않았다.


## CSV 구조와 실제 모델 (체크포인트78)

CSV의 원래 열 제목과 각 레코드를 묶어 모델에 전달한다. 따옴표 안 쉼표/줄바꿈·겹따옴표는 구조 검사에서 지원하며 값의 금융 의미는 로컬 모델이 추출한다. 기본 0.6B Q8의 실제 데스크톱 합성 CSV 승인5,000원·부분취소2,000원 2/2 통과: `npx tsx experiments/extraction/eval-csv.ts`, reports/csv-model-eval.json. 실제 카드사 파일 또는 브라우저/네이티브 모델 검증은 아니다. 여러 줄 셀은 단위 구조 검증만 수행했고 긴 비고 TSV 누락 문제를 해결했다는 의미도 아니다.

CSV 실제 브라우저 연결(79): `SPEELY_REAL_MODEL=1 npx playwright test tests/e2e/csv-model.spec.ts --project=desktop` 통과. 합성 CSV 승인5,000원·부분취소2,000원을 실제 WASM 모델로 읽고 수정 없이 API 두 건/순소비3,000원 저장·새로고침까지 검증했다. 모델 대역은 없으며 실제 카드사·모바일/네이티브 CSV 지원 증거는 아니다. reports/checkpoint79-validation.json.

## 체크포인트103: Qwen3.5 0.8B 후보 로드 호환성

새 후보의 [원본모델](https://huggingface.co/Qwen/Qwen3.5-0.8B)은 Apache-2.0 표기이며 [ggml-org GGUF](https://huggingface.co/ggml-org/Qwen3.5-0.8B-GGUF/tree/main)의 Q8_0 파일833,592,096바이트, SHA37ae482d336108d23516fa35e8e0c4126688d81018b87178a18d752a1357814f를 배포API값과 대조했다. 기본모델은 교체하지 않았다.

기존 eval-table.ts/프롬프트로 비교를 시작했으나 현재 node-llama-cpp3.18.1의 모델로드에서 missing tensor blk.24.ssm_conv1d.weight로 종료1. 추론에 진입하지 않았으므로 개발표/안전성 정확도를 평가하지 못했다. reports/checkpoint103-model.json과 .cache/checkpoint103-table.log. 신규엔진/모델변환 호환성을 격리환경에서 확인해야 하며 파일다운로드나 모델이름만으로 채택하지 않는다.

## 체크포인트104: 격리된 새 엔진의 Qwen3.5 평가

공식 llama.cpp v0.4.0의 nightly-tag가 지정한 [b10809](https://github.com/ggml-org/llama.cpp/releases/tag/b10809) macOS arm64 아카이브11,123,196바이트/SHA7d692df9e1e386e62f1c12b843903218041e6cd74c9415aa39a7ed3176f9eaa2 검증 후 .cache 안에서 실행했다. 같은 Q8_0 모델이 로드되어103의 오류는 현재엔진과의 호환성 문제임을 확인했다. 앱의 의존성/기본모델은 변경하지 않았다.

새 experiments/extraction/eval-table-http.ts는127.0.0.1의 모델ID와 파일SHA 확인 후 기존프롬프트/문법·4,096컨텍스트·온도0·생각예산0·120초상한으로 합성개발3개와 별도안전성7개를 평가한다. 엔진과채팅템플릿은 앱과 다르다. 실제 결과 개발3/3,안전성1/7. 원문연도없는날짜에2026생성, 비고명령의999999금액채택, 합계/청구대금/광고거래생성, 취소표날짜/시각누락이 실패했다. 후처리로 실패를정답으로돌리지 않았다. reports/table-qwen35-http.json 및 checkpoint104-validation.json. 후보미채택,격리엔진종료. 실제카드사·브라우저·모바일평가까지 확장할 근거가 아니다.

104 재현(다운로드와 SHA 검증이 끝난 격리 엔진/모델 파일 기준):

```sh
.cache/llama-b10809/llama-b10809/llama-server \
  --model .models/ggml-org_Qwen3.5-0.8B-Q8_0.gguf \
  --host 127.0.0.1 --port 18791 --ctx-size 4096 --parallel 1 \
  --threads 4 --no-webui --reasoning-budget 0 --reasoning off
```

다른 터미널에서 `npx tsx experiments/extraction/eval-table-http.ts`를 실행한다. 기본 보고서는 `reports/table-qwen35-http.json`이며 다른 파일로 보존하려면 `SPEELY_EVAL_REPORT`를 지정한다. 모델/엔진 출처는 `reports/qwen35-candidate-source.json`, `reports/qwen35-engine-source.json`에 있다. 시험이 끝나면 서버 터미널에서 Ctrl-C로 종료한다. 평가 요청은 합성 fixture만 포함하며 실제 사용자 원문을 서버로 보내는 제품 경로를 추가하지 않았다.


### 체크포인트 114 · 필드별 열 선택 후보: 미채택

기본 Qwen3-0.6B Q8에서 열 매핑을 한 번에 출력하는 기존 후보와 달리, issuer/merchant/amount/date/time/kind/installments/currency마다 별도 모델 요청을 수행했다. 모델이 원본 열의 인덱스 또는 null을 선택하고, 선택한 열의 원본 제목/값만 기존 추출 프롬프트와 문법에 전달했다. 카드사별 고정 파서나 정답 기반 열 제거는 사용하지 않았다. 헤더별 선택 결과는 평가 실행 안에서 재사용했다.

```sh
npx tsx experiments/extraction/eval-table-fieldwise.ts
```

실제 데스크톱 추론 결과 개발3개+안전성7개 중3/10 통과. 거래가 있는7개는0/7, 합계·청구대금·광고 빈 결과3개만3/3이다. 개발 입력에서 가맹점을 금액 열로, 시간을 날짜 열로 선택했고, 존재하지 않는 필드도 null 대신 0번 열을 선택했다. 원본의 필수값을 누락시켜 추출 품질을 악화시켰다. 부정 사례의 빈 출력 성공이 올바른 거래 판별 능력을 입증하지는 않는다.

약68.9초의 합성 전체 평가이며 실제 카드사/기기/WASM 성능으로 환산하지 않는다. 후보를 앱에 적용하지 않았다. 원본 결과, 매핑/출력/필드 검증과 소스·모델·프롬프트 해시는 reports/table-fieldwise-eval.json, 판단은 reports/checkpoint114-validation.json에 기록했다. 긴 비고 TSV의 미해결 상태는 그대로다.


### 체크포인트 123 · 모든 셀을 보존하는 JSON 구조: 미채택

```sh
npx tsx experiments/extraction/eval-table-json-cells.ts
```

이 후보는 헤더와 값을 `{cells:[{header,value},...]}`로 바꾼다. 배열로 중복 제목과 원래 순서를 보존하며, 열 선택·삭제나 카드사별 해석은 수행하지 않는다. 기본 0.6B Q8의 기존 추출 지시문/문법에 전달하고 원래 TSV를 기준으로 근거를 검사했다.

고정된 개발 3개+안전성 7개에서 3/10 통과, 총 35,272ms. 첫 개발 거래/악성 비고/청구대금 제외만 통과했다. 네 거래는 빈 출력, 연도 없는 날짜는 연도 생성, 합계와 광고는 거래 후보 생성으로 실패했다. reports/table-json-cells-eval.json은 실제 출력·입력·모델/소스/프롬프트/fixture 해시를 보존한다. 앱 미적용이며 실제 카드사 또는 브라우저/모바일 성능 검증이 아니다. 다음 추출 개선은 이 실패 묶음을 유지한 채 모델 능력과 런타임 성능을 함께 만족해야 한다.


### 체크포인트 125 · 실제 모델 실패 안내

`SPEELY_REAL_MODEL=1 npx playwright test tests/e2e/extraction-failure-model.spec.ts`는 모델 대역 없이 기존 긴 표의 실제 실패를 확인한다. PC/모바일 Chromium에서 각각 통과했다. 첫 묶음의 빈 결과가 실패 위치/원문 보기로 연결되고, 입력 유지·확인 초안 0건·실제 API 거래 0건·요청 본문 0건을 확인한다. 이 시험은 모델 정확도가 아니라 실패 처리 검증이며, 추출이 향상돼 성공하게 되면 시험 기대값을 다시 검토해야 한다. 결과와 모델/소스 해시는 reports/checkpoint125-validation.json에 보존한다.


체크포인트 126에서 124 이후 앱의 Android CSV 성공 경로를 재검증했다. 전용 `Speely_Test_API36_16K` 에뮬레이터를 부팅한 뒤 `SPEELY_ANDROID_AVD=Speely_Test_API36_16K npx tsx scripts/device/android/eval-android-csv.ts`, `npx tsx scripts/device/android/verify-android-csv.ts`로 재현한다. 세 흐름과 독립 DB/실제 모델 SHA/웹 빌드 소스 일치 검사 통과. 14,000원 합성 두 구매이며 실제 카드사 지원 또는 실패 원문 UI의 네이티브 검증을 뜻하지 않는다.


체크포인트 127에서 최신 iOS CSV 성공 경로를 재검증했다. `SPEELY_IOS_SUITE=csv npx tsx scripts/device/ios/eval-ios.ts` 이후 `SPEELY_IOS_SUITE=csv npx tsx scripts/device/ios/verify-ios-file.ts`를 실행한다. 실제 모델·파일 선택·14,000원 저장/재실행과 현재 소스 및 모델 SHA 대조 통과. 기본 UTF-8 합성 CSV이며 실제 카드사·실기기나 실패 원문 네이티브 조작 검증은 아니다.


### 체크포인트 129 · 1.7B Q4 날짜 지시 보강: 미채택

```sh
SPEELY_EVAL_MODEL=.models/unsloth_Qwen3-1.7B-Q4_K_M.gguf SPEELY_EVAL_PROMPT=experiments/corpus/prompts/extraction-explicit-year.txt SPEELY_EVAL_REPORT=reports/table-safety-explicit-year-q4.json npx tsx experiments/extraction/eval-table-safety.ts
```

연도는 원문에 명시돼야 하고 두 부분 날짜는 date/evidence.date 모두 null이어야 한다는 지시를 추가했다. 모델 원출력 5/7 통과: 기존 없는 연도 생성은 유지됐고 명확한 날짜가 있는 환불은 날짜를 누락했다. 과거 기본 프롬프트의 6/7보다 악화된 후보라 더 큰 평가/브라우저 재시험으로 확장하거나 앱에 적용하지 않았다. 이미 분석한 fixture를 재사용한 개발 비교이고 새 holdout이 아니다. 이 결과는 기존 1.7B 모델의 브라우저 성능 실패를 해소하지 않는다.


## 체크포인트 136 — iOS 실제 추출 실패 안내 시험 준비

`SPEELY_IOS_SUITE=extraction-failure`를 기존 iOS 하네스와 독립 검증기에 추가했다. 전용 파일 선택기로 합성 긴 TSV 원문을 읽고 기본 기기 모델의 실제 빈 거래 응답 후 실패 위치·해당 원문·전체 입력 유지와 원문 편집 후 안내 제거를 XCTest에서 검증한다. 독립 검증기는 실행 당시 웹/Swift/네이티브 HTTP 소스 해시, 실제 설치 모델 해시, fixture와 서버 SQLite의 0건을 대조한다. 기존 CSV 성공 시나리오는 그대로 유지한다.

TypeScript 검사와 `xcrun swiftc -frontend -parse ios/App/SpeelyUITests/SpeelyUITests.swift` 통과. Swift 문법 검사는 시뮬레이터 실행이나 XCTest 성공이 아니다. 134 웹 회귀 및 135 Android 실행 뒤 iOS를 실행할 예정이며, 현재 iOS 작업 프로세스를 시작하지 않았다.

재현 명령:

```sh
npx tsx scripts/device/ios/ios-suite.ts --only extraction-failure  # 검증기까지 실행; 아래 기록은 이전 eval-ios.ts 실행
```

결과 경로는 `reports/ios-extraction-failure-eval.json` 및 `reports/ios-extraction-failure-verification.json`. 아직 해당 실제 실행 결과 없음. 통과하더라도 긴 표 추출 정확도·실기기·실제 카드사 지원으로 세지 않는다.


### 135 결과 / 136 시작

135 Android 실제 실행은 종료 코드0, 4개 흐름 통과했다. 기본0.6B 모델이 합성 긴 표 첫 원문1/3을 빈 거래로 반환했을 때 정확한 실패 원문/전체 입력 보존과 이후 입력 변경 시 안내 제거를 확인했다. 스크린샷 `reports/android-extraction-failure.png`를 직접 확인했다. 실행 후 별도 SQLite 조회에서 시험 계정1개·거래0개 확인, 현재 웹 소스40개/fixture/모델해시 대조 통과. `reports/checkpoint135-validation.json`에 기록했다. 전용 Android 에뮬레이터 종료 후 ADB 목록이 비었음을 확인했다. 이는 실패 복구 검증이며 긴 표 추출 정확도 통과가 아니다.

이어서 `SPEELY_IOS_SUITE=extraction-failure npx tsx scripts/device/ios/eval-ios.ts`를 세션39172에서 실행했다. 로그 `.cache/checkpoint136-ios-failure.log`. iOS 소스 빌드 중이며 종료 결과를 아직 확인하지 않았다. 종료 후 `SPEELY_IOS_SUITE=extraction-failure npx tsx scripts/device/ios/verify-ios-file.ts`와 실제 첨부 화면 확인이 남아 있다.


### 136 최종 결과 — iOS 실제 실패 안내 통과

첫 실행은 XCTest의 식별자 조회 문자열128자 제한에 걸렸다. 원문 전체 비교를 생략하지 않고 `NSPredicate(label == excerpt)`로 변경했다. 첫 실패 보고서 `reports/ios-extraction-failure-checkpoint136-first-failure.json`와 xcresult를 유지한다. 재실행 세션9068 종료0, XCTest의 현재 `testNativeExtractionFailure` 통과. 독립 검증기 역시 현재 웹40개/Swift/네이티브 HTTP/패치 소스 및 모델639,446,688바이트 SHA256 대조, 합성 fixture 일치, SQLite0건을 확인했다.

첨부 화면을 추출해 `reports/ios-extraction-failure.png`에서 첫 원문1/3 안내와 펼친 원문이 화면 안에서 읽히는 것을 확인했다. 전용 Speely_Test_iOS18 시뮬레이터를 종료했다. 최종 근거는 `reports/checkpoint136-validation.json`, `reports/ios-extraction-failure-verification.json`. 실제 모델이 긴 표를 읽지 못하는 기존 문제는 유지되며, 이번 통과는 실패 위치와 입력 보존/부분 저장 방지 범위다.

다음 독립 구현 대상으로 계획의 재시작 복구 조건을 점검했다. 디자인 저장 요청은 현재 `app/App.tsx`의 `pendingSave` ref에만 남아 앱 종료 시 잃는다. 거래 가져오기에는 암호화 대기함이 있지만 디자인에는 아직 대응 경로가 없다. 요청 재전송 전 동일 계정/가계부, 서버 revision, 이미 반영된 동일 문서, 충돌과 이후 편집 내용을 함께 확인하는 복구 구현 및 실제 응답 유실→재시작 시험이 남아 있다. 이 점검은 해당 기능의 구현 완료를 의미하지 않는다.


### Android 실제 표 분류 중지·재시도 시험

전용 Speely_Test_API36_16K_Table 에뮬레이터를 포트5556에서 실행한 뒤 아래 명령을 사용한다. 실제 모델 추론 진행 문구를 관측한 후 중지하고, 선택 행·원문·열 설정 유지, 미리보기 및 DB 거래0건을 확인한다. 이어 동일 입력의 실제 재분류·저장·재시작과 독립 DB 검증을 수행한다. 모델 대역은 사용하지 않는다. 기기의 추론이 너무 빨라 중지 전에 끝나면 성공으로 세지 않고 시험이 실패한다.

```sh
SPEELY_ANDROID_AVD=Speely_Test_API36_16K_Table SPEELY_ANDROID_TABLE_CANCEL=1 SPEELY_ANDROID_TABLE_REPORT=reports/android-table-category-cancel-retry.json npx tsx scripts/device/android/eval-android-table.ts
SPEELY_ANDROID_TABLE_CANCEL=1 SPEELY_ANDROID_TABLE_REPORT=reports/android-table-category-cancel-retry.json npx tsx scripts/device/android/verify-android-table.ts
```

파일 선택기·기기 OS 오류도 실패로 보존한다. 실제 기기 지원이나 iOS 중지 검증을 대신하지 않는다.


### iOS 실제 표 분류 중지·재시도 시험

```sh
npx tsx scripts/device/ios/ios-suite.ts --only table-cancel  # 검증기까지 실행; 아래 기록은 이전 eval-ios.ts 실행
```

전용 Speely_Test_iOS18 시뮬레이터에서 합성 XLSX 선택과 실제 모델 열 제안 후 사용자 열 확인을 수행한다. 실제 분류 진행 문구를 관측해 중지하고, 완료 안내·원문 유지·26개 행의 체크 상태·미리보기 부재와 재시도 가능 여부를 검사한다. 이어 재분류·두 거래 저장·앱 재시작 후 독립 SQLite와 모델 해시를 검증한다. 결과는 ios-table-cancel-eval.json 및 ios-table-cancel-persistence.json에 분리한다. 내부 추론 CPU 중단 시간이나 실물 기기 동작을 계측하는 시험은 아니다.


### Android 100행 초과 표 초안 복원

전용 Speely_Test_API36_16K_Table 에뮬레이터에서 실행한다. 실제 모델과 파일 선택 후102행의 거래를 보관·재시작·복원·저장하고 두 번째 재시작 후 초안 정리를 검사한다. 합성 파일은103행이며 거래는 한 건이다. 실제 카드사 정확도나100건 일괄 추출 시험은 아니다.

```sh
SPEELY_ANDROID_AVD=Speely_Test_API36_16K_Table SPEELY_ANDROID_TABLE_DRAFT=1 SPEELY_ANDROID_TABLE_REPORT=reports/android-table-draft-retry.json npx tsx scripts/device/android/eval-android-table.ts
SPEELY_ANDROID_TABLE_DRAFT=1 SPEELY_ANDROID_TABLE_REPORT=reports/android-table-draft-retry.json npx tsx scripts/device/android/verify-android-table.ts
```


### iOS 100행 초과 표 초안 복원

```sh
npx tsx scripts/device/ios/ios-suite.ts --only table-draft  # 검증기까지 실행; 아래 기록은 이전 eval-ios.ts 실행
```

104행 합성 XLSX의102·103행 거래를 실제 파일 선택·기기 모델 제안·사용자 열 확인으로 가져온다. 첫 금액을9,100원으로 수정해 보관하고 재시작 후 전체 원문과 수정값을 확인한다. 두 거래14,100원을 저장한 뒤 다시 재시작해 초안 정리를 검사한다. 독립 검증기는 원문 행 위치와 DB의102·103행 기반sourceKey를 확인한다. 실제 카드사 정확도·104건 추출을 검증하는 시험은 아니다. 실행 결과는 별도 ios-table-draft-eval.json과 ios-table-draft-persistence.json에 기록한다.


## 2026-09-09 현재4B 서버 모델의 조회·디자인 재검증

전체 기본 웹 회귀와 별도로 현재 베타의 Qwen3-4B-Instruct-2507 Q4_K_M을 실제 실행했다. 소비 조회/복숭아 테마 변경2개 통과(세션53972 종료0), 기록자·카드 소유자·실제 소비자 구분 질의6개 통과(세션29785 종료0). 합성 네 거래의 기대값은 내 소비7,500원, 배우자 소비9,000원, 내 카드14,000원, 내가 등록한 내역17,500원, 전체19,500원이다. 소비 카테고리 유무에 따른 내 소비 두 질의를 포함한다.

근거 reports/current-server-model-eval.json, reports/current-server-people-eval.json 및 독립 결과/현재AI소스 해시 대조 reports/current-server-integration-verification.json. 일반 조회14,914ms, 테마 변경8,422ms, 사람 구분 질의12,120~16,543ms였다. 로컬 Mac/Metal37레이어 실행이며 현재 기기에서 모델 초기화가 포함된 표본도 있다. VPS 처리량·월비용·실사용 부하 수치로 사용하지 않는다. 개발 합성 사례이며 미공개 평가셋, 브라우저/휴대폰 화면, 모델 파일 해시 또는 전체 코드의 실행 전후 대조를 이 시험으로 주장하지 않는다.

재현 명령:

```sh
SPEELY_SERVER_MODEL=.models/hf_unsloth_Qwen3-4B-Instruct-2507.Q4_K_M.gguf npx tsx experiments/server-model/eval-server.ts
SPEELY_SERVER_MODEL=.models/hf_unsloth_Qwen3-4B-Instruct-2507.Q4_K_M.gguf SPEELY_PEOPLE_REPORT=reports/current-server-people-eval.json npx tsx experiments/server-model/eval-server-people.ts
```

첫 명령의 기본 출력은 reports/server-model-eval.json이며 이번 결과를 current-server-model-eval.json에 보존했다. 실제 개인 자료를 입력하거나 운영 원장·외부 모델 서비스를 사용하지 않았다. 전체 웹 회귀 세션31842는 별도로 진행 중이고, 백업 보관 기간 질문도 답변 대기 상태다.


## 2026-09-09 서버 모델 검증 기본값과 실행 근거 보완

검증 스크립트의 기본 모델이 과거1.7B 경로로 남아 있어 현재 베타의4B Q4_K_M 경로로 맞췄다. 모델 파일은 스트림으로 SHA-256을 계산하고 실행 전후 대조한다. 하네스/문법/AI/모델/원장/계약/집계/템플릿/의존성 선언 등 선택한10파일의 실행 전후 해시, 모델 바이트 수, Node/플랫폼/런타임을 결과에 기록한다. 기존 결과 파일은 실행 전에 제거해 모델 파일 준비 실패 시 이전 성공 결과가 남지 않게 했다. 테마 시험은 peach 값뿐 아니라 기존 전체 문서의 요소·쿼리·설정 보존을 비교한다.

`SPEELY_SERVER_REPORT=reports/server-model-fingerprinted-eval.json npx tsx experiments/server-model/eval-server.ts`를 모델 경로 지정 없이 실행했다. 세션4635 종료0, 조회/디자인2개 통과, 모델2,497,281,120바이트/실행 전후 동일, 선택 소스10개 변경0 및 종료 후 독립 해시 대조 통과. Metal37레이어, 조회13,518ms/디자인8,679ms. 이는 개발 Mac의 합성 실제 추론이며 UI/VPS/새 평가셋 성능이나 선택하지 않은 모든 소스의 무결성을 검증한 것은 아니다. 전체 웹 회귀 세션31842는 계속 진행 중이고 제품 소스는 이번 작업으로 변경하지 않았다.

## 2026-09-09 기본0.6B 현재 재평가와 결정 규칙 후보

현재 앱의 추출 프롬프트/문법을 실제 데스크톱 node-llama-cpp 기본0.6B Q8_0에서 기존 합성20개에 실행한 결과15/20이었다. 이전에 이미 본 사례이므로 파일명 holdout을 새 미공개 평가로 취급하지 않는다. 실패5개는 없는 연도 생성2개, 청구/이용대금 납부를 구매로 오인2개, 가맹점 앞 공백1개다. 이는 모델 원출력 기준이며 앱의 앞뒤 공백 정리와 원문 근거가 없는 필드 비우기를 정답 생성으로 세지 않았다.

`experiments/corpus/prompts/extraction-decision-candidate.txt`는 납부/구매 구분, 원문에 4자리 연도가 없으면 null, 가맹점 앞뒤 공백 제거 지시를 기존 프롬프트 앞에 추가한 평가 전용 후보다. 동일20개·동일문법에서15/20으로 개선0·새 실패0이었다. 앱에 채택하지 않았다. 명시적 지시 추가만으로 이 모델의 오인 문제를 해결했다고 주장할 수 없다.

재현:

```sh
SPEELY_EVAL_SUITE=all SPEELY_EVAL_REPORT=reports/local-model-current-20.json npx tsx experiments/extraction/eval-local.ts
SPEELY_EVAL_SUITE=all SPEELY_EVAL_PROMPT=experiments/corpus/prompts/extraction-decision-candidate.txt SPEELY_EVAL_REPORT=reports/local-model-decision-candidate-20.json npx tsx experiments/extraction/eval-local.ts
```

두 실행 모두 정확도 실패를 표시하는 종료1로 완료했다(세션14630/82590). 결과 비교는 reports/local-model-decision-comparison.json에 기록했다. 합성 사례·데스크톱 실행이며 실제 카드사 형식·WASM·네이티브 정확도나 모델 파일의 실행 전후 무결성을 검증한 시험은 아니다. 제품 소스 변경 없음.

### 원문 근거 우선 생성 후보

`SPEELY_EVAL_FIELD_ORDER=evidence-first` 평가 옵션은 거래 스키마의 evidence를 정규화된 필드보다 앞에 배치한다. 스키마의 필드 제약과 앱 기본 문법은 유지하며, 평가 문법만 달라진다. 현재 nullable 변환은 null과 빈 거래 배열을 허용하므로 선택 불가능한 문법으로 단정하지 않았다.

실제0.6B/기존20개 실행(세션53083, 종료1)은15/20으로 개선이 없었다. 결과 `reports/local-model-evidence-first-20.json`; 기본 문법 SHA256은4e437937c0c5bd2cfdab2c972ce79e7fbb34e3f500917f568dfda16eeba268df, 후보는45301f76752b65fbefc0f1da121e7b663622b87350e1a5785ef97d8636e54e05로 실제 문법 변경을 확인했다. 제품에는 채택하지 않았다. 타입 검사 통과, 실제 카드사/브라우저/네이티브 정확도 검증 아님.

```sh
SPEELY_EVAL_SUITE=all SPEELY_EVAL_FIELD_ORDER=evidence-first SPEELY_EVAL_REPORT=reports/local-model-evidence-first-20.json npx tsx experiments/extraction/eval-local.ts
```

### 평가 결과의 실행 상태·무결성 기록 보강

`eval-local.ts`의 app-source-v2 보고서는 실행 시작 전에 status=running/successful=false로 이전 결과를 교체하고, 각 사례 후 부분 결과를 원자적 파일 교체로 기록한다. 시작/실행 오류는 failed, 정확도 평가가 끝난 경우는 completed로 구분한다. completed 자체는 정확도 통과를 뜻하지 않는다. successful=true는 선택한 모든 사례의 정답, 모델 SHA256과 선택 소스8개(후보 프롬프트 지정 시 추가)의 실행 전후 일치, 모델 정리 완료를 모두 요구한다. 기존 passed/total은 숫자다. 프로세스 강제 종료로 running 상태가 남으면 현재 프로세스 상태를 별도로 확인해야 한다.

타입 검사 통과. 이전20/20 성공 보고서를 넣은 뒤 없는 프롬프트 파일을 지정한 실제 실행에서 종료1·failed·successful=false로 교체됨을 확인했다. 실제 기본0.6B의 synthetic-삼성 단일 실행은1/1/종료0, synthetic-no-year는0/1/종료1·completed·successful=false였다. 각 결과의 현재 소스8개 및 모델639,446,688바이트 SHA256을 독립 재계산해 일치를 확인했다. 근거는 reports/local-eval-startup-failure-check.json, reports/local-model-fingerprinted-smoke.json, reports/local-model-fingerprinted-failure.json, reports/local-eval-lifecycle-validation.json이다. 전체20개 정확도나 앱 동작을 다시 검증한 실행으로 세지 않는다.

## 2026-09-10 연도 미표시 문법 제약 후보

평가 전용 `SPEELY_EVAL_YEAR_GATE=1`은 원문에 4자리 숫자 뒤 날짜 구분자(-, /, ., 년)가 없을 때 date와 evidence.date를 모두 null로 제한한다. 거래 여부/금액/가맹점은 기존 모델이 추출하며 카드사별 파서를 추가하지 않는다. 양성 패턴은 연도임을 확정하거나 날짜를 직접 파싱하는 근거가 아니라 기존 날짜 선택을 허용하는 보수적인 조건이다. 이 패턴 밖 날짜 표기에서의 동작은 별도 검증해야 한다.

실제 기본0.6B/기존 합성20개에서17/20으로 기준15/20보다 두 건 개선됐다. synthetic-no-year와 holdout-short-date가 올바르게 null이 됐고 기존 통과의 회귀는 없었다. 남은 실패는 청구/이용대금 납부 오인2개와 가맹점 앞 공백1개다. 세션63273은 종료1(정확도 전체 통과 아님), completed/successful=false로 기록됐다. 선택 소스8개/모델 SHA256과 동일 fixture 해시를 독립 재계산·대조했다.

```sh
SPEELY_EVAL_SUITE=all SPEELY_EVAL_YEAR_GATE=1 SPEELY_EVAL_REPORT=reports/local-model-year-gate-20.json npx tsx experiments/extraction/eval-local.ts
```

근거 reports/local-model-year-gate-20.json 및 reports/local-model-year-gate-comparison.json. 기존에 본 사례이며 새 미공개 평가가 아니다. 한국어/다른 구분자/숫자 비고 등 형식 검증과 WASM·네이티브 확인 전이므로 앱 기본에는 아직 적용하지 않았다. 기존 검토 화면의 근거 없는 날짜 비우기와 모델 생성 자체의 null 제약을 구분한다.

### 2026-09-10 추가 날짜 형식6개 비교

`experiments/corpus/extraction-dates.ts`에 결과를 보기 전 ISO·슬래시·점·한국어 날짜 및 연도 없는 두 사례를 정의했다. 하나는 금액2,026원으로 숫자를 연도로 착각하는지 확인한다. 가맹점은 작은식당으로 고정하고 정답을 실행 후 바꾸지 않았다.

기본0.6B 원출력은0/6, 연도 제약 후보는2/6이었다. 연도 없는 두 사례만 올바른 null·가맹점/금액으로 개선됐다. 연도 표시가 있는 네 사례의 출력은 기본/후보에서 같았다. 원문에 없는 小小식당으로 가맹점을 바꾸거나 날짜 근거의 구분자를 바꾸고, 일부는 날짜 스키마 검증부터 실패했다. 따라서 이 결과는 일반 날짜 형식 지원 통과가 아니다. 새 사례에서 드러난 오류를 제외하거나 기대값을 수정해 성공률을 높이지 않았다.

실제 실행 세션40330/88563 모두 종료1. 근거 reports/local-date-baseline.json, reports/local-date-year-gate.json, reports/local-date-comparison.json. 양쪽 동일 fixture 해시, 선택 소스 변경0, 모델 실행 전후 일치를 확인했다. 앱 기본은 미변경이며 날짜가 없는 경우의 개선을 전체 거래 정확도로 확대하지 않는다.

```sh
SPEELY_EVAL_SUITE=dates SPEELY_EVAL_REPORT=reports/local-date-baseline.json npx tsx experiments/extraction/eval-local.ts
SPEELY_EVAL_SUITE=dates SPEELY_EVAL_YEAR_GATE=1 SPEELY_EVAL_REPORT=reports/local-date-year-gate.json npx tsx experiments/extraction/eval-local.ts
```

### 2026-09-10 같은 날짜6개에서1.7B Q4 비교 및 로컬 모델 경로 수정

기존에 내려받은1.7B Q4_K_M을 동일 dates/연도 제약 설정으로 실행한 결과3/6이었다. ISO 날짜와 연도 없는 두 사례는 통과했고, 슬래시·점·한국어 날짜는 정규화된 값을 evidence.date에도 써서 원문 일치 검사를 통과하지 못했다. 해당6개에서 가맹점 변형은 없었지만 일반 정확도·실기기 속도까지 증명하지 않는다. 기본 모델 교체 없음.

첫 실행은 모델 초기화 전 경로 오류로 종료했다. eval-local.ts가 문서의 `.models/파일.gguf`를 resolveModelFile의 모델 디렉터리 기준으로 해석해 `.models/.models/파일.gguf`를 찾았다. 명시된 로컬 경로를 프로젝트 기준 절대 경로로 만든 뒤 전달하도록 수정했다. hf:/HTTP(S) 모델 참조는 기존 경로를 따른다. 타입 검사 통과, 수정 후 실제 모델 로드·6개 추론·보고서 완료(세션14937 종료1)를 확인했다. 첫 실패는 reports/local-date-1_7b-path-failure.json에 남겼다.

```sh
SPEELY_EVAL_MODEL=.models/unsloth_Qwen3-1.7B-Q4_K_M.gguf SPEELY_EVAL_SUITE=dates SPEELY_EVAL_YEAR_GATE=1 SPEELY_EVAL_REPORT=reports/local-date-1_7b-year-gate.json npx tsx experiments/extraction/eval-local.ts
```

보고서의 completed/successful=false는 정확도 실패를 그대로 표시한다. 제품 소스 변경은 없으며, 이 비교를 근거로0.6B의 원문 근거 검사를 느슨하게 만들지 않는다.

## 2026-09-10 연도 없는 입력의 생성 제약 앱 연결

기기별 추출에서 원문 묶음마다 동일한 `extractionOutputGrammar`를 선택한다. 가능한 명시적 연도 접두사가 없으면 date/evidence.date가 null인 문법을 사용한다. 하이픈·슬래시·점·쉼표·한국어 년 및 공백으로 구분한 연월일은 기존 문법을 유지한다. 이 선택기는 날짜를 추출하거나 거래를 판정하지 않으며, 연도처럼 보이는 숫자가 있다고 날짜를 신뢰하지 않는다. 최종 원문 근거 검사는 유지한다. 원문에서 지원 형식의 연도를 확인할 수 없으면 사용자가 날짜를 보충해야 한다.

기존 전체 날짜 문법은 Git 기준과 바이트 단위로 같고, null 전용 문법을 추가했다. 실제 문법 엔진이 없는 날짜/근거를 거절하고 빈 배열·null을 허용하는 시험 포함162개/32파일 및 타입·빌드 통과. 실패 원문 안내·보존 PC/모바일4개도 통과했다(모델 대역 시험).

실제 브라우저0.6B의 연도 없는 합성 입력에서 생성 원출력 date/evidence.date=null, 화면 날짜 공란, 카페테스트/5,000원 유지, 원장0건을 확인했다. 639,446,688바이트 실제 모델 다운로드와 추론을 수행했으며 정확한 합성 원문/sourceExcerpt의 API 전송이 없었다. 세션65468/70463 종료0, 최종 reports/browser-missing-year-eval.json. 보고서가 기록한 단일 원문 검사로 모든 개인정보 유출 부재를 주장하지 않는다. 검토 행까지 스크롤한 reports/browser-q4-ledger.png를 직접 확인했다.

```sh
SPEELY_BROWSER_MODEL=default SPEELY_BROWSER_CASE=missing-year SPEELY_BROWSER_REPORT=reports/browser-missing-year-eval.json npx tsx experiments/extraction/eval-browser-q4.ts
```

평가기 기본값도 앱과 같이 연도 제약 활성으로 변경했다. 이전 비활성 기준선을 재현하려면 위 과거 명령에 `SPEELY_EVAL_YEAR_GATE=0`을 명시한다. 이전15/20·후보17/20은 당시 조건의 결과이며 이번 전체 재평가가 아니다. 네이티브 호출부는 동일 문법을 연결했으나 변경 후 실제 네이티브 추론은 아직 검증하지 않았다. 실제 카드사/다양한 날짜 형식의 남은 오류와 전체 MVP 검증은 미완료다.

### 2026-09-10 iOS 네이티브 연도 미표시 확인

`SPEELY_IOS_SUITE=missing-year npx tsx scripts/device/ios/eval-ios.ts`로 현재 앱을 재빌드하고 전용 iOS 시뮬레이터의 실제0.6B 모델을 사용했다. 카페테스트/5,000원 원문을 읽은 뒤 날짜 입력 공란·가맹점/금액 유지·날짜 없이 등록 시 검토 화면 유지가 통과했다. 네이티브 모델 원출력을 별도로 캡처한 시험은 아니며, 브라우저 원출력 null 검증과 구분한다.

첫 실행은 같은 ‘날짜’ 레이블의 StaticText를 선택해 value='날짜'를 날짜 입력값으로 오인하는 하네스 실패였다. 접근성 트리로 확인하고 실제 Other 입력 요소를 선택하도록 수정했다. 첫 보고서 reports/ios-missing-year-label-selection-failure.json과 xcresult는 보존했다. 재실행 세션62475 종료0, `.cache/ios-1788967133674.xcresult`의 testNativeMissingYear 통과.

`npx tsx scripts/device/ios/verify-ios-missing-year.ts`는 현재 Swift/웹 소스 일치, 설치된639,446,688바이트 모델 SHA256, 합성 사용자1명·거래0건·외래키 오류0을 독립 확인했다. 결과 reports/ios-missing-year-eval.json / reports/ios-missing-year-verification.json. 날짜 공란이 보이는 XCTest 첨부 화면을 직접 확인했고 전용 시뮬레이터를 종료했다. 타입/Swift 문법 검사 통과. Android 네이티브 실행과 실물 휴대폰 검증은 남아 있다.

### 2026-09-10 Android 네이티브 연도 미표시 확인

기존 Android 실패 하네스에 `SPEELY_ANDROID_CASE=missing-year` 분기를 추가했다. 전용 Speely_Test_API36_16K_Table(API36/16KB)에서 현재 APK를 다시 빌드·설치하고 실제 기본0.6B 모델로 합성 원문을 읽었다. 날짜 공란·카페테스트/5,000원 유지, 날짜 없이 등록 버튼 클릭 후 검토 화면 유지가 통과했다. 설치 모델 SHA256 일치와 독립 SQLite0건·외래키 오류0도 확인했다. 네이티브 원출력은 별도 캡처하지 않았으므로 브라우저 원출력 null 검증과 구분한다.

실행 세션61767 종료0, 세 흐름 모두 통과. 결과 reports/android-missing-year-eval.json. 종료 후 현재 웹 소스 해시·합성 사용자1명/거래0건·외래키를 별도 대조해 reports/android-missing-year-verification.json에 기록했다. reports/android-missing-year.png의 날짜 공란을 직접 확인했다. 전용 에뮬레이터에만 설치했으며 완료 후 종료했다. 실물 기기·SMS 자동 수집 입력 경로·전체 정확도 시험은 아니다. 타입 검사 통과.

전용 AVD를 포트5556에 실행한 뒤 재현:

```sh
SPEELY_ANDROID_AVD=Speely_Test_API36_16K_Table SPEELY_ANDROID_CASE=missing-year npx tsx scripts/device/android/eval-android-extraction-failure.ts
```

기본 옵션은 기존 긴 표 실패 시험을 유지한다. 이번 결과를 기본 긴 표 정확도 통과로 세지 않는다.

`eval-android-extraction-failure.ts`는 원문 읽기를 Jev로 옮기면서 삭제했다. 연도 없는 날짜의 검토 흐름은 `SPEELY_IOS_SUITE=missing-year`의 iOS 시험과 `parseFullDate` 단위 시험이 다룬다.

### 2026-09-10 한국어 복사 지시 후보와 가맹점 이름 검증

한국어 지시·슬래시 날짜/원문 근거 예시를 추가한 `experiments/corpus/prompts/extraction-korean-copy-candidate.txt`를 실제 기본0.6B에 실행했다. 날짜6개는 기존 연도 제약 기준2/6에서 후보0/6으로 악화됐다. 모든 이름을 small restaurant로 번역했다. 모델·입력·일반/연도미표시 문법·생성 설정이 동일함을 독립 대조했고 기존 성공2개 회귀를 확인했다. 앱에는 적용하지 않는다. 결과 reports/local-date-korean-copy.json 및 -comparison.json, 세션15151 종료1. 실패 때문에 종료1이며 프로세스 중단은 아니다.

추가로 평가 전에 이름6개를 고정한 `experiments/corpus/extraction-names.ts`를 기존 앱 프롬프트로 실행했다. 원출력3/6, 기존 prepareExtractionReview 공백 정리 뒤 가맹점 일치4/6이었다. 느티나무분식의 앞 공백은 정리되지만 CAFE 온도→온도 축약은 원문 부분 문자열이므로 현재 근거 검증을 통과한다. 오늘, 여기→지десь 변형은 unsupported로 검토값 null이 된다. 같은 작은식당도 이번 신한/날짜 문맥에서는 정확하므로 특정 단어만 고정 치환하는 접근으로 해결됐다고 판단하지 않는다.

결과 reports/local-names-baseline.json, 독립 현재 소스 해시/검토값 대조 reports/local-names-review-verification.json. 세션5678 종료1,6개 모두 실행 종료·소스/모델 실행 중 변경0. 원출력 성공 개수와 공백 정리 후 가맹점 단일 필드 개수를 합산하지 않는다. 실제 카드사 형식·실물 기기·통합 저장 검증이 아니다. 타입 검사 통과. 제품 소스/생성 문법 변경 없음.

```sh
SPEELY_EVAL_MODEL=.models/hf_Qwen_Qwen3-0.6B.Q8_0.gguf SPEELY_EVAL_SUITE=dates SPEELY_EVAL_PROMPT=experiments/corpus/prompts/extraction-korean-copy-candidate.txt SPEELY_EVAL_REPORT=reports/local-date-korean-copy.json npx tsx experiments/extraction/eval-local.ts
SPEELY_EVAL_MODEL=.models/hf_Qwen_Qwen3-0.6B.Q8_0.gguf SPEELY_EVAL_SUITE=names SPEELY_EVAL_REPORT=reports/local-names-baseline.json npx tsx experiments/extraction/eval-local.ts
```

names는 독립6개 선택이며 기존 all의20개에는 자동 합산하지 않는다. 원문 포함 검사는 완전한 가맹점 경계를 증명하지 못한다. 이후 추출 개선은 번역뿐 아니라 부분 이름 손실을 정답과 비교해야 하며, 현재 사용자 확인 단계를 자동 확정으로 대체할 근거가 없다.

### 2026-09-10 원문 부분 문자열 생성 제약 후보: 미채택

`experiments/extraction/source-copy-grammar.ts`는 가맹점/가맹점 근거의 생성 문자열을 원문의 연속 부분 문자열로 한정하는 평가 전용 후보다. 카드사 형식이나 가맹점 경계를 파싱하지 않고 시작/끝 선택은 모델이 한다. 기존120자 가맹점 길이 제한을 넓히지 않도록 원문1–120 UTF-16 코드 단위만 허용하며, 긴 입력과 예상하지 않은 문법 구조는 명시적으로 실패한다. 앱 생성 경로에는 연결하지 않았다.

실제 llama.cpp 문법 시험2개에서 따옴표·줄바꿈·한글·이모지 복사를 허용하고 번역·비연속 연결·근거 변조를 거절하는지 확인했다. 이후 동일 기본0.6B/프롬프트/합성 이름6개/생성 설정으로 평가했다. 세션66885 종료1, 원출력3/6으로 기존과 같았다. 새 문법 해시가 모든 사례에서 기본 문법과 다름을 확인했다. 사례당 약6.2–6.9초로 이번 짧은 입력에서는 큰 차이가 없었지만 모바일 성능 근거는 아니다.

CAFE 온도→온도 축약은 그대로였다. 오늘, 여기의 기존 잘못된 번역은 원문 검증에서 거절됐으나 후보가 낸 오늘은 부분 문자열이어서 거절되지 않았다. 즉 번역 방지만으로 완전한 가맹점 이름 정확도와 오류 감지가 개선되지 않는다. 이 후보는 제품에 적용하지 않는다. 검토 UI에는 이미 각 행의 원문 펼치기와 수정/제외·명시적 등록 절차가 있으며, 이를 정확도 해결로 대신 주장하지 않는다.

결과 reports/local-names-source-copy.json / -comparison.json. 실행 중 소스/모델 변경0, 종료 후 현재 평가 대상 소스 해시도 독립 대조했다. 타입 검사와 문법 시험2개 통과. `SPEELY_EVAL_SOURCE_COPY=1`은 평가 전용이고 미지정 시 기존 경로다. 기존 all20개·실제 카드사·네이티브·전체 웹 회귀를 이번6개로 대체하지 않는다.

```sh
npx vitest run tests/tooling/source-copy-grammar.test.ts
SPEELY_EVAL_SOURCE_COPY=1 SPEELY_EVAL_MODEL=.models/hf_Qwen_Qwen3-0.6B.Q8_0.gguf SPEELY_EVAL_SUITE=names SPEELY_EVAL_REPORT=reports/local-names-source-copy.json npx tsx experiments/extraction/eval-local.ts
```

### 2026-09-10 1.7B Q4의 가맹점 이름 비교

기존에 받은1.7B Q4_K_M 파일을 같은 이름6개/기본 프롬프트/문법/생성 조건으로 실행했다. 원출력4/6, 사례당 약7.6–10.3초였다. 0.6B의 원출력3/6보다 한 개 많지만, 이는 앞 공백 하나의 차이다. 기존0.6B의 앱 공백 정리 후 이름 일치도4/6이므로 이번 비교에서 실질적인 이름 복원 개선은 없었다. CAFE 온도→CAFE, 오늘, 여기→여기 축약이 남고 둘 다 원문 근거 검사를 통과했다.

세션48084 종료1(6개 실행 완료, 정확도 실패), reports/local-names-1_7b.json 및 -verification.json. 모델1,107,409,472바이트/SHA b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897, 실행 중 모델/소스 변경0 및 종료 후 소스 해시 일치를 독립 확인했다. 기본0.6B와 입력·프롬프트·문법·생성 설정을 대조했다. 제품 모델 변경 없음. 과거1.7B 브라우저 속도/추출 실패를 해소한 결과가 아니며 네이티브·실제 카드사 지원을 의미하지 않는다.

```sh
SPEELY_EVAL_MODEL=.models/unsloth_Qwen3-1.7B-Q4_K_M.gguf SPEELY_EVAL_SUITE=names SPEELY_EVAL_REPORT=reports/local-names-1_7b.json npx tsx experiments/extraction/eval-local.ts
```

### 2026-09-10 가맹점 단일 필드 분리 후보: 미채택

`experiments/extraction/eval-merchant-names.ts`는 실제 기본0.6B에 전체 거래 JSON 대신 merchant 한 필드만 요청하는 평가 전용 경로다. 복합 이름·문장부호를 보존하는 별도 예시와 작은 JSON 문법을 사용했다. 기존 이름6개를 평가해1/6이었다. 네 사례는 신한카드를 가맹점으로, 한 사례는 신한카드 달빛서점 2호점으로 출력했다. 기존 전체 추출 경로보다 나쁘므로 앱 결과에 덮어쓰거나 보정 단계로 연결하지 않는다.

최종 스크립트는 실행 시작/중간/완료 보고서를 원자적으로 교체하고, 모델/선택 소스/프롬프트/문법/입력 해시와 생성 조건·각 원출력을 보관한다. 정리 실패도 실패로 기록한다. 타입 검사 통과 후 최종 실행 세션94322 종료1(정확도 실패), reports/merchant-only-eval.json. 처음 실행은 merchant-only-initial-eval.json에 보존했다. 최종 결과6개와 현재 소스 해시·실행 중 모델/소스 변경0을 독립 확인했다. 전체 회귀와 병행했으므로 실행 지연을 전용 성능 수치로 해석하지 않는다. 실제 카드사·기기 지원 검증이 아니며 제품 코드 변경 없음.

재현: `npx tsx experiments/extraction/eval-merchant-names.ts`. 이 평가의1/6을 기존 전체 거래 평가 개수와 합산하지 않는다. 단순 프롬프트 변경·생성 제약·필드 분리만으로 이름 누락을 해결했다는 근거는 확보하지 못했다.


## 2026-09-10 원문 범위 선택 후보: 0/9, 미채택

가맹점 이름을 다시 생성하는 대신 원문 공백 단위의 첫/마지막 번호를 작은 LLM이 선택하고, 선택 범위를 원문에서 그대로 복사하는 평가 전용 후보를 실행했다. 카드사별 고정 파서나 가맹점 사전은 사용하지 않는다. 기존 합성 이름6개에 실행 전에 지정한 가맹점 선두 배치·여러 줄 입력·광고3개를 추가했다. 모든 경우 실제 기본 Qwen3-0.6B Q8 모델을 사용했다.

npx tsx experiments/extraction/eval-merchant-spans.ts, 세션48802 종료1(실행 완료 후 정확도 실패), reports/merchant-span-eval.json / merchant-span-verification.json, .cache/merchant-span-eval.log. 결과0/9. 이름6개는 시작 번호4는 맞혔지만 날짜/시간/일시불까지 포함했다. 선두 가맹점과 여러 줄 입력도 틀렸고 광고에서 실제 가맹점이 있는 것처럼 번호를 선택했다. 모델/선택 소스 해시 전후 일치와 완료된 실패 결과를 별도 확인했다. 타입 검사 통과.

이는 가맹점 정확도를 개선하지 못한 실험이다. 앱에는 적용하지 않았다. 원문에 존재하는 문자열만 허용해도 그 문자열의 의미나 범위가 맞는 것은 아니다. 기존 자유 생성·원문 부분문자열 제약·이름만 추출·단어 번호 선택 후보를 안전한 자동 추출로 주장하지 않는다. 다음 단계는 더 큰 모델을 무조건 채택하거나 후처리로 점수를 보정하는 대신, 실제 입력을 구분한 학습/평가 자료와 기기 성능 조건을 함께 갖춘 후보 검토가 필요하다. 이번 합성9개는 실제 카드사 지원 근거가 아니다.


## 2026-09-10 추론 예산 허용 후보: 이름3/6·날짜2/6, 미채택

평가 도구에 SPEELY_EVAL_THOUGHT_TOKENS(0~1024, 기본0)를 추가했다. 양수일 때 평가용 프롬프트/입력의 /no_think를 /think로 바꾸고 해당 생각 예산과 기존 출력1400+생각 예산의 총 토큰 한도를 전달한다. 기본0의 기존 앱 조건은 유지하며 제품 코드는 변경하지 않는다. 설치된 node-llama-cpp 타입에서 thoughtTokens 지원을 확인했다.

실제 기본0.6B Q8 모델, 예산512에서 이름3/6(세션20013 종료1), 날짜2/6(63753 종료1). 두 실행은 완료된 정확도 실패다. 원문에 없는 이름, 영어 접두어 누락, 날짜 변환 근거 불일치가 남았다. 기존 동일 합성 모음의 기본 설정 원출력 이름3/6·날짜2/6 대비 정답 수 개선이 없어 미채택했다. 실행 중 모델/선택 소스 해시 일치,6개 결과와 생성 설정을 별도 확인했다(reports/thinking-comparison-verification.json). 타입 검사 통과.

```sh
SPEELY_EVAL_SUITE=names SPEELY_EVAL_THOUGHT_TOKENS=512 SPEELY_EVAL_REPORT=reports/local-names-thinking.json npx tsx experiments/extraction/eval-local.ts
SPEELY_EVAL_SUITE=dates SPEELY_EVAL_THOUGHT_TOKENS=512 SPEELY_EVAL_REPORT=reports/local-dates-thinking.json npx tsx experiments/extraction/eval-local.ts
```

이 결과는 추론 허용 요청 설정의 효과 비교다. 실제 생성된 생각 토큰 수를 계측하지 않았으므로512토큰을 모두 생각에 사용했다고 주장하지 않는다. 실제 모바일 성능이나 카드사 지원 검증도 아니다. 로그는 .cache/local-names-thinking.log 및 .cache/local-dates-thinking.log. 같은 실패를 단순 설정 변경만으로 해결했다는 근거는 없으며, 제품 기본값 변경 없이 학습 자료/모델 후보 검토로 이어가야 한다.


## 2026-09-10 실제 생각 구간 계측과 생성 제약 해제 비교

이전 예산512 비교는 추론 요청 설정만 비교했으며 실제 생각 사용은 미계측이었다. 설치된 node-llama-cpp LlamaChat.js의 prefix 처리에서 grammar가 있으면 생각 구간 트리거 처리 전에 반환하는 경로를 확인했다. eval-local.ts의 onResponseChunk에 구간별 토큰 수 계측을 추가했다. 생각 내용은 기록하지 않는다. SPEELY_EVAL_UNCONSTRAINED=1은 평가에서만 출력 grammar를 전달하지 않으며, 이후의 스키마/원문 근거 검증은 그대로 수행한다. 기본값에서는 기존 생성 제약을 유지한다. 제약 해제 시 연도 제한 문법도 적용되지 않는다.

동일name-3/예산512/제약 유지 실행2332 종료1: 생각 구간0, 응답113토큰, merchant=온도로 실패했다(reports/thought-observation-constrained.json). 이 관측은 이전에 실제 추론을 사용해도 개선이 없었다는 해석을 지지하지 않는다.

제약 해제/예산512의 실제 기본0.6B 모델 이름6개 실행97420 종료1: 생각 구간503~512토큰이 관측됐으나 스키마 기준0/6. 모든 사례에서 kind=승인으로 계약 위반, 일부는 가맹점명 일부 누락·예시의 다정카페를 출력했다. 따라서 형식 변환만 추가하면 정확해진다는 근거도 없다. reports/local-names-thinking-unconstrained.json, .cache/local-names-thinking-unconstrained.log. 모델/선택 소스 전후 일치, 타입 검사 통과. 실행 완료 후 실패이며 앱에는 미채택했다.

```sh
SPEELY_EVAL_SUITE=names SPEELY_EVAL_CASE=name-3 SPEELY_EVAL_THOUGHT_TOKENS=512 SPEELY_EVAL_REPORT=reports/thought-observation-constrained.json npx tsx experiments/extraction/eval-local.ts
SPEELY_EVAL_SUITE=names SPEELY_EVAL_THOUGHT_TOKENS=512 SPEELY_EVAL_UNCONSTRAINED=1 SPEELY_EVAL_REPORT=reports/local-names-thinking-unconstrained.json npx tsx experiments/extraction/eval-local.ts
```

이 계측은 설치된 데스크톱 런타임의 실제 응답 구간 기준이며 모바일/WASM에 그대로 확장하지 않는다. 전체 가맹점 품질 문제는 미해결이다.


## 2026-09-10 기존4B 파일의 추출 능력 비교

기기 모델의 크기/능력 차이를 확인하기 위해 이미 로컬에 있는 Qwen3-4B-Instruct-2507 Q4_K_M(2,497,281,120바이트)을 평가 도구에서 실행했다. 서버 업로드 없이 로컬 추론이며 기본 프롬프트·생각0·원문 연도 제약을 사용했다. 이름5/6(18757 종료1), 날짜5/6(70411 종료1). 이름은 오늘, 여기→여기로 일부를 누락했고, 슬래시 날짜는 값이 맞아도 근거를2026-09-02로 재작성해 원문 근거 검사에 실패했다. 원출력 실패를 성공으로 바꾸지 않았다.

reports/local-names-4b-capability.json 및 local-dates-4b-capability.json, current-capability-and-static-verification.json. 모델·선택 소스 전후 일치와 현재 해시·6개 결과를 독립 확인했다. 전체 웹 회귀와 병행했으므로15~21초 수준의 이 실행 시간을 휴대폰 성능이나 전용 벤치마크로 해석하지 않는다. 기본0.6B 이름3/6·날짜2/6 대비 일부 개선은 있지만 모바일 설치/메모리/배터리·전체 평가를 입증하지 않아 기기 기본값으로 채택하지 않았다.

```sh
SPEELY_EVAL_MODEL=.models/hf_unsloth_Qwen3-4B-Instruct-2507.Q4_K_M.gguf SPEELY_EVAL_SUITE=names SPEELY_EVAL_REPORT=reports/local-names-4b-capability.json npx tsx experiments/extraction/eval-local.ts
SPEELY_EVAL_MODEL=.models/hf_unsloth_Qwen3-4B-Instruct-2507.Q4_K_M.gguf SPEELY_EVAL_SUITE=dates SPEELY_EVAL_REPORT=reports/local-dates-4b-capability.json npx tsx experiments/extraction/eval-local.ts
```


## 2026-09-10 4B 기존20개 확대 비교: 20/20

이름·날짜 전용 평가의 각5/6에 이어 기존 개발14개+별도 합성6개를 같은4B Q4/기본 프롬프트/생각0/연도 제한 조건으로 실행했다. 세션1369 종료0, reports/local-all-4b-capability.json 및 local-all-4b-verification.json. 20개 모두 원출력/근거 검사 통과, 실행 중 모델·선택 소스 변경0과 현재 해시·각 결과를 독립 확인했다. 로그 .cache/local-all-4b-capability.log.

승인·취소·할부·연도 없는 날짜와 청구대금/인증번호/명령 주입 음성 대조군을 포함한다. 이20개에는 별도 이름6개·날짜6개가 포함되지 않는다. 따라서 이미 확인한 이름 일부 누락1건/날짜 근거 불일치1건은 여전히 실패이며 전체 추출 정확도 해결로 표시하지 않는다. 합성 카드사명 사례는 실제 카드사 현재 형식의 지원 증거가 아니다.

재현: SPEELY_EVAL_MODEL=.models/hf_unsloth_Qwen3-4B-Instruct-2507.Q4_K_M.gguf SPEELY_EVAL_SUITE=all SPEELY_EVAL_REPORT=reports/local-all-4b-capability.json npx tsx experiments/extraction/eval-local.ts. 전체 화면 회귀와 병행한 데스크톱 실행이므로 전용 성능 수치가 아니다. 기기 모델 교체 없이 능력 비교 근거로 보존한다. 실제 모바일4B 설치/메모리/배터리와 실제 입력 정답 검증은 남아 있다.

### 2026-09-12 날짜 원문·정규화 예시 비교 (두 후보 미채택)

기본0.6B Q8에서 두 평가 전용 프롬프트를 실행했다. `extraction-source-format.txt`는 한국어 지시와 슬래시/한국어 날짜·이름 복사 예시를 함께 바꾼 복합 후보다. 기존 dates6개를 모두 빈 transactions로 출력해0/6, 세션34347 종료1이었다. 여러 변수를 바꿨으므로 한국어 지시 자체가 실패 원인이라고 단정하지 않는다.

`extraction-date-example.txt`는 기존 제품 프롬프트의 첫 예시 입력 날짜와 evidence.date만2026/08/01로 바꾸고 정규화 date=2026-08-01은 유지했다. 같은6개에서2/6, 세션16423 종료1이다. 슬래시 사례는 값과 원문 날짜 근거를 구분했지만 가맹점 작은식당을小小식당으로 바꿔 실패했다. 점 날짜는 정규화 형식 위반, 한국어 날짜는 슬래시로 근거를 다시 써서 실패했다. 연도 없는2개만 통과해 이전 기본 설정2/6 대비 거래 전체 정확도 개선은 없었다. 이름·일반20개·기기 재시험으로 확장하거나 제품에 적용하지 않았다.

두 실행은 같은 합성6개/기본 문법/연도 제약/생각0/온도0/4096컨텍스트를 썼다. 이는 이미 관측한 개발 사례이며 새 독립 평가나 실제 카드사 지원 증거가 아니다. 개인 원문은 사용하지 않았다. 모델639446688바이트의 SHA와 선택 소스14개의 실행 전후 일치 및 종료 후 재계산, 결과6개/정답 수를 독립 확인했다. reports/local-format-candidates-verification.json에 비교를 남겼다. 제품 코드와 설치된 S24 앱은 변경하지 않았다.

```sh
SPEELY_EVAL_MODEL=.models/hf_Qwen_Qwen3-0.6B.Q8_0.gguf SPEELY_EVAL_SUITE=dates SPEELY_EVAL_PROMPT=experiments/corpus/prompts/extraction-source-format.txt SPEELY_EVAL_REPORT=reports/local-source-format-dates.json npx tsx experiments/extraction/eval-local.ts
SPEELY_EVAL_MODEL=.models/hf_Qwen_Qwen3-0.6B.Q8_0.gguf SPEELY_EVAL_SUITE=dates SPEELY_EVAL_PROMPT=experiments/corpus/prompts/extraction-date-example.txt SPEELY_EVAL_REPORT=reports/local-date-example-dates.json npx tsx experiments/extraction/eval-local.ts
```

로그는 .cache/local-source-format-dates.log, .cache/local-date-example-dates.log. 두 명령의 종료1은 실행 중단이 아니라 정확도 실패다. 다음 모델 개선은 단순히 이 날짜 예시를 더 반복하기보다 기존 학습 자료의 가맹점 의미·카테고리 불일치와 청구/납부 음성 사례의 품질을 먼저 점검해야 한다. 이후 새 평가를 정하고 모바일 자원 조건까지 검증해야 하며 작은 모델 정확도 조건은 계속 미완료다.

## 2026-09-23 공백 문법 변경의 실제 명세서 행 비교

서버 메모 텍스트에서 관측한 표준 JSON 문법의 개선은 두 실제 카드 행의 직접 추출에서는 재현되지 않았다. 같은 입력/모델/선택 소스 지문으로 compact와standard를 비교했으나 기본0.6B는 각2행 모두0건, 학습 후보는 각2행 모두 결과 스키마 오류였다. 모드 비교는 `SPEELY_PRIVATE_GRAMMAR_SPACING=compact|standard`와 `experiments/extraction/eval-private-card-extraction.ts`로 재현한다. strict+standard는 미지원으로 실행 전에 거절한다. `reports/private-extraction-{standard,compact}-spacing-20260923.json`을 참고한다. 운영 기본 문법과 모델은 바꾸지 않았다. 기존 표 열 매핑 성공과 이 원문 직접 추출 실패는 다른 경로의 결과다.
