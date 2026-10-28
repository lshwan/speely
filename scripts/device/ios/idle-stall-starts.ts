import { z } from 'zod';

const suiteStepKindSchema = z.enum([
  'keyboard-focus',
  'select-menu',
  'keyboard-dismiss',
  'typing',
  'other',
]);

/** What a top-level XCUITest step did, as far as the idle stall is concerned. */
export type SuiteStepKind = z.infer<typeof suiteStepKindSchema>;

/** Where the keyboard sat once a field took focus, as SpeelyUITests records it (points, screen space). */
const keyboardLayoutSchema = z.object({
  keyboardTop: z.number().nullable(),
  doneTop: z.number().nullable(),
  fieldShift: z.number().nullable(),
});

export type KeyboardLayout = z.infer<typeof keyboardLayoutSchema>;

const keyboardOpeningSchema = z.object({
  ordinal: z.number().int().positive(),
  step: z.string(),
  secondsSinceLaunch: z.number(),
  layout: keyboardLayoutSchema.nullable(),
});

export type KeyboardOpening = z.infer<typeof keyboardOpeningSchema>;

/**
 * The step during which a launch first abandoned an idle wait. `after-event` means the wait that follows
 * the step's own synthesized event timed out, so the step itself started what never went idle.
 */
const idleStallStartSchema = z.object({
  step: z.string(),
  kind: suiteStepKindSchema,
  phase: z.enum(['before-event', 'after-event']),
  secondsSinceLaunch: z.number(),
  keyboardOpening: z.number().int().positive().nullable(),
});

export type IdleStallStart = z.infer<typeof idleStallStartSchema>;

/** One launch of the app: its steps by kind and keyboard openings up to the stall, and the stall's start. */
export const launchIdleRecordsSchema = z.array(
  z.object({
    launch: z.number().int().nonnegative(),
    stepsByKind: z.record(suiteStepKindSchema, z.number().int().nonnegative()),
    keyboardOpenings: z.array(keyboardOpeningSchema),
    stallStart: idleStallStartSchema.nullable(),
  }),
);

export type LaunchIdleRecord = z.infer<typeof launchIdleRecordsSchema>[number];

const suiteStepKinds: readonly SuiteStepKind[] = Object.freeze(suiteStepKindSchema.options);

// XCTest's words in the xcodebuild log each time it gives up waiting (60 s) for the app to go idle.
const idleWaitAbandoned = 'App animations complete notification not received';

/** The activity name SpeelyUITests wraps around the tap that opens a select's menu. */
const selectMenuActivity = 'Open select menu';

/** The activity name SpeelyUITests records once a field has keyboard focus. */
const keyboardLayoutActivity = 'Keyboard layout';

const activityLine = /^\s*t =\s+(\d+(?:\.\d+)?)s (\s*)(\S.*)$/;

const keyboardLayoutFields =
  /keyboardTop=(-?[\d.]+|none) doneTop=(-?[\d.]+|none) fieldShift=(-?[\d.]+|none)/;

function classifyStep(text: string): SuiteStepKind | null {
  if (text.startsWith(selectMenuActivity)) return 'select-menu';
  if (text.startsWith('Tap "Done" Button')) return 'keyboard-dismiss';
  if (/^Tap .*\b(?:TextField|SecureTextField|TextView)\b/.test(text)) return 'keyboard-focus';
  if (text.startsWith('Type ')) return 'typing';
  if (/^(?:Tap|Double tap|Swipe|Press|Drag) /.test(text)) return 'other';
  return null;
}

function measured(field: string | undefined): number | null {
  return field === undefined || field === 'none' ? null : Number(field);
}

function parseKeyboardLayout(text: string): KeyboardLayout | null {
  const fields = keyboardLayoutFields.exec(text);
  if (!fields) return null;
  return {
    keyboardTop: measured(fields[1]),
    doneTop: measured(fields[2]),
    fieldShift: measured(fields[3]),
  };
}

function emptyStepCounts(): Record<SuiteStepKind, number> {
  return { 'keyboard-focus': 0, 'select-menu': 0, 'keyboard-dismiss': 0, typing: 0, other: 0 };
}

type LaunchReader = {
  record: LaunchIdleRecord;
  launchedAt: number;
  keyboardShown: boolean;
  currentStep: {
    text: string;
    kind: SuiteStepKind;
    startedAt: number;
    eventSynthesized: boolean;
  } | null;
};

function startLaunch(launch: number, launchedAt: number): LaunchReader {
  return {
    record: { launch, stepsByKind: emptyStepCounts(), keyboardOpenings: [], stallStart: null },
    launchedAt,
    keyboardShown: false,
    currentStep: null,
  };
}

function readTopLevelStep(reader: LaunchReader, text: string, seconds: number): void {
  const { record } = reader;
  const kind = classifyStep(text);
  if (kind === null) return;
  record.stepsByKind[kind]++;
  reader.currentStep = { text, kind, startedAt: seconds, eventSynthesized: false };
  if (kind === 'keyboard-dismiss') reader.keyboardShown = false;
  if (kind !== 'keyboard-focus' || reader.keyboardShown) return;
  reader.keyboardShown = true;
  record.keyboardOpenings.push({
    ordinal: record.keyboardOpenings.length + 1,
    step: text,
    secondsSinceLaunch: seconds - reader.launchedAt,
    layout: null,
  });
}

/** A layout belongs to the latest opening; once a launch stalled, only to the opening that stalled. */
function readKeyboardLayout(reader: LaunchReader, text: string): void {
  const { keyboardOpenings, stallStart } = reader.record;
  const lastOpening = keyboardOpenings.at(-1);
  if (!lastOpening || lastOpening.layout !== null) return;
  if (stallStart && stallStart.keyboardOpening !== lastOpening.ordinal) return;
  lastOpening.layout = parseKeyboardLayout(text);
}

function recordStallStart(reader: LaunchReader, abandonedAt: number): void {
  const step = reader.currentStep;
  const lastOpening = reader.record.keyboardOpenings.at(-1);
  reader.record.stallStart = {
    step: step?.text ?? '(no step yet)',
    kind: step?.kind ?? 'other',
    phase: step?.eventSynthesized ? 'after-event' : 'before-event',
    secondsSinceLaunch: (step?.startedAt ?? abandonedAt) - reader.launchedAt,
    keyboardOpening: step?.kind === 'keyboard-focus' && lastOpening ? lastOpening.ordinal : null,
  };
}

/**
 * Reads an XCUITest's xcodebuild log into one record per app launch: what each launch did until its first
 * abandoned idle wait, and which step that wait belonged to. After a stall begins every later wait in
 * that process times out too, so nothing after the first is counted.
 */
export function readIdleStallStarts(logText: string): LaunchIdleRecord[] {
  const launches: LaunchIdleRecord[] = [];
  let reader: LaunchReader | null = null;
  for (const line of logText.split(/\r?\n/)) {
    const activity = activityLine.exec(line);
    if (!activity) continue;
    const seconds = Number(activity[1]);
    const nested = activity[2] !== '';
    const text = activity[3];
    // A relaunch inside an XCTContext activity logs its Open app one level down.
    if (text.startsWith('Open app')) {
      reader = startLaunch(launches.length, seconds);
      launches.push(reader.record);
      continue;
    }
    if (!reader) continue;
    if (!nested && text.startsWith(keyboardLayoutActivity)) readKeyboardLayout(reader, text);
    else if (reader.record.stallStart) continue;
    else if (text.startsWith(idleWaitAbandoned)) recordStallStart(reader, seconds);
    else if (!nested) readTopLevelStep(reader, text, seconds);
    else if (text === 'Synthesize event' && reader.currentStep)
      reader.currentStep.eventSynthesized = true;
  }
  return launches;
}

type Tally = { count: number; stallStarts: number };

/** A run's launches added up, so the stall rate of each kind of step can be read off directly. */
export type IdleStallTotals = {
  launches: number;
  launchesThatStalled: number;
  stepsByKind: Record<SuiteStepKind, Tally>;
  keyboardOpeningsByOrdinal: Record<string, Tally>;
  keyboardOpeningsByDoneTop: Record<string, Tally>;
  stallStarts: (IdleStallStart & { attempt: string })[];
};

/** Keyboard openings past this ordinal in a launch are counted together. */
const countedOpeningOrdinals = 4;

function addTo(tallies: Record<string, Tally>, key: string, stalled: boolean): void {
  const tally = tallies[key] ?? { count: 0, stallStarts: 0 };
  tallies[key] = { count: tally.count + 1, stallStarts: tally.stallStarts + (stalled ? 1 : 0) };
}

function ordinalKey(ordinal: number): string {
  return ordinal < countedOpeningOrdinals ? String(ordinal) : `${String(countedOpeningOrdinals)}+`;
}

function addLaunch(totals: IdleStallTotals, launch: LaunchIdleRecord, attempt: string): void {
  const { stallStart } = launch;
  totals.launches++;
  for (const kind of suiteStepKinds) {
    const tally = totals.stepsByKind[kind];
    tally.count += launch.stepsByKind[kind];
    if (stallStart?.kind === kind) tally.stallStarts++;
  }
  for (const opening of launch.keyboardOpenings) {
    const stalled = stallStart?.keyboardOpening === opening.ordinal;
    addTo(totals.keyboardOpeningsByOrdinal, ordinalKey(opening.ordinal), stalled);
    addTo(
      totals.keyboardOpeningsByDoneTop,
      String(opening.layout?.doneTop ?? 'unmeasured'),
      stalled,
    );
  }
  if (!stallStart) return;
  totals.launchesThatStalled++;
  totals.stallStarts.push({ ...stallStart, attempt });
}

/** Adds up every attempt's launches, keyed by the attempt's directory name. */
export function totalIdleStalls(
  attempts: readonly { attempt: string; launches: readonly LaunchIdleRecord[] }[],
): IdleStallTotals {
  const totals: IdleStallTotals = {
    launches: 0,
    launchesThatStalled: 0,
    stepsByKind: {
      'keyboard-focus': { count: 0, stallStarts: 0 },
      'select-menu': { count: 0, stallStarts: 0 },
      'keyboard-dismiss': { count: 0, stallStarts: 0 },
      typing: { count: 0, stallStarts: 0 },
      other: { count: 0, stallStarts: 0 },
    },
    keyboardOpeningsByOrdinal: {},
    keyboardOpeningsByDoneTop: {},
    stallStarts: [],
  };
  for (const { attempt, launches } of attempts)
    for (const launch of launches) addLaunch(totals, launch, attempt);
  return totals;
}
