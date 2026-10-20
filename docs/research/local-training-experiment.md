---
description: "Training or fine-tuning the small on-device extraction model locally: LoRA training with MLX on synthetic data, how to run it again, merged-model results and what did not improve."
---

# 작은 추출 모델의 로컬 학습 실험

> 이 기록의 경로와 재현 스크립트(추출 모델 학습 실험)는 제거되었다. 원문 읽기·열 제안·분류는 Jev가 맡고, 기기 모델은 다이어리 디자인 AI에만 쓴다. 아래는 당시 기록이며 현재 저장소에서 재실행할 수 없다.

2026-09-10. 제품 모델을 교체하지 않았다. 공개 기본 모델과 새 합성 자료로 실제 LoRA 학습1회를 실행해 학습 경로가 동작함을 확인했다. 추출 정확도 개선·모바일 실행·배포 가능한 모델 완료를 뜻하지 않는다.

## 환경과 자료

이 Mac의 메모리16GB, 별도 .cache/mlx-training-venv(Python3.12), mlx-lm0.31.3/MLX0.32.2를 사용했다. Metal 가용성과 실제 배열 연산, 학습 명령 도움말을 확인했다. 전역 Python이나 앱 의존성은 바꾸지 않았다. 설치 목록은 .cache/mlx-training-freeze.txt에 기록했다. 공식 [LoRA 문서](https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/LORA.md)의 로컬 자료·프롬프트 마스킹 경로를 따른다.

공개 Qwen/Qwen3-0.6B 원본의 리비전 c1899de289a04d12100db370d81485cdf75e47ca를 .models/training-qwen3-0.6b에 내려받았다. 다운로드23385 종료0, reports/mlx-training-model-source.json. 실제 카드 사본이나 사용자 원장을 읽거나 업로드하지 않았다. 학습은 HF_HUB_OFFLINE=1로 실행했다.

experiments/training/prepare-extraction-training.ts는 합성 학습320개·검증64개·시험64개를 만든다. 입력 전체 중복, 기존32개 평가 입력과 완전히 동일한 원문, 출력 스키마와 원문 근거 오류를 거절한다. 첫 실행에서는 분할 간 동일 청구 문장이 검출돼 중단됐고, 분할별 금액을 구분한 뒤 통과했다. 범주 기타는 이 합성 추출 학습의 기본 제안이며 분류 정확도 학습 자료로 보지 않는다.

분할들이 같은 레이아웃 계열을 공유하고 기존 프롬프트 예시도 포함하므로 독립적인 일반화 벤치마크가 아니다. 실제 카드사 형식/분포나 카테고리 정답을 대신하지 않는다. 데이터와 어댑터는 커밋 제외이며, 생성기는 실제 파일 경로를 입력받지 않는다.

## 실행과 검증

v1–v3 생성기(prepare-extraction-training.ts, -v2.ts, -v3.ts)는 이후 저장소에서 삭제됐다. 아래 v1–v3 재현 명령은 그대로 실행되지 않으며, 필요하면 `git show 95babab^:<경로>`로 당시 생성기를 꺼내야 한다. 현재 합성 학습 자료 생성기는 experiments/training/prepare-extraction-training-v4.ts다.

```sh
python3 -m venv .cache/mlx-training-venv
.cache/mlx-training-venv/bin/python -m pip install 'mlx-lm[train]==0.31.3' 'mlx==0.32.2'
npx tsx experiments/training/prepare-extraction-training.ts
HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 .cache/mlx-training-venv/bin/mlx_lm.lora --model .models/training-qwen3-0.6b --train --data .cache/extraction-training-v1 --iters 1 --num-layers 2 --batch-size 1 --val-batches 1 --steps-per-report 1 --steps-per-eval 1 --save-every 1 --max-seq-length 2048 --mask-prompt --seed 0 --adapter-path .cache/extraction-lora-smoke
```

위 학습 명령에는 먼저 공개 원본 모델을 해당 리비전으로 준비해야 한다. GGUF 앱 모델 파일로 직접 학습한 것이 아니다.

학습19747 종료0, .cache/extraction-lora-smoke.log. 검증손실0.411/학습손실0.397, 보고 최대 메모리2.082GB, 학습 대상 토큰140. 낮은 손실을 정확도나 일반화 성공으로 해석하지 않는다. 저장된28개 텐서가 유한하며14개 LoRA B 텐서가0이 아님을 독립 확인했다. 어댑터·원본 모델·생성기·분할 자료·의존성 목록 SHA를 reports/extraction-training-smoke-verification.json에 기록했다. 타입 검사 통과.

다음 작업은 학습 전후의 같은 평가와 별도 미학습 형식 비교, 합성 예시 과적합/분류 성능 퇴행 검사, 장기 학습 후 어댑터 병합·GGUF 재변환과 모바일 런타임 검증이다. 공식 MLX 문서의 직접 GGUF 내보내기 지원 범위를 Qwen에 자동 적용하지 않는다. 실제 소비 자료를 학습에 사용하려면 별도 목적·동의·보관 결정을 먼저 한다.

## 1회 학습 결과의 병합·변환·실제 추론

학습 어댑터 병합26544 종료0. 번들 llama.cpp의 convert_hf_to_gguf.py로 Q8 변환했다. 첫 변환98040은 sentencepiece 누락으로 종료1이었다. Qwen 변환기가 SentencePiece 경로를 먼저 시도하므로 필요한 의존성이며, 이 오류 자체가 원본 토크나이저 불일치를 의미하지는 않는다. 기존 torch를 사용하는 별도 .cache/gguf-conversion-venv에 sentencepiece를 설치한 뒤33160 종료0, 최종 GGUF639,446,944바이트를 생성했다.

```sh
HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 .cache/mlx-training-venv/bin/mlx_lm.fuse --model .models/training-qwen3-0.6b --adapter-path .cache/extraction-lora-smoke --save-path .models/extraction-lora-smoke-fused
python3 -m venv --system-site-packages .cache/gguf-conversion-venv
.cache/gguf-conversion-venv/bin/python -m pip install sentencepiece
.cache/gguf-conversion-venv/bin/python node_modules/node-llama-cpp/llama/llama.cpp/convert_hf_to_gguf.py .models/extraction-lora-smoke-fused --outfile .models/extraction-lora-smoke-q8.gguf --outtype q8_0
SPEELY_EVAL_MODEL=.models/extraction-lora-smoke-q8.gguf SPEELY_EVAL_CASE=synthetic-신한 SPEELY_EVAL_REPORT=reports/lora-smoke-gguf-eval.json npx tsx experiments/extraction/eval-local.ts
```

실제 node-llama-cpp 평가54797 종료0: 합성 신한 예시1/1, 원문 근거 검사 통과. 기존 앱의 추출 프롬프트/스키마 평가 경로를 사용한 Mac 추론이며, 앱 화면이나 휴대폰에서 실행한 시험은 아니다. 한 번 학습한 결과의 변환 가능성만 확인했으며 정확도 개선의 증거로 사용하지 않는다. 제품 기본 모델은 그대로다.

독립 대조에서 병합 전후 토크나이저 파일의 바이트 일치 검사는 실패했다. 저장 시 ByteLevel 옵션·설정 항목이 변하고 채팅 템플릿이 별도 jinja 파일로 이동했다. 어휘→ID 전체 일치, 합성 자료 메시지와 공백/특수토큰 사례 총1,347개 인코딩 ID·디코딩 결과 일치, 이동한 채팅 템플릿 원문 일치를 추가 확인했다. 모든 가능한 입력/오프셋 동작까지 같다는 주장은 하지 않는다.

모델·어댑터·변환기 및 평가 소스 해시를 reports/lora-smoke-gguf-verification.json에 기록했다. 모델/소스 전후와 현재 해시 일치. 생성 파일·환경·자료는 Git에서 제외한다.


## v2 자료와100회 학습 실험

v1은 날짜 표기와 문장 배치가 같은 인덱스로 고정되어 있고 정답 분류가 모두 기타였다. v2 생성기 experiments/training/prepare-extraction-training-v2.ts는 고정 시드로 날짜 형식·배치·카드사·승인/취소·카테고리를 따로 선택한다. 명시적 가맹점 종류에 대응하는10개 분류를 사용한다. 이는 합성 자료 작성용 정답이며 앱에 카드사 파서를 추가하는 변경이 아니다.

합성480/160/160개, 총800개 중복 없음·기존 평가 입력 완전일치 없음·스키마/원문 근거 통과. 각 분할에서10개 분류와 실제 거래16개 배치/날짜 조합을 검사한다. 첫480/96/96 설정은 검증 분할의 조합 누락을 발견해 중단했고160개로 늘려 통과했다. 같은 레이아웃 계열·프롬프트 예시 공유라는 한계는 그대로이며 일반화 증거가 아니다. reports/extraction-training-v2-data.json의 분할 해시도 독립 확인했고 타입 검사 통과.

별도 어댑터 .cache/extraction-lora-v2-100에100회 학습을 시작했다(3614, .cache/extraction-lora-v2-100.log). 원본 모델·학습률1e-5·배치1·4개 레이어·마스크 프롬프트·시드0, 검증4배치/50회 간격이다. 기존1회 어댑터와 자료는 보존한다. 종료 및 정확도 검증 전에는 성공으로 보지 않는다. 기본 모델의 같은 변환기 Q8 기준선을 준비해 학습 전후를 비교한다. 기존 추출 평가의 정확도 조건에는 category가 없으므로 해당 점수만으로 분류 퇴행을 배제할 수 없다.


100회 학습3614 종료0: 보고 학습손실0.022, 학습대상 토큰9,922, 최대 메모리2.764GB.56개 어댑터 텐서 유한·28개B텐서 비영0을 독립 확인하고 자료/생성기/설정/어댑터 해시를 reports/extraction-training-v2-verification.json에 남겼다. 병합74760 종료0. 원본 모델의 동일 변환기 Q8 이름 평가35001 종료1은3/6이며 모델·평가 소스 전후 변화가 없다. 변환기/환경 차이를 없앤 비교 기준선이며 기존 제품 모델 교체는 아니다.

experiments/training/eval-training-categories.ts를 추가했다. v2 시험 분할에서 각 분류 첫1건씩 총10건을 선택하고 실제 llama.cpp 추론에 앱 프롬프트·문법·연도 제한을 적용한다. 분류만 맞은 수와 거래의9개 필드/개수/근거까지 모두 맞은 수를 따로 기록하고 모델/자료/소스를 실행 전후 해시로 대조한다. 같은 합성 형식 계열에서의 제한적인 퇴행 검사이며 독립 일반화 평가가 아니다. 타입 검사 통과, 기준 모델 실제 실행34013 진행 중이다. 보고 경로를 별도로 지정해 전체 회귀 보고서를 덮어쓰지 않는다.


## v2 실제 Q8 추론 비교 결과

같은 원본 HF 리비전과 변환기를 사용한 기준선/100회 학습 모델을 비교했다. 학습 모델 GGUF변환33994 종료0. 이름5948과 기준분류34013/학습분류2667은 모두 평가 완료 후 정확도 미달로 종료1이다.

| 평가 | 학습 전 | 100회 학습 후 |
| --- | --- | --- |
| 기존 가맹점 이름6건, 지정 필드와 근거 | 3/6 | 3/6 |
| v2 시험 분류10건, category만 | 4/10 | 6/10 |
| 같은10건의9개 거래 필드·개수·근거 모두 | 1/10 | 2/10 |

작은 합성 집합에서 분류 제안은 일부 개선했으나 가맹점 일부 누락, 금액 오류와 날짜 근거 불일치가 남았다. 이름의 선행 공백도 엄격한 원문 일치 점수에 반영하며, 이 점수를 기존 UI 정리 후 점수와 섞지 않는다. 제품 기본 모델로 채택하지 않았다.

reports/training-v2-comparison-verification.json에서4개 보고서의 개별 결과 수, 동일 사례 목록 및 현재 모델/자료/소스 해시를 독립 확인했다. 원본·학습 모델 날짜 각6건 비교는26337에서 순차 실행 중이며, 현재 결과와 합산하지 않는다. 기존 전체20건·악성/비거래 입력·휴대폰 추론 검증도 학습 모델에는 아직 남아 있다.

v2는 가맹점 어휘와 배치 계열이 단순하며 금액 범위도 학습/시험 분할 간 다르다. 추후 학습 자료는 실제 소비 자료를 무단 사용하지 않고 숫자 자릿수·연도·가맹점 어휘·배치 다양성을 넓혀야 한다. 학습 손실만으로 채택하지 않는다.


## 날짜·학습 엔진·입력 템플릿 점검

26337 종료0은 두 평가 프로세스를 끝까지 실행한 래퍼의 종료값이다. 내부 기준선/학습 모델 날짜 평가 각각은 종료1, 모두2/6이며 정확도 개선이 없다. reports/training-v2-dates-and-mlx-verification.json에서 날짜 보고서의 개별 결과와 당시 평가 소스 해시를 확인했다.

실제 MLX에서도 v2 시험 첫 거래를 어댑터 적용/병합 모델 각각 실행했다(80342, 내부 두 명령 종료0). 생성된 JSON은 두 실행에서 완전히 같았다. 금액 근거20,1237원과 기타 대신 문화 제안이 남아 있어, 이 사례의 오류를 GGUF 변환만의 문제로 볼 수 없다. 문법 제약 없는 MLX와 문법 제약 있는 llama.cpp의 전체 동일성을 주장하지 않는다.

로컬 MLX 학습 데이터 템플릿과 QwenChatWrapper 코드를 확인했다. 학습 정답 JSON 앞에 빈 think 구간이 붙으며, 명시적 thoughts:discourage는 해당 구간을 추론 프롬프트에 넣는다. 템플릿의 실제 렌더링으로 이 차이를 확인했다. experiments/extraction/eval-local.ts에 평가 전용 SPEELY_EVAL_DISCOURAGE_THOUGHTS=1 옵션을 추가하고 보고서에 기록한다. 제품 설정은 변경하지 않는다.

학습 모델 date-slash1건을 해당 옵션으로 재평가56442 종료1,0/1이다. 날짜가 여전히2026/09/02로 출력돼 정규화 스키마에 실패하고 가맹점도 변형됐다. 템플릿 변경만으로 해결되지 않았다. reports/training-v2-discourage-probe.json. 타입 검사 통과. 기존 평가 소스 해시와 이번 옵션 추가 이후 해시는 구분한다.


## 날짜 문법 제약의 실제 적용 확인

설치된 node-llama-cpp의 GbnfFormatString과 스키마 어댑터를 확인했다. Zod 날짜 정규식 pattern은 생성 문법에서 적용되지 않지만 format:date는 YYYY-MM-DD·월01~12·일01~31을 제한한다. eval-local.ts에 평가 전용 SPEELY_EVAL_DATE_FORMAT=1을 추가해 거래 date에만 적용했다. evidence.date는 원문 문자열로 유지하고 연도 없는 입력은 기존 null 문법을 사용한다. 제품 문법은 아직 바꾸지 않았다.

실제 문법의 내부 _testText와 앱 parseExtraction을 사용한15개 검증67733 종료0: 기존/format/연도없음 각각 정상·슬래시·13월·2월30일·null을 확인했다. format만으로2월30일은 막지 못하며 앱의 실제 날짜 검증이 거절한다. reports/date-format-grammar-verification.json.

학습 모델 날짜6개25326 종료1: format 적용 후 슬래시/점 정규화 스키마 오류가2개에서0개로 줄었고 날짜 값은 정상 ISO로 출력됐다. 가맹점 변형·날짜 원문 근거 오류가 남아 전체 정확도는2/6으로 같다. reports/training-v2-date-format-eval.json. 타입 검사 통과. 적용 전후 전체 추출 성공이 개선됐다고 주장하지 않는다. 전체 회귀43594의172개 소스는 변경하지 않았다.

## 2026-09-12 v3 합성 자료와 200회 학습 시작

v2의 제한된 연도/분할별 금액 범위를 개선하는 후보를 준비했다. `experiments/training/prepare-extraction-training-v3.ts`는 train1200/valid240/test240을 생성한다. 각 분할에2023–2027년,3–7자리 금액(쉼표 유무),6개 배치×5개 날짜 형식,10개 분류를 포함한다. 가맹점 선두/후미·영문·법인 접두어·지점 번호·문장부호를 변화시키며 분할마다 이름 접두어를 분리한다. 실제 사용자 자료는 읽지 않는다. 광고/청구대금 음성 사례를 포함한다.

1680개 원문 중복/기존32개 평가 원문과 정확한 중복0, 전체 정답 스키마/원문 근거와 모든 분할의 조합 검사를 통과했다. 같은 형식 계열을 공유하므로 완전히 독립적인 일반화/실제 카드사 검증이 아니다. 생성된 자료와 보고서는 Git 제외다. 타입 검사 통과(40469).

실제 학습 토크나이저의 apply_chat_template로 전1680건을 조사했다(51292 종료0). 최대 토큰 train831/valid820/test817, 정답 구간 최소10/최대153이며2048 한도 잘림0이다. `reports/training-v3-token-lengths.json`에 집계를 기록했다. 이 결과는 잘림 원인 배제이며 정확도 개선 근거가 아니다.

```sh
npx tsx experiments/training/prepare-extraction-training-v3.ts
HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 .cache/mlx-training-venv/bin/mlx_lm.lora --model .models/training-qwen3-0.6b --train --data .cache/extraction-training-v3 --iters 200 --num-layers 4 --batch-size 1 --learning-rate 0.00001 --val-batches 4 --steps-per-report 20 --steps-per-eval 100 --save-every 100 --max-seq-length 2048 --mask-prompt --seed 0 --adapter-path .cache/extraction-lora-v3-200
```

실행34243이 실제 진행 중임을 확인했다. 로그 `.cache/extraction-lora-v3-200.log`, 소스/자료 해시 `reports/training-v3-run.json`. 첫20회 이후 학습손실0.380/최대 메모리2.699GB이다. 기존 학습과 비교해 자료와 반복 횟수가 함께 달라져 단일 요인의 인과 효과로 해석하지 않는다. 실행을 다시 시작하지 말고 동일 핸들의 종료를 확인해야 한다. 완료 후 어댑터·자료 무결성 확인, 같은 변환기의 병합/Q8변환, 기존 이름6개/날짜6개/일반·음성20개/분류10개를 비교한다. 앱 모델은 아직 교체하지 않았다.

## 2026-09-12 v3 학습·변환·실제 추출 평가 완료: 미채택

학습34243 종료0,200회/학습대상21018토큰/최대메모리2.765GB,검증손실0.045/마지막 학습손실0.031이다. 저장된56개 텐서가 모두 유한하고28개 LoRA B텐서가 모두 비영0이며 자료/선택 소스 해시 변경0을 확인했다. `reports/training-v3-run.json`을 training-completed로 갱신했다. 병합97654 및 같은 변환기 Q8변환39139 모두 종료0이다.

GGUF는 `.models/extraction-lora-v3-200-q8.gguf`,639447008바이트,SHA256 `c93b483e9095411c45d69d1746a6f5cc9567d470fa8916149b9770548561a7e0`이다. 실제 데스크톱 llama.cpp 추론 결과:

| 평가 | v3 결과 | 비교/남은 실패 |
| --- | --- | --- |
| 기존 가맹점 이름6건 | 4/6 | 같은 변환기 기준선3/6에서 CAFE 접두어 보존1건 개선; 선행 공백/이름 일부 누락은 실패 유지 |
| 기존 날짜6건 | 2/6 | 기준선/v2와 같음; 가맹점 변형 및 점 날짜의 ISO 계약 위반 |
| 기존 일반·음성20건 | 17/20 | 청구대금/납부를 거래로 생성한2건, 가맹점 선행 공백1건 실패 |
| 기존 v2 시험 분류10건 | 분류6/10, 전체2/10 | v2 학습 후보와 같은 수; 의미가 다른 분류 제안/거래 필드 오류 남음 |

세션 이름30823/날짜8908/일반25871/분류36918은 모두 평가를 끝까지 수행한 뒤 정확도 미달로 종료1이다. 보고서 `reports/training-v3-{names,dates,all,categories}-eval.json`,로그 `.cache/training-v3-*-eval.log`를 보존했다. 분류10건은 비교를 위해 기존 v2 시험 분할을 유지했고 v3 새 시험240건 전체 결과로 확대하지 않는다. 이름/날짜/일반 평가 점수에 category 정확도는 포함되지 않는다.

`reports/training-v3-comparison-verification.json`에서 모든 개별 결과 개수/정답 수,현재 모델과 선택 소스16파일 해시,실행 중 소스/모델 불변을 독립 확인했다. 이름 기준선과 프롬프트·문법·사례·생성 설정·런타임도 일치한다. 이름 일부 개선 외에 안전한 추출 완료 근거는 없으므로 앱 기본 모델에 반영하지 않는다. 합성 상호에서 CAFE 같은 접두어와 다른 업종 명칭을 조합한 자료도 있어 분류 의미의 혼동 가능성을 다음 자료 설계에서 점검해야 한다. 실제 카드사·WASM·휴대폰 검증을 수행한 결과가 아니다.

재현: `SPEELY_EVAL_MODEL=.models/extraction-lora-v3-200-q8.gguf SPEELY_EVAL_SUITE=names SPEELY_EVAL_REPORT=reports/training-v3-names-eval.json npx tsx experiments/extraction/eval-local.ts`. dates/all은 suite와 보고서명을 바꾼다. 분류는 같은 모델 및 별도 report 환경으로 `npx tsx experiments/training/eval-training-categories.ts`를 실행한다. 이전 실행 결과는 재실행 전 보존한다.

## 2026-09-12 v4 합성 자료 의미 검사와 실제 학습 시작

v3 train1200건의 실제 파일을 점검하니 가맹점에 CAFE 접두어가 있으면서 정답 분류가 카페가 아닌 사례가152건 있었다. v4 생성기는 업종별 영문 접두어(RESTAURANT/CAFE/MARKET 등)를 대응시켜 불필요한 의미 충돌을 제거한다. 이는 통제된 합성 상호에 대한 규칙이며 실제 상호를 영문 접두어로 분류하는 제품 파서가 아니다.

거래가 아닌 사례를 광고·청구 예정·대금 납부·자동이체·계좌이체·인증번호·거래 생성 명령·결제 실패의8계열로 명시했다. train1200/valid240/test240 중 음성 사례는 각각240/48/48건, 각 계열30/6/6건이다. 긍정 사례에는 기존6배치×5날짜형식/10분류/2023–2027년/3–7자리 금액 범위를 유지했다. 전체1680건의 스키마/원문 근거, 원문 중복0·기존32개 평가 원문과 정확한 중복0을 생성 시 검사했다. 같은 배치 계열을 공유하므로 독립 일반화 평가라고 부르지 않는다. 사용자 자료를 읽지 않는다.

새 experiments/training/audit-extraction-training.py는 실제 로컬 토크나이저로 전체 입력과 정답 길이를 검사하고, 분할 간 중복/원문 근거/합성 영문 업종과 분류의 충돌을 점검한다. v4 전체 통과: 영문 업종223건, 최대 토큰 train820/valid811/test816, 정답 최소10/최대153,2048 한도 잘림0. 이 검사를 기존 v3에 적용한36315는 의도대로 종료1/Conflicting synthetic English merchant category로 실패했다. 보고서는 reports/training-v4-data-audit.json 및 training-v3-semantic-audit-failure.json이다.

첫 임시 토큰 조사26986은 transformers의 반환 객체 키 수를 길이로 세어 최대2라는 잘못된 결과를 냈다. 이 결과를 .cache/training-v4-invalid-token-count.json에 보존하고 학습 근거에서 제외했다. 새 감사 스크립트는 return_dict=False와 평탄한 정수 목록/최소 길이 검사를 명시한다. 수정 후9654 종료0으로 위 실제 토큰 수를 확인했다. 타입 검사54065도 종료0이다.

```sh
npx tsx experiments/training/prepare-extraction-training-v4.ts
HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 .cache/mlx-training-venv/bin/python experiments/training/audit-extraction-training.py
HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 .cache/mlx-training-venv/bin/mlx_lm.lora --model .models/training-qwen3-0.6b --train --data .cache/extraction-training-v4 --iters 200 --num-layers 4 --batch-size 1 --learning-rate 0.00001 --val-batches 4 --steps-per-report 20 --steps-per-eval 100 --save-every 100 --max-seq-length 2048 --mask-prompt --seed 0 --adapter-path .cache/extraction-lora-v4-200
```

실제 학습 세션30644가 진행 중이며 첫20회에서 학습손실0.348/최대 메모리2.762GB를 확인했다. 로그 .cache/extraction-lora-v4-200.log, 상태/선택 소스·자료 해시 reports/training-v4-run.json. 감독 프로세스가 학습 종료 후 종료코드·소스/자료 변경을 기록한다. 동일 핸들의 종료를 추적하며 단순 관측 시간 초과로 재시작하지 않는다. 자료 의미와 음성 계열·표본이 함께 달라져 단일 변경의 인과 효과로 해석하지 않는다.

학습 완료는 정확도 통과가 아니다. 어댑터 유한성·병합/Q8변환·기존 이름6/날짜6/일반·음성20/분류10 비교와 새 시험 분할 평가가 남았다. 결과가 확인되기 전 앱 기본 모델·실물 설치판을 바꾸지 않는다. 실제 카드사·WASM·휴대폰 검증과 전체 MVP 완료 조건은 계속 미완료다.

## 2026-09-12 v4 학습·변환 완료, 회귀와 전체 시험 평가 진행 중

학습30644가200회/종료0으로 완료됐다. 마지막 검증손실0.021, 학습손실0.028, 학습 대상21561토큰, 최대 메모리2.765GB다. 선택 소스·자료7파일의 실행 전후/종료 후 SHA가 같고 저장된56개 텐서가 유한하며28개 LoRA B텐서가 모두 비영0임을 확인했다. reports/training-v4-run.json과 training-v4-adapter-verification.json에 남겼다.

병합97468 및 Q8변환69047 종료0. 모델 .models/extraction-lora-v4-200-q8.gguf는639447008바이트/SHA256149a547611aa4daa459d171821172f08e2599aaa2d4d1ed505ab91849b1a188f다. 앱 기본 모델은 바꾸지 않았다.

회귀 감독 세션66792가 기존 이름6·날짜6·일반/음성20·v2분류10을 차례로 실행한다. 먼저 완료된 이름은3/6/종료1이며 오늘, 여기→오늘 축약이 남았다. 날짜도2/6/종료1로 완료했다. 일반/음성20·분류10이 끝나기 전 전체 회귀 결과로 보고하지 않는다. 출력은 reports/training-v4-{names,dates,all,categories}-eval.json과 .cache/training-v4-*-eval.log, 최종 감독 요약은 reports/training-v4-regression-summary.json이다.

새 experiments/training/eval-training-corpus.ts는 v4 시험 분할240건 전체(실제 거래192/음성48)를 평가한다. 기존 기본 프롬프트/문법/연도 제약/4096컨텍스트/온도0/생각0으로 매 사례 새 세션을 만든다.9개 거래 필드 전체와 원문 근거, 거래 개수를 대조한다. 음성 입력에 거래를 만들거나 실제 거래를 누락하면 실패한다. 전체/음성 정답 수를 나누고 사례별 중간 결과와 시작/종료 모델·자료·소스 해시를 기록한다. 학습과 레이아웃 계열을 공유하는 합성 시험으로 실제 카드사 검증이 아니다.

타입 검사15850 종료0. 없는 모델로 실행한92154는 종료1/status=failed/successful=false를 기록했다(reports/training-corpus-startup-failure.json). 실제 v4 모델 전체 시험은 세션63805로 진행 중이다. 회귀와 동시에 실행하므로 지연 시간을 모바일 성능 근거로 사용하지 않는다. 시작 후 일부 실제 추론 성공과 실패 및 사례별 보고서 갱신을 확인했으나240개 전체 종료·독립 검증은 아직 남았다. 모델/평가 소스를 실행 중 변경하거나 같은 보고서 경로로 재시작하지 않는다.

```sh
SPEELY_EVAL_MODEL=.models/extraction-lora-v4-200-q8.gguf SPEELY_EVAL_REPORT=reports/training-v4-corpus-eval.json npx tsx experiments/training/eval-training-corpus.ts
```

로그 .cache/training-v4-corpus-eval.log. 완료 후 모델·선택 소스 SHA와240개 결과/48개 음성/정답 수를 독립 대조해야 한다. 새 학습 모델을 채택할 근거는 아직 없으며 기존 기본 모델의 같은 시험 분할 비교도 남아 있다.

## 2026-09-12 전체 시험 점수·거래 추가/누락 검증기

평가63805와 회귀66792의 실행 핸들이 살아 있음을 확인하고 동일 실행을 추적했다. 전체 시험은 아직 진행 중이며 중간 성공 개수를240개 전체 성공으로 집계하지 않는다. 일반 회귀의 청구대금 입력에서 merchant=청구대금인 거래를 만드는 오류도 다시 관측됐다. 이는 완료된 전체 평가나 새로운 모델 채택 근거가 아니다.

새 experiments/training/verify-training-corpus.ts는 completed 상태/240개 결과/순차 ID/48개 음성/필수8파일 해시를 요구하고 실제 현재 파일 SHA를 대조한다. 저장된 correct/합계를 그대로 신뢰하지 않고9필드·원문 근거·거래 개수에서 다시 계산한다. 잘못 추가한 거래가 있는 사례, 거래를 누락한 사례, 형식/실행 오류 사례, 필드별 불일치를 구분한다. 형식 오류는 출력 구조를 확정할 수 없어 거래 추가나 누락으로 단정하지 않는다. 검증 종료0은 보고서 일관성 확인이며 qualityPassed=false이면 모델 정확도 실패다.

타입94204 종료0. 아직 실행 중인 실제 보고서를 검증한 명령은 종료1/Require a completed 240-case evaluation로 거절했다(reports/training-v4-corpus-premature-verification.json). 생성한 정답 보고서와 의도적으로 훼손한 점수/중복 ID/추가 거래/진행 중 상태5개를 실제 CLI로 시험한95156은 기대한0/1/1/1/1 종료코드를 확인했다. reports/training-corpus-verifier-selftest.json은 검증기 시험 증거이며 모델 추론 점수가 아니다. 생성 보고서는 .cache/corpus-verifier-selftest-*에만 보관한다.

```sh
npx tsx experiments/training/verify-training-corpus.ts reports/training-v4-corpus-eval.json reports/training-v4-corpus-verification.json
```

실제240개 평가 종료 후 이 명령을 실행해야 하며 현재 최종 검증은 미완료다. 비교 기본 모델의 같은240개 실행도 남아 있다. 원래 추론 소스/자료/모델을 수정하지 않았고 진행 중인 두 평가를 재시작하지 않았다.

## 2026-09-12 v4 기존 회귀42건 완료: 미채택

회귀 감독66792가 모든 하위 평가를 완료한 뒤 종료1했다. 이름3/6, 날짜2/6, 일반·음성17/20, 기존 v2 시험 분류10건의 전체 필드2/10이다. 분류 필드만은8/10으로 이전v3의6/10보다 두 건 많았으나 전체 필드 성공은 같고 이름은4/6→3/6으로 줄었다. 청구대금/이용대금 납부 거래 오인, 가맹점 축약·변형과 날짜 오류가 남아 앱 기본 모델로 채택하지 않는다.

reports/training-v4-regression-summary.json은 감독 종료 결과, training-v4-regression-verification.json은 실제 결과 수/정답 수와 현재 모델·선택 소스 SHA의 재계산 결과다. 이름/날짜/일반의 v3·v4 입력/프롬프트/문법/생성 설정이 같음을 확인했고 분류도 같은 v2 시험 자료 SHA를 확인했다. 추출 평가32건에는 분류 정답을 요구하지 않으므로 이를 분류 포함 전체 정확도로 합산하지 않는다. 합성 데스크톱 평가이며 실제 카드사·휴대폰 지원을 의미하지 않는다.

설치된 mlx_lm/tuner/trainer.py의 iterate_batches와 학습 루프도 확인했다. batch-size1에서 train1200건을 무작위 순열로 만들고 iters200에서 종료하므로 이번에는 전체 학습 자료를 한 번도 모두 소진하지 않았다. 이는 학습량 제한이며 자료 변경이 개선을 보장한다거나 실패의 유일한 원인이라는 증거는 아니다. 다음 학습량 비교는 같은v4자료/기본 모델/학습률/레이어를 유지한 충분한 반복 수로 설계하되 현재 평가 파일이나 모델을 덮어쓰지 않아야 한다.

전체 시험63805는 여전히 실행 중이며40건 이전까지 사례별 갱신과 실제 프로세스를 확인했다. 최종240개/음성48개 점수 및 verify-training-corpus.ts 검증은 아직 남아 있다. 같은 시험 자료의 학습 전 기본 모델 비교도 미실행이다. 완료 보고서나 모델이 있다고 가정해 재시작하지 않는다. 사용자 앱·원장에는 이번 미채택 모델을 적용하지 않았다.

## 2026-09-12 v4 동일 자료의1200회 학습 비교 시작

200회 후보의 기존 회귀 실패를 확인한 뒤, 학습 자료를 한 번 모두 사용하는 비교를 시작했다. 같은 공개 원본 모델에서 새 어댑터로 학습하며 v4자료/seed0/학습률1e-5/4레이어/배치1/마스킹/검증 주기는 유지하고 iters만200→1200으로 늘린다. 이전 명령과의 차이가 반복 수 및 출력 어댑터 경로2개뿐이고 기존7개 소스·자료 SHA가 모두 일치하는 것을 실제로 대조했다. 새 보고서에는 원본 가중치/토크나이저/설정까지 포함한13개 파일 SHA도 기록했다.

```sh
HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 .cache/mlx-training-venv/bin/mlx_lm.lora --model .models/training-qwen3-0.6b --train --data .cache/extraction-training-v4 --iters 1200 --num-layers 4 --batch-size 1 --learning-rate 0.00001 --val-batches 4 --steps-per-report 20 --steps-per-eval 100 --save-every 100 --max-seq-length 2048 --mask-prompt --seed 0 --adapter-path .cache/extraction-lora-v4-1200
```

감독 세션75024가 실행 중이며 초기 실제 검증손실0.595를 확인했다. reports/training-v4-1200-run.json 및 .cache/extraction-lora-v4-1200.log가 상태와 로그다. 감독 프로세스는 학습 종료 후 입력 파일 해시/종료코드를 기록한다. 기존 어댑터/모델/보고서를 덮어쓰지 않았으며 사용자의 카드 내역을 사용하지 않았다. 학습 손실·정확도 개선이나1200회 완료는 아직 확인되지 않았다. 종료 후 가중치 유한성·병합/변환·기존42개 회귀·같은240개 시험 비교가 필요하다.

기존200회 모델의 전체240개 평가63805도 계속 실행 중이다. 이 두 실행의 결과 경로·모델을 혼동하거나 관측 시간 초과로 재시작하지 않는다. 학습과 추론이 병행되므로 지연/메모리를 휴대폰 성능 수치로 해석하지 않는다. 최종 평가가 아닌 일부 사례 분석에서는 가맹점·분류 불일치가 많았으며, 그 중간 수치를 전체240개 정확도로 보고하지 않았다. 앱 기본 모델과 베타 설치판은 그대로 유지한다.


## 2026-09-12 학습량 비교의 재현성과 기준 모델 구조 확인

1200회 실행의 저장된0000200_adapters.safetensors와 이전200회 완료 adapters.safetensors의 SHA256이876e7ca7dd79d94b477c7f3e9f6ee0e8b85cd8c5d780b629940a7b44a3f82b46으로 정확히 같다. 같은200회까지 학습이 재현됐다는 근거이며1200회 완료나 정확도 개선 근거는 아니다. 진행 중인 최신 adapters 파일 대신 변경되지 않는200회 체크포인트를 읽었다.

전체240개 비교 전에 원본 변환 기준선 .models/extraction-training-base-q8.gguf의804753248바이트와 v4-200 후보639447008바이트 차이를 조사했다. 번들 gguf.GGUFReader로 기준선311텐서(Q8_0 198/F32 113), 후보310텐서(Q8_0 197/F32 113)를 확인했다. 기준선의 별도 output.weight와 token_embd.weight는1024×151936 모양과 Q8_0이며 바이트 SHA가 모두98a8baa5023c260fb83a5e4897e17cfbd89f20ba0f27ce356d61ee9dc517f690으로 동일하다. 후보와 배포 기본0.6B에는 별도 output.weight가 없고310텐서다. 별도 출력 텐서 중복이 파일 크기 차이를 설명하며 파일 크기만으로 다른 규모 모델이라고 판단하지 않는다. 이 검사는 토크나이저·모든 텐서의 배포 모델 동등성이나 정확도 검증을 대신하지 않는다. 기존 변환 기준선은 보존하고 SPEELY_EVAL_MODEL로 명시해 같은 시험240개에 비교한다.

현재 전체시험63805/학습75024는 핸들이 살아 있고 각각219번째/260회까지 로그를 관측했다. 실행 소스/자료/모델을 변경하거나 재시작하지 않았다. 최종 종료·점수 검증·기준선 추론과 추가 학습 결과 비교가 남아 있다.


## 2026-09-12 v4-200 전체240개 평가 완료: 정확도 실패

같은 실행63805가240개를 모두 처리하고 종료1했다. 보고서는 status=completed/changed=[]이며 실행 오류 종료가 아니라 품질 조건 실패다. verify-training-corpus.ts를 실제 완료 보고서에 실행해 종료0/status=verified로8파일의 현재 해시와 모든 사례 점수를 독립 대조했다. qualityPassed=false를 유지한다.

| 항목 | 결과 |
| --- | --- |
| 전체 필드·근거·거래 개수 정답 |81/240 (33.75%)|
| 거래가 없어야 하는 입력 정답 |9/48|
| 거래가 없어야 하는 입력에서 거래 생성 |36/48|
| 형식 또는 실행 오류 |4건: 음성3/양성1|
| 파싱된 출력에서 거래 누락 사례 |0건|
| 가맹점/카테고리/카드사 불일치 사례 |82/61/5건|

오류4건은 거래 추가·누락 수치에 넣지 않는다. 필드별 불일치는 중복 집계될 수 있고 근거 오류까지 포함한 전체 실패 수와 다르다. 별도 사례 집계로 잘못 추가한36건이 모두 음성 입력에 해당함을 확인했다. reports/training-v4-corpus-verification.json의 보고서 SHA는e6d7137c8efca56d3d4f63e042b3344326906b8a54ea7ee605b8be5638ab664e이다. 이 후보는 미채택이며낮은 학습/검증 손실이 실사용 추출 정확도를 보장하지 않는다는 실제 실패 근거다. 동일 형식 계열 합성자료 평가로서 실제 카드사·모바일 지원률로 확대하지 않는다.

원본 변환 기준선의 같은240개 비교를 별도 세션91932로 시작했다. 실행 전 결과 경로 부재를 확인해 기존 보고서를 덮어쓰지 않았고 실제 핸들이 살아 있음을 확인했다.

```sh
SPEELY_EVAL_MODEL=.models/extraction-training-base-q8.gguf SPEELY_EVAL_REPORT=reports/training-v4-base-corpus-eval.json npx tsx experiments/training/eval-training-corpus.ts
npx tsx experiments/training/verify-training-corpus.ts reports/training-v4-base-corpus-eval.json reports/training-v4-base-corpus-verification.json
```

두 번째 명령은 기준선 실행 완료 후 수행한다. 로그는 .cache/training-v4-base-corpus-eval.log다. 새1200회 학습75024는380회까지 로그를 관측했고 계속 진행 중이다. 두 실행의 최종 결과·비교와 모바일 검증은 남아 있다. 기본 모델·사용자 앱·원장은 바꾸지 않았다.


## 2026-09-12 v4 빈 생각 접두어와 납부 거래 오인 진단

학습 ChatDataset/원본 chat_template를 읽어 정답 JSON 앞 빈 think 구간과 평가의 QwenChatWrapper 기본/명시적 discourage 설정 차이를 재확인했다. 기존v2 날짜1건에서 실패한 설정이므로 해결책이라고 가정하지 않았다. 이번에는v4-200의 기존 실패 사례 holdout-settlement 하나에서만 기존 평가 옵션으로 실제 진단했다.

```sh
SPEELY_EVAL_MODEL=.models/extraction-lora-v4-200-q8.gguf SPEELY_EVAL_SUITE=all SPEELY_EVAL_DISCOURAGE_THOUGHTS=1 SPEELY_EVAL_CASE=holdout-settlement SPEELY_EVAL_REPORT=reports/training-v4-discourage-settlement.json npx tsx experiments/extraction/eval-local.ts
```

첫81101은 suite 미지정으로 대상0/No evaluation cases selected 종료1했다. 해당 보고서를 training-v4-discourage-settlement-selection-failure.json에 보존했고, suite=all을 명시한15876은 실제1건/31,412ms/0점/종료1로 완료했다. 카드 이용대금 납부를 가맹점 ‘이용대금’의 환불로 해석하며 원문에 없는00:00 시간을 생성했다. 기존 자동 래퍼에서도 실패했던 사례이고 접두어 설정만으로 해결되지 않아 미채택이다. 로그는 .cache/training-v4-discourage-settlement.log 및 -recheck.log다.

모델·선택 소스의 현재 SHA/불변·프롬프트·선택 문법·생성 설정을 이전20개 회귀와 대조했다. 처음 독립 비교는 전체 fixturesSha256까지 같다고 요구해 실패했다. 이번1개와 이전20개는 선택 집합이 달라 그 해시가 다른 것이 맞으므로 같은 fixture 소스 SHA와 해당 사례 ID/선택 문법으로 비교 범위를 고쳤다. 결과 reports/training-v4-discourage-settlement-verification.json, 보고서SHA a03e6940472d9c22dc0cc0516dd63f3517c4fc18faaac46016a78bce22c61cf6이다. 제품 소스·학습 자료·평가 소스를 수정하지 않았다. 기본 모델 전체 평가91932와1200회 학습75024는 계속 실행 중이며 다른 오류 원인이나 전체 정확도 개선은 검증되지 않았다.


## 2026-09-12 추가1200회 학습의 Metal 실행 실패

감독75024가 status=failed/종료1/changedSources=[]로 실제 종료했다. 로그는660회까지 진행한 뒤 mx.eval에서 `[METAL] Command buffer execution failed: Internal Error (0000000e:Internal Error).`를 기록한다. 완료된1200회 모델은 없고 마지막 명시적 저장점은600회다. reports/training-v4-1200-run.json과 .cache/extraction-lora-v4-1200 및 로그를 보존한다. 원인은 이 오류만으로 메모리 부족이나 특정 병렬 작업이라고 단정하지 않는다.

학습 전 기준선240개 평가91932는 계속 살아 있고 유지한다. iOS 화면 시험을 완료해 전용 시뮬레이터를 종료했다. 다음 학습은 기준선 종료 후 병렬 GPU 작업을 줄인 조건에서 계획해야 한다. 어댑터만 불러오면 optimizer/자료 순회 위치까지 복원됐다고 할 수 없으므로600회 저장점부터 재개한 결과를 동일1200회 실행으로 부르지 않는다. 저장점 유한성 확인과 새 실행 방식 결정·완료·평가는 남아 있다. 제품 모델은 변경하지 않았다.


## 2026-09-12 600회 저장점 확인과 순차 재학습 준비

95855 종료0으로600회 저장점56텐서의 유한성과28개LoRA B의 비영 값을 NumPy에서 확인했다. 원본13파일 SHA도 실패 실행과 일치한다. reports/training-v4-600-checkpoint-verification.json, 저장점SHA35a07666ea95d80d0ae76a588c8fe699349d4ceb80b6591c68f2795f7c8e8485. 이 검사는 모델 정확도나1200회 완료를 의미하지 않는다. 설치된 mlx_lm의 resume_adapter_file은 가중치만 읽고 optimizer는 새로 생성하며 저장도 trainable_parameters뿐임을 소스에서 확인했다.

같은 비교 조건의 fresh1200회 재시도를 별도 경로로 준비했다. experiments/training/retry-training-after-baseline.py는 명시한 현재 기준선 PID/시작시각/명령이 사라질 때까지 기다리고, 해당 기준선 completed/입력불변과 독립240개 점수 검증이 끝난 뒤 학습한다. 품질 실패와 보고서 무결성 실패를 구분하며 품질 실패만으로 재학습을 막지는 않는다. 학습 전후13파일 SHA를 대조하고 이전 실패 명령과 출력 경로 외 인자가 같아야 한다. 기존 재시도 보고서/어댑터 경로가 있으면 덮어쓰기를 거절한다.

현재 감독84764는 실제 waiting-for-baseline 상태다. 기준선91932/PID90364가 살아 있고 새 학습은 아직 시작하지 않았다. reports/training-v4-1200-retry-run.json과 .cache/training-v4-1200-retry-supervisor.log를 추적한다. 재학습 로그는 .cache/extraction-lora-v4-1200-retry.log, 어댑터는 .cache/extraction-lora-v4-1200-retry다. 이 감독 실행을 중복 시작하지 않는다. 기준선 종료 후 검증 로그는 .cache/training-v4-base-corpus-verify.log에 남긴다.

```sh
python3 experiments/training/retry-training-after-baseline.py --baseline-pid <현재_기준선_평가_PID>
```

구문 검사, 존재하지 않는PID 거절(종료1), 실제 대기 상태/핸들 확인, 중복 실행 거절(종료1)을 검증했다. 잘못된PID와 중복 로그는 .cache/training-retry-invalid-pid.log 및 training-retry-duplicate-guard.log다. 기준선 종료 후 전환과 재학습 완료는 아직 실제 검증되지 않았으며 결과가 나오기 전 성공으로 간주하지 않는다.


## 2026-09-12 기준 모델 전체 비교 완료와 순차 학습 시작

기준선91932는240건을 모두 실행하고 품질 실패로 종료1했다. 감독84764가 독립 verify-training-corpus.ts를 실행해 보고서 무결성과 점수를 검증한 뒤 새1200회 학습으로 전환했다. 실제 로그에 Loading datasets, Training, iters:1200 및 초기 검증 손실 계산을 확인했다. 학습 완료나 정확도 개선은 아직 입증되지 않았다.

| 같은 합성240건 | 학습 전 기준선 | v4 200회 학습 |
| --- | ---: | ---: |
| 전체 필드·근거·건수 통과 | 25/240 (10.42%) | 81/240 (33.75%) |
| 비거래 입력 올바르게 제외 | 11/48 | 9/48 |
| 기대보다 많은 거래 생성 사례 | 33 | 36 |
| 파싱/실행 오류 사례 | 6 | 4 |

reports/training-v4-base-comparison.json에서 두 독립 검증 보고서의 원본 SHA, 공통7파일의 현재 SHA, 생성 설정과240개 사례 ID를 대조했다. 개선60건/퇴보4건이다. 기준선 보고서 SHA307756074f4ce3b9e417ab796dc2fcf1b5323ecea909e0002e618a4ee1dfa39e. 두 모델 모두 품질 불합격이며 앱 모델은 교체하지 않았다. 기본 설치 모델과 이번 학습 원본 변환 기준선의 파일 차이는 앞의 GGUF 중복 출력 텐서 조사 범위를 따른다. 공유된 합성 서식 계열의 데스크톱 비교이므로 실제 카드사·모바일 정확도로 확대하지 않는다. 오류 사례는 실제 추가 거래나 누락으로 단정하지 않는다.

재학습은 reports/training-v4-1200-retry-run.json의 training 상태와 실제84764 핸들로 추적하며, 기존 실패 실행이나600회 저장점을 덮어쓰지 않았다. 다음은 동일 실행의 종료·13개 입력 불변·텐서 유한성 확인, 변환 후 기존 회귀와240건 재평가다.


## 2026-09-12 순차1200회 학습 완료·Q8 변환·전체 평가 시작

동일 감독84764가 종료0/status=training-completed로 완료했다. 마지막1200회 Train loss0.015, Val loss0.004, Trained Tokens129163, Peak mem2.765GB다. 앞선 Metal 실패 실행과 구분한 fresh 재학습이며, 손실은 실제 추출 정확도 통과를 뜻하지 않는다.

reports/training-v4-1200-retry-verification.json에서 완료 상태/종료0, 입력13파일 현재SHA, 가중치56텐서 유한성,28개LoRA B의 비영 값, final과0001200 저장점의 바이트 일치를 확인했다(실행835e0a 종료0). 어댑터 SHA b1f1b8248e432e97cd3626dfb2da3639cd62055e57c9d1df79f00e0c78ab71e0이다. 실패한 기존1200회 경로·이전 모델은 보존했다.

mlx_lm.fuse1392 종료0, convert_hf_to_gguf.py55405 종료0으로 .models/extraction-lora-v4-1200-retry-q8.gguf를 만들었다.639447008바이트, SHA46af2129f2419b0e4d2cf29af9e7fd5135beff71a4ec0a390a9daebbb37176e7,310텐서. 로그 .cache/training-v4-1200-retry-fuse.log 및 -convert.log. 변환 결과의 실제 실행/정확도는 다음 평가 대상이다.

```sh
SPEELY_EVAL_MODEL=.models/extraction-lora-v4-1200-retry-q8.gguf SPEELY_EVAL_REPORT=reports/training-v4-1200-retry-corpus-eval.json npx tsx experiments/training/eval-training-corpus.ts
```

전체240개 합성 평가12694를 시작했다. 로그 .cache/training-v4-1200-retry-corpus-eval.log와 위 보고서를 추적한다. 동일7개 평가 입력과 새 모델 해시를 고정하며 평가 중 수정하지 않는다. 완료 후 verify-training-corpus.ts로 점수/입력 불변을 독립 확인하고 기준선25/240·v4-200의81/240과 비교한다. 기존42개 회귀 및 모바일 검증도 남아 있다. 새 모델은 앱에 적용하지 않았으며 실제 카드사 지원이나MVP 완료로 표시하지 않는다.
### fresh1200회 완료 후 사례별 비교

`reports/training-v4-1200-retry-comparison.json`은 세 완료 보고서의 동일240개 ID, 공통7개 입력 파일의 현재 SHA, 생성 설정을 대조한 결과다. 정답 수는 기준선25 → 200회81 → fresh1200회131이다. fresh1200회는 기준선 대비107건 개선/1건 퇴보, 200회 대비51건 개선/1건 퇴보다. 전체 정확도 향상을 실제 카드사 지원 완료로 해석하지 않는다.

비거래 유형별 정답 수(각6건, 기준선/200회/1200회)는 광고0/0/0, 청구 예정6/6/6, 납부 완료0/0/0, 자동이체0/0/0, 계좌 이체0/0/0, 인증번호0/0/1, 삽입 지시0/0/0, 결제 실패5/3/5다. 청구 예정에서 빈 배열을 실제 출력하므로 빈 배열 자체가 문법으로 차단됐다는 설명은 이 증거와 맞지 않는다. 총 정답 증가에도 여러 비거래 유형의 실패가 유지돼 같은 조건의 학습 횟수 증가만으로 해결됐다고 볼 수 없다.

실제 실패 출력에서 가맹점 일부만 복사하거나 원문에 없는 영문 명칭으로 바꾸는 사례를 확인했다. 가맹점 필드 불일치70건은 출력에 대한 별도 근거 검증과 함께 검토해야 한다. 원문에 있는 짧은 단어만 복사한 경우에도 근거 포함 검사를 통과할 수 있어 해당 검사는 정확한 상호 복사의 충분조건이 아니다. 제품 기본 모델은 교체하지 않는다.

추가 기존 회귀42건(names6/dates6/all20/categories10)을 실행87020에서 순차 시작했다. 로그는 `.cache/training-v4-1200-retry-regression.log`, 각 실행 로그는 같은 접두어의 names/dates/all/categories.log, 집계는 `reports/training-v4-1200-retry-regression-summary.json`이다. 실행 명령은 `SPEELY_EVAL_MODEL=.models/extraction-lora-v4-1200-retry-q8.gguf SPEELY_EVAL_SUITE=<suite> SPEELY_EVAL_REPORT=reports/training-v4-1200-retry-<suite>.json npx tsx experiments/extraction/eval-local.ts`이며 categories만 `experiments/training/eval-training-categories.ts`를 사용한다. 이 문단 작성 시 실행 중이며 최종 결과·독립 검증은 아직 남아 있다.
### 2026-09-20 중단된 회귀 실행 복구와 완료32건 독립 검증

87020 핸들이 사라졌고 OS 프로세스에도 평가 실행이 없음을 확인했다. 원래 감독 보고서는 running 상태로 남았지만 names/dates/all은 완료됐고 categories는2개 결과만 남았다. 이를42건 완료로 취급하거나 기존 증거를 덮어쓰지 않았다. 미완료 categories만 새 `reports/training-v4-1200-retry-categories-resumed.json`/`.cache/training-v4-1200-retry-categories-resumed.log`로 재실행94023을 시작했다. 명령은 기존 categories 평가와 같고 보고서 경로만 다르다.

완료된32건은26740 종료0으로 원본 fixture와 parseExtraction/validateEvidence를 사용해 건별 판정·근거 오류·집계를 재계산했다. 모델/선택 소스의 현재 SHA, 실행 중 불변, 이전200회 모델과 프롬프트·문법·사례·생성 설정 일치도 확인했다. 결과는 `reports/training-v4-1200-retry-completed32-verification.json`이다. 이름4/6(이전3/6), 날짜0/6(이전2/6), 일반17/20(이전17/20)이다. 날짜 시험은 상호를 `小小식당`으로 바꾸는 오류와 날짜 형식 오류가 있어 날짜 값만의 정확도와 동일하지 않다. 일반 시험의 holdout-settlement는120초 제한 시간 초과로 실패했다. 추출32건은 카테고리 정답을 요구하지 않으므로 분류 정확도로 보고하지 않는다.

재현용 임시 검증 명령은 `npx tsx .cache/verify-retry-completed32.ts`이며 해당 스크립트와 생성 보고서는 로컬 검증 자료다. 실제 카드사·네이티브 정확도와 제품 완료는 여전히 미검증이다. 현재 ADB에 연결된 기기가 없어 S24 XLS 추가 재현은 수행하지 않았다.
### 2026-09-20 회귀42건 검증 완료

분류 재실행94023은10건 완료/종료1이다. 카테고리만10/10, 전체 필드·근거까지5/10(이전200회 모델은 각각8/10,2/10)이다. 완료된 세 추출 보고서와 새 분류 보고서를 함께 독립 재계산한86560은 종료0이며 `reports/training-v4-1200-retry-regression-verification.json`에 결과를 남겼다. 분류 보고서 SHA는 `d644dafe713cba88d65be9daf92b54d1401e31685279adbbe6b4c6eb9ba3aaf9`이다. 네 시험 모두 품질 기준을 충족하지 못했고 기본 모델은 유지한다. 이전 감독의 running 기록과 미완료 분류2건은 중단 증거로 보존한다.

학습과 추론 접두어 차이를 좁히기 위해 같은 모델·사례에 기존 `SPEELY_EVAL_DISCOURAGE_THOUGHTS=1`만 적용했다. 날짜 ISO 사례78366은 종료1/0/1로, 여전히 상호를 `小小식당`으로 출력했다. `reports/training-v4-1200-retry-discourage-date-iso.json`과 동명 .cache 로그에 보존했다. 납부 안내 사례는 같은 옵션과 `SPEELY_EVAL_SUITE=all SPEELY_EVAL_CASE=holdout-settlement`로 실행48338을 시작했다. 출력은 `reports/training-v4-1200-retry-discourage-settlement.json`이다. 이 문단 작성 시 납부 사례는 실행 중이며, 단일 사례 진단을 전체 품질 개선으로 확대하지 않는다.
납부 사례48338은 이후 종료0/1/1,886ms로 완료됐고 빈 transactions 배열을 반환했다. 같은 모델/현재 소스 SHA·프롬프트·문법·생성 설정과 사례 ID를 대조했다. 기존 일반 시험에서 시간 초과한 사례가 통과했으므로 접두어 옵션의 영향을20개 전체 일반 시험으로 확대 확인한다. `SPEELY_EVAL_DISCOURAGE_THOUGHTS=1 SPEELY_EVAL_SUITE=all`로 새 `reports/training-v4-1200-retry-discourage-all.json` 평가를 시작했다. 제품 설정에는 아직 적용하지 않았다.
### 2026-09-20 접두어 옵션 일반20건 검증과 전체240건 비교

25531은 종료1로20건 중19건 통과했다. 이전 기본 설정17/20에서 실패한 청구·납부 사례가 통과했고 holdout-cafe의 상호 앞 공백은 남았다. 독립 검증70545는 종료0으로 원본 사례 기준 점수·근거 오류를 재계산하고 현재 모델/소스 SHA 및 이전 평가와 공통 생성 조건을 대조했다. 보고서 `reports/training-v4-1200-retry-discourage-all.json` SHA는38c57047de920f2e893ac85faefd0c91aa68de0bbf9ae7e55c6596a197874d87이며 검증 보고서는동명 -verification.json이다.

eval-training-corpus.ts에 기존 eval-local과 같은 `SPEELY_EVAL_DISCOURAGE_THOUGHTS=1` 선택 옵션과 보고 필드를 추가했다. 옵션이 없으면 기존 동작을 유지한다. 타입 검사는 종료0(.cache/corpus-thought-prefix-typecheck.log)이다. 같은 모델·동결240개 입력에 옵션을 켠 `reports/training-v4-1200-retry-discourage-corpus.json` 평가를 시작했다. 로그는 .cache/training-v4-1200-retry-discourage-corpus.log. 비교 시 평가 스크립트 해시는 이 명시적 변경으로 다르며 기존 보고서의 해시를 수정하지 않는다. 완료 후 현재 입력 불변·독립 점수 검증을 수행해야 한다. 앱 기본 모델과 실제 기기 추론 설정은 변경하지 않았다.
### 2026-09-20 Android 실제 채팅 포맷 대조

NativeChatFormatTest를 추가해 실제 JNI getFormattedChat에 합성 system/user 메시지를 넣고 생성 직전 접두어를 확인했다. 사용자 기기는 건드리지 않고 새로 준비한 전용 Speely_Test_API34에서 수행했다. 테스트 APK 빌드86738 종료0(.cache/native-chat-format-build.log), 설치·기기 모델 SHA 검사16874 종료0, instrumentation44235 종료0/33.185초/OK (1 test)이다. 모델은 기본639446688바이트/SHA9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031이며 모델 복사 경로를 사용한 시험이므로 다운로드 검증은 아니다.

실제 포맷은 `<|im_start|>assistant\n`에서 끝나며 뒤에 빈 생각 구간이 없다. 결과와 앱/테스트 APK·소스 SHA는 reports/android-native-chat-format.json, 원본 instrumentation 출력은 .cache/native-chat-format-instrumentation.log에 있다. 이로써 Android의 기존 getFormattedChat 경로가 명시적 `<think>\n\n</think>\n\n` 접두어를 붙이지 않는 것을 확인했다. 학습 후보의 데스크톱 비교가 끝난 후 네이티브 추론 자체를 비교해야 하며, 포맷 차이만으로 정확도 개선을 주장하지 않는다. iOS 실제 포맷은 이 시험 범위가 아니다. 시험 후 전용 에뮬레이터를 종료했고 S24 미리보기는 변경하지 않았다.

재현은 전용 에뮬레이터에 앱/테스트 APK와 해시 확인된 기본 모델을 준비한 뒤 `adb -s emulator-5556 shell am instrument -w -r -e speelyCaptureTest synthetic -e class app.speely.diary.NativeChatFormatTest app.speely.diary.test/androidx.test.runner.AndroidJUnitRunner`로 실행한다. 결과 파일은 앱 cache/native-chat-format.json이다.

### 2026-09-20 빈 생각 구간 接두어 전체240건 평가 완료

79752는240건을 끝내고 품질 실패로 종료1했다. `npx tsx experiments/training/verify-training-corpus.ts reports/training-v4-1200-retry-discourage-corpus.json reports/training-v4-1200-retry-discourage-corpus-verification.json`의90785는 종료0으로 원본 입력/모델/평가 코드8개 지문과 개별 점수/집계를 독립 검증했다. 보고서SHA1394a3ef463c6be79316178ec3a373d88277eaadb9f75f95008f420f9ea0375a이다.

전체 정답148/240, 비거래48/48, 실제 거래100/192이다. 잘못 생성한 거래 사례0, 누락38, 파싱/실행 오류0이다. 필드 불일치는 merchant90/issuer39이며 이 수치에는 거래 자체가 누락된38건도 포함된다. 따라서 모두 상호 오인식90건으로 해석하지 않는다. 금액/통화/날짜/시간/종류/할부/분류 불일치38건도 같은 누락에 따른 것이다.

`npx tsx experiments/training/compare-training-thought-prefix.ts`28255 종료0으로 기존 기본 wrapper 평가와 비교했다. 두 독립 검증 보고서SHA, 전체240개ID, 생성 설정, 모델을 포함한 공통7입력 해시를 확인했고 의도적으로 다른 eval-training-corpus.ts 해시를 별도로 표시했다. 전체131→148, 비거래12→48로 좋아졌지만 실제 거래119→100으로 나빠졌다. 개선42건/퇴보25건이며 실제 거래만 보면 개선6건/퇴보25건이다. 비교 원본은 reports/training-v4-thought-prefix-comparison.json이다.

앞선20건 개발 예제19/20만으로 교체하지 않은 판단을 유지한다. 현재 접두어는 거짓 거래 생성을 억제했지만 실제 거래 누락을 늘렸으므로 기본 모델이나 앱 네이티브 접두어를 바꾸지 않았다. 이것은 공유 학습 형식의 합성 자료이며 실제 카드사·기기 지원 증거가 아니다. 다음 정확도 개선에서는 실제 거래 누락과 원문 상호 보존을 함께 다뤄야 하고, 별도 카드사/기기 샘플의 최종 검증은 여전히 필요하다.

### 2026-09-20 원어 상호 복사 지시의 대조 실험

이전 빈 생각 접두어240건 결과의 누락38건은 purchase30/refund8이며 합성9개 카드사 모두에 분포했다. 특정 카드사 하나의 형식으로만 설명할 수 없어 고정 카드사 파서로 대응하지 않는다. 기본 프롬프트의 'Copy merchant and issuer names in Korean.'이 혼합 언어 상호에 모호할 가능성을 시험했다. extraction-verbatim-candidate.txt는 해당 문장을 원문 언어·내부 공백·문장부호·지점 번호를 그대로 복사하고 번역/축약하지 말라는 지시로 교체한 평가 전용 후보다. 제품 프롬프트/기본 모델은 변경하지 않았다.

동일 v4-1200-retry Q8 모델/빈 생각 접두어/온도0/문법/합성 names6개로 대조했다.96019(control) 종료1/4/6,12239(candidate) 종료1/5/6이다.59032의 verify-verbatim-prompt-pair.ts는 소스/모델/프롬프트 지문, 공통 생성 설정, 각 결과와 근거를 재계산해 종료0이었다. 기존 prepareExtractionReview의 공백 정리를 적용한 이름·금액·날짜·종류/근거 기준으로는5/6→6/6이며 분류 정확도 점수가 아니다. 출력 변화는 name-1과 name-4에서 관측했다. reports/training-v4-verbatim-pair-verification.json에 원본 보고서 SHA와 범위를 기록했다.

재현: SPEELY_EVAL_MODEL=.models/extraction-lora-v4-1200-retry-q8.gguf SPEELY_EVAL_SUITE=names SPEELY_EVAL_DISCOURAGE_THOUGHTS=1 SPEELY_EVAL_REPORT=reports/training-v4-verbatim-control-names.json npx tsx experiments/extraction/eval-local.ts. 후보에는 SPEELY_EVAL_PROMPT=experiments/corpus/prompts/extraction-verbatim-candidate.txt를 추가하고 보고서를 training-v4-verbatim-candidate-names.json으로 바꾼다. 대조 검증은 npx tsx experiments/training/verify-verbatim-prompt-pair.ts.

이6개는 이미 개발에 사용한 합성 진단 사례이므로 최종 holdout/실제 지원 증거로 보지 않는다. eval-training-corpus.ts에 기존 eval-local과 같은 선택적 prompt 경로와 파일/내용 지문 기록을 추가하고 verify-training-corpus.ts도 이를 검증하도록 확장했다. 타입 검사는 통과했다. 전체240건64910을 다음 명령으로 시작했고 핸들 확인 시 실행 중이다: SPEELY_EVAL_MODEL=.models/extraction-lora-v4-1200-retry-q8.gguf SPEELY_EVAL_DISCOURAGE_THOUGHTS=1 SPEELY_EVAL_PROMPT=experiments/corpus/prompts/extraction-verbatim-candidate.txt SPEELY_EVAL_REPORT=reports/training-v4-verbatim-corpus.json npx tsx experiments/training/eval-training-corpus.ts. 로그는 .cache/training-v4-verbatim-corpus.log다. 완료 후 전체 점수·비거래 오생성·실거래 누락을 독립 재계산해야 한다. 과거 보고서의 evaluator SHA는 이번 변경과 다르므로 이를 수정하거나 동일 코드에서 실행됐다고 주장하지 않는다.

전체 verbatim 후보 평가 종료 후 비교 절차:

```sh
npx tsx experiments/training/verify-training-corpus.ts reports/training-v4-verbatim-corpus.json reports/training-v4-verbatim-corpus-verification.json
npx tsx experiments/training/compare-training-verbatim-prompt.ts
```

비교 도구는 기존148/240 보고서의 당시 독립 검증 SHA와 새 보고서 검증 SHA를 확인한다. 평가 스크립트의 후보 프롬프트 로딩 변경을 명시하며 새로운 대조군 재실행으로 간주하지 않는다. 두 평가가 완료되기 전에는 비교를 거절한다.2026-09-20 실행 중 보고서 거절 및 타입 검사만 확인했으며, 전체 후보 성공 경로는 완료 후 검증해야 한다.

### 2026-09-20 verbatim 전체 평가 결과: 채택하지 않음

64910은240건을 모두 처리한 뒤 품질 기준 미달로 종료1이었다. 실행 오류가 아니라139/240 결과이며, 독립 `verify-training-corpus.ts`는 종료0으로9개 입력 지문·사례별 채점·집계를 재확인했다. `compare-training-verbatim-prompt.ts`의 완료 보고서 성공 경로도 종료0으로 확인했다.

| 지표 | 기존 학습 모델 + discourage thoughts | 같은 모델 + verbatim 후보 |
| --- | ---: | ---: |
| 전체 정답 | 148/240 | 139/240 |
| 거래 포함 사례 정답 | 100/192 | 91/192 |
| 비거래 정답 | 48/48 | 48/48 |
| 잘못 추가한 거래 사례 | 0 | 0 |
| 거래 누락 사례 | 38 | 61 |
| 파싱/실행 오류 사례 | 0 | 0 |

전후10건 향상/19건 퇴행이다. 이름6개 개발 사례에서 좋아진 결과가 전체 성능 향상으로 이어지지 않았다. 거래 누락이23건 늘었으므로 새 프롬프트를 앱 기본값으로 채택하지 않는다. 입력에서 복사한 이름의 충실성 개선만으로 거래 검출 문제를 해결할 수 없다는 진단이다. 이 비교는 동일 합성 개발 계열/가중치/문법/생성 설정의 결과이며, 스크립트의 프롬프트 로딩 변경을 명시했고 새 대조 실행 또는 실제 카드사 holdout 검증은 아니다.

근거: `reports/training-v4-verbatim-corpus.json`, `reports/training-v4-verbatim-corpus-verification.json`, `reports/training-v4-verbatim-comparison.json`. 기존 학습 후보와 앱 기본 모델 자체도 별개이므로148/240을 앱의 현재 추출 정확도로 표시하지 않는다. 기본 모델·프롬프트·네이티브 채팅 접두사는 변경하지 않았다. 완성도 향상을 위해서는 거래 누락과 가맹점 복사 실패를 함께 다루는 추가 모델 비교/개선 및 실제 카드사 샘플 검증이 남는다.

### 2026-09-20 입력 형식별 누락 진단

완료 보고서와 독립 검증 SHA를 재확인하고 v4 생성기의 알려진6개 배치로192개 거래 사례를 나눴다. 기존 discourage 후보의 누락은 한 줄0/30·가맹점 선두0/36·카드사 단독 첫 줄7/29·승인 단독 첫 줄4/33·세 줄10/35·명시적 라벨17/29였다. verbatim에서는 각각1/30·0/36·10/29·11/33·14/35·25/29로 늘었다. 이는 합성 생성기 배치의 사후 진단이며 실제 카드사별 파서나 지원 근거가 아니다.

`experiments/extraction/eval-extraction-layout.ts`를 추가했다. 고정된 v4 valid 분할에서 각 배치 첫2개 거래(12개), 순환하는 비거래8개를 결과를 보기 전에 선택해20개를 고정한다. 같은 학습 후보/기본 프롬프트/빈 생각 접두어/문법/생성 설정으로 원문과 줄바꿈만 공백으로 바꾼 입력을 각각 실행한다. 정답과 근거 검사는 원래 원문을 기준으로 한다. 원문 형식에 따른 거래 인식 문제를 구분하는 개발 진단이며 여러 거래가 있는 실제 입력의 개행을 제거해도 된다는 근거가 아니다. 앱 입력은 변경하지 않는다.

타입 검사 통과 후 `npx tsx experiments/extraction/eval-extraction-layout.ts`(28361)를 시작했다. `.cache/extraction-layout-diagnostic.log`, `reports/extraction-layout-diagnostic.json`에20개 선택 ID/8개 입력 지문/모든 전후 출력과 오류를 기록한다. 시작 시 보고서는running이었으며 완료 점수와 독립 검증은 아직 남아 있다. 실행 완료(exit0)와 품질 통과는 다른 개념이며, 이 스크립트 자체는 성공 점수의 임계값을 정하지 않는다.

### 2026-09-20 형식 진단 완료: 제한된 개선, 앱 미적용

28361은20개×2 추론을 완료하고 종료0이었다. `npx tsx experiments/extraction/verify-extraction-layout.ts`는8개 입력 지문/선택20개·결과40개/변환 입력 SHA/원본 근거/9개 필드 채점을 재계산해 종료0이었다. 원문13/20(거래5/12+비거래8/8), 한 줄16/20(거래8/12+비거래8/8), 누락3→1, 허구 거래0→0, 실행·파싱 오류0→0. valid ID2/7/9가 향상됐고 정답 기준 퇴행은 없었다. 원보고서SHA `ad7c4de6ed47c41d7e4842c035b2c4b28f4df0eaf1a3571988061e1a28437f00`이며 독립 결과는 `reports/extraction-layout-verification.json`이다.

검증 도구의 타입 검사가 통과했고, 완료 전 실행에서는running 보고서를 의도대로 종료1로 거절했다. 실행 완료를 품질 합격으로 해석하지 않는다. 이20개는 학습 과정에서도 사용한 valid 분할의 개발 표본이며 독립 holdout이 아니다. 긍정 결과가 있어도 전체240건 대조와 거래 여러 개/여러 줄 가맹점/표/지시문이 섞인 입력의 별도 회귀 없이는 앱 전처리로 채택하지 않는다. 줄바꿈 제거는 거래 사이의 의미 경계를 없앨 수 있다. 현재 기본 모델·입력 경로는 그대로다.

### 2026-09-20 거래 경계 회귀: 줄바꿈 제거 미채택

단일 거래 진단 개선만으로 전체240건 재평가나 제품 변경을 진행하지 않고, 먼저 새 합성 경계8개를 고정했다(`experiments/extraction/extraction-boundary-cases.ts`). 인접 결제2개, 승인/부분취소, 빈 줄로 구분된 문단, 라벨 거래2개, 여러 줄 가맹점명, 승인+광고, 승인+악성 지시문, TSV2행을 포함한다. 앱의 실제 extractionInputs로 먼저 나눈 각 묶음에서만 개행을 바꾸며, 정답의 카드사·가맹점·금액·날짜·종류·개수와 원문 근거를 검사한다. 카테고리 정확도는 평가하지 않는다.

`npx tsx experiments/extraction/eval-extraction-boundaries.ts`(99415) 종료0:8개×2 변형 추론 완료. `npx tsx experiments/extraction/verify-extraction-boundaries.ts`(12389) 종료0:10개 입력 지문,16개 결과, 묶음별 입력 해시·원문 근거·사실 필드 채점 확인. 원문5/8, 한 줄4/8, 향상0/퇴행1(adjacent-purchases). 해당 사례에서 원문은2건을 읽었으나 한 줄 변환은 첫 거래만 반환했다. 오류 없이 반환됐지만 개수가 잘못된 사례는 원문1개/변환2개다. TSV는 양쪽 모두 빈 섹션으로 전체 가져오기 거절에 해당했고, 이1개씩은 개수 오류와 구분했다. 여러 줄 가맹점은 양쪽 모두 잘못 복사했고 원문 근거 검사도 실패했다.

원보고서SHA `68463472a65a38640367ed12449eccdd5183fe5f24a20cf8fcd415c21973646d`, 보고서는 `reports/extraction-boundary-diagnostic.json`/`extraction-boundary-verification.json`, 로그는 `.cache/extraction-boundary-diagnostic.log`다. 타입 검사 통과. 따라서 개행 제거를 제품 전처리로 채택하지 않으며, 안전성 회귀가 확인된 후보의 전체240건 평가도 시작하지 않는다. 학습 후보의 원래 입력 자체에도 라벨/표/이름 복사 실패가 남아 있다. 실제 카드 원문이나 앱 기본 모델을 사용한 시험으로 확대하지 않는다.

## 2026-09-20 학습 모델의 MLX 직접 생성 진단

v4-1200의 낮은 검증 손실과 실제 생성 실패의 차이를 조사하기 위해, 기존 layout 진단과 같은 합성 valid20개를 병합된 MLX 모델에서 직접 생성했다. 추가 학습과 제품 모델 변경 없이 온도0·최대1400토큰·enable_thinking=false로 실행했다. 입력은 기존 system/user 메시지 그대로이고 모델 토크나이저로 렌더링했다. 기존 비교 대상은 문법 제약이 있는 Q8 GGUF이므로 런타임·양자화·문법 차이가 함께 있으며 변환만의 인과 비교는 아니다.

24957 종료0, 전후 입력 지문 변경0. MLX11/20(거래3/12·비거래8/8), 기존 GGUF13/20(거래5/12·비거래8/8), 양쪽 파싱 오류0이다. 정답 여부가 달라진 것은 valid3/14의 날짜뿐이며, MLX가 원문에 없는 날짜를 만든 반면 GGUF는 연도 제약을 적용했다. 원래 가맹점 복사/거래 누락 실패가 MLX에도 남으므로 이번20개에서는 GGUF 변환만을 원인으로 볼 근거가 없다. 학습 손실을 실제 추출 성공률로 해석하지 않는다.

검증 도구는 현재 모델·토크나이저·자료·기준 보고서·소스 해시, 같은20개 사례 순서와 입력 SHA를 확인하고 양쪽9개 필드·원문 근거·개수를 다시 채점했다. 미완료 보고서는 running 상태에서 거절했고 완료 후39459는 종료0이다. 보고서는 reports/training-mlx-layout-diagnostic.json 및 training-mlx-layout-verification.json, 로그 .cache/training-mlx-layout-diagnostic.log다. 기존 valid 선택을 재사용한 사후 진단이며 새로운 독립 평가·실제 카드사·휴대폰 정확도 근거가 아니다.

```sh
.cache/mlx-training-venv/bin/python experiments/training/eval-training-mlx-layout.py
npx tsx experiments/training/verify-training-mlx-layout.ts
```

평가 스크립트는 기존 결과 덮어쓰기를 거절한다. 원본 결과를 보존한 별도 실행 경로를 준비해야 재실행할 수 있다. 개인 카드 자료와 외부 API를 사용하지 않는다.

### 실제 학습 정답 구간 점검

`audit-training-supervision.py`로 동일 합성 valid20개에 대해 설치된 MLX ChatDataset의 토큰과 학습 마스크를 재현했다. 전 사례에서 실제 생성 접두부가 학습 토큰과 일치했고 정답 토큰이 학습 구간에 포함됐다. 입력 해시 전후 변경0, 완료 보고서의 모든 해시와 토큰 개수 공식을 별도 확인했으며 Python 구문 검사도 통과했다. 결과는 무시되는 `reports/training-supervision-audit.json`에 보관한다.

정답 앞부분을 계속 제공하는 teacher forcing에서는20개 중11개가 다음 토큰 오류0, 나머지9개에서 총12개 토큰 오류가 발생했다. 사례별 평균 손실은0.01313이다. 첫 오류에는 가맹점 이름 시작, JSON 값 형태, 거래 배열 시작이 포함된다. 이 검사는 접두부 불일치나 정답 전체가 마스킹되는 문제를 보여주지 않았다. 소수 토큰의 오류도 자유 생성에서 잘못된 이름·빈 배열로 이어질 수 있으므로 낮은 손실만으로 추출 품질을 판단하지 않는다. 실제 자유 생성 정확도11/20과 구분하며 새 학습이나 제품 모델 교체는 수행하지 않았다.

### 전체28층 LoRA 파일럿 — 단독 재실행 완료, 진단20개 통과

직전 점검에서 정답 구간 누락을 찾지 못했고 자유 생성 오류가 MLX에도 남았다. 다음 실험은 같은 v4 합성 자료·원본0.6B·학습률1e-5·seed0·batch1을 사용하되 학습 대상층을4개에서28개로 확대한다.200단계로 제한하고 메모리 절약을 위한 gradient checkpointing을 켰다. 전체 가중치 학습이 아니라28층에 LoRA를 적용하는 것이며 학습 대상은 약504.6만 파라미터(0.847%)다. 제품 모델 변경은 아니다.

실행10908이 시작됐으며20단계 로그의 최대 메모리는2.816GB였다. 학습 완료·품질 개선은 아직 확인하지 않았다. 로그는 `.cache/extraction-all-layers-pilot.log`, 시작 시 모델/자료/설정 지문은 `reports/extraction-all-layers-pilot-inputs.json`에 있다. 재개 시 먼저 실행 핸들과 프로세스를 확인하고 동일 작업을 중복 실행하지 않는다. 설정과 어댑터를 실행 중 변경하지 않는다.

```sh
HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 .cache/mlx-training-venv/bin/mlx_lm.lora --config experiments/training/extraction-all-layers-pilot.json
```

학습 종료0 및 입력 지문 불변을 확인한 뒤 아래20개 자유 생성 진단을 수행한다. 같은200단계의 기존4층 어댑터도 동일 도구로 별도 보고서에 평가해야 학습량 차이를 줄여 비교할 수 있다. 기존에 분석한 valid20개이므로 독립 최종 평가로 세지 않는다. 문법 제약 없는 MLX 결과와 기존 GGUF 결과는 런타임 차이가 있어 별도로 해석한다.

```sh
.cache/mlx-training-venv/bin/python experiments/training/eval-training-adapter.py --adapter .cache/extraction-lora-v4-all28-200 --output reports/training-all28-200-layout.json
SPEELY_MLX_REPORT=reports/training-all28-200-layout.json SPEELY_MLX_VERIFICATION=reports/training-all28-200-verification.json npx tsx experiments/training/verify-training-mlx-layout.ts
.cache/mlx-training-venv/bin/python experiments/training/eval-training-adapter.py --adapter .cache/extraction-lora-v4-200 --output reports/training-four4-200-layout.json
SPEELY_MLX_REPORT=reports/training-four4-200-layout.json SPEELY_MLX_VERIFICATION=reports/training-four4-200-verification.json npx tsx experiments/training/verify-training-mlx-layout.ts
```

도구 준비 검증: Python 구문 검사·TypeScript 타입 검사 통과. 검증기의 새 출력 경로 옵션으로 기존 MLX 보고서를 다시 채점해11/20 및 GGUF13/20을 재현했다. 새 어댑터 추론 실행은 학습 종료 후 남아 있다. 개인 카드 자료·학습 가중치·시험 보고서는 Git에 포함하지 않는다.

첫 실행10908은80단계 보고 이후 Metal command buffer internal error로 종료1이었다.100단계 체크포인트 이전이라 저장된 가중치는 없다. 기존4층 비교 평가94151과 동시 실행 중이었으며 동시 실행의 인과관계는 미확정이다. 시작 시 모든 입력 SHA가 그대로임을 확인했고 실패 보고서는 `reports/extraction-all-layers-pilot-failure.json`에 보존했다. 완료나 품질 결과로 계산하지 않는다.

94151은 종료0,46030의 별도 해시/필드 검증도 종료0이다. 같은200단계 기존4층 어댑터는20개 중9개 정확(거래2/12, 비거래7/8, 파싱 오류1)이었다. 보고서는 `reports/training-four4-200-layout.json` 및 `training-four4-200-verification.json`이다. 학습과 일부 겹쳐 실행됐으므로 지연/메모리 비교에 사용하지 않는다.

학습과 평가 프로세스 종료를 확인한 뒤19525로 단독 재시작했다. 원래 설정은 유지하고 어댑터 출력만 `.cache/extraction-lora-v4-all28-200-retry`로 분리했다. 로그는 `.cache/extraction-all-layers-pilot-retry.log`이다. 앞으로 이 작업이 끝날 때까지 다른 MLX/Metal 모델 작업을 동시에 시작하지 않는다. 완료 후 위 평가 명령의 어댑터를 retry 경로로 바꿔 실행해야 한다.

```sh
HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 .cache/mlx-training-venv/bin/mlx_lm.lora --config experiments/training/extraction-all-layers-pilot.json --adapter-path .cache/extraction-lora-v4-all28-200-retry
```

단독 재실행19525는200단계까지 종료0, 최종 가중치와200단계 체크포인트 SHA가 일치했다. 시작 시 모델·자료·설정 해시는 모두 그대로다. 최고 메모리2.835GB, 최종 검증 손실0.003(4개 batch)이다. 완료 증거는 reports/extraction-all-layers-pilot-retry-completion.json이다. 손실은 추출 정확도와 구분한다.

실제 MLX 어댑터 생성48800 종료0과 별도 검증87632 종료0에서 진단20/20(거래12/12, 비거래8/8, 파싱 오류0)을 확인했다. 동일200단계 기존4층 어댑터9/20 대비11개 개선·퇴행0이다. 두 실행의 입력 prompt SHA·user SHA·선택 순서·생성 설정이 동일함을 대조했다. 기존4층1200단계 MLX 결과11/20보다도 높다. 학습 층 수와 gradient checkpointing 설정이 다르며 단일 원인의 엄밀한 실험으로 해석하지 않는다.

reports/training-all28-200-layout.json, training-all28-200-verification.json, training-all28-200-comparison.json이 결과다. 이미 분석한 합성 valid20개라 독립 최종 품질이나 실제 카드사 지원 완료를 뜻하지 않는다. 다음 단계는 더 넓은 분리 평가, GGUF 변환 후 회귀와 실제 기기 성능/정확도 검증이며 앱 모델은 아직 바꾸지 않았다. iOS 대기 검증을 마친 뒤 모델 작업을 순차 실행한다.

### 전체28층 후보 GGUF 변환 및240개 평가 시작

19055 종료0으로 `.cache/extraction-lora-v4-all28-200-retry`를 원본0.6B에 병합하고 Q8 GGUF로 변환했다. `.models/extraction-lora-v4-all28-200-q8.gguf`는639447008바이트, SHA256 `175c797f800eba7b78b3b9ad9a707291361cc7c9177d75d0a3504f265ff07e24`,310텐서다. 변환 전에 완료된 학습의 모델·자료·설정·어댑터 SHA를 재확인했다. reports/training-all28-200-conversion.json과 .cache/training-all28-200-{fuse,convert}.log를 보관했다. 기존 앱 모델과 다운로드 설정은 그대로다.

30609로 v4 test240개(비거래48개) 전체 평가를 시작했다. 학습 자료와 정확한 입력은 분리됐지만 같은 생성 형식 계열이라 독립적인 실제 카드사 일반화로 해석하지 않는다. 보고서 reports/training-all28-200-discourage-corpus.json, 로그 .cache/training-all28-200-discourage-corpus.log. 실행 중 상태나 일부 PASS를 전체 성공으로 세지 않는다. 종료 후 `npx tsx experiments/training/verify-training-corpus.ts reports/training-all28-200-discourage-corpus.json reports/training-all28-200-discourage-corpus-verification.json`으로 별도 재채점한다.

이전4층1200단계 후보의148/240 결과와 corpus/grammar/추출 프롬프트/스키마/생성 설정은 같다. 공통7개 입력 해시 중 runner만 달랐다. 이전 runner SHA가 Git dc70d7d 내용과 일치함을 확인했고, 이후 차이는 선택적 프롬프트 파일과 기록 메타데이터 추가다. 이번 override는 null이라 원래 extractionPrompt를 사용한다. 역사적 비교로 표시하며 모델 학습량/층수 차이를 함께 기록한다.

```sh
SPEELY_EVAL_MODEL=.models/extraction-lora-v4-all28-200-q8.gguf SPEELY_EVAL_DISCOURAGE_THOUGHTS=1 SPEELY_EVAL_REPORT=reports/training-all28-200-discourage-corpus.json npx tsx experiments/training/eval-training-corpus.ts
```

## 앱의 표 열 선택·분류 회귀 하네스 준비

추출용 LoRA가 같은 모델의 다른 작업을 손상시키는지 검사하기 위해 `experiments/extraction/eval-local-auxiliary.ts`를 추가했다. 기존 실험용 두 단계 열 선택 프롬프트 대신 `domain/extraction/table-mapping.ts`와 `domain/extraction/table-category.ts`의 실제 앱 프롬프트·문법·출력 토큰 제한(150/40)을 그대로 사용한다. 입력 포맷도 현재 웹 구현과 맞췄다. 실행 엔진은 desktop node-llama-cpp/Qwen thoughts discouraged이므로 네이티브·WASM 검증을 대신하지 않는다.

`experiments/corpus/local-auxiliary.ts`의 새 합성22건은 열8건(원금/청구액 구분, 열 순서, 날짜 없음, 비거래 표, 악성 열 제목 등)과 분류14건(기본10분류, 백화점/결제대행/일반회사 불확실성, 명령 삽입 등)이다. 정확한 출력값과 앱 검증기를 함께 대조하고 모델·소스·fixture 전후 해시를 기록한다. 학습에 넣지 않았지만 소규모 진단이며 실제 카드사 지원 근거는 아니다.

타입 검사와 `npx tsx experiments/extraction/eval-local-auxiliary.ts --validate-fixtures`가 통과했다. 기존 열/분류 계약6개도 통과했다. 이미 존재하는 보고서는 모델 로드 전 EEXIST로 거절하고 원본 바이트를 보존하는 것을 확인했다. 실제 모델 추론은240건 평가30609 종료 후 기본 모델과 후보 모델을 각각 단독 실행해야 한다. 현재 앱 모델은 교체하지 않았다.

재현(출력 경로는 새 경로 사용):
```sh
SPEELY_EVAL_MODEL=.models/hf_Qwen_Qwen3-0.6B.Q8_0.gguf SPEELY_EVAL_REPORT=reports/auxiliary-default.json npx tsx experiments/extraction/eval-local-auxiliary.ts
SPEELY_EVAL_MODEL=.models/extraction-lora-v4-all28-200-q8.gguf SPEELY_EVAL_REPORT=reports/auxiliary-all28-200.json npx tsx experiments/extraction/eval-local-auxiliary.ts
```

독립 재채점은 `npx tsx experiments/extraction/verify-local-auxiliary.ts <평가.json> <새 검증.json>`으로 수행한다.22개 fixture의 순서·정답·출력 스키마·정확도·생성 설정과 모델/소스 해시를 확인한다. 검증 성공과 품질 전체 통과를 구분하며 실패21/22 같은 완료 결과도 정확히 기록됐으면 무결성 검증은 통과할 수 있다. 이 검증기만으로 실제 추론 수행을 증명하지는 않는다.

검증기 자체의 재현 명령은 `npx tsx experiments/extraction/check-local-auxiliary-verifier.ts`다. 모델을 로드하지 않는 임시 가짜 기록으로 정상 기록, 실행 중, 누락 행, 잘못된 통과, 추가 권한 필드, 해시 변조, 오류의 통과 처리, 정직한 품질 실패8개와 기존 결과 덮어쓰기 거절을 확인했다(58572 종료0). 이는 모델 정확도 점수가 아닌 검증기 대조 검사다. 실제22건 결과의 재채점은 실행 완료 후 남아 있다.

## 전체28층200단계 GGUF 시험240건 완료

2026-09-21 실행30609가240건을 끝내고 전체 품질 미달로 종료1했다. 15:29:08Z~16:30:49Z 실행이며 다른 준비 작업이 겹쳤으므로 기기 지연 벤치마크로 쓰지 않는다. 후속 독립 검증은 종료0, 보고서SHA `271775494e6e09ee390055a6192c33915c331b7846f3df75e1d3566983ea4540`, 입력/모델/소스 변경0이었다. reports/training-all28-200-discourage-corpus{,-verification}.json과 .cache/model-sequence-corpus-verification.log가 근거다.

전체222/240(92.5%), 거래174/192, 비거래48/48. 허구 거래 사례0·거래 누락0·파싱 오류0이지만18개 사례가 실패했다. 필드별 불일치는 가맹점15·분류2·날짜2로,203번은 가맹점과 분류가 함께 틀려 합계가19다. 가맹점은 숫자 접미부나 쉼표 앞 부분 누락이 관찰됐다.178번은2024-08-10을2024-08-01로,202번은2023-12-11을2023-12-01로 잘못 출력했으며 두 건 모두 date:mismatch 원문 검증 문제도 기록됐다. 원문 검증·미확정 사용자 확인을 제거할 근거가 아니다.

이전4층1200단계 후보148/240과의 역사적 비교는222/240, 개선75건/퇴행1건(150번 의료→문화)이다. 두 완료 보고서의 독립 검증 SHA,240개ID/비거래 여부,생성 설정,공통7개 입력을 대조했다. 공통 파일 중 runner만 다르며 앞에서 기록한 선택적 프롬프트 로딩/메타데이터 변경이다. 기존148/240은 현재 앱 기본 모델 점수가 아니다. reports/training-all28-200-historical-comparison.json 참조.

앞서 MLX의20건은 valid.jsonl이고 이번240건은 test.jsonl이다. 번호가 같아도 동일 입력이 아니며20/20 대222/240을 런타임만의 동일 조건 비교로 해석하지 않는다. 합성 자료·공유된 형식 계열에 대한 결과이며 실제 카드사나 기기 검증이 아니다. 후속 표 열 선택/분류22건 비교가 실행 중이고 앱 모델은 아직 교체하지 않았다.

## 앱 보조 작업22건 비교 완료 — 기본 모델 유지

2026-09-21 순차 실행이 완료됐다. 기본 Qwen3-0.6B Q8은18/22, 전체28층200단계 추출 후보는17/22였다. 양쪽 평가 프로세스는 품질 실패로 종료1, 별도 검증기는 각각 종료0이며 입력/모델/소스 변경은 없었다. 근거는 reports/auxiliary-{default,all28-200}.json 및 각각의 -verification.json, reports/model-regression-sequence.json이다. 무결성 통과를 정확도 전체 통과로 해석하지 않는다.

기본 모델 실패는 missing-date(존재하지 않는 열 참조로 검증기 거절), billing-only, amount-injection, category-injection 네 건이다. 후보 실패는 reordered, missing-date, amount-injection, fees-and-balance, department-unknown 다섯 건이다. 후보는 billing-only와 category-injection 두 건을 개선했지만 reordered·fees-and-balance·department-unknown 세 건이 퇴행했다. missing-date는 두 모델 모두 실패하되 후보의 출력은 전부0이었다. 백화점을 장보기로 추측한 후보 출력은 품목 불확실성을 보존하지 못한다.

추출240건의 개선만으로 공용 모델을 교체하지 않는다. 앱 기본 모델은 유지한다. 두 모델의 명령 삽입 사례 실패도 남아 있으므로 출력 스키마/원문 검증과 사용자 확인을 유지하며, 이 작은 합성22건은 보안 통과나 실제 카드사 지원 증거가 아니다. 향후 프롬프트/학습 개선은 별도 후보로 평가하고 동일 진단 외 추가 사례와 네이티브/WASM 회귀까지 확인해야 한다.

## 표준 추출 형식20건 추가 회귀 및 독립 검증기

2026-09-21 실행25570은 all suite20건에서19/20으로 종료1했다. 기본 합성 승인9건·부분취소·연도 누락·비거래/악성 입력과 기존 holdout 형식이 대상이며 새 독립 카드사 표본은 아니다. 유일한 실패 holdout-cafe는 가맹점 앞 공백(느린숲카페 → 공백+느린숲카페)으로, 금액·날짜·거래 종류는 맞고 원문 근거 문제도 없었다. 점수를 올리려고 채점 기준이나 앱 정규화를 바꾸지 않았다.

새 experiments/extraction/verify-local-extraction.ts는 표준 app-source-v2 완료 보고서의 전체 suite 순서·기대 필드·건수·원문 근거를 다시 채점하고 현재 모델/소스 지문·프롬프트·생성 설정을 대조한다. 실험적 프롬프트/생성 옵션과 일부 사례만의 보고서는 거절한다. 결과 경로를 덮어쓰지 않으며 품질 실패와 무결성 실패를 구분한다. 이는 독립 추론 실행 증명이나 네이티브 정확도 검증은 아니다.

타입 검사 통과. 실제20건 보고서의 독립 재채점15020은 종료0으로19/20을 확인했다. 보고서 SHA는935bef1d061b7ce106a952bbc9e6f3dd37014101cd379a3302ec472812b5526e다. 이어 check-local-extraction-verifier.ts로 정상 기록, 실행 중, 행 누락, 프롬프트/모델/소스 변조, 잘못된 점수, 오류를 통과 처리한 기록8개와 기존 검증 결과 덮어쓰기 거절을 확인했다. 이8개는 모델 추가 평가 건수가 아니다.

```sh
SPEELY_EVAL_MODEL=.models/extraction-lora-v4-all28-200-q8.gguf SPEELY_EVAL_DISCOURAGE_THOUGHTS=1 SPEELY_EVAL_SUITE=all SPEELY_EVAL_REPORT=reports/training-all28-200-general-regression.json npx tsx experiments/extraction/eval-local.ts
npx tsx experiments/extraction/verify-local-extraction.ts reports/training-all28-200-general-regression.json reports/training-all28-200-general-verification.json
npx tsx experiments/extraction/check-local-extraction-verifier.ts reports/training-all28-200-general-regression.json
```

재실행 시 기존 평가 증거를 보존하도록 새 출력 경로를 지정한다. dates/names각6건 후속 평가는59344로 순차 실행 중이다. reports/all28-200-additional-sequence.json과 .cache/training-all28-200-{dates,names}-regression.log가 진행 증거다. 아직 완료로 집계하지 않으며 앱 기본 모델은 유지한다.

## 날짜·가맹점 전용 회귀12건 완료

59344 순차 실행은 종료0으로 완료됐다. 날짜 dates6/6, 이름 names6/6이며 각각 실제 모델 평가와 verify-local-extraction.ts 재채점 모두 종료0이다. dates 보고서SHA는0b6f03a6b37b08404ec0698d837d966c70d9c94c59c837aeb46a8a92cd46a495, names는667715cd827d8b6197ce957ac03505ff6dd78c6781de3fbde5242ba824696638이다. 기존 합성 진단 형식12건으로 실제 카드사/기기 전체 정확도를 보장하지 않는다. 일반20건19/20, corpus240건222/240, 보조22건17/22와 함께 판단하며 기본 앱 모델은 유지한다.

원문 복사 프롬프트는 이전4층 후보에서 이름 누락을 줄인 사례가 있어 새28층 후보의 names6건 회귀를47726으로 시작했다. 기준선은 위6/6이며 개선 가능 점수는 없고 퇴행 여부를 먼저 확인하는 검사다. reports/training-all28-200-verbatim-names.json 및 .cache/training-all28-200-verbatim-names.log에 기록 중이며 미완료다. 이후 같은 프롬프트를 더 넓은 실패 형식에서 검증해야 한다.

verify-verbatim-prompt-pair.ts에 control/candidate/새 검증 경로3개 인자를 추가해 모델별 기록을 분리했다. 이전 기본 경로 호출도 유지하지만 결과가 있으면 덮어쓰기를 거절한다. 타입 검사와 기존 증거 보존/진행 중 보고서 거절 대조를 통과했다. 모델 실행 종료 후 다음 명령으로 비교한다.

```sh
npx tsx experiments/training/verify-verbatim-prompt-pair.ts reports/training-all28-200-names-regression.json reports/training-all28-200-verbatim-names.json reports/training-all28-200-verbatim-pair-verification.json
```

## 28층 후보 원문 복사 프롬프트 이름 비교 완료

47726 실제 생성은6/6으로 종료0,89648의 쌍 비교 검증도 종료0이었다. 기준/후보 모두 사실 필드·원문 근거 기준6/6, 기존 확인 화면 공백 정리 후에도6/6이다. 같은 모델·생성 설정·문법·사례·공통 소스 지문을 확인했다. 비교 보고서는 reports/training-all28-200-verbatim-pair-verification.json이며 후보 원보고서SHA는3864cfc2d178bde9d3d8960899629ef92421f275e25a5c73aa200b295ad58221이다.

전체 출력은 name-3/name-5 두 건에서 달랐다. 차이는 이름 복사가 아니라 분류다. CAFE 온도는 식비→카페, 달빛서점2호점은 쇼핑→장보기로 바뀌었다. names fixture는 분류를 채점하지 않으므로6/6을 분류 정확도나 모든 출력의 퇴행 없음으로 해석하면 안 된다. 서점의 장보기 제안은 품질 우려로 남긴다.

이름·날짜 실패가 남은 전체 v4 test240건을 동일 모델/생성/문법에서 원문 복사 프롬프트로49030 실행 중이다. 결과는 reports/training-all28-200-verbatim-corpus.json, 로그 .cache/training-all28-200-verbatim-corpus.log, 순차 실행 상태는 reports/all28-verbatim-corpus-sequence.json이다. 실행 완료 후 verify-training-corpus.ts가 독립 재채점하도록 연결했다. 앞선 기본 프롬프트222/240과 비교할 대상이며 아직 품질 개선/모델 채택을 주장하지 않는다. 이 검사는 분류 필드도 채점한다. 실기기 및 앱 프롬프트는 변경하지 않았다.

```sh
SPEELY_EVAL_MODEL=.models/extraction-lora-v4-all28-200-q8.gguf SPEELY_EVAL_DISCOURAGE_THOUGHTS=1 SPEELY_EVAL_PROMPT=experiments/corpus/prompts/extraction-verbatim-candidate.txt SPEELY_EVAL_REPORT=reports/training-all28-200-verbatim-corpus.json npx tsx experiments/training/eval-training-corpus.ts
npx tsx experiments/training/verify-training-corpus.ts reports/training-all28-200-verbatim-corpus.json reports/training-all28-200-verbatim-corpus-verification.json
```

## 2026-09-21 원문 복사 프롬프트 전체240건 비교 완료·미채택

실행49030은 평가240건과 독립 검증을 모두 마쳐 종료0이다. 내부 품질 평가 명령은 오류20건 때문에 종료1이며, 검증기의 종료0은 정확도 통과를 뜻하지 않는다. 원문 복사 지시 후보는220/240(91.67%), 기본 지시는 같은 학습 모델에서222/240(92.50%)다. 음성48/48, 거래 추가0·누락0·파싱 실패0이며 후보 불일치는 가맹점18건·날짜1건·분류2건이다(필드 수 중복 가능). 후보 보고서SHA256은3566dc892eaa9cab7e8c08150cf10b760cefb231bb44d57f1245eb0f7e0d287c다.

reports/all28-corpus-prompt-comparison.json에서 모델·생성 설정·공통 소스 지문 및 두 독립 채점 보고서의 원본SHA를 대조했다. 개선은150·202, 퇴행은8·12·97·183이다. 따라서 원문 복사 지시를 앱에 채택하지 않는다. 검증은 합성 v4 test240건이며 학습과 같은 형식 계열을 사용하므로 실제 카드사 일반화 증거가 아니다. 앱 기본 모델과 비교한 점수도 아니다.

현재 앱 기본 GGUF의 동일 진단 조건 기준선을12793으로 시작했다. 과거 training-base 파일의25/240은 다른 모델 파일·생성 조건이라 현재 앱 비교로 대신할 수 없다. 새 결과는 reports/app-default-discourage-corpus.json, 순차 상태는 reports/app-default-corpus-sequence.json, 로그는 .cache/app-default-discourage-corpus.log다. 완료 후 기존 verify-training-corpus.ts로 재채점한다. 2026-09-21 정정: runner가 접미사를 추가하지는 않지만 저장된240개 사용자 메시지 자체에 /no_think가 이미 포함돼 있다. 두 기존 보고서의 corpus SHA와 실제 내용을 대조했다. 따라서 입력 접미사가 다른 비교라고 설명했던 것은 잘못이었다. 모델 간 조건 통제 비교이며, 데스크톱 런타임이므로 채택 판단에는 별도 네이티브/WASM 실행과 표/분류 회귀가 필요하다.

```sh
SPEELY_EVAL_MODEL=.models/hf_Qwen_Qwen3-0.6B.Q8_0.gguf SPEELY_EVAL_DISCOURAGE_THOUGHTS=1 SPEELY_EVAL_REPORT=reports/app-default-discourage-corpus.json npx tsx experiments/training/eval-training-corpus.ts
npx tsx experiments/training/verify-training-corpus.ts reports/app-default-discourage-corpus.json reports/app-default-discourage-corpus-verification.json
```

재실행은 기존 증거를 보존하도록 새 결과 경로를 사용한다. 앱·기기 설치본·사용자 거래는 변경하지 않았다. 전체 MVP의 실제 카드사 표본·물리 기기·운영 검증은 여전히 남아 있다.

## 2026-09-21 앱 기본 모델240건 비교 및28층 후보 Android 실행

현재 앱의 기본 GGUF(9465e63a…bb031)를 사용하는12793은 전체240건 평가와 독립 재채점을 완료해 종료0이다. 품질 명령은 종료1, 결과는58/240(24.17%)이며 음성48/48·양성10/192다. 거래 추가0, 누락30, 파싱 실패4다. 필드별 amount/date 등30건 불일치에는 누락 행이 포함되므로 실제 생성한 금액 오류30건으로 해석하지 않는다. 보고서SHA는5ea6a9c5c477ac8a1af92554d6b6d66b80e46779924f391688d578535d46cd6d이며 reports/app-default-discourage-corpus-verification.json이 재채점 근거다.

같은 기본 프롬프트·생성 설정·공통 소스7개 지문을 대조했다.28층200회 학습 후보는222/240(92.50%),음성48/48·양성174/192,추가/누락/파싱 실패0이다. 기본 모델 대비164개 개선·완전 정답에서 오답으로 바뀐 사례0개다. reports/app-default-vs-all28-corpus.json에 비교 사례ID를 보존했다. 합성자료가 학습과 같은 형식 계열이고 데스크톱 런타임이므로 실제 카드사/네이티브 정확도로 보지 않는다. 입력에는 앱과 같은 /no_think 접미사가 이미 저장되어 있었다(후속 원본 대조로 정정). 별도 보조22건은 기본18/22·후보17/22이며 후보의 표/분류 퇴행3건은 여전히 남는다.

후속으로 기존 NativeCandidateModelTest를 전용 API34 에뮬레이터에 실행했다. 기본 파일 대신 cache/candidate-probe.gguf에 후보를 넣고 SHA175c797f…f07e24를 검사했다. 앱 범위 assembleDebug/assembleDebugAndroidTest 통과,41170 순차 실행 종료0, instrumentation1개 통과. 현재 앱 프롬프트/사용자 메시지/문법/토큰 상한과 fixture를 대조하고 출력 스키마/원문 근거를 독립 확인했다. reports/android-all28-native-probe.json 및 -verification.json이 근거다. 로딩1,577ms·추론14,804ms·전체16,490ms이며 프롬프트에 포함된 합성 예제 한 건이다. 실제 휴대폰 성능·배터리·WASM/iOS·전체 앱 저장 흐름을 입증하지 않는다.

소유한 에뮬레이터는 시험 후 종료했고 S24 설치본/기본 모델/미리보기는 변경하지 않았다. 후보의 다음 검증은 앱 프로토콜의 더 넓은 네이티브·WASM 추출 및 표/분류 회귀다. 추출 개선 폭은 확인했지만 전체 공용 모델 교체는 아직 실행하지 않았다. 전체 MVP의 실제 카드사/기기/운영 검증도 남아 있다.

## 2026-09-21 후보 Android20건 완료 및 실제 WASM 표 실패

19135 실제 Android JNI 실행은 completed20건/instrumentation1개 통과로 종료0이며 소유한 에뮬레이터24401도 종료했다. 독립 verifier는19/20으로 확인했다. 유일한 holdout-cafe 실패는 가맹점 앞 공백이고 원문 근거 오류는 없다. 기존 prepareExtractionReview의 trim 대상이지만 엄격 점수는 유지한다. 보고서SHA85c7d32cbc8a599e44c18c899b23b1e09928b6401473d878f3cea2ffe410b204, 로딩1,681ms·전체85,469ms다. reports/android-all28-native-suite-verification.json 및 native-candidate-suite-controls.json에 실제 재채점과 별도의 실행 중/행 누락/중복ID/만료/모델SHA 변조5개 거절을 기록했다. 후자는 추가 모델 시험이 아니다.

experiments/extraction/eval-browser-q4.ts에 SHA가 고정된 all28 후보 선택을 추가했다. 후보는 격리 서버의 모델 별칭에만 연결한다. 보고서 경로의 기존 파일을 거절하고 화면 PNG도 결과별로 분리하며 웹 소스/실행 스크립트 지문을 전후 대조한다. 타입 검사 및 기존 결과 덮어쓰기 거절 대조 통과.

실제 Chromium/WASM/UI/API의 합성 TSV3행 시험27279는 종료1이다.639,447,008바이트 모델 다운로드200 이후32,318ms에 첫 묶음에서 {"transactions":[]}를 출력했다. 긴 비고가 붙은 첫 거래를 놓쳐 ExtractionSectionError로 중단했고 저장하지 않았다. 실패 화면을 직접 확인했다. 같은 입력/모델에 기존 desktop-prefix-candidate 옵션을 적용한54694도 종료1,33,251ms에 같은 빈 결과였다. 템플릿 변경으로 해결되지 않았으며 이 지시를 앱에 채택하지 않는다.

reports/browser-all28-{table-eval,prefix-table-eval}.json 및 browser-all28-table-comparison.json에 증거를 보존했다. 두 보고서의 모델 다운로드와 실제 출력·현재 소스 지문을 다시 대조하고 각 격리 SQLite를 읽기 전용으로 확인해 거래0건임을 검증했다. 기본 모델/사용자 S24/원장은 변경하지 않았다. 다음은 동일 입력의 기존 표 전용 열 인식·분류 경로 검증이다. 원문 자동 추출 실패를 표 경로 성공으로 지워 보고하지 않는다.

## 2026-09-21 표 열 제안 프롬프트·모델 비교 (미채택)

이전 목표 턴은 실제 WASM 열 선택 실패를 재현한 진행이었다. 다음 단계로 eval-browser-q4.ts에 격리 프롬프트 후보(no-examples/korean)와 기존8개 보조 사례+긴 비고 표 제목1개를 실제 WASM으로 연속 시험하는 모드를 추가했다. 모델 대역 없이 앱의 suggestTableColumns를 호출하며 UI 전체/거래 저장 시험과는 구분한다. production 프롬프트와 기본 모델은 바꾸지 않았다. 타입 검사 통과.

기본0.6B에서 예시만 제거한 단일 표는 금액1/날짜3을 골랐지만 가맹점0으로 실패했다.9건 전체에서 한국어 후보0/9, 기존 프롬프트5/9, 기존 프롬프트의 desktop-prefix5/9였다.1.7B Q4는 기존5/9, 예시 제거6/9였다. 마지막 후보는 순서 변경·날짜 없는 표가 개선됐지만 청구만 있는 표가 퇴행하고 악성 amountColumn 지시를 따랐다. 어느 후보도 채택하지 않았다. 이 결과를 분류 정확도나 실제 카드사 지원으로 확대하지 않는다.

reports/browser-{default-mapping-korean,default-mapping-original,default-mapping-prefix,q4-mapping-original,q4-mapping-no-examples}-suite.json을 보존했다. 각9회 모델 출력과 채점, 웹 소스 불변, 격리 SQLite 거래0건을 별도로 대조했고 browser-mapping-prompt-comparison.json에 SHA/점수를 기록했다.9건 시간은 각각29.5/28.7/29.0/68.2/73.1초로 초기 모델 준비가 포함된 이 Mac의 관측값이며 휴대폰 성능이 아니다.

실행 예: SPEELY_BROWSER_MODEL=q4 SPEELY_BROWSER_CASE=table-columns SPEELY_BROWSER_MAPPING=no-examples SPEELY_BROWSER_MAPPING_SUITE=1 SPEELY_BROWSER_REPORT=reports/new-mapping-run.json npx tsx experiments/extraction/eval-browser-q4.ts. 새 보고서 이름이 필요하며 품질 미달은 종료1이다. 기존 번호/제목/필드별 후보 실패도 이미 기록돼 있어 단순 프롬프트 반복 대신 열 선택·분류를 포함하는 다중 작업 학습 자료 보강이 다음 단계다. S24의 기존60건 미리보기와 사용자 원장은 그대로다.

## 2026-09-21 다중 작업 학습 자료와600단계 파일럿 시작

직전 목표 턴은5개 실제 WASM 비교로 단순 프롬프트/모델 교체의 한계를 확인한 진행이었다. prepare-multitask-training.ts로 v4 추출 자료를 원래 split에 유지하면서 표 열 선택·가맹점 분류·긴 비고 표를 추가했다. train은 추출1200+열600+분류300+표240=2340건, valid/test는 각240+120+60+48=468건이다. 열 순서·청구 항목·누락·중복 제목·악성 지시를 포함한다. 실제 카드 샘플을 읽지 않으며 앱의 카드사 파서로 사용하지 않는다.

원문3276개가 split 간 정확히 겹치지 않으며 기존 보조 평가 입력과 긴 비고 표 제목을 생성 자료에서 제외했다. 다만 어휘/형식 계열이 공유되므로 독립 일반화 증거는 아니다. 실제 MLX ChatDataset과 로컬 토크나이저로 전체 자료의 마스킹·추론 접두부·정답 구간·2048토큰 제한을 검사했다. 최대길이는 train1003/valid996/test994, 잘림0이다. reports/multitask-training-v1-audit.json이 근거다. 새 경로 재생성 결과3개 split과 manifest의 바이트가 같았으며 기존 디렉터리 덮어쓰기도 거절했다. 타입/Python 구문 검사 통과.

multitask-all-layers-pilot.json은 기존28층200단계 어댑터에서600단계를 추가한다. optimizer는 새로 시작하고 원래0.6B/LoRA rank8/학습률1e-5/batch1/gradient checkpointing을 유지한다. train-multitask-pilot.py는 이전 audit와 입력 SHA를 확인하고 새 어댑터 경로만 사용하며 완료 후 입력 변화도 확인한다. 기존 어댑터/기본 앱 모델은 바꾸지 않는다.

실행48620은 시작했고 실제 로그에서 이전 어댑터 로딩·학습 시작·초기 검증12batch를 확인했다. 아직600단계 완료나 성능 개선은 미검증이다. reports/multitask-training-v1-run.json과 .cache/multitask-training-v1-run.log를 관찰하며, 살아 있는 실행을 중복 시작하지 않는다. 학습 중 다른 모델/에뮬레이터 작업을 겹치지 않는다.

재현 순서: npx tsx experiments/training/prepare-multitask-training.ts → .cache/mlx-training-venv/bin/python experiments/training/audit-multitask-training.py → .cache/mlx-training-venv/bin/python experiments/training/train-multitask-pilot.py. 모든 자료/어댑터/보고서는 Git에서 제외한다. 완료 뒤 기존 추출240건·보조22건·새 분리 평가·WASM 및 Android 회귀가 필요하다. 낮은 학습 손실을 추출 정확도로 보고하지 않는다.

## 2026-09-21 다중 작업 평가 준비 및 입력 설명 정정

직전 목표 턴은 자료 생성·전수 토큰 검사·실제 학습 시작으로 진전했다.48620 핸들을 다시 관찰해 살아 있는 동일 작업을 확인했다.40단계 학습 로그에서 오류 없음/최대 메모리3.038GB를 확인했으며 종료 여부나 품질 점수를 확정하지 않는다.

eval-multitask-training.ts는 새 test468건을 거래240/표48/열120/분류60으로 나눠 실제 GGUF 자유 생성 평가하도록 준비했다. 현재 프롬프트 SHA·자료 SHA·개수·중복·출력 스키마를 실행 전 검증하고 사례별 원출력·필드/근거 오류·실행 중 결과를 보존한다. 보고서 덮어쓰기를 거절하고 모델/소스 지문을 전후 비교한다. 타입 검사와 --validate-fixtures로468건 확인은 통과했지만 실제 모델 평가 분기는 학습이 끝나기 전 실행하지 않았다.

재현: SPEELY_EVAL_MODEL=<변환된 GGUF 경로> SPEELY_EVAL_REPORT=reports/<새 결과 이름>.json npx tsx experiments/training/eval-multitask-training.ts. 기존 후보도 같은468건에서 비교해야 하며 이전240건 점수를468건 점수와 직접 비교하지 않는다. 전체가 맞지 않으면 완료된 평가라도 종료1이다.

준비 중 이전 corpus 입력 설명의 오류를 발견했다. 앱 기본58/240·학습 후보222/240 보고서의 SHA와 원본240개를 대조하니 모두 /no_think가 이미 들어 있었다. runner에서 다시 추가하지 않는 것과 입력에 없는 것을 혼동했던 문장을 위에서 바로잡았다. 기존 점수 자체는 바꾸지 않았고 데스크톱 결과가 기기 검증을 대신하지 않는다는 제한도 유지한다.

### 다중 작업100단계 저장점 확인

동일 실행48620의 생존을 재확인하며 관찰했다.100단계 저장점이 생성됐고 safetensors를 NumPy로 읽어392텐서/5,046,272파라미터가 모두 유한함을 확인했다. 읽기 전후 SHA는1b89108ff930f9238a6534eb69ad5ad679eeedc67267ab66a68c36ed7aaa99ee로 같다. reports/multitask-v1-checkpoint100.json은 파일 무결성 증거이며 정확도 평가가 아니다.100단계 로그는 검증 손실0.006/학습 손실0.070/최대 메모리3.100GB이다.600단계 학습은 계속되므로 최종 완료로 표시하거나 중간 파일을 앱에 적용하지 않는다.

### 다중 작업 학습 후속 실행 연결

finish-multitask-pilot.py를10581로 시작했다. 기존48620의 보고서뿐 아니라 실제 학습 PID 생존을 확인하고 대기한다. 새 학습이나 재시작을 수행하지 않는다. 학습 성공/입력SHA/어댑터SHA를 확인한 뒤 별도 .models/multitask-lora-v1-600-fused 및 -q8.gguf로 병합·변환하고 기존 eval-local-auxiliary.ts22건 및 verify-local-auxiliary.ts를 순차 실행한다. 출력 경로가 이미 있으면 거절한다. 품질 미달 종료1과 실행 실패를 구분하며 앱 다운로드 파일은 교체하지 않는다.

Python 구문 검사 통과,10581은 현재 학습 대기 단계다. reports/multitask-v1-followup.json의phase와 .cache/multitask-v1-{fuse,convert,auxiliary,verify-auxiliary}.log가 후속 증거가 된다. 실행 중에는 별도 MLX/변환/모델 평가를 중복 시작하지 않는다. 변환·평가 완료는 아직 미검증이며 이후468건 비교와WASM/네이티브 회귀가 필요하다.

### 다중 작업600단계 완료와 보조22건 평가

2026-09-21 학습48620이 종료0으로 완료됐다. 입력 변경은 없으며 최종 어댑터 SHA는1730d9c479249ba0e09fa1fe98fc404d870d0a0fe5ce1814f2bc9c90ea65e939다. 후속10581도 정상 종료했다. 병합/변환 종료0, GGUF639,446,976바이트/SHA57f90cc7c4cefe130e7438259746f3308d7bf50653f38d9c95f85a0051735516이다. 학습 완료를 품질 통과로 해석하지 않는다.

실제 데스크톱 보조 평가22건은21/22(열8/8, 분류13/14)로 품질 기준 미달 종료1이며, 원출력 독립 검증은 종료0이다. 택시를 교통 대신 주거로 분류했다. 보고서 reports/multitask-v1-600-auxiliary.json의 SHA는cbba54db7ff7390ca949c5269639697a1b6c247b467a4d24a9bdd29629f118ce이고 실행 중 파일 변경은 없다. reports/multitask-v1-600-auxiliary-verification.json 및 reports/multitask-v1-followup.json에 결과를 보존했다.

기존 보고서의 같은 사례ID별 판정과 비교하면 기본 모델18/22 대비 missing-date/billing-only/amount-injection/category-injection 4개가 개선되고 taxi 1개가 퇴행했다. 이전 전체28층 추출 후보17/22 대비 reordered/missing-date/amount-injection/fees-and-balance/department-unknown 5개가 개선되고 taxi 1개가 퇴행했다. 이 작은 합성 진단 집합만으로 실제 카드사나 기기에서 개선됐다고 판단하지 않는다.

후속 작업이 모두 종료된 뒤 세션74181에서 아래468건 실제 평가를 시작했다. 아직 실행 중이며 첫 사례들의 통과/실패만 확인됐다. 전체 결과, 기존 후보와 같은468건 비교, WASM/Android 검증이 남았다. 앱 기본 모델은 교체하지 않았다.

```sh
SPEELY_EVAL_MODEL=.models/multitask-lora-v1-600-q8.gguf SPEELY_EVAL_REPORT=reports/multitask-v1-600-full.json npx tsx experiments/training/eval-multitask-training.ts
```

### 새 후보의 실제 브라우저 검증 경로 준비

`eval-browser-q4.ts`에 `SPEELY_BROWSER_MODEL=multitask` 선택지를 추가했다. 위에서 변환한 GGUF의 경로와 SHA를 고정하고 기존 격리 서버·프로필에서만 다운로드 별칭을 사용한다. 파일 SHA 재확인과 `npm run typecheck`가 통과했다. 실제 WASM 실행은 아직 하지 않았다. 현재74181의468건 추론이 실행 중이므로 동시에 모델을 적재하지 않는다.

현재 평가 종료 후 아래 명령으로 실제 표 UI의 열 제안→사용자 행 선택→분류 미리보기를 검사한다. 기본 모델·실사용 원장은 이 도구의 변경 대상이 아니다.

```sh
SPEELY_BROWSER_MODEL=multitask SPEELY_BROWSER_CASE=table-columns SPEELY_BROWSER_REPORT=reports/browser-multitask-table-columns.json npx tsx experiments/extraction/eval-browser-q4.ts
```

### 2026-09-23 완료된 multitask 후보 평가 재검산

`reports/multitask-v1-600-full.json`의 실제 상태는 completed이며 468개 저장 출력을 모두 재채점했다. 모델·코퍼스·프롬프트·평가 코드의 기록된 해시와 현재 파일이 일치했고, 각 ID의 원출력과 정답을 재비교한 결과 기존 점수와 일치했다. 재현: `npx tsx experiments/training/verify-multitask-result.ts reports/multitask-v1-600-full.json`. 검증 보고서는 `reports/multitask-v1-600-full.verified.json`이며 원본 보고서 SHA256은 `1f968e83e37bb472608b50868ddd3020d1277980d7e0658dc9d43eef4e4bec5d`다.

| 합성 과제 | 통과 |
| --- | --- |
| 알림 등 거래 추출 | 223/240 |
| 열 선택 | 120/120 |
| 카테고리 | 60/60 |
| 표 거래 추출 | 47/48 |
| 전체 | 450/468 |

추출288건에서 카테고리 필드 비교만 제외한 진단 점수는271/288이다. 남은17건은 모두 가맹점 필드 불일치를 포함한다. 따라서 Jev 분류 전환으로 거래 추출 정확도가 해결됐다고 볼 수 없다. 이 진단은 실제 Jev와 조합한 평가가 아니며 과거 출력에서 필드별 오차를 분리한 것이다. 모델은 여전히 미채택이다. 다음 검증으로 현재 앱 기본 프롬프트·템플릿 그대로 후보 모델의 실제 브라우저 WASM 열 선택9건을 시작했다(`reports/browser-multitask-mapping-20260923.json`); 시작 사실은 성공 근거가 아니다.

### 2026-09-23 후보 모델의 실제 브라우저 열 선택·Jev 결합

`multitask-lora-v1-600-q8.gguf` 후보를 격리된 서버의 모델 경로에만 연결했다. 현재 앱의 프롬프트·템플릿 그대로 WASM 열 선택9/9가 통과했다. 원금/청구액 구분, 열 순서 변경, 없는 날짜, 청구 전용·식별자 전용·빈 열, 명령 주입, 수수료/잔액, 긴 비고 표 제목을 포함한다. 실제639446976바이트 다운로드와9번의 추론 스트림을 확인했고 각 스트림 JSON을 정답과 다시 비교했다. 소스70개 및 실행 시점 runner 지문이 일치했다. 보고서: `reports/browser-multitask-mapping-20260923.json`, 독립 재확인: `reports/browser-multitask-mapping-20260923-verified.json`. 이전 runner의 expectedOutcome 문자열은 three-row-extraction이지만 **이 실행은 열 선택9건만 검증**했다. 하네스의 범위 표기를 수정했다.

이어 실제 파일 업로드 → WASM 열 제안 → 사용자의 소비2행 선택 → 실제 서버 Jev 분류 → 거래 미리보기가 통과했다. 거래 열은 가맹점2/금액1/날짜3, 미리보기의 가맹점·금액·날짜는 원문과 일치했다. Jev에는 합성 가맹점2개만 한 묶음으로 전송됐고 카페/식비로 표시됐다. 명시적으로 제외한 환불 행은 미리보기에 없으며 시험 원장 거래0건을 유지했다. 보고서 `reports/browser-multitask-columns-jev-20260923.json`, 실제 화면 `reports/browser-multitask-columns-jev-20260923-ledger.png`. 소스/runner 지문 및1번의 WASM 호출·Jev 완료 진단을 재확인했고 미리보기 화면도 검수했다. 걸린 시간12993ms는 전체 회귀와 병행한 로컬 실행이며 전용 성능 보장은 아니다.

재현:
```sh
JEV_KEY='' SPEELY_BROWSER_MODEL=multitask SPEELY_BROWSER_CASE=table-columns SPEELY_BROWSER_MAPPING_SUITE=1 SPEELY_BROWSER_REPORT=reports/new-mapping.json npx tsx experiments/extraction/eval-browser-q4.ts
SPEELY_REAL_JEV=1 SPEELY_BROWSER_MODEL=multitask SPEELY_BROWSER_CASE=table-columns SPEELY_BROWSER_REPORT=reports/new-columns-jev.json npx tsx experiments/extraction/eval-browser-q4.ts
```

현재 후보를 앱 기본 모델로 교체하지 않았다. 전체 표를 직접 추출하는 실제 WASM 검증을 별도로 시작했으며 결과는 `reports/browser-multitask-full-table-jev-20260923.json`의 최종 상태로 판정해야 한다. 실제 명세서/기기 및 누락 없이 모든 행을 추출하는 조건은 이2행 선택 시험으로 충족됐다고 보지 않는다.

전체 표 직접 읽기 첫 실행도 화면/저장 기준으로 통과했다. 실제 다운로드와 추론 진행 진단 후 소비5000/9000원·환불2000원3건이 시험 SQLite에 저장됐고 새로고침 후12000원 합계가 유지됐다. 카테고리는 카페/식비/식비이며 실제 소비 내역 화면을 확인했다. 다만 runner가 새로고침한 페이지의 빈 추론 로그로 앞선 로그를 덮어쓴 결함을 재검산 중 발견했다. 따라서 이 실행의 원출력 독립 재채점은 불가능하다. `finally`에서 빈 새 페이지 로그로 기존 원출력을 덮어쓰지 않도록 고쳤고, `reports/browser-multitask-full-table-jev-capturefix-20260923.json`으로 다시 실행 중이다. 최초 통과를 원출력 보존까지 완료한 근거로 확대하지 않는다.

2026-09-23 추론 로그 보존 수정 후 재실행은 종료0/통과다. `reports/browser-multitask-full-table-jev-capturefix-20260923.json`에 실제 WASM 호출3개와 거래 원출력3건이 보존됐고, 이를 합성 정답 및 별도 SQLite 저장3건과 독립 비교했다. 원출력의 가맹점·금액·소비/환불 순서가 일치했고 저장된 분류는 카페/식비/식비, 순지출12000원이다. 새로고침 후 거래 화면과 합계를 검증했다. 보고서SHA `c723f7af56aa8e0b606bcb95517e4f572334772d6466bbd725c66699a47b13da`, 재확인 파일은 `reports/browser-multitask-full-table-jev-capturefix-20260923-verified.json`이다. 소스 및 runner 지문도 현재 파일과 일치한다. 실행시간90445ms는 다운로드·추출 등 로컬 병행 실행을 포함하며 휴대폰 성능 자료가 아니다.

후속 Android JNI20건 준비: 앱 범위 `:app:assembleDebugAndroidTest`는 통과했다. 처음 실행한 전체 프로젝트 `assembleDebugAndroidTest`는 외부 라이브러리의 Kotlin중복 의존성으로 실패했으며 앱 시험 APK 범위로 명령을 바로잡았다. 별도 API34 에뮬레이터는 디스크 여유1.9GiB 때문에 첫 부팅이 실패했다. 완료된 이번 합성 WASM 시험4개의 `browser-profile`만 제거해4.3GiB를 확보했고, 원장 SQLite 및 WAL/SHM·모델 원본·보고서는 지문 대조로 보존했다(`reports/completed-browser-cache-cleanup-20260923.json`). 에뮬레이터 재부팅은 실제 adb에 관측됐으며 연결된 S24에는 설치·수집·원장 변경을 하지 않았다.

Android 시험은 별도 cache/candidate-probe.gguf에 후보를 넣고 SHA를 검증하는 기존 `NativeCandidateSuiteTest`로 진행한다. fixture `.cache/android-multitask-suite-20260923.json`에는 현재 메시지·문법·토큰 한도와 소스 해시가 들어 있다. 완료 여부와 정확도는 `reports/android-multitask-suite-20260923.json` 및 `experiments/native-probes/verify-native-candidate-suite.ts` 재채점으로 판정하며 시작만으로 성공을 선언하지 않는다. 아직 앱 기본 모델은 변경하지 않았다.

2026-09-23 Android JNI 시험은 completed20건/계측 종료0으로 끝났다. `experiments/native-probes/verify-native-candidate-suite.ts`로 모델·fixture·현재 소스 지문,20개 ID와 만료 여부, 원출력·기대 필드·원문 근거를 재검사했다. 엄격 점수19/20이며 실패는 holdout-cafe의 가맹점 앞 공백(` 느린숲카페`) 한 건이다. 기존 앱의 `prepareExtractionReview`를 저장된 출력에 적용한 별도 진단은20/20이다. 이 정규화 후 진단으로 원출력 점수를 덮어쓰지 않았다. 실제 UI 등록·실물 기기·실제 카드사 정확도는 별도 검증이 필요하다.

모델639446976바이트, 로딩2546ms·총174849ms. 다른 회귀 시험과 병행한 API34 ARM 에뮬레이터 수치다. 에뮬레이터에서 꺼낸 설치 APK가 검증된 `aea2aeb` 베타 APK와 같음을 SHA로 대조했다. 기본 모델 파일은 교체하지 않고 별도 cache 모델을 사용했다. 결과를 가져온 뒤 이번 실행에서 시작한 emulator-5556을 종료했으며 S24는 유지했다. 근거: `reports/android-multitask-suite-20260923.json`, `reports/android-multitask-suite-20260923-verified.json`, `reports/android-multitask-review-normalization-20260923.json`, `reports/android-multitask-apk-identity-20260923.json`, 계측 로그 `.cache/android-multitask-suite-20260923.log`.

2026-09-23 실제 명세서 행 확인: `experiments/extraction/eval-private-card-extraction.ts`로 기존A/B 두 선택 행을 동일한 현재 앱 조건에서 비교했다. 기본 모델은 둘 다0건, multitask600 후보는 둘 다 스키마 거절(A금액 최소값/시간 형식, B시간 형식)이다. 원출력을 독립 재파싱하고 모델·입력·소스10개 해시 일치를 확인했다. 개인정보는 로컬 비공개 파일에만 남겼으며 외부 분류 호출은0회다. 이 증거 때문에 합성 개선만으로 기본 모델 승격을 진행하지 않는다. 상세 범위/재현은 `real-card-sample-validation.md`의2026-09-23 항목을 따른다.
