"""Pinned local/CI source scan; never uploads source or prints matched values."""

import hashlib
import json
import os
import pathlib
import platform
import subprocess
import tarfile
import tempfile
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
REPORTS_DIRECTORY = ROOT / 'reports'
REPORT_PATH = REPORTS_DIRECTORY / 'secret-scan.json'
SUMMARY_PATH = REPORTS_DIRECTORY / 'secret-scan-summary.json'
OUTPUT_NAMES = tuple(str(path.relative_to(ROOT)) for path in (REPORT_PATH, SUMMARY_PATH))
VERSION = '8.30.1'
ARCHIVES = {
    ('Darwin', 'arm64'): (
        'darwin_arm64',
        'b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5',
    ),
    ('Linux', 'x86_64'): (
        'linux_x64',
        '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb',
    ),
}
DOWNLOAD_TIMEOUT_SECONDS = 60
CONFIG_ARGUMENTS = ['--config=' + str(ROOT / '.gitleaks.toml')]
QUIET_ARGUMENTS = ['--redact=100', '--no-banner', '--log-level=error']
# Fabricated, never a real credential; split so this file never holds it as one literal.
CANARY = 'github_token = "ghp_' + 'aB3dE5fG7hJ9kL2mN4pQ6rS8tU0vW1xY3zA5bC7d' + '"'
SCOPE = (
    'Git tracked and nonignored untracked current files; no git history, ignored local data, '
    'or remote scans. Values redacted. No security guarantee.'
)


def clear_previous_outputs() -> None:
    """Clear only this tool's outputs before work, so a failed run cannot publish stale PASS."""
    REPORTS_DIRECTORY.mkdir(exist_ok=True)
    for output in (REPORT_PATH, SUMMARY_PATH):
        output.unlink(missing_ok=True)


def verified_scanner(flavor: str, expected_sha256: str) -> str:
    """Download (once) and checksum the pinned Gitleaks archive, then extract its binary."""
    cache = ROOT / '.cache' / ('secret-scan-' + VERSION)
    cache.mkdir(parents=True, exist_ok=True)
    archive = cache / ('gitleaks_' + VERSION + '_' + flavor + '.tar.gz')
    if not archive.exists():
        download_url = (
            'https://github.com/gitleaks/gitleaks/releases/download/v'
            + VERSION
            + '/'
            + archive.name
        )
        archive_bytes = urllib.request.urlopen(
            download_url, timeout=DOWNLOAD_TIMEOUT_SECONDS
        ).read()
        if hashlib.sha256(archive_bytes).hexdigest() != expected_sha256:
            raise RuntimeError('Scanner archive checksum mismatch')
        archive.write_bytes(archive_bytes)

    if hashlib.sha256(archive.read_bytes()).hexdigest() != expected_sha256:
        raise RuntimeError('Cached scanner checksum mismatch')

    with tarfile.open(archive) as bundle:
        bundle.extract('gitleaks', cache, filter='data')
    return str(cache / 'gitleaks')


def run_positive_controls(binary: str, environment: dict) -> None:
    probe = subprocess.run(
        [binary, 'stdin', *CONFIG_ARGUMENTS, *QUIET_ARGUMENTS],
        input=CANARY,
        text=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        env=environment,
    )
    if probe.returncode != 1:
        raise RuntimeError('Scanner positive control did not detect fabricated token')

    # The report-path exception must not hide an actual token-shaped value.
    with tempfile.TemporaryDirectory(prefix='speely-secret-control-') as directory:
        control_reports = pathlib.Path(directory) / 'reports'
        control_reports.mkdir()
        (control_reports / 'probe.json').write_text(json.dumps({'api_key': CANARY.split('"')[1]}))
        control = subprocess.run(
            [binary, 'dir', directory, *CONFIG_ARGUMENTS, *QUIET_ARGUMENTS],
            env=environment,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        if control.returncode != 1:
            raise RuntimeError('Report path exception hid fabricated token')


def candidate_source_names() -> list:
    listing = subprocess.check_output(
        ['git', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], cwd=ROOT
    )
    return sorted(set(filter(None, listing.decode().split('\0'))))


def stage_sources(stage: pathlib.Path) -> dict:
    """Copy commit candidates into the stage and return their SHA-256 manifest."""
    manifest = {}
    for name in candidate_source_names():
        # The generated report is output, not source input.
        if name in OUTPUT_NAMES:
            continue

        source = ROOT / name
        if source.is_symlink():
            raise RuntimeError('Source symlink requires explicit scan scope review: ' + name)
        if not source.is_file():
            continue

        source_bytes = source.read_bytes()
        manifest[name] = hashlib.sha256(source_bytes).hexdigest()
        target = stage / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(source_bytes)
    return manifest


def scan_stage(binary: str, environment: dict, stage: pathlib.Path) -> int:
    scan = subprocess.run(
        [
            binary,
            'dir',
            str(stage),
            *CONFIG_ARGUMENTS,
            *QUIET_ARGUMENTS,
            '--ignore-gitleaks-allow',
            '--report-format=json',
            '--report-path=' + str(REPORT_PATH),
        ],
        env=environment,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    if scan.returncode not in (0, 1):
        raise RuntimeError('Scanner failed with code ' + str(scan.returncode))

    return scan.returncode


def rewrite_report_relative_to(stage: pathlib.Path) -> list:
    findings = json.loads(REPORT_PATH.read_text())
    for finding in findings:
        finding_path = pathlib.Path(finding['File'])
        if finding_path.is_absolute():
            finding['File'] = str(finding_path.relative_to(stage))

    REPORT_PATH.write_text(json.dumps(findings, indent=2) + '\n')
    return findings


def main() -> int:
    clear_previous_outputs()
    flavor, expected_sha256 = ARCHIVES[(platform.system(), platform.machine())]
    binary = verified_scanner(flavor, expected_sha256)
    REPORT_PATH.parent.mkdir(exist_ok=True)
    environment = {
        name: value for name, value in os.environ.items() if not name.startswith('GITLEAKS_')
    }
    run_positive_controls(binary, environment)

    with tempfile.TemporaryDirectory(prefix='speely-secret-scan-') as directory:
        stage = pathlib.Path(directory)
        manifest = stage_sources(stage)
        exit_code = scan_stage(binary, environment, stage)
        findings = rewrite_report_relative_to(stage)

    summary = {
        'version': VERSION,
        'archiveSha256': expected_sha256,
        'positiveControlPassed': True,
        'reportPathPositiveControlPassed': True,
        'sourceFiles': len(manifest),
        'sourceSha256': manifest,
        'findings': len(findings),
        'exitCode': exit_code,
        'scope': SCOPE,
    }
    SUMMARY_PATH.write_text(json.dumps(summary, indent=2) + '\n')
    print(json.dumps({name: value for name, value in summary.items() if name != 'sourceSha256'}))
    return exit_code


if __name__ == '__main__':
    raise SystemExit(main())
