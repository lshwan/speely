import { readImportTable } from '../../domain/extraction/table-import';
import type { ImportDraft } from '../offline/import-drafts';

/** How a read row's source key is told apart from its siblings in the same source. */
export type SourceKeyBasis = 'position' | 'table-row';

const sourceKeyVersion = 'speely-import-v1';

const positionKeyCount = 100;

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export function sourceIdentity(source: string, raw: string): string {
  return `${source}:${raw.replaceAll('\r\n', '\n').trim()}`;
}

export function sourceKey(sourceDigest: string, suffix: number | string): Promise<string> {
  return sha256Hex(`${sourceKeyVersion}:${sourceDigest}:${suffix}`);
}

/** Every source key a review of the kept draft's source could have produced. */
export async function importDraftSourceKeys(imported: ImportDraft): Promise<Set<string>> {
  const sourceDigest = await sha256Hex(sourceIdentity(imported.source, imported.raw));
  const suffixes: (number | string)[] = [...Array(positionKeyCount).keys()];

  // Table keys follow the original row (past 100 too); derive them from the kept source only.
  try {
    suffixes.push(...readImportTable(imported.raw).map((_row, index) => `table-row-${index + 1}`));
  } catch {
    // Plain text extraction still uses legacy section indices.
  }

  return new Set(await Promise.all(suffixes.map(suffix => sourceKey(sourceDigest, suffix))));
}
