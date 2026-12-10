// A structural parse of the Cloud Logging query language, for tests that build filters offline: there is no
// local or network validator short of running `gcloud logging read` against a project.
//   expression := unary ((AND | OR)? unary)*      unary := NOT unary | '(' expression ')' | comparison

type Token = { kind: 'open' | 'close' | 'and' | 'or' | 'not' | 'comparison'; text: string };

const operatorKinds: Readonly<Record<string, Token['kind']>> = { AND: 'and', OR: 'or', NOT: 'not' };

function quotedEnd(filter: string, openingQuote: number): number {
  for (let i = openingQuote + 1; i < filter.length; i++) {
    if (filter[i] === '\\') i++;
    else if (filter[i] === '"') return i;
  }
  throw new Error(`unterminated string at column ${String(openingQuote + 1)}`);
}

function wordEnd(filter: string, start: number): number {
  let i = start;
  while (i < filter.length && !/[\s()]/.test(filter.charAt(i)))
    i = filter[i] === '"' ? quotedEnd(filter, i) + 1 : i + 1;
  return i;
}

function tokenize(filter: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < filter.length) {
    const character = filter.charAt(i);
    if (/\s/.test(character)) {
      i++;
    } else if (character === '(' || character === ')') {
      tokens.push({ kind: character === '(' ? 'open' : 'close', text: character });
      i++;
    } else {
      const end = wordEnd(filter, i);
      const text = filter.slice(i, end);
      tokens.push({ kind: operatorKinds[text] ?? 'comparison', text });
      i = end;
    }
  }
  return tokens;
}

function describeToken(token: Token | undefined): string {
  return token === undefined ? 'the end' : `'${token.text}'`;
}

/** The first syntax error in a filter, or undefined when it parses. */
export function filterSyntaxError(filter: string): string | undefined {
  let tokens: Token[];
  try {
    tokens = tokenize(filter);
  } catch (error) {
    return error instanceof Error ? error.message : 'unreadable filter';
  }
  const position = { next: 0 };
  const peek = (): Token | undefined => tokens[position.next];

  function unary(): void {
    const token = peek();
    position.next++;
    if (token?.kind === 'not') return unary();
    if (token?.kind === 'comparison') return;
    if (token?.kind !== 'open')
      throw new Error(`an operand was expected, found ${describeToken(token)}`);
    expression();
    const closing = peek();
    position.next++;
    if (closing?.kind !== 'close')
      throw new Error(`')' was expected, found ${describeToken(closing)}`);
  }

  function expression(): void {
    unary();
    for (;;) {
      const token = peek();
      if (token === undefined || token.kind === 'close') return;
      if (token.kind === 'and' || token.kind === 'or') position.next++;
      unary();
    }
  }

  try {
    expression();
    if (position.next < tokens.length) return `unexpected ${describeToken(peek())}`;
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : 'unparseable filter';
  }
}
