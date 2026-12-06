import type { Dashboard } from './contracts';
import {
  applyDesignPlan,
  checkCopiedText,
  designPlanGrammar,
  designSystemPrompt,
  designUserMessage,
  DesignPlanError,
  multipleNoteCopyGrammar,
  multipleNoteCopyPrompt,
  noteCopyGrammar,
  noteCopyPrompt,
  parseDesignPlan,
  parseMultipleNoteCopy,
  parseNoteCopy,
  type DesignAction,
  type DesignContext,
  type DesignPlan,
  withNamedTitle,
  withoutTitleEchoes,
} from './design-plan';

/** One grammar-constrained completion on the device; resolves to the raw JSON text. */
export type DesignCompletion = {
  readonly system: string;
  readonly user: string;
  readonly grammar: string;
  readonly maxTokens: number;
  readonly timeoutMs: number;
};

type DesignModel = (completion: DesignCompletion) => Promise<string>;

/** The Android plugin's per-completion cap. */
export const designPlanMaxTokens = 1400;

const noteCopyMaxTokens = 800;

const designPlanTimeoutMs = 120000;

const noteCopyTimeoutMs = 30000;

const multipleNoteCopyTimeoutMs = 60000;

/** The whole design, plan and copies, must finish within this. */
const designTotalTimeoutMs = 180000;

const designUserMessageLimit = 16000;

function widgetChanges(plan: DesignPlan): DesignAction[] {
  return plan.actions.filter(
    action => action.op === 'appendWidget' || action.op === 'replaceWidget',
  );
}

function withNoteText(
  action: DesignAction,
  text: { title: string; content: string },
): DesignAction {
  if (!action.widget) return action;
  return {
    ...action,
    widget: {
      ...action.widget,
      title: text.title || action.widget.title,
      content: text.content || action.widget.content,
    },
  };
}

/** A single new or replaced note: copy its literal title and body from the request in a short second completion. */
async function copySingleNote(options: {
  model: DesignModel;
  plan: DesignPlan;
  request: string;
}): Promise<DesignPlan> {
  const { model, plan, request } = options;
  const changes = widgetChanges(plan);
  const note =
    changes.length === 1 &&
    changes[0].widget?.kind === 'note' &&
    !plan.actions.some(action => action.op === 'setTitle')
      ? changes[0]
      : undefined;
  if (!note) return plan;

  const copy = parseNoteCopy(
    await model({
      system: noteCopyPrompt,
      user: request,
      grammar: noteCopyGrammar(),
      maxTokens: noteCopyMaxTokens,
      timeoutMs: noteCopyTimeoutMs,
    }),
  );
  checkCopiedText(copy, request);
  return {
    actions: plan.actions.map(action => (action === note ? withNoteText(action, copy) : action)),
  };
}

/** Several notes: match each to its text by alias rather than assuming the planner kept the request's order. */
async function copyMultipleNotes(options: {
  model: DesignModel;
  plan: DesignPlan;
  request: string;
  document: Dashboard;
  remainingMs: number;
}): Promise<DesignPlan> {
  const { model, plan, request, document } = options;
  const changes = widgetChanges(plan);
  if (
    changes.length < 2 ||
    !changes.every(action => action.widget?.kind === 'note') ||
    plan.actions.some(action => action.op === 'setTitle')
  )
    return plan;

  const targets = changes.map((action, index) => ({
    target: `note${index}`,
    plannedTitle: action.widget?.title,
    plannedContent: action.widget?.content,
    ...(action.op === 'replaceWidget' && action.index !== null
      ? { originalTitle: document.widgets[action.index]?.title }
      : {}),
  }));

  const timeoutMs = Math.min(multipleNoteCopyTimeoutMs, options.remainingMs);
  if (timeoutMs <= 0)
    throw new DesignPlanError(
      '디자인을 만드는 데 시간이 오래 걸려요. 요청을 줄여 다시 시도하세요.',
    );

  const names = targets.map(target => target.target);

  const copies = parseMultipleNoteCopy(
    await model({
      system: multipleNoteCopyPrompt,
      user: JSON.stringify({ request, targets }),
      grammar: multipleNoteCopyGrammar(names),
      maxTokens: designPlanMaxTokens,
      timeoutMs,
    }),
    names,
  );

  for (const copy of copies) checkCopiedText(copy, request);
  const byAction = new Map(copies.map(copy => [changes[names.indexOf(copy.target)], copy]));
  return {
    actions: plan.actions.map(action => {
      const copy = byAction.get(action);
      return copy ? withNoteText(action, copy) : action;
    }),
  };
}

/** Plans a design change with the on-device model and applies it. Never saves: the caller previews and the user saves. */
export async function generateDesign(options: {
  model: DesignModel;
  context: DesignContext;
  request: string;
  document: Dashboard;
  createId: () => string;
  now: () => number;
}): Promise<Dashboard> {
  const { model, context, request, document } = options;
  const started = options.now();
  const user = designUserMessage({ context, document, request });
  if (user.length > designUserMessageLimit)
    throw new DesignPlanError('요청이 너무 길어요. 요소를 줄여서 다시 시도하세요.');

  const planned = withoutTitleEchoes(
    parseDesignPlan(
      await model({
        system: designSystemPrompt,
        user,
        grammar: designPlanGrammar(context, document.widgets.length),
        maxTokens: designPlanMaxTokens,
        timeoutMs: designPlanTimeoutMs,
      }),
    ),
    request,
  );

  // The copy steps skip any plan that sets a title, so the named title is added only after they ran.
  const singleCopied = await copySingleNote({ model, plan: planned.plan, request });
  const copied = withoutTitleEchoes(
    await copyMultipleNotes({
      model,
      plan: singleCopied,
      request,
      document,
      remainingMs: designTotalTimeoutMs - (options.now() - started),
    }),
    request,
  );
  const plan = planned.echoed || copied.echoed ? withNamedTitle(copied.plan, request) : copied.plan;
  return applyDesignPlan({ document, plan, context, createId: options.createId });
}
