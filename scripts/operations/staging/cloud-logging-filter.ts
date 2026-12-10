import { z } from 'zod';

// Builds Cloud Logging filters from clauses. Every operand is parenthesised: the query language binds OR
// tighter than AND, and an operand that renders empty would leave a dangling operator Cloud Logging refuses.

const traceIdPattern = /^[0-9a-f]{32}$/;

function joined(clauses: readonly string[], operator: 'AND' | 'OR'): string {
  // An empty AND would match every entry and an empty OR none: either silently changes what a check reads.
  if (clauses.length === 0)
    throw new Error(`A Cloud Logging ${operator} needs at least one clause`);
  if (clauses.some(clause => clause.trim().length === 0))
    throw new Error(`A Cloud Logging ${operator} got an empty clause`);
  return clauses.map(clause => `(${clause})`).join(` ${operator} `);
}

/** Matches entries every clause matches. */
export function allOf(clauses: readonly string[]): string {
  return joined(clauses, 'AND');
}

/** Matches entries any clause matches. */
export function anyOf(clauses: readonly string[]): string {
  return joined(clauses, 'OR');
}

export function negated(clause: string): string {
  return `NOT ${joined([clause], 'AND')}`;
}

/** Entries logged at or after an ISO timestamp; anything else is refused before it reaches the filter. */
export function loggedSince(since: string): string {
  return `timestamp>="${z.iso.datetime({ offset: true }).parse(since)}"`;
}

/** Entries logged inside a window, both ends included. */
export function loggedWithin({ from, to }: { from: string; to: string }): string {
  return allOf([loggedSince(from), `timestamp<="${z.iso.datetime({ offset: true }).parse(to)}"`]);
}

/** Whether a value has the shape of the trace id the server sends in x-trace-id. */
export function isTraceId(value: string): boolean {
  return traceIdPattern.test(value);
}

/** Entries carrying a trace id. */
export function tracedAs(traceId: string): string {
  if (!isTraceId(traceId)) throw new Error('The trace id is not 32 hex digits');
  return `trace:"${traceId}"`;
}
