const key = (ownerId: string) => `speely-selected-group:${ownerId}`;

// A tab preference, never an authorization source. Only /me memberships qualify.
export function selectedGroup(ownerId: string, groups: { id: string }[], current: string) {
  if (groups.some(g => g.id === current)) return current;

  try {
    const saved = sessionStorage.getItem(key(ownerId));
    if (groups.some(g => g.id === saved)) return saved!;
  } catch {}

  return groups[0]?.id ?? '';
}

export function rememberSelectedGroup(ownerId: string, groupId: string) {
  try {
    sessionStorage.setItem(key(ownerId), groupId);
  } catch {}
}

export function forgetSelectedGroup(ownerId: string) {
  try {
    sessionStorage.removeItem(key(ownerId));
  } catch {}
}
