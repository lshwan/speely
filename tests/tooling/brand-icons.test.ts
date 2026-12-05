import { readFileSync } from 'node:fs';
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
    const appStyles = readFileSync('app/style.css', 'utf8');
    for (const color of Object.values(brandColors)) expect(appStyles).toContain(color);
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
