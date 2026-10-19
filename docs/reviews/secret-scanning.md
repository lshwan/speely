---
description: "How to run the Gitleaks-based source secret scan (security/scan-secrets.py) locally and in CI."
---

# 비밀키 소스 검사

`python3 security/scan-secrets.py`를 프로젝트에서 실행한다. CI의 `source-secrets` 작업도 같은 명령을 사용한다. 현재 지원 실행 환경은 macOS arm64와 Linux x86_64이며 Python 3.12 이상을 권장한다.

[Gitleaks 공식 저장소](https://github.com/gitleaks/gitleaks)와 [v8.30.1 배포](https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1)를 기준으로 바이너리 버전과 플랫폼별 아카이브 SHA256을 고정했다. 첫 실행은 공식 GitHub에서 검사기만 다운로드하고 이후 캐시 아카이브의 체크섬을 다시 확인한다. 소스 파일은 외부로 업로드하지 않는다.

검사 범위는 `git ls-files --cached --others --exclude-standard`의 현재 파일이다. Git 이력, gitignore로 제외된 로컬 원장/모델/환경 파일, 원격 서버의 비밀정보는 검사하지 않는다. 심볼릭 링크는 자동 추적하지 않고 실패시킨다. 프로젝트 밖 시스템 임시 폴더에서 사본을 검사한 뒤 정리한다. 프로젝트 내부에 사본을 만들면 개발 서버의 파일 감시가 반응할 수 있어 사용하지 않는다.

결과는 `reports/secret-scan.json`, `reports/secret-scan-summary.json`이다. 탐지 값은 100% 가려 기록한다. 새 실행 전에 이 두 출력만 지워 이전 성공 결과가 실패 실행의 결과로 남지 않게 한다. 탐지 또는 검사 오류 시 CI가 실패한다.

첫 검사에서 85개 generic-api-key 경고는 모두 API/Password 이름의 소스 파일 SHA256을 기록한 줄이었다. 예외는 `.gitleaks.toml`에 명시된 명시한 소스 경로와 정확한 64자리 소문자 SHA 줄 형식으로 한정했다. 경로 단위나 보고서 전체 제외는 없다. 주석으로 검사를 끄는 `gitleaks:allow`도 무시하고 검사한다.

검사기가 실제 토큰을 찾는지 매 실행마다 가짜 토큰으로 양성 대조한다. 표준 입력과 `reports/probe.json` 두 경로 모두 탐지 종료 코드 1을 반환해야 한다. 초기 경로 조건 예외는 보고서 전체를 건너뛰어 양성 대조에 실패했으며 제거했다. 합성 토큰은 어떤 계정에도 연결된 비밀키가 아니다.

체크포인트 131의 최종 로컬 결과: 769개 파일 검사, 미해결 탐지 0건, 두 양성 대조 통과. 실제 GitHub Actions 원격 실행은 하지 않았으므로 CI 설정 추가와 로컬 통과를 원격 CI 통과로 표현하지 않는다. 알려진 패턴 기반 비밀키 검사이며 보안 전체나 임의 비밀 문자열의 부재를 보장하지 않는다.

133에서 실제 스캐너 실행 중 Vite 페이지 새로고침 2회를 재현한 뒤 임시 폴더를 격리했다. `SPEELY_SECRET_SCAN_E2E=1 npx playwright test tests/e2e/scanner-isolation.spec.ts tests/e2e/import-keyboard.spec.ts`는 PC/모바일 4개 통과, 새로고침 0회와 입력 보존을 확인했다.
