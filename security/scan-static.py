"""Local static policy scan; no login, remote rules, metrics, or source upload."""

import hashlib, json, os, pathlib, subprocess

ROOT = pathlib.Path(__file__).resolve().parents[1]
report = ROOT / 'reports/static-analysis.json'
summary = ROOT / 'reports/static-analysis-summary.json'
report.parent.mkdir(exist_ok=True)
for output in (report, summary):
    output.unlink(missing_ok=True)
binary = os.environ.get('SPEELY_SEMGREP_BIN', 'semgrep')
env = {k: v for k, v in os.environ.items() if k != 'SEMGREP_APP_TOKEN'}
env.update(SEMGREP_SEND_METRICS='off', SEMGREP_ENABLE_VERSION_CHECK='0')
common = ['--config', 'security/semgrep.yml', '--metrics=off', '--disable-version-check']
version = subprocess.check_output([binary, '--version'], env=env, text=True, cwd=ROOT).strip()
if version != '1.176.1':
    raise RuntimeError('Expected pinned Semgrep 1.176.1')
control = subprocess.run(
    [binary, '--test', *common, 'security/semgrep-fixtures.tsx'], env=env, cwd=ROOT
)
if control.returncode:
    raise RuntimeError('Static policy positive/negative controls failed')
files = sorted(
    p
    for directory in ('app', 'domain', 'server', 'db')
    for p in (ROOT / directory).rglob('*')
    if p.is_file() and p.suffix in ('.ts', '.tsx', '.js', '.jsx')
)
hashes = {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in files}
result = subprocess.run(
    [
        binary,
        'scan',
        *common,
        '--strict',
        '--error',
        '--json',
        '--output',
        str(report),
        'app',
        'domain',
        'server',
        'db',
    ],
    env=env,
    cwd=ROOT,
    stdout=subprocess.DEVNULL,
)
if result.returncode not in (0, 1):
    raise RuntimeError('Static scan execution failed')
r = json.loads(report.read_text())
if r.get('errors'):
    raise RuntimeError('Static scan reported analysis errors')
if set(r['paths']['scanned']) != set(hashes):
    raise RuntimeError('Static scan did not cover all intended code files')
if any(hashlib.sha256((ROOT / p).read_bytes()).hexdigest() != sha for p, sha in hashes.items()):
    raise RuntimeError('Sources changed during static scan')
summary.write_text(
    json.dumps(
        {
            'version': version,
            'ruleGroups': 5,
            'positiveAndNegativeControlsPassed': True,
            'scannedFiles': len(hashes),
            'sourceSha256': hashes,
            'findings': len(r['results']),
            'exitCode': result.returncode,
            'scope': 'Five local syntactic policies in app/domain/server/db TS/JS; no interprocedural taint, native code, dependencies, secrets, or full security assurance',
        },
        indent=2,
    )
    + '\n'
)
print('Static policy scan:', len(hashes), 'files,', len(r['results']), 'findings')
raise SystemExit(result.returncode)
