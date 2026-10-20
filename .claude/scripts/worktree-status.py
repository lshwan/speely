#!/usr/bin/env python3
"""One line per Orca worker worktree: agent state, branch progress, PR and CI. Read-only."""

import json
import os
import shutil
import subprocess
import sys
import time
from datetime import datetime

orcaPath = shutil.which('orca') or '/Applications/Orca.app/Contents/Resources/bin/orca'
ignoredDirtyPaths = {'.claude/settings.json'}  # local hook reordering, never committed
failedAgentStates = {'exited', 'failed', 'blocked', 'waiting'}
stuckCheckMinutes = 60  # the longest job timeout in .github/workflows/check.yml


class CommandFailed(Exception):
    pass


def run(command, cwd=None):
    """Stdout of a command; a failure raises, so it is never mistaken for an empty answer."""
    try:
        completed = subprocess.run(command, cwd=cwd, capture_output=True, text=True)
    except OSError as error:
        raise CommandFailed(f'{command[0]}: {error}') from error
    if completed.returncode != 0:
        raise CommandFailed(
            f'{command[0]} {command[1]}: {" ".join(completed.stderr.split())[:200]}'
        )
    return completed.stdout.rstrip('\n')


def minutesSince(epochSeconds):
    return int((time.time() - epochSeconds) / 60)


def agentState(worktree):
    """The agent's state and how long it has held it; a worker with no live agent counts as exited."""
    agents = worktree.get('agents') or []
    if not agents:
        return 'exited', None
    agent = agents[0]
    return agent.get('state', '?'), minutesSince(agent.get('updatedAt', time.time() * 1000) / 1000)


def branchProgress(path, branch):
    """Commits ahead of origin/dev and dirty files (stable), plus the last commit's age in minutes."""
    try:
        ahead = run(['git', 'rev-list', '--count', f'origin/dev..{branch}'], cwd=path)
        lastCommit = run(['git', 'log', '-1', '--format=%ct', branch], cwd=path)
        dirtyLines = run(['git', 'status', '--porcelain'], cwd=path).splitlines()
    except CommandFailed as error:
        return f'git FAILED ({error})', None
    dirty = [line for line in dirtyLines if line[3:] not in ignoredDirtyPaths]
    return f'+{ahead} commits, {len(dirty)} dirty', minutesSince(int(lastCommit))


bucketSeverity = {'fail': 4, 'cancel': 4, 'pending': 3, 'pass': 2, 'skipping': 1}


def worstCheckPerName(checks):
    """A check can have several runs (re-runs, push and pull_request events); the worse one counts.
    A cancelled run beside another run of the same check was superseded, not failed."""
    runsByName = {}
    for check in checks:
        runsByName.setdefault(check['name'], []).append(check)
    worst = []
    for runs in runsByName.values():
        live = [run for run in runs if run['bucket'] != 'cancel'] or runs
        worst.append(max(live, key=lambda run: bucketSeverity.get(run['bucket'], 4)))
    return worst


def hasStarted(timestamp):
    return bool(timestamp) and not timestamp.startswith('0001-')


def isOlderThan(timestamp, minutes):
    if not hasStarted(timestamp):
        return False
    started = datetime.fromisoformat(timestamp.replace('Z', '+00:00')).timestamp()
    return minutesSince(started) > minutes


def pullRequestStatus(path, branch, commitMinutes):
    try:
        listing = run(
            [
                'gh',
                'pr',
                'list',
                '--head',
                branch,
                '--state',
                'all',
                '--json',
                'number,state',
                '--limit',
                '1',
            ],
            cwd=path,
        )
    except CommandFailed as error:
        return f'PR ? (gh FAILED: {error})'
    pullRequests = json.loads(listing)
    if not pullRequests:
        return 'no PR'
    number = pullRequests[0]['number']
    try:
        checksJson = run(
            ['gh', 'pr', 'checks', str(number), '--json', 'name,bucket,startedAt'], cwd=path
        )
    except CommandFailed as error:
        # A PR whose CI has not been scheduled yet makes gh exit 1 with "no checks reported".
        checksJson = ''
        if 'no checks' not in str(error):
            return f'PR #{number} {pullRequests[0]["state"]} CI ? (gh FAILED: {error})'
    checks = worstCheckPerName(json.loads(checksJson)) if checksJson else []
    failing = sorted(
        check['name']
        for check in checks
        if check['bucket'] in ('fail', 'cancel') or check['bucket'] not in bucketSeverity
    )
    pending = sum(1 for check in checks if check['bucket'] == 'pending')
    stuck = sorted(check['name'] for check in checks if isPendingTooLong(check, commitMinutes))
    passing = sum(1 for check in checks if check['bucket'] in ('pass', 'skipping'))
    failText = f' FAIL[{",".join(failing)}]' if failing else ''
    if stuck:
        failText += f' FAIL stuck>{stuckCheckMinutes}m[{",".join(stuck)}]'
    return f'PR #{number} {pullRequests[0]["state"]} CI {passing} pass {pending} pending{failText}'


def thisRepoId(worktrees):
    """Orca lists every repo it manages; keep the one whose main checkout owns this script's git directory."""
    commonDir = run(
        ['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'],
        cwd=os.path.dirname(os.path.abspath(__file__)),
    )
    mainPath = os.path.realpath(os.path.dirname(commonDir))
    return next(
        (
            worktree.get('repoId')
            for worktree in worktrees
            if worktree.get('isMainWorktree')
            and worktree.get('repoId')
            and os.path.realpath(worktree.get('path', '')) == mainPath
        ),
        None,
    )


def isPendingTooLong(check, commitMinutes):
    """Pending past the longest job timeout; a queued check has no start time, so the last commit's age bounds it."""
    if check['bucket'] != 'pending':
        return False
    if hasStarted(check.get('startedAt')):
        return isOlderThan(check.get('startedAt'), stuckCheckMinutes)
    return commitMinutes is not None and commitMinutes > stuckCheckMinutes


def main():
    """Prints stable fields first and ages last, so a tick compares targets on everything before `| ages`."""
    try:
        listing = json.loads(run([orcaPath, 'worktree', 'ps', '--json']))
    except CommandFailed as error:
        print(f'FAIL orca unavailable: {error}')
        return 1
    result = listing.get('result')
    if (
        result is None
        or result.get('truncated')
        or (result.get('hostScope') or {}).get('omittedHostIds')
    ):
        print('FAIL orca listing incomplete (missing result, truncated, or hosts omitted)')
        return 1
    try:
        repoId = thisRepoId(result.get('worktrees', []))
    except CommandFailed as error:
        print(f'FAIL git: {error}')
        return 1
    if repoId is None:
        print("FAIL orca: this repo's main worktree not found in the listing")
        return 1
    worktrees = [
        worktree
        for worktree in result.get('worktrees', [])
        if worktree.get('repoId') == repoId and not worktree.get('isMainWorktree')
    ]
    if not worktrees:
        print('no worker worktrees')
        return 0
    try:
        run(['git', 'fetch', '-q', 'origin'], cwd=worktrees[0]['path'])
    except CommandFailed as error:
        print(f'FAIL git fetch: {error} (commit counts below may be stale)')
    for worktree in worktrees:
        branch = (worktree.get('branch') or '').removeprefix('refs/heads/')
        name = worktree.get('displayName') or worktree['path']
        if not branch:
            print(f'{name}: FAIL detached HEAD (rebase in progress?)')
            continue
        state, stateMinutes = agentState(worktree)
        if state in failedAgentStates:
            state = f'FAIL {state}'
        progress, commitMinutes = branchProgress(worktree['path'], branch)
        ages = f'agent {stateMinutes}m, last commit {commitMinutes}m'
        print(
            f'{name}: agent {state} | {progress} | {pullRequestStatus(worktree["path"], branch, commitMinutes)} | ages: {ages}'
        )
    return 0


if __name__ == '__main__':
    sys.exit(main())
