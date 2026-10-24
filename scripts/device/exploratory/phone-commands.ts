import { z } from 'zod';
import type { VisibleWindow } from './android-readings';
import { filePickerPackages } from './file-picker-labels';

const coordinate = z.coerce.number().int().min(0).max(10000);

const longPressMs = z.coerce.number().int().min(300).max(5000);

const swipeMs = z.coerce.number().int().min(50).max(3000);

const maximumTypedCharacters = 2000;

const maximumWaitSeconds = 60;

export const orientations = [
  'portrait',
  'landscape',
  'reverse-portrait',
  'reverse-landscape',
] as const;

export type Orientation = (typeof orientations)[number];

/** Every action the blind agent may ask for; anything else never reaches adb. */
export const phoneRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('screenshot') }).strict(),
  z.object({ action: z.literal('ui') }).strict(),
  z.object({ action: z.literal('tap'), x: coordinate, y: coordinate }).strict(),
  z
    .object({
      action: z.literal('long-press'),
      x: coordinate,
      y: coordinate,
      durationMs: longPressMs,
    })
    .strict(),
  z
    .object({ action: z.literal('type'), text: z.string().min(1).max(maximumTypedCharacters) })
    .strict(),
  z
    .object({
      action: z.literal('swipe'),
      fromX: coordinate,
      fromY: coordinate,
      toX: coordinate,
      toY: coordinate,
      durationMs: swipeMs,
    })
    .strict(),
  z.object({ action: z.literal('back') }).strict(),
  z.object({ action: z.literal('home') }).strict(),
  z.object({ action: z.literal('rotate'), orientation: z.enum(orientations) }).strict(),
  z.object({ action: z.literal('fold') }).strict(),
  z.object({ action: z.literal('unfold') }).strict(),
  z.object({ action: z.literal('airplane'), mode: z.enum(['on', 'off']) }).strict(),
  z.object({ action: z.literal('relaunch') }).strict(),
  z.object({ action: z.literal('open') }).strict(),
  z
    .object({
      action: z.literal('wait'),
      seconds: z.coerce.number().int().min(1).max(maximumWaitSeconds),
    })
    .strict(),
]);

export type PhoneRequest = z.infer<typeof phoneRequestSchema>;

export type PhoneAction = PhoneRequest['action'];

export type ParsedPhoneCommand =
  | { type: 'request'; request: PhoneRequest }
  | { type: 'help' }
  | { type: 'refused'; reason: string };

export const phoneUsage = [
  'phone screenshot                      save a screenshot and print its path',
  'phone ui                              list what is on screen, with tap bounds',
  'phone tap X Y',
  'phone long-press X Y [MS]',
  'phone type TEXT...                    type into the focused field',
  'phone swipe X1 Y1 X2 Y2 [MS]',
  'phone back | phone home',
  `phone rotate ${orientations.join('|')}`,
  'phone fold | phone unfold',
  'phone airplane on|off',
  'phone relaunch                        close Speely completely and start it again',
  'phone open                            bring Speely back to the front',
  `phone wait SECONDS                    1..${maximumWaitSeconds}`,
  '',
  'screenshot and ui answer "blocked: overlay" while anything covers Speely; try back or open.',
].join('\n');

const defaultLongPressMs = 800;

const defaultSwipeMs = 300;

type Fields = Record<string, string | undefined>;

const wordFields: ReadonlySet<string> = new Set(['text', 'orientation', 'mode']);

/** Which words each command takes, in order; the extra ones are refused, never ignored. */
const positionalFields: Readonly<Record<PhoneAction, ReadonlyArray<string>>> = Object.freeze({
  screenshot: [],
  ui: [],
  tap: ['x', 'y'],
  'long-press': ['x', 'y', 'durationMs'],
  type: [],
  swipe: ['fromX', 'fromY', 'toX', 'toY', 'durationMs'],
  back: [],
  home: [],
  rotate: ['orientation'],
  fold: [],
  unfold: [],
  airplane: ['mode'],
  relaunch: [],
  open: [],
  wait: ['seconds'],
});

const optionalDefaults: Readonly<Partial<Record<PhoneAction, Fields>>> = Object.freeze({
  'long-press': { durationMs: String(defaultLongPressMs) },
  swipe: { durationMs: String(defaultSwipeMs) },
});

function isPhoneAction(word: string): word is PhoneAction {
  return Object.hasOwn(positionalFields, word);
}

function fieldsOf(action: PhoneAction, words: ReadonlyArray<string>): Fields | undefined {
  if (action === 'type') return { text: words.join(' ') };
  const names = positionalFields[action];
  if (words.length > names.length) return undefined;
  const given = Object.fromEntries(
    names.flatMap((name, index) => {
      const word = words[index];
      return word === undefined ? [] : [[name, word]];
    }),
  );
  return { ...optionalDefaults[action], ...given };
}

/** The agent's `phone` words to one allowed request, or why it is refused. */
export function parsePhoneCommand(argv: ReadonlyArray<string>): ParsedPhoneCommand {
  const [command, ...words] = argv;
  if (command === undefined || command === 'help' || command === '--help') return { type: 'help' };
  if (!isPhoneAction(command))
    return { type: 'refused', reason: `"${command}" is not a phone action` };

  const fields = fieldsOf(command, words);
  if (fields === undefined)
    return {
      type: 'refused',
      reason: `${command} takes ${positionalFields[command].length} values`,
    };
  // Numbers come in as words: a word that is not a plain integer must not coerce to one.
  if (
    Object.entries(fields).some(
      ([name, word]) => !wordFields.has(name) && !/^\d+$/.test(word ?? ''),
    )
  )
    return { type: 'refused', reason: `${command}: values must be whole numbers` };

  const parsed = phoneRequestSchema.safeParse({ action: command, ...fields });
  if (!parsed.success)
    return {
      type: 'refused',
      reason: `${command}: ${parsed.error.issues.map(issue => issue.path.join('.') || 'value').join(', ')} out of range`,
    };
  return { type: 'request', request: parsed.data };
}

/**
 * What the agent may type. Against a server that sends mail, an invented address at a real domain would put
 * the session's mail in a real person's inbox, so addresses are held to one test domain no one reads.
 */
export type TypingPolicy = { type: 'any-text' } | { type: 'emails-at'; domain: string };

const wordEdgePunctuation = /^['"(<[{]+|[.,;:!?)\]}>'"]+$/g;

// A word naming a host (`gmail.com`, `.co.kr`) could finish an address typed in pieces across requests.
const hostLikeWord = /\.[a-z]{2,}/i;

function isOffDomainAddress(word: string, domain: string): boolean {
  const [localPart, wordDomain, ...rest] = word.split('@');
  return localPart === '' || rest.length > 0 || wordDomain?.toLowerCase() !== domain;
}

/** Whether a typed word could put an address outside the domain into a field. */
function isOffDomainWord(word: string, domain: string): boolean {
  const trimmed = word.replace(wordEdgePunctuation, '');
  return trimmed.includes('@') ? isOffDomainAddress(trimmed, domain) : hostLikeWord.test(trimmed);
}

const addressRefusal = (domain: string) =>
  `blocked: in this session email addresses must end in @${domain}, typed whole, and no other host names`;

/** Why typing this text is refused under the policy, or undefined when it may be typed. */
export function typingRefusal(request: PhoneRequest, policy: TypingPolicy): string | undefined {
  if (request.action !== 'type') return undefined;
  switch (policy.type) {
    case 'any-text':
      return undefined;
    case 'emails-at':
      return request.text.split(/\s+/).some(word => isOffDomainWord(word, policy.domain))
        ? addressRefusal(policy.domain)
        : undefined;
    default: {
      const unhandled: never = policy;
      return unhandled;
    }
  }
}

/** Actions after which a field can hold new text: typing, and the taps that paste or edit a selection. */
export function canChangeFieldText(request: PhoneRequest): boolean {
  return request.action === 'type' || request.action === 'tap' || request.action === 'long-press';
}

/** Actions that can submit what a field holds: a tap or long-press on a button. */
export function canSubmitField(request: PhoneRequest): boolean {
  return request.action === 'tap' || request.action === 'long-press';
}

/**
 * Why the focused field's text breaks the policy, or undefined when it holds. Words typed in turn, or typed over a
 * selection, can assemble an address no single request showed; only the field's whole text tells.
 */
export function fieldTextRefusal(text: string, policy: TypingPolicy): string | undefined {
  switch (policy.type) {
    case 'any-text':
      return undefined;
    case 'emails-at':
      return text
        .split(/\s+/)
        .map(word => word.replace(wordEdgePunctuation, ''))
        .some(word => word.includes('@') && isOffDomainAddress(word, policy.domain))
        ? `${addressRefusal(policy.domain)}; the field was cleared`
        : undefined;
    default: {
      const unhandled: never = policy;
      return unhandled;
    }
  }
}

/**
 * Speely and the system file picker its imports open. Permission prompts are left out on purpose: granting
 * SMS access would let capture read the owner's real card messages into the session.
 */
export const allowedForegroundPackages: ReadonlySet<string> = new Set([
  'app.speely.diary',
  ...filePickerPackages,
]);

/** What the daemon reads from the phone before a screen-touching action. */
export type ScreenFacts = {
  foregroundPackage: string | undefined;
  heightPx: number;
  /** Visible windows that are neither Speely's, the picker's, the session keyboard's nor plain system bars. */
  blockingWindows: ReadonlyArray<string>;
};

/** The reply for a screenshot or UI dump refused because something else is on screen. */
export const overlayRefusal = 'blocked: overlay';

/** A window that appeared while a screenshot was taken: the capture is discarded and refused as an overlay. */
export class ScreenCoveredError extends Error {
  readonly blockingWindows: ReadonlyArray<string>;

  constructor(blockingWindows: ReadonlyArray<string>) {
    super(overlayRefusal);
    this.name = 'ScreenCoveredError';
    this.blockingWindows = blockingWindows;
  }
}

// Status and navigation bars and the wallpaper are always on screen and show nothing of the owner's.
const systemBarWindowTypes: ReadonlySet<string> = new Set([
  'STATUS_BAR',
  'NAVIGATION_BAR',
  'NAVIGATION_BAR_PANEL',
  'WALLPAPER',
]);

/**
 * The visible windows a screenshot or UI dump must not capture: anything but the allowed apps' windows and
 * the system bars. An unreadable window list blocks too.
 */
export function windowsBlockingCapture(
  windows: ReadonlyArray<VisibleWindow>,
  allowedPackages: ReadonlySet<string>,
): string[] {
  if (windows.length === 0) return ['the window list was unreadable'];
  return windows
    .filter(
      window =>
        !(window.packageName !== undefined && allowedPackages.has(window.packageName)) &&
        !(window.windowType !== undefined && systemBarWindowTypes.has(window.windowType)),
    )
    .map(
      window =>
        `${window.title} (${window.packageName ?? 'no package'}, ${window.windowType ?? 'no type'})`,
    );
}

// A swipe down from the top edge opens the notification shade: other apps' notifications.
const statusBarFraction = 0.06;

// Screenshots too: another app's screen, a home screen or a notification must not reach the agent.
const screenActions: ReadonlySet<PhoneAction> = new Set([
  'screenshot',
  'tap',
  'long-press',
  'type',
  'swipe',
]);

// The owner's data can reach the agent through these: they are refused while any other window is visible.
const captureActions: ReadonlySet<PhoneAction> = new Set(['screenshot', 'ui']);

export function needsScreenFacts(request: PhoneRequest): boolean {
  return screenActions.has(request.action) || captureActions.has(request.action);
}

/** Why an allowed action must not run on the screen as it is now, or undefined when it may. */
export function screenRefusal(request: PhoneRequest, screen: ScreenFacts): string | undefined {
  if (!needsScreenFacts(request)) return undefined;
  const inFront =
    screen.foregroundPackage !== undefined &&
    allowedForegroundPackages.has(screen.foregroundPackage);
  if (screenActions.has(request.action) && !inFront)
    return 'Speely is not in front (system prompts and other apps are off limits); use "phone back", "phone open" or "phone relaunch"';
  if (captureActions.has(request.action) && screen.blockingWindows.length > 0)
    return overlayRefusal;
  if (
    request.action === 'swipe' &&
    request.fromY < screen.heightPx * statusBarFraction &&
    request.toY > request.fromY
  )
    return 'swipes down from the status bar are not allowed (they open the notification shade)';
  return undefined;
}

/** `adb shell input` arguments for the actions that are plain input events; the rest have their own steps. */
export function inputEventArguments(request: PhoneRequest): ReadonlyArray<string> | undefined {
  switch (request.action) {
    case 'tap':
      return ['input', 'tap', String(request.x), String(request.y)];
    case 'long-press':
      return [
        'input',
        'swipe',
        ...[request.x, request.y, request.x, request.y, request.durationMs].map(String),
      ];
    case 'swipe':
      return [
        'input',
        'swipe',
        ...[request.fromX, request.fromY, request.toX, request.toY, request.durationMs].map(String),
      ];
    case 'back':
      return ['input', 'keyevent', 'KEYCODE_BACK'];
    case 'home':
      return ['input', 'keyevent', 'KEYCODE_HOME'];
    case 'screenshot':
    case 'ui':
    case 'type':
    case 'rotate':
    case 'fold':
    case 'unfold':
    case 'airplane':
    case 'relaunch':
    case 'open':
    case 'wait':
      return undefined;
    default: {
      const unhandled: never = request;
      return unhandled;
    }
  }
}
