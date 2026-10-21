/** Isolated iOS framework build; does not replace the app's vendored framework. */
import { access, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve, relative } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

if (process.platform !== 'darwin') throw new Error('iOS frameworks require macOS with Xcode');

const revision = '7e356802875add2a88a86c620293ccfe2d2e537d';

const upstream = resolve('.cache/capacitor-llama-source'),
  root = resolve('.cache/private-native-ios'),
  source = join(root, 'source');

const slice = process.env.SPEELY_IOS_NATIVE_SLICE ?? 'simulator-arm64';

const slices: Record<string, { sdk: string; arch: string }> = {
  'simulator-arm64': { sdk: 'iphonesimulator', arch: 'arm64' },
  'simulator-universal': { sdk: 'iphonesimulator', arch: 'arm64;x86_64' },
  'device-arm64': { sdk: 'iphoneos', arch: 'arm64' },
};

if (!slices[slice]) throw new Error('Unknown iOS framework slice');

const { sdk, arch } = slices[slice];

const run = (command: string, args: string[]) => {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited ${result.status}`);
};

try {
  await access(join(upstream, '.git'));
} catch {
  run('git', [
    'clone',
    '--depth',
    '1',
    '--branch',
    'v0.1.6',
    'https://github.com/cantoo-scribe/capacitor-llama.git',
    upstream,
  ]);
}

if (
  execFileSync('git', ['-C', upstream, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() !==
    revision ||
  execFileSync('git', ['-C', upstream, 'status', '--porcelain'], { encoding: 'utf8' }).trim()
)
  throw new Error('Require clean pinned upstream source');

await mkdir(root, { recursive: true });

await cp(upstream, source, {
  recursive: true,
  preserveTimestamps: true,
  filter: path =>
    !path.split('/').includes('.git') && relative(upstream, path) !== 'cpp/rn-llama.cpp',
});

const original = await readFile(join(upstream, 'cpp/rn-llama.cpp'), 'utf8');

const logger: string = JSON.parse(
  await readFile('scripts/build/native-patches/rn-log-before.json', 'utf8'),
);

const load = 'bool llama_rn_context::loadModel(common_params &params_)\n{';

if (original.split(logger).length !== 2 || original.split(load).length !== 2)
  throw new Error('Review required: iOS native logger/init source drift');

let patched = original.replace(
  logger,
  '// Speely: prompt tokens and generated text must not reach native diagnostics.\nvoid log(const char *level, const char *function, int line, const char *format, ...) {\n    (void)level; (void)function; (void)line; (void)format;\n}\n\n',
);

patched =
  '#include "log.h"\n' +
  patched.replace(
    load,
    load +
      '\n    llama_log_set([](enum lm_ggml_log_level, const char *, void *) {}, nullptr);\n    lm_ggml_log_set([](enum lm_ggml_log_level, const char *, void *) {}, nullptr);\n    common_log_set_verbosity_thold(-1);',
  );

const patchedPath = join(source, 'cpp/rn-llama.cpp');

if ((await readFile(patchedPath, 'utf8').catch(() => undefined)) !== patched)
  await writeFile(patchedPath, patched);

const build = join(root, slice),
  cmake = process.env.SPEELY_IOS_CMAKE ?? 'cmake';

run(cmake, [
  '-S',
  join(source, 'ios/Sources/CapacitorLlamaPlugin'),
  '-B',
  build,
  '-G',
  'Xcode',
  '-DCMAKE_SYSTEM_NAME=iOS',
  `-DCMAKE_OSX_ARCHITECTURES=${arch}`,
  `-DCMAKE_OSX_SYSROOT=${sdk}`,
  '-DCMAKE_XCODE_ATTRIBUTE_CODE_SIGNING_ALLOWED=NO',
  '-DCMAKE_XCODE_ATTRIBUTE_ONLY_ACTIVE_ARCH=NO',
]);

run(cmake, ['--build', build, '--config', 'Release', '--parallel', '2']);

const binary = join(build, `Release-${sdk}`, 'capllama.framework/capllama');

const sha = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');

await writeFile(
  join(root, `${slice}-build.json`),
  JSON.stringify(
    {
      revision,
      slice,
      sdk,
      arch,
      binary,
      binarySha256: sha(await readFile(binary)),
      patchedSourceSha256: sha(patched),
      xcode: execFileSync('xcodebuild', ['-version'], { encoding: 'utf8' }).trim(),
      scope:
        'Isolated framework compilation only; no app replacement, runtime inference or privacy qualification',
    },
    null,
    2,
  ) + '\n',
);
