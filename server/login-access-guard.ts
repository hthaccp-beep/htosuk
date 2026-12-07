// Server checks for usernames, Orders / HACCP / Menu ticks and 6-digit PINs (owner, 7 Dec 2026).
import {checkUserActionPermission} from './order-authorization.ts';
import {cleanTicks,currentTicks,moduleOpen,MODULE_LABELS,type ModuleId} from '../shared/workspace-access.ts';
import {isPin,passwordProblem,pinAllowed,signInAddress,usernameProblem} from '../shared/login-rules.ts';

type Profile = {id?: string; role: string; active?: boolean; workspaces?: unknown; pinLogin?: unknown; permissionMode?: unknown; customPermissions?: unknown; [key: string]: unknown};
export class LoginAccessError extends Error { status: number; constructor(message: string, status = 400) { super(message); this.status = status; } }
const fail = (message: string, status = 400): never => { throw new LoginAccessError(message, status); };

/** The username typed in Staff settings, cleaned, with its hidden sign-in address. */
export function usernameLogin(value: unknown): {loginName: string; email: string} {
  if (typeof value !== 'string') return fail('Enter a username.');
  const problem = usernameProblem(value);
  if (problem) return fail(problem);
  const loginName = value.trim().toLowerCase();
  return {loginName, email: signInAddress(loginName)};
}

/**
 * Ticks a requester may give: the owner and GMs any; others only workspaces they can open themselves,
 * and never Menu (Menu permissions stay with the owner or GM). Nobody but the owner changes their own ticks.
 */
export function checkTicksChange(requester: Profile, existing: Profile | null, value: unknown): ModuleId[] | undefined {
  if (value === undefined) return undefined;
  const next = cleanTicks(value);
  if (!next) return fail('Choose which workspaces this person can open: Orders, HACCP or Menu.');
  const before = existing ? currentTicks(existing) : [];
  const changed = (['orders', 'kitchen', 'menu'] as ModuleId[]).filter(id => before.includes(id) !== next.includes(id));
  if (!changed.length && existing && Array.isArray(existing.workspaces)) return next;
  if (existing && requester.id === existing.id && requester.role !== 'CREATOR' && changed.length) return fail('Ask the workspace owner or GM to change which workspaces you can open.', 403);
  if (requester.role === 'CREATOR' || requester.role === 'GM') return next;
  for (const id of changed) {
    if (id === 'menu') return fail('Only the workspace owner or GM can give or remove Menu access.', 403);
    if (!moduleOpen(requester, id)) return fail(`You cannot give ${MODULE_LABELS[id]} access because it is not ticked for you.`, 403);
  }
  return next;
}

/** True when this person, with these ticks and permissions, may sign in with a 6-digit PIN. */
export function canUsePin(person: Profile, roles?: Record<string, string[]>): boolean {
  const user = {...person, active: true} as any;
  return pinAllowed(String(person.role || ''), p => checkUserActionPermission(user, p, roles));
}

/**
 * Checks a new password or PIN against the person's resulting access.
 * Returns the pinLogin flag to store, or undefined when the password is not changing.
 */
export function checkPassword(result: Profile, password: string | undefined, roles?: Record<string, string[]>): boolean | undefined {
  const pinOk = canUsePin(result, roles);
  if (password === undefined) {
    if (result.pinLogin === true && !pinOk) fail(`${String(result.displayName || 'This person')} signs in with a PIN. Give them a password of at least 8 characters in the same save before giving them this access.`);
    return undefined;
  }
  const problem = passwordProblem(password, pinOk);
  if (problem) fail(problem);
  return isPin(password);
}
