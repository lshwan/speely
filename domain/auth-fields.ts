import { z } from 'zod';
import { accountNameSchema } from './contracts';

export const passwordMinLength = 12;

export const passwordMaxLength = 128;

export const emailMaxLength = 254;

export type AuthMode = 'sign-in' | 'sign-up';

/** The sign-in and sign-up fields in the order the form shows them, so the first error is the first field. */
const authFieldNames = ['name', 'email', 'password', 'categoryConsent'] as const;

export type AuthFieldName = (typeof authFieldNames)[number];

export type AuthFieldErrors = Readonly<Partial<Record<AuthFieldName, string>>>;

export type AuthFieldInput = Readonly<{
  name: string;
  email: string;
  password: string;
  categoryConsent: boolean;
}>;

const emailSchema = z.email().max(emailMaxLength);

export function emailFieldError(email: string): string | undefined {
  if (email === '') return '이메일을 입력하세요.';
  if (!emailSchema.safeParse(email).success) return '이메일 주소 형식을 확인하세요.';
  return undefined;
}

export function passwordFieldError(password: string): string | undefined {
  if (password === '') return '비밀번호를 입력하세요.';
  if (password.length < passwordMinLength) return `비밀번호는 ${passwordMinLength}자 이상이에요.`;
  return undefined;
}

function signUpErrors(input: AuthFieldInput): AuthFieldErrors {
  return {
    name: accountNameSchema.safeParse(input.name).success ? undefined : '이름을 입력하세요.',
    categoryConsent: input.categoryConsent ? undefined : '동의해야 가입할 수 있어요.',
  };
}

/** The Korean message for each field the form must not send as typed; the form sends only when none has one. */
export function authFieldErrors(mode: AuthMode, input: AuthFieldInput): AuthFieldErrors {
  const credentials = {
    email: emailFieldError(input.email),
    password: passwordFieldError(input.password),
  };
  return mode === 'sign-up' ? { ...signUpErrors(input), ...credentials } : credentials;
}

export function firstInvalidAuthField(errors: AuthFieldErrors): AuthFieldName | undefined {
  return authFieldNames.find(field => errors[field] !== undefined);
}
