import { categoryDisclosure } from '../../domain/jev-category';
import { extractionDisclosure } from '../../domain/extraction/jev-extraction';
import { classifyExtractedRows } from '../model/category-client';
import { useCategorySuggestions } from './useCategorySuggestions';
import { extractWithJev } from '../model/extraction-client';
import { readImportTable } from '../../domain/extraction/table-import';
import { ExtractionSectionError, extractionInputs } from '../../domain/extraction/extraction-batch';
import type { ImportDraft } from '../offline/import-drafts';
import type { ManualDraft } from '../offline/manual-drafts';
import type { PendingImport } from '../offline/import-outbox';
import { readStatementFile } from './read-statement-file';
import { chunkStatementText } from '../../domain/extraction/statement-chunks';
import { importTextLimit } from '../../domain/extraction/import-limits';
import { unreadSourceLines, type UnreadLine } from '../../domain/extraction/unread-lines';
import { StatementPartPicker, type StatementPart } from './StatementPartPicker';
import { TableImportReview } from './TableImportReview';
import { CategorySelect } from '../ledger/CategorySelect';
import { PeopleFields, type People } from '../ledger/PeopleFields';
import {
  storedCaptureExtraction,
  type CaptureExtraction,
} from '../../domain/extraction/capture-reader';
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { X } from 'lucide-react';
import { api, ApiClientError } from '../api';
import {
  duplicateReviewsSchema,
  type DuplicateReview,
  type DuplicateResolution,
} from '../../domain/duplicates';
import {
  categorySchema,
  maximumAmountWon,
  maximumInstallmentMonths,
  transactionInputSchema,
  type Transaction,
  type TransactionInput,
  type GroupCategory,
} from '../../domain/contracts';
import { seoulDate } from '../../domain/ledger';
import type { CapturedRecord } from '../native/capture';
import { DuplicateReviewForm, type DuplicateReviewState } from './DuplicateReviewForm';
import { ImportDraftControls } from './ImportDraftControls';
import { ImportPreview, type PreviewRow } from './ImportPreview';
import { UnkeptReviewPrompt } from './UnkeptReviewPrompt';
import { previewRowProblems, previewTransactionCandidate } from '../../domain/import-review';
import { ManualDraftControls } from './ManualDraftControls';
import { PendingImportRecovery, type PendingImportAction } from './PendingImportRecovery';
import { RefundLink } from './RefundLink';
import { useDialogFocusTrap } from './useDialogFocusTrap';
import { useImportDraft } from './useImportDraft';
import { useImportOutbox } from './useImportOutbox';
import { useManualDraft } from './useManualDraft';

type ImportSource = 'paste' | 'file' | 'sms' | 'notification';

type ManualKind = 'purchase' | 'refund';

/** How a read row's source key is told apart from its siblings in the same source. */
type SourceKeyBasis = 'position' | 'table-row';

type FailedSection = { raw: string; excerpt: string; index: number; count: number };

type FileParts = { parts: readonly StatementPart[]; table: boolean; selectedIndex: number };

/** Whether a staged import is sent at once, or held on the device until the server confirms the session. */
export type ImportDelivery = 'send' | 'hold-until-session-check';

/** The source and rows last kept on the device, compared by identity with what is on screen. */
type KeptReview = { raw: string; drafts: readonly PreviewRow[] };

type ImportResult = { inserted: number; duplicates: number; captureId: string | null };

const categoryOptions = categorySchema.options;

const sourceKeyVersion = 'speely-import-v1';

const positionKeyCount = 100;

const spreadsheetFileName = /\.(xlsx|xls)$/i;

const heldSaveNotice = '직접 기록을 저장했어요.';

const keptImportDraftNotice = '원문과 확인 내역을 이 기기에 암호화해 보관했어요.';

const previewSaveFailedMessage = '등록하지 못했어요. 다시 시도해 주세요.';

/** Two saves made in one sitting, reported together once the sheet closes. */
function combinedResult(earlier: ImportResult, later: ImportResult): ImportResult {
  return {
    captureId: later.captureId ?? earlier.captureId,
    inserted: earlier.inserted + later.inserted,
    duplicates: earlier.duplicates + later.duplicates,
  };
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function sourceIdentity(source: string, raw: string): string {
  return `${source}:${raw.replaceAll('\r\n', '\n').trim()}`;
}

function sourceKey(sourceDigest: string, suffix: number | string): Promise<string> {
  return sha256Hex(`${sourceKeyVersion}:${sourceDigest}:${suffix}`);
}

/** Every source key a review of the kept draft's source could have produced. */
async function importDraftSourceKeys(imported: ImportDraft): Promise<Set<string>> {
  const sourceDigest = await sha256Hex(sourceIdentity(imported.source, imported.raw));
  const suffixes: (number | string)[] = [...Array(positionKeyCount).keys()];

  // Table keys follow the original row (past 100 too); derive them from the kept source only.
  try {
    suffixes.push(...readImportTable(imported.raw).map((_row, index) => `table-row-${index + 1}`));
  } catch {
    // Plain text extraction still uses legacy section indices.
  }

  return new Set(await Promise.all(suffixes.map(suffix => sourceKey(sourceDigest, suffix))));
}

async function postTransactions(
  groupId: string,
  transactions: TransactionInput[],
  resolutions: DuplicateResolution[],
): Promise<{ duplicate: boolean }[]> {
  const results = await api<{ duplicate: boolean }[]>(`/groups/${groupId}/transactions`, 'POST', {
    transactions,
    resolutions,
  });
  const unexpected =
    results.length !== transactions.length ||
    results.some(row => typeof row.duplicate !== 'boolean');
  if (unexpected) {
    throw new Error('서버 응답을 확인하지 못했어요. 보관된 요청으로 다시 확인하세요.');
  }

  return results;
}

function duplicateReviewsIn(error: unknown): DuplicateReview[] | undefined {
  if (!(error instanceof ApiClientError) || error.status !== 409) return undefined;

  const { details } = error;
  if (!details || typeof details !== 'object' || !('duplicateReviews' in details)) return undefined;

  return duplicateReviewsSchema.parse(details.duplicateReviews);
}

function errorMessage(error: unknown, fallback = ''): string {
  return error instanceof Error ? error.message : fallback;
}

function formText(entry: FormDataEntryValue | undefined, fallback = ''): string {
  return typeof entry === 'string' ? entry : fallback;
}

function manualKindFromChoice(choice: string): ManualKind {
  return choice === 'refund' ? 'refund' : 'purchase';
}

export function ImportDialog({
  open,
  group,
  onClose,
  onDone,
  initialCapture,
  rows,
  userId,
  members,
  groupCategories,
  delivery = 'send',
  resendQueued = false,
}: {
  open: boolean;
  group: string;
  onClose: () => void;
  onDone: (result: ImportResult) => void;
  initialCapture?: CapturedRecord;
  rows: Transaction[];
  userId: string;
  members: { id: string; name: string }[];
  groupCategories: GroupCategory[];
  delivery?: ImportDelivery;
  resendQueued?: boolean;
}) {
  const [error, setError] = useState('');
  const outbox = useImportOutbox(userId, group, setError);
  const manualDraft = useManualDraft(userId, group);
  const importDraft = useImportDraft(userId, group);
  const [duplicateReview, setDuplicateReview] = useState<DuplicateReviewState | null>(null);
  const [importDiscardPrompt, setImportDiscardPrompt] = useState(false);
  const [importDraftNotice, setImportDraftNotice] = useState('');
  const [manualFormVersion, setManualFormVersion] = useState(0);
  const [manualDraftNotice, setManualDraftNotice] = useState('');
  const [manualDiscardPrompt, setManualDiscardPrompt] = useState(false);
  const [bulkPeople, setBulkPeople] = useState<People>({ payerId: null, consumerId: null });
  const [bulkIssuer, setBulkIssuer] = useState('');
  const [manualPeople, setManualPeople] = useState<People>({ payerId: userId, consumerId: userId });
  const manualValues = useRef<Record<string, FormDataEntryValue>>({});
  const [manualGroupCategoryId, setManualGroupCategoryId] = useState<string | null>(null);
  const [manualKind, setManualKind] = useState<ManualKind>('purchase');
  const [manualRefundOf, setManualRefundOf] = useState<string | null>(null);
  const [manualCategory, setManualCategory] = useState<(typeof categoryOptions)[number]>(
    categoryOptions[0],
  );
  const ownRows = rows.filter(row => row.ownerId === userId);
  const [entryMode, setEntryMode] = useState<'paste' | 'manual'>('paste');
  // An untouched date input remounted by a tab switch shows its defaultValue again: never read the clock per render.
  const [manualStartDate, setManualStartDate] = useState<string | null>(null);
  const [source, setSource] = useState<ImportSource>(initialCapture?.source ?? 'paste');
  const [raw, setRaw] = useState(initialCapture?.raw ?? '');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [suggestCategories, setSuggestCategories] = useState(true);
  const [categorizing, setCategorizing] = useState(false);
  const categoryController = useRef<AbortController | null>(null);
  const categorySuggestions = useCategorySuggestions();
  useEffect(() => () => categoryController.current?.abort(), []);
  const extractionController = useRef<AbortController | null>(null);
  useEffect(() => () => extractionController.current?.abort(), []);
  const [showTable, setShowTable] = useState(false);
  const [failedSection, setFailedSection] = useState<FailedSection | null>(null);
  const fileReadVersion = useRef(0);
  const [fileReading, setFileReading] = useState(false);
  const [fileParts, setFileParts] = useState<FileParts | null>(null);
  const [previewRows, setPreviewRows] = useState<PreviewRow[]>([]);
  const [unreadLines, setUnreadLines] = useState<UnreadLine[]>([]);
  const [keptReview, setKeptReview] = useState<KeptReview | null>(null);
  const [unkeptClosePrompt, setUnkeptClosePrompt] = useState(false);
  const [heldCompletion, setHeldCompletion] = useState<ImportResult | null>(null);
  const [saveAttempted, setSaveAttempted] = useState(false);
  const [previewSaveError, setPreviewSaveError] = useState('');
  const reviewKept = keptReview?.raw === raw && keptReview.drafts === previewRows;
  const hasUnkeptReview = !initialCapture && previewRows.length > 0 && !reviewKept;
  useEffect(() => {
    if (!hasUnkeptReview) return;

    const warnBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [hasUnkeptReview]);
  const manualId = useRef<string>(crypto.randomUUID());
  const { dialogRef, keepTabInDialog } = useDialogFocusTrap(open);

  useEffect(() => {
    if (!open) return;

    const readVersions = fileReadVersion;
    return () => {
      // A read still in flight when the dialog closes must not land in it.
      readVersions.current++;
      setFileReading(false);
    };
  }, [open]);

  async function runBusy(
    task: () => Promise<void>,
    describeError: (error: unknown) => string = errorMessage,
  ): Promise<void> {
    setBusy(true);
    try {
      await task();
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      setBusy(false);
    }
  }

  function changeRaw(value: string, nextSource: 'paste' | 'file') {
    fileReadVersion.current++;
    setFileReading(false);
    setRaw(value);
    setSource(nextSource);
    setPreviewRows([]);
    setUnreadLines([]);
    setSaveAttempted(false);
    setPreviewSaveError('');
    categorySuggestions.forget();
    setBulkIssuer('');
    setShowTable(false);
    setError('');
    setFailedSection(null);
  }

  function currentSourceIdentity(): string {
    if (initialCapture) return `${initialCapture.source}:${initialCapture.sourceId}`;
    return sourceIdentity(source, raw);
  }

  async function applyExtraction(extraction: CaptureExtraction, keyBasis: SourceKeyBasis) {
    const sourceDigest = await sha256Hex(currentSourceIdentity());
    const keyedRows = await Promise.all(
      extraction.map(async (row, index) => ({
        ...row,
        payerId: null,
        consumerId: null,
        refundOf: null,
        clientId: crypto.randomUUID(),
        sourceKey: await sourceKey(
          sourceDigest,
          keyBasis === 'table-row' ? `table-row-${row.sectionIndex}` : index,
        ),
      })),
    );
    setPreviewRows(keyedRows);
    setUnreadLines(keyBasis === 'position' ? unreadSourceLines(extraction) : []);
    setSaveAttempted(false);
    setPreviewSaveError('');
  }

  // Keep below applyExtraction: a call to a later-declared function stops the React lint rules analysing this component.
  useEffect(() => {
    if (
      !initialCapture ||
      (!initialCapture.extraction && initialCapture.modelOutput === undefined)
    ) {
      return;
    }

    void Promise.resolve()
      .then(() =>
        applyExtraction(
          storedCaptureExtraction(initialCapture).map(row => ({ ...row, category: '기타' })),
          'position',
        ),
      )
      .catch(() => setError('저장된 읽기 결과를 열지 못했어요. 다시 읽어 주세요.'));
  }, []);

  function endModelWork() {
    setBusy(false);
    setProgress('');
    setCategorizing(false);
    categoryController.current = null;
  }

  function showFailedSection(sectionError: ExtractionSectionError) {
    const excerpt = extractionInputs(raw)[sectionError.sectionIndex - 1];
    if (!excerpt) return;

    setFailedSection({
      raw,
      excerpt,
      index: sectionError.sectionIndex,
      count: sectionError.sectionCount,
    });
  }

  async function extract() {
    if (busy || fileReading) return;

    setBusy(true);
    setError('');
    setPreviewRows([]);
    setUnreadLines([]);
    setFailedSection(null);
    categorySuggestions.forget();
    try {
      const readController = new AbortController();
      extractionController.current = readController;
      const extracted = await extractWithJev(raw, setProgress, readController.signal);
      const uncategorized = extracted.map(row => ({ ...row, category: '기타' as const }));
      await applyExtraction(uncategorized, 'position');

      if (suggestCategories) {
        const controller = new AbortController();
        categoryController.current = controller;
        setCategorizing(true);
        const classified = await classifyExtractedRows(uncategorized, {
          onProgress: setProgress,
          signal: controller.signal,
          suggestions: categorySuggestions,
        });
        await applyExtraction(classified, 'position');
      }
    } catch (caught) {
      setError(errorMessage(caught));
      if (caught instanceof ExtractionSectionError) showFailedSection(caught);
    } finally {
      endModelWork();
    }
  }

  async function classifyPreview() {
    if (busy || !previewRows.length) return;

    setBusy(true);
    setError('');
    const controller = new AbortController();
    categoryController.current = controller;
    setCategorizing(true);
    try {
      const classified = await classifyExtractedRows(previewRows, {
        onProgress: setProgress,
        signal: controller.signal,
        suggestions: categorySuggestions,
      });
      const categoryByClientId = new Map(classified.map(row => [row.clientId, row.category]));
      setPreviewRows(current =>
        current.map(row => ({
          ...row,
          category: categoryByClientId.get(row.clientId) ?? row.category,
        })),
      );
    } catch (caught) {
      setError(errorMessage(caught, '분류를 완료하지 못했어요.'));
    } finally {
      endModelWork();
    }
  }

  async function clearSubmittedManualDraft(transactions: TransactionInput[]) {
    const stored = manualDraft.storedDraft();
    if (!stored || !transactions.some(row => row.clientId === stored.clientId)) return;

    await manualDraft.save(null);
  }

  async function clearSubmittedImportDraft(transactions: TransactionInput[]) {
    const stored = importDraft.storedDraft();
    if (!stored || !transactions.some(row => row.source === stored.source)) return;

    const storedKeys = await importDraftSourceKeys(stored);
    if (!transactions.some(row => row.sourceKey && storedKeys.has(row.sourceKey))) return;

    await storeImportDraft(null);
  }

  async function persist(
    transactions: TransactionInput[],
    resolutions: DuplicateResolution[] = [],
  ) {
    const captureId = initialCapture?.id ?? null;
    if (delivery === 'hold-until-session-check') {
      await outbox.hold({ transactions, resolutions, captureId });
      await clearSubmittedManualDraft(transactions);
      await clearSubmittedImportDraft(transactions);
      outbox.showQueued();
      return;
    }

    const staged = await outbox.stage({ transactions, resolutions, captureId });

    try {
      const results = await postTransactions(group, transactions, resolutions);
      // Reported after the save answers; the request never delays or fails the import.
      void categorySuggestions.sendFeedback(
        transactions.filter(transaction => transaction.source !== 'manual'),
      );
      await clearSubmittedManualDraft(transactions);
      await clearSubmittedImportDraft(transactions);
      await outbox.removeQueued();
      finishImport(transactions, {
        captureId: staged.payload.captureId,
        inserted: results.filter(row => !row.duplicate).length,
        duplicates: results.filter(row => row.duplicate).length,
      });
    } catch (caught) {
      const reviews = duplicateReviewsIn(caught);
      if (reviews) {
        outbox.hideRecovered();
        setDuplicateReview({ transactions, reviews, resolutions });
        return;
      }

      const rejected = caught instanceof ApiClientError && caught.status === 400;
      if (rejected && outbox.hasQueued()) {
        await outbox.removeQueued();
      } else {
        outbox.showQueued();
      }
      throw caught;
    }
  }

  async function resendPending(pending: PendingImport) {
    if (busy) return;

    setError('');
    await runBusy(() => persist(pending.payload.transactions, pending.payload.resolutions));
  }

  const queuedResendStarted = useRef(false);
  const resendQueuedOnce = useEffectEvent((pending: PendingImport) => {
    if (queuedResendStarted.current) return;

    queuedResendStarted.current = true;
    void resendPending(pending);
  });
  useEffect(() => {
    if (resendQueued && outbox.recovered) resendQueuedOnce(outbox.recovered);
  }, [resendQueued, outbox.recovered]);

  async function forgetPending(pending: PendingImport) {
    const confirmed = confirm(
      '기기에 보관한 재시도 요청을 삭제할까요? 이미 서버에 등록된 거래는 삭제되지 않습니다.',
    );
    if (!confirmed) return;

    await runBusy(async () => {
      await outbox.forget(pending);
      setError('');
      setPreviewSaveError('');
    });
  }

  async function submitDuplicateReview(review: DuplicateReviewState) {
    if (busy) return;

    setError('');
    await runBusy(() => persist(review.transactions, review.resolutions));
  }

  function leaveDuplicateReview() {
    setDuplicateReview(null);
    outbox.showQueuedIfResumed();
    setError('');
  }

  async function retryManualDraft() {
    if (busy) return;

    setError('');
    await runBusy(async () => {
      if (await manualDraft.reload()) setManualDiscardPrompt(false);
    });
  }

  async function repairManualDraft() {
    if (busy) return;

    setError('');
    await runBusy(async () => {
      await manualDraft.discardUnreadable();
      setManualDiscardPrompt(false);
      setManualDraftNotice('읽을 수 없는 초안을 삭제했어요. 현재 입력은 그대로 보관할 수 있어요.');
    });
  }

  function openManualEntry() {
    setManualStartDate(current => current ?? seoulDate(new Date()));
    setEntryMode('manual');
  }

  function restoreManualDraft() {
    const draft = manualDraft.savedDraft;
    if (!draft) return;

    manualValues.current = {
      merchant: draft.merchant,
      issuer: draft.issuer,
      amount: draft.amount,
      date: draft.date,
      time: draft.time,
      installments: draft.installments,
    };
    manualId.current = draft.clientId;
    setManualPeople({ payerId: draft.payerId, consumerId: draft.consumerId });
    setManualKind(draft.kind);
    setManualRefundOf(draft.refundOf);
    setManualCategory(draft.category);
    setManualGroupCategoryId(draft.groupCategoryId);
    setManualFormVersion(version => version + 1);
    manualDraft.dismissSaved();
    setManualDraftNotice('보관한 초안을 불러왔어요. 확인하고 기록을 저장하세요.');
  }

  function manualDraftFrom(values: Record<string, FormDataEntryValue>): ManualDraft {
    return {
      clientId: manualId.current,
      merchant: formText(values.merchant),
      issuer: formText(values.issuer),
      amount: formText(values.amount),
      date: formText(values.date),
      time: formText(values.time),
      installments: formText(values.installments),
      kind: manualKind,
      category: manualCategory,
      groupCategoryId: manualGroupCategoryId,
      refundOf: manualRefundOf,
      payerId: manualPeople.payerId ?? null,
      consumerId: manualPeople.consumerId ?? null,
    };
  }

  async function keepManualDraft(form: HTMLFormElement) {
    if (busy || !manualDraft.ready) return;

    setError('');
    setManualDraftNotice('');
    const values = Object.fromEntries(new FormData(form));
    manualValues.current = values;
    await runBusy(
      async () => {
        await manualDraft.save(manualDraftFrom(values));
        setManualDraftNotice(
          '이 기기에 초안을 보관했어요. 7일 안에 같은 계정으로 이어 쓸 수 있어요.',
        );
      },
      caught => errorMessage(caught, '초안을 보관하지 못했어요.'),
    );
  }

  async function deleteManualDraft() {
    await runBusy(async () => {
      await manualDraft.save(null);
      setManualDraftNotice('기기의 초안을 삭제했어요.');
    });
  }

  async function reloadImportDraft() {
    if (busy) return;

    setError('');
    await runBusy(async () => {
      if (await importDraft.reload()) setImportDiscardPrompt(false);
    });
  }

  async function repairImportDraft() {
    if (busy) return;

    setError('');
    await runBusy(async () => {
      await importDraft.discardUnreadable();
      setImportDiscardPrompt(false);
      setImportDraftNotice('읽을 수 없는 가져오기 초안을 삭제했어요. 현재 입력은 유지됩니다.');
    });
  }

  /** The source an import draft may be kept for now, or null while that is not allowed. */
  function storableImportSource(): 'paste' | 'file' | null {
    if (busy || fileReading || !importDraft.ready || initialCapture) return null;
    return source === 'paste' || source === 'file' ? source : null;
  }

  async function storeImportDraft(payload: ImportDraft | null) {
    await importDraft.save(payload);
    setKeptReview(payload && { raw: payload.raw, drafts: payload.drafts });
  }

  async function saveImportDraft(payload: ImportDraft | null, notice: string) {
    setError('');
    await runBusy(async () => {
      await storeImportDraft(payload);
      setImportDraftNotice(notice);
    });
  }

  function currentImportDraft(): ImportDraft | null {
    const storableSource = storableImportSource();
    if (!storableSource) return null;

    return { raw, source: storableSource, drafts: previewRows, tableReview: showTable };
  }

  async function keepImportDraft() {
    const draft = currentImportDraft();
    if (!draft) return;

    await saveImportDraft(draft, keptImportDraftNotice);
  }

  async function keepImportDraftAndClose() {
    const draft = currentImportDraft();
    if (!draft) return;

    setError('');
    await runBusy(async () => {
      await storeImportDraft(draft);
      setImportDraftNotice(keptImportDraftNotice);
      closeDialog();
    });
  }

  async function deleteImportDraft() {
    if (!storableImportSource()) return;

    await saveImportDraft(null, '기기의 가져오기 초안을 삭제했어요.');
  }

  function restoreImportDraft() {
    const saved = importDraft.savedDraft;
    if (busy || fileReading || initialCapture || !saved) return;

    const keepsCurrentInput =
      raw.trim() &&
      !confirm(
        '현재 입력과 미리보기를 보관한 초안으로 바꿀까요? 아직 보관하지 않은 수정 내용과 표의 행 선택은 사라집니다.',
      );
    if (keepsCurrentInput) return;

    setFileParts(null);
    changeRaw(saved.raw, saved.source);
    setShowTable(saved.tableReview ?? false);
    setPreviewRows(saved.drafts);
    setKeptReview({ raw: saved.raw, drafts: saved.drafts });
    setImportDraftNotice('보관한 원문과 확인 내역을 불러왔어요. 등록 전에 확인하세요.');
  }

  function handleFilePartSelect(index: number) {
    const part = fileParts?.parts[index];
    if (!fileParts || !part) return;

    changeRaw(part.text, 'file');
    setFileParts({ ...fileParts, selectedIndex: index });
    setShowTable(fileParts.table);
  }

  async function readSelectedFile(file: File | undefined) {
    if (!file) return;

    fileReadVersion.current++;
    const version = fileReadVersion.current;
    const isCurrentRead = () => version === fileReadVersion.current;
    setFileReading(true);
    setError('');
    try {
      const sheets = await readStatementFile(file);
      if (!isCurrentRead()) return;

      const parts = chunkStatementText(sheets).map(text => ({ id: crypto.randomUUID(), text }));
      const table = spreadsheetFileName.test(file.name);
      changeRaw(parts[0].text, 'file');
      setFileParts(parts.length > 1 ? { parts, table, selectedIndex: 0 } : null);
      setShowTable(table);
    } catch (caught) {
      if (isCurrentRead()) setError(errorMessage(caught));
    } finally {
      if (isCurrentRead()) setFileReading(false);
    }
  }

  async function submitManual(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    setError('');
    const values = Object.fromEntries(new FormData(event.currentTarget));
    manualValues.current = values;
    await runBusy(
      async () => {
        const row = transactionInputSchema.parse({
          ...manualPeople,
          clientId: manualId.current,
          merchant: values.merchant,
          issuer: values.issuer,
          amount: Number(values.amount),
          currency: 'KRW',
          date: values.date,
          time: values.time || null,
          kind: values.kind,
          installments: Number(values.installments),
          category: manualCategory,
          groupCategoryId: manualGroupCategoryId,
          classification: 'confirmed',
          source: 'manual',
          sourceKey: null,
          refundOf: manualKind === 'refund' ? manualRefundOf : null,
        });
        await persist([row]);
      },
      caught => errorMessage(caught, '입력을 확인하세요.'),
    );
  }

  async function submitPreview() {
    if (busy || fileReading) return;

    setError('');
    setPreviewSaveError('');
    if (previewRowProblems(previewRows, source).size > 0) {
      setSaveAttempted(true);
      return;
    }

    setBusy(true);
    try {
      const transactions = previewRows.map(row =>
        transactionInputSchema.parse(previewTransactionCandidate(row, source)),
      );
      await persist(transactions);
    } catch (caught) {
      setPreviewSaveError(errorMessage(caught, previewSaveFailedMessage));
    } finally {
      setBusy(false);
    }
  }

  function linkManualRefund(id: string | null) {
    setManualRefundOf(id);
    const original = ownRows.find(row => row.id === id);
    if (!original) return;

    setManualCategory(original.category);
    setManualGroupCategoryId(original.groupCategoryId ?? null);
  }

  /** Whether every read row is already staged on the device, by a failed save or a duplicate review. */
  function previewStagedOnDevice(): boolean {
    const staged = outbox.recovered?.payload.transactions ?? duplicateReview?.transactions;
    if (!staged) return false;

    const stagedIds = new Set(staged.map(transaction => transaction.clientId));
    return previewRows.every(row => stagedIds.has(row.clientId));
  }

  /** Completes a save, unless it left read rows that are neither saved nor kept: those ask first. */
  function finishImport(saved: readonly TransactionInput[], result: ImportResult) {
    const savedIds = new Set(saved.map(transaction => transaction.clientId));
    const leavesUnkeptRows =
      hasUnkeptReview && !previewRows.every(row => savedIds.has(row.clientId));
    const completion = heldCompletion ? combinedResult(heldCompletion, result) : result;
    if (!leavesUnkeptRows) {
      onDone(completion);
      return;
    }

    setHeldCompletion(completion);
    startNextManualEntry();
    setEntryMode('paste');
    setImportDraftNotice(heldSaveNotice);
    setUnkeptClosePrompt(true);
  }

  function startNextManualEntry() {
    manualId.current = crypto.randomUUID();
    manualValues.current = {};
    setManualRefundOf(null);
    setManualFormVersion(version => version + 1);
  }

  function requestClose() {
    if (hasUnkeptReview && !previewStagedOnDevice()) {
      setUnkeptClosePrompt(true);
      return;
    }
    closeDialog();
  }

  function closeDialog() {
    setUnkeptClosePrompt(false);
    const manualEntryUntouched = Object.keys(manualValues.current).length === 0;
    if (manualEntryUntouched) {
      setManualStartDate(null);
      setEntryMode('paste');
    }
    if (heldCompletion) onDone(heldCompletion);
    else onClose();
  }

  function handleDialogKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape' && !busy) {
      event.preventDefault();
      if (unkeptClosePrompt) setUnkeptClosePrompt(false);
      else requestClose();
    }
    keepTabInDialog(event);
  }

  function renderManualForm() {
    const manualRefundLinked = manualKind === 'refund' && !!manualRefundOf;
    const manualPeopleShown = manualRefundLinked
      ? (ownRows.find(row => row.id === manualRefundOf) ?? manualPeople)
      : manualPeople;

    return (
      <form
        key={manualFormVersion}
        onSubmit={event => void submitManual(event)}
        onChange={event => {
          manualValues.current = Object.fromEntries(new FormData(event.currentTarget));
        }}
      >
        <ManualDraftControls
          failed={manualDraft.failed}
          discardPromptOpen={manualDiscardPrompt}
          savedDraft={manualDraft.savedDraft}
          notice={manualDraftNotice}
          busy={busy}
          onRetry={() => void retryManualDraft()}
          onDiscardPromptChange={setManualDiscardPrompt}
          onConfirmDiscard={() => void repairManualDraft()}
          onRestore={restoreManualDraft}
          onDelete={() => void deleteManualDraft()}
        />
        <div className="form-grid">
          <label>
            어디에서
            <input
              defaultValue={formText(manualDefaults.merchant)}
              name="merchant"
              required
              maxLength={120}
              placeholder="가맹점 이름"
            />
          </label>
          <label>
            카드·결제 수단
            <input
              defaultValue={formText(manualDefaults.issuer)}
              name="issuer"
              required
              maxLength={40}
              placeholder="삼성 / 현금"
            />
          </label>
          <label>
            금액
            <input
              defaultValue={formText(manualDefaults.amount)}
              name="amount"
              type="number"
              min={1}
              max={maximumAmountWon}
              required
              placeholder="0"
            />
          </label>
          <label>
            날짜
            <input
              name="date"
              type="date"
              required
              defaultValue={formText(manualDefaults.date, manualStartDate ?? undefined)}
            />
          </label>
          <label>
            시간
            <input defaultValue={formText(manualDefaults.time)} name="time" type="time" />
          </label>
          <label>
            거래 종류
            <select
              name="kind"
              value={manualKind}
              onChange={event => {
                setManualKind(manualKindFromChoice(event.target.value));
                setManualRefundOf(null);
              }}
            >
              <option value="purchase">소비</option>
              <option value="refund">취소·환불</option>
            </select>
          </label>
          <PeopleFields
            members={members}
            disabled={manualRefundLinked}
            value={manualPeopleShown}
            onChange={people => setManualPeople(current => ({ ...current, ...people }))}
          />
          <label>
            카테고리
            <CategorySelect
              label="카테고리"
              groups={groupCategories}
              category={manualCategory}
              groupCategoryId={manualGroupCategoryId}
              disabled={manualRefundLinked}
              onChange={(category, groupCategoryId) => {
                if (category) setManualCategory(category);
                setManualGroupCategoryId(groupCategoryId);
              }}
            />
          </label>
          <label>
            할부 개월 (일시불은 1)
            <input
              name="installments"
              type="number"
              min={1}
              max={maximumInstallmentMonths}
              required
              defaultValue={formText(manualDefaults.installments, '1')}
            />
          </label>
        </div>
        {manualKind === 'refund' && (
          <RefundLink
            rows={ownRows}
            value={manualRefundOf}
            disabled={busy}
            onChange={linkManualRefund}
          />
        )}
        <button className="primary" disabled={busy}>
          기록 저장
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy || !manualDraft.ready}
          onClick={event => {
            const { form } = event.currentTarget;
            if (form) void keepManualDraft(form);
          }}
        >
          작성 중인 기록 보관
        </button>
        <p className="muted">
          보관한 초안은 이 기기에 암호화해 저장합니다. 7일 뒤에는 복구되지 않으며, 다음 초안 확인 때
          지워집니다.
        </p>
      </form>
    );
  }

  function renderSourceImport() {
    return (
      <>
        <p className="muted">
          {initialCapture
            ? '수집된 알림을 Jev로 읽습니다. 읽은 결과는 등록 전에 수정할 수 있어요.'
            : '카드사 표를 복사하거나 엑셀·텍스트 파일을 선택하세요. 원문은 개인 식별 번호를 가린 뒤 Jev로 읽습니다.'}
        </p>
        {!initialCapture && (
          <ImportDraftControls
            failed={importDraft.failed}
            discardPromptOpen={importDiscardPrompt}
            hasSavedDraft={importDraft.savedDraft !== null}
            reviewKept={reviewKept && previewRows.length > 0}
            notice={importDraftNotice}
            busy={busy}
            fileReading={fileReading}
            canKeep={canKeepImportDraft}
            onReload={() => void reloadImportDraft()}
            onDiscardPromptChange={setImportDiscardPrompt}
            onConfirmDiscard={() => void repairImportDraft()}
            onRestore={restoreImportDraft}
            onDelete={() => void deleteImportDraft()}
            onKeep={() => void keepImportDraft()}
          />
        )}
        <label>
          카드 사용 원문
          <textarea
            aria-label="카드 사용 원문"
            value={raw}
            readOnly={!!initialCapture}
            disabled={busy}
            maxLength={importTextLimit}
            rows={7}
            onChange={event => {
              changeRaw(event.target.value, 'paste');
              setFileParts(null);
            }}
            placeholder="카드사에서 복사한 사용 내역을 붙여넣으세요"
          />
        </label>
        {!initialCapture && (
          <label>
            내역 파일
            <input
              type="file"
              accept=".txt,.csv,.tsv,.xls,.xlsx"
              disabled={busy}
              onChange={event => void readSelectedFile(event.target.files?.[0])}
            />
          </label>
        )}
        {fileParts && (
          <StatementPartPicker
            parts={fileParts.parts}
            selectedIndex={fileParts.selectedIndex}
            disabled={busy || fileReading}
            onSelect={handleFilePartSelect}
          />
        )}
        {!initialCapture && (
          <button
            disabled={busy || fileReading || !raw.trim()}
            onClick={() => setShowTable(shown => !shown)}
          >
            {showTable ? '표 확인 닫기' : '표 구조 확인'}
          </button>
        )}
        {showTable && !initialCapture && (
          <TableImportReview
            key={raw}
            raw={raw}
            busy={busy || fileReading}
            onBusy={setBusy}
            categorySuggestions={categorySuggestions}
            onApply={async tableRows => {
              await applyExtraction(tableRows, 'table-row');
              setShowTable(false);
            }}
          />
        )}
        {!showTable && (
          <>
            <p className="muted">{extractionDisclosure}</p>
            <p className="muted">{categoryDisclosure}</p>
            <label>
              <input
                type="checkbox"
                disabled={busy}
                checked={suggestCategories}
                onChange={event => setSuggestCategories(event.target.checked)}
              />
              읽은 뒤 Jev로 분류 제안 받기
            </label>
          </>
        )}
        {!showTable && (
          <button
            className="primary"
            disabled={busy || fileReading || !raw.trim()}
            onClick={() => void extract()}
          >
            {busy ? '처리 중…' : 'Jev로 내역 읽기'}
          </button>
        )}
        {previewRows.length > 0 && (
          <ImportPreview
            rows={previewRows}
            unreadLines={unreadLines}
            onRowsChange={setPreviewRows}
            bulkPeople={bulkPeople}
            onBulkPeopleChange={people => setBulkPeople(current => ({ ...current, ...people }))}
            bulkIssuer={bulkIssuer}
            onBulkIssuerChange={setBulkIssuer}
            members={members}
            groupCategories={groupCategories}
            ownRows={ownRows}
            busy={busy}
            disabled={busy || fileReading}
            problems={saveAttempted ? previewRowProblems(previewRows, source) : new Map()}
            saveError={previewSaveError}
            onClassify={() => void classifyPreview()}
            onSubmit={() => void submitPreview()}
          />
        )}
      </>
    );
  }

  function pendingAction(pending: PendingImport): PendingImportAction {
    switch (delivery) {
      case 'send':
        return { type: 'resend', onResend: () => resendPending(pending) };
      case 'hold-until-session-check':
        return { type: 'held', onRecordMore: startNextHeldEntry };
      default: {
        const unhandled: never = delivery;
        return unhandled;
      }
    }
  }

  /** A held request has not been sent, so the next entry gets its own id and an empty form. */
  function startNextHeldEntry() {
    startNextManualEntry();
    setPreviewRows([]);
    setError('');
    outbox.hideRecovered();
  }

  function renderContent() {
    if (!outbox.ready) return <p role="status">기기의 등록 대기함을 확인하고 있어요.</p>;

    const pending = outbox.recovered;
    if (pending) {
      return (
        <PendingImportRecovery
          pending={pending}
          busy={busy}
          action={pendingAction(pending)}
          onForget={() => forgetPending(pending)}
        />
      );
    }

    if (duplicateReview) {
      return (
        <DuplicateReviewForm
          state={duplicateReview}
          busy={busy}
          onChange={setDuplicateReview}
          onSubmit={() => submitDuplicateReview(duplicateReview)}
          onBack={leaveDuplicateReview}
        />
      );
    }

    if (entryMode === 'manual') return renderManualForm();
    return renderSourceImport();
  }

  const manualDefaults = manualValues.current;
  // The preview, which shows its own save error, is replaced while a failed save waits for recovery.
  const visibleError = error || (outbox.recovered ? previewSaveError : '');
  const canKeepImportDraft = importDraft.ready && !fileReading && !!raw.trim();

  return (
    <div
      className="modal-backdrop"
      style={{ display: open ? undefined : 'none' }}
      onClick={event => {
        if (event.target === event.currentTarget && !busy) requestClose();
      }}
    >
      <section
        ref={dialogRef}
        className="modal"
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-labelledby="import-title"
        onKeyDown={handleDialogKeyDown}
      >
        <div className="panel-heading">
          <div>
            <span className="eyebrow">ADD YOUR LITTLE MOMENTS</span>
            <h2 id="import-title">소비 가져오기</h2>
          </div>
          <button aria-label="가져오기 닫기" disabled={busy} onClick={requestClose}>
            <X size={21} />
          </button>
        </div>
        {unkeptClosePrompt && (
          <UnkeptReviewPrompt
            busy={busy}
            canKeep={canKeepImportDraft}
            onKeepAndClose={() => void keepImportDraftAndClose()}
            onClose={closeDialog}
            onStay={() => {
              setUnkeptClosePrompt(false);
              dialogRef.current?.focus();
            }}
          />
        )}
        {outbox.ready && !outbox.recovered && !initialCapture && !duplicateReview && (
          <div className="tabs">
            <button
              disabled={busy}
              className={entryMode === 'paste' ? 'active' : ''}
              aria-pressed={entryMode === 'paste'}
              onClick={() => setEntryMode('paste')}
            >
              붙여넣기 · 파일
            </button>
            <button
              disabled={busy}
              className={entryMode === 'manual' ? 'active' : ''}
              aria-pressed={entryMode === 'manual'}
              onClick={openManualEntry}
            >
              직접 기록
            </button>
          </div>
        )}
        {visibleError && (
          <p role="alert" className="error">
            {visibleError}
          </p>
        )}
        {entryMode === 'paste' && failedSection && failedSection.raw === raw && (
          <section aria-label="읽지 못한 원문 확인">
            <h3>
              읽지 못한 부분 · {failedSection.index}/{failedSection.count}
            </h3>
            <p>
              아래 부분을 포함해 전체 원문을 확인한 뒤 다시 읽어 주세요. 일부 결과만 등록하지
              않았어요.
            </p>
            <details>
              <summary>읽지 못한 원문 보기</summary>
              <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                {failedSection.excerpt}
              </pre>
            </details>
          </section>
        )}
        {busy && !categorizing && progress && (
          <p role="status" className="muted">
            {progress}
          </p>
        )}
        {categorizing && (
          <div className="table-category-progress">
            <p role="status">{progress}</p>
            <button
              className="secondary"
              onClick={() => {
                categoryController.current?.abort();
                setProgress(
                  '분류 제안을 중지하고 있어요. 진행 중인 서버 요청은 잠시 걸릴 수 있어요.',
                );
              }}
            >
              분류 제안 중지
            </button>
          </div>
        )}
        {fileReading && (
          <p role="status" className="muted">
            선택한 파일을 읽고 있어요…
          </p>
        )}
        {renderContent()}
      </section>
    </div>
  );
}
