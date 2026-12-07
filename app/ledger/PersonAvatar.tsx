/** A member's first letter in a circle, or a dashed one when nobody is set. */
export function PersonAvatar({ name }: { name: string | null }) {
  if (name === null) return <span className="avatar person-avatar is-unset">?</span>;
  return <span className="avatar person-avatar">{Array.from(name)[0] ?? '?'}</span>;
}
