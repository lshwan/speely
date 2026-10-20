import { mkdir, copyFile } from 'node:fs/promises';

await mkdir('public/wasm', { recursive: true });

await copyFile('node_modules/@wllama/wllama/esm/wasm/wllama.wasm', 'public/wasm/wllama.wasm');
