import { type Store } from '../store';
import { ApiError } from '../api-errors';
import { recordDeviceErasureCompletion } from './deletion-receipts';
import { accountDeletionImpact } from './account-deletion-impact';
import { clearDepartedMemberReferences } from '../groups/service';
import { queuePrivacyLogEntry } from '../backup/privacy-log';

// Internal operation: callers must authenticate and recheck credentials before
// invoking this synchronous transaction. Never accept userId from request input.
// Shared groups require an explicit successor selected by the departing owner.
export function deleteAccount(
  store: Store,
  userId: string,
  successors: Record<string, string> = {},
  reauthorize: () => void = () => {},
  recordCompletion: () => void = () => {},
) {
  return store.atomic(() => {
    reauthorize();
    const impact = accountDeletionImpact(store, userId);
    if (impact.otherAuthorsLinkedRefunds)
      throw new ApiError(409, '다른 작성자의 연결 환불을 먼저 확인해야 합니다.');
    const groups = store.db.prepare('SELECT id FROM groups WHERE owner_id=?').all(userId);
    const empty: string[] = [];
    const transferred: Record<string, string> = {};

    for (const group of groups) {
      const id = String(group.id);
      const remaining = store.db
        .prepare('SELECT user_id FROM members WHERE group_id=? AND user_id<>?')
        .all(id, userId);

      if (remaining.length) {
        const successor = successors[id];
        if (!successor || !remaining.some(m => m.user_id === successor))
          throw new ApiError(409, '공유 가계부를 이어 관리할 참여자를 선택하세요.');
        store.db.prepare('UPDATE groups SET owner_id=? WHERE id=?').run(successor, id);
        transferred[id] = successor;
      } else {
        // A former member can still own records. Never cascade-delete those records.
        const foreign = store.db
          .prepare(
            'SELECT 1 FROM transactions WHERE group_id=? AND owner_id<>? UNION ALL SELECT 1 FROM dashboards WHERE group_id=? AND user_id<>? UNION ALL SELECT 1 FROM rules WHERE group_id=? AND owner_id<>? LIMIT 1',
          )
          .get(id, userId, id, userId, id, userId);
        if (foreign)
          throw new ApiError(
            409,
            '다른 작성자의 자료가 남은 가계부에 참여자를 초대하고 관리자를 지정하세요.',
          );
        empty.push(id);
      }
    }

    clearDepartedMemberReferences(store.db, userId, { type: 'everyGroup' });

    for (const [table, column] of [
      ['pattern_contributions', 'user_id'],
      ['transaction_aliases', 'owner_id'],
      ['transactions', 'owner_id'],
      ['rules', 'owner_id'],
      ['dashboards', 'user_id'],
      ['consent_events', 'user_id'],
      ['consents', 'user_id'],
      ['sessions', 'user_id'],
      ['invites', 'created_by'],
      ['members', 'user_id'],
    ])
      store.db.prepare(`DELETE FROM ${table} WHERE ${column}=?`).run(userId);

    for (const id of empty) {
      store.db.prepare('DELETE FROM invites WHERE group_id=?').run(id);
      store.db.prepare('DELETE FROM group_categories WHERE group_id=?').run(id);
      store.db.prepare('DELETE FROM groups WHERE id=?').run(id);
    }

    // Reserved, non-account key preserves daily global budget without an account link.
    store.db
      .prepare(
        `INSERT INTO ai_usage(user_id,day,requests) SELECT 'deleted-accounts',day,requests FROM ai_usage WHERE user_id=?
    ON CONFLICT(user_id,day) DO UPDATE SET requests=ai_usage.requests+excluded.requests`,
      )
      .run(userId);

    store.db.prepare('DELETE FROM ai_usage WHERE user_id=?').run(userId);

    recordDeviceErasureCompletion(store, userId);

    store.db
      .prepare(
        "INSERT INTO category_usage(user_id,day,requests) SELECT 'deleted-accounts',day,requests FROM category_usage WHERE user_id=? ON CONFLICT(user_id,day) DO UPDATE SET requests=category_usage.requests+excluded.requests",
      )
      .run(userId);
    store.db.prepare('DELETE FROM category_usage WHERE user_id=?').run(userId);

    queuePrivacyLogEntry(store.db, {
      type: 'accountDeletion',
      userId,
      at: new Date().toISOString(),
      successors: transferred,
    });
    store.db.prepare('DELETE FROM users WHERE id=?').run(userId);
    recordCompletion();
    return { deletedTransactions: impact.ownedTransactions };
  });
}
