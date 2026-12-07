/**
 * Builds llama.cpp GBNF for JSON output. Uses only the syntax the shipped
 * runtimes (wllama, the Android plugin, capacitor-llama) already accept.
 */

/** Whitespace between JSON tokens: none, or one optional space after `:` and `,` for copying literal text. */
type JsonSpacing = 'compact' | 'spaced';

type JsonField = {
  readonly key: string;
  readonly value: string;
  readonly optional?: true;
};

const stringCharacterRule = 'json-char';

const stringCharacter = String.raw`[^"\\\x7F\x00-\x1F] | "\\" ["\\/bfnrt] | "\\u" [0-9a-fA-F]{4}`;

function gbnfLiteral(text: string): string {
  return `"${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

function jsonLiteral(value: string | number | null): string {
  return gbnfLiteral(JSON.stringify(value));
}

export const jsonNull = jsonLiteral(null);

function jsonOneOf(alternatives: readonly string[]): string {
  if (alternatives.length === 0)
    throw new RangeError('A grammar choice needs at least one alternative');
  if (alternatives.length === 1) return alternatives[0];
  return `( ${alternatives.join(' | ')} )`;
}

export function jsonEnum(values: readonly string[]): string {
  return jsonOneOf(values.map(jsonLiteral));
}

export function jsonNullable(expression: string): string {
  return jsonOneOf([expression, jsonNull]);
}

export function jsonString(bounds: { minLength: number; maxLength: number }): string {
  return `"\\"" ${stringCharacterRule}{${bounds.minLength},${bounds.maxLength}} "\\""`;
}

/** Exactly these integers, written out. */
export function jsonIntegers(values: readonly number[]): string {
  if (!values.every(Number.isInteger)) throw new RangeError('Invalid integer choice');
  return jsonOneOf(values.map(integer => gbnfLiteral(String(integer))));
}

/** Every integer in the range, written out: the ranges used here are small. */
export function jsonIntegerRange(minimum: number, maximum: number): string {
  if (!Number.isInteger(minimum) || !Number.isInteger(maximum) || minimum > maximum)
    throw new RangeError('Invalid integer range');
  return jsonIntegers(
    Array.from({ length: maximum - minimum + 1 }, (_, offset) => minimum + offset),
  );
}

export function jsonPositiveInteger(maximumDigits: number): string {
  return `[1-9] [0-9]{0,${maximumDigits - 1}}`;
}

/** A string whose characters between the quotes are given as raw GBNF, e.g. a colour or a date pattern. */
export function jsonPatternString(pattern: string): string {
  return `"\\"" ${pattern} "\\""`;
}

export function jsonStructure(spacing: JsonSpacing): {
  object: (fields: readonly JsonField[]) => string;
  array: (item: string, bounds: { minItems: number; maxItems: number }) => string;
} {
  const space = spacing === 'spaced' ? ' " "?' : '';
  const colon = `":"${space}`;
  const comma = `","${space}`;

  return {
    object: fields => {
      if (fields[0]?.optional) throw new RangeError('The first object field cannot be optional');

      const members = fields.map((field, index) => {
        const member = `${index === 0 ? '' : comma + ' '}${jsonLiteral(field.key)} ${colon} ${field.value}`;
        return field.optional ? `( ${member} )?` : member;
      });

      return `"{" ${members.join(' ')} "}"`;
    },

    array: (item, bounds) => {
      if (bounds.minItems < 1 || bounds.maxItems < bounds.minItems)
        throw new RangeError('Invalid array bounds');
      return `"[" ${item} ( ${comma} ${item} ){${bounds.minItems - 1},${bounds.maxItems - 1}} "]"`;
    },
  };
}

/** The full grammar text: `root` plus named rules that expressions may reference. */
export function jsonGrammar(root: string, rules: Readonly<Record<string, string>> = {}): string {
  const named = Object.entries(rules).map(([name, expression]) => `${name} ::= ${expression}`);
  return [`root ::= ${root}`, ...named, `${stringCharacterRule} ::= ${stringCharacter}`].join('\n');
}
