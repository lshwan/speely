#!/usr/bin/env python3
"""One line per Orca worker worktree: agent state, branch progress, PR and CI. Read-only."""
import json
import shutil
import subprocess
import sys
import time

orcaPath = shutil.which('orca') or '/Applications/Orca.app/Contents/Resources/bin/orca'
ignoredDirtyPaths = {'.claude/settings.json'}  # local hook reordering, never committed


class CommandFailed(Exception):
    pass


def run(command, cwd=None):
    """Stdout of a command; a failure raises, so it is never mistaken for an empty answer."""
    try:
        completed = subprocess.run(command, cwd=cwd, capture_output=True, text=True)
    except OSError as error:
        raise CommandFailed(f'{command[0]}: {error}') from error
    if completed.returncode != 0:
        raise CommandFailed(f"{command[0]} {command[1]}: {completed.stderr.strip()[:200]}")
    return completed.stdout.rstrip('\n')


def minutesSince(epochSeconds):
    return int((time.time() - epochSeconds) / 60)


def agentState(worktree):
    agents = worktree.get('agents') or []
    if not agents:
        return 'no-agent' if worktree.get('liveTerminalCount', 0) == 0 else 'agent-exited'
    agent = agents[0]
    since = minutesSince(agent.get('updatedAt', time.time() * 1000) / 1000)
    return f"{agent.get('state', '?')} {since}m"


def branchProgress(path, branch):
    try:
        ahead = run(['git', 'rev-list', '--count', f'origin/dev..{branch}'], cwd=path)
        lastCommit = run(['git', 'log', '-1', '--format=%ct', branch], cwd=path)
        dirtyLines = run(['git', 'status', '--porcelain'], cwd=path).splitlines()
    except CommandFailed as error:
        return f'git FAILED ({error})'
    lastCommitAge = f'{minutesSince(int(lastCommit))}m'
    dirty = [line for line in dirtyLines if line[3:] not in ignoredDirtyPaths]
    return f'+{ahead} commits, last {lastCommitAge} ago, {len(dirty)} dirty'


def latestCheckPerName(checks):
    """A job runs once per push and once per pull_request event; only its newest run counts."""
    latest = {}
    for check in checks:
        known = latest.get(check['name'])
        if known is None or (check.get('startedAt') or '') > (known.get('startedAt') or ''):
            latest[check['name']] = check
    return list(latest.values())


def pullRequestStatus(branch):
    try:
        listing = run(['gh', 'pr', 'list', '--head', branch, '--state', 'all', '--json', 'number,state', '--limit', '1'])
    except CommandFailed as error:
        return f'PR ? (gh FAILED: {error})'
    pullRequests = json.loads(listing)
    if not pullRequests:
        return 'no PR'
    number = pullRequests[0]['number']
    try:
        checksJson = run(['gh', 'pr', 'checks', str(number), '--json', 'name,state,startedAt'])
    except CommandFailed as error:
        # A PR whose CI has not been scheduled yet makes gh exit 1 with "no checks reported".
        checksJson = ''
        if 'no checks' not in str(error):
            return f"PR #{number} {pullRequests[0]['state']} CI ? (gh FAILED: {error})"
    checks = latestCheckPerName(json.loads(checksJson)) if checksJson else []
    failing = sorted({check['name'] for check in checks if check['state'] in ('FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT')})
    pending = sum(1 for check in checks if check['state'] in ('PENDING', 'QUEUED', 'IN_PROGRESS'))
    passing = sum(1 for check in checks if check['state'] == 'SUCCESS')
    failText = f" FAIL[{','.join(failing)}]" if failing else ''
    return f"PR #{number} {pullRequests[0]['state']} CI {passing} pass {pending} pending{failText}"


def main():
    try:
        listing = json.loads(run([orcaPath, 'worktree', 'ps', '--json']))
    except CommandFailed as error:
        print(f'FAIL orca unavailable: {error}')
        return 1
    worktrees = [worktree for worktree in listing.get('result', {}).get('worktrees', []) if not worktree.get('isMainWorktree')]
    if not worktrees:
        print('no worker worktrees')
        return
    subprocess.run(['git', 'fetch', '-q', 'origin'], cwd=worktrees[0]['path'])
    for worktree in worktrees:
        branch = worktree['branch'].removeprefix('refs/heads/')
        name = worktree.get('displayName') or branch
        print(f"{name}: agent {agentState(worktree)} | {branchProgress(worktree['path'], branch)} | {pullRequestStatus(branch)}")


if __name__ == '__main__':
    sys.exit(main())
