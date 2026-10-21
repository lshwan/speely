import { api } from '../api';
import {
  captureExtractionSchema,
  type CaptureExtraction,
} from '../../domain/extraction/capture-reader';
import { extractSections, extractionInputs } from '../../domain/extraction/extraction-batch';
import { prepareExtractionReview, redactIdentifiers } from '../../domain/extraction/extraction';
import {
  extractionReadResponseSchema,
  holdsPaymentValue,
} from '../../domain/extraction/jev-extraction';
import { importTextLimit } from '../../domain/extraction/import-limits';

/** Read payments section by section (trimmed: a section may carry folded blank lines past the request limit) through the server's Jev. Only redacted text leaves the device; each row is re-checked against the original section, and rows without any picked value are dropped. */
export async function extractWithJev(
  raw: string,
  onProgress?: (message: string) => void,
  signal?: AbortSignal,
): Promise<CaptureExtraction> {
  signal?.throwIfAborted();
  if (!raw.trim() || raw.length > importTextLimit)
    throw new Error('원문은 1~12,000자로 입력하세요.');
  extractionInputs(raw);

  const rows = await extractSections(
    raw,
    async section => {
      signal?.throwIfAborted();
      const response = extractionReadResponseSchema.parse(
        await api('/extraction/read', 'POST', { text: redactIdentifiers(section).trim() }, signal),
      );
      signal?.throwIfAborted();
      // The server's issues are recomputed here against the unredacted section.
      return response.transactions
        .filter(holdsPaymentValue)
        .map(row => prepareExtractionReview(row, section));
    },
    (index, total) => onProgress?.(`원문 ${index}/${total}묶음을 Jev로 읽고 있어요.`),
  );

  return captureExtractionSchema.parse(rows);
}
