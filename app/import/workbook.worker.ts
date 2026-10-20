import { decodeWorkbookSheets } from '../../domain/extraction/workbook-text';

const unreadableWorkbookMessage = '엑셀 파일을 읽지 못했어요.';

self.onmessage = (event: MessageEvent<ArrayBuffer>) => {
  try {
    self.postMessage({ sheets: decodeWorkbookSheets(event.data) });
  } catch (error) {
    const message = error instanceof Error ? error.message : unreadableWorkbookMessage;
    self.postMessage({ error: message });
  }
};
