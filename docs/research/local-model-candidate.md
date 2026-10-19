---
description: "Candidate next small local extraction models (e.g. Qwen3.5-0.8B): compatibility evidence, desktop inference and copy/decision experiments."
---

# 다음 작은 로컬 모델 후보

2026-09-10. 현재 제품 모델을 변경하지 않았다. Qwen3-0.6B의 합성 학습/문법 실험은 가맹점과 원문 근거 오류를 충분히 줄이지 못했다. 이전 결과는 local-training-experiment.md에 보존한다.

## 후보와 재현

공식 [Qwen3.5-0.8B 모델 카드](https://huggingface.co/Qwen/Qwen3.5-0.8B)를 확인했다. 언어 모델0.8B와 비전 인코더를 포함하며 Apache2.0 라이선스다. 이 프로젝트에서는 우선 텍스트 추출만 평가한다. 모델 카드의 범용 벤치마크로 한국 카드 추출 정확도를 대신하지 않는다.

공식 Qwen의 같은 이름 GGUF 저장소는 API 조회에서 찾지 못했다. 공개 [Unsloth 양자화 저장소](https://huggingface.co/unsloth/Qwen3.5-0.8B-GGUF)의 리비전6ab461498e2023f6e3c1baea90a8f0fe38ab64d0, Qwen3.5-0.8B-Q8_0.gguf를 후보로 고정했다. 제3자 양자화이며 공식 원본과 동일한 파일이라고 주장하지 않는다. hf_hub_download로 .models/qwen35-08b-candidate에 내려받은60680은 종료0이다. 경로/리비전은 reports/qwen35-candidate-source.json, 실행 모델 해시는 기존 평가 보고서에 기록한다. 비전 투영 파일은 내려받지 않았다.

## 현재 호환성 근거의 한계

설치된 node-llama-cpp의 번들 llama-arch.cpp에는 LLM_ARCH_QWEN35가 있다. 설치된 Android arm64·iOS arm64 라이브러리와 웹 wllama.wasm의 문자열에도 qwen35가 있다. 이는 구조 이름이 포함되어 있다는 예비 관찰이며 실제 모델 적재·문법 추론·기기 메모리·앱 동작을 증명하지 않는다. 런타임이나 의존성을 변경하지 않았다.

다운로드 완료 후 기존 동일 이름6건·날짜6건·합성20건과 분류 평가를 실행한다. 그 결과가 유의미하면 웹 WASM 및 전용 Android/iOS 시험 환경에서 실제 적재와 추론을 확인한다. 파일 크기·메모리·시간·정확도·실패 복구를 함께 기록하고 기존 모델보다 개선됐다는 증거가 있을 때 제품 적용을 검토한다. 실제 사용자 카드/휴대폰/스토어 검증은 별도로 남는다.


## 실제 데스크톱 추론과 슬롯 재사용 문제

다운로드 파일811,843,840바이트. 최초 이름48789와 날짜24772는 일부 결과를 생성했으나 No sequences left로 종료1이었다. 미완료 평가이며 전체 정확도를 계산하지 않는다. 설치된 LlamaContext는 슬롯 반환을 비동기 잠금 안에서 수행하는 반면 세션 dispose는 동기 반환한다. 평가 루프의 다음 슬롯 요청과 경합할 수 있음을 코드에서 확인했다.

eval-local.ts에 SPEELY_EVAL_FRESH_CONTEXT=1을 추가했다. 각 사례마다 새 context를 만들고 종료 시 dispose 완료를 기다린다. 모델 가중치는 같은 모델 인스턴스를 사용하고 출력 문법/프롬프트는 유지한다. 제품 런타임을 고친 것이 아니다. 타입 검사 통과.

새 context 이름88446은6건 모두 실행 완료 후 정확도 미달로 종료1:5/6. 주식회사 푸른상점을 푸른상점으로 줄인1건이 실패했다. reports/qwen35-names-fresh-eval.json과 qwen35-names-verification.json에서 개별 수·모델/소스 현재 해시를 대조했다. 기존0.6B의 과거3/6보다 높은 관측값이나 fresh context 조건이 달라 엄밀한 동일 조건 비교를 추가해야 한다.

날짜87008도 fresh context 옵션으로 실행 중이다. 이름 결과만으로 추출 완료·모바일 적합을 판단하지 않는다. 전체 회귀43594는 같은 실행을 유지하며172개 대상 소스는 변경하지 않았다.


## 날짜 결과와 원문 근거 복사 실험

날짜87008 종료1,6건 완료 중3/6. 실패한 슬래시·점·한국어 날짜3건 모두 거래의 정규화 날짜는 맞지만 evidence.date까지 ISO로 바꿔 원문 근거에서 거절됐다. 개별 결과와 당시 현재 소스 해시 확인. reports/qwen35-dates-fresh-eval.json. 기존20건 확대78159는 아직 같은 실행 중이다.

평가 후보 experiments/extraction/source-evidence-grammar.ts는 짧은 원문512코드단위 이내의 연속 문자열만 금액·날짜·종류 근거로 생성하도록 문법을 만든다. 카드사/날짜 파서나 결과 보정이 아니며 어떤 구간을 선택할지는 모델에 남긴다. string-0-60-rule에 해당하는 필드는 실제 contracts와 대조했다. 날짜 값을 제한하는 옵션과도 별개다.

실제 문법으로 원문 일치/없는 ISO/다른 날짜/잘못됐지만 원문에 있는 구간4개를 확인했고, 따옴표·역슬래시·유니코드2개와 입력 길이 경계2개도 통과했다(3981 종료0, reports/source-evidence-grammar-verification.json). 첫 이스케이프 검사는 다른 근거 금액을 원문에서 빼놓아 실패했고 원문을 고친 뒤 재검증했다. 이 후보 문법은 원래60자 근거 한도를 직접 강제하지 않으므로 parseExtraction의 길이 검증과 validateEvidence의 의미 검증을 계속 통과해야 한다. 타입 검사 통과. 실제 모델 적용은 아직이며 제품은 변경하지 않았다.


## 원문 복사 제약의 실제 모델 적용

기존20건78159 종료1,15/20이다. 환불의 연도 누락·악성 지시문 거래 생성·청구대금/납부를 거래로 해석·취소 근거 변형이 실패 원인이다. reports/qwen35-all-fresh-eval.json과 qwen35-all-verification.json에서 결과/당시 소스 해시를 확인했다. 이름 평가의 개선만으로 채택할 수 없다.

eval-local.ts에 SPEELY_EVAL_EVIDENCE_COPY=1을 추가하고 선택 문법/후속 스키마·근거 검증은 그대로 유지했다. 후보 helper도 소스 해시에 포함한다. 타입 검사 통과. 날짜23544 종료1,5/6으로 기존3/6에서 개선됐다. 한국어 날짜는 근거에 시간까지 포함해 date:mismatch로 거절됐다. 모델이 원문에 있는 잘못된 범위를 선택할 수 있다는 한계가 실제로 확인됐다. reports/qwen35-dates-copy-eval.json 및 qwen35-dates-copy-verification.json.

원문 복사 옵션의20건 평가는70983에서 실행 중이다. 제품 모델/문법에는 적용하지 않았다. 전체 회귀43594의172개 대상 소스도 변경하지 않았다.


원문 복사 옵션20건70983 종료1:16/20으로 옵션 전15/20에서 취소 근거1건이 개선됐다. 환불 연도 누락·악성 지시문·청구대금2건은 여전히 실패했다. reports/qwen35-all-copy-verification.json에서 개별 수/실패ID/현재 소스 해시 확인. 실제 카드 소비 여부 판단을 복사 문법만으로 해결할 수 없으며 후보를 제품에 채택하지 않았다.


## 거래 여부 선판단 실험

experiments/extraction/eval-transaction-detection.ts는 실제 거래/비거래/불확실의3개 결과를 작은 로컬 모델로 판단한다. 기존20개에 정상 가맹점의 청구대금 단어·실제 거래+악성 문장·광고 결제 단어·불충분 입력·혼합 기록·JSON 출력 지시6개를 추가했다. 이는 관측된 오류를 바탕으로 작성한 개발 평가이지 독립 일반화 벤치마크가 아니다. 실제 가맹점 거래가 있는 혼합 기록은 거래로 남겨야 한다. 고정 카드사 파서는 없다.

새0.8B7598 종료1,19/26:실제 거래18/18은 거래로 판단했지만 비거래7건 중4건 불확실·3건 거래였다. 기존0.6B 기준 모델10437 종료1,17/26:악성 문장이 붙은 실제 거래1건을 비거래로 판단하고 비거래 사례도 놓쳤다. 두 실제 결과/소스·모델 해시와 개별 수를 확인했고 새 모델 혼동표는 reports/transaction-detection-verification.json에 남겼다. 타입 검사 통과.

이 단계를 자동 필터로 제품에 연결하지 않는다. 거래 누락 위험이 확인됐으며 비거래를 확실히 거절하지도 못한다. 불확실한 결과를 삭제 성공으로 취급하거나 원문을 버리는 동작은 구현하지 않았다. 보고서는 transaction-detection-eval.json과 transaction-detection-base-eval.json이다.


동일26개를 기존 로컬4B Q4로 비교한84269도 종료1,23/26이다. 청구대금과 JSON 출력 지시를 거래로 판단했고 실제 취소1건을 비거래로 판단했다. 개별 수/소스·모델 해시 확인. reports/transaction-detection-4b-eval.json. 모델 크기만 늘리는 것으로 자동 제외의 안전성이 증명되지 않았으며 판별 단계를 제품에 연결하지 않았다.


## 새 context 조건을 맞춘 기본 모델 비교 (2026-09-10)

기본0.6B를 SPEELY_EVAL_SUITE=names SPEELY_EVAL_FRESH_CONTEXT=1로 실행한76103은 종료1,6개 중3개 통과다. 이름 앞 공백·상호 일부 누락·원문에 없는 문자열이 각각 실패였다. 후보0.8B의 같은 조건5/6과 비교하여 context 재사용 차이라는 혼선을 줄였다. 두 실행의6개별 문법 해시와 공유 프롬프트/스키마/입력 fixture/의존성 해시가 같음을 확인했다. 기본 모델은 현재 평가 소스 해시도 전부 일치하며 두 모델 파일 해시도 대조했다. 후보 실행의 평가 하네스 자체는 이전 리비전이라는 한계가 있다.

근거: reports/base-names-fresh-eval.json, reports/names-fresh-comparison-verification.json. 이6개 합성 상호에서의 개선이 거래 여부 판별·실제 카드사·모바일 품질을 입증하지 않는다. 기존 비거래 오인식 결과 때문에 기본 모델 교체는 하지 않았다.
