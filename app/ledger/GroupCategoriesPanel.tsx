import { useState, type FormEvent } from 'react';
import { acknowledgementSchema, categorySchema, type GroupCategory } from '../../domain/contracts';
import { apiSend } from '../api';

export function GroupCategoriesPanel({
  group,
  categories,
  onChange,
}: {
  group: string;
  categories: GroupCategory[];
  onChange: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const input = Object.fromEntries(new FormData(form));

    setBusy(true);
    setError('');

    try {
      await apiSend(acknowledgementSchema, `/groups/${group}/categories`, {
        method: 'POST',
        body: input,
      });
      await onChange();
      form.reset();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function change(category: GroupCategory, name: string, archived: boolean) {
    if (busy) return;
    setBusy(true);
    setError('');

    try {
      await apiSend(acknowledgementSchema, `/groups/${group}/categories/${category.id}`, {
        method: 'PUT',
        body: { name, archived, revision: category.revision },
      });
      await onChange();
    } catch (error) {
      setError((error as Error).message);
      await onChange().catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel settings-panel">
      <h2>함께 쓰는 카테고리</h2>
      <p>
        이 가계부의 멤버들이 같은 이름을 사용해요. 이름을 바꾸면 과거 내역과 저장한 조회에도
        반영됩니다. 보관해도 기존 기록은 남고 조회할 수 있어요. 보관 중에는 해당 분류 규칙도 멈춰요.
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <form onSubmit={submit}>
        <div className="form-grid">
          <label>
            카테고리 이름
            <input name="name" required maxLength={40} placeholder="예: 아이 간식" />
          </label>
          <label>
            기본 분류
            <select name="baseCategory">
              {categorySchema.options.map(value => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
        </div>
        <button className="primary" disabled={busy || categories.length >= 40}>
          공통 카테고리 추가
        </button>
        <small>
          기본 분류는 만든 뒤 바꾸지 않아요. 보관한 것을 포함해 {categories.length}/40개
        </small>
      </form>
      {categories.map(category => (
        <CategoryRow
          key={`${category.id}:${category.revision}`}
          category={category}
          busy={busy}
          change={change}
        />
      ))}
    </section>
  );
}

function CategoryRow({
  category,
  busy,
  change,
}: {
  category: GroupCategory;
  busy: boolean;
  change: (category: GroupCategory, name: string, archived: boolean) => Promise<void>;
}) {
  const [name, setName] = useState(category.name);

  return (
    <form
      className="group-category-row"
      onSubmit={event => {
        event.preventDefault();
        void change(category, name, category.archived);
      }}
    >
      <input
        aria-label={`${category.name} 이름`}
        maxLength={40}
        required
        value={name}
        onChange={event => setName(event.target.value)}
      />
      <span>
        {category.baseCategory}
        {category.archived ? ' · 보관됨' : ''}
      </span>
      <button className="secondary" disabled={busy || name === category.name}>
        이름 저장
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => void change(category, category.name, !category.archived)}
      >
        {category.archived ? '다시 사용' : '보관'}
      </button>
    </form>
  );
}
