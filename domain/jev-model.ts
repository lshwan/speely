/** The one pinned TypeSafe Jev model every server job asks; responses naming another model are rejected. */
export const jevModel = 'jev-1.14.0';

/** A noul at or above this probability counts as yes. */
export const yesThreshold = 0.5;

/** Jev's structured criterion; `examples` gives the model labelled cases to learn from. */
export type JevCriterion = {
  readonly what: string;
  readonly not_for?: string;
  readonly examples: readonly string[];
};

export type JevQuestion =
  | { type: 'noul'; instructions: string }
  | {
      type: 'choice';
      instructions: string;
      criteria: Readonly<Record<string, string | JevCriterion | null>>;
    };

export type JevQuestions = Readonly<Record<string, JevQuestion>>;

/** Reads validated answers by question name; implementations throw when the name or type does not match. */
export type JevAnswerReader = {
  noul(name: string): number;
  choice(name: string): string;
};
