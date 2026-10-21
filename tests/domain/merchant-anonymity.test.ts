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

it('keeps a listed public business even when it reads like a name', () => {
  expect(isPersonIdentifying('김가네', noKnownBusinesses)).toBe(true);
  expect(isPersonIdentifying('김가네', new Set(['김가네']))).toBe(false);
});
