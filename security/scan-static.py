"""Local static policy scan; no login, remote rules, metrics, or source upload."""

import hashlib
import json
import os
import pathlib
import subprocess

ROOT = pathlib.Path(__file__).resolve().parents[1]
REPORT_PATH = ROOT / 'reports/static-analysis.json'
SUMMARY_PATH = ROOT / 'reports/static-analysis-summary.json'
PINNED_SEMGREP_VERSION = '1.176.1'
RULE_GROUP_COUNT = 5
SCANNED_DIRECTORIES = ('app', 'domain', 'server', 'db')
SCANNED_SUFFIXES = ('.ts', '.tsx', '.js', '.jsx')
SHARED_ARGUMENTS = ['--config', 'security/semgrep.yml', '--metrics=off', '--disable-version-check']
SCOPE = (
    'Five local syntactic policies in app/domain/server/db TS/JS; no interprocedural taint, '
    'native code, dependencies, secrets, or full security assurance'
)


def file_sha256(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def scanner_environment() -> dict:
    environment = {name: value for name, value in os.environ.items() if name != 'SEMGREP_APP_TOKEN'}
    environment.update(SEMGREP_SEND_METRICS='off', SEMGREP_ENABLE_VERSION_CHECK='0')
    return environment


def require_pinned_semgrep(binary: str, environment: dict) -> str:
    version = subprocess.check_output(
        [binary, '--version'], env=environment, text=True, cwd=ROOT
    ).strip()
    if version != PINNED_SEMGREP_VERSION:
        raise RuntimeError(f'Expected pinned Semgrep {PINNED_SEMGREP_VERSION}')

    return version


def run_rule_controls(binary: str, environment: dict) -> None:
    control = subprocess.run(
        [binary, '--test', *SHARED_ARGUMENTS, 'security/semgrep-fixtures.tsx'],
        env=environment,
        cwd=ROOT,
    )
    if control.returncode:
        raise RuntimeError('Static policy positive/negative controls failed')


def source_hashes() -> dict:
    source_paths = sorted(
        path
        for directory in SCANNED_DIRECTORIES
        for path in (ROOT / directory).rglob('*')
        if path.is_file() and path.suffix in SCANNED_SUFFIXES
    )
    return {str(path.relative_to(ROOT)): file_sha256(path) for path in source_paths}


def run_scan(binary: str, environment: dict) -> int:
    scan = subprocess.run(
        [
            binary,
            'scan',
            *SHARED_ARGUMENTS,
            '--strict',
            '--error',
            '--json',
            '--output',
            str(REPORT_PATH),
            *SCANNED_DIRECTORIES,
        ],
        env=environment,
        cwd=ROOT,
        stdout=subprocess.DEVNULL,
    )
    if scan.returncode not in (0, 1):
        raise RuntimeError('Static scan execution failed')

    return scan.returncode


def check_scan_report(scan_report: dict, hashes: dict) -> None:
    if scan_report.get('errors'):
        raise RuntimeError('Static scan reported analysis errors')
    if set(scan_report['paths']['scanned']) != set(hashes):
        raise RuntimeError('Static scan did not cover all intended code files')
    if any(file_sha256(ROOT / path) != sha256 for path, sha256 in hashes.items()):
        raise RuntimeError('Sources changed during static scan')


def main() -> int:
    REPORT_PATH.parent.mkdir(exist_ok=True)
    for output in (REPORT_PATH, SUMMARY_PATH):
        output.unlink(missing_ok=True)

    binary = os.environ.get('SPEELY_SEMGREP_BIN', 'semgrep')
    environment = scanner_environment()
    version = require_pinned_semgrep(binary, environment)
    run_rule_controls(binary, environment)

    hashes = source_hashes()
    exit_code = run_scan(binary, environment)
    scan_report = json.loads(REPORT_PATH.read_text())
    check_scan_report(scan_report, hashes)

    summary = {
        'version': version,
        'ruleGroups': RULE_GROUP_COUNT,
        'positiveAndNegativeControlsPassed': True,
        'scannedFiles': len(hashes),
        'sourceSha256': hashes,
        'findings': len(scan_report['results']),
        'exitCode': exit_code,
        'scope': SCOPE,
    }
    SUMMARY_PATH.write_text(json.dumps(summary, indent=2) + '\n')
    print('Static policy scan:', len(hashes), 'files,', len(scan_report['results']), 'findings')
    return exit_code


if __name__ == '__main__':
    raise SystemExit(main())
