import { describe, expect, it } from 'vitest';
import {
  bootScreenBrightnessLimit,
  screenshotBrightness,
  watchPostEraseBootScreen,
  type PostEraseBootScreen,
} from '../../scripts/device/ios/post-erase-boot-screen';

type Pixel = readonly [blue: number, green: number, red: number];

/** A 32-bit top-down BMP as `simctl io screenshot --type=bmp` writes it, with a 124-byte V4 header. */
function syntheticScreenshot(options: { width: number; height: number; pixel: Pixel }): Buffer {
  const pixelOffset = 14 + 124;
  const pixelBytes = options.width * options.height * 4;
  const bitmap = Buffer.alloc(pixelOffset + pixelBytes);
  bitmap.write('BM', 0, 'latin1');
  bitmap.writeUInt32LE(bitmap.length, 2);
  bitmap.writeUInt32LE(pixelOffset, 10);
  bitmap.writeUInt32LE(124, 14);
  bitmap.writeInt32LE(options.width, 18);
  bitmap.writeInt32LE(-options.height, 22);
  bitmap.writeUInt16LE(1, 26);
  bitmap.writeUInt16LE(32, 28);
  for (let offset = pixelOffset; offset < bitmap.length; offset += 4) {
    const [blue, green, red] = options.pixel;
    bitmap.writeUInt8(blue, offset);
    bitmap.writeUInt8(green, offset + 1);
    bitmap.writeUInt8(red, offset + 2);
    bitmap.writeUInt8(255, offset + 3);
  }
  return bitmap;
}

describe('post-erase boot screen: screenshot brightness', () => {
  it('measures black, white and grey screens on a 0–1 scale, ignoring alpha', () => {
    const size = { width: 40, height: 70 };
    expect(screenshotBrightness(syntheticScreenshot({ ...size, pixel: [0, 0, 0] }))).toBe(0);
    expect(screenshotBrightness(syntheticScreenshot({ ...size, pixel: [255, 255, 255] }))).toBe(1);
    expect(
      screenshotBrightness(syntheticScreenshot({ ...size, pixel: [51, 102, 153] })),
    ).toBeCloseTo(0.4);
  });

  it('refuses an image that is not a 32-bit BMP, or whose pixels overrun it', () => {
    const screenshot = syntheticScreenshot({ width: 4, height: 4, pixel: [0, 0, 0] });
    const png = Buffer.from(screenshot);
    png.write('PN', 0, 'latin1');
    expect(() => screenshotBrightness(png)).toThrow('not a BMP image');

    const twentyFourBit = Buffer.from(screenshot);
    twentyFourBit.writeUInt16LE(24, 28);
    expect(() => screenshotBrightness(twentyFourBit)).toThrow('24-bit pixels, not 32-bit');

    expect(() => screenshotBrightness(screenshot.subarray(0, screenshot.length - 1))).toThrow(
      'do not fit its bytes',
    );
  });
});

/** Feeds a run of screenshot brightnesses to the watch, from the state right after `bootstatus`. */
function watchThrough(brightnesses: readonly number[]): PostEraseBootScreen {
  return brightnesses.reduce(watchPostEraseBootScreen, 'awaited');
}

const homeScreen = 0.59;

const bootScreen = 0.02;

describe('post-erase boot screen: watch', () => {
  it('passes only once the boot screen has come and gone', () => {
    expect(watchThrough([homeScreen, homeScreen])).toBe('awaited');
    expect(watchThrough([homeScreen, bootScreen, bootScreen])).toBe('showing');
    expect(watchThrough([homeScreen, bootScreen, bootScreen, homeScreen])).toBe('passed');
  });

  it('stays passed after a later dark screen, which is no longer the boot screen', () => {
    expect(watchThrough([bootScreen, homeScreen, bootScreen])).toBe('passed');
  });

  it('counts a screen just under the limit as the boot screen, and one at the limit as not', () => {
    expect(watchThrough([bootScreenBrightnessLimit - 0.001])).toBe('showing');
    expect(watchThrough([bootScreenBrightnessLimit])).toBe('awaited');
  });
});
