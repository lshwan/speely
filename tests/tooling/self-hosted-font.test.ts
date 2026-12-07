import { readFile } from 'node:fs/promises';
import { brotliDecompressSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

const fontPath = 'app/styles/fonts/gowun-dodum-subset.woff2';
const woff2HeaderBytes = 48;
const arbitraryTagFlag = 0x3f;
const glyfTagIndex = 10;
const locaTagIndex = 11;

function readBase128(bytes: Buffer, start: number): { value: number; next: number } {
  let value = 0;
  for (let offset = start; offset < start + 5; offset += 1) {
    const byte = bytes[offset];
    value = value * 128 + (byte & 0x7f);
    if ((byte & 0x80) === 0) return { value, next: offset + 1 };
  }
  throw new RangeError('UIntBase128 longer than five bytes');
}

/** Where the brotli stream starts: after the header and the variable-length table directory. */
function compressedDataStart(bytes: Buffer): number {
  let offset = woff2HeaderBytes;
  for (let table = 0; table < bytes.readUInt16BE(12); table += 1) {
    const flags = bytes[offset];
    offset += (flags & arbitraryTagFlag) === arbitraryTagFlag ? 5 : 1;
    offset = readBase128(bytes, offset).next;
    const tagIndex = flags & arbitraryTagFlag;
    const transformVersion = flags >> 6;
    const isGlyphTable = tagIndex === glyfTagIndex || tagIndex === locaTagIndex;
    const hasTransform = isGlyphTable ? transformVersion === 0 : transformVersion !== 0;
    if (hasTransform) offset = readBase128(bytes, offset).next;
  }
  return offset;
}

describe('self-hosted handwriting font', () => {
  it('carries its OFL licence and copyright inside the shipped file', async () => {
    const bytes = await readFile(fontPath);
    const start = compressedDataStart(bytes);
    const tables = brotliDecompressSync(bytes.subarray(start, start + bytes.readUInt32BE(20)));
    const utf16 = (text: string) => Buffer.from(text, 'utf16le').swap16();

    expect(tables.includes(utf16('SIL Open Font License'))).toBe(true);
    expect(tables.includes(utf16('https://scripts.sil.org/OFL'))).toBe(true);
    expect(tables.includes(utf16('The Gowun Dodum Project Authors'))).toBe(true);
  });
});
