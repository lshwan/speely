import { randomUUID, randomBytes } from 'node:crypto';
import { ApiError, DuplicateReviewError } from './api-errors';
import { hash } from './hashing';
import {
  categorySchema,
  transactionInputSchema,
  ruleSchema,
  dashboardSchema,
  groupCategoryInputSchema,
  groupCategoryUpdateSchema,
  type GroupCategory,
  type Transaction,
  type ClassificationRule,
  type GroupSummary,
  type Member,
  type ConsentState,
} from '../domain/contracts';
import { matchRuleTarget } from '../domain/ledger';
import {
  duplicateResolutionsSchema,
  possibleDuplicate,
  immutableInput,
  type DuplicateReview,
} from '../domain/duplicates';
import type { TransactionInput } from '../domain/contracts';
import type { Database } from '../db/database';
import { migrateDatabase } from '../db/migrate';
import { openSqliteDatabase } from '../db/sqlite-database';
import { schemaMigrations } from '../db/migrations';
import { clearDepartedMemberReferences } from './groups/service';
import { queuePrivacyLogEntry } from './backup/privacy-log';
import { traceAsyncStep } from './telemetry/tracing';

export class Store {
  private constructor(readonly db: Database) {}

  /** Brings the database to the current schema; it is closed again if migration fails. */
  static async open(database: Database): Promise<Store> {
    try {
      await migrateDatabase(database, schemaMigrations);
    } catch (error) {
      await database.close();
      throw error;
    }

    return new Store(database);
  }

  static async openSqlite(path = ':memory:'): Promise<Store> {
    return Store.open(openSqliteDatabase(path));
  }

  /** Authorization a write depends on must run inside the same transaction: any await lets another request in. */
  atomic<T>(work: () => Promise<T>): Promise<T> {
    return traceAsyncStep('database.transaction', () => this.db.atomic(work));
  }

  async member(userId: string, groupId: string) {
    if (
      !(await this.db
        .prepare('SELECT 1 FROM members WHERE user_id=? AND group_id=?')
        .get(userId, groupId))
    )
      throw new ApiError(404, '가계부를 찾을 수 없습니다.');
  }

  async groups(userId: string): Promise<GroupSummary[]> {
    return (
      await this.db
        .prepare(
          'SELECT g.id,g.name,g.owner_id AS "ownerId" FROM groups g JOIN members m ON g.id=m.group_id WHERE m.user_id=?',
        )
        .all(userId)
    ).map(row => ({ id: String(row.id), name: String(row.name), ownerId: String(row.ownerId) }));
  }

  private async insertGroup(userId: string, name: string) {
    const id = randomUUID();
    await this.db.prepare('INSERT INTO groups VALUES(?,?,?)').run(id, name, userId);
    await this.db.prepare('INSERT INTO members VALUES(?,?)').run(id, userId);
    return { id, name, ownerId: userId };
  }

  createGroup(userId: string, name: string) {
    return this.atomic(() => this.insertGroup(userId, name));
  }

  registerAccount<T>(
    user: { id: string; email: string; name: string; password: string },
    issueSession: () => Promise<T>,
  ): Promise<T> {
    return this.atomic(async () => {
      if (await this.db.prepare('SELECT 1 FROM users WHERE email=?').get(user.email))
        throw new ApiError(409, '이 이메일로 가입할 수 없습니다.');
      await this.db
        .prepare('INSERT INTO users VALUES(?,?,?,?)')
        .run(user.id, user.email, user.name, user.password);
      await this.insertGroup(user.id, '나의 가계부');
      return issueSession();
    });
  }

  async members(userId: string, groupId: string): Promise<Member[]> {
    await this.member(userId, groupId);
    return (
      await this.db
        .prepare(
          'SELECT u.id,u.name FROM users u JOIN members m ON u.id=m.user_id WHERE m.group_id=?',
        )
        .all(groupId)
    ).map(row => ({ id: String(row.id), name: String(row.name) }));
  }

  async groupCategories(userId: string, groupId: string): Promise<GroupCategory[]> {
    await this.member(userId, groupId);
    return (
      await this.db
        .prepare(
          'SELECT id,name,base_category AS "baseCategory",archived,revision FROM group_categories WHERE group_id=? ORDER BY archived,name',
        )
        .all(groupId)
    ).map(row => ({ ...row, archived: !!row.archived }) as GroupCategory);
  }

  async groupCategory(
    userId: string,
    groupId: string,
    id: string,
    allowArchived = true,
  ): Promise<GroupCategory> {
    const category = (await this.groupCategories(userId, groupId)).find(row => row.id === id);
    if (!category) throw new ApiError(404, '가계부 카테고리를 찾을 수 없습니다.');
    if (category.archived && !allowArchived)
      throw new ApiError(400, '보관된 카테고리 대신 사용 중인 카테고리를 선택하세요.');
    return category;
  }

  async addGroupCategory(userId: string, groupId: string, raw: unknown): Promise<GroupCategory> {
    await this.member(userId, groupId);
    const input = groupCategoryInputSchema.parse(raw);
    const key = input.name.toLocaleLowerCase('ko-KR');

    return this.atomic(async () => {
      const existing = await this.db
        .prepare('SELECT id FROM group_categories WHERE group_id=? AND name_key=?')
        .get(groupId, key);

      if (existing) {
        const current = await this.groupCategory(userId, groupId, String(existing.id));

        if (current.baseCategory !== input.baseCategory || current.archived)
          throw new ApiError(409, '같은 이름의 카테고리가 있어요. 기존 카테고리를 확인하세요.');

        return current;
      }

      if ((await this.groupCategories(userId, groupId)).length >= 40)
        throw new ApiError(400, '가계부 카테고리는 보관한 것을 포함해 40개까지 만들 수 있어요.');

      const id = randomUUID();
      await this.db
        .prepare('INSERT INTO group_categories VALUES(?,?,?,?,?,0,1)')
        .run(id, groupId, input.name, key, input.baseCategory);

      return { id, ...input, archived: false, revision: 1 };
    });
  }

  async updateGroupCategory(
    userId: string,
    groupId: string,
    id: string,
    raw: unknown,
  ): Promise<GroupCategory> {
    await this.member(userId, groupId);
    const input = groupCategoryUpdateSchema.parse(raw);

    return this.atomic(async () => {
      const current = await this.groupCategory(userId, groupId, id);
      if (
        current.revision === input.revision + 1 &&
        current.name === input.name &&
        current.archived === input.archived
      )
        return current;
      if (current.revision !== input.revision)
        throw new ApiError(409, '카테고리가 다른 기기에서 변경되었습니다. 새로고침하세요.');
      const key = input.name.toLocaleLowerCase('ko-KR');

      if (
        await this.db
          .prepare('SELECT id FROM group_categories WHERE group_id=? AND name_key=? AND id<>?')
          .get(groupId, key, id)
      )
        throw new ApiError(409, '같은 이름의 카테고리가 있어요.');

      await this.db
        .prepare(
          'UPDATE group_categories SET name=?,name_key=?,archived=?,revision=revision+1 WHERE id=? AND group_id=?',
        )
        .run(input.name, key, Number(input.archived), id, groupId);
      return {
        ...current,
        name: input.name,
        archived: input.archived,
        revision: current.revision + 1,
      };
    });
  }

  invite(userId: string, groupId: string) {
    return this.atomic(async () => {
      await this.member(userId, groupId);
      const token = randomBytes(24).toString('base64url');
      await this.db
        .prepare('INSERT INTO invites(token_hash,group_id,created_by,expires) VALUES(?,?,?,?)')
        .run(hash(token), groupId, userId, Date.now() + 86400_000);
      return { token, expiresInHours: 24 };
    });
  }

  join(userId: string, token: string) {
    return this.atomic(async () => {
      const invite = await this.db
        .prepare('SELECT * FROM invites WHERE token_hash=? AND used=0 AND expires>?')
        .get(hash(token), Date.now());
      if (!invite) throw new ApiError(400, '만료되었거나 사용한 초대입니다.');
      // Leaving a group invalidates all outstanding invites created by that member.
      await this.member(String(invite.created_by), String(invite.group_id));
      await this.db
        .prepare('INSERT INTO members VALUES(?,?) ON CONFLICT DO NOTHING')
        .run(String(invite.group_id), userId);
      await this.db.prepare('UPDATE invites SET used=1 WHERE token_hash=?').run(hash(token));
      return { groupId: String(invite.group_id) };
    });
  }

  revokeInvite(userId: string, groupId: string, token: string) {
    return this.atomic(async () => {
      await this.member(userId, groupId);
      const result = await this.db
        .prepare('UPDATE invites SET used=1 WHERE token_hash=? AND group_id=? AND created_by=?')
        .run(hash(token), groupId, userId);
      if (!result.changes) throw new ApiError(404, '초대 코드를 찾을 수 없습니다.');
      return { ok: true };
    });
  }

  async leave(userId: string, groupId: string) {
    await this.atomic(async () => {
      const membership = await this.db
        .prepare(
          'SELECT g.owner_id AS "ownerId" FROM groups g JOIN members m ON g.id=m.group_id WHERE m.user_id=? AND g.id=?',
        )
        .get(userId, groupId);
      if (!membership) throw new ApiError(404, '가계부를 찾을 수 없습니다.');
      if (membership.ownerId === userId)
        throw new ApiError(409, '가계부 소유자는 탈퇴할 수 없습니다.');

      await this.db
        .prepare('DELETE FROM members WHERE user_id=? AND group_id=?')
        .run(userId, groupId);
      await this.db
        .prepare('UPDATE invites SET used=1 WHERE created_by=? AND group_id=?')
        .run(userId, groupId);
      await this.db
        .prepare('DELETE FROM dashboards WHERE user_id=? AND group_id=?')
        .run(userId, groupId);
      await clearDepartedMemberReferences(this.db, userId, { type: 'group', groupId });
    });
  }

  async transactions(userId: string, groupId: string): Promise<Transaction[]> {
    await this.member(userId, groupId);
    const suggestions = new Map<string, Transaction['patternSuggestion']>();
    const rows = await this.db
      .prepare('SELECT * FROM transactions WHERE group_id=? ORDER BY created_at DESC')
      .all(groupId);
    const transactions: Transaction[] = [];

    for (const row of rows)
      transactions.push(
        await this.withPatternSuggestion(await this.decode(row), userId, suggestions),
      );
    return transactions;
  }

  private async withPatternSuggestion(
    transaction: Transaction,
    userId: string,
    suggestions: Map<string, Transaction['patternSuggestion']>,
  ): Promise<Transaction> {
    // Only an optional hint for the owner's unresolved 'other' purchase. Never change ledger facts.
    if (
      transaction.ownerId !== userId ||
      transaction.category !== '기타' ||
      transaction.classification !== 'suggested' ||
      transaction.kind !== 'purchase' ||
      !transaction.time
    )
      return transaction;

    const amountBand = Math.floor(transaction.amount / 10000),
      hourBand = Math.floor(Number(transaction.time.slice(0, 2)) / 4);

    const key = `${amountBand}:${hourBand}`;
    if (!suggestions.has(key))
      suggestions.set(key, await this.patternSuggestion(transaction.groupId, amountBand, hourBand));

    const patternSuggestion = suggestions.get(key);
    return patternSuggestion ? { ...transaction, patternSuggestion } : transaction;
  }

  private async patternSuggestion(
    groupId: string,
    amountBand: number,
    hourBand: number,
  ): Promise<Transaction['patternSuggestion']> {
    const statements = {
      sqlite: this.db.prepare(
        `SELECT p.user_id, json_extract(p.bucket,'$.category') AS category, COUNT(*) AS n
      FROM pattern_contributions p JOIN consents c ON c.user_id=p.user_id AND c.enabled=1
      WHERE json_extract(p.bucket,'$.amountBand')=? AND json_extract(p.bucket,'$.hourBand')=?
      AND NOT EXISTS(SELECT 1 FROM members m WHERE m.group_id=? AND m.user_id=p.user_id)
      GROUP BY p.user_id,category`,
      ),
      postgres: this.db.prepare(
        `SELECT p.user_id, p.bucket::jsonb->>'category' AS category, COUNT(*) AS n
      FROM pattern_contributions p JOIN consents c ON c.user_id=p.user_id AND c.enabled=1
      WHERE (p.bucket::jsonb->'amountBand')::bigint=? AND (p.bucket::jsonb->'hourBand')::bigint=?
      AND NOT EXISTS(SELECT 1 FROM members m WHERE m.group_id=? AND m.user_id=p.user_id)
      GROUP BY p.user_id,category`,
      ),
    };
    const rows = await statements[this.db.dialect].all(amountBand, hourBand, groupId);

    const donors = new Map<
      string,
      { category: Transaction['category']; n: number; tie: boolean }
    >();

    for (const row of rows) {
      const parsed = categorySchema.safeParse(row.category);
      if (!parsed.success) continue;

      const id = String(row.user_id),
        n = Number(row.n),
        previous = donors.get(id);

      if (!previous || n > previous.n) donors.set(id, { category: parsed.data, n, tie: false });
      else if (n === previous.n) previous.tie = true;
    }

    const votes = new Map<Transaction['category'], number>();
    let total = 0;

    for (const donor of donors.values()) {
      if (donor.tie) continue;
      total++;
      votes.set(donor.category, (votes.get(donor.category) ?? 0) + 1);
    }

    const winner = [...votes].sort((a, b) => b[1] - a[1])[0];
    // Suppress small cohorts; one dominant-category vote per independent account.
    // This is a conservative beta heuristic, not a formal anonymity guarantee.
    if (!winner || winner[0] === '기타' || winner[1] < 10 || winner[1] / total < 0.8)
      return undefined;
    return { category: winner[0] };
  }

  private async decode(row: Record<string, unknown>): Promise<Transaction> {
    const t = {
      ...JSON.parse(String(row.payload)),
      id: String(row.id),
      ownerId: String(row.owner_id),
      groupId: String(row.group_id),
      revision: Number(row.revision),
      createdAt: String(row.created_at),
    } as Transaction;

    if (t.refundOf) {
      const original = await this.db
        .prepare('SELECT payload FROM transactions WHERE id=? AND owner_id=? AND group_id=?')
        .get(t.refundOf, t.ownerId, t.groupId);

      if (original) {
        const purchase = JSON.parse(String(original.payload));
        t.payerId = purchase.payerId ?? null;
        t.consumerId = purchase.consumerId ?? null;
        t.category = purchase.category;
        t.groupCategoryId = purchase.groupCategoryId ?? null;
      }
    }

    return t;
  }

  private async replay(userId: string, groupId: string, t: TransactionInput) {
    const originals = await this.db
      .prepare(
        'SELECT * FROM transactions WHERE owner_id=? AND (client_id=? OR (group_id=? AND source_key IS NOT NULL AND source_key=?))',
      )
      .all(userId, t.clientId, groupId, t.sourceKey);
    const aliases = await this.db
      .prepare(
        'SELECT * FROM transaction_aliases WHERE owner_id=? AND (client_id=? OR (group_id=? AND source_key IS NOT NULL AND source_key=?))',
      )
      .all(userId, t.clientId, groupId, t.sourceKey);
    if (!originals.length && !aliases.length) return null;
    if ([...originals, ...aliases].some(row => row.group_id !== groupId))
      throw new ApiError(409, '이미 다른 가계부에 등록된 요청입니다.');
    const ids = new Set([
      ...originals.map(row => String(row.id)),
      ...aliases.map(row => String(row.transaction_id)),
    ]);
    if (ids.size !== 1) throw new ApiError(409, '요청 ID와 원본 ID가 서로 다른 거래를 가리킵니다.');
    const fingerprint = hash(immutableInput(t));

    const decodedOriginals: Transaction[] = [];
    for (const row of originals) decodedOriginals.push(await this.decode(row));

    if (
      decodedOriginals.some(original => immutableInput(original) !== immutableInput(t)) ||
      aliases.some(row => row.fingerprint !== fingerprint)
    )
      throw new ApiError(409, '이미 등록된 요청과 거래 내용이 달라요. 원본을 확인하세요.');

    const row = await this.db
      .prepare('SELECT * FROM transactions WHERE id=? AND owner_id=? AND group_id=?')
      .get([...ids][0]!, userId, groupId);
    if (!row) throw new ApiError(409, '연결된 거래를 찾을 수 없습니다.');
    return this.decode(row);
  }

  async import(
    userId: string,
    groupId: string,
    inputs: unknown[],
    rawResolutions: unknown = [],
  ): Promise<{ transaction: Transaction; duplicate: boolean }[]> {
    await this.member(userId, groupId);
    const parsed = inputs.map(x => transactionInputSchema.parse(x));
    if (new Set(parsed.map(t => t.clientId)).size !== parsed.length)
      throw new ApiError(400, '한 번에 같은 요청 ID를 두 번 보낼 수 없습니다.');
    const resolutions = duplicateResolutionsSchema.parse(rawResolutions);

    if (
      new Set(resolutions.map(r => r.clientId)).size !== resolutions.length ||
      resolutions.some(r => !parsed.some(t => t.clientId === r.clientId))
    )
      throw new ApiError(400, '중복 확인 대상이 올바르지 않습니다.');

    return this.atomic(async () => {
      const ownRules = (await this.rules(userId, groupId))
        .filter(r => r.ownerId === userId)
        .map(r => r.rule);
      const rules: ClassificationRule[] = [];

      for (const rule of ownRules)
        if (
          !rule.groupCategoryId ||
          !(await this.groupCategory(userId, groupId, rule.groupCategoryId)).archived
        )
          rules.push(rule);

      for (const t of parsed)
        for (const person of [t.payerId, t.consumerId])
          if (person) await this.member(person, groupId);

      for (const t of parsed)
        if (t.groupCategoryId) await this.groupCategory(userId, groupId, t.groupCategoryId);

      const existing = (await this.transactions(userId, groupId)).filter(t => t.ownerId === userId);
      const reviews: DuplicateReview[] = [];

      const candidate = (
        t: TransactionInput,
        target: DuplicateReview['candidates'][number]['target'],
      ) => ({
        target,
        transaction: {
          merchant: t.merchant,
          issuer: t.issuer,
          amount: t.amount,
          currency: t.currency,
          date: t.date,
          time: t.time,
          kind: t.kind,
          source: t.source,
        },
      });

      for (const [index, t] of parsed.entries()) {
        const replay = await this.replay(userId, groupId, t);
        if (replay) continue;
        const sameSource = t.sourceKey
          ? parsed.slice(0, index).find(row => row.sourceKey === t.sourceKey)
          : undefined;

        if (sameSource) {
          if (immutableInput(sameSource) !== immutableInput(t))
            throw new ApiError(409, '같은 원본 ID의 내용이 다릅니다.');
          continue;
        }

        const candidates = [
          ...existing
            .filter(row => possibleDuplicate(t, row))
            .map(row => candidate(row, { type: 'existing', id: row.id })),
          ...parsed
            .slice(0, index)
            .filter(row => possibleDuplicate(t, row))
            .map(row => candidate(row, { type: 'incoming', id: row.clientId })),
        ];
        const decision = resolutions.find(r => r.clientId === t.clientId);

        if (
          decision?.action === 'same' &&
          !candidates.some(
            c => c.target.type === decision.target.type && c.target.id === decision.target.id,
          )
        )
          throw new ApiError(400, '같은 거래로 연결할 수 없는 대상입니다.');

        if (candidates.length && !decision) reviews.push({ clientId: t.clientId, candidates });
      }

      if (reviews.length) throw new DuplicateReviewError(reviews);
      const results: { transaction: Transaction; duplicate: boolean }[] = [];

      for (const t of parsed) {
        const replay = await this.replay(userId, groupId, t);

        if (replay) {
          results.push({ transaction: replay, duplicate: true });
          continue;
        }

        const decision = resolutions.find(r => r.clientId === t.clientId);

        if (decision?.action === 'same') {
          const target =
            decision.target.type === 'existing'
              ? existing.find(row => row.id === decision.target.id)
              : results[parsed.findIndex(row => row.clientId === decision.target.id)]?.transaction;
          if (!target) throw new ApiError(400, '연결할 거래를 찾을 수 없습니다.');
          await this.db
            .prepare('INSERT INTO transaction_aliases VALUES(?,?,?,?,?,?)')
            .run(userId, t.clientId, groupId, t.sourceKey, target.id, hash(immutableInput(t)));

          results.push({ transaction: target, duplicate: true });
          continue;
        }

        if (t.refundOf) {
          const original = await this.db
            .prepare('SELECT * FROM transactions WHERE id=? AND group_id=? AND owner_id=?')
            .get(t.refundOf, groupId, userId);
          if (!original || t.kind !== 'refund')
            throw new ApiError(400, '원 결제 연결을 확인하세요.');
          const purchase = await this.decode(original);

          const refunded = (
            await this.db
              .prepare('SELECT payload FROM transactions WHERE group_id=? AND owner_id=?')
              .all(groupId, userId)
          )
            .map(r => JSON.parse(String(r.payload)))
            .filter(r => r.refundOf === t.refundOf)
            .reduce((sum, r) => sum + r.amount, 0);

          if (purchase.kind !== 'purchase' || t.amount + refunded > purchase.amount)
            throw new ApiError(400, '환불액이 원 결제액을 초과합니다.');

          t.payerId = purchase.payerId ?? null;
          t.consumerId = purchase.consumerId ?? null;
          t.category = purchase.category;
          t.groupCategoryId = purchase.groupCategoryId ?? null;
        }

        if (t.groupCategoryId)
          t.category = (
            await this.groupCategory(userId, groupId, t.groupCategoryId, !!t.refundOf)
          ).baseCategory;
        const rule =
          t.classification === 'confirmed' || t.refundOf || t.groupCategoryId
            ? null
            : matchRuleTarget(t, rules);
        const payload = {
          ...t,
          ...(rule ? { ...rule, classification: 'confirmed' as const } : {}),
        };

        const id = randomUUID();
        const createdAt = new Date().toISOString();

        await this.db
          .prepare('INSERT INTO transactions VALUES(?,?,?,?,?,?,?,?)')
          .run(id, groupId, userId, t.clientId, t.sourceKey, 1, JSON.stringify(payload), createdAt);
        const transaction = { ...payload, id, ownerId: userId, groupId, revision: 1, createdAt };
        await this.refreshContribution(transaction);
        results.push({ transaction, duplicate: false });
      }

      return results;
    });
  }

  async confirm(
    userId: string,
    groupId: string,
    id: string,
    revision: number,
    category: Transaction['category'],
    people: Pick<TransactionInput, 'payerId' | 'consumerId' | 'groupCategoryId'> = {},
  ) {
    await this.member(userId, groupId);

    return this.atomic(async () => {
      await this.member(userId, groupId);
      const row = await this.db
        .prepare('SELECT * FROM transactions WHERE id=? AND group_id=? AND owner_id=?')
        .get(id, groupId, userId);
      if (!row) throw new ApiError(404, '거래를 찾을 수 없습니다.');
      if (row.revision !== revision)
        throw new ApiError(409, '다른 기기에서 변경되었습니다. 새로고침하세요.');

      for (const person of [people.payerId, people.consumerId])
        if (person) await this.member(person, groupId);

      if (people.groupCategoryId) await this.groupCategory(userId, groupId, people.groupCategoryId);
      const existing = await this.decode(row);

      if (
        existing.refundOf &&
        (['payerId', 'consumerId'] as const).some(
          key => people[key] !== undefined && people[key] !== existing[key],
        )
      )
        throw new ApiError(409, '연결된 환불은 원 결제의 사람 정보를 따릅니다. 새로고침하세요.');

      let categoryId =
        people.groupCategoryId !== undefined
          ? people.groupCategoryId
          : category === existing.category
            ? existing.groupCategoryId
            : undefined;

      if (existing.refundOf) {
        category = existing.category;
        categoryId = existing.groupCategoryId;
      }

      if (categoryId)
        category = (
          await this.groupCategory(
            userId,
            groupId,
            categoryId,
            categoryId === existing.groupCategoryId,
          )
        ).baseCategory;

      const t = { ...existing, ...people, groupCategoryId: categoryId ?? null };
      t.category = category;
      t.classification = 'confirmed';
      t.revision++;

      const payload = transactionInputSchema.parse(
        Object.fromEntries(
          Object.keys(transactionInputSchema.shape).map(key => [key, t[key as keyof Transaction]]),
        ),
      );
      await this.db
        .prepare('UPDATE transactions SET payload=?,revision=? WHERE id=?')
        .run(JSON.stringify(payload), t.revision, id);

      await this.refreshContribution(t);
      return t;
    });
  }

  async updatePeople(
    userId: string,
    groupId: string,
    id: string,
    revision: number,
    people: Pick<TransactionInput, 'payerId' | 'consumerId'>,
  ) {
    await this.member(userId, groupId);
    const checked = transactionInputSchema.pick({ payerId: true, consumerId: true }).parse(people);

    return this.atomic(async () => {
      await this.member(userId, groupId);
      const row = await this.db
        .prepare('SELECT * FROM transactions WHERE id=? AND group_id=? AND owner_id=?')
        .get(id, groupId, userId);
      if (!row) throw new ApiError(404, '거래를 찾을 수 없습니다.');
      if (row.revision !== revision)
        throw new ApiError(409, '다른 기기에서 변경되었습니다. 새로고침하세요.');

      for (const person of [checked.payerId, checked.consumerId])
        if (person) await this.member(person, groupId);

      const existing = await this.decode(row);
      if (existing.refundOf)
        throw new ApiError(400, '연결된 환불의 사람 정보는 원 결제에서 수정하세요.');

      const t = { ...existing, ...checked, revision: revision + 1 };
      const payload = transactionInputSchema.parse(
        Object.fromEntries(
          Object.keys(transactionInputSchema.shape).map(key => [key, t[key as keyof Transaction]]),
        ),
      );
      await this.db
        .prepare('UPDATE transactions SET payload=?,revision=? WHERE id=?')
        .run(JSON.stringify(payload), t.revision, id);
      return t;
    });
  }

  async rules(userId: string, groupId: string) {
    await this.member(userId, groupId);

    return (await this.db.prepare('SELECT * FROM rules WHERE group_id=?').all(groupId)).map(r => ({
      id: String(r.id),
      ownerId: String(r.owner_id),
      rule: JSON.parse(String(r.payload)) as ClassificationRule,
    }));
  }

  addRule(userId: string, groupId: string, raw: unknown) {
    const rule = ruleSchema.parse(raw);
    const id = randomUUID();

    return this.atomic(async () => {
      await this.member(userId, groupId);
      if (rule.groupCategoryId)
        rule.category = (
          await this.groupCategory(userId, groupId, rule.groupCategoryId, false)
        ).baseCategory;
      await this.db
        .prepare('INSERT INTO rules VALUES(?,?,?,?)')
        .run(id, groupId, userId, JSON.stringify(rule));
      return { id, rule, ownerId: userId };
    });
  }

  deleteRule(userId: string, groupId: string, ruleId: string): Promise<void> {
    return this.atomic(async () => {
      await this.member(userId, groupId);
      const result = await this.db
        .prepare('DELETE FROM rules WHERE id=? AND owner_id=? AND group_id=?')
        .run(ruleId, userId, groupId);
      if (!result.changes) throw new ApiError(404, '규칙을 찾을 수 없습니다.');
    });
  }

  async saveDashboard(userId: string, groupId: string, id: string, revision: number, raw: unknown) {
    await this.member(userId, groupId);
    const document = dashboardSchema.parse(raw);

    return this.atomic(async () => {
      const existing = await this.db.prepare('SELECT * FROM dashboards WHERE id=?').get(id);
      await this.member(userId, groupId);

      if (existing && (existing.user_id !== userId || existing.group_id !== groupId))
        throw new ApiError(404, '화면을 찾을 수 없습니다.');

      // A lost response may replay the same payload at the previous revision.
      // Check ownership first; different edits must still conflict.
      if (
        existing &&
        Number(existing.revision) === revision + 1 &&
        existing.payload === JSON.stringify(document)
      )
        return { id, revision: Number(existing.revision), document };

      if ((existing ? Number(existing.revision) : 0) !== revision)
        throw new ApiError(409, '화면이 다른 기기에서 변경되었습니다.');

      // After the revision check: a stale copy naming a departed member must reach the conflict flow, not a 404.
      for (const widget of document.widgets)
        for (const person of [widget.query.ownerId, widget.query.payerId, widget.query.consumerId])
          if (person) await this.member(person, groupId);

      for (const widget of document.widgets)
        if (widget.query.groupCategoryId)
          await this.groupCategory(userId, groupId, widget.query.groupCategoryId);

      await this.db
        .prepare(
          'INSERT INTO dashboards VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,payload=excluded.payload',
        )
        .run(id, userId, groupId, revision + 1, JSON.stringify(document));
      return { id, revision: revision + 1, document };
    });
  }

  async dashboards(userId: string, groupId: string) {
    await this.member(userId, groupId);
    return (
      await this.db
        .prepare('SELECT * FROM dashboards WHERE user_id=? AND group_id=?')
        .all(userId, groupId)
    ).map(r => ({
      id: String(r.id),
      revision: Number(r.revision),
      document: JSON.parse(String(r.payload)),
    }));
  }

  async consent(userId: string): Promise<ConsentState> {
    const r = await this.db.prepare('SELECT * FROM consents WHERE user_id=?').get(userId);
    return {
      enabled: r?.enabled === 1,
      version: 'patterns-v1',
      updatedAt: r ? String(r.updated_at) : null,
    };
  }

  /** Every account's consent, including accounts that never set one. */
  async consentsByAccount(): Promise<Map<string, ConsentState>> {
    const rows = await this.db
      .prepare(
        'SELECT u.id,c.enabled,c.updated_at AS "updatedAt" FROM users u LEFT JOIN consents c ON c.user_id=u.id',
      )
      .all();
    return new Map(
      rows.map(row => [
        String(row.id),
        {
          enabled: row.enabled === 1,
          version: 'patterns-v1',
          updatedAt: row.updatedAt === null ? null : String(row.updatedAt),
        },
      ]),
    );
  }

  setConsent(userId: string, enabled: boolean) {
    return this.atomic(async () => {
      const now = new Date().toISOString();
      const wasEnabled = (await this.consent(userId)).enabled;
      await this.db
        .prepare(
          'INSERT INTO consents VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled,version=excluded.version,updated_at=excluded.updated_at',
        )
        .run(userId, Number(enabled), 'patterns-v1', now);
      await this.db
        .prepare('INSERT INTO consent_events VALUES(?,?,?,?,?)')
        .run(randomUUID(), userId, Number(enabled), 'patterns-v1', now);
      if (!enabled)
        await this.db.prepare('DELETE FROM pattern_contributions WHERE user_id=?').run(userId);
      if (!enabled && wasEnabled)
        await queuePrivacyLogEntry(this.db, { type: 'consentWithdrawal', userId, at: now });
      // Consent applies prospectively; no silent backfill of historical transactions.
      return this.consent(userId);
    });
  }

  private async refreshContribution(t: Transaction) {
    await this.db.prepare('DELETE FROM pattern_contributions WHERE transaction_id=?').run(t.id);
    if (
      !(await this.consent(t.ownerId)).enabled ||
      t.classification !== 'confirmed' ||
      t.kind !== 'purchase'
    )
      return;

    // Reversible staging is deliberately NOT described as anonymous. No merchant or exact timestamp.
    const bucket = JSON.stringify({
      category: t.category,
      amountBand: Math.floor(t.amount / 10000),
      hourBand: t.time ? Math.floor(Number(t.time.slice(0, 2)) / 4) : null,
    });

    await this.db
      .prepare('INSERT INTO pattern_contributions VALUES(?,?,?)')
      .run(t.id, t.ownerId, bucket);
  }

  close(): Promise<void> {
    return this.db.close();
  }
}
