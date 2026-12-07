import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type { SourcePath } from './ImportSteps';
import { ExtractionSectionError, extractionInputs } from '../../domain/extraction/extraction-batch';
import {
  storedCaptureExtraction,
  type CaptureExtraction,
} from '../../domain/extraction/capture-reader';
import { chunkStatementText } from '../../domain/extraction/statement-chunks';
import { unreadSourceLines, type UnreadLine } from '../../domain/extraction/unread-lines';
import { transactionInputSchema, type TransactionInput } from '../../domain/contracts';
import { failureMessage } from '../../domain/failure-message';
import type { IssuerInputPath } from '../../domain/extraction/issuer-support';
import {
  previewRowProblems,
  previewTransactionCandidate,
  type PreviewProblems,
} from '../../domain/import-review';
import { classifyExtractedRows, type CategorySuggestions } from '../model/category-client';
import { extractWithJev } from '../model/extraction-client';
import type { CapturedRecord } from '../native/capture';
import type { ImportDraft } from '../offline/import-drafts';
import type { People } from '../ledger/PeopleFields';
import type { PreviewRow } from './ImportPreview';
import { readStatementFile } from './read-statement-file';
import type { SaveTransactions } from './transaction-save';
import {
  importDraftSourceKeys,
  sha256Hex,
  sourceIdentity,
  sourceKey,
  type SourceKeyBasis,
} from './source-keys';
import {
  importSourceOf,
  initialSourceInput,
  isTableReviewOpen,
  issuerInputPathOf,
  pastedInput,
  readFileInput,
  restoredDraftInput,
  selectedFilePartInput,
  sourceText,
  withTableReview,
  type SourceInput,
} from './source-input';
import type { DialogActivity } from './useDialogActivity';
import { useImportDraft, type ImportDraftStore } from './useImportDraft';

type FailedSection = { raw: string; excerpt: string; index: number; count: number };

/** The source and rows last kept on the device, compared by identity with what is on screen. */
type KeptReview = { raw: string; drafts: readonly PreviewRow[] };

const spreadsheetFileName = /\.(xlsx|xls)$/i;

const keptImportDraftNotice = '원문과 확인 내역을 이 기기에 암호화해 보관했어요.';

const previewSaveFailedMessage = '등록하지 못했어요. 다시 시도해 주세요.';

export type SourceImport = {
  draft: ImportDraftStore;
  categorySuggestions: CategorySuggestions;
  input: SourceInput;
  raw: string;
  tableReviewOpen: boolean;
  issuerPath: IssuerInputPath | null;
  progress: string;
  categorizing: boolean;
  failedSection: FailedSection | null;
  fileReading: boolean;
  previewRows: PreviewRow[];
  setPreviewRows: Dispatch<SetStateAction<PreviewRow[]>>;
  /** Whether the read rows are on screen, rather than the input the user stepped back to. */
  reviewing: boolean;
  /** How the rows under review were made, for the step indicator. */
  reviewPath: SourcePath;
  revisitInput: () => void;
  showReview: () => void;
  unreadLines: UnreadLine[];
  /** The rows' problems, once a save was tried. */
  problems: PreviewProblems;
  previewSaveError: string;
  clearPreviewSaveError: () => void;
  reviewKept: boolean;
  /** Read rows that differ from the draft last kept, which closing would lose. */
  hasUnkeptReview: boolean;
  canKeepDraft: boolean;
  notice: string;
  setNotice: (notice: string) => void;
  discardPromptOpen: boolean;
  setDiscardPromptOpen: (open: boolean) => void;
  bulkPeople: People;
  changeBulkPeople: (changed: Partial<People>) => void;
  bulkIssuer: string;
  setBulkIssuer: (issuer: string) => void;
  paste: (text: string) => void;
  readFile: (file: File | undefined) => Promise<void>;
  selectFilePart: (index: number) => void;
  toggleTableReview: () => void;
  applyTable: (tableRows: CaptureExtraction, categoryFailure: string | null) => Promise<void>;
  extract: () => Promise<void>;
  classify: () => Promise<void>;
  stopCategorizing: () => void;
  clearSubmittedDraft: (transactions: readonly TransactionInput[]) => Promise<void>;
  reloadDraft: () => Promise<void>;
  repairDraft: () => Promise<void>;
  keepDraft: () => Promise<void>;
  keepDraftAndClose: (close: () => void) => Promise<void>;
  deleteDraft: () => Promise<void>;
  restoreDraft: () => void;
  submit: (save: SaveTransactions) => Promise<void>;
  /** Drops the rows under review, for the next entry after a held save. */
  forgetRows: () => void;
};

/** The pasted, file or captured source, its Jev read and the rows under review, kept across tab switches. */
export function useSourceImport({
  userId,
  group,
  open,
  initialCapture,
  categoriesAgreed,
  categorySuggestions,
  activity,
}: {
  userId: string;
  group: string;
  open: boolean;
  initialCapture: CapturedRecord | undefined;
  categoriesAgreed: boolean;
  categorySuggestions: CategorySuggestions;
  activity: DialogActivity;
}): SourceImport {
  const { busy, setBusy, setError, runBusy } = activity;
  const draft = useImportDraft(userId, group);
  const [input, setInput] = useState<SourceInput>(() => initialSourceInput(initialCapture));
  const [discardPromptOpen, setDiscardPromptOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [bulkPeople, setBulkPeople] = useState<People>({ payerId: null, consumerId: null });
  const [bulkIssuer, setBulkIssuer] = useState('');
  const [progress, setProgress] = useState('');
  const [categorizing, setCategorizing] = useState(false);
  const categoryController = useRef<AbortController | null>(null);
  useEffect(() => () => categoryController.current?.abort(), []);
  const extractionController = useRef<AbortController | null>(null);
  useEffect(() => () => extractionController.current?.abort(), []);
  const [failedSection, setFailedSection] = useState<FailedSection | null>(null);
  const fileReadVersion = useRef(0);
  const [fileReading, setFileReading] = useState(false);
  const [previewRows, setPreviewRows] = useState<PreviewRow[]>([]);
  const [reviewPath, setReviewPath] = useState<SourcePath>('read');
  const [revisitingInput, setRevisitingInput] = useState(false);
  const [unreadLines, setUnreadLines] = useState<UnreadLine[]>([]);
  const [keptReview, setKeptReview] = useState<KeptReview | null>(null);
  const [saveAttempted, setSaveAttempted] = useState(false);
  const [previewSaveError, setPreviewSaveError] = useState('');
  const raw = sourceText(input);
  const source = importSourceOf(input);
  const tableReviewOpen = isTableReviewOpen(input);
  const issuerPath = issuerInputPathOf(input);
  const reviewKept = keptReview?.raw === raw && keptReview.drafts === previewRows;
  const hasUnkeptReview = !initialCapture && previewRows.length > 0 && !reviewKept;
  const canKeepDraft = draft.ready && !fileReading && !!raw.trim();
  const problems: PreviewProblems = saveAttempted
    ? previewRowProblems(previewRows, source)
    : new Map();

  useEffect(() => {
    if (!hasUnkeptReview) return;

    const warnBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [hasUnkeptReview]);

  useEffect(() => {
    if (!open) return;

    const readVersions = fileReadVersion;
    return () => {
      // A read still in flight when the dialog closes must not land in it.
      readVersions.current++;
      setFileReading(false);
    };
  }, [open]);

  /** Replaces the source text, dropping every read and review of the text it replaces. */
  function changeInput(next: SourceInput) {
    fileReadVersion.current++;
    setFileReading(false);
    setInput(next);
    setPreviewRows([]);
    setRevisitingInput(false);
    setUnreadLines([]);
    setSaveAttempted(false);
    setPreviewSaveError('');
    categorySuggestions.forget();
    setBulkIssuer('');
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
    setReviewPath(keyBasis === 'table-row' ? 'table' : 'read');
    setRevisitingInput(false);
    setUnreadLines(keyBasis === 'position' ? unreadSourceLines(extraction) : []);
    setSaveAttempted(false);
    setPreviewSaveError('');
  }

  const applyStoredCaptureRead = useEffectEvent(() => {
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
  });
  useEffect(() => applyStoredCaptureRead(), []);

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

      if (categoriesAgreed) {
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
      setError(failureMessage(caught));
      if (caught instanceof ExtractionSectionError) showFailedSection(caught);
    } finally {
      endModelWork();
    }
  }

  async function classify() {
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
      setError(failureMessage(caught, '분류를 완료하지 못했어요.'));
    } finally {
      endModelWork();
    }
  }

  function stopCategorizing() {
    categoryController.current?.abort();
    setProgress('분류 제안을 중지하고 있어요. 진행 중인 서버 요청은 잠시 걸릴 수 있어요.');
  }

  async function clearSubmittedDraft(transactions: readonly TransactionInput[]) {
    const stored = draft.storedDraft();
    if (!stored || !transactions.some(row => row.source === stored.source)) return;

    const storedKeys = await importDraftSourceKeys(stored);
    if (!transactions.some(row => row.sourceKey && storedKeys.has(row.sourceKey))) return;

    await storeDraft(null);
  }

  async function reloadDraft() {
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
      setNotice('읽을 수 없는 가져오기 초안을 삭제했어요. 현재 입력은 유지됩니다.');
    });
  }

  /** The source an import draft may be kept for now, or null while that is not allowed. */
  function storableSource(): 'paste' | 'file' | null {
    if (busy || fileReading || !draft.ready || initialCapture) return null;
    return source === 'paste' || source === 'file' ? source : null;
  }

  async function storeDraft(payload: ImportDraft | null) {
    await draft.save(payload);
    setKeptReview(payload && { raw: payload.raw, drafts: payload.drafts });
  }

  async function saveDraft(payload: ImportDraft | null, savedNotice: string) {
    setError('');
    await runBusy(async () => {
      await storeDraft(payload);
      setNotice(savedNotice);
    });
  }

  function currentDraft(): ImportDraft | null {
    const storable = storableSource();
    if (!storable) return null;

    return { raw, source: storable, drafts: previewRows, tableReview: tableReviewOpen };
  }

  async function keepDraft() {
    const current = currentDraft();
    if (!current) return;

    await saveDraft(current, keptImportDraftNotice);
  }

  async function keepDraftAndClose(close: () => void) {
    const current = currentDraft();
    if (!current) return;

    setError('');
    await runBusy(async () => {
      await storeDraft(current);
      setNotice(keptImportDraftNotice);
      close();
    });
  }

  async function deleteDraft() {
    if (!storableSource()) return;

    await saveDraft(null, '기기의 가져오기 초안을 삭제했어요.');
  }

  function restoreDraft() {
    const saved = draft.savedDraft;
    if (busy || fileReading || initialCapture || !saved) return;

    const keepsCurrentInput =
      raw.trim() &&
      !confirm(
        '현재 입력과 미리보기를 보관한 초안으로 바꿀까요? 아직 보관하지 않은 수정 내용과 표의 행 선택은 사라집니다.',
      );
    if (keepsCurrentInput) return;

    changeInput(restoredDraftInput(saved));
    setPreviewRows(saved.drafts);
    // A kept draft does not record how its rows were made.
    setReviewPath('read');
    setKeptReview({ raw: saved.raw, drafts: saved.drafts });
    setNotice('보관한 원문과 확인 내역을 불러왔어요. 등록 전에 확인하세요.');
  }

  function paste(text: string) {
    changeInput(pastedInput(text));
  }

  function selectFilePart(index: number) {
    const next = selectedFilePartInput(input, index);
    if (next) changeInput(next);
  }

  async function readFile(file: File | undefined) {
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
      changeInput(readFileInput(parts, spreadsheetFileName.test(file.name)));
    } catch (caught) {
      if (isCurrentRead()) setError(failureMessage(caught));
    } finally {
      if (isCurrentRead()) setFileReading(false);
    }
  }

  function toggleTableReview() {
    setInput(current => withTableReview(current, !isTableReviewOpen(current)));
  }

  async function applyTable(tableRows: CaptureExtraction, categoryFailure: string | null) {
    await applyExtraction(tableRows, 'table-row');
    setInput(current => withTableReview(current, false));
    setError(categoryFailure ?? '');
  }

  async function submit(save: SaveTransactions) {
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
      await save(transactions);
    } catch (caught) {
      setPreviewSaveError(failureMessage(caught, previewSaveFailedMessage));
    } finally {
      setBusy(false);
    }
  }

  function forgetRows() {
    setPreviewRows([]);
  }

  function changeBulkPeople(changed: Partial<People>) {
    setBulkPeople(current => ({ ...current, ...changed }));
  }

  return {
    draft,
    categorySuggestions,
    input,
    raw,
    tableReviewOpen,
    issuerPath,
    progress,
    categorizing,
    failedSection,
    fileReading,
    previewRows,
    setPreviewRows,
    reviewing: previewRows.length > 0 && !revisitingInput,
    reviewPath,
    revisitInput: () => setRevisitingInput(true),
    showReview: () => setRevisitingInput(false),
    unreadLines,
    problems,
    previewSaveError,
    clearPreviewSaveError: () => setPreviewSaveError(''),
    reviewKept,
    hasUnkeptReview,
    canKeepDraft,
    notice,
    setNotice,
    discardPromptOpen,
    setDiscardPromptOpen,
    bulkPeople,
    changeBulkPeople,
    bulkIssuer,
    setBulkIssuer,
    paste,
    readFile,
    selectFilePart,
    toggleTableReview,
    applyTable,
    extract,
    classify,
    stopCategorizing,
    clearSubmittedDraft,
    reloadDraft,
    repairDraft,
    keepDraft,
    keepDraftAndClose,
    deleteDraft,
    restoreDraft,
    submit,
    forgetRows,
  };
}
