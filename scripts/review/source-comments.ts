/** Characters after which a `/` starts a regular expression rather than a division. */
const regexPrecedingCharacters = new Set([
  '',
  '(',
  ',',
  '=',
  ':',
  '[',
  '!',
  '&',
  '|',
  '?',
  '{',
  '}',
  ';',
  '+',
  '-',
  '*',
  '%',
  '<',
  '>',
  '~',
  '^',
]);

const regexPrecedingKeywords = /\b(return|typeof|case|do|else|in|of|void|yield|await)\s*$/;

type ScanState = { source: string; output: string[]; index: number };

function blank(text: string): string {
  return text.replace(/[^\n]/g, ' ');
}

function skipQuoted(state: ScanState, quote: string): void {
  const start = state.index;
  state.index++;
  while (state.index < state.source.length && state.source[state.index] !== quote) {
    if (state.source[state.index] === '\\') state.index++;
    else if (quote !== '`' && state.source[state.index] === '\n') break;
    state.index++;
  }
  state.index++;
  state.output.push(state.source.slice(start, state.index));
}

function skipRegex(state: ScanState): void {
  const start = state.index;
  let inClass = false;
  state.index++;
  while (state.index < state.source.length && state.source[state.index] !== '\n') {
    const character = state.source[state.index];
    if (character === '\\') state.index++;
    else if (character === '[') inClass = true;
    else if (character === ']') inClass = false;
    else if (character === '/' && !inClass) break;
    state.index++;
  }
  state.index++;
  state.output.push(state.source.slice(start, state.index));
}

function startsRegex(state: ScanState): boolean {
  const before = state.output.join('').trimEnd();
  return regexPrecedingCharacters.has(before.slice(-1)) || regexPrecedingKeywords.test(before);
}

/**
 * The source with every comment replaced by spaces, newlines kept so line numbers still match. Strings, template
 * literals and regular expressions are left whole, so a `//` inside them is not taken for a comment. JSX text is
 * not tracked: a URL written as text (`<a>https://…</a>`) blanks the rest of its line.
 */
export function blankComments(source: string): string {
  const state: ScanState = { source, output: [], index: 0 };
  while (state.index < source.length) {
    const character = source[state.index];
    const next = source[state.index + 1];
    if (character === '"' || character === "'" || character === '`') {
      skipQuoted(state, character);
      continue;
    }
    if (character === '/' && next === '/') {
      const end = source.indexOf('\n', state.index);
      const stop = end === -1 ? source.length : end;
      state.output.push(blank(source.slice(state.index, stop)));
      state.index = stop;
      continue;
    }
    if (character === '/' && next === '*') {
      const end = source.indexOf('*/', state.index + 2);
      const stop = end === -1 ? source.length : end + 2;
      state.output.push(blank(source.slice(state.index, stop)));
      state.index = stop;
      continue;
    }
    if (character === '/' && startsRegex(state)) {
      skipRegex(state);
      continue;
    }
    state.output.push(character);
    state.index++;
  }
  return state.output.join('');
}
