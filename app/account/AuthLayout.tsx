import type { ReactNode } from 'react';
import { BrandMark } from '../design/BrandMark';

/** The signed-out page: the leaf brand panel, as the app's splash draws it, beside the form. */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="auth-layout">
      <div className="auth-brand">
        <BrandMark />
        <span className="brand">speely</span>
      </div>
      <section className="auth-form">{children}</section>
    </main>
  );
}
