#!/usr/bin/env python3
"""One line per Orca worker worktree: agent state, branch progress, PR and CI. Read-only."""

import json
import os
import shutil
import subprocess
import sys
import time
from datetime import datetime

ORCA_PATH = shutil.which('orca') or '/Applications/Orca.app/Contents/Resources/bin/orca'
# The trail installer reorders hooks locally; that change is never committed.
IGNORED_DIRTY_PATHS = {'.claude/settings.json'}
FAILED_AGENT_STATES = {'exited', 'failed', 'blocked', 'waiting'}
# The longest job timeout in .github/workflows/check.yml.
STUCK_CHECK_MINUTES = 60
BUCKET_SEVERITY = {'fail': 4, 'cancel': 4, 'pending': 3, 'pass': 2, 'skipping': 1}
UNKNOWN_BUCKET_SEVERITY = 4
ERROR_DETAIL_CHARACTERS = 200
SECONDS_PER_MINUTE = 60
MILLISECONDS_PER_SECOND = 1000


class CommandFailed(Exception):
    pass


def run(command, cwd=None):
    """Stdout of a command; a failure raises, so it is never mistaken for an empty answer."""
    try:
        completed = subprocess.run(command, cwd=cwd, capture_output=True, text=True)
    except OSError as error:
        raise CommandFailed(f'{command[0]}: {error}') from error

    if completed.returncode != 0:
        error_detail = ' '.join(completed.stderr.split())[:ERROR_DETAIL_CHARACTERS]
        raise CommandFailed(f'{command[0]} {command[1]}: {error_detail}')

    return completed.stdout.rstrip('\n')


def minutes_since(epoch_seconds):
    return int((time.time() - epoch_seconds) / SECONDS_PER_MINUTE)


def agent_state(worktree):
    """The agent's state and how long it has held it; a worker with no live agent counts as exited."""
    agents = worktree.get('agents') or []
    if not agents:
        return 'exited', None

    agent = agents[0]
    updated_at_ms = agent.get('updatedAt', time.time() * MILLISECONDS_PER_SECOND)
    return agent.get('state', '?'), minutes_since(updated_at_ms / MILLISECONDS_PER_SECOND)


def branch_progress(path, branch):
    """Commits ahead of origin/dev and dirty files (stable), plus the last commit's age in minutes."""
    try:
        ahead = run(['git', 'rev-list', '--count', f'origin/dev..{branch}'], cwd=path)
        last_commit_seconds = run(['git', 'log', '-1', '--format=%ct', branch], cwd=path)
        status_lines = run(['git', 'status', '--porcelain'], cwd=path).splitlines()
    except CommandFailed as error:
        return f'git FAILED ({error})', None

    dirty = [line for line in status_lines if line[3:] not in IGNORED_DIRTY_PATHS]
    return f'+{ahead} commits, {len(dirty)} dirty', minutes_since(int(last_commit_seconds))


def check_severity(check):
    return BUCKET_SEVERITY.get(check['bucket'], UNKNOWN_BUCKET_SEVERITY)


def worst_check_per_name(checks):
    """A check can have several runs (re-runs, push and pull_request events); the worse one counts.
    A cancelled run beside another run of the same check was superseded, not failed."""
    runs_by_name = {}
    for check in checks:
        runs_by_name.setdefault(check['name'], []).append(check)

    worst = []
    for check_runs in runs_by_name.values():
        live_runs = [check for check in check_runs if check['bucket'] != 'cancel'] or check_runs
        worst.append(max(live_runs, key=check_severity))
    return worst


def has_started(timestamp):
    return bool(timestamp) and not timestamp.startswith('0001-')


def is_older_than(timestamp, minutes):
    if not has_started(timestamp):
        return False

    started = datetime.fromisoformat(timestamp.replace('Z', '+00:00')).timestamp()
    return minutes_since(started) > minutes


def is_pending_too_long(check, commit_minutes):
    """Pending past the longest job timeout; a queued check has no start time, so the last commit's age bounds it."""
    if check['bucket'] != 'pending':
        return False
    if has_started(check.get('startedAt')):
        return is_older_than(check.get('startedAt'), STUCK_CHECK_MINUTES)

    return commit_minutes is not None and commit_minutes > STUCK_CHECK_MINUTES


def latest_pull_request(path, branch):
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
    pull_requests = json.loads(listing)
    return pull_requests[0] if pull_requests else None


def ci_summary(checks, commit_minutes):
    failing = sorted(
        check['name']
        for check in checks
        if check['bucket'] in ('fail', 'cancel') or check['bucket'] not in BUCKET_SEVERITY
    )
    pending = sum(1 for check in checks if check['bucket'] == 'pending')
    stuck = sorted(check['name'] for check in checks if is_pending_too_long(check, commit_minutes))
    passing = sum(1 for check in checks if check['bucket'] in ('pass', 'skipping'))

    fail_text = f' FAIL[{",".join(failing)}]' if failing else ''
    if stuck:
        fail_text += f' FAIL stuck>{STUCK_CHECK_MINUTES}m[{",".join(stuck)}]'
    return f'CI {passing} pass {pending} pending{fail_text}'


def pull_request_status(path, branch, commit_minutes):
    try:
        pull_request = latest_pull_request(path, branch)
    except CommandFailed as error:
        return f'PR ? (gh FAILED: {error})'
    if pull_request is None:
        return 'no PR'

    number = pull_request['number']
    try:
        checks_json = run(
            ['gh', 'pr', 'checks', str(number), '--json', 'name,bucket,startedAt'], cwd=path
        )
    except CommandFailed as error:
        # A PR whose CI has not been scheduled yet makes gh exit 1 with "no checks reported".
        checks_json = ''
        if 'no checks' not in str(error):
            return f'PR #{number} {pull_request["state"]} CI ? (gh FAILED: {error})'

    checks = worst_check_per_name(json.loads(checks_json)) if checks_json else []
    return f'PR #{number} {pull_request["state"]} {ci_summary(checks, commit_minutes)}'


def this_repo_id(worktrees):
    """Orca lists every repo it manages; keep the one whose main checkout owns this script's git directory."""
    common_directory = run(
        ['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'],
        cwd=os.path.dirname(os.path.abspath(__file__)),
    )
    main_path = os.path.realpath(os.path.dirname(common_directory))
    return next(
        (
            worktree.get('repoId')
            for worktree in worktrees
            if worktree.get('isMainWorktree')
            and worktree.get('repoId')
            and os.path.realpath(worktree.get('path', '')) == main_path
        ),
        None,
    )


def is_incomplete_listing(listing_result):
    return (
        listing_result is None
        or listing_result.get('truncated')
        or (listing_result.get('hostScope') or {}).get('omittedHostIds')
    )


def worktree_line(worktree):
    branch = (worktree.get('branch') or '').removeprefix('refs/heads/')
    name = worktree.get('displayName') or worktree['path']
    if not branch:
        return f'{name}: FAIL detached HEAD (rebase in progress?)'

    state, state_minutes = agent_state(worktree)
    if state in FAILED_AGENT_STATES:
        state = f'FAIL {state}'

    progress, commit_minutes = branch_progress(worktree['path'], branch)
    pull_request = pull_request_status(worktree['path'], branch, commit_minutes)
    ages = f'agent {state_minutes}m, last commit {commit_minutes}m'
    return f'{name}: agent {state} | {progress} | {pull_request} | ages: {ages}'


def main():
    """Prints stable fields first and ages last, so a tick compares targets on everything before `| ages`."""
    try:
        listing = json.loads(run([ORCA_PATH, 'worktree', 'ps', '--json']))
    except CommandFailed as error:
        print(f'FAIL orca unavailable: {error}')
        return 1

    listing_result = listing.get('result')
    if is_incomplete_listing(listing_result):
        print('FAIL orca listing incomplete (missing result, truncated, or hosts omitted)')
        return 1

    try:
        repo_id = this_repo_id(listing_result.get('worktrees', []))
    except CommandFailed as error:
        print(f'FAIL git: {error}')
        return 1
    if repo_id is None:
        print("FAIL orca: this repo's main worktree not found in the listing")
        return 1

    worktrees = [
        worktree
        for worktree in listing_result.get('worktrees', [])
        if worktree.get('repoId') == repo_id and not worktree.get('isMainWorktree')
    ]
    if not worktrees:
        print('no worker worktrees')
        return 0

    try:
        run(['git', 'fetch', '-q', 'origin'], cwd=worktrees[0]['path'])
    except CommandFailed as error:
        print(f'FAIL git fetch: {error} (commit counts below may be stale)')

    for worktree in worktrees:
        print(worktree_line(worktree))
    return 0


if __name__ == '__main__':
    sys.exit(main())
