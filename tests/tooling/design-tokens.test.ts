import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const stylesDirectory = 'app/styles';
const tokenFile = 'tokens.css';
const textFloorPx = 11;

type Declaration = { file: string; property: string; value: string };

function declarationsOf(file: string): Declaration[] {
  const source = readFileSync(`${stylesDirectory}/${file}`, 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  );
  return [...source.matchAll(/([-\w]+)\s*:\s*([^;{}]+?)\s*(?=[;}])/g)].map(match => ({
    file,
    property: match[1] ?? '',
    value: match[2] ?? '',
  }));
}

const styleFiles = readdirSync(stylesDirectory).filter(file => file.endsWith('.css'));
const areaDeclarations = styleFiles
  .filter(file => file !== tokenFile)
  .flatMap(file => declarationsOf(file));
const rawColor = /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?)\(|(^|\s)(white|black)(\s|$)/i;

describe('design tokens', () => {
  it('keeps colour literals in the token file', () => {
    const literals = areaDeclarations
      .filter(declaration => rawColor.test(declaration.value))
      .map(({ file, property, value }) => `${file} ${property}: ${value}`);
    expect(literals, `use a colour token from ${stylesDirectory}/${tokenFile}`).toEqual([]);
  });

  it('sizes text only from the type scale', () => {
    const literals = areaDeclarations
      .filter(declaration => declaration.property === 'font-size')
      .filter(declaration => !/^var\(--text-[\w-]+\)$/.test(declaration.value))
      .map(({ file, value }) => `${file} font-size: ${value}`);
    expect(literals, `use a --text-* step from ${stylesDirectory}/${tokenFile}`).toEqual([]);
  });

  it(`keeps every type step at ${textFloorPx}px or more`, () => {
    const steps = declarationsOf(tokenFile).filter(declaration =>
      declaration.property.startsWith('--text-'),
    );
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) {
      const sizePx = Number(/^(\d+)px$/.exec(step.value)?.[1]);
      expect(sizePx, `${step.property}: ${step.value}`).toBeGreaterThanOrEqual(textFloorPx);
    }
  });
});
