import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/** Read by android/app/build.gradle: the App Link host must be the origin the web assets accept links from. */
const nativeWebOriginFile = '.cache/native-web-origin';

/** A bare HTTPS origin, or undefined when unset; anything else stops the build. */
export function bareHttpsOrigin(value: string | undefined, name: string): string | undefined {
  if (!value) return undefined;
  let parsed: URL;

  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${name}는 https://speely.app 같은 HTTPS origin이어야 합니다.`);
  }

  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== '/' ||
    parsed.search ||
    parsed.hash
  )
    throw new Error(`${name}는 사용자 정보·경로·쿼리가 없는 HTTPS origin이어야 합니다.`);

  return parsed.origin;
}

/** Without an origin the app declares no verifiable link, so mail links keep opening the web. */
export async function recordNativeWebOrigin(origin: string | undefined): Promise<void> {
  if (!origin) {
    await rm(nativeWebOriginFile, { force: true });
    return;
  }

  await mkdir(dirname(nativeWebOriginFile), { recursive: true });
  await writeFile(nativeWebOriginFile, origin + '\n');
}
