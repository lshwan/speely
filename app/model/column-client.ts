import { api } from '../api';
import { redactIdentifiers } from '../../domain/extraction/extraction';
import {
  columnHeaderCharacterLimit,
  columnSuggestionResponseSchema,
  tableColumnLimit,
} from '../../domain/extraction/jev-table-mapping';
import { validateTableMapping, type TableMapping } from '../../domain/extraction/table-mapping';

/** Ask the server's Jev which columns hold merchant, amount and date. Only redacted header labels leave the device. */
export async function suggestColumnsWithJev(
  headers: readonly string[],
  onProgress?: (message: string) => void,
  signal?: AbortSignal,
): Promise<TableMapping | null> {
  if (headers.length > tableColumnLimit)
    throw new Error('열이 너무 많아요. 필요한 표를 나눠서 가져오세요.');
  if (!headers.some(header => header.trim())) throw new Error('열 제목을 확인해 주세요.');
  if (headers.some(header => header.length > columnHeaderCharacterLimit))
    throw new Error('열 제목이 너무 길어요. 원문을 보고 열을 선택해 주세요.');
  onProgress?.('Jev로 표의 열을 확인하고 있어요.');

  const response = columnSuggestionResponseSchema.parse(
    await api(
      '/extraction/columns',
      'POST',
      { headers: headers.map(header => redactIdentifiers(header)) },
      signal,
    ),
  );
  if (!response.mapping) return null;

  try {
    return validateTableMapping(response.mapping, headers);
  } catch {
    // The server checked redacted labels; the original labels can still make a column ambiguous.
    throw new Error('열 제안을 확인하지 못했어요. 원문을 보고 열을 선택해 주세요.');
  }
}
