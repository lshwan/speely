import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const stylesDirectory = 'app/styles';
const tokenFile = 'tokens.css';
const textFloorPx = 11;

type Declaration = { file: string; property: string; value: string };

function readDeclarations(file: string): Declaration[] {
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
  .flatMap(file => readDeclarations(file));
const colorFunction = /\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\(/i;
const hexColor = /#[0-9a-f]{3,8}\b/i;
const colorLonghand =
  /^(color|background-color|border(-(top|right|bottom|left|block|inline))?-color|outline-color|accent-color|caret-color|text-decoration-color|column-rule-color|fill|stroke)$/;
const colorKeywords: ReadonlySet<string> = new Set([
  'transparent',
  'currentcolor',
  'inherit',
  'initial',
  'unset',
  'revert',
  'none',
]);
const namedColors: ReadonlySet<string> = new Set([
  'aliceblue',
  'antiquewhite',
  'aqua',
  'aquamarine',
  'azure',
  'beige',
  'bisque',
  'black',
  'blanchedalmond',
  'blue',
  'blueviolet',
  'brown',
  'burlywood',
  'cadetblue',
  'chartreuse',
  'chocolate',
  'coral',
  'cornflowerblue',
  'cornsilk',
  'crimson',
  'cyan',
  'darkblue',
  'darkcyan',
  'darkgoldenrod',
  'darkgray',
  'darkgreen',
  'darkgrey',
  'darkkhaki',
  'darkmagenta',
  'darkolivegreen',
  'darkorange',
  'darkorchid',
  'darkred',
  'darksalmon',
  'darkseagreen',
  'darkslateblue',
  'darkslategray',
  'darkslategrey',
  'darkturquoise',
  'darkviolet',
  'deeppink',
  'deepskyblue',
  'dimgray',
  'dimgrey',
  'dodgerblue',
  'firebrick',
  'floralwhite',
  'forestgreen',
  'fuchsia',
  'gainsboro',
  'ghostwhite',
  'gold',
  'goldenrod',
  'gray',
  'green',
  'greenyellow',
  'grey',
  'honeydew',
  'hotpink',
  'indianred',
  'indigo',
  'ivory',
  'khaki',
  'lavender',
  'lavenderblush',
  'lawngreen',
  'lemonchiffon',
  'lightblue',
  'lightcoral',
  'lightcyan',
  'lightgoldenrodyellow',
  'lightgray',
  'lightgreen',
  'lightgrey',
  'lightpink',
  'lightsalmon',
  'lightseagreen',
  'lightskyblue',
  'lightslategray',
  'lightslategrey',
  'lightsteelblue',
  'lightyellow',
  'lime',
  'limegreen',
  'linen',
  'magenta',
  'maroon',
  'mediumaquamarine',
  'mediumblue',
  'mediumorchid',
  'mediumpurple',
  'mediumseagreen',
  'mediumslateblue',
  'mediumspringgreen',
  'mediumturquoise',
  'mediumvioletred',
  'midnightblue',
  'mintcream',
  'mistyrose',
  'moccasin',
  'navajowhite',
  'navy',
  'oldlace',
  'olive',
  'olivedrab',
  'orange',
  'orangered',
  'orchid',
  'palegoldenrod',
  'palegreen',
  'paleturquoise',
  'palevioletred',
  'papayawhip',
  'peachpuff',
  'peru',
  'pink',
  'plum',
  'powderblue',
  'purple',
  'rebeccapurple',
  'red',
  'rosybrown',
  'royalblue',
  'saddlebrown',
  'salmon',
  'sandybrown',
  'seagreen',
  'seashell',
  'sienna',
  'silver',
  'skyblue',
  'slateblue',
  'slategray',
  'slategrey',
  'snow',
  'springgreen',
  'steelblue',
  'tan',
  'teal',
  'thistle',
  'tomato',
  'turquoise',
  'violet',
  'wheat',
  'white',
  'whitesmoke',
  'yellow',
  'yellowgreen',
]);

function splitIntoWords(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[\s,()/]+/)
    .filter(word => word !== '');
}

/** A colour longhand may hold only token references and colour keywords, in any list. */
function isTokenOnlyColor(value: string): boolean {
  const rest = value.replace(/var\(--[\w-]+\)/g, ' ');
  return splitIntoWords(rest).every(word => colorKeywords.has(word));
}

function hasColorLiteral({ property, value }: Declaration): boolean {
  if (hexColor.test(value) || colorFunction.test(value)) return true;
  if (splitIntoWords(value).some(word => namedColors.has(word))) return true;
  return colorLonghand.test(property) && !isTokenOnlyColor(value);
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
    const steps = readDeclarations(tokenPath).filter(declaration =>
      declaration.property.startsWith('--text-'),
    );
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) {
      const sizePx = Number(/^(\d+)px$/.exec(step.value)?.[1]);
      expect(sizePx, `${step.property}: ${step.value}`).toBeGreaterThanOrEqual(textFloorPx);
    }
  });
});
