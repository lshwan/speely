import { z } from 'zod';

// Which resources a staging down destroys, read from `terraform state pull`: everything except the
// resources kept between runs and whatever they depend on.

const terraformStateSchema = z.object({
  resources: z.array(
    z.object({
      module: z.string().optional(),
      mode: z.enum(['managed', 'data']),
      type: z.string(),
      name: z.string(),
      instances: z.array(z.object({ dependencies: z.array(z.string()).optional() })),
    }),
  ),
});

export type TerraformState = z.infer<typeof terraformStateSchema>;

type StateResource = TerraformState['resources'][number];

export function parseTerraformState(stateJson: string): TerraformState {
  return terraformStateSchema.parse(JSON.parse(stateJson));
}

function resourceAddress(resource: StateResource): string {
  const address = `${resource.type}.${resource.name}`;
  if (resource.mode === 'data') return `data.${address}`;
  return resource.module ? `${resource.module}.${address}` : address;
}

/** The kept addresses plus everything they depend on, transitively. */
function keptClosure(state: TerraformState, keptAddresses: readonly string[]): ReadonlySet<string> {
  const dependenciesByAddress = new Map(
    state.resources.map(resource => [
      resourceAddress(resource),
      resource.instances.flatMap(instance => instance.dependencies ?? []),
    ]),
  );
  const kept = new Set<string>();
  const pending = [...keptAddresses];
  for (let address = pending.pop(); address !== undefined; address = pending.pop()) {
    if (kept.has(address)) continue;
    kept.add(address);
    pending.push(...(dependenciesByAddress.get(address) ?? []));
  }
  return kept;
}

/**
 * The managed resources `terraform destroy -target` may remove without taking a kept one with it:
 * destroying a dependency of a kept resource would destroy that resource too.
 */
export function billableDestroyTargets(
  state: TerraformState,
  keptAddresses: readonly string[],
): string[] {
  const kept = keptClosure(state, keptAddresses);
  return state.resources
    .filter(resource => resource.mode === 'managed')
    .map(resourceAddress)
    .filter(address => !kept.has(address));
}
