// Decode source bytes without substituting malformed bytes with replacement
// characters. Legacy encodings are not guessed from financial content.
export function decodeStatementText(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const encoding =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : 'utf-8';

  try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    if (text.includes('\0')) throw new Error('Unexpected null character');
    return text;
  } catch {
    throw new Error(
      '파일의 문자 인코딩을 읽을 수 없어요. UTF-8 또는 BOM이 있는 UTF-16 텍스트로 저장하거나, 카드사 표를 복사해 붙여넣어 주세요.',
    );
  }
}
