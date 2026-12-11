import { maximumInstallmentMonths } from './contracts';

/** The 직접 기록 fields a refused save can mark, in the order the form shows them. */
export const manualFields = [
  'merchant',
  'amount',
  'date',
  'issuer',
  'time',
  'installments',
] as const;

export type ManualField = (typeof manualFields)[number];

/** Each marked field's short reason. */
export type ManualFieldProblems = Partial<Readonly<Record<ManualField, string>>>;

const manualFieldReasons: Readonly<Record<ManualField, string>> = {
  merchant: '가맹점을 입력하세요.',
  amount: '금액을 입력하세요.',
  date: '날짜를 고르세요.',
  issuer: '결제 수단을 입력하세요.',
  time: '시간을 확인하세요.',
  installments: `할부는 1~${maximumInstallmentMonths}개월이에요.`,
};

function isManualField(key: PropertyKey | undefined): key is ManualField {
  return typeof key === 'string' && Object.hasOwn(manualFieldReasons, key);
}

/** The fields a refused manual record must fix, read from the save schema's issue paths. */
export function manualFieldProblems(
  issues: readonly { path: readonly PropertyKey[] }[],
): ManualFieldProblems {
  const fields = issues.map(issue => issue.path[0]).filter(isManualField);
  return Object.fromEntries(fields.map(field => [field, manualFieldReasons[field]]));
}
