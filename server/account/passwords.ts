import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';
import { passwordMaxLength, passwordMinLength } from '../../domain/auth-fields';

const scrypt = promisify(scryptCallback);

export const passwordInput = z.string().min(passwordMinLength).max(passwordMaxLength);

export async function passwordHash(password: string) {
  const salt = randomBytes(16).toString('hex');
  const key = (await scrypt(password, salt, 64)) as Buffer;
  return `${salt}:${key.toString('hex')}`;
}

export async function passwordMatches(password: string, stored: string) {
  const [salt, expected] = stored.split(':');
  const actual = (await scrypt(password, salt, 64)) as Buffer;
  return timingSafeEqual(actual, Buffer.from(expected, 'hex'));
}
