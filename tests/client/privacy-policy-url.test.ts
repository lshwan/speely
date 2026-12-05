import { afterEach, expect, it, vi } from 'vitest';
import { usePrivacyPolicyUrl } from '../../app/account/usePrivacyPolicyUrl';

afterEach(() => {
  vi.unstubAllEnvs();
});

it('links the web build to the policy on its own origin', () => {
  vi.stubEnv('VITE_PUBLIC_WEB_ORIGIN', '');
  vi.stubEnv('VITE_API_ORIGIN', '');
  expect(usePrivacyPolicyUrl()).toBe('/privacy');
});

it("opens the policy on a native build's public web origin", () => {
  vi.stubEnv('VITE_PUBLIC_WEB_ORIGIN', 'https://staging.speely.example');
  vi.stubEnv('VITE_API_ORIGIN', 'https://api.speely.example');
  expect(usePrivacyPolicyUrl()).toBe('https://staging.speely.example/privacy');
});

it('falls back to the server a native debug build talks to', () => {
  vi.stubEnv('VITE_PUBLIC_WEB_ORIGIN', '');
  vi.stubEnv('VITE_API_ORIGIN', 'http://10.0.2.2:8787');
  expect(usePrivacyPolicyUrl()).toBe('http://10.0.2.2:8787/privacy');
});
