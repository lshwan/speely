import { z } from 'zod';

/** The parts of Claude Code's stream-json init event that say what the session loaded. */
const initEventSchema = z
  .object({
    type: z.literal('system'),
    subtype: z.literal('init'),
    cwd: z.string(),
    tools: z.array(z.string()),
    mcp_servers: z.array(z.unknown()).default([]),
    plugins: z.array(z.unknown()).default([]),
    skills: z.array(z.unknown()).default([]),
    model: z.string().optional(),
    permissionMode: z.string().optional(),
    memory_paths: z.unknown().optional(),
    additional_directories: z.unknown().optional(),
  })
  .loose();

export type LoadedContext = {
  cwd: string;
  tools: ReadonlyArray<string>;
  mcpServers: ReadonlyArray<unknown>;
  plugins: ReadonlyArray<unknown>;
  skills: ReadonlyArray<unknown>;
  model?: string;
  permissionMode?: string;
  memoryPaths: unknown;
  additionalDirectories: unknown;
};

export type BlindnessExpectation = {
  workspaceDirectory: string;
  allowedTools: ReadonlySet<string>;
  /** Paths whose mention in the init event means the session can see them: the repository, the real home's Claude config. */
  forbiddenPaths: ReadonlyArray<string>;
};

export type BlindnessVerdict =
  | { type: 'blind'; loaded: LoadedContext }
  | { type: 'not-blind'; loaded: LoadedContext | undefined; problems: ReadonlyArray<string> };

/** Words that only appear in an init event when memory or instruction files were loaded. */
const contextFileMarkers = ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', 'MEMORY.md'] as const;

/** Absent, null, '', or an array or object holding only such values: no path in it. */
function isEmpty(field: unknown): boolean {
  if (field === undefined || field === null || field === '') return true;
  if (Array.isArray(field)) return field.every(isEmpty);
  return typeof field === 'object' && Object.values(field).every(isEmpty);
}

function problemsOf(
  loaded: LoadedContext,
  serialized: string,
  expectation: BlindnessExpectation,
): string[] {
  const extraTools = loaded.tools.filter(tool => !expectation.allowedTools.has(tool));
  return [
    loaded.cwd === expectation.workspaceDirectory
      ? undefined
      : `cwd is ${loaded.cwd}, not the blind workspace`,
    extraTools.length === 0
      ? undefined
      : `tools beyond the phone and workspace files: ${extraTools.join(', ')}`,
    loaded.mcpServers.length === 0 ? undefined : `${loaded.mcpServers.length} MCP servers loaded`,
    loaded.plugins.length === 0 ? undefined : `${loaded.plugins.length} plugins loaded`,
    loaded.skills.length === 0 ? undefined : `${loaded.skills.length} skills loaded`,
    loaded.permissionMode === 'dontAsk'
      ? undefined
      : `permission mode is ${loaded.permissionMode ?? 'unreported'}, not dontAsk`,
    isEmpty(loaded.memoryPaths) ? undefined : 'memory paths are loaded',
    isEmpty(loaded.additionalDirectories)
      ? undefined
      : 'directories beyond the workspace are added',
    ...expectation.forbiddenPaths.map(path =>
      serialized.includes(path) ? `the session names ${path}` : undefined,
    ),
    ...contextFileMarkers.map(marker =>
      serialized.includes(marker) ? `the session loaded ${marker}` : undefined,
    ),
  ].filter(problem => problem !== undefined);
}

/** Whether the agent's first event shows a session that sees only the workspace; anything unexpected fails it. */
export function judgeBlindness(
  initEvent: unknown,
  expectation: BlindnessExpectation,
): BlindnessVerdict {
  const parsed = initEventSchema.safeParse(initEvent);
  if (!parsed.success)
    return {
      type: 'not-blind',
      loaded: undefined,
      problems: ['the first event is not an init event'],
    };
  const event = parsed.data;
  const loaded: LoadedContext = {
    cwd: event.cwd,
    tools: event.tools,
    mcpServers: event.mcp_servers,
    plugins: event.plugins,
    skills: event.skills,
    model: event.model,
    permissionMode: event.permissionMode,
    memoryPaths: event.memory_paths,
    additionalDirectories: event.additional_directories,
  };
  const problems = problemsOf(loaded, JSON.stringify(initEvent), expectation);
  return problems.length === 0
    ? { type: 'blind', loaded }
    : { type: 'not-blind', loaded, problems };
}
