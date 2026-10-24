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

// Free to keep: enabling an API costs nothing, and disable_on_destroy is off in apis.tf.
const keepableDependencyPrefix = 'google_project_service.';

export type DestroyPlan =
  | { readonly type: 'targets'; readonly addresses: readonly string[] }
  | { readonly type: 'unkept-dependencies'; readonly addresses: readonly string[] };

/**
 * The managed resources `terraform destroy -target` may remove without taking a kept one with it,
 * or, when a kept resource depends on a resource that is neither kept nor an API, those resources:
 * keeping them silently would leave them, billable or not, through every down.
 */
export function billableDestroyTargets(
  state: TerraformState,
  keptAddresses: readonly string[],
): DestroyPlan {
  const kept = keptClosure(state, keptAddresses);
  const managedAddresses = state.resources
    .filter(resource => resource.mode === 'managed')
    .map(resourceAddress);
  const unkeptDependencies = managedAddresses.filter(
    address =>
      kept.has(address) &&
      !keptAddresses.includes(address) &&
      !address.startsWith(keepableDependencyPrefix),
  );
  if (unkeptDependencies.length > 0) {
    return { type: 'unkept-dependencies', addresses: unkeptDependencies };
  }
  return { type: 'targets', addresses: managedAddresses.filter(address => !kept.has(address)) };
}
