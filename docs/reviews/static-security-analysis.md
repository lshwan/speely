---
description: "How to run the Semgrep static security policy scan (security/scan-static.py, security/semgrep.yml): scope and checks."
---

# 정적 보안 패턴 검사

Semgrep 1.176.1과 저장소의 `security/semgrep.yml`을 사용한다. [공식 CLI 설명](https://github.com/semgrep/semgrep) 및 [메트릭 정책](https://github.com/semgrep/semgrep/blob/develop/metrics.md)을 확인했다. 로컬 규칙만 사용하고 메트릭·버전 확인을 끄며 로그인 토큰을 전달하지 않는다. 소스를 외부 분석 서비스로 업로드하지 않는다.

```sh
python3.12 -m venv .cache/semgrep-venv
.cache/semgrep-venv/bin/python -m pip install semgrep==1.176.1
SPEELY_SEMGREP_BIN="$PWD/.cache/semgrep-venv/bin/semgrep" python3 security/scan-static.py
```

CI `static-security` 작업은 Python 3.12에서 같은 고정 버전을 설치하고 같은 스크립트를 실행한다. 도구 버전은 고정했으나 모든 전이 Python 의존성의 해시를 고정한 설치는 아니다. 현재 로컬 실행은 통과했으며 원격 Actions 실행은 아직 하지 않았다.

## 범위

앱 `src`, 공통 `shared`, 서버 `server`의 모든 TS/TSX/JS/JSX 파일에 대해 아래 다섯 패턴을 검사한다.

1. `eval`, `Function` 생성 등의 런타임 코드 실행.
2. `innerHTML`, `outerHTML`, `insertAdjacentHTML` 직접 삽입.
3. React `dangerouslySetInnerHTML`.
4. `prepare`/`exec`에 바로 전달하는 문자열 결합 SQL.
5. Node TLS 인증서 검증 해제.

SQL 템플릿 보간 전체, 함수 간 데이터 흐름, 라이브러리 래퍼 우회, 네이티브 코드, 의존성 취약점, 모든 XSS/SQL 주입 가능성을 포괄하는 분석은 아니다. 동적 권한/원장 테스트, 비밀키 검사와 함께 사용한다. 실제 허용 여부를 검토하지 않고 억제 주석으로 통과시키지 않는다.

## 검사기 검증과 결과

`security/semgrep-fixtures.tsx`는 실행하지 않는 분석 전용 예시다. 위험한 코드에 `ruleid`, 안전한 코드에 `ok`를 붙여 다섯 규칙 그룹의 탐지와 오탐 여부를 먼저 검사한다. 앱의 컴파일/실행 경로에는 포함하지 않는다.

실행 전 이전 결과 두 개를 지운다. 도구 오류·규칙 시험 실패·분석 오류·예상 코드 파일 누락·스캔 도중 소스 변경은 실패다. 탐지가 있으면 실패 종료한다. 보고서는 `reports/static-analysis.json`, `reports/static-analysis-summary.json`이며 실제 검사 파일별 SHA를 포함한다.

체크포인트 132: 규칙 시험 5/5 통과, 코드 41개 파일 검사, 분석 오류 0개·탐지 0개. 이는 위 다섯 구문 정책을 현재 코드에서 통과한 결과이며 전체 보안이나 출시 완료를 뜻하지 않는다.
