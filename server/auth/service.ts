import { randomBytes, randomUUID } from 'node:crypto';
import { type Store } from '../store';
import { insertCategoryConsent } from '../account/category-consents';
import type { categoryConsentVersion } from '../../domain/jev-category';
import { ApiError } from '../api-errors';
import { passwordHash, passwordMatches } from '../account/passwords';
import {
  findAccountByEmail,
  insertAccount,
  isEmailRegistered,
  replacePasswordHash,
  storedPasswordHash,
} from './credentials';
import { insertOwnedLedger } from '../groups/service';
import {
  hasLiveSession,
  issueSession,
  revokeSession,
  revokeUserSessions,
  type IssuedSession,
} from './sessions';

export type Registration = {
  email: string;
  name: string;
  password: string;
  categoryConsent?: typeof categoryConsentVersion;
};

const defaultLedgerName = '나의 가계부';

type Credentials = { email: string; password: string };

type PasswordChange = { currentPassword: string; newPassword: string };

type SignedIn = { user: { id: string; name: string }; session: IssuedSession };

export type AuthService = Awaited<ReturnType<typeof createAuthService>>;

export async function createAuthService(store: Store) {
  // Absent accounts still pay for one hash comparison so login timing does not reveal them.
  const absentAccountHash = await passwordHash(randomBytes(32).toString('hex'));

  async function register(input: Registration): Promise<SignedIn> {
    const hashedPassword = await passwordHash(input.password);
    const userId = randomUUID();
    const session = await store.atomic(async () => {
      if (await isEmailRegistered(store.db, input.email))
        throw new ApiError(409, '이 이메일로 가입할 수 없습니다.');
      await insertAccount(store.db, {
        id: userId,
        email: input.email,
        name: input.name,
        passwordHash: hashedPassword,
      });
      await insertOwnedLedger(store, userId, defaultLedgerName);
      if (input.categoryConsent) await insertCategoryConsent(store.db, userId);
      return issueSession(store.db, userId);
    });
    return { user: { id: userId, name: input.name }, session };
  }

  async function login(input: Credentials): Promise<SignedIn> {
    const account = await findAccountByEmail(store.db, input.email);
    const valid = await passwordMatches(input.password, account?.passwordHash ?? absentAccountHash);

    if (!account || !valid) throw new ApiError(401, '이메일 또는 비밀번호를 확인하세요.');

    return store.atomic(async () => {
      // Hashing yields: a concurrent password change must invalidate this attempt.
      if ((await storedPasswordHash(store.db, account.id)) !== account.passwordHash)
        throw new ApiError(401, '이메일 또는 비밀번호를 확인하세요.');

      return {
        user: { id: account.id, name: account.name },
        session: await issueSession(store.db, account.id),
      };
    });
  }

  async function changePassword(
    userId: string,
    tokenHash: string,
    change: PasswordChange,
  ): Promise<IssuedSession> {
    const currentHash = await storedPasswordHash(store.db, userId);

    if (!currentHash || !(await passwordMatches(change.currentPassword, currentHash)))
      throw new ApiError(400, '현재 비밀번호를 확인하세요.');

    if (change.currentPassword === change.newPassword)
      throw new ApiError(400, '기존과 다른 새 비밀번호를 입력하세요.');
    const nextHash = await passwordHash(change.newPassword);

    return store.atomic(async () => {
      // Hashing yields to concurrent logout/password changes. Re-authorize here.
      if (!(await hasLiveSession(store.db, { tokenHash, userId })))
        throw new ApiError(401, '로그인이 만료되었습니다. 다시 로그인하세요.');

      if (!(await replacePasswordHash(store.db, userId, currentHash, nextHash)))
        throw new ApiError(409, '비밀번호가 다른 기기에서 변경되었습니다. 다시 로그인하세요.');

      await revokeUserSessions(store.db, userId);
      return issueSession(store.db, userId);
    });
  }

  async function logout(tokenHash: string): Promise<void> {
    await revokeSession(store.db, tokenHash);
  }

  return { register, login, changePassword, logout };
}
