import { suggestColumnsWithJev } from '../model/column-client';
import { applyTableCategories } from '../../domain/extraction/table-category';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  readImportTable,
  previewTableRows,
  confirmedTableExtraction,
  suggestTableHeader,
  type TableRowKindChoice,
  type AmountSignFilter,
} from '../../domain/extraction/table-import';
import type { TableMapping } from '../../domain/extraction/table-mapping';
import type { CaptureExtraction } from '../../domain/extraction/capture-reader';
import type { CategorySuggestions } from '../model/category-client';
import { ImportSteps } from './ImportSteps';
import {
  TableApproveStep,
  TableColumnsStep,
  TableRowsStep,
  type TableRowChoice,
} from './TableReviewSteps';

/** The table review's own steps, between the source input and the read rows. */
type TableStep = 'columns' | 'rows' | 'approve';

const unmappedColumns: TableMapping = { merchantColumn: 0, amountColumn: 0, dateColumn: 0 };

export function TableImportReview({
  raw,
  busy,
  onBusy,
  onApply,
  onClose,
  categorySuggestions,
  categoriesAgreed,
  children,
}: {
  raw: string;
  busy: boolean;
  onBusy: (value: boolean) => void;
  /** `categoryFailure` explains why the rows start uncategorized after a failed or stopped suggestion. */
  onApply: (rows: CaptureExtraction, categoryFailure: string | null) => Promise<void>;
  onClose: () => void;
  categorySuggestions: CategorySuggestions;
  categoriesAgreed: boolean;
  /** What the sheet shows for the source as a whole, between the steps and the step's own view. */
  children: ReactNode;
}) {
  const table = useMemo(() => {
    try {
      return readImportTable(raw);
    } catch {
      return null;
    }
  }, [raw]);

  const [step, setStep] = useState<TableStep>('columns');
  const [header, setHeader] = useState(() => (table ? suggestTableHeader(table) : 0));
  const [mapping, setMapping] = useState<TableMapping>(unmappedColumns);
  const [year, setYear] = useState('');
  const [issuer, setIssuer] = useState('');
  const [kind, setKind] = useState<TableRowKindChoice>('');
  const [installments, setInstallments] = useState(1);
  const [amountSign, setAmountSign] = useState<AmountSignFilter>('all');
  const [selected, setSelected] = useState<number[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [notice, setNotice] = useState('');
  const [categorizing, setCategorizing] = useState(false);

  const categoryAbort = useRef<AbortController | null>(null);
  useEffect(() => () => categoryAbort.current?.abort(), []);

  const preview = useMemo(() => {
    try {
      return previewTableRows(raw, header, mapping, year);
    } catch {
      return [];
    }
  }, [raw, header, mapping, year]);

  function goToStep(next: TableStep) {
    setNotice('');
    setStep(next);
  }

  function invalidateApproval() {
    setConfirmed(false);
    setNotice('');
  }

  function resetSelection() {
    setSelected([]);
    setConfirmed(false);
    setAmountSign('all');
  }

  if (!table)
    return (
      <section className="table-import-review" aria-label="표 구조 확인">
        <p role="alert">표 구조를 읽지 못했어요. CSV 또는 탭으로 구분된 표를 사용해 주세요.</p>
        <button className="secondary" onClick={onClose}>
          표 확인 닫기
        </button>
      </section>
    );
  const headers = table[header]?.cells ?? [];

  async function suggest() {
    onBusy(true);
    setNotice('');
    resetSelection();

    try {
      const next = await suggestColumnsWithJev(headers, setNotice);

      if (next) {
        setMapping(next);
        setNotice('열을 제안했어요. 원문과 비교하고 잘못된 열을 수정해 주세요.');
      } else setNotice('거래 열을 제안하지 못했어요. 원문을 보고 선택해 주세요.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '열을 선택해 주세요.');
    } finally {
      onBusy(false);
    }
  }

  async function apply() {
    if (!confirmed || !kind) return;
    onBusy(true);
    categorySuggestions.forget();

    try {
      const rows = confirmedTableExtraction(raw, header, mapping, year, selected, {
        issuer,
        kind,
        installments,
      });
      if (!categoriesAgreed) {
        await onApply(rows, null);
        return;
      }

      const controller = new AbortController();
      categoryAbort.current = controller;
      setCategorizing(true);
      const { suggestMerchantCategories } = await import('../model/category-client');
      const suggested = await suggestMerchantCategories(
        rows.map(row => row.merchant ?? ''),
        { onProgress: setNotice, signal: controller.signal, suggestions: categorySuggestions },
      ).then(
        suggestions => ({ rows: applyTableCategories(rows, suggestions), failure: null }),
        (error: unknown) => ({
          rows,
          failure: error instanceof Error ? error.message : '분류 제안을 받지 못했어요.',
        }),
      );
      await onApply(suggested.rows, suggested.failure);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '선택한 내용을 확인해 주세요.');
    } finally {
      categoryAbort.current = null;
      setCategorizing(false);
      onBusy(false);
    }
  }

  const rowChoice: TableRowChoice = {
    rows: preview,
    selected,
    amountSign,
    onSelect: rowIndexes => {
      setSelected(rowIndexes);
      invalidateApproval();
    },
    onAmountSign: setAmountSign,
    onClear: resetSelection,
  };

  function renderStep() {
    switch (step) {
      case 'columns':
        return (
          <TableColumnsStep
            table={table ?? []}
            header={header}
            mapping={mapping}
            year={year}
            preview={preview}
            notice={categorizing ? '' : notice}
            onHeader={nextHeader => {
              setHeader(nextHeader);
              setMapping(unmappedColumns);
              resetSelection();
            }}
            onMapping={nextMapping => {
              setMapping(nextMapping);
              resetSelection();
            }}
            onYear={nextYear => {
              setYear(nextYear);
              resetSelection();
            }}
            onSuggest={() => void suggest()}
            onBack={onClose}
            onNext={() => goToStep('rows')}
          />
        );
      case 'rows':
        return (
          <TableRowsStep
            choice={rowChoice}
            onBack={() => goToStep('columns')}
            onNext={() => goToStep('approve')}
          />
        );
      case 'approve':
        return (
          <TableApproveStep
            rows={preview}
            selected={selected}
            issuer={issuer}
            kind={kind}
            installments={installments}
            confirmed={confirmed}
            notice={categorizing ? '' : notice}
            onIssuer={nextIssuer => {
              setIssuer(nextIssuer);
              invalidateApproval();
            }}
            onKind={nextKind => {
              setKind(nextKind);
              invalidateApproval();
            }}
            onInstallments={nextInstallments => {
              setInstallments(nextInstallments);
              invalidateApproval();
            }}
            onConfirmed={setConfirmed}
            onBack={() => goToStep('rows')}
            onApply={() => void apply()}
          />
        );
      default: {
        const unhandled: never = step;
        return unhandled;
      }
    }
  }

  return (
    <section className="table-import-review import-step" aria-label="표 구조 확인">
      <ImportSteps current={step} path="table" />
      {children}
      {categorizing && (
        <div className="table-category-progress">
          <p role="status">{notice}</p>
          <button
            className="secondary"
            onClick={() => {
              categoryAbort.current?.abort();
              setNotice('분류 제안을 중지하고 있어요. 진행 중인 서버 요청은 잠시 걸릴 수 있어요.');
            }}
          >
            분류 제안 중지
          </button>
        </div>
      )}
      <fieldset className="import-step-body" disabled={busy}>
        {renderStep()}
      </fieldset>
    </section>
  );
}
