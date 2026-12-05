import { suggestColumnsWithJev } from '../model/column-client';
import { applyTableCategories } from '../../domain/extraction/table-category';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  readImportTable,
  previewTableRows,
  confirmedTableExtraction,
  suggestTableHeader,
  tableRowKindChoiceSchema,
  amountSignFilterSchema,
  type TableRowKindChoice,
  type AmountSignFilter,
} from '../../domain/extraction/table-import';
import type { TableMapping } from '../../domain/extraction/table-mapping';
import { previewRowLimit } from '../../domain/extraction/import-limits';
import type { CaptureExtraction } from '../../domain/extraction/capture-reader';
import type { CategorySuggestions } from '../model/category-client';

export function TableImportReview({
  raw,
  busy,
  onBusy,
  onApply,
  categorySuggestions,
  categoriesAgreed,
}: {
  raw: string;
  busy: boolean;
  onBusy: (value: boolean) => void;
  /** `categoryFailure` explains why the rows start uncategorized after a failed or stopped suggestion. */
  onApply: (rows: CaptureExtraction, categoryFailure: string | null) => Promise<void>;
  categorySuggestions: CategorySuggestions;
  categoriesAgreed: boolean;
}) {
  const table = useMemo(() => {
    try {
      return readImportTable(raw);
    } catch {
      return null;
    }
  }, [raw]);

  const [header, setHeader] = useState(() => (table ? suggestTableHeader(table) : 0)),
    [mapping, setMapping] = useState<TableMapping>({
      merchantColumn: 0,
      amountColumn: 0,
      dateColumn: 0,
    });

  const [year, setYear] = useState(''),
    [issuer, setIssuer] = useState(''),
    [kind, setKind] = useState<TableRowKindChoice>(''),
    [installments, setInstallments] = useState(1);

  const [amountSign, setAmountSign] = useState<AmountSignFilter>('all');

  const [selected, setSelected] = useState<number[]>([]),
    [confirmed, setConfirmed] = useState(false),
    [notice, setNotice] = useState('');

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

  function reset() {
    setSelected([]);
    setConfirmed(false);
    setAmountSign('all');
  }

  if (!table)
    return <p role="alert">표 구조를 읽지 못했어요. CSV 또는 탭으로 구분된 표를 사용해 주세요.</p>;
  const headers = table[header]?.cells ?? [];
  const readable = preview.filter(row => !row.reason);

  const positive = readable.filter(row => !row.negative),
    negative = readable.filter(row => row.negative);

  const eligible =
    amountSign === 'positive' ? positive : amountSign === 'negative' ? negative : readable;
  const selectionLimit = previewRowLimit;

  async function suggest() {
    onBusy(true);
    setNotice('');
    reset();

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

  return (
    <section className="table-import-review" aria-label="표 구조 확인">
      <h3>표를 한 번 확인하고 가져오기</h3>
      <p className="muted">
        모델의 열 제안은 틀릴 수 있어요. 이용금액과 청구금액을 구분하고, 합계·요약 행이 선택되지
        않았는지 확인하세요.
      </p>
      <p className="muted">
        명세서 앞의 결제 요약은 거래 내역과 다를 수 있어요. 제목행 후보를 확인한 다음 ‘Jev로 열
        제안’을 눌러 주세요. 열 제안은 표의 열 제목만 Speely 서버와 외부 TypeSafe Jev API로
        보냅니다.
      </p>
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
      <fieldset disabled={busy}>
        <label>
          열 제목이 있는 행
          <select
            value={header}
            onChange={e => {
              setHeader(Number(e.target.value));
              setMapping({ merchantColumn: 0, amountColumn: 0, dateColumn: 0 });
              reset();
            }}
          >
            {table.map((row, i) => (
              <option key={i} value={i}>
                {i + 1}행 · {row.cells.filter(Boolean).join(' / ').slice(0, 100)}
              </option>
            ))}
          </select>
        </label>
        <button className="secondary" onClick={() => void suggest()}>
          Jev로 열 제안
        </button>
        {notice && !categorizing && <p role="status">{notice}</p>}
        <div className="form-grid">
          {(
            [
              ['merchantColumn', '가맹점 열'],
              ['amountColumn', '이용금액 열'],
              ['dateColumn', '거래 날짜 열'],
            ] as const
          ).map(([key, label]) => (
            <label key={key}>
              {label}
              <select
                value={mapping[key]}
                onChange={e => {
                  setMapping({ ...mapping, [key]: Number(e.target.value) });
                  reset();
                }}
              >
                <option value={0}>확인 필요</option>
                {headers.map((value, index) => (
                  <option key={index} value={index + 1} disabled={!value.trim()}>
                    {index + 1}열 · {value || '빈 제목'}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <div className="form-grid">
          <label>
            연도가 없는 날짜에 적용할 연도
            <input
              inputMode="numeric"
              maxLength={4}
              value={year}
              placeholder="원문에서 확인한 연도"
              onChange={e => {
                setYear(e.target.value);
                reset();
              }}
            />
          </label>
          <label>
            이 표의 카드사
            <input
              maxLength={40}
              value={issuer}
              onChange={e => {
                setIssuer(e.target.value);
                setConfirmed(false);
              }}
            />
          </label>
          <label>
            선택한 행의 거래 종류
            <select
              value={kind}
              onChange={e => {
                const choice = tableRowKindChoiceSchema.safeParse(e.target.value);
                if (!choice.success) return;
                setKind(choice.data);
                setConfirmed(false);
              }}
            >
              <option value="">확인 필요</option>
              <option value="purchase">소비</option>
              <option value="refund">취소·환불</option>
            </select>
          </label>
          <label>
            선택한 행의 할부개월
            <input
              type="number"
              min={1}
              max={60}
              value={installments}
              onChange={e => {
                setInstallments(Number(e.target.value));
                setConfirmed(false);
              }}
            />
          </label>
        </div>
        <p className="muted">
          원화 거래를 가져옵니다. 할부개월이 다르거나 소비와 환불이 섞여 있으면 같은 종류의 행끼리
          선택하세요. 1개월은 일시불입니다. 카테고리는 이후 확인함에서 수정할 수 있어요.
        </p>
        {!!positive.length && !!negative.length && (
          <label>
            금액 부호별 행 선택
            <select
              aria-label="금액 부호별 행 선택"
              value={amountSign}
              onChange={e => {
                const parsedSign = amountSignFilterSchema.safeParse(e.target.value);
                if (!parsedSign.success) return;
                const sign = parsedSign.data;
                setAmountSign(sign);
                setSelected(
                  (sign === 'positive' ? positive : sign === 'negative' ? negative : readable)
                    .slice(0, selectionLimit)
                    .map(row => row.rowIndex),
                );
                setConfirmed(false);
              }}
            >
              <option value="all">전체 · {readable.length}개</option>
              <option value="positive">양수 금액 · {positive.length}개</option>
              <option value="negative">음수 금액 · {negative.length}개</option>
            </select>
            <span className="muted">
              선택하면 현재 선택한 행을 바꿉니다. 거래 종류와 할부개월은 원문을 보고 별도로
              확인하세요.
            </span>
          </label>
        )}
        <button
          className="secondary"
          disabled={!eligible.length}
          onClick={() => {
            setSelected(eligible.slice(0, selectionLimit).map(row => row.rowIndex));
            setConfirmed(false);
          }}
        >
          {eligible.length > selectionLimit
            ? '날짜·금액을 읽을 수 있는 앞의 100개 행 선택'
            : '날짜·금액을 읽을 수 있는 행 선택'}
        </button>
        {eligible.length > selectionLimit && (
          <label>
            다른 행 묶음 선택
            <select
              value=""
              onChange={e => {
                if (!e.target.value) return;
                const start = Number(e.target.value);
                setSelected(eligible.slice(start, start + selectionLimit).map(row => row.rowIndex));
                setConfirmed(false);
              }}
            >
              <option value="">선택하면 현재 선택한 행을 바꿉니다</option>
              {Array.from({ length: Math.ceil(eligible.length / selectionLimit) }, (_, index) => {
                const start = index * selectionLimit;

                return (
                  <option key={start} value={String(start)}>
                    {start + 1}~{Math.min(start + selectionLimit, eligible.length)}번째 읽을 수 있는
                    행
                  </option>
                );
              })}
            </select>
          </label>
        )}
        <button className="secondary" onClick={reset}>
          행 선택 해제
        </button>
        <p>
          {selected.length}개 선택 · {preview.length - selected.length}개 제외
        </p>
        {eligible.length > selectionLimit && (
          <p role="status">
            한 번에 100건까지 가져올 수 있어요. 나머지 행은 이번 미리보기에 포함되지 않습니다.
            선택을 해제하면 다른 행을 선택할 수 있어요.
          </p>
        )}
        <div style={{ maxHeight: 280, overflow: 'auto' }}>
          {preview.map(row => (
            <label key={row.rowIndex} className="table-choice">
              <input
                type="checkbox"
                aria-label={`${row.rowIndex + 1}행 포함`}
                disabled={
                  !!row.reason ||
                  (selected.length >= selectionLimit && !selected.includes(row.rowIndex))
                }
                checked={selected.includes(row.rowIndex)}
                onChange={e => {
                  setSelected(values =>
                    e.target.checked
                      ? [...values, row.rowIndex]
                      : values.filter(value => value !== row.rowIndex),
                  );
                  setConfirmed(false);
                }}
              />
              {row.rowIndex + 1}행 · {row.merchant || '빈 행'} · {row.amountText} ·{' '}
              {row.date ?? row.dateText} {row.reason && `· 제외: ${row.reason}`}
            </label>
          ))}
        </div>
        <label className="table-choice">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={e => setConfirmed(e.target.checked)}
          />
          선택·제외한 행, 이용금액, 날짜, 원화 및 거래 종류·할부개월을 확인했습니다.
        </label>
        <button
          className="primary"
          disabled={!confirmed || !kind || !selected.length || !issuer.trim()}
          onClick={() => void apply()}
        >
          선택한 행으로 거래 미리보기
        </button>
      </fieldset>
    </section>
  );
}
