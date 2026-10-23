import { randomBytes, randomUUID } from 'node:crypto';
import { deleteAccount, signUp } from './staging-api';
import { stagingSettings } from './staging-run';

// A throwaway synthetic account, created and deleted, so the server writes a privacy-log entry for upload.
const settings = stagingSettings(process.env);

const account = {
  name: '스테이징 탈퇴 점검',
  email: `staging-deletion-${randomUUID()}@example.com`,
  password: randomBytes(18).toString('base64url'),
};

const session = await signUp(settings.origin, account);

await deleteAccount(session, account.password);

console.log(JSON.stringify({ deletedUserId: session.userId }));
