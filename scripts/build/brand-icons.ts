import { crc32, deflateSync } from 'node:zlib';

export const markCandidates = ['spark', 'letter-s', 'leaf'] as const;
export type MarkCandidate = (typeof markCandidates)[number];

/** The mark every platform icon, splash and the favicon are generated from. */
export const selectedMark: MarkCandidate = 'leaf';

export const markSourceDirectory = 'app/design/brand';
export const faviconPath = `${markSourceDirectory}/favicon.svg`;
export const androidColorsPath = 'android/app/src/main/res/values/brand_colors.xml';
export const candidatePreviewPath = 'docs/brand/icon-candidates.png';

/** `.brand` ink and the app canvas in app/style.css. */
export const brandColors = { ink: '#48543b', paper: '#f7f4ee' } as const;

export type IconLayout =
  | 'fullBleedTile'
  | 'legacySquare'
  | 'legacyRound'
  | 'adaptiveForeground'
  | 'splash'
  | 'aspectFillSplash';

export type PngTransparency = 'opaque' | 'alpha';

export type IconTarget = {
  readonly path: string;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly layout: IconLayout;
  readonly transparency: PngTransparency;
};

const legacyIconDp = 48;
const legacyKeylineDp = 44;
const adaptiveLayerDp = 108;
const adaptiveSafeZoneDp = 66;

/** Android adaptive icons keep content inside a 66dp circle of the 108dp layer. */
export const adaptiveSafeZoneFraction = adaptiveSafeZoneDp / adaptiveLayerDp;
const legacyKeylineFraction = legacyKeylineDp / legacyIconDp;
const legacySquareCornerFraction = 0.18;
const android12SplashIconDp = 240;
const referencePhoneWidthDp = 411;
const referencePhoneAspect = 9 / 19.5;

/** Android 12+ draws the adaptive icon 240dp wide, so its 66dp safe zone spans this much of a phone's width. */
const splashMarkFraction =
  (adaptiveSafeZoneFraction * android12SplashIconDp) / referencePhoneWidthDp;
/** iOS fills a phone with the square splash (scaleAspectFill), cropping its sides to the phone's aspect. */
const aspectFillSplashMarkFraction = splashMarkFraction * referencePhoneAspect;

const mdpiDensity = { name: 'mdpi', scale: 1, splashShortPx: 320, splashLongPx: 480 } as const;

const androidDensities = [
  mdpiDensity,
  { name: 'hdpi', scale: 1.5, splashShortPx: 480, splashLongPx: 800 },
  { name: 'xhdpi', scale: 2, splashShortPx: 720, splashLongPx: 1280 },
  { name: 'xxhdpi', scale: 3, splashShortPx: 960, splashLongPx: 1600 },
  { name: 'xxxhdpi', scale: 4, splashShortPx: 1280, splashLongPx: 1920 },
] as const;

const androidResources = 'android/app/src/main/res';
const iosAssets = 'ios/App/App/Assets.xcassets';
const iosSplashSidePx = 2732;

function androidDensityTargets(density: (typeof androidDensities)[number]): IconTarget[] {
  const launcherPx = legacyIconDp * density.scale;
  const foregroundPx = adaptiveLayerDp * density.scale;
  const mipmap = `${androidResources}/mipmap-${density.name}`;
  return [
    {
      path: `${mipmap}/ic_launcher.png`,
      widthPx: launcherPx,
      heightPx: launcherPx,
      layout: 'legacySquare',
      transparency: 'alpha',
    },
    {
      path: `${mipmap}/ic_launcher_round.png`,
      widthPx: launcherPx,
      heightPx: launcherPx,
      layout: 'legacyRound',
      transparency: 'alpha',
    },
    {
      path: `${mipmap}/ic_launcher_foreground.png`,
      widthPx: foregroundPx,
      heightPx: foregroundPx,
      layout: 'adaptiveForeground',
      transparency: 'alpha',
    },
    {
      path: `${androidResources}/drawable-port-${density.name}/splash.png`,
      widthPx: density.splashShortPx,
      heightPx: density.splashLongPx,
      layout: 'splash',
      transparency: 'opaque',
    },
    {
      path: `${androidResources}/drawable-land-${density.name}/splash.png`,
      widthPx: density.splashLongPx,
      heightPx: density.splashShortPx,
      layout: 'splash',
      transparency: 'opaque',
    },
  ];
}

/** Every raster the generator writes, at the size its platform slot expects. */
export const iconTargets: readonly IconTarget[] = [
  ...androidDensities.flatMap(androidDensityTargets),
  {
    path: `${androidResources}/drawable/splash.png`,
    widthPx: mdpiDensity.splashLongPx,
    heightPx: mdpiDensity.splashShortPx,
    layout: 'splash',
    transparency: 'opaque',
  },
  {
    path: `${iosAssets}/AppIcon.appiconset/AppIcon-512@2x.png`,
    widthPx: 1024,
    heightPx: 1024,
    layout: 'fullBleedTile',
    // App Store Connect rejects an app icon that has an alpha channel, even a fully opaque one.
    transparency: 'opaque',
  },
  ...['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png'].map(
    (name): IconTarget => ({
      path: `${iosAssets}/Splash.imageset/${name}`,
      widthPx: iosSplashSidePx,
      heightPx: iosSplashSidePx,
      layout: 'aspectFillSplash',
      transparency: 'opaque',
    }),
  ),
  {
    path: 'docs/brand/play-store-icon-512.png',
    widthPx: 512,
    heightPx: 512,
    layout: 'fullBleedTile',
    // Play's listing icon spec is a 32-bit PNG.
    transparency: 'alpha',
  },
];

function backgroundShape(layout: IconLayout, widthPx: number, heightPx: number): string {
  switch (layout) {
    case 'fullBleedTile':
      return `<rect width="${widthPx}" height="${heightPx}" fill="${brandColors.ink}"/>`;
    case 'splash':
    case 'aspectFillSplash':
      return `<rect width="${widthPx}" height="${heightPx}" fill="${brandColors.paper}"/>`;
    case 'legacySquare': {
      const sidePx = roundPx(widthPx * legacyKeylineFraction);
      const insetPx = roundPx((widthPx - sidePx) / 2);
      const cornerPx = roundPx(sidePx * legacySquareCornerFraction);
      return `<rect x="${insetPx}" y="${insetPx}" width="${sidePx}" height="${sidePx}" rx="${cornerPx}" fill="${brandColors.ink}"/>`;
    }
    case 'legacyRound':
      return `<circle cx="${widthPx / 2}" cy="${heightPx / 2}" r="${roundPx((widthPx * legacyKeylineFraction) / 2)}" fill="${brandColors.ink}"/>`;
    case 'adaptiveForeground':
      return '';
    default: {
      const unhandled: never = layout;
      throw new Error(`Unknown icon layout: ${String(unhandled)}`);
    }
  }
}

/** Paper marks on the ink tiles and adaptive layer (its background is the ink colour); an ink mark on the paper splash. */
const markStyles: Readonly<Record<IconLayout, { boxFraction: number; color: string }>> = {
  fullBleedTile: { boxFraction: adaptiveSafeZoneFraction, color: brandColors.paper },
  adaptiveForeground: { boxFraction: adaptiveSafeZoneFraction, color: brandColors.paper },
  legacySquare: {
    boxFraction: adaptiveSafeZoneFraction * legacyKeylineFraction,
    color: brandColors.paper,
  },
  legacyRound: {
    boxFraction: adaptiveSafeZoneFraction * legacyKeylineFraction,
    color: brandColors.paper,
  },
  splash: { boxFraction: splashMarkFraction, color: brandColors.ink },
  aspectFillSplash: { boxFraction: aspectFillSplashMarkFraction, color: brandColors.ink },
};

function roundPx(value: number): number {
  return Math.round(value * 100) / 100;
}

/** One target as an SVG document: its background with the mark centred, mark SVG nested as-is. */
export function composeIconSvg(
  markSvg: string,
  target: Pick<IconTarget, 'widthPx' | 'heightPx' | 'layout'>,
): string {
  const { widthPx, heightPx, layout } = target;
  const markStyle = markStyles[layout];
  const markSidePx = roundPx(Math.min(widthPx, heightPx) * markStyle.boxFraction);
  const placedMark = markSvg.replace(
    '<svg ',
    `<svg x="${roundPx((widthPx - markSidePx) / 2)}" y="${roundPx((heightPx - markSidePx) / 2)}" width="${markSidePx}" height="${markSidePx}" color="${markStyle.color}" `,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${widthPx}" height="${heightPx}" viewBox="0 0 ${widthPx} ${heightPx}">${backgroundShape(layout, widthPx, heightPx)}${placedMark}</svg>`;
}

/** The browser tab icon: the launcher's rounded square, kept as vector. */
export function composeFaviconSvg(markSvg: string): string {
  return `${composeIconSvg(markSvg, { widthPx: 64, heightPx: 64, layout: 'legacySquare' })}\n`;
}

export type RgbaImage = {
  readonly widthPx: number;
  readonly heightPx: number;
  readonly rgba: Uint8Array;
};

function pngChunk(type: string, body: Buffer): Buffer {
  const typeAndBody = Buffer.concat([Buffer.from(type, 'ascii'), body]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(typeAndBody));
  return Buffer.concat([length, typeAndBody, checksum]);
}

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const pngColorTypeRgb = 2;
const pngColorTypeRgba = 6;

function scanlines(image: RgbaImage, channels: 3 | 4): Buffer {
  const rowBytes = image.widthPx * channels;
  const raw = Buffer.alloc((rowBytes + 1) * image.heightPx);
  for (let y = 0; y < image.heightPx; y++) {
    const rowStart = y * (rowBytes + 1);
    for (let x = 0; x < image.widthPx; x++) {
      const source = (y * image.widthPx + x) * 4;
      const destination = rowStart + 1 + x * channels;
      if (channels === 3 && image.rgba[source + 3] !== 255)
        throw new Error(`Opaque PNG has a transparent pixel at ${x},${y}; draw a full background.`);
      for (let channel = 0; channel < channels; channel++)
        raw[destination + channel] = image.rgba[source + channel] ?? 0;
    }
  }
  return raw;
}

/** An 8-bit PNG: RGB without an alpha channel when opaque, RGBA otherwise. */
export function encodePng(image: RgbaImage, transparency: PngTransparency): Buffer {
  const channels = transparency === 'opaque' ? 3 : 4;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(image.widthPx, 0);
  header.writeUInt32BE(image.heightPx, 4);
  header.writeUInt8(8, 8);
  header.writeUInt8(channels === 3 ? pngColorTypeRgb : pngColorTypeRgba, 9);
  return Buffer.concat([
    pngSignature,
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(scanlines(image, channels), { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Android colours the adaptive icon background and the API 31+ launch screen from these. */
export function androidColorsXml(): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by scripts/build/generate-brand-icons.ts -->
<resources>
    <color name="ic_launcher_background">${brandColors.ink}</color>
    <color name="splash_background">${brandColors.paper}</color>
</resources>
`;
}

const previewCellPx = 192;
const previewGapPx = 32;
const previewLabelPx = 150;
const iosCornerFraction = 0.2237;

type PreviewCell = { readonly widthPx: number; readonly heightPx: number; readonly svg: string };

function nestAt(svg: string, x: number, y: number): string {
  return svg.replace('<svg ', `<svg x="${x}" y="${y}" `);
}

function clippedTile(markSvg: string, sidePx: number, cornerFraction: number): PreviewCell {
  const tile = composeIconSvg(markSvg, {
    widthPx: sidePx,
    heightPx: sidePx,
    layout: 'fullBleedTile',
  });
  const cornerPx = sidePx * cornerFraction;
  return {
    widthPx: sidePx,
    heightPx: sidePx,
    svg: `<svg width="${sidePx}" height="${sidePx}"><clipPath id="clip-${sidePx}-${cornerFraction}"><rect width="${sidePx}" height="${sidePx}" rx="${cornerPx}"/></clipPath><g clip-path="url(#clip-${sidePx}-${cornerFraction})">${tile}</g></svg>`,
  };
}

function phoneFrame(screenSvg: string): PreviewCell {
  const widthPx = roundPx(previewCellPx * referencePhoneAspect);
  return {
    widthPx,
    heightPx: previewCellPx,
    svg: `<svg width="${widthPx}" height="${previewCellPx}">${screenSvg}<rect x="0.5" y="0.5" width="${widthPx - 1}" height="${previewCellPx - 1}" rx="12" fill="none" stroke="#c9c6bd"/></svg>`,
  };
}

function androidSplashPhone(markSvg: string): PreviewCell {
  const widthPx = roundPx(previewCellPx * referencePhoneAspect);
  return phoneFrame(
    composeIconSvg(markSvg, { widthPx, heightPx: previewCellPx, layout: 'splash' }),
  );
}

/** The square iOS splash as scaleAspectFill shows it: the centre column of a phone's aspect. */
function iosSplashPhone(markSvg: string): PreviewCell {
  const square = composeIconSvg(markSvg, {
    widthPx: previewCellPx,
    heightPx: previewCellPx,
    layout: 'aspectFillSplash',
  });
  const visibleWidthPx = roundPx(previewCellPx * referencePhoneAspect);
  const cropLeftPx = roundPx((previewCellPx - visibleWidthPx) / 2);
  return phoneFrame(
    `<svg width="${visibleWidthPx}" height="${previewCellPx}" viewBox="${cropLeftPx} 0 ${visibleWidthPx} ${previewCellPx}">${square}</svg>`,
  );
}

function previewCells(markSvg: string): PreviewCell[] {
  return [
    clippedTile(markSvg, previewCellPx, 0.5),
    clippedTile(markSvg, previewCellPx, 0.3),
    clippedTile(markSvg, previewCellPx, iosCornerFraction),
    androidSplashPhone(markSvg),
    iosSplashPhone(markSvg),
    clippedTile(markSvg, 48, 0.5),
    clippedTile(markSvg, 24, legacySquareCornerFraction),
  ];
}

type PreviewRow = { readonly svg: string; readonly widthPx: number };

function previewRow(candidate: MarkCandidate, markSvg: string, rowTop: number): PreviewRow {
  const label = `<text x="${previewGapPx}" y="${rowTop + previewCellPx / 2}" font-family="sans-serif" font-size="20" fill="${brandColors.ink}">${candidate}${candidate === selectedMark ? ' ✓' : ''}</text>`;
  return previewCells(markSvg).reduce<PreviewRow>(
    (row, cell) => ({
      svg: row.svg + nestAt(cell.svg, row.widthPx, rowTop + (previewCellPx - cell.heightPx) / 2),
      widthPx: row.widthPx + cell.widthPx + previewGapPx,
    }),
    { svg: label, widthPx: previewLabelPx },
  );
}

/** Each candidate as Android circle and rounded-square masks, an iOS tile, Android and iOS splashes, and at 48 px and 24 px. */
export function composePreviewSvg(
  candidateMarks: ReadonlyArray<{ readonly candidate: MarkCandidate; readonly svg: string }>,
): string {
  const rows = candidateMarks.map(({ candidate, svg }, rowIndex) =>
    previewRow(candidate, svg, previewGapPx + rowIndex * (previewCellPx + previewGapPx)),
  );
  const widthPx = Math.max(...rows.map(row => row.widthPx));
  const heightPx = previewGapPx + rows.length * (previewCellPx + previewGapPx);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${widthPx}" height="${heightPx}" viewBox="0 0 ${widthPx} ${heightPx}"><rect width="${widthPx}" height="${heightPx}" fill="#ffffff"/>${rows.map(row => row.svg).join('')}</svg>`;
}
