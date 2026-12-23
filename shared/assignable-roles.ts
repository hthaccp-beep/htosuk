type Person = {id?: string; role?: string; active?: boolean; addedAdmin?: unknown} | null | undefined;

/**
 * The main Admin (owner, 23 Dec 2026). Admins added inside HTOS are stored with addedAdmin: true, which only the
 * server writes; an Admin account without that mark existed before Admins could be added, so it is the main one.
 * Only the main Admin can add, change, switch off or remove other Admins, and no other Admin can touch theirs.
 */
export function isMainAdmin(person: Person): boolean {
  return person?.role === 'CREATOR' && person.active === true && person.addedAdmin !== true;
}

/** May this person change or remove that existing Admin account? Everyone still edits their own details separately. */
export function canManageAdmin(actor: Person, target: Person): boolean {
  return isMainAdmin(actor) && target?.role === 'CREATOR' && target.addedAdmin === true;
}

/**
 * Role ids to offer in the Staff settings form. Must match checkUserAdminPermission on the server.
 * target is the saved account being edited, or null for a new person.
 */
export function assignableRoleIds(actor: Person, target?: Person): string[] {
  if (!actor || actor.active !== true) return [];
  if (actor.role === 'CREATOR') {
    if (isMainAdmin(actor)) return ['CREATOR', 'GM', 'MANAGER', 'STAFF'];
    return target?.role === 'CREATOR' ? ['CREATOR'] : ['GM', 'MANAGER', 'STAFF'];
  }
  if (actor.role === 'GM') return ['MANAGER', 'STAFF'];
  if (actor.role === 'MANAGER') return ['STAFF'];
  return [];
}
