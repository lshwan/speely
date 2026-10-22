import { expect, it } from 'vitest';
import { withoutMemberAsPerson } from '../../domain/departed-member';

it('clears the departed member as payer or consumer and keeps every other field in place', () => {
  const cleared = withoutMemberAsPerson(
    { amount: 4500, payerId: 'left', merchant: '합성 가게', consumerId: 'stays' },
    'left',
  );

  expect(JSON.stringify(cleared)).toBe(
    '{"amount":4500,"payerId":null,"merchant":"합성 가게","consumerId":"stays"}',
  );
});

it('adds whichever person field is missing as null, after the existing fields', () => {
  expect(JSON.stringify(withoutMemberAsPerson({ amount: 1200, consumerId: 'left' }, 'left'))).toBe(
    '{"amount":1200,"consumerId":null,"payerId":null}',
  );
});
