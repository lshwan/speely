export type TeardownFailure = { label: string; message: string };

/** Undo steps registered as setup goes; run in reverse, every one of them, whatever failed before. */
export type Teardown = {
  defer: (label: string, step: () => Promise<void>) => void;
  run: () => Promise<ReadonlyArray<TeardownFailure>>;
};

export function createTeardown(): Teardown {
  const steps: { label: string; step: () => Promise<void> }[] = [];
  return {
    defer: (label, step) => {
      steps.push({ label, step });
    },
    run: async () => {
      const failures: TeardownFailure[] = [];
      for (const { label, step } of steps.splice(0).reverse()) {
        try {
          await step();
        } catch (error) {
          failures.push({ label, message: error instanceof Error ? error.message : String(error) });
        }
      }
      return failures;
    },
  };
}
