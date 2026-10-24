import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { modelDirectory, modelFileName } from '../../server/model/model-downloads';
import { requireJevKey } from './jev-key';

const port = Number(process.env.SPEELY_LOCAL_PORT ?? 4180);

if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error('SPEELY_LOCAL_PORT는 1024~65535 정수여야 합니다.');

if (process.env.NODE_ENV === 'production')
  throw new Error('이 명령은 PC 로컬 사용성 시험용입니다. 운영 배포에는 사용할 수 없습니다.');

requireJevKey(process.env, 'The local beta');

for (const path of [resolve(modelDirectory, modelFileName), resolve('dist/index.html')]) {
  const info = await stat(path).catch(() => null);
  if (!info?.isFile() || info.size === 0)
    throw new Error(
      `실행에 필요한 파일이 없습니다: ${path}\nREADME의 모델 준비 및 빌드 절차를 확인하세요.`,
    );
}

process.env.PORT = String(port);

process.env.SPEELY_DB = resolve(process.env.SPEELY_LOCAL_DB ?? '.data/local-beta.sqlite');

process.env.SPEELY_WEB_ROOT = resolve('dist');

process.env.SPEELY_ORIGINS = `http://127.0.0.1:${port}`;

console.log(`PC 사용성 테스트: http://127.0.0.1:${port}/`);

console.log(`테스트 원장: ${process.env.SPEELY_DB}`);

console.log('이 컴퓨터에서만 접속할 수 있습니다. 종료: Ctrl+C. 원장은 다음 실행에도 유지됩니다.');

await import('../../server/index.ts');
