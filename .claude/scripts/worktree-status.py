#!/usr/bin/env python3
"""One line per Orca worker worktree (agent state, branch progress, PR and CI), per open PR without one,
the worktree count against its limit, and the shared runner's CI queue. Read-only."""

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
# More worktrees than this beside the main checkout exhaust the Mac's memory.
MAX_WORKTREES = 3
RUN_LISTING_LIMIT = 50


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
    """Running past the longest job timeout. A queued check waits on the shared runner, which the
    CI queue lines report; its startedAt is only the run's creation time."""
    if check['bucket'] != 'pending' or check.get('state') == 'QUEUED':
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
            ['gh', 'pr', 'checks', str(number), '--json', 'name,bucket,state,startedAt'], cwd=path
        )
    except CommandFailed as error:
        # A PR whose CI has not been scheduled yet makes gh exit 1 with "no checks reported".
        checks_json = ''
        if 'no checks' not in str(error):
            return f'PR #{number} {pull_request["state"]} CI ? (gh FAILED: {error})'

    checks = worst_check_per_name(json.loads(checks_json)) if checks_json else []
    return f'PR #{number} {pull_request["state"]} {ci_summary(checks, commit_minutes)}'


def open_pull_requests():
    listing = run(
        ['gh', 'pr', 'list', '--state', 'open', '--json', 'number,headRefName,headRefOid']
    )
    return json.loads(listing)


def orphan_pull_request_line(pull_request):
    """An open PR whose worktree was removed after review still waits on CI and a merge."""
    number = pull_request['number']
    try:
        checks_json = run(
            ['gh', 'pr', 'checks', str(number), '--json', 'name,bucket,state,startedAt']
        )
    except CommandFailed as error:
        checks_json = ''
        if 'no checks' not in str(error):
            return f'PR #{number} (no worktree): CI ? (gh FAILED: {error})'

    checks = worst_check_per_name(json.loads(checks_json)) if checks_json else []
    return f'PR #{number} (no worktree) {pull_request["headRefName"]}: {ci_summary(checks, None)}'


def worktree_count_line():
    """Every worktree beside the main checkout counts: Orca workers, the orchestrator's own, leftovers."""
    porcelain = run(['git', 'worktree', 'list', '--porcelain'])
    paths = [
        line.removeprefix('worktree ')
        for line in porcelain.splitlines()
        if line.startswith('worktree ')
    ]
    extra = [os.path.basename(path) for path in paths[1:]]
    status = 'FAIL ' if len(extra) > MAX_WORKTREES else ''
    return f'{status}worktrees {len(extra)}/{MAX_WORKTREES} [{",".join(extra)}]'


def unfinished_runs():
    listing = run(
        [
            'gh',
            'run',
            'list',
            '--limit',
            str(RUN_LISTING_LIMIT),
            '--json',
            'databaseId,status,event,headBranch,headSha',
        ]
    )
    return [
        workflow_run
        for workflow_run in json.loads(listing)
        if workflow_run['status'] != 'completed'
    ]


def run_jobs(run_id):
    listing = run(
        ['gh', 'api', f'repos/{{owner}}/{{repo}}/actions/runs/{run_id}/jobs', '--jq', '.jobs']
    )
    return json.loads(listing)


def wasted_run_reason(workflow_run, open_heads_by_branch):
    """Why a queued or running run validates nothing a PR still needs, or None when it is wanted."""
    if workflow_run['event'] != 'pull_request':
        return f'{workflow_run["event"]} of merged code'

    open_head = open_heads_by_branch.get(workflow_run['headBranch'])
    if open_head is None:
        return 'PR merged or closed'
    if open_head != workflow_run['headSha']:
        return 'superseded by a newer push'
    return None


def ci_queue_lines(open_heads_by_branch):
    """The shared runner's queue: runs to cancel, queued job count, and the job holding the runner."""
    lines = []
    queued_jobs = 0
    running = []
    for workflow_run in unfinished_runs():
        reason = wasted_run_reason(workflow_run, open_heads_by_branch)
        label = f'run {workflow_run["databaseId"]} {workflow_run["headBranch"]}@{workflow_run["headSha"][:7]}'
        if reason:
            lines.append(f'FAIL CI waste: {label} ({reason}) — cancel it')

        for job in run_jobs(workflow_run['databaseId']):
            if job['status'] == 'queued':
                queued_jobs += 1
            elif job['status'] == 'in_progress':
                running.append((job, label))

    if not running and queued_jobs:
        lines.append(f'FAIL CI queue: {queued_jobs} jobs queued and none running (runner offline?)')
    for job, label in running:
        stuck = 'FAIL ' if is_older_than(job.get('started_at'), STUCK_CHECK_MINUTES) else ''
        started = datetime.fromisoformat(job['started_at'].replace('Z', '+00:00')).timestamp()
        lines.append(
            f'{stuck}CI running: {job["name"]} of {label} | {queued_jobs} jobs queued'
            f' | ages: job {minutes_since(started)}m'
        )
    if not running and not queued_jobs:
        lines.append('CI queue: empty')
    return lines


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
    try:
        run(['git', 'fetch', '-q', 'origin'])
    except CommandFailed as error:
        print(f'FAIL git fetch: {error} (commit counts below may be stale)')

    if not worktrees:
        print('no worker worktrees')
    for worktree in worktrees:
        print(worktree_line(worktree))

    try:
        print(worktree_count_line())
        pull_requests = open_pull_requests()
        worker_branches = {
            (worktree.get('branch') or '').removeprefix('refs/heads/') for worktree in worktrees
        }
        for pull_request in pull_requests:
            if pull_request['headRefName'] not in worker_branches:
                print(orphan_pull_request_line(pull_request))
        open_heads_by_branch = {
            pull_request['headRefName']: pull_request['headRefOid']
            for pull_request in pull_requests
        }
        for line in ci_queue_lines(open_heads_by_branch):
            print(line)
    except CommandFailed as error:
        print(f'FAIL gh/git: {error}')
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
