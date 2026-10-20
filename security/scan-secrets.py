"""Pinned local/CI source scan; never uploads source or prints matched values."""

import hashlib, json, os, pathlib, platform, subprocess, tarfile, tempfile, urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
# Clear only this tool's outputs before work, so a failed run cannot publish stale PASS.
(ROOT / 'reports').mkdir(exist_ok=True)
for output in ('secret-scan.json', 'secret-scan-summary.json'):
    (ROOT / 'reports' / output).unlink(missing_ok=True)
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
flavor, expected = ARCHIVES[(platform.system(), platform.machine())]
cache = ROOT / '.cache' / ('secret-scan-' + VERSION)
cache.mkdir(parents=True, exist_ok=True)
archive = cache / ('gitleaks_' + VERSION + '_' + flavor + '.tar.gz')
if not archive.exists():
    data = urllib.request.urlopen(
        'https://github.com/gitleaks/gitleaks/releases/download/v' + VERSION + '/' + archive.name,
        timeout=60,
    ).read()
    if hashlib.sha256(data).hexdigest() != expected:
        raise RuntimeError('Scanner archive checksum mismatch')
    archive.write_bytes(data)
if hashlib.sha256(archive.read_bytes()).hexdigest() != expected:
    raise RuntimeError('Cached scanner checksum mismatch')
with tarfile.open(archive) as bundle:
    bundle.extract('gitleaks', cache, filter='data')
binary = str(cache / 'gitleaks')
config = ['--config=' + str(ROOT / '.gitleaks.toml')]
report = ROOT / 'reports' / 'secret-scan.json'
report.parent.mkdir(exist_ok=True)
# Test the scanner with an intentionally fabricated token; never a real credential.
canary = 'github_token = "ghp_' + 'aB3dE5fG7hJ9kL2mN4pQ6rS8tU0vW1xY3zA5bC7d' + '"'
env = {k: v for k, v in os.environ.items() if not k.startswith('GITLEAKS_')}
probe = subprocess.run(
    [binary, 'stdin', *config, '--redact=100', '--no-banner', '--log-level=error'],
    input=canary,
    text=True,
    stdout=subprocess.DEVNULL,
    stderr=subprocess.DEVNULL,
    env=env,
)
if probe.returncode != 1:
    raise RuntimeError('Scanner positive control did not detect fabricated token')
# The report-path exception must not hide an actual token-shaped value.
with tempfile.TemporaryDirectory(prefix='speely-secret-control-') as directory:
    control = pathlib.Path(directory) / 'reports'
    control.mkdir()
    (control / 'probe.json').write_text(json.dumps({'api_key': canary.split('"')[1]}))
    check = subprocess.run(
        [binary, 'dir', directory, *config, '--redact=100', '--no-banner', '--log-level=error'],
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    if check.returncode != 1:
        raise RuntimeError('Report path exception hid fabricated token')
files = (
    subprocess.check_output(
        ['git', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], cwd=ROOT
    )
    .decode()
    .split('\0')
)
manifest = {}
with tempfile.TemporaryDirectory(prefix='speely-secret-scan-') as directory:
    stage = pathlib.Path(directory)
    for name in sorted(set(filter(None, files))):
        # Scan commit candidates; generated report itself is output, not source input.
        if name in ('reports/secret-scan.json', 'reports/secret-scan-summary.json'):
            continue
        source = ROOT / name
        if source.is_symlink():
            raise RuntimeError('Source symlink requires explicit scan scope review: ' + name)
        if not source.is_file():
            continue
        data = source.read_bytes()
        manifest[name] = hashlib.sha256(data).hexdigest()
        target = stage / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    result = subprocess.run(
        [
            binary,
            'dir',
            str(stage),
            *config,
            '--redact=100',
            '--no-banner',
            '--log-level=error',
            '--ignore-gitleaks-allow',
            '--report-format=json',
            '--report-path=' + str(report),
        ],
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    if result.returncode not in (0, 1):
        raise RuntimeError('Scanner failed with code ' + str(result.returncode))
    findings = json.loads(report.read_text())
    for finding in findings:
        finding['File'] = (
            str(pathlib.Path(finding['File']).relative_to(stage))
            if pathlib.Path(finding['File']).is_absolute()
            else finding['File']
        )
    report.write_text(json.dumps(findings, indent=2) + '\n')
summary = {
    'version': VERSION,
    'archiveSha256': expected,
    'positiveControlPassed': True,
    'reportPathPositiveControlPassed': True,
    'sourceFiles': len(manifest),
    'sourceSha256': manifest,
    'findings': len(findings),
    'exitCode': result.returncode,
    'scope': 'Git tracked and nonignored untracked current files; no git history, ignored local data, or remote scans. Values redacted. No security guarantee.',
}
(ROOT / 'reports/secret-scan-summary.json').write_text(json.dumps(summary, indent=2) + '\n')
print(json.dumps({k: v for k, v in summary.items() if k != 'sourceSha256'}))
raise SystemExit(result.returncode)
