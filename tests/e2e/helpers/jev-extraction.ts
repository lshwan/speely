import type { Page } from '@playwright/test';

type Row = {
  issuer: string | null;
  merchant: string | null;
  amount: number | null;
  currency: string | null;
  date: string | null;
  time: string | null;
  kind: 'purchase' | 'refund' | null;
  installments: number | null;
  category: string;
  evidence: {
    issuer: string | null;
    merchant: string | null;
    amount: string | null;
    date: string | null;
    time: string | null;
    kind: string | null;
  };
};

/** A server extraction row whose evidence copies the given source strings; the app re-checks it against the section. */
export function extractedRow(values: {
  issuer: string;
  merchant: string;
  amount: number;
  amountText: string;
  date: string;
  time: string | null;
  kind?: 'purchase' | 'refund';
  kindText?: string;
}): Row & { issues: string[] } {
  return {
    issuer: values.issuer,
    merchant: values.merchant,
    amount: values.amount,
    currency: 'KRW',
    date: values.date,
    time: values.time,
    kind: values.kind ?? 'purchase',
    installments: 1,
    category: '기타',
    evidence: {
      issuer: values.issuer,
      merchant: values.merchant,
      amount: values.amountText,
      date: values.date,
      time: values.time,
      kind: values.kindText ?? '승인',
    },
    issues: [],
  };
}

export type ExtractionReply =
  { status: 200; transactions: readonly unknown[] } | { status: number; error: string };

/** Replace the server's Jev extraction route; the handler sees each section exactly as the app sent it. */
export async function routeJevExtraction(
  page: Page,
  reply: (text: string, call: number) => ExtractionReply | Promise<ExtractionReply>,
): Promise<void> {
  let call = 0;

  await page.route('**/api/extraction/read', async route => {
    call++;
    const sent: unknown = route.request().postDataJSON();
    const text =
      typeof sent === 'object' && sent !== null && 'text' in sent && typeof sent.text === 'string'
        ? sent.text
        : '';
    const answer = await reply(text, call);

    await route.fulfill(
      answer.status === 200 && 'transactions' in answer
        ? { json: { model: 'jev-1.14.0', transactions: answer.transactions } }
        : { status: answer.status, json: { error: 'error' in answer ? answer.error : '' } },
    );
  });
}
