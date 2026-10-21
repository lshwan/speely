/** Build-only privacy experiment: never installs or replaces app libraries. */
import { cp, mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { resolve, join, relative } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const revision = '7e356802875add2a88a86c620293ccfe2d2e537d';

const source = resolve('.cache/capacitor-llama-source');

const root = resolve('.cache/private-native-android'),
  patched = join(root, 'source');

const sdk = process.env.ANDROID_HOME ?? join(homedir(), 'Library/Android/sdk');

const ndk = process.env.SPEELY_NDK ?? join(sdk, 'ndk/26.1.10909125');

const cmake = process.env.SPEELY_CMAKE ?? join(sdk, 'cmake/3.22.1/bin/cmake');

const ninja = join(sdk, 'cmake/3.22.1/bin/ninja');

const abi = process.env.SPEELY_NATIVE_ABI ?? 'arm64-v8a';

if (!['arm64-v8a', 'x86_64'].includes(abi)) throw new Error('Unsupported native ABI');

const targets =
  abi === 'arm64-v8a'
    ? ['capllama_jni_v8', 'capllama_jni_v8_2_dotprod_i8mm']
    : ['capllama_jni_x86_64'];

const run = (command: string, args: string[]) => {
  const r = spawnSync(command, args, { stdio: 'inherit' });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${command} exited ${r.status}`);
};

try {
  await access(join(source, '.git'));
} catch {
  run('git', [
    'clone',
    '--depth',
    '1',
    '--branch',
    'v0.1.6',
    'https://github.com/cantoo-scribe/capacitor-llama.git',
    source,
  ]);
}

if (
  execFileSync('git', ['-C', source, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() !== revision
)
  throw new Error('Unexpected upstream revision');

if (execFileSync('git', ['-C', source, 'status', '--porcelain'], { encoding: 'utf8' }).trim())
  throw new Error('Upstream source must be clean');

await mkdir(root, { recursive: true });

await cp(source, patched, {
  recursive: true,
  preserveTimestamps: true,
  filter: path =>
    !path.split('/').includes('.git') &&
    !['cpp/rn-llama.cpp', 'android/src/main/jni.cpp'].includes(relative(source, path)),
});

async function writeChanged(path: string, content: string) {
  if ((await readFile(path, 'utf8').catch(() => undefined)) !== content)
    await writeFile(path, content);
}

const before: string = JSON.parse(
  await readFile('scripts/build/native-patches/rn-log-before.json', 'utf8'),
);

const logger = join(patched, 'cpp/rn-llama.cpp');

let text = await readFile(join(source, 'cpp/rn-llama.cpp'), 'utf8');

if (text.split(before).length !== 2) throw new Error('Review required: logger source drift');

text = text.replace(
  before,
  `// Speely: native diagnostics must not expose prompt tokens or generated text.\nvoid log(const char *level, const char *function, int line, const char *format, ...) {\n    (void)level; (void)function; (void)line; (void)format;\n}\n\n`,
);

await writeChanged(logger, text);

const jni = join(patched, 'android/src/main/jni.cpp');

let bridge = await readFile(join(source, 'android/src/main/jni.cpp'), 'utf8');

const init = '    UNUSED(thiz);\n    // Extract required model parameter';

if (bridge.split(init).length !== 2) throw new Error('Review required: JNI initialization drift');

bridge = bridge.replace(
  '#include <android/log.h>',
  '#include <android/log.h>\n#include "log.h"\n// Speely: suppress native diagnostic payloads at their source.\n#define __android_log_print(...) 0',
);

bridge = bridge.replace(
  init,
  `    UNUSED(thiz);\n    llama_log_set([](enum lm_ggml_log_level, const char *, void *) {}, nullptr);\n    lm_ggml_log_set([](enum lm_ggml_log_level, const char *, void *) {}, nullptr);\n    common_log_set_verbosity_thold(-1);\n    // Extract required model parameter`,
);

await writeChanged(jni, bridge);

const build = join(root, abi === 'arm64-v8a' ? 'arm64' : 'x86_64');

run(cmake, [
  '-S',
  join(patched, 'android/src/main'),
  '-B',
  build,
  '-G',
  'Ninja',
  `-DCMAKE_MAKE_PROGRAM=${ninja}`,
  `-DCMAKE_TOOLCHAIN_FILE=${join(ndk, 'build/cmake/android.toolchain.cmake')}`,
  `-DANDROID_ABI=${abi}`,
  '-DANDROID_PLATFORM=android-23',
  '-DCMAKE_BUILD_TYPE=Release',
  '-DCMAKE_SHARED_LINKER_FLAGS=-Wl,-z,max-page-size=16384',
]);

run(cmake, ['--build', build, '--parallel', '2', '--target', ...targets]);

const artifacts: Record<string, string> = {};

for (const name of targets.map(target => `lib${target}.so`))
  artifacts[name] = createHash('sha256')
    .update(await readFile(join(build, name)))
    .digest('hex');

await writeFile(
  join(root, abi === 'arm64-v8a' ? 'build-evidence.json' : 'build-evidence-x86_64.json'),
  JSON.stringify(
    {
      revision,
      abi,
      ndk,
      cmake,
      artifacts,
      scope: 'Build only; not installed, runtime-verified or privacy-qualified',
      patchedSource: {
        logger: createHash('sha256').update(text).digest('hex'),
        jni: createHash('sha256').update(bridge).digest('hex'),
      },
    },
    null,
    2,
  ) + '\n',
);
