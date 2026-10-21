import { expect, it } from 'vitest';
import { isPersonIdentifying } from '../../domain/merchant-anonymity';

const noKnownBusinesses: ReadonlySet<string> = new Set();

it.each([
  ['a bare personal name', '김민수'],
  ['a name with an honorific', '홍길동님'],
  ['a compound surname', '남궁민수'],
  ['a two-syllable name', '이솔'],
  ['a masked name', '홍*동'],
  ['a fully masked given name', '이**'],
  ['a remittance to a person', '토스 송금 김민수'],
  ['a transfer keyword alone', '카카오페이 보내기'],
  ['an account transfer', '계좌이체'],
  ['a deposit naming someone', '입금 박지성'],
  ['a phone fragment that survived redaction', '가나다상회 0101234'],
  ['a redaction placeholder', '[전화번호] 가나다'],
  ['a masked card fragment', '가나다상회 12**'],
  ['an English transfer', 'Wise transfer'],
  ['a Toss payee', '토스 김민수'],
  ['a KakaoPay payee', '카카오페이 김민수'],
  ['a payee before the app', '김민수 토스'],
  ['a payee with the app in brackets', '김민수(카카오페이)'],
  ['a Naver Pay payee', '네이버페이 홍길동'],
  ['a Toss Bank payee', '토스뱅크 김민수'],
  ['a Kakao Bank payee', '카카오뱅크 김민수'],
  ['an ATM payee', 'ATM 김민수'],
  ['a name with a particle', '김민수님께'],
  ['a name with 에게', '김민수에게'],
  ['club dues', '김민수 회비'],
  ['a wedding gift', '박서준 축의금'],
  ['a family word after a name', '김민수 엄마'],
  ['a name inside a longer string', '가나다상회 김민수'],
  ['a given name with a family word', '수빈엄마'],
  ['a given name with an honorific and particle', '수아님께'],
  ['a given name with 씨', '혜원씨'],
])('drops %s', (_label, merchant) => {
  expect(isPersonIdentifying(merchant, noKnownBusinesses)).toBe(true);
});

it.each([
  ['a chain branch', '스타벅스 역삼점'],
  ['a mart whose name opens with a surname', '이마트 성수점'],
  ['an invented café', '가나다커피 역삼점'],
  ['a short brand', '쿠팡'],
  ['a long brand', '맥도날드 강남역점'],
  ['a pharmacy', '김약국'],
  ['a branch number shorter than a fragment', 'GS25 역삼2호점'],
])('keeps %s', (_label, merchant) => {
  expect(isPersonIdentifying(merchant, noKnownBusinesses)).toBe(false);
});

it('drops a short business that reads like a name rather than risk keeping a person', () => {
  expect(isPersonIdentifying('정관장 강남점', noKnownBusinesses)).toBe(true);
});

it('keeps a listed public business even when it reads like a name', () => {
  expect(isPersonIdentifying('김가네', noKnownBusinesses)).toBe(true);
  expect(isPersonIdentifying('김가네', new Set(['김가네']))).toBe(false);
});
