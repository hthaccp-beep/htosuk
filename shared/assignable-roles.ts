type Person = {role?: string; active?: boolean} | null | undefined;

/**
 * Role ids to offer in the Staff settings form. Must match checkUserAdminPermission on the server:
 * nobody can give the owner (CREATOR, shown as "Admin") role, and an existing owner cannot be given another one.
 * Before 9.112 "Admin" was offered to the owner for new people and every save was refused.
 */
export function assignableRoleIds(actor: Person, target?: {id?: string; role?: string} | null): string[] {
  if (!actor || actor.active !== true) return [];
  if (actor.role === 'CREATOR') return target?.id && target.role === 'CREATOR' ? ['CREATOR'] : ['GM', 'MANAGER', 'STAFF'];
  if (actor.role === 'GM') return ['MANAGER', 'STAFF'];
  if (actor.role === 'MANAGER') return ['STAFF'];
  return [];
}
