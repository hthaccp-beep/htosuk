/**
 * Office copy for supplier emails (owner, 14 Dec 2026): the address copied on every order and claim email.
 * It used to be fixed in the code. The owner now sets it in Settings › System › Service status.
 * Stored in settings/email_copies as {officeCopy}. No saved value = the original address; '' = no office copy.
 */
export const DEFAULT_OFFICE_COPY = 'info@hareandtortoise.co.uk';
export const OFFICE_COPY_DOC = 'email_copies';
const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/** The address in force: a saved, valid value (or '' for none); anything else falls back to the original address. */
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
