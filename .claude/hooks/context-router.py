"""UserPromptSubmit hook: ask Jev which subagent owns the prompt and which rules, skills and docs apply to it."""

import http.client
import json
import os
import pathlib
import re
import sys
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Callable, List, Optional, Tuple

ENDPOINT = 'https://api.typesafe.ai/v1/systemone'
TIMEOUT_SECONDS = 3.0
NO_AGENT = 'none'
# An owner is surfaced when its share of the agent Choice reaches this.
AGENT_PROBABILITY_FLOOR = 0.2
# A rule, skill or doc is surfaced when its Noul reaches this.
RELEVANCE_GATE = 0.5
# Hook context beyond this risks truncation; the lowest-ranked pointers are dropped first.
CONTEXT_LIMIT_CHARACTERS = 9500
PREVIOUS_MESSAGE_CHARACTERS = 1500
TRANSCRIPT_TAIL_BYTES = 2_000_000
DESCRIPTION_PREVIEW_CHARACTERS = 160
HEADING_SUMMARY_CHARACTERS = 400
BLOCK_SCALAR_MARKERS = ('>', '|', '>-', '|-', '>+', '|+')

RELEVANCE_QUESTION = (
    'Does `document` state a rule, trap, or fact that directly constrains the specific action '
    '`user_prompt` asks for (given `previous_assistant_message`)?'
)
RELEVANCE_CRITERIA = {
    'true': 'Following or ignoring this document would change how that exact request is carried out: which tool or '
    'agent, which path, which data, what to check, or what to report.',
    'false': 'Same project or topic but a different task, or general background that would not change any step of '
    'this request.',
}


@dataclass(frozen=True)
class ContextDocument:
    kind: str
    name: str
    description: str
    path: pathlib.Path


def project_root() -> pathlib.Path:
    return pathlib.Path(os.environ.get('CLAUDE_PROJECT_DIR', '.'))


def claude_home() -> pathlib.Path:
    return pathlib.Path.home() / '.claude'


def frontmatter_field(text: str, field: str) -> Optional[str]:
    """One frontmatter value, including a YAML block scalar or a JSON-quoted string."""
    parts = text.split('---', 2)
    if not text.startswith('---') or len(parts) < 3:
        return None

    lines = parts[1].splitlines()
    for index, line in enumerate(lines):
        match = re.match(rf'^{field}:\s*(.*)$', line)
        if match is None:
            continue
        field_value = match.group(1).strip()
        if field_value in BLOCK_SCALAR_MARKERS or not field_value:
            return block_scalar(lines[index + 1 :])
        if field_value.startswith('"'):
            return json_quoted(field_value)
        return field_value
    return None


def block_scalar(following_lines: List[str]) -> Optional[str]:
    """The indented lines after a block-scalar marker, joined into one line."""
    continued = []
    for following in following_lines:
        if following and not following[0].isspace():
            break
        continued.append(following.strip())
    return ' '.join(part for part in continued if part) or None


def json_quoted(field_value: str) -> str:
    try:
        return json.loads(field_value)
    except json.JSONDecodeError:
        return field_value.strip('"')


def heading_summary(text: str) -> Optional[str]:
    """For a rule without a description: its title plus first paragraph."""
    if text.startswith('---'):
        text = text.split('---', 2)[-1]
    title = None
    paragraph = []
    for line in text.splitlines():
        stripped = line.strip()
        if title is None:
            if stripped.startswith('#'):
                title = stripped.lstrip('#').strip()
            continue
        if not stripped:
            if paragraph:
                break
            continue
        if stripped.startswith('#'):
            break
        paragraph.append(stripped)

    if title is None:
        return None
    return f'{title}: {" ".join(paragraph)}'[:HEADING_SUMMARY_CHARACTERS]


def read_text(path: pathlib.Path) -> Optional[str]:
    try:
        return path.read_text(encoding='utf-8')
    except (OSError, UnicodeDecodeError):
        return None


def collect(
    kind: str,
    paths: List[pathlib.Path],
    name_of: Callable[[pathlib.Path, str], Optional[str]],
    describe: Callable[[str], Optional[str]],
) -> List[ContextDocument]:
    documents = []
    seen = set()
    for path in paths:
        text = read_text(path)
        if text is None:
            continue

        name = name_of(path, text)
        description = describe(text)
        if not name or not description or name in seen:
            continue
        seen.add(name)
        if is_invoked_only_by_name(text):
            continue
        documents.append(ContextDocument(kind, name, description, path))
    return documents


def is_invoked_only_by_name(text: str) -> bool:
    """A skill or agent marked `disable-model-invocation: true` runs only when a person or skill names it."""
    return frontmatter_field(text, 'disable-model-invocation') == 'true'


def agent_documents() -> List[ContextDocument]:
    """Project agents first, so they shadow a user-level agent of the same name."""
    paths = [
        path
        for directory in (project_root() / '.claude' / 'agents', claude_home() / 'agents')
        if directory.is_dir()
        for path in sorted(directory.glob('*.md'))
    ]
    return collect(
        'agent',
        paths,
        lambda path, text: frontmatter_field(text, 'name'),
        lambda text: frontmatter_field(text, 'description'),
    )


def rule_documents() -> List[ContextDocument]:
    paths = [
        path
        for directory in (project_root() / '.claude' / 'rules', claude_home() / 'rules')
        if directory.is_dir()
        for path in sorted(directory.glob('*.md'))
    ]
    return collect(
        'rule',
        paths,
        lambda path, text: path.stem,
        lambda text: frontmatter_field(text, 'description') or heading_summary(text),
    )


def project_doc_documents() -> List[ContextDocument]:
    """The project's markdown docs, named by their path under docs/ so same-named files stay distinct."""
    directory = project_root() / 'docs'
    paths = sorted(directory.rglob('*.md')) if directory.is_dir() else []
    return collect(
        'doc',
        paths,
        lambda path, text: str(path.relative_to(directory)),
        lambda text: frontmatter_field(text, 'description') or heading_summary(text),
    )


def skill_documents() -> List[ContextDocument]:
    paths = [
        path
        for directory in (project_root() / '.claude' / 'skills', claude_home() / 'skills')
        if directory.is_dir()
        for path in sorted(directory.glob('*/SKILL.md'))
    ]
    return collect(
        'skill',
        paths,
        lambda path, text: frontmatter_field(text, 'name') or path.parent.name,
        lambda text: frontmatter_field(text, 'description'),
    )


def previous_assistant_message(transcript_path: Optional[str]) -> str:
    """The last assistant text in the transcript, so a short follow-up keeps its referent."""
    if not isinstance(transcript_path, str) or not transcript_path:
        return ''
    try:
        with open(transcript_path, 'rb') as transcript:
            transcript.seek(0, os.SEEK_END)
            transcript.seek(max(0, transcript.tell() - TRANSCRIPT_TAIL_BYTES))
            lines = transcript.read().decode('utf-8', errors='ignore').splitlines()
    except OSError:
        return ''

    for line in reversed(lines):
        try:
            entry = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not isinstance(entry, dict) or entry.get('type') != 'assistant':
            continue

        message = entry.get('message')
        content = message.get('content') if isinstance(message, dict) else None
        if not isinstance(content, list):
            continue
        texts = [
            part.get('text', '')
            for part in content
            if isinstance(part, dict) and part.get('type') == 'text'
        ]
        text = '\n'.join(texts).strip()
        if text:
            return text[-PREVIOUS_MESSAGE_CHARACTERS:]
    return ''


def build_questions(agents: List[ContextDocument], documents: List[ContextDocument]) -> dict:
    questions = {}
    if agents:
        criteria = {agent.name: agent.description for agent in agents}
        criteria[NO_AGENT] = 'No subagent is needed; the main session handles it directly.'
        questions['owner'] = {
            'type': 'choice',
            'instructions': 'Which subagent should handle `user_prompt`?',
            'criteria': criteria,
        }

    for index, document in enumerate(documents):
        questions[f'd{index}'] = {
            'type': 'noul',
            'criteria': RELEVANCE_CRITERIA,
            'instructions': {'document': document.description, 'question': RELEVANCE_QUESTION},
        }
    return questions


def ask_jev(state: dict, questions: dict, api_key: str) -> dict:
    request_body = {'state': state, 'model': 'jev-latest', 'questions': questions}
    request = urllib.request.Request(
        ENDPOINT,
        data=json.dumps(request_body).encode('utf-8'),
        headers={'Authorization': f'Bearer {api_key}', 'Content-Type': 'application/json'},
    )
    with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
        return json.load(response)['answers']


def owner_line(answer: Optional[dict]) -> Optional[str]:
    if not answer or answer.get('choice') == NO_AGENT:
        return None

    ranked = sorted(answer.get('probabilities', {}).items(), key=lambda item: item[1], reverse=True)
    owners = [
        f'{name} {probability:.2f}'
        for name, probability in ranked
        if name != NO_AGENT and probability >= AGENT_PROBABILITY_FLOOR
    ]
    if not owners:
        return None
    return (
        f'Likely subagent owner(s): {", ".join(owners)} (confidence {answer.get("confidence", 0.0):.2f}). '
        f'If one applies, delegate per .claude/rules/code-generation-loop.md instead of running its steps yourself.'
    )


def pointer_section(pointed: List[Tuple[float, ContextDocument]]) -> Optional[str]:
    """Skills as names to invoke; rules and docs as file names under their directory."""
    skills = [
        f'- {document.name} ({probability:.2f}): {document.description[:DESCRIPTION_PREVIEW_CHARACTERS]}'
        for probability, document in pointed
        if document.kind == 'skill'
    ]
    files_by_directory = {}
    for probability, document in pointed:
        if document.kind != 'skill':
            files_by_directory.setdefault(document.path.parent, []).append(
                f'- [{document.kind}] {document.path.name} ({probability:.2f}): {document.description[:DESCRIPTION_PREVIEW_CHARACTERS]}'
            )

    blocks = [
        f'{directory}/\n' + '\n'.join(lines) for directory, lines in files_by_directory.items()
    ]
    if skills:
        blocks.append('Skills (invoke with the Skill tool):\n' + '\n'.join(skills))
    if not blocks:
        return None
    return 'Relevant context (re-read before acting):\n' + '\n'.join(blocks)


def format_context(answers: dict, documents: List[ContextDocument]) -> Optional[str]:
    pointed = sorted(
        (
            (answers[f'd{index}']['noul'], document)
            for index, document in enumerate(documents)
            if answers[f'd{index}']['noul'] >= RELEVANCE_GATE
        ),
        key=lambda item: item[0],
        reverse=True,
    )
    owner = owner_line(answers.get('owner'))

    while True:
        parts = [part for part in [owner, pointer_section(pointed)] if part]
        if not parts:
            return None
        context = '[context-router, advisory, ranked by Jev]\n' + '\n\n'.join(parts)
        if len(context) <= CONTEXT_LIMIT_CHARACTERS or not pointed:
            break
        pointed.pop()
    return context[:CONTEXT_LIMIT_CHARACTERS]


def main() -> int:
    """Fail open: any failure leaves the prompt untouched."""
    try:
        context = route(json.load(sys.stdin))
    except (
        urllib.error.URLError,
        http.client.HTTPException,
        OSError,
        KeyError,
        ValueError,
        AttributeError,
        TypeError,
    ):
        return 0

    if context:
        print(
            json.dumps(
                {
                    'hookSpecificOutput': {
                        'hookEventName': 'UserPromptSubmit',
                        'additionalContext': context,
                    }
                }
            )
        )
    return 0


def route(hook_input: dict) -> Optional[str]:
    api_key = os.environ.get('TYPESAFE_API_KEY')
    prompt = hook_input.get('prompt', '').strip()
    if not api_key or not prompt:
        return None

    agents = agent_documents()
    documents = rule_documents() + project_doc_documents() + skill_documents()
    if not agents and not documents:
        return None

    state = {'user_prompt': prompt}
    previous = previous_assistant_message(hook_input.get('transcript_path'))
    if previous:
        state['previous_assistant_message'] = previous
    return format_context(ask_jev(state, build_questions(agents, documents), api_key), documents)


if __name__ == '__main__':
    sys.exit(main())

x=1
