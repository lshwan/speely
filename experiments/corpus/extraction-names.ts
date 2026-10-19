// Synthetic source-copy probes specified before their first model execution.
// Shared payment context isolates merchant spelling; not issuer qualification.
const names=['작은식당','느티나무분식','CAFE 온도','오늘, 여기','달빛서점 2호점','주식회사 푸른상점'];
export const extractionNameCases=names.map((merchant,index)=>({
 id:`name-${index+1}`,provenance:'synthetic' as const,
 raw:`신한카드 승인 9,600원 KRW ${merchant} 2026-08-12 14:35 일시불`,
 expected:{count:1,amount:9600,merchant,date:'2026-08-12',kind:'purchase'},
}));
