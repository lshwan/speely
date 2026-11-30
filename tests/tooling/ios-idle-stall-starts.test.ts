import { describe, expect, it } from 'vitest';
import {
  launchIdleRecordsSchema,
  readIdleStallStarts,
  totalIdleStalls,
} from '../../scripts/device/ios/idle-stall-starts';

const abandoned = 'App animations complete notification not received, will attempt to continue.';

function step(seconds: number, text: string, depth = 0): string {
  return `    t = ${seconds.toFixed(2).padStart(8)}s ${'    '.repeat(depth)}${text}`;
}

function tapWithEvent(seconds: number, text: string, depth = 0): string[] {
  return [
    step(seconds, text, depth),
    step(seconds, 'Wait for app.speely.diary to idle', depth + 1),
    step(seconds + 0.05, 'Synthesize event', depth + 1),
    step(seconds + 0.3, 'Wait for app.speely.diary to idle', depth + 1),
  ];
}

function launch(seconds: number): string[] {
  return [step(seconds, 'Open app.speely.diary'), step(seconds, 'Launch app.speely.diary', 1)];
}

const registrationThenStall = [
  "Test Case '-[SpeelyUITests.SpeelyUITests testSynthetic]' started.",
  step(0, 'Set Up'),
  ...launch(0.02),
  ...tapWithEvent(3.5, 'Tap TextField (Element at index 0)'),
  step(
    5,
    'Keyboard at focus: keyboardTop=561.0 doneTop=517.0 fieldShift=-100.0 secondsSinceFocus=1.5',
  ),
  step(5.4, 'Type \'Synthetic Tester\' into "이름" TextField'),
  step(
    5.8,
    'Keyboard at dismissal: keyboardTop=516.0 doneTop=472.0 fieldShift=none secondsSinceFocus=2.3',
  ),
  ...tapWithEvent(5.9, 'Tap "Done" Button'),
  ...tapWithEvent(7.7, 'Tap TextField (Element at index 1)'),
  step(68.1, abandoned),
  step(
    68.2,
    'Keyboard at focus: keyboardTop=516.0 doneTop=472.0 fieldShift=-82.0 secondsSinceFocus=60.5',
  ),
  step(
    68.9,
    'Keyboard at dismissal: keyboardTop=516.0 doneTop=472.0 fieldShift=none secondsSinceFocus=61.2',
  ),
  ...tapWithEvent(69, 'Tap "Done" Button'),
  step(129, abandoned),
  ...tapWithEvent(130, 'Tap SecureTextField (First Match)'),
  step(190, abandoned),
];

const relaunchThenSelectStall = [
  step(200, 'Terminate app.speely.diary:4242'),
  ...launch(201),
  ...tapWithEvent(203, 'Tap "소비 가져오기" Button'),
  step(205, 'Open select menu: 카테고리'),
  ...tapWithEvent(
    205.1,
    "Tap Target Application 'app.speely.diary'[0.00, 0.00] -> (196.5, 594.5)",
    1,
  ),
  step(266, abandoned),
];

describe('readIdleStallStarts', () => {
  it('names the focus step whose own event the first abandoned idle wait followed', () => {
    const [first] = readIdleStallStarts(registrationThenStall.join('\n'));

    expect(first?.stallStart).toEqual({
      step: 'Tap TextField (Element at index 1)',
      kind: 'keyboard-focus',
      phase: 'after-event',
      secondsSinceLaunch: expect.closeTo(7.68, 5),
      keyboardOpening: 2,
    });
  });

  it('counts steps only up to the stall, since every later wait in that process times out too', () => {
    const [first] = readIdleStallStarts(registrationThenStall.join('\n'));

    expect(first?.stepsByKind).toEqual({
      'keyboard-focus': 2,
      'select-menu': 0,
      'keyboard-dismiss': 1,
      typing: 1,
      other: 0,
    });
    expect(first?.keyboardOpenings.map(opening => opening.ordinal)).toEqual([1, 2]);
  });

  it('attaches the recorded keyboard layout to the opening it followed, stalled or not', () => {
    const [first] = readIdleStallStarts(registrationThenStall.join('\n'));

    expect(first?.keyboardOpenings.map(opening => opening.layoutAtFocus)).toEqual([
      { keyboardTop: 561, doneTop: 517, fieldShift: -100, secondsSinceFocus: 1.5 },
      { keyboardTop: 516, doneTop: 472, fieldShift: -82, secondsSinceFocus: 60.5 },
    ]);
    expect(first?.keyboardOpenings.map(opening => opening.layoutAtDismissal)).toEqual([
      { keyboardTop: 516, doneTop: 472, fieldShift: null, secondsSinceFocus: 2.3 },
      { keyboardTop: 516, doneTop: 472, fieldShift: null, secondsSinceFocus: 61.2 },
    ]);
  });

  it('counts a coordinate tap inside a Focus field activity as a keyboard opening', () => {
    const issuerFocusStall = [
      ...launch(0.02),
      ...tapWithEvent(3.5, 'Tap TextField (Element at index 0)'),
      ...tapWithEvent(5.9, 'Tap "Done" Button'),
      step(9, 'Focus field: 이 표의 카드사'),
      ...tapWithEvent(
        9.1,
        "Tap Target Application 'app.speely.diary'[0.00, 0.00] -> (196.5, 450.5)",
        1,
      ),
      step(70, abandoned),
      step(
        70.1,
        'Keyboard at focus: keyboardTop=561.0 doneTop=517.0 fieldShift=0.0 secondsSinceFocus=61.0',
      ),
    ];
    const [first] = readIdleStallStarts(issuerFocusStall.join('\n'));

    expect(first?.stallStart).toMatchObject({
      step: 'Focus field: 이 표의 카드사',
      kind: 'keyboard-focus',
      phase: 'after-event',
      keyboardOpening: 2,
    });
    expect(first?.keyboardOpenings[1]?.layoutAtFocus?.doneTop).toBe(517);
    expect(first?.stepsByKind['other']).toBe(0);
  });

  it('keeps a layout recorded after the stall off an opening that did not stall', () => {
    const selectStallAfterFocus = [
      ...launch(0.02),
      ...tapWithEvent(3.5, 'Tap TextField (Element at index 0)'),
      ...tapWithEvent(5.9, 'Tap "Done" Button'),
      step(7, 'Open select menu: 카테고리'),
      ...tapWithEvent(
        7.1,
        "Tap Target Application 'app.speely.diary'[0.00, 0.00] -> (1.0, 2.0)",
        1,
      ),
      step(68, abandoned),
      ...tapWithEvent(69, 'Tap TextField (Element at index 1)'),
      step(130, abandoned),
      step(
        131,
        'Keyboard at focus: keyboardTop=561.0 doneTop=517.0 fieldShift=0.0 secondsSinceFocus=62.0',
      ),
    ];
    const [first] = readIdleStallStarts(selectStallAfterFocus.join('\n'));

    expect(first?.keyboardOpenings).toHaveLength(1);
    expect(first?.keyboardOpenings[0]?.layoutAtFocus).toBeNull();
  });

  it('starts a new record at each launch and finds a stall that began at a select menu', () => {
    const launches = readIdleStallStarts(
      [...registrationThenStall, ...relaunchThenSelectStall].join('\n'),
    );

    expect(launches).toHaveLength(2);
    expect(launches[1]?.stallStart).toMatchObject({
      step: 'Open select menu: 카테고리',
      kind: 'select-menu',
      phase: 'after-event',
      keyboardOpening: null,
    });
    expect(launches[1]?.stepsByKind['other']).toBe(1);
  });

  it('starts a new launch at a relaunch nested inside an activity', () => {
    const restarts = [
      ...launch(0.02),
      ...tapWithEvent(3.5, 'Tap "기록 저장" Button'),
      step(40, 'Authenticated restart 1 of 8'),
      step(40.4, 'Terminate app.speely.diary:4242', 1),
      step(41, 'Open app.speely.diary', 1),
      step(41, 'Launch app.speely.diary', 2),
      step(102, abandoned),
    ];
    const launches = readIdleStallStarts(restarts.join('\n'));

    expect(launches).toHaveLength(2);
    expect(launches[0]?.stallStart).toBeNull();
    expect(launches[1]?.stallStart).toMatchObject({ step: '(no step yet)', phase: 'before-event' });
  });

  it('records a launch that never stalled with no stall start', () => {
    const passing = [...launch(0.02), ...tapWithEvent(3.5, 'Tap "로그인" Button')];

    expect(readIdleStallStarts(passing.join('\n'))).toEqual([
      {
        launch: 0,
        seededSession: false,
        stepsByKind: {
          'keyboard-focus': 0,
          'select-menu': 0,
          'keyboard-dismiss': 0,
          typing: 0,
          other: 1,
        },
        keyboardOpenings: [],
        stallStart: null,
      },
    ]);
  });

  it('marks the seeded launch and the relaunches after it, through a stall in it', () => {
    const seededThenRelaunch = [
      ...launch(0.02),
      step(2, 'Seeded session: signed in without the auth form'),
      step(2.1, 'Waiting 30.0s for "설정 열기" Button to exist', 1),
      ...tapWithEvent(3.5, 'Tap "가맹점 이름" TextField'),
      step(64, abandoned),
      step(70, 'Terminate app.speely.diary:4242'),
      ...launch(71),
      ...tapWithEvent(73, 'Tap "소비 가져오기" Button'),
    ];
    const launches = readIdleStallStarts(seededThenRelaunch.join('\n'));

    expect(launches.map(record => record.seededSession)).toEqual([true, true]);
    expect(launches[0]?.stallStart).toMatchObject({ step: 'Tap "가맹점 이름" TextField' });
  });

  it('reads a record written before seeded sessions existed as not seeded', () => {
    const [record] = readIdleStallStarts(registrationThenStall.join('\n'));
    const olderRecord = Object.fromEntries(
      Object.entries(record ?? {}).filter(([field]) => field !== 'seededSession'),
    );

    expect(launchIdleRecordsSchema.parse([olderRecord])[0]?.seededSession).toBe(false);
  });

  it('writes records that read back through the schema the run summary parses them with', () => {
    const launches = readIdleStallStarts(registrationThenStall.join('\n'));

    expect(launchIdleRecordsSchema.parse(JSON.parse(JSON.stringify(launches)))).toEqual(launches);
  });
});

describe('totalIdleStalls', () => {
  it('counts seeded launches and their stall starts apart from the rest', () => {
    const seeded = [
      ...launch(0.02),
      step(2, 'Seeded session: signed in without the auth form'),
      ...tapWithEvent(3.5, 'Tap "가맹점 이름" TextField'),
      step(64, abandoned),
    ];
    const totals = totalIdleStalls([
      { attempt: 'draft', launches: readIdleStallStarts(seeded.join('\n')) },
      {
        attempt: 'people',
        launches: readIdleStallStarts(
          [
            ...launch(0.02),
            step(2, 'Seeded session: signed in without the auth form'),
            ...relaunchThenSelectStall.slice(3),
          ].join('\n'),
        ),
      },
      { attempt: 'local', launches: readIdleStallStarts(registrationThenStall.join('\n')) },
    ]);

    expect(totals.launches).toBe(3);
    expect(totals.launchesThatStalled).toBe(3);
    expect(totals.seededLaunches).toEqual({
      count: 2,
      stallStarts: 2,
      keyboardFocusStallStarts: 1,
    });
  });

  it('adds up steps, openings and stall starts across attempts', () => {
    const totals = totalIdleStalls([
      {
        attempt: 'table-batch.stalled-attempt-1',
        launches: readIdleStallStarts(registrationThenStall.join('\n')),
      },
      {
        attempt: 'table-batch',
        launches: readIdleStallStarts(relaunchThenSelectStall.join('\n')),
      },
    ]);

    expect(totals.launches).toBe(2);
    expect(totals.launchesThatStalled).toBe(2);
    expect(totals.seededLaunches).toEqual({
      count: 0,
      stallStarts: 0,
      keyboardFocusStallStarts: 0,
    });
    expect(totals.stepsByKind['keyboard-focus']).toEqual({ count: 2, stallStarts: 1 });
    expect(totals.stepsByKind['select-menu']).toEqual({ count: 1, stallStarts: 1 });
    expect(totals.keyboardOpeningsByOrdinal).toEqual({
      '1': { count: 1, stallStarts: 0 },
      '2': { count: 1, stallStarts: 1 },
    });
    expect(totals.keyboardOpeningsByDoneTop).toEqual({
      layoutAtFocus: { '517': { count: 1, stallStarts: 0 }, '472': { count: 1, stallStarts: 1 } },
      layoutAtDismissal: { '472': { count: 2, stallStarts: 1 } },
    });
    expect(totals.stallStarts.map(start => start.attempt)).toEqual([
      'table-batch.stalled-attempt-1',
      'table-batch',
    ]);
  });
});
