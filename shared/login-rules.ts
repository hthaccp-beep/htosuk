// Sign-in names and password rules. Owner decision, 7 Dec 2026:
// staff may sign in with a short username instead of an email, and HACCP-only or ordinary
// ordering staff may use a 6-digit PIN. The owner, GMs and anyone who approves, manages
// or opens Settings keeps a full password.

/**
 * Usernames become a hidden sign-in address on this domain. It sits under the app's own
 * Vercel address, which nobody else can register and which receives no mail, so a
 * "forgot password" email for a hidden address can never reach a stranger.
 */
export const USERNAME_LOGIN_DOMAIN = 'staff.htosuk.vercel.app';
const USERNAME_PATTERN = /^[a-z0-9](?:[a-z0-9._-]{1,28}[a-z0-9])$/;

export function usernameProblem(raw: string): string | null {
  const name = raw.trim().toLowerCase();
  if (name.length < 3) return 'Usernames need at least 3 characters.';
  if (name.length > 30) return 'Usernames can have at most 30 characters.';
  if (!USERNAME_PATTERN.test(name) || /[._-]{2}/.test(name)) return 'Use letters, numbers and single dots, dashes or underscores, for example sam.soho.';
  return null;
}

/** Turns what someone typed in the sign-in box into the address Firebase signs in with. */
export function signInAddress(typed: string): string {
  const value = typed.trim().toLowerCase();
  return value.includes('@') ? value : `${value}@${USERNAME_LOGIN_DOMAIN}`;
}

export function isUsernameAddress(address: unknown): boolean {
  return typeof address === 'string' && address.toLowerCase().endsWith('@' + USERNAME_LOGIN_DOMAIN);
}

/** What to show people for a sign-in address: the username for hidden addresses, otherwise the email. */
export function loginLabel(user: {username?: string; loginName?: unknown} | null | undefined): string {
  if (!user) return '';
  if (typeof user.loginName === 'string' && user.loginName) return user.loginName;
  const address = String(user.username || '');
  return isUsernameAddress(address) ? address.slice(0, address.indexOf('@')) : address;
}

export const PIN_LENGTH = 6;
export const MIN_PASSWORD_LENGTH = 8;
export function isPin(value: string): boolean { return /^\d{6}$/.test(value.trim()); }

/** Powers that need a full password. Anyone holding one of these cannot use a PIN. */
export const FULL_PASSWORD_PERMISSIONS = [
  'admin_access', 'manage_users', 'manage_roles', 'manage_departments', 'manage_products', 'manage_categories', 'manage_ordering',
  'manage_branches', 'manage_suppliers', 'manage_email_config', 'manage_data', 'manage_new_items', 'manage_price_monitoring',
  'manage_product_specs', 'manage_kitchen_safety', 'view_audit_logs',
  'approve_orders', 'approve_price_changes', 'set_prices_directly', 'reject_price_changes', 'approve_invoice_credits', 'approve_stock_counts',
  'approve_menu_recipes', 'approve_menu_allergens', 'review_invoices', 'review_kitchen_records', 'delete_orders',
];

/** has(permission) must answer with the person's real access after their workspace ticks. */
export function pinAllowed(role: string | null | undefined, has: (permission: string) => boolean): boolean {
  if (!role || role === 'CREATOR' || role === 'GM') return false;
  return !FULL_PASSWORD_PERMISSIONS.some(has);
}

/** Null when the password or PIN is acceptable for this person. */
export function passwordProblem(password: string, canUsePin: boolean): string | null {
  const value = password.trim();
  if (isPin(value)) return canUsePin ? null : 'A 6-digit PIN is only for kitchen and ordering staff. People who approve, manage or open Settings need a password of at least 8 characters.';
  if (/^\d+$/.test(value)) return canUsePin ? 'A PIN must be exactly 6 digits.' : 'Use a password of at least 8 characters that is not only numbers.';
  if (value.length < MIN_PASSWORD_LENGTH) return canUsePin ? 'Use a 6-digit PIN or a password of at least 8 characters.' : 'Use a password of at least 8 characters.';
  return null;
}
