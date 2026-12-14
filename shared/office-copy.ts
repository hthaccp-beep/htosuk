/**
 * Office copy for supplier emails (owner, 14 Dec 2026): the address copied on every order and claim email.
 * It used to be fixed in the code. The owner now sets it in Settings › System › Service status.
 * Stored in settings/email_copies as {officeCopy}. Orders once all went out from info@; each branch now sends from its own mailbox, so there is no office copy unless the owner saves one.
 */
export const DEFAULT_OFFICE_COPY = '';
export const OFFICE_COPY_DOC = 'email_copies';
const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/** The address in force: a saved, valid value; anything else means no office copy (''). */
export function officeCopyFrom(saved: unknown): string {
  const value = saved && typeof saved === 'object' ? (saved as Record<string, unknown>).officeCopy : saved;
  if (typeof value !== 'string') return DEFAULT_OFFICE_COPY;
  const address = value.trim().toLowerCase();
  return !address ? '' : address.length <= 254 && EMAIL.test(address) ? address : DEFAULT_OFFICE_COPY;
}

/** Checks what the owner typed. Returns the address to save ('' = no office copy) or throws a message to show. */
export function parseOfficeCopy(input: unknown): string {
  if (typeof input !== 'string' || input.length > 254) throw new Error('Enter one email address, or leave the box empty for no office copy.');
  const address = input.trim().toLowerCase();
  if (address && !EMAIL.test(address)) throw new Error('Enter one complete email address, for example office@example.com, or leave the box empty.');
  return address;
}

/**
 * Accounts email for claims (owner, 14 Dec 2026): the Accounts address copied on every credit request and
 * delivery issue email. One group address is saved in settings/email_copies as {accountsEmail:[...]}; a branch
 * may keep its own address in its mailbox settings (accountsCc), which then wins for that branch.
 */
export const MAX_ACCOUNTS_EMAILS = 5;
const cleanList = (values: unknown[]): string[] => [...new Set(values.filter((v): v is string => typeof v === 'string').map(v => v.trim().toLowerCase()).filter(v => v && v.length <= 254 && EMAIL.test(v)))].slice(0, MAX_ACCOUNTS_EMAILS);

/** The group Accounts addresses in force: saved, valid values only. */
export function accountsEmailFrom(saved: unknown): string[] {
  const value = saved && typeof saved === 'object' && !Array.isArray(saved) ? (saved as Record<string, unknown>).accountsEmail : saved;
  return Array.isArray(value) ? cleanList(value) : [];
}

/** Checks what was typed (addresses separated by commas). Returns the list to save ([] = none) or throws a message to show. */
export function parseAccountsEmail(input: unknown): string[] {
  if (typeof input !== 'string' || input.length > 1400) throw new Error('Enter the Accounts email address, or leave the box empty.');
  const typed = input.split(',').map(v => v.trim().toLowerCase()).filter(Boolean);
  const bad = typed.find(v => v.length > 254 || !EMAIL.test(v));
  if (bad) throw new Error(`"${bad.slice(0, 60)}" is not a complete email address. Use a form like accounts@example.com, with commas between addresses.`);
  const list = [...new Set(typed)];
  if (list.length > MAX_ACCOUNTS_EMAILS) throw new Error(`Use at most ${MAX_ACCOUNTS_EMAILS} Accounts addresses.`);
  return list;
}

/** The Accounts addresses one branch's claim emails use: the branch's own if it has any, otherwise the group's. */
export function accountsEmailFor(branchOwn: unknown, group: string[]): string[] {
  const own = Array.isArray(branchOwn) ? cleanList(branchOwn) : [];
  return own.length ? own : group;
}

export type AccountsBranchRow = {id: string; name: string; email: string; mailboxReady: boolean; ownAccounts: string[]; accounts: string[]; ready: boolean; todo: string[]};
/** Ready check per branch for claim emails: says what is still missing, in plain words. */
export function accountsReadyRows(branches: {id: string; name?: unknown; email?: unknown; active?: unknown}[], mailboxes: Record<string, {user?: unknown; accountsCc?: unknown} | undefined>, group: string[]): AccountsBranchRow[] {
  return branches.filter(b => b.active !== false).map(b => {
    const email = typeof b.email === 'string' ? b.email.trim() : '';
    const box = mailboxes[b.id];
    const mailboxReady = !!email && typeof box?.user === 'string' && box.user.toLowerCase() === email.toLowerCase();
    const ownAccounts = accountsEmailFor(box?.accountsCc, []);
    const accounts = ownAccounts.length ? ownAccounts : group;
    const todo = [!email && 'add the Branch Email', email && !mailboxReady && (box ? 'save the mailbox again (its login no longer matches the Branch Email)' : 'set up the branch mailbox'), !accounts.length && 'save an Accounts email'].filter(Boolean) as string[];
    return {id: b.id, name: String(b.name || b.id), email, mailboxReady, ownAccounts, accounts, ready: !todo.length, todo};
  }).sort((a, b) => a.name.localeCompare(b.name));
}
