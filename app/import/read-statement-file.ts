import { z } from 'zod';
import { decodeStatementText } from '../../domain/extraction/statement-text';

const workbookReplySchema = z.union([
  z.object({ sheets: z.array(z.string()) }),
  z.object({ error: z.string() }),
]);

/** The file's text, one entry per workbook sheet (a text file is a single entry). */
export async function readStatementFile(file: File): Promise<string[]> {
  const workbook = /\.(xlsx|xls)$/i.test(file.name);
  if (file.size > (workbook ? 2_000_000 : 50000))
    throw new Error(
      workbook ? '2MB 이하의 엑셀 파일을 선택하세요.' : '50KB 이하의 텍스트 파일을 선택하세요.',
    );
  const buffer = await file.arrayBuffer();
  if (!workbook) return [decodeStatementText(buffer)];
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./workbook.worker.ts', import.meta.url), { type: 'module' });

    const stop = () => {
      clearTimeout(timer);
      worker.terminate();
    };

    const fail = (message: string) => {
      stop();
      reject(new Error(message));
    };

    const timer = setTimeout(
      () => fail('엑셀을 읽는 시간이 초과됐어요. 필요한 표를 나눠서 가져오세요.'),
      15000,
    );

    worker.onmessage = event => {
      const reply = workbookReplySchema.safeParse(event.data);
      if (!reply.success) return fail('엑셀 파일을 읽지 못했어요.');
      if ('error' in reply.data) return fail(reply.data.error);

      stop();
      resolve(reply.data.sheets);
    };

    worker.onerror = () => fail('엑셀 파일을 읽지 못했어요. 표를 복사해 가져와 주세요.');
    worker.postMessage(buffer, [buffer]);
  });
}
