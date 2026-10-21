import { expect, it } from 'vitest';
import { bareHttpsOrigin } from '../../scripts/build/native-web-origin';

it('accepts only a bare HTTPS origin for the app link host and treats empty as unset', () => {
  expect(bareHttpsOrigin('https://speely.app', 'SPEELY_PUBLIC_WEB_ORIGIN')).toBe(
    'https://speely.app',
  );
  expect(bareHttpsOrigin('https://speely.app/', 'SPEELY_PUBLIC_WEB_ORIGIN')).toBe(
    'https://speely.app',
  );
  expect(bareHttpsOrigin(undefined, 'SPEELY_PUBLIC_WEB_ORIGIN')).toBeUndefined();
  expect(bareHttpsOrigin('', 'SPEELY_PUBLIC_WEB_ORIGIN')).toBeUndefined();

  for (const unsafe of [
    'http://speely.app',
    'https://user@speely.app',
    'https://speely.app/app',
    'https://speely.app/?a=1',
    'https://speely.app/#x',
    'speely.app',
  ])
    expect(() => bareHttpsOrigin(unsafe, 'SPEELY_PUBLIC_WEB_ORIGIN'), unsafe).toThrow(
      /SPEELY_PUBLIC_WEB_ORIGIN/,
    );
});
