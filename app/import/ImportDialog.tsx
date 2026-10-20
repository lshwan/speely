import { categoryDisclosure } from '../../domain/jev-category';
import { extractionDisclosure } from '../../domain/extraction/jev-extraction';
import { classifyExtractedRows } from '../model/category-client';
import { extractWithJev } from '../model/extraction-client';
import { readImportTable } from '../../domain/extraction/table-import';
import { ExtractionSectionError, extractionInputs } from '../../domain/extraction/extraction-batch';
import {
  loadImportDraft,
  saveImportDraft,
  discardUnreadableImportDraft,
  type ImportDraft,
  type ImportDraftState,
} from '../offline/import-drafts';
import { readStatementFile } from './read-statement-file';
import { chunkStatementText } from '../../domain/extraction/statement-chunks';
import { importTextLimit } from '../../domain/extraction/import-limits';
import { StatementPartPicker, type StatementPart } from './StatementPartPicker';
import { TableImportReview } from './TableImportReview';
import {
  loadManualDraft,
  saveManualDraft,
  discardUnreadableManualDraft,
  type ManualDraft,
  type DraftState,
} from '../offline/manual-drafts';
import { CategorySelect } from '../ledger/CategorySelect';
import { PeopleFields, type People } from '../ledger/PeopleFields';
import {
  listPendingImports,
  savePendingImport,
  removePendingImport,
  type PendingImport,
} from '../offline/import-outbox';
import {
  captureExtractionSchema,
  storedCaptureExtraction,
} from '../../domain/extraction/capture-reader';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { api, ApiClientError } from '../api';
import {
  duplicateReviewsSchema,
  type DuplicateReview,
  type DuplicateResolution,
} from '../../domain/duplicates';
import {
  categorySchema,
  transactionInputSchema,
  type ExtractedTransaction,
  type Transaction,
  type TransactionInput,
  type GroupCategory,
} from '../../domain/contracts';
import { seoulDate } from '../../domain/ledger';
import type { CapturedRecord } from '../native/capture';
type Draft = ExtractedTransaction &
  People & {
    groupCategoryId?: string | null;
    sourceExcerpt: string;
    sectionIndex: number;
    sectionCount: number;
    clientId: string;
    sourceKey: string;
    issues: string[];
    refundOf: string | null;
  };
const categories = categorySchema.options;
async function digest(text: string) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
    .map(x => x.toString(16).padStart(2, '0'))
    .join('');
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
}: {
  open: boolean;
  group: string;
  onClose: () => void;
  onDone: (result: { inserted: number; duplicates: number; captureId: string | null }) => void;
  initialCapture?: CapturedRecord;
  rows: Transaction[];
  userId: string;
  members: { id: string; name: string }[];
  groupCategories: GroupCategory[];
}) {
  const [duplicateReview, setDuplicateReview] = useState<{
    transactions: TransactionInput[];
    reviews: DuplicateReview[];
    resolutions: DuplicateResolution[];
  } | null>(null);
  const importDraftState = useRef<ImportDraftState>({ revision: 0, payload: null });
  const [savedImportDraft, setSavedImportDraft] = useState<ImportDraft | null>(null);
  const [importDiscardPrompt, setImportDiscardPrompt] = useState(false);
  const [importDraftReady, setImportDraftReady] = useState(false);
  const [importDraftFailed, setImportDraftFailed] = useState(false);
  const [importDraftNotice, setImportDraftNotice] = useState('');
  const queued = useRef<PendingImport | null>(null);
  const resumed = useRef(false);
  const manualDraftState = useRef<DraftState>({ revision: 0, payload: null });
  const [savedManualDraft, setSavedManualDraft] = useState<ManualDraft | null>(null);
  const [manualFormVersion, setManualFormVersion] = useState(0);
  const [draftNotice, setDraftNotice] = useState('');
  const [discardDraftPrompt, setDiscardDraftPrompt] = useState(false);
  const [draftReady, setDraftReady] = useState(false);
  const [draftFailed, setDraftFailed] = useState(false);
  const [queueReady, setQueueReady] = useState(false);
  const [recovered, setRecovered] = useState<PendingImport | null>(null);
  useEffect(() => {
    let active = true;
    void listPendingImports(userId, group)
      .then(items => {
        if (!active) return;
        if (items[0]) {
          queued.current = items[0];
          resumed.current = true;
          setRecovered(items[0]);
        }
        setQueueReady(true);
      })
      .catch(() => {
        if (active) setError('기기의 등록 대기함을 열지 못했어요. 새로고침한 뒤 다시 시도하세요.');
      });
    void loadManualDraft(userId, group)
      .then(draft => {
        if (!active) return;
        manualDraftState.current = draft;
        setSavedManualDraft(draft.payload);
        setDraftReady(true);
      })
      .catch(() => {
        if (active) setDraftFailed(true);
      });
    void loadImportDraft(userId, group)
      .then(value => {
        if (!active) return;
        importDraftState.current = value;
        setSavedImportDraft(value.payload);
        setImportDraftReady(true);
      })
      .catch(() => {
        if (active) setImportDraftFailed(true);
      });
    return () => {
      active = false;
    };
  }, [userId, group]);
  const [bulkPeople, setBulkPeople] = useState<People>({ payerId: null, consumerId: null });
  const [bulkIssuer, setBulkIssuer] = useState('');
  const [manualPeople, setManualPeople] = useState<People>({ payerId: userId, consumerId: userId });
  const manualValues = useRef<Record<string, FormDataEntryValue>>({});
  const [manualGroupCategoryId, setManualGroupCategoryId] = useState<string | null>(null);
  const [manualKind, setManualKind] = useState<'purchase' | 'refund'>('purchase');
  const [manualRefundOf, setManualRefundOf] = useState<string | null>(null);
  const [manualCategory, setManualCategory] = useState<(typeof categories)[number]>(categories[0]);
  const ownRows = rows.filter(row => row.ownerId === userId);
  const [mode, setMode] = useState<'paste' | 'manual'>('paste');
  const [source, setSource] = useState<'paste' | 'file' | 'sms' | 'notification'>(
    initialCapture?.source ?? 'paste',
  );
  const [raw, setRaw] = useState(initialCapture?.raw ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [useJev, setUseJev] = useState(true);
  const [categorizing, setCategorizing] = useState(false);
  const categoryController = useRef<AbortController | null>(null);
  useEffect(() => () => categoryController.current?.abort(), []);
  const extractionController = useRef<AbortController | null>(null);
  useEffect(() => () => extractionController.current?.abort(), []);
  const [showTable, setShowTable] = useState(false);
  const [failedSection, setFailedSection] = useState<{
    raw: string;
    excerpt: string;
    index: number;
    count: number;
  } | null>(null);
  const fileReadVersion = useRef(0);
  const [fileReading, setFileReading] = useState(false);
  const [fileParts, setFileParts] = useState<{
    parts: readonly StatementPart[];
    table: boolean;
    selectedIndex: number;
  } | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const manualId = useRef<string>(crypto.randomUUID());
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) {
      setFileReading(false);
      return;
    }
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLElement>('button')?.focus();
    const containFocus = (event: FocusEvent) => {
      const modal = dialog.current;
      if (!modal || modal.contains(event.target as Node)) return;
      const target = [
        ...modal.querySelectorAll<HTMLElement>('button,input,select,textarea,summary,[tabindex]'),
      ].find(
        element =>
          !element.matches(':disabled') &&
          element.tabIndex >= 0 &&
          element.getClientRects().length > 0,
      );
      (target ?? modal).focus();
    };
    document.addEventListener('focusin', containFocus);
    return () => {
      document.removeEventListener('focusin', containFocus);
      fileReadVersion.current++;
      previous?.focus();
    };
  }, [open]);
  function changeRaw(value: string, nextSource: 'paste' | 'file') {
    fileReadVersion.current++;
    setFileReading(false);
    setRaw(value);
    setSource(nextSource);
    setDrafts([]);
    setBulkIssuer('');
    setShowTable(false);
    setError('');
    setFailedSection(null);
  }
  function patch(index: number, value: Partial<Draft>) {
    setDrafts(current => current.map((row, i) => (i === index ? { ...row, ...value } : row)));
  }
  async function applyExtraction(
    result: ReturnType<typeof captureExtractionSchema.parse>,
    tableSource = false,
  ) {
    const sourceDigest = await digest(
      initialCapture
        ? `${initialCapture.source}:${initialCapture.sourceId}`
        : `${source}:${raw.replaceAll('\r\n', '\n').trim()}`,
    );
    setDrafts(
      await Promise.all(
        result.map(async (row, index) => ({
          ...row,
          payerId: null,
          consumerId: null,
          refundOf: null,
          clientId: crypto.randomUUID(),
          sourceKey: await digest(
            `speely-import-v1:${sourceDigest}:${tableSource ? `table-row-${row.sectionIndex}` : index}`,
          ),
        })),
      ),
    );
  }
  useEffect(() => {
    if (initialCapture && (initialCapture.extraction || initialCapture.modelOutput !== undefined))
      void Promise.resolve()
        .then(() =>
          applyExtraction(
            storedCaptureExtraction(initialCapture).map(row => ({ ...row, category: '기타' })),
          ),
        )
        .catch(() => setError('저장된 읽기 결과를 열지 못했어요. 다시 읽어 주세요.'));
  }, []);
  async function extract() {
    if (busy || fileReading) return;
    setBusy(true);
    setError('');
    setDrafts([]);
    setFailedSection(null);
    try {
      const readController = new AbortController();
      extractionController.current = readController;
      const result = await extractWithJev(raw, setProgress, readController.signal);
      const pending = result.map(row => ({ ...row, category: '기타' as const }));
      await applyExtraction(pending);
      if (useJev) {
        const controller = new AbortController();
        categoryController.current = controller;
        setCategorizing(true);
        await applyExtraction(await classifyExtractedRows(pending, setProgress, controller.signal));
      }
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ExtractionSectionError) {
        const excerpt = extractionInputs(raw)[e.sectionIndex - 1];
        if (excerpt)
          setFailedSection({ raw, excerpt, index: e.sectionIndex, count: e.sectionCount });
      }
    } finally {
      setBusy(false);
      setProgress('');
      setCategorizing(false);
      categoryController.current = null;
    }
  }
  async function classifyPreview() {
    if (busy || !drafts.length) return;
    setBusy(true);
    setError('');
    const controller = new AbortController();
    categoryController.current = controller;
    setCategorizing(true);
    try {
      const result = await classifyExtractedRows(drafts, setProgress, controller.signal);
      setDrafts(current => current.map((row, i) => ({ ...row, category: result[i].category })));
    } catch (error) {
      setError(error instanceof Error ? error.message : '분류를 완료하지 못했어요.');
    } finally {
      setBusy(false);
      setProgress('');
      setCategorizing(false);
      categoryController.current = null;
    }
  }
  async function persist(
    transactions: TransactionInput[],
    resolutions: DuplicateResolution[] = [],
  ) {
    const before = queued.current ?? {
      id: crypto.randomUUID(),
      ownerId: userId,
      groupId: group,
      revision: 0,
      createdAt: Date.now(),
      payload: { transactions, resolutions, captureId: initialCapture?.id ?? null },
    };
    queued.current = await savePendingImport({
      ...before,
      payload: { ...before.payload, transactions, resolutions },
    });
    try {
      const result = await api<{ duplicate: boolean }[]>(`/groups/${group}/transactions`, 'POST', {
        transactions,
        resolutions,
      });
      if (
        result.length !== transactions.length ||
        result.some(row => typeof row.duplicate !== 'boolean')
      )
        throw new Error('서버 응답을 확인하지 못했어요. 보관된 요청으로 다시 확인하세요.');
      const draft = manualDraftState.current;
      if (draft.payload && transactions.some(row => row.clientId === draft.payload!.clientId)) {
        manualDraftState.current = await saveManualDraft(userId, group, draft.revision, null);
        setSavedManualDraft(null);
      }
      const imported = importDraftState.current.payload;
      if (imported && transactions.some(row => row.source === imported.source)) {
        const sourceHash = await digest(
          `${imported.source}:${imported.raw.replaceAll('\r\n', '\n').trim()}`,
        );
        const suffixes: (number | string)[] = Array.from({ length: 100 }, (_, index) => index);
        // Table source identity uses the original row, including rows after 100.
        // Derive from the saved source so a different/newer source is retained.
        try {
          suffixes.push(
            ...readImportTable(imported.raw).map((_, index) => `table-row-${index + 1}`),
          );
        } catch {
          /* Plain text extraction still uses legacy section indices. */
        }
        const keys = new Set(
          await Promise.all(
            suffixes.map(suffix => digest(`speely-import-v1:${sourceHash}:${suffix}`)),
          ),
        );
        if (transactions.some(row => row.sourceKey && keys.has(row.sourceKey))) {
          importDraftState.current = await saveImportDraft(
            userId,
            group,
            importDraftState.current.revision,
            null,
          );
          setSavedImportDraft(null);
        }
      }
      const captureId = queued.current.payload.captureId;
      await removePendingImport(queued.current);
      queued.current = null;
      onDone({
        captureId,
        inserted: result.filter(row => !row.duplicate).length,
        duplicates: result.filter(row => row.duplicate).length,
      });
    } catch (error) {
      if (
        error instanceof ApiClientError &&
        error.status === 409 &&
        error.details &&
        typeof error.details === 'object' &&
        'duplicateReviews' in error.details
      ) {
        const reviews = duplicateReviewsSchema.parse(error.details.duplicateReviews);
        setRecovered(null);
        setDuplicateReview({ transactions, reviews, resolutions });
        return;
      }
      if (error instanceof ApiClientError && error.status === 400 && queued.current) {
        await removePendingImport(queued.current);
        queued.current = null;
      } else setRecovered(queued.current);
      throw error;
    }
  }
  async function retryManualDraft() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const draft = await loadManualDraft(userId, group);
      manualDraftState.current = draft;
      setSavedManualDraft(draft.payload);
      setDraftReady(true);
      setDraftFailed(false);
      setDiscardDraftPrompt(false);
    } catch {
      setDraftReady(false);
      setDraftFailed(true);
    } finally {
      setBusy(false);
    }
  }
  async function repairManualDraft() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      manualDraftState.current = await discardUnreadableManualDraft(userId, group);
      setSavedManualDraft(null);
      setDraftReady(true);
      setDraftFailed(false);
      setDiscardDraftPrompt(false);
      setDraftNotice('읽을 수 없는 초안을 삭제했어요. 현재 입력은 그대로 보관할 수 있어요.');
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function restoreManualDraft() {
    const draft = savedManualDraft;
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
    setManualFormVersion(v => v + 1);
    setSavedManualDraft(null);
    setDraftNotice('보관한 초안을 불러왔어요. 확인하고 기록을 저장하세요.');
  }
  async function keepManualDraft(form: HTMLFormElement) {
    if (busy || !draftReady) return;
    setBusy(true);
    setError('');
    setDraftNotice('');
    const f = Object.fromEntries(new FormData(form));
    manualValues.current = f;
    try {
      const payload: ManualDraft = {
        clientId: manualId.current,
        merchant: String(f.merchant ?? ''),
        issuer: String(f.issuer ?? ''),
        amount: String(f.amount ?? ''),
        date: String(f.date ?? ''),
        time: String(f.time ?? ''),
        installments: String(f.installments ?? ''),
        kind: manualKind,
        category: manualCategory,
        groupCategoryId: manualGroupCategoryId,
        refundOf: manualRefundOf,
        payerId: manualPeople.payerId ?? null,
        consumerId: manualPeople.consumerId ?? null,
      };
      manualDraftState.current = await saveManualDraft(
        userId,
        group,
        manualDraftState.current.revision,
        payload,
      );
      setSavedManualDraft(null);
      setDraftNotice('이 기기에 초안을 보관했어요. 7일 안에 같은 계정으로 이어 쓸 수 있어요.');
    } catch (error) {
      setError(error instanceof Error ? error.message : '초안을 보관하지 못했어요.');
    } finally {
      setBusy(false);
    }
  }
  async function reloadImportDraft() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const value = await loadImportDraft(userId, group);
      importDraftState.current = value;
      setSavedImportDraft(value.payload);
      setImportDraftReady(true);
      setImportDraftFailed(false);
      setImportDiscardPrompt(false);
    } catch {
      setImportDraftFailed(true);
      setImportDraftReady(false);
    } finally {
      setBusy(false);
    }
  }
  async function repairImportDraft() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      importDraftState.current = await discardUnreadableImportDraft(userId, group);
      setSavedImportDraft(null);
      setImportDraftReady(true);
      setImportDraftFailed(false);
      setImportDiscardPrompt(false);
      setImportDraftNotice('읽을 수 없는 가져오기 초안을 삭제했어요. 현재 입력은 유지됩니다.');
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function keepImportDraft(remove = false) {
    if (
      busy ||
      fileReading ||
      !importDraftReady ||
      initialCapture ||
      (source !== 'paste' && source !== 'file')
    )
      return;
    setBusy(true);
    setError('');
    try {
      importDraftState.current = await saveImportDraft(
        userId,
        group,
        importDraftState.current.revision,
        remove ? null : { raw, source, drafts, tableReview: showTable },
      );
      setSavedImportDraft(importDraftState.current.payload);
      setImportDraftNotice(
        remove
          ? '기기의 가져오기 초안을 삭제했어요.'
          : '원문과 확인 내역을 이 기기에 암호화해 보관했어요.',
      );
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function handleFilePartSelect(index: number) {
    const part = fileParts?.parts[index];
    if (!fileParts || !part) return;

    changeRaw(part.text, 'file');
    setFileParts({ ...fileParts, selectedIndex: index });
    setShowTable(fileParts.table);
  }
  function restoreImportDraft() {
    if (busy || fileReading || initialCapture || !savedImportDraft) return;
    if (
      raw.trim() &&
      !confirm(
        '현재 입력과 미리보기를 보관한 초안으로 바꿀까요? 아직 보관하지 않은 수정 내용과 표의 행 선택은 사라집니다.',
      )
    )
      return;
    setFileParts(null);
    changeRaw(savedImportDraft.raw, savedImportDraft.source);
    setShowTable(savedImportDraft.tableReview ?? false);
    setDrafts(savedImportDraft.drafts);
    setImportDraftNotice('보관한 원문과 확인 내역을 불러왔어요. 등록 전에 확인하세요.');
  }
  async function submitManual(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    const f = Object.fromEntries(new FormData(e.currentTarget));
    manualValues.current = f;
    try {
      const row = transactionInputSchema.parse({
        ...manualPeople,
        clientId: manualId.current,
        merchant: f.merchant,
        issuer: f.issuer,
        amount: Number(f.amount),
        currency: 'KRW',
        date: f.date,
        time: f.time || null,
        kind: f.kind,
        installments: Number(f.installments),
        category: manualCategory,
        groupCategoryId: manualGroupCategoryId,
        classification: 'confirmed',
        source: 'manual',
        sourceKey: null,
        refundOf: manualKind === 'refund' ? manualRefundOf : null,
      });
      await persist([row]);
    } catch (e) {
      setError(e instanceof Error ? e.message : '입력을 확인하세요.');
    } finally {
      setBusy(false);
    }
  }
  async function submitDrafts() {
    if (busy || fileReading) return;
    setBusy(true);
    setError('');
    try {
      const transactions = drafts.map(d =>
        transactionInputSchema.parse({
          payerId: d.payerId ?? null,
          consumerId: d.consumerId ?? null,
          clientId: d.clientId,
          sourceKey: d.sourceKey,
          merchant: d.merchant,
          issuer: d.issuer,
          amount: d.amount,
          currency: d.currency,
          date: d.date,
          time: d.time,
          kind: d.kind,
          installments: d.installments,
          category: d.category,
          groupCategoryId: d.groupCategoryId ?? null,
          classification: 'suggested',
          source,
          refundOf: d.kind === 'refund' ? d.refundOf : null,
        }),
      );
      await persist(transactions);
    } catch (e) {
      setError(
        e instanceof Error && e.name !== 'ZodError'
          ? e.message
          : '금액·날짜·카드사·거래 종류·할부 정보를 확인해 주세요. 원화 거래만 등록할 수 있어요.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      className="modal-backdrop"
      style={{ display: open ? undefined : 'none' }}
      onClick={e => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <section
        ref={dialog}
        className="modal"
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-labelledby="import-title"
        onKeyDown={e => {
          if (e.key === 'Escape' && !busy) {
            e.preventDefault();
            onClose();
          }
          if (e.key === 'Tab') {
            const items = [
              ...e.currentTarget.querySelectorAll<HTMLElement>(
                'button,input,select,textarea,summary,[tabindex]',
              ),
            ].filter(
              element =>
                !element.matches(':disabled') &&
                element.tabIndex >= 0 &&
                element.getClientRects().length > 0,
            );
            const first = items[0],
              last = items.at(-1);
            if (!items.length) {
              e.preventDefault();
              e.currentTarget.focus();
            } else if (e.shiftKey && document.activeElement === first) {
              e.preventDefault();
              last?.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first?.focus();
            }
          }
        }}
      >
        <div className="panel-heading">
          <div>
            <span className="eyebrow">ADD YOUR LITTLE MOMENTS</span>
            <h2 id="import-title">소비 가져오기</h2>
          </div>
          <button aria-label="가져오기 닫기" disabled={busy} onClick={onClose}>
            <X size={21} />
          </button>
        </div>
        {queueReady && !recovered && !initialCapture && !duplicateReview && (
          <div className="tabs">
            <button
              disabled={busy}
              className={mode === 'paste' ? 'active' : ''}
              onClick={() => setMode('paste')}
            >
              붙여넣기 · 파일
            </button>
            <button
              disabled={busy}
              className={mode === 'manual' ? 'active' : ''}
              onClick={() => setMode('manual')}
            >
              직접 기록
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {mode === 'paste' && failedSection && failedSection.raw === raw && (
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
        {!queueReady ? (
          <p role="status">기기의 등록 대기함을 확인하고 있어요.</p>
        ) : recovered ? (
          <section aria-label="보관된 등록 요청">
            <h3>보관한 등록 요청이 있어요</h3>
            <p>
              서버 등록 여부를 아직 확인하지 못했어요. 같은 요청 ID로 다시 보내 중복 등록을
              막습니다.
            </p>
            {recovered.payload.transactions.map(row => (
              <p key={row.clientId}>
                {row.date} · {row.merchant} · {row.amount.toLocaleString('ko-KR')}원
              </p>
            ))}
            <button
              className="primary"
              disabled={busy}
              onClick={async () => {
                if (busy) return;
                setBusy(true);
                setError('');
                try {
                  await persist(recovered.payload.transactions, recovered.payload.resolutions);
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              보관한 요청 다시 보내기
            </button>
            <button
              className="text-button"
              disabled={busy}
              onClick={async () => {
                if (
                  !confirm(
                    '기기에 보관한 재시도 요청을 삭제할까요? 이미 서버에 등록된 거래는 삭제되지 않습니다.',
                  )
                )
                  return;
                setBusy(true);
                try {
                  await removePendingImport(recovered);
                  queued.current = null;
                  resumed.current = false;
                  setRecovered(null);
                  setError('');
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              기기의 보관 요청 삭제
            </button>
          </section>
        ) : duplicateReview ? (
          <form
            onSubmit={async e => {
              e.preventDefault();
              if (busy) return;
              setBusy(true);
              setError('');
              try {
                await persist(duplicateReview.transactions, duplicateReview.resolutions);
              } catch (error) {
                setError((error as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <h3>같은 결제인지 확인하세요</h3>
            <p className="muted">
              같은 날, 같은 금액의 내역입니다. 가맹점·시간·카드 정보가 다를 수 있어요. 실제로 별도
              결제했다면 각각 기록하세요.
            </p>
            {duplicateReview.reviews.map(review => {
              const incoming = duplicateReview.transactions.find(
                row => row.clientId === review.clientId,
              )!;
              const choice = duplicateReview.resolutions.find(
                row => row.clientId === review.clientId,
              );
              const value =
                choice?.action === 'same'
                  ? `${choice.target.type}:${choice.target.id}`
                  : (choice?.action ?? '');
              return (
                <div className="duplicate-choice" key={review.clientId}>
                  <strong>
                    {incoming.merchant} · {incoming.amount.toLocaleString('ko-KR')}원
                  </strong>
                  <p>
                    {incoming.date} {incoming.time ?? ''} · {incoming.issuer}
                  </p>
                  <label>
                    중복 처리
                    <select
                      required
                      disabled={busy}
                      value={value}
                      onChange={e => {
                        const selected = e.target.value;
                        if (!selected) return;
                        const resolution: DuplicateResolution =
                          selected === 'separate'
                            ? { clientId: review.clientId, action: 'separate' }
                            : {
                                clientId: review.clientId,
                                action: 'same',
                                target: {
                                  type: selected.startsWith('existing:') ? 'existing' : 'incoming',
                                  id: selected.split(':')[1],
                                },
                              };
                        setDuplicateReview({
                          ...duplicateReview,
                          resolutions: [
                            ...duplicateReview.resolutions.filter(
                              row => row.clientId !== review.clientId,
                            ),
                            resolution,
                          ],
                        });
                      }}
                    >
                      <option value="">선택하세요</option>
                      <option value="separate">별도 결제입니다 · 새로 기록</option>
                      {review.candidates.map(candidate => (
                        <option
                          key={`${candidate.target.type}:${candidate.target.id}`}
                          value={`${candidate.target.type}:${candidate.target.id}`}
                        >
                          같은 거래: {candidate.transaction.merchant} ·{' '}
                          {candidate.transaction.time ?? '시간 미확인'} ·{' '}
                          {candidate.transaction.issuer} (
                          {candidate.target.type === 'existing'
                            ? '기존 기록'
                            : '이번에 가져오는 기록'}
                          )
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              );
            })}
            <button
              className="primary"
              disabled={
                busy ||
                duplicateReview.reviews.some(
                  review =>
                    !duplicateReview.resolutions.some(row => row.clientId === review.clientId),
                )
              }
            >
              중복 확인 후 저장
            </button>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => {
                setDuplicateReview(null);
                if (resumed.current && queued.current) setRecovered(queued.current);
                setError('');
              }}
            >
              입력으로 돌아가기
            </button>
          </form>
        ) : mode === 'manual' ? (
          <form
            key={manualFormVersion}
            onSubmit={submitManual}
            onChange={e => {
              manualValues.current = Object.fromEntries(new FormData(e.currentTarget));
            }}
          >
            {draftFailed && (
              <div>
                <p role="alert" className="error">
                  기기의 초안을 열지 못했어요. 새 기록을 입력할 수 있지만 초안 보관은 다시 확인한 뒤
                  사용할 수 있어요.
                </p>
                <button type="button" disabled={busy} onClick={() => void retryManualDraft()}>
                  초안 다시 확인
                </button>
                {discardDraftPrompt ? (
                  <div>
                    <p>
                      이 계정의 현재 가계부에 보관된 읽을 수 없는 초안을 삭제합니다. 삭제하면 복구할
                      수 없어요. 지금 입력 중인 내용과 저장된 거래는 유지됩니다.
                    </p>
                    <button type="button" disabled={busy} onClick={() => void repairManualDraft()}>
                      읽을 수 없는 초안 삭제 확인
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setDiscardDraftPrompt(false)}
                    >
                      삭제 취소
                    </button>
                  </div>
                ) : (
                  <button type="button" disabled={busy} onClick={() => setDiscardDraftPrompt(true)}>
                    읽을 수 없는 초안 삭제
                  </button>
                )}
              </div>
            )}
            {savedManualDraft && (
              <section aria-label="보관한 수동 초안">
                <h3>작성 중인 기록이 있어요</h3>
                <p>
                  {savedManualDraft.merchant || '가맹점 미입력'} ·{' '}
                  {savedManualDraft.amount || '금액 미입력'}
                </p>
                <button type="button" disabled={busy} onClick={restoreManualDraft}>
                  보관한 초안 이어 쓰기
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      manualDraftState.current = await saveManualDraft(
                        userId,
                        group,
                        manualDraftState.current.revision,
                        null,
                      );
                      setSavedManualDraft(null);
                      setDraftNotice('기기의 초안을 삭제했어요.');
                    } catch (error) {
                      setError((error as Error).message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  보관한 초안 삭제
                </button>
              </section>
            )}
            {draftNotice && <p role="status">{draftNotice}</p>}
            <div className="form-grid">
              <label>
                어디에서
                <input
                  defaultValue={String(manualValues.current.merchant ?? '')}
                  name="merchant"
                  required
                  maxLength={120}
                  placeholder="가맹점 이름"
                />
              </label>
              <label>
                카드·결제 수단
                <input
                  defaultValue={String(manualValues.current.issuer ?? '')}
                  name="issuer"
                  required
                  maxLength={40}
                  placeholder="삼성 / 현금"
                />
              </label>
              <label>
                금액
                <input
                  defaultValue={String(manualValues.current.amount ?? '')}
                  name="amount"
                  type="number"
                  min={1}
                  max={1000000000}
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
                  defaultValue={String(manualValues.current.date ?? seoulDate(new Date()))}
                />
              </label>
              <label>
                시간
                <input
                  defaultValue={String(manualValues.current.time ?? '')}
                  name="time"
                  type="time"
                />
              </label>
              <label>
                거래 종류
                <select
                  name="kind"
                  value={manualKind}
                  onChange={e => {
                    setManualKind(e.target.value as 'purchase' | 'refund');
                    setManualRefundOf(null);
                  }}
                >
                  <option value="purchase">소비</option>
                  <option value="refund">취소·환불</option>
                </select>
              </label>
              <PeopleFields
                members={members}
                disabled={manualKind === 'refund' && !!manualRefundOf}
                value={
                  manualKind === 'refund' && manualRefundOf
                    ? (ownRows.find(row => row.id === manualRefundOf) ?? manualPeople)
                    : manualPeople
                }
                onChange={people => setManualPeople(current => ({ ...current, ...people }))}
              />
              <label>
                카테고리
                <CategorySelect
                  label="카테고리"
                  groups={groupCategories}
                  category={manualCategory}
                  groupCategoryId={manualGroupCategoryId}
                  disabled={manualKind === 'refund' && !!manualRefundOf}
                  onChange={(category, id) => {
                    if (category) setManualCategory(category);
                    setManualGroupCategoryId(id);
                  }}
                />
              </label>
              <label>
                할부 개월 (일시불은 1)
                <input
                  name="installments"
                  type="number"
                  min={1}
                  max={60}
                  required
                  defaultValue={String(manualValues.current.installments ?? 1)}
                />
              </label>
            </div>
            {manualKind === 'refund' && (
              <RefundLink
                rows={ownRows}
                value={manualRefundOf}
                disabled={busy}
                onChange={id => {
                  setManualRefundOf(id);
                  const original = ownRows.find(row => row.id === id);
                  if (original) {
                    setManualCategory(original.category);
                    setManualGroupCategoryId(original.groupCategoryId ?? null);
                  }
                }}
              />
            )}
            <button className="primary" disabled={busy}>
              기록 저장
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy || !draftReady}
              onClick={e => void keepManualDraft(e.currentTarget.form!)}
            >
              작성 중인 기록 보관
            </button>
            <p className="muted">
              보관한 초안은 이 기기에 암호화해 저장합니다. 7일 뒤에는 복구되지 않으며, 다음 초안
              확인 때 지워집니다.
            </p>
          </form>
        ) : (
          <>
            <p className="muted">
              {initialCapture
                ? '수집된 알림을 Jev로 읽습니다. 읽은 결과는 등록 전에 수정할 수 있어요.'
                : '카드사 표를 복사하거나 엑셀·텍스트 파일을 선택하세요. 원문은 개인 식별 번호를 가린 뒤 Jev로 읽습니다.'}
            </p>
            {!initialCapture && (
              <section aria-label="가져오기 초안 보관">
                {importDraftFailed && (
                  <>
                    <p role="alert">
                      기기의 가져오기 초안을 읽지 못했어요. 현재 입력은 계속할 수 있어요.
                    </p>
                    <button disabled={busy} onClick={() => void reloadImportDraft()}>
                      가져오기 초안 다시 확인
                    </button>
                    {importDiscardPrompt ? (
                      <div>
                        <p>
                          이 계정·가계부의 읽을 수 없는 원문과 확인 내역을 삭제합니다. 복구할 수
                          없으며 현재 입력과 등록된 거래는 유지됩니다.
                        </p>
                        <button disabled={busy} onClick={() => void repairImportDraft()}>
                          손상된 가져오기 초안 삭제 확인
                        </button>
                        <button disabled={busy} onClick={() => setImportDiscardPrompt(false)}>
                          가져오기 초안 삭제 취소
                        </button>
                      </div>
                    ) : (
                      <button disabled={busy} onClick={() => setImportDiscardPrompt(true)}>
                        읽을 수 없는 가져오기 초안 삭제
                      </button>
                    )}
                  </>
                )}
                {savedImportDraft && (
                  <>
                    <p>이 가계부에서 보관한 가져오기 초안이 있어요.</p>
                    <button disabled={busy || fileReading} onClick={restoreImportDraft}>
                      가져오기 초안 이어 쓰기
                    </button>
                    <button disabled={busy} onClick={() => void keepImportDraft(true)}>
                      가져오기 초안 삭제
                    </button>
                  </>
                )}
                {importDraftNotice && <p role="status">{importDraftNotice}</p>}
                <button
                  disabled={busy || fileReading || !importDraftReady || !raw.trim()}
                  onClick={() => void keepImportDraft()}
                >
                  원문과 확인 내역 보관
                </button>
                <p className="muted">
                  선택하면 원문과 수정 내역을 이 기기에 암호화해 7일간 보관합니다. 서버로 보내지
                  않으며, 만료 후 다음 확인 때 삭제됩니다.
                </p>
              </section>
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
                onChange={e => {
                  changeRaw(e.target.value, 'paste');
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
                  onChange={async e => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const version = ++fileReadVersion.current;
                    setFileReading(true);
                    setError('');
                    try {
                      const sheets = await readStatementFile(file);
                      if (version !== fileReadVersion.current) return;

                      const parts = chunkStatementText(sheets).map(text => ({
                        id: crypto.randomUUID(),
                        text,
                      }));
                      const table = /\.(xlsx|xls)$/i.test(file.name);
                      changeRaw(parts[0].text, 'file');
                      setFileParts(parts.length > 1 ? { parts, table, selectedIndex: 0 } : null);
                      setShowTable(table);
                    } catch (error) {
                      if (version === fileReadVersion.current) setError((error as Error).message);
                    } finally {
                      if (version === fileReadVersion.current) setFileReading(false);
                    }
                  }}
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
                onClick={() => setShowTable(value => !value)}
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
                onApply={async rows => {
                  await applyExtraction(rows, true);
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
                    checked={useJev}
                    onChange={e => setUseJev(e.target.checked)}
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
            {drafts.length > 0 && (
              <fieldset
                className="drafts"
                disabled={busy || fileReading}
                aria-label="가져온 내역 확인"
              >
                <h3>가져오기 전에 확인하세요</h3>
                <button type="button" onClick={() => void classifyPreview()}>
                  Jev로 분류 다시 제안
                </button>
                <p className="muted">
                  읽은 건수가 원문과 같은지 확인하고, 원문과 다른 값은 수정하세요. 줄바꿈 경계에서
                  정보가 빠졌을 수 있어요. 애매한 카테고리는 등록 후 분류 확인함에서 확정할 수
                  있어요.
                </p>
                <fieldset>
                  <legend>사람 정보를 한 번에 지정</legend>
                  <div className="form-grid">
                    <PeopleFields
                      members={members}
                      prefix="일괄 "
                      value={bulkPeople}
                      onChange={people => setBulkPeople(current => ({ ...current, ...people }))}
                    />
                  </div>
                  <button
                    disabled={busy}
                    onClick={() =>
                      setDrafts(current => current.map(row => ({ ...row, ...bulkPeople })))
                    }
                  >
                    전체 내역에 적용
                  </button>
                </fieldset>
                <fieldset>
                  <legend>카드사 한 번에 수정</legend>
                  <label>
                    적용할 카드사
                    <input
                      maxLength={40}
                      value={bulkIssuer}
                      onChange={e => setBulkIssuer(e.target.value)}
                    />
                  </label>
                  <p className="muted">
                    아래 모든 내역의 카드사를 바꿉니다. 여러 카드사 내역이 섞여 있다면 각 내역에서
                    따로 수정하세요.
                  </p>
                  <button
                    disabled={busy || !bulkIssuer.trim()}
                    onClick={() =>
                      setDrafts(current =>
                        current.map(row => ({ ...row, issuer: bulkIssuer.trim() })),
                      )
                    }
                  >
                    미리보기 {drafts.length}건의 카드사 변경
                  </button>
                </fieldset>
                {drafts.map((d, i) => (
                  <div className="draft" key={d.clientId}>
                    <details>
                      <summary>
                        원문 {d.sectionIndex}/{d.sectionCount}묶음과 비교
                      </summary>
                      <pre className="source-excerpt">{d.sourceExcerpt}</pre>
                    </details>
                    <div className="form-grid">
                      <label>
                        가맹점
                        <input
                          value={d.merchant ?? ''}
                          maxLength={120}
                          onChange={e => patch(i, { merchant: e.target.value })}
                        />
                      </label>
                      <label>
                        금액
                        <input
                          type="number"
                          min={1}
                          max={1000000000}
                          value={d.amount ?? ''}
                          onChange={e =>
                            patch(i, { amount: e.target.value ? Number(e.target.value) : null })
                          }
                        />
                      </label>
                      <label>
                        날짜
                        <input
                          type="date"
                          value={d.date ?? ''}
                          onChange={e => patch(i, { date: e.target.value || null })}
                        />
                      </label>
                      <label>
                        시간
                        <input
                          type="time"
                          value={d.time ?? ''}
                          onChange={e => patch(i, { time: e.target.value || null })}
                        />
                      </label>
                      <label>
                        카드사
                        <input
                          maxLength={40}
                          value={d.issuer ?? ''}
                          onChange={e => patch(i, { issuer: e.target.value })}
                        />
                      </label>
                      <label>
                        통화
                        <select
                          value={d.currency ?? ''}
                          onChange={e => patch(i, { currency: e.target.value || null })}
                        >
                          <option value="">확인 필요</option>
                          {d.currency && d.currency !== 'KRW' && <option>{d.currency}</option>}
                          <option value="KRW">원화 KRW</option>
                        </select>
                      </label>
                      <label>
                        거래 종류
                        <select
                          value={d.kind ?? ''}
                          onChange={e =>
                            patch(i, {
                              kind: (e.target.value || null) as Draft['kind'],
                              refundOf: null,
                            })
                          }
                        >
                          <option value="">확인 필요</option>
                          <option value="purchase">소비</option>
                          <option value="refund">취소·환불</option>
                        </select>
                      </label>
                      <label>
                        할부 개월 (일시불은 1)
                        <input
                          type="number"
                          min={1}
                          max={60}
                          value={d.installments ?? ''}
                          onChange={e =>
                            patch(i, {
                              installments: e.target.value ? Number(e.target.value) : null,
                            })
                          }
                        />
                      </label>
                      <PeopleFields
                        members={members}
                        disabled={!!d.refundOf}
                        value={d.refundOf ? (ownRows.find(row => row.id === d.refundOf) ?? d) : d}
                        prefix={`${i + 1}번 `}
                        onChange={people => patch(i, people)}
                      />
                      <label>
                        카테고리
                        <CategorySelect
                          label="카테고리"
                          groups={groupCategories}
                          category={d.category}
                          groupCategoryId={d.groupCategoryId}
                          disabled={!!d.refundOf}
                          onChange={(category, id) => {
                            if (category) patch(i, { category, groupCategoryId: id });
                          }}
                        />
                      </label>
                    </div>
                    {d.kind === 'refund' && (
                      <RefundLink
                        rows={ownRows}
                        value={d.refundOf}
                        disabled={busy}
                        onChange={id => {
                          const original = ownRows.find(row => row.id === id);
                          patch(i, {
                            refundOf: id,
                            ...(original
                              ? {
                                  category: original.category,
                                  groupCategoryId: original.groupCategoryId ?? null,
                                }
                              : {}),
                          });
                        }}
                      />
                    )}
                    {d.issues.length > 0 && (
                      <small>
                        원문 근거가 부족한 값이 있어요. 위 정보를 원문과 비교해 확인하세요.
                      </small>
                    )}
                    <button
                      className="text-button"
                      onClick={() => setDrafts(rows => rows.filter(x => x.clientId !== d.clientId))}
                    >
                      이 내역 제외
                    </button>
                  </div>
                ))}
                <button className="primary" disabled={busy} onClick={() => void submitDrafts()}>
                  확인한 내역 {drafts.length}건 등록
                </button>
              </fieldset>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function RefundLink({
  rows,
  value,
  onChange,
  disabled,
}: {
  rows: Transaction[];
  value: string | null;
  onChange: (id: string | null) => void;
  disabled: boolean;
}) {
  return (
    <div className="refund-link">
      <label>
        원 결제 연결
        <select
          value={value ?? ''}
          disabled={disabled}
          onChange={e => onChange(e.target.value || null)}
        >
          <option value="">연결하지 않음 · 원 결제 미확인</option>
          {rows
            .filter(row => row.kind === 'purchase')
            .map(row => {
              const remaining =
                row.amount -
                rows
                  .filter(refund => refund.kind === 'refund' && refund.refundOf === row.id)
                  .reduce((sum, refund) => sum + refund.amount, 0);
              return (
                <option key={row.id} value={row.id} disabled={remaining <= 0}>
                  {row.date} · {row.merchant} · {row.issuer} · 남은{' '}
                  {remaining.toLocaleString('ko-KR')}원
                </option>
              );
            })}
        </select>
      </label>
      <p className="muted">
        본인 결제만 연결할 수 있어요. 연결하면 원 결제의 분류를 먼저 적용하며, 남은 결제액을
        초과하는 환불은 저장되지 않습니다.
      </p>
    </div>
  );
}
