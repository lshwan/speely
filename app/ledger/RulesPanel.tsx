import { CategorySelect, categoryLabel } from './CategorySelect';
import { useEffect, useState, type FormEvent } from 'react';
import { ChevronDown } from 'lucide-react';
import { apiGet, apiSend } from '../api';
import { useAsyncAction } from '../useAsyncAction';
import {
  acknowledgementSchema,
  ledgerRuleListSchema,
  ruleSchema,
  type ClassificationRule,
  type GroupCategory,
  type LedgerRule as Rule,
} from '../../domain/contracts';
import { failureMessage } from '../../domain/failure-message';

const invalidRuleMessage = '가맹점과 시간 범위를 확인해 주세요. 시작·종료 시간은 함께 입력하세요.';

export function RulesPanel({
  group,
  userId,
  groupCategories,
}: {
  group: string;
  userId: string;
  groupCategories: GroupCategory[];
}) {
  const [category, setCategory] = useState<ClassificationRule['category']>('식비');
  const [groupCategoryId, setGroupCategoryId] = useState<string | null>(null);

  const [rules, setRules] = useState<Rule[]>([]);
  const ruleAction = useAsyncAction();
  const busy = ruleAction.running;
  const { fail } = ruleAction;

  useEffect(() => {
    let active = true;

    void apiGet(ledgerRuleListSchema, `/groups/${group}/rules`)
      .then(rows => {
        if (active) setRules(rows);
      })
      .catch((error: unknown) => {
        if (active) fail(failureMessage(error));
      });

    return () => {
      active = false;
    };
  }, [group, fail]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const values = Object.fromEntries(new FormData(form));

    const optionalNumber = (value: FormDataEntryValue) => (value === '' ? null : Number(value));

    const rule = ruleSchema.safeParse({
      merchantContains: values.merchantContains,
      maxAmount: optionalNumber(values.maxAmount),
      startHour: optionalNumber(values.startHour),
      endHour: optionalNumber(values.endHour),
      category,
      groupCategoryId,
    });

    if (!rule.success) {
      fail(invalidRuleMessage);
      return;
    }

    await ruleAction.run(async () => {
      await apiSend(acknowledgementSchema, `/groups/${group}/rules`, {
        method: 'POST',
        body: rule.data,
      });
      setRules(await apiGet(ledgerRuleListSchema, `/groups/${group}/rules`));
      form.reset();
      setCategory('식비');
      setGroupCategoryId(null);
    });
  }

  function openInvalidField(event: FormEvent<HTMLFormElement>) {
    const more = event.target instanceof Element ? event.target.closest('details') : null;
    // Opened in the DOM at once, so the browser can still focus the field and show its message.
    if (more) more.open = true;
  }

  return (
    <section className="panel settings-panel">
      <h2>나의 분류 규칙</h2>
      <p>
        조건에 맞는 새 소비는 지정한 카테고리로 확정해요. 규칙끼리 다른 분류를 제안하면 확인함에서
        직접 정할 수 있어요.
      </p>
      {ruleAction.failure && (
        <p role="alert" className="error">
          {ruleAction.failure}
        </p>
      )}
      <div className="settings-list">
        {rules
          .filter(r => r.ownerId === userId)
          .map(({ id, rule }) => (
            <div className="rule-row" key={id}>
              <span>
                <strong>{rule.merchantContains}</strong> → {categoryLabel(rule, groupCategories)}
                {groupCategories.find(c => c.id === rule.groupCategoryId)?.archived
                  ? ' (보관됨 · 적용 중지)'
                  : ''}
                <small>
                  {rule.maxAmount !== null
                    ? `${rule.maxAmount.toLocaleString('ko-KR')}원 이하`
                    : '금액 제한 없음'}
                  {rule.startHour !== null ? ` · ${rule.startHour}시~${rule.endHour}시` : ''}
                </small>
              </span>
              <button
                disabled={busy}
                onClick={() =>
                  void ruleAction.run(async () => {
                    await apiSend(acknowledgementSchema, `/groups/${group}/rules/${id}`, {
                      method: 'DELETE',
                    });
                    setRules(rows => rows.filter(r => r.id !== id));
                  })
                }
              >
                삭제
              </button>
            </div>
          ))}
      </div>
      <form onSubmit={submit} onInvalidCapture={openInvalidField}>
        <div className="form-grid">
          <label>
            가맹점에 포함된 말
            <input name="merchantContains" required maxLength={80} placeholder="예: 스타벅스" />
          </label>
          <label>
            분류
            <CategorySelect
              label="분류"
              groups={groupCategories}
              category={category}
              groupCategoryId={groupCategoryId}
              onChange={(category, id) => {
                if (category) setCategory(category);
                setGroupCategoryId(id);
              }}
            />
          </label>
        </div>
        <details className="more-fields">
          <summary>
            더 보기
            <ChevronDown size={15} aria-hidden="true" />
          </summary>
          <div className="form-grid">
            <label>
              최대 금액 (선택)
              <input name="maxAmount" type="number" min={1} max={1000000000} />
            </label>
            <label>
              시작 시간 (선택)
              <input name="startHour" type="number" min={0} max={23} />
            </label>
            <label>
              종료 시간 (선택)
              <input name="endHour" type="number" min={0} max={23} />
            </label>
          </div>
        </details>
        <button className="primary" disabled={busy}>
          분류 규칙 추가
        </button>
      </form>
    </section>
  );
}
