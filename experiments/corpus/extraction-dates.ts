// Synthetic date-format probes, specified before running the year-gate comparison.
// Not verified issuer formats or an independent benchmark after this first run.
const transaction=(id:string,dateText:string,date:string|null,amount=7300)=>({
 id:`date-${id}`,provenance:'synthetic' as const,
 raw:`삼성카드 승인 ${amount.toLocaleString('en-US')}원 KRW 작은식당 ${dateText} 12:10 일시불`,
 expected:{count:1,amount,merchant:'작은식당',date,kind:'purchase'},
});
export const extractionDateCases=[
 transaction('iso','2026-09-02','2026-09-02'),
 transaction('slash','2026/09/02','2026-09-02'),
 transaction('dot','2026.09.02','2026-09-02'),
 transaction('korean','2026년 9월 2일','2026-09-02'),
 transaction('short','09/02',null),
 transaction('short-year-like-amount','09/02',null,2026),
];
