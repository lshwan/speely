import { useRef, useState } from 'react';
import {
  categorySchema,
  transactionInputSchema,
  type Transaction,
  type TransactionInput,
} from '../../domain/contracts';
import { failureMessage } from '../../domain/failure-message';
import { seoulDate } from '../../domain/ledger';
import {
  manualFieldProblems,
  manualFields,
  type ManualField,
  type ManualFieldProblems,
} from '../../domain/manual-entry';
import { cancelledInstallmentPurchase, type RefundClue } from '../../domain/refund-link';
import { readTypedWon } from '../../domain/won-input';
import type { ManualDraft } from '../offline/manual-drafts';
import type { People } from '../ledger/PeopleFields';
import type { SaveTransactions } from './transaction-save';
import type { DialogActivity } from './useDialogActivity';
import { useManualDraft, type ManualDraftStore } from './useManualDraft';

type ManualKind = 'purchase' | 'refund';

type Category = TransactionInput['category'];

/** A refund's link to its purchase: the one the form suggests until the person picks one or none. */
type RefundChoice = { type: 'suggested' } | { type: 'chosen'; purchaseId: string | null };

/** The form's text fields by name; a field that was missing reads as undefined. */
type FormValues = Partial<Record<string, string>>;

const categoryOptions = categorySchema.options;

const emptyRefundClue: RefundClue = { merchant: '', amountWon: 0, date: '' };

const suggestedRefund: RefundChoice = { type: 'suggested' };

function manualKindFromChoice(choice: string): ManualKind {
  return choice === 'refund' ? 'refund' : 'purchase';
}

/** The typed amount in won, or null when it does not read as one; the form refuses to submit it. */
function typedAmountWon(typed: string | undefined): number | null {
  const read = readTypedWon(typed ?? '');
  return read.type === 'amount' ? read.amountWon : null;
}

/** A draft keeps a readable amount as plain digits, and anything else as the user typed it. */
function draftAmount(typed: string): string {
  const amountWon = typedAmountWon(typed);
  return amountWon === null ? typed : String(amountWon);
}

function refundClueFrom(entered: FormValues): RefundClue {
  return {
    merchant: entered.merchant ?? '',
    amountWon: typedAmountWon(entered.amount) ?? 0,
    date: entered.date ?? '',
  };
}

function linkedPurchaseId(choice: RefundChoice, suggested: Transaction | undefined): string | null {
  switch (choice.type) {
    case 'suggested':
      return suggested?.id ?? null;
    case 'chosen':
      return choice.purchaseId;
    default:
      return choice satisfies never;
  }
}

function restoredRefundChoice(saved: ManualDraft): RefundChoice {
  const chosen: RefundChoice = { type: 'chosen', purchaseId: saved.refundOf };
  switch (saved.refundLink) {
    case 'chosen':
      return chosen;
    case 'suggested':
      return suggestedRefund;
    case undefined:
      return saved.refundOf ? chosen : suggestedRefund;
    default:
      return saved.refundLink satisfies never;
  }
}

/** Opens 더 보기 if the field sits there, then focuses it. */
function revealField(form: HTMLFormElement, field: ManualField) {
  const element = form.elements.namedItem(field);
  if (!(element instanceof HTMLElement)) return;

  const more = element.closest('details');
  if (more) more.open = true;
  element.focus();
}

function formValues(form: HTMLFormElement): FormValues {
  return Object.fromEntries(
    Array.from(new FormData(form), ([name, entry]) => [
      name,
      typeof entry === 'string' ? entry : undefined,
    ]),
  );
}

export type ManualEntry = {
  draft: ManualDraftStore;
  /** Bumped when the form must remount to show new values. */
  formVersion: number;
  /** What the form showed when it was last read; a newly mounted form starts from it. */
  enteredValues: () => FormValues;
  /** The Seoul day held since 직접 기록 first opened, until a save or an untouched close. */
  startDate: string | null;
  notice: string;
  /** The fields the last refused save marked, rechecked as the user edits. */
  fieldProblems: ManualFieldProblems;
  discardPromptOpen: boolean;
  setDiscardPromptOpen: (open: boolean) => void;
  peopleShown: People;
  /** Whether the card owner or consumer differs from the default, the person recording. */
  peopleChosen: boolean;
  refundLinked: boolean;
  kind: ManualKind;
  refundOf: string | null;
  category: Category;
  groupCategoryId: string | null;
  open: () => void;
  /** Forgets the held start date of a form nobody typed in; reports whether it was untouched. */
  resetIfUntouched: () => boolean;
  recordValues: (form: HTMLFormElement) => FormValues;
  /** A fresh id and an empty form for the next entry. */
  startNext: () => void;
  clearSubmittedDraft: (transactions: readonly TransactionInput[]) => Promise<void>;
  retryDraft: () => Promise<void>;
  repairDraft: () => Promise<void>;
  restoreDraft: () => void;
  keepDraft: (form: HTMLFormElement) => Promise<void>;
  deleteDraft: () => Promise<void>;
  submit: (form: HTMLFormElement, save: SaveTransactions) => Promise<void>;
  changeKind: (choice: string) => void;
  changePeople: (changed: Partial<People>) => void;
  changeCategory: (chosen: Category | null, chosenGroupCategoryId: string | null) => void;
  linkRefund: (id: string | null) => void;
};

/** The 직접 기록 form's state, its device draft and its save, kept while the dialog switches tabs. */
export function useManualEntry({
  userId,
  group,
  ownRows,
  activity,
}: {
  userId: string;
  group: string;
  ownRows: readonly Transaction[];
  activity: DialogActivity;
}): ManualEntry {
  const draft = useManualDraft(userId, group);
  const [formVersion, setFormVersion] = useState(0);
  const [notice, setNotice] = useState('');
  const [fieldProblems, setFieldProblems] = useState<ManualFieldProblems>({});
  const [discardPromptOpen, setDiscardPromptOpen] = useState(false);
  const [people, setPeople] = useState<People>({ payerId: userId, consumerId: userId });
  const values = useRef<FormValues>({});
  const [groupCategoryId, setGroupCategoryId] = useState<string | null>(null);
  const [kind, setKind] = useState<ManualKind>('purchase');
  const [refundChoice, setRefundChoice] = useState<RefundChoice>(suggestedRefund);
  const [refundClue, setRefundClue] = useState<RefundClue>(emptyRefundClue);
  const [category, setCategory] = useState<Category>(categoryOptions[0]);
  // An untouched date input remounted by a tab switch shows its defaultValue again: never read the clock per render.
  const [startDate, setStartDate] = useState<string | null>(null);
  const clientId = useRef<string>(crypto.randomUUID());
  const { busy, setError, runBusy } = activity;
  const suggestedPurchase =
    kind === 'refund' && refundChoice.type === 'suggested'
      ? cancelledInstallmentPurchase(ownRows, refundClue)
      : undefined;
  const refundOf = kind === 'refund' ? linkedPurchaseId(refundChoice, suggestedPurchase) : null;
  const linkedPurchase = ownRows.find(row => row.id === refundOf);
  const refundLinked = !!refundOf;
  const peopleShown = linkedPurchase ?? people;
  const categoryShown = linkedPurchase?.category ?? category;
  const groupCategoryIdShown = linkedPurchase
    ? (linkedPurchase.groupCategoryId ?? null)
    : groupCategoryId;

  function open() {
    setStartDate(current => current ?? seoulDate(new Date()));
  }

  function resetIfUntouched(): boolean {
    const untouched = Object.keys(values.current).length === 0;
    if (untouched) setStartDate(null);
    return untouched;
  }

  function recordValues(form: HTMLFormElement): FormValues {
    values.current = formValues(form);
    setRefundClue(refundClueFrom(values.current));
    if (Object.keys(fieldProblems).length > 0) recheckProblems(values.current);
    return values.current;
  }

  function recheckProblems(entered: FormValues) {
    const parsed = transactionInputSchema.safeParse(candidateFrom(entered));
    setFieldProblems(parsed.success ? {} : manualFieldProblems(parsed.error.issues));
  }

  function startNext() {
    clientId.current = crypto.randomUUID();
    values.current = {};
    setFieldProblems({});
    setRefundClue(emptyRefundClue);
    setRefundChoice(suggestedRefund);
    setFormVersion(version => version + 1);
  }

  async function clearSubmittedDraft(transactions: readonly TransactionInput[]) {
    const stored = draft.storedDraft();
    if (!stored || !transactions.some(row => row.clientId === stored.clientId)) return;

    await draft.save(null);
  }

  async function retryDraft() {
    if (busy) return;

    setError('');
    await runBusy(async () => {
      if (await draft.reload()) setDiscardPromptOpen(false);
    });
  }

  async function repairDraft() {
    if (busy) return;

    setError('');
    await runBusy(async () => {
      await draft.discardUnreadable();
      setDiscardPromptOpen(false);
      setNotice('읽을 수 없는 초안을 삭제했어요. 현재 입력은 그대로 보관할 수 있어요.');
    });
  }

  function restoreDraft() {
    const saved = draft.savedDraft;
    if (!saved) return;

    values.current = {
      merchant: saved.merchant,
      issuer: saved.issuer,
      amount: saved.amount,
      date: saved.date,
      time: saved.time,
      installments: saved.installments,
    };
    setRefundClue(refundClueFrom(values.current));
    clientId.current = saved.clientId;
    setPeople({ payerId: saved.payerId, consumerId: saved.consumerId });
    setKind(saved.kind);
    setRefundChoice(restoredRefundChoice(saved));
    setCategory(saved.category);
    setGroupCategoryId(saved.groupCategoryId);
    setFieldProblems({});
    setFormVersion(version => version + 1);
    draft.dismissSaved();
    setNotice('보관한 초안을 불러왔어요. 확인하고 기록을 저장하세요.');
  }

  function draftFrom(entered: FormValues): ManualDraft {
    return {
      clientId: clientId.current,
      merchant: entered.merchant ?? '',
      issuer: entered.issuer ?? '',
      amount: draftAmount(entered.amount ?? ''),
      date: entered.date ?? '',
      time: entered.time ?? '',
      installments: entered.installments ?? '',
      kind,
      category: categoryShown,
      groupCategoryId: groupCategoryIdShown,
      refundOf,
      refundLink: refundChoice.type,
      payerId: people.payerId ?? null,
      consumerId: people.consumerId ?? null,
    };
  }

  async function keepDraft(form: HTMLFormElement) {
    if (busy || !draft.ready) return;

    setError('');
    setNotice('');
    const entered = recordValues(form);
    await runBusy(
      async () => {
        await draft.save(draftFrom(entered));
        setNotice('이 기기에 초안을 보관했어요. 7일 안에 같은 계정으로 이어 쓸 수 있어요.');
      },
      caught => failureMessage(caught, '초안을 보관하지 못했어요.'),
    );
  }

  async function deleteDraft() {
    await runBusy(async () => {
      await draft.save(null);
      setNotice('기기의 초안을 삭제했어요.');
    });
  }

  async function submit(form: HTMLFormElement, save: SaveTransactions) {
    if (busy) return;

    setError('');
    const parsed = transactionInputSchema.safeParse(candidateFrom(recordValues(form)));
    if (!parsed.success) {
      refuse(form, manualFieldProblems(parsed.error.issues));
      return;
    }

    setFieldProblems({});
    await runBusy(
      () => save([parsed.data]),
      caught => failureMessage(caught, '입력을 확인하세요.'),
    );
  }

  /** The save payload the typed values would send, not yet validated. */
  function candidateFrom(entered: FormValues): unknown {
    return {
      ...people,
      clientId: clientId.current,
      merchant: entered.merchant,
      issuer: entered.issuer,
      amount: typedAmountWon(entered.amount) ?? Number.NaN,
      currency: 'KRW',
      date: entered.date,
      time: entered.time || null,
      kind: entered.kind,
      installments: Number(entered.installments),
      category: categoryShown,
      groupCategoryId: groupCategoryIdShown,
      classification: 'confirmed',
      source: 'manual',
      sourceKey: null,
      refundOf,
    };
  }

  function refuse(form: HTMLFormElement, problems: ManualFieldProblems) {
    setFieldProblems(problems);
    const firstField = manualFields.find(field => problems[field] !== undefined);
    if (firstField) revealField(form, firstField);
    else setError('입력을 확인하세요.');
  }

  function changeKind(choice: string) {
    setKind(manualKindFromChoice(choice));
    setRefundChoice(suggestedRefund);
  }

  function changePeople(changed: Partial<People>) {
    setPeople(current => ({ ...current, ...changed }));
  }

  function changeCategory(chosen: Category | null, chosenGroupCategoryId: string | null) {
    if (chosen) setCategory(chosen);
    setGroupCategoryId(chosenGroupCategoryId);
  }

  function linkRefund(id: string | null) {
    setRefundChoice({ type: 'chosen', purchaseId: id });
    const original = ownRows.find(row => row.id === id);
    if (!original) return;

    setCategory(original.category);
    setGroupCategoryId(original.groupCategoryId ?? null);
  }

  return {
    draft,
    formVersion,
    enteredValues: () => values.current,
    startDate,
    notice,
    fieldProblems,
    discardPromptOpen,
    setDiscardPromptOpen,
    peopleShown,
    peopleChosen: people.payerId !== userId || people.consumerId !== userId,
    refundLinked,
    kind,
    refundOf,
    category: categoryShown,
    groupCategoryId: groupCategoryIdShown,
    open,
    resetIfUntouched,
    recordValues,
    startNext,
    clearSubmittedDraft,
    retryDraft,
    repairDraft,
    restoreDraft,
    keepDraft,
    deleteDraft,
    submit,
    changeKind,
    changePeople,
    changeCategory,
    linkRefund,
  };
}
