#!/usr/bin/env python3
"""One line per Orca worker worktree: agent state, branch progress, PR and CI. Read-only."""
import json
import subprocess
import sys
import time

orcaPath = '/Applications/Orca.app/Contents/Resources/bin/orca'
ignoredDirtyPaths = {'.claude/settings.json'}  # local hook reordering, never committed


def run(command, cwd=None):
    completed = subprocess.run(command, cwd=cwd, capture_output=True, text=True)
    return completed.stdout.rstrip('\n') if completed.returncode == 0 else ''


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
    ahead = run(['git', 'rev-list', '--count', f'origin/dev..{branch}'], cwd=path) or '?'
    lastCommit = run(['git', 'log', '-1', '--format=%ct', branch], cwd=path)
    lastCommitAge = f'{minutesSince(int(lastCommit))}m' if lastCommit else '?'
    dirtyLines = run(['git', 'status', '--porcelain'], cwd=path).splitlines()
    dirty = [line for line in dirtyLines if line[3:] not in ignoredDirtyPaths]
    return f'+{ahead} commits, last {lastCommitAge} ago, {len(dirty)} dirty'


def pullRequestStatus(branch):
    listing = run(['gh', 'pr', 'list', '--head', branch, '--state', 'all', '--json', 'number,state', '--limit', '1'])
    pullRequests = json.loads(listing) if listing else []
    if not pullRequests:
        return 'no PR'
    number = pullRequests[0]['number']
    checksJson = run(['gh', 'pr', 'checks', str(number), '--json', 'name,state'])
    checks = json.loads(checksJson) if checksJson else []
    failing = sorted({check['name'] for check in checks if check['state'] in ('FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT')})
    pending = sum(1 for check in checks if check['state'] in ('PENDING', 'QUEUED', 'IN_PROGRESS'))
    passing = sum(1 for check in checks if check['state'] == 'SUCCESS')
    failText = f" FAIL[{','.join(failing)}]" if failing else ''
    return f"PR #{number} {pullRequests[0]['state']} CI {passing} pass {pending} pending{failText}"


def main():
    listing = json.loads(run([orcaPath, 'worktree', 'ps', '--json']) or '{}')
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
