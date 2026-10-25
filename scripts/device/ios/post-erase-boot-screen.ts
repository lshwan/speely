/**
 * Where an erased simulator's one late boot screen stands. After an erase, iOS 18 draws its Apple-logo
 * boot screen once more, over whatever app is open, about 35–55 s after `simctl bootstatus` returns, for
 * about two seconds; taps in that window are lost.
 */
export type PostEraseBootScreen = 'awaited' | 'showing' | 'passed';

/** Below this mean brightness the screen is the black boot screen; the home screen measures about 0.6. */
export const bootScreenBrightnessLimit = 0.1;

const bitmapPixelOffsetField = 10;

const bitmapWidthField = 18;

const bitmapHeightField = 22;

const bitmapBitsPerPixelField = 28;

const bytesPerPixel = 4;

/** Every 16th pixel of every 16th row: thousands of samples on a phone screen. */
const pixelSampleStride = 16;

/**
 * Mean brightness, from 0 (black) to 1 (white), of a `simctl io screenshot --type=bmp` image, whose
 * pixels are 32-bit with the colour channels in the first three bytes.
 */
export function screenshotBrightness(bitmap: Buffer): number {
  if (bitmap.toString('latin1', 0, 2) !== 'BM')
    throw new Error('The screenshot is not a BMP image');
  const bitsPerPixel = bitmap.readUInt16LE(bitmapBitsPerPixelField);
  if (bitsPerPixel !== bytesPerPixel * 8)
    throw new Error(`The screenshot has ${String(bitsPerPixel)}-bit pixels, not 32-bit`);
  const pixelOffset = bitmap.readUInt32LE(bitmapPixelOffsetField);
  const width = bitmap.readInt32LE(bitmapWidthField);
  // A negative height only marks rows stored top-down; the mean does not depend on row order.
  const height = Math.abs(bitmap.readInt32LE(bitmapHeightField));
  if (width <= 0 || height === 0 || pixelOffset + width * height * bytesPerPixel > bitmap.length)
    throw new Error(
      `The screenshot's ${String(width)}×${String(height)} pixels do not fit its bytes`,
    );

  let channelTotal = 0;
  let channelCount = 0;
  for (let y = 0; y < height; y += pixelSampleStride)
    for (let x = 0; x < width; x += pixelSampleStride) {
      const pixel = pixelOffset + (y * width + x) * bytesPerPixel;
      channelTotal +=
        bitmap.readUInt8(pixel) + bitmap.readUInt8(pixel + 1) + bitmap.readUInt8(pixel + 2);
      channelCount += 3;
    }
  return channelTotal / (channelCount * 255);
}

/** The next state after one more screenshot: the boot screen has passed once it went dark and came back. */
export function watchPostEraseBootScreen(
  previous: PostEraseBootScreen,
  brightness: number,
): PostEraseBootScreen {
  const isBootScreen = brightness < bootScreenBrightnessLimit;
  switch (previous) {
    case 'awaited':
      return isBootScreen ? 'showing' : 'awaited';
    case 'showing':
      return isBootScreen ? 'showing' : 'passed';
    case 'passed':
      return 'passed';
    default: {
      const unhandled: never = previous;
      throw new Error(`Unknown boot screen state ${String(unhandled)}`);
    }
  }
}
