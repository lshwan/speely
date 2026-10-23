import { expect, it } from 'vitest';
import { dashboardSchema } from '../../domain/contracts';
import { template } from '../../domain/templates';
import { contrastRatio, relativeLuminance, widgetInk } from '../../domain/widget-ink';

const inkLuminance = { black: 0, white: 1 } as const;

it('keeps the stylesheet text on every template widget colour and the darkest tuned surface', () => {
  const templateColors = dashboardSchema.shape.theme.options.flatMap(theme =>
    template(theme).widgets.map(widget => widget.color),
  );
  for (const background of [...new Set(templateColors), '#dbe5cd'])
    expect(widgetInk(background)).toBe('tuned');
});

it('switches to black or white ink at 4.5:1 or more on any darker background', () => {
  expect(widgetInk('#2b2f3a')).toBe('white');
  expect(widgetInk('#000000')).toBe('white');
  expect(widgetInk('#a8b993')).toBe('black');

  for (let level = 0; level < 256; level += 3) {
    const channel = level.toString(16).padStart(2, '0');
    for (const background of [`#${channel}${channel}${channel}`, `#${channel}4080`]) {
      const ink = widgetInk(background);
      if (ink === 'tuned') continue;
      expect(contrastRatio(relativeLuminance(background), inkLuminance[ink])).toBeGreaterThan(4.5);
    }
  }
});
