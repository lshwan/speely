export type WidgetInk = 'tuned' | 'black' | 'white';

// app/style.css darkens its muted text until it reaches 4.5:1 on its darkest light surface (#dbe5cd).
const tunedSurfaceLuminance = relativeLuminance('#dbe5cd');

const blackLuminance = 0;

const whiteLuminance = 1;

/** WCAG 2 relative luminance of a `#rrggbb` colour. */
export function relativeLuminance(hexColor: string): number {
  const channels = [1, 3, 5].map(start => Number.parseInt(hexColor.slice(start, start + 2), 16));
  const [red, green, blue] = channels.map(channel => {
    const scaled = channel / 255;
    return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function contrastRatio(firstLuminance: number, secondLuminance: number): number {
  const lighter = Math.max(firstLuminance, secondLuminance);
  const darker = Math.min(firstLuminance, secondLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Text colour for a widget painted with a user- or Jev-chosen background. */
export function widgetInk(backgroundColor: string): WidgetInk {
  const background = relativeLuminance(backgroundColor);
  if (background >= tunedSurfaceLuminance) return 'tuned';
  const onBlack = contrastRatio(background, blackLuminance);
  const onWhite = contrastRatio(background, whiteLuminance);
  return onBlack >= onWhite ? 'black' : 'white';
}
