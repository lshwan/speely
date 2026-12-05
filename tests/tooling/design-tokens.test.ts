import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const stylesDirectory = 'app/styles';
const tokenFile = 'tokens.css';
const textFloorPx = 11;

type Declaration = { file: string; property: string; value: string };

function declarationsOf(file: string): Declaration[] {
  const source = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  return [...source.matchAll(/([-\w]+)\s*:\s*([^;{}]+?)\s*(?=[;}])/g)].map(match => ({
    file,
    property: match[1] ?? '',
    value: match[2] ?? '',
  }));
}

const tokenPath = `${stylesDirectory}/${tokenFile}`;
const appStyleFiles = readdirSync('app', { recursive: true, encoding: 'utf8' })
  .filter(file => file.endsWith('.css'))
  .map(file => `app/${file}`);
const areaDeclarations = appStyleFiles
  .filter(file => file !== tokenPath)
  .flatMap(file => declarationsOf(file));
const rawColor = /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i;
const colorLonghand =
  /^(color|background-color|border(-(top|right|bottom|left))?-color|outline-color|accent-color|caret-color|text-decoration-color|fill|stroke)$/;
const colorKeyword = /^(var\(--[\w-]+\)|transparent|currentcolor|inherit|initial|unset|none)$/i;
const namedColorInShorthand =
  /(^|\s)(white|black|red|green|blue|gray|grey|silver|yellow|orange|pink|purple|brown|beige|ivory|navy|teal|olive|maroon)(\s|$)/i;

function hasColorLiteral({ property, value }: Declaration): boolean {
  if (rawColor.test(value) || namedColorInShorthand.test(value)) return true;
  return colorLonghand.test(property) && !colorKeyword.test(value);
}

describe('design tokens', () => {
  it('keeps colour literals in the token file', () => {
    const literals = areaDeclarations
      .filter(hasColorLiteral)
      .map(({ file, property, value }) => `${file} ${property}: ${value}`);
    expect(literals, `use a colour token from ${tokenPath}`).toEqual([]);
  });

  it('sizes text only from the type scale', () => {
    const literals = areaDeclarations
      .filter(
        ({ property, value }) =>
          (property === 'font-size' && !/^var\(--text-[\w-]+\)$/.test(value)) ||
          (property === 'font' && /\d/.test(value)),
      )
      .map(({ file, property, value }) => `${file} ${property}: ${value}`);
    expect(literals, `use a --text-* step from ${tokenPath}`).toEqual([]);
  });

  it(`keeps every type step at ${textFloorPx}px or more`, () => {
    const steps = declarationsOf(tokenPath).filter(declaration =>
      declaration.property.startsWith('--text-'),
    );
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) {
      const sizePx = Number(/^(\d+)px$/.exec(step.value)?.[1]);
      expect(sizePx, `${step.property}: ${step.value}`).toBeGreaterThanOrEqual(textFloorPx);
    }
  });
});
