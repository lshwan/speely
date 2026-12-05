import { chromium, type Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  androidColorsPath,
  androidColorsXml,
  candidatePreviewPath,
  composeFaviconSvg,
  composeIconSvg,
  composePreviewSvg,
  encodePng,
  faviconPath,
  iconTargets,
  isOpaqueLayout,
  markCandidates,
  markSourceDirectory,
  selectedMark,
  type MarkCandidate,
  type RgbaImage,
} from './brand-icons';

async function rasterize(page: Page, svg: string): Promise<RgbaImage> {
  const rendered = await page.evaluate(async source => {
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Chromium gave no 2D canvas context.');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const chunkBytes = 0x8000;
    let binary = '';
    for (let offset = 0; offset < pixels.length; offset += chunkBytes)
      binary += String.fromCharCode(...pixels.subarray(offset, offset + chunkBytes));
    return { widthPx: canvas.width, heightPx: canvas.height, base64: btoa(binary) };
  }, svg);
  return {
    widthPx: rendered.widthPx,
    heightPx: rendered.heightPx,
    rgba: Buffer.from(rendered.base64, 'base64'),
  };
}

async function writeOutput(path: string, contents: string | Buffer): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, contents);
}

function readMark(candidate: MarkCandidate): Promise<string> {
  return readFile(`${markSourceDirectory}/${candidate}.svg`, 'utf8');
}

const selectedMarkSvg = await readMark(selectedMark);
const candidateMarks = await Promise.all(
  markCandidates.map(async candidate => ({ candidate, svg: await readMark(candidate) })),
);
const browser = await chromium.launch();

try {
  const page = await browser.newPage();

  for (const target of iconTargets) {
    const image = await rasterize(page, composeIconSvg(selectedMarkSvg, target));
    await writeOutput(
      target.path,
      encodePng(image, isOpaqueLayout(target.layout) ? 'opaque' : 'alpha'),
    );
  }

  const preview = await rasterize(page, composePreviewSvg(candidateMarks));
  await writeOutput(candidatePreviewPath, encodePng(preview, 'opaque'));
} finally {
  await browser.close();
}

await writeOutput(faviconPath, composeFaviconSvg(selectedMarkSvg));
await writeOutput(androidColorsPath, androidColorsXml());
process.stdout.write(`Wrote ${iconTargets.length} icons from ${selectedMark}.svg\n`);
