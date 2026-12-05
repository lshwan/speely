import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  adaptiveSafeZoneFraction,
  androidColorsPath,
  androidColorsXml,
  brandColors,
  composeFaviconSvg,
  encodePng,
  faviconPath,
  iconTargets,
  markSourceDirectory,
  selectedMark,
} from '../../scripts/build/brand-icons';

type DecodedPng = { widthPx: number; heightPx: number; colorType: number; rows: Buffer[] };

function decodeGeneratedPng(file: Buffer): DecodedPng {
  const idatParts: Buffer[] = [];
  let widthPx = 0;
  let heightPx = 0;
  let colorType = 0;
  for (let offset = 8; offset < file.length;) {
    const length = file.readUInt32BE(offset);
    const type = file.toString('ascii', offset + 4, offset + 8);
    const body = file.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      widthPx = body.readUInt32BE(0);
      heightPx = body.readUInt32BE(4);
      colorType = body.readUInt8(9);
    }
    if (type === 'IDAT') idatParts.push(body);
    offset += length + 12;
  }
  const channels = colorType === 2 ? 3 : 4;
  const raw = inflateSync(Buffer.concat(idatParts));
  const rowBytes = widthPx * channels + 1;
  const rows = Array.from({ length: heightPx }, (_, y) => {
    const row = raw.subarray(y * rowBytes, (y + 1) * rowBytes);
    expect(row[0], 'the generator writes unfiltered scanlines').toBe(0);
    return row.subarray(1);
  });
  return { widthPx, heightPx, colorType, rows };
}

type MarkBounds = { left: number; right: number; top: number; bottom: number };

const paperRgb = [1, 3, 5].map(offset => parseInt(brandColors.paper.slice(offset, offset + 2), 16));
const phoneAspect = 9 / 19.5;

/** The box around every pixel of an opaque splash that is not the paper background. */
function markBounds(png: DecodedPng): MarkBounds {
  const bounds = { left: png.widthPx, right: -1, top: png.heightPx, bottom: -1 };
  png.rows.forEach((row, y) => {
    for (let x = 0; x < png.widthPx; x++) {
      const pixel = x * 3;
      const isPaper = paperRgb.every((channel, index) => row[pixel + index] === channel);
      if (isPaper) continue;
      bounds.left = Math.min(bounds.left, x);
      bounds.right = Math.max(bounds.right, x);
      bounds.top = Math.min(bounds.top, y);
      bounds.bottom = Math.max(bounds.bottom, y);
    }
  });
  return bounds;
}

function readSplash(path: string): { png: DecodedPng; bounds: MarkBounds } {
  const png = decodeGeneratedPng(readFileSync(path));
  return { png, bounds: markBounds(png) };
}

describe('brand icons', () => {
  it('writes every platform icon at its slot size and channel layout', () => {
    for (const target of iconTargets) {
      const png = decodeGeneratedPng(readFileSync(target.path));
      expect({ path: target.path, widthPx: png.widthPx, heightPx: png.heightPx }).toEqual({
        path: target.path,
        widthPx: target.widthPx,
        heightPx: target.heightPx,
      });
      expect(png.colorType, target.path).toBe(target.transparency === 'opaque' ? 2 : 6);
    }
  });

  it('gives the iOS app icon no alpha channel and the Play listing icon a 32-bit one', () => {
    const iosIcon = readFileSync(
      'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png',
    );
    const playIcon = readFileSync('docs/brand/play-store-icon-512.png');
    expect(decodeGeneratedPng(iosIcon).colorType).toBe(2);
    expect(decodeGeneratedPng(playIcon).colorType).toBe(6);
  });

  it('draws in the colours the app itself uses', () => {
    const tokens = readFileSync('app/styles/tokens.css', 'utf8');
    for (const color of Object.values(brandColors)) expect(tokens).toContain(color);
  });

  it('draws the in-app brand mark from the same mark as the icons', () => {
    const shellStyles = readFileSync('app/styles/shell.css', 'utf8');
    const markUrl = `url('${relative('app/styles', markSourceDirectory)}/${selectedMark}.svg')`;
    expect(shellStyles).toContain(`-webkit-mask: ${markUrl}`);
    expect(shellStyles).toContain(`  mask: ${markUrl}`);
  });

  it('shows the iOS splash mark at the Android splash proportion once a phone crops it', () => {
    const android = readSplash('android/app/src/main/res/drawable-port-xxxhdpi/splash.png');
    const ios = readSplash('ios/App/App/Assets.xcassets/Splash.imageset/splash-2732x2732.png');
    const columnWidthPx = ios.png.widthPx * phoneAspect;
    const columnLeftPx = (ios.png.widthPx - columnWidthPx) / 2;
    expect(ios.bounds.left).toBeGreaterThan(columnLeftPx);
    expect(ios.bounds.right).toBeLessThan(columnLeftPx + columnWidthPx);
    const iosShare = (ios.bounds.right - ios.bounds.left + 1) / columnWidthPx;
    const androidShare = (android.bounds.right - android.bounds.left + 1) / android.png.widthPx;
    expect(androidShare).toBeGreaterThan(0.15);
    expect(Math.abs(iosShare - androidShare)).toBeLessThan(0.01);
  });

  it('draws the same mark in the landscape Android splash as in the portrait one', () => {
    const portrait = readSplash('android/app/src/main/res/drawable-port-xxxhdpi/splash.png');
    const landscape = readSplash('android/app/src/main/res/drawable-land-xxxhdpi/splash.png');
    const markSize = ({ left, right, top, bottom }: MarkBounds) => ({
      widthPx: right - left,
      heightPx: bottom - top,
    });
    expect(markSize(landscape.bounds)).toEqual(markSize(portrait.bounds));
    expect(landscape.bounds.top).toBeGreaterThan(0);
    expect(landscape.bounds.bottom).toBeLessThan(landscape.png.heightPx - 1);
  });

  it('keeps the adaptive icon foreground inside the 66dp safe zone', () => {
    const foregrounds = iconTargets.filter(target => target.layout === 'adaptiveForeground');
    expect(foregrounds).toHaveLength(5);
    for (const target of foregrounds) {
      const png = decodeGeneratedPng(readFileSync(target.path));
      const centerPx = png.widthPx / 2;
      const safeRadiusPx = (png.widthPx * adaptiveSafeZoneFraction) / 2;
      png.rows.forEach((row, y) => {
        for (let x = 0; x < png.widthPx; x++) {
          if (row[x * 4 + 3] === 0) continue;
          expect(Math.hypot(x + 0.5 - centerPx, y + 0.5 - centerPx), target.path).toBeLessThan(
            safeRadiusPx,
          );
        }
      });
    }
  });

  it('has the favicon and Android colours regenerated from the selected mark', () => {
    const markSvg = readFileSync(`${markSourceDirectory}/${selectedMark}.svg`, 'utf8');
    expect(readFileSync(faviconPath, 'utf8')).toBe(composeFaviconSvg(markSvg));
    expect(readFileSync(androidColorsPath, 'utf8')).toBe(androidColorsXml());
  });

  it('refuses to write an opaque PNG from a transparent pixel', () => {
    const image = { widthPx: 1, heightPx: 1, rgba: new Uint8Array([72, 84, 59, 128]) };
    expect(() => encodePng(image, 'opaque')).toThrow('transparent pixel');
    expect(decodeGeneratedPng(encodePng(image, 'alpha')).rows[0]).toEqual(
      Buffer.from([72, 84, 59, 128]),
    );
  });
});
