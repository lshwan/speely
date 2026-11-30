import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';

const routerPath = resolve('.claude/hooks/context-router.py');

const catalogueScript = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location('router', sys.argv[1])
router = importlib.util.module_from_spec(spec)
spec.loader.exec_module(router)
print(json.dumps({
    'agents': [document.name for document in router.agent_documents()],
    'skills': [document.name for document in router.skill_documents()],
}))
`;

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function writeMarkdown(path: string, frontmatterLines: readonly string[]): void {
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, ['---', ...frontmatterLines, '---', '', '# Body', ''].join('\n'));
}

function routerCatalogue(projectRoot: string, homeDirectory: string): unknown {
  const run = spawnSync('python3', ['-c', catalogueScript, routerPath], {
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectRoot, HOME: homeDirectory },
  });
  expect(run.stderr).toBe('');
  return JSON.parse(run.stdout);
}

it('leaves skills and agents marked disable-model-invocation out of the catalogue', () => {
  const root = mkdtempSync(join(tmpdir(), 'speely-context-router-'));
  temporaryRoots.push(root);
  const projectRoot = join(root, 'project');
  const homeDirectory = join(root, 'home');
  writeMarkdown(join(projectRoot, '.claude/skills/manual-skill/SKILL.md'), [
    'name: manual-skill',
    'description: Only by slash command.',
    'disable-model-invocation: true',
  ]);
  writeMarkdown(join(projectRoot, '.claude/skills/model-skill/SKILL.md'), [
    'name: model-skill',
    'description: The model may pick this.',
  ]);
  writeMarkdown(join(projectRoot, '.claude/agents/manual-agent.md'), [
    'name: manual-agent',
    'description: Spawned only by a skill that names it.',
    'disable-model-invocation: true',
  ]);
  writeMarkdown(join(projectRoot, '.claude/agents/owner-agent.md'), [
    'name: owner-agent',
    'description: Owns reviews.',
  ]);
  writeMarkdown(join(homeDirectory, '.claude/skills/manual-skill/SKILL.md'), [
    'name: manual-skill',
    'description: A user-level skill the project skill of the same name shadows.',
  ]);

  expect(routerCatalogue(projectRoot, homeDirectory)).toEqual({
    agents: ['owner-agent'],
    skills: ['model-skill'],
  });
});
