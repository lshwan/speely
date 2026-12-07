import { describe, expect, it } from 'vitest';
import { authFieldErrors, firstInvalidAuthField } from '../../domain/auth-fields';

const validSignUp = {
  name: '시험 이름',
  email: 'auth-fields@example.test',
  password: 'test-password-123!',
  categoryConsent: true,
};

describe('authFieldErrors', () => {
  it('lets a complete sign-up and sign-in through', () => {
    expect(firstInvalidAuthField(authFieldErrors('sign-up', validSignUp))).toBeUndefined();
    expect(firstInvalidAuthField(authFieldErrors('sign-in', validSignUp))).toBeUndefined();
  });

  it('names each empty sign-up field in Korean, in the order the form shows them', () => {
    const errors = authFieldErrors('sign-up', {
      name: '   ',
      email: '',
      password: '',
      categoryConsent: false,
    });
    expect(errors).toEqual({
      name: '이름을 입력하세요.',
      email: '이메일을 입력하세요.',
      password: '비밀번호를 입력하세요.',
      categoryConsent: '동의해야 가입할 수 있어요.',
    });
    expect(firstInvalidAuthField(errors)).toBe('name');
  });

  it('checks only email and password on sign-in', () => {
    const errors = authFieldErrors('sign-in', {
      name: '',
      email: 'not-an-email',
      password: 'short',
      categoryConsent: false,
    });
    expect(errors).toEqual({
      email: '이메일 주소 형식을 확인하세요.',
      password: '비밀번호는 12자 이상이에요.',
    });
    expect(firstInvalidAuthField(errors)).toBe('email');
  });

  it('accepts a password of exactly twelve characters', () => {
    const errors = authFieldErrors('sign-in', { ...validSignUp, password: 'a'.repeat(12) });
    expect(errors.password).toBeUndefined();
    expect(authFieldErrors('sign-in', { ...validSignUp, password: 'a'.repeat(11) }).password).toBe(
      '비밀번호는 12자 이상이에요.',
    );
  });
});
