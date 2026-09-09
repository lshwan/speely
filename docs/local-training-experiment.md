# 작은 추출 모델의 로컬 학습 실험

2026-09-10. 제품 모델을 교체하지 않았다. 공개 기본 모델과 새 합성 자료로 실제 LoRA 학습1회를 실행해 학습 경로가 동작함을 확인했다. 추출 정확도 개선·모바일 실행·배포 가능한 모델 완료를 뜻하지 않는다.

## 환경과 자료

이 Mac의 메모리16GB, 별도 .cache/mlx-training-venv(Python3.12), mlx-lm0.31.3/MLX0.32.2를 사용했다. Metal 가용성과 실제 배열 연산, 학습 명령 도움말을 확인했다. 전역 Python이나 앱 의존성은 바꾸지 않았다. 설치 목록은 .cache/mlx-training-freeze.txt에 기록했다. 공식 [LoRA 문서](https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/LORA.md)의 로컬 자료·프롬프트 마스킹 경로를 따른다.

공개 Qwen/Qwen3-0.6B 원본의 리비전 c1899de289a04d12100db370d81485cdf75e47ca를 .models/training-qwen3-0.6b에 내려받았다. 다운로드23385 종료0, reports/mlx-training-model-source.json. 실제 카드 사본이나 사용자 원장을 읽거나 업로드하지 않았다. 학습은 HF_HUB_OFFLINE=1로 실행했다.

scripts/prepare-extraction-training.ts는 합성 학습320개·검증64개·시험64개를 만든다. 입력 전체 중복, 기존32개 평가 입력과 완전히 동일한 원문, 출력 스키마와 원문 근거 오류를 거절한다. 첫 실행에서는 분할 간 동일 청구 문장이 검출돼 중단됐고, 분할별 금액을 구분한 뒤 통과했다. 범주 기타는 이 합성 추출 학습의 기본 제안이며 분류 정확도 학습 자료로 보지 않는다.

분할들이 같은 레이아웃 계열을 공유하고 기존 프롬프트 예시도 포함하므로 독립적인 일반화 벤치마크가 아니다. 실제 카드사 형식/분포나 카테고리 정답을 대신하지 않는다. 데이터와 어댑터는 커밋 제외이며, 생성기는 실제 파일 경로를 입력받지 않는다.

## 실행과 검증

```sh
python3 -m venv .cache/mlx-training-venv
.cache/mlx-training-venv/bin/python -m pip install 'mlx-lm[train]==0.31.3' 'mlx==0.32.2'
npx tsx scripts/prepare-extraction-training.ts
HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 .cache/mlx-training-venv/bin/mlx_lm.lora --model .models/training-qwen3-0.6b --train --data .cache/extraction-training-v1 --iters 1 --num-layers 2 --batch-size 1 --val-batches 1 --steps-per-report 1 --steps-per-eval 1 --save-every 1 --max-seq-length 2048 --mask-prompt --seed 0 --adapter-path .cache/extraction-lora-smoke
```

위 학습 명령에는 먼저 공개 원본 모델을 해당 리비전으로 준비해야 한다. GGUF 앱 모델 파일로 직접 학습한 것이 아니다.

학습19747 종료0, .cache/extraction-lora-smoke.log. 검증손실0.411/학습손실0.397, 보고 최대 메모리2.082GB, 학습 대상 토큰140. 낮은 손실을 정확도나 일반화 성공으로 해석하지 않는다. 저장된28개 텐서가 유한하며14개 LoRA B 텐서가0이 아님을 독립 확인했다. 어댑터·원본 모델·생성기·분할 자료·의존성 목록 SHA를 reports/extraction-training-smoke-verification.json에 기록했다. 타입 검사 통과.

다음 작업은 학습 전후의 같은 평가와 별도 미학습 형식 비교, 합성 예시 과적합/분류 성능 퇴행 검사, 어댑터 병합·Qwen용 GGUF 변환과 앱 런타임 재검증이다. 공식 MLX 문서의 직접 GGUF 내보내기 지원 범위를 Qwen에 자동 적용하지 않는다. 실제 소비 자료를 학습에 사용하려면 별도 목적·동의·보관 결정을 먼저 한다.
