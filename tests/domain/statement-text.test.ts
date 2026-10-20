import { expect, it } from 'vitest';
import { decodeStatementText } from '../../domain/extraction/statement-text';

const data = (bytes: number[]) => new Uint8Array(bytes).buffer;

it('decodes Korean UTF8 and BOM-marked UTF16 in both byte orders without changing CSV characters', () => {
  const text = '가맹점,금액\r\n"카페, 산책","5,000원"';
  expect(decodeStatementText(new TextEncoder().encode(text).buffer)).toBe(text);
  expect(decodeStatementText(data([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(text)]))).toBe(
    text,
  );

  for (const little of [true, false]) {
    const bytes = little ? [0xff, 0xfe] : [0xfe, 0xff];

    for (const c of text) {
      const n = c.charCodeAt(0);
      bytes.push(...(little ? [n & 255, n >> 8] : [n >> 8, n & 255]));
    }

    expect(decodeStatementText(data(bytes))).toBe(text);
  }
});

it('rejects invalid UTF8, truncated UTF16, unpaired surrogate and NUL instead of changing the source', () => {
  for (const bytes of [
    [0xc3, 0x28],
    [0xff, 0xfe, 0x41],
    [0xff, 0xfe, 0x00, 0xd8],
    [0x41, 0, 0x42, 0],
  ]) {
    expect(() => decodeStatementText(data(bytes))).toThrow('인코딩');
  }
});
