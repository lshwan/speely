import { appendFile, rm } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import { z } from 'zod';
import {
  needsScreenFacts,
  overlayRefusal,
  parsePhoneCommand,
  ScreenCoveredError,
  phoneUsage,
  screenRefusal,
  typingRefusal,
  canChangeFieldText,
  canSubmitField,
  fieldTextRefusal,
  type PhoneAction,
  type PhoneRequest,
  type ScreenFacts,
  type TypingPolicy,
} from './phone-commands';

/** What carries out an allowed action: adb on the real phone, or a stand-in for a dry run and tests. */
export type PhoneDriver = {
  screenFacts: () => Promise<ScreenFacts>;
  perform: (request: PhoneRequest, step: number) => Promise<string>;
  readSpeelyFields: () => Promise<SpeelyFields>;
  /** Clears the field at this index of the last read's `texts`. */
  clearSpeelyField: (index: number) => Promise<void>;
};

/**
 * The text fields on Speely's page, read whole: an address can sit in a field that has lost focus. Another app
 * in front means nothing of Speely's was read.
 */
export type SpeelyFields =
  { type: 'not-in-front' } | { type: 'read'; texts: ReadonlyArray<string> };

export type ActionOutcome = 'done' | 'refused' | 'failed';

/** One line of the action log; every oracle hit is placed after the step that preceded it. */
export type ActionLogEntry = {
  step: number;
  startMs: number;
  endMs: number;
  argv: ReadonlyArray<string>;
  action?: PhoneAction;
  outcome: ActionOutcome;
  output: string;
  /** Harness-side detail the agent never sees: the windows behind an overlay refusal. */
  note?: string;
};

export type PhoneDaemon = {
  /** Let actions through: called once the session has proved the agent blind. */
  open: () => void;
  /** Refuse every later action, with this reason. */
  close: (reason: string) => void;
  actions: () => ReadonlyArray<ActionLogEntry>;
  /** Failures of the daemon itself, such as an action log it could not write; any one fails the session. */
  harnessErrors: () => ReadonlyArray<string>;
  stop: () => Promise<void>;
};

export type PhoneDaemonOptions = {
  socketPath: string;
  actionLogPath: string;
  driver: PhoneDriver;
  /** Removes harness paths from driver errors before the agent reads them. */
  scrubError: (message: string) => string;
  typingPolicy: TypingPolicy;
};

type GateState = { type: 'locked' } | { type: 'open' } | { type: 'closed'; reason: string };

const requestSchema = z.object({ argv: z.array(z.string().max(4000)).max(64) }).strict();

const maximumRequestBytes = 64 * 1024;

const harnessErrorReply = 'harness error: the phone is closed for this session';

type Reply = { step: number; outcome: ActionOutcome; output: string };

/** How one request ended, before the action log gives it a step. */
type Settled = Omit<Reply, 'step'> & { action?: PhoneAction; note?: string };

/** What Speely's text fields held after an action that can change them, under the session's typing policy. */
type FieldCheck =
  | { type: 'holds' }
  | { type: 'unreadable'; error: unknown }
  | { type: 'cleared'; refusal: string }
  | { type: 'not-cleared'; error: unknown };

const uncheckedFieldRefusal =
  'blocked: the field you typed in could not be checked, so this tap was not sent; try again in a moment';

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error';
}

function gateRefusal(gate: GateState): string | undefined {
  switch (gate.type) {
    case 'open':
      return undefined;
    case 'locked':
      return 'the phone is not ready yet';
    case 'closed':
      return gate.reason;
    default: {
      const unhandled: never = gate;
      return unhandled;
    }
  }
}

function readRequest(socket: Socket): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let received = 0;
    const handleData = (chunk: Buffer) => {
      received += chunk.length;
      if (received > maximumRequestBytes) {
        reject(new Error('request too large'));
        socket.destroy();
        return;
      }
      chunks.push(chunk);
      const text = Buffer.concat(chunks).toString('utf8');
      const end = text.indexOf('\n');
      if (end < 0) return;
      socket.off('data', handleData);
      try {
        resolve(JSON.parse(text.slice(0, end)));
      } catch (error) {
        reject(error);
      }
    };
    socket.on('data', handleData);
    socket.once('error', reject);
  });
}

/** The harness side of the agent's `phone` command: one allowed action at a time, each logged with its times. */
export async function startPhoneDaemon(options: PhoneDaemonOptions): Promise<PhoneDaemon> {
  const { socketPath, actionLogPath, driver, scrubError, typingPolicy } = options;
  const entries: ActionLogEntry[] = [];
  const harnessErrors: string[] = [];
  const state: { gate: GateState; queue: Promise<void>; fieldUnchecked: boolean } = {
    gate: { type: 'locked' },
    queue: Promise.resolve(),
    // A field the last check could not read may hold an address no check has seen.
    fieldUnchecked: false,
  };

  async function settle(argv: ReadonlyArray<string>, step: number): Promise<Settled> {
    const parsed = parsePhoneCommand(argv);
    switch (parsed.type) {
      case 'help':
        return { outcome: 'done', output: phoneUsage };
      case 'refused':
        return { outcome: 'refused', output: `${parsed.reason}\n${phoneUsage}` };
      case 'request':
        break;
      default: {
        const unhandled: never = parsed;
        return unhandled;
      }
    }
    const { request } = parsed;
    const closed = gateRefusal(state.gate);
    if (closed !== undefined) return { action: request.action, outcome: 'refused', output: closed };
    const typing = typingRefusal(request, typingPolicy);
    if (typing !== undefined) return { action: request.action, outcome: 'refused', output: typing };
    try {
      if (state.fieldUnchecked && canSubmitField(request)) {
        const field = await inspectSpeelyFields();
        switch (field.type) {
          case 'holds':
            break;
          case 'unreadable':
            return {
              action: request.action,
              outcome: 'refused',
              output: uncheckedFieldRefusal,
              note: `Speely's fields not checked: ${scrubError(errorText(field.error))}`,
            };
          case 'cleared':
            return { action: request.action, outcome: 'refused', output: field.refusal };
          case 'not-cleared':
            return closeOverUnclearedField(request, field.error);
          default: {
            const unhandled: never = field;
            return unhandled;
          }
        }
      }
      if (needsScreenFacts(request)) {
        const screen = await driver.screenFacts();
        const refusal = screenRefusal(request, screen);
        if (refusal === overlayRefusal)
          return {
            action: request.action,
            outcome: 'refused',
            output: refusal,
            note: screen.blockingWindows.join('; '),
          };
        if (refusal !== undefined)
          return { action: request.action, outcome: 'refused', output: refusal };
      }
      const output = await driver.perform(request, step);
      const field: FieldCheck =
        typingPolicy.type === 'any-text' || !canChangeFieldText(request)
          ? { type: 'holds' }
          : await inspectSpeelyFields();
      switch (field.type) {
        case 'holds':
          return { action: request.action, outcome: 'done', output };
        case 'unreadable':
          // The action happened: reporting it failed would invite the agent to repeat it.
          return {
            action: request.action,
            outcome: 'done',
            output,
            note: `Speely's fields not checked: ${scrubError(errorText(field.error))}`,
          };
        case 'cleared':
          return { action: request.action, outcome: 'refused', output: field.refusal };
        case 'not-cleared':
          return closeOverUnclearedField(request, field.error);
        default: {
          const unhandled: never = field;
          return unhandled;
        }
      }
    } catch (error) {
      if (error instanceof ScreenCoveredError)
        return {
          action: request.action,
          outcome: 'refused',
          output: overlayRefusal,
          note: error.blockingWindows.join('; '),
        };
      const message = error instanceof Error ? error.message : 'unknown error';
      return {
        action: request.action,
        outcome: 'failed',
        output: `the action failed: ${scrubError(message)}`,
      };
    }
  }

  /** Speely's text fields under the typing policy, cleared where they break it; remembers fields it could not read. */
  async function inspectSpeelyFields(): Promise<FieldCheck> {
    let fields: SpeelyFields;
    try {
      fields = await driver.readSpeelyFields();
    } catch (error) {
      state.fieldUnchecked = true;
      return { type: 'unreadable', error };
    }
    // Speely is not in front: its fields were not read, so an earlier unread one stays unchecked.
    if (fields.type === 'not-in-front') return { type: 'holds' };
    state.fieldUnchecked = false;
    const offending = fields.texts.flatMap((text, index) => {
      const refusal = fieldTextRefusal(text, typingPolicy);
      return refusal === undefined ? [] : [{ index, refusal }];
    });
    const [first] = offending;
    if (first === undefined) return { type: 'holds' };
    try {
      for (const { index } of offending) await driver.clearSpeelyField(index);
      return { type: 'cleared', refusal: first.refusal };
    } catch (error) {
      return { type: 'not-cleared', error };
    }
  }

  /** An address outside the test domain stays in the field: nothing more may reach the phone. */
  function closeOverUnclearedField(request: PhoneRequest, error: unknown): Settled {
    harnessErrors.push(
      `a field holding an address outside the test domain could not be cleared: ${scrubError(errorText(error))}`,
    );
    state.gate = { type: 'closed', reason: harnessErrorReply };
    return { action: request.action, outcome: 'refused', output: harnessErrorReply };
  }

  async function handle(argv: ReadonlyArray<string>): Promise<Reply> {
    const step = entries.length + 1;
    const startMs = Date.now();
    const settled = await settle(argv, step);
    const entry: ActionLogEntry = { step, startMs, endMs: Date.now(), argv, ...settled };
    entries.push(entry);
    try {
      await appendFile(actionLogPath, `${JSON.stringify(entry)}\n`);
    } catch (error) {
      // An action the log cannot hold must not be followed by more: the phone closes.
      harnessErrors.push(
        `action log write failed: ${error instanceof Error ? error.message : 'unknown'}`,
      );
      state.gate = { type: 'closed', reason: harnessErrorReply };
      return { step, outcome: 'failed', output: harnessErrorReply };
    }
    return { step, outcome: entry.outcome, output: entry.output };
  }

  function serialized(argv: ReadonlyArray<string>): Promise<Reply> {
    const reply = state.queue.then(() => handle(argv));
    // The queue only orders actions; each caller sees its own reply or failure.
    state.queue = reply.then(
      () => undefined,
      () => undefined,
    );
    return reply;
  }

  async function serve(socket: Socket): Promise<void> {
    const request = await readRequest(socket).then(
      body => requestSchema.safeParse(body),
      () => undefined,
    );
    if (request === undefined || !request.success) {
      socket.end(
        `${JSON.stringify({ step: 0, outcome: 'refused', output: 'malformed request' })}\n`,
      );
      return;
    }
    try {
      socket.end(`${JSON.stringify(await serialized(request.data.argv))}\n`);
    } catch (error) {
      harnessErrors.push(
        `phone request failed: ${error instanceof Error ? error.message : 'unknown'}`,
      );
      socket.end(`${JSON.stringify({ step: 0, outcome: 'failed', output: harnessErrorReply })}\n`);
    }
  }

  await rm(socketPath, { force: true });
  const server: Server = createServer(socket => void serve(socket));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, () => {
      server.off('error', reject);
      resolve();
    });
  });

  return {
    open: () => {
      if (state.gate.type === 'locked') state.gate = { type: 'open' };
    },
    close: reason => {
      state.gate = { type: 'closed', reason };
    },
    actions: () => entries.slice(),
    harnessErrors: () => harnessErrors.slice(),
    stop: async () => {
      state.gate = { type: 'closed', reason: 'the session has ended' };
      await new Promise<void>(resolve => server.close(() => resolve()));
      await state.queue;
      await rm(socketPath, { force: true });
    },
  };
}
