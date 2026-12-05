import { useRef, useState } from 'react';
import {
  categorySchema,
  transactionInputSchema,
  type Transaction,
  type TransactionInput,
} from '../../domain/contracts';
import { failureMessage } from '../../domain/failure-message';
import { seoulDate } from '../../domain/ledger';
import type { ManualDraft } from '../offline/manual-drafts';
import type { People } from '../ledger/PeopleFields';
import type { SaveTransactions } from './transaction-save';
import type { DialogActivity } from './useDialogActivity';
import { useManualDraft, type ManualDraftStore } from './useManualDraft';

type ManualKind = 'purchase' | 'refund';

type Category = TransactionInput['category'];

/** The form's text fields by name; a field that was missing reads as undefined. */
type FormValues = Partial<Record<string, string>>;

const categoryOptions = categorySchema.options;

function manualKindFromChoice(choice: string): ManualKind {
  return choice === 'refund' ? 'refund' : 'purchase';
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
  discardPromptOpen: boolean;
  setDiscardPromptOpen: (open: boolean) => void;
  peopleShown: People;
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
  const [discardPromptOpen, setDiscardPromptOpen] = useState(false);
  const [people, setPeople] = useState<People>({ payerId: userId, consumerId: userId });
  const values = useRef<FormValues>({});
  const [groupCategoryId, setGroupCategoryId] = useState<string | null>(null);
  const [kind, setKind] = useState<ManualKind>('purchase');
  const [refundOf, setRefundOf] = useState<string | null>(null);
  const [category, setCategory] = useState<Category>(categoryOptions[0]);
  // An untouched date input remounted by a tab switch shows its defaultValue again: never read the clock per render.
  const [startDate, setStartDate] = useState<string | null>(null);
  const clientId = useRef<string>(crypto.randomUUID());
  const { busy, setError, runBusy } = activity;
  const refundLinked = kind === 'refund' && !!refundOf;
  const peopleShown = refundLinked ? (ownRows.find(row => row.id === refundOf) ?? people) : people;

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
    return values.current;
  }

  function startNext() {
    clientId.current = crypto.randomUUID();
    values.current = {};
    setRefundOf(null);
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
    clientId.current = saved.clientId;
    setPeople({ payerId: saved.payerId, consumerId: saved.consumerId });
    setKind(saved.kind);
    setRefundOf(saved.refundOf);
    setCategory(saved.category);
    setGroupCategoryId(saved.groupCategoryId);
    setFormVersion(version => version + 1);
    draft.dismissSaved();
    setNotice('보관한 초안을 불러왔어요. 확인하고 기록을 저장하세요.');
  }

  function draftFrom(entered: FormValues): ManualDraft {
    return {
      clientId: clientId.current,
      merchant: entered.merchant ?? '',
      issuer: entered.issuer ?? '',
      amount: entered.amount ?? '',
      date: entered.date ?? '',
      time: entered.time ?? '',
      installments: entered.installments ?? '',
      kind,
      category,
      groupCategoryId,
      refundOf,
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
    const entered = recordValues(form);
    await runBusy(
      async () => {
        const row = transactionInputSchema.parse({
          ...people,
          clientId: clientId.current,
          merchant: entered.merchant,
          issuer: entered.issuer,
          amount: Number(entered.amount),
          currency: 'KRW',
          date: entered.date,
          time: entered.time || null,
          kind: entered.kind,
          installments: Number(entered.installments),
          category,
          groupCategoryId,
          classification: 'confirmed',
          source: 'manual',
          sourceKey: null,
          refundOf: kind === 'refund' ? refundOf : null,
        });
        await save([row]);
      },
      caught => failureMessage(caught, '입력을 확인하세요.'),
    );
  }

  function changeKind(choice: string) {
    setKind(manualKindFromChoice(choice));
    setRefundOf(null);
  }

  function changePeople(changed: Partial<People>) {
    setPeople(current => ({ ...current, ...changed }));
  }

  function changeCategory(chosen: Category | null, chosenGroupCategoryId: string | null) {
    if (chosen) setCategory(chosen);
    setGroupCategoryId(chosenGroupCategoryId);
  }

  function linkRefund(id: string | null) {
    setRefundOf(id);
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
    discardPromptOpen,
    setDiscardPromptOpen,
    peopleShown,
    refundLinked,
    kind,
    refundOf,
    category,
    groupCategoryId,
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
