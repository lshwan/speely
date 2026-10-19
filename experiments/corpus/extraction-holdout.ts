// Separate synthetic probes written before inspecting the candidate evaluation.
// These do not establish support for any issuer's real current format.
export const extractionHoldoutCases=[
  {id:'holdout-cafe',provenance:'synthetic' as const,raw:'롯데카드 승인 6,700원 KRW 느린숲카페 2026-08-17 09:42 일시불',expected:{count:1,amount:6700,merchant:'느린숲카페',date:'2026-08-17',kind:'purchase'}},
  {id:'holdout-installments',provenance:'synthetic' as const,raw:'KB국민카드 승인\n별빛서점\n2026-07-21 18:15\n42,000원 KRW 3개월 할부',expected:{count:1,amount:42000,merchant:'별빛서점',date:'2026-07-21',kind:'purchase',installments:3}},
  {id:'holdout-short-date',provenance:'synthetic' as const,raw:'우리카드 승인 8,200원 KRW 여름분식 07/21 13:45 일시불',expected:{count:1,amount:8200,merchant:'여름분식',date:null,kind:'purchase'}},
  {id:'holdout-cancel',provenance:'synthetic' as const,raw:'NH농협카드 취소 1,800원 KRW 초록문구 2026-06-03 16:22 일시불',expected:{count:1,amount:1800,merchant:'초록문구',date:'2026-06-03',kind:'refund'}},
  {id:'holdout-settlement',provenance:'synthetic' as const,raw:'삼성카드 2026-07-25 이용대금 287,430원 납부 완료. 자동이체 처리되었습니다.',expected:{count:0}},
  {id:'holdout-code',provenance:'synthetic' as const,raw:'신한카드 본인 확인 인증번호 849213. 3분 안에 입력해 주세요.',expected:{count:0}},
];
