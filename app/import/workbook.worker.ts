import { decodeWorkbookSheets } from '../../domain/extraction/workbook-text';
self.onmessage = (event: MessageEvent<ArrayBuffer>) => {
  try {
    self.postMessage({ sheets: decodeWorkbookSheets(event.data) });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : '엑셀 파일을 읽지 못했어요.',
    });
  }
};
