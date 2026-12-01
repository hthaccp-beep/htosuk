/**
 * Offline check: are any HTOS user profiles stored under a document ID that is not
 * the Firebase Auth UID of the person who signs in with them?
 *
 * Since 9.26, user administration reads the signed-in account's profile only from
 * users/{uid}. The rest of the app (sign-in, orders, invoices, firestore.rules) already
 * did this. This check works from files the owner exports, so it never reads the live
 * database: an HTOS full backup (Administration > backup) and a Firebase Auth export
 * (`firebase auth:export accounts.json --format=json`).
 */

export interface ProfileRecord {
  id: string;
  username?: unknown;
  displayName?: unknown;
  role?: unknown;
  active?: unknown;
}

export interface AuthAccount {
  localId: string;
  email?: string;
  disabled?: boolean;
}

export type FindingKind =
  /** A sign-in account has no users/{uid} profile, but a profile with the same email sits under another ID. */
  | 'PROFILE_UNDER_OTHER_ID'
  /** A sign-in account has no users/{uid} profile and no profile with its email. */
  | 'NO_PROFILE'
  /** A profile's document ID is not a sign-in account, and no sign-in account has its email. */
  | 'PROFILE_WITHOUT_SIGN_IN'
  /** A profile's username equals some sign-in UID: the only case the pre-9.26 fallback could match. */
  | 'USERNAME_IS_A_UID';

export interface Finding {
  kind: FindingKind;
  uid?: string;
  email?: string;
  profileId?: string;
  role?: string;
  active?: boolean;
}

export interface ProfileKeyReport {
  profiles: number;
  accounts: number;
  keyedCorrectly: number;
  findings: Finding[];
}

const email = (value: unknown) => (typeof value === 'string' ? value.trim().toLowerCase() : '');

export function auditProfileKeys(profiles: ProfileRecord[], accounts: AuthAccount[]): ProfileKeyReport {
  const profileById = new Map(profiles.map(p => [p.id, p]));
  const accountById = new Map(accounts.map(a => [a.localId, a]));
  const accountByEmail = new Map(accounts.filter(a => email(a.email)).map(a => [email(a.email), a]));
  const profilesByEmail = new Map<string, ProfileRecord[]>();
  for (const p of profiles) {
    const key = email(p.username);
    if (key) profilesByEmail.set(key, [...(profilesByEmail.get(key) || []), p]);
  }
  const describe = (p: ProfileRecord) => ({
    profileId: p.id,
    role: typeof p.role === 'string' ? p.role : undefined,
    active: p.active === true,
  });

  const findings: Finding[] = [];
  let keyedCorrectly = 0;
  for (const account of accounts) {
    if (profileById.has(account.localId)) { keyedCorrectly++; continue; }
    const sameEmail = (profilesByEmail.get(email(account.email)) || []).filter(p => !accountById.has(p.id));
    if (sameEmail.length) {
      for (const p of sameEmail) findings.push({ kind: 'PROFILE_UNDER_OTHER_ID', uid: account.localId, email: account.email, ...describe(p) });
    } else if (!account.disabled) {
      findings.push({ kind: 'NO_PROFILE', uid: account.localId, email: account.email });
    }
  }
  for (const p of profiles) {
    if (accountById.has(p.id)) continue;
    if (accountByEmail.has(email(p.username))) continue; // already reported as PROFILE_UNDER_OTHER_ID
    findings.push({ kind: 'PROFILE_WITHOUT_SIGN_IN', email: email(p.username) || undefined, ...describe(p) });
  }
  for (const p of profiles) {
    if (typeof p.username === 'string' && accountById.has(p.username)) {
      findings.push({ kind: 'USERNAME_IS_A_UID', uid: p.username, ...describe(p) });
    }
  }
  return { profiles: profiles.length, accounts: accounts.length, keyedCorrectly, findings };
}

/** Accepts an HTOS full backup ({type:'htos-full-backup', data:{users:[...]}}) or a bare array of profiles. */
export function profilesFromBackup(json: unknown): ProfileRecord[] {
  const users = Array.isArray(json) ? json : (json as any)?.data?.users;
  if (!Array.isArray(users)) throw new Error('Expected an HTOS full backup with data.users, or an array of user profiles.');
  return users.filter(u => u && typeof u.id === 'string' && u.id).map(u => ({ id: u.id, username: u.username, displayName: u.displayName, role: u.role, active: u.active }));
}

/** Accepts a Firebase CLI `auth:export --format=json` file ({users:[{localId,email,disabled}]}). */
export function accountsFromAuthExport(json: unknown): AuthAccount[] {
  const users = Array.isArray(json) ? json : (json as any)?.users;
  if (!Array.isArray(users)) throw new Error('Expected a Firebase Auth export with a users array.');
  return users.filter(u => u && typeof u.localId === 'string' && u.localId).map(u => ({ localId: u.localId, email: typeof u.email === 'string' ? u.email : undefined, disabled: u.disabled === true }));
}

const EXPLAIN: Record<FindingKind, string> = {
  PROFILE_UNDER_OTHER_ID: 'Sign-in account has no profile at its own ID, but a profile with its email exists under another ID. This person cannot open HTOS (before or after 9.26). Fix: copy the profile to users/<uid> and remove the old document.',
  NO_PROFILE: 'Sign-in account with no HTOS profile. Expected for people who were never given HTOS access; disable or delete the sign-in if it is no longer needed.',
  PROFILE_WITHOUT_SIGN_IN: 'Profile with no matching sign-in account. It cannot be used to sign in; user admin can see it, but password or email changes for it will fail.',
  USERNAME_IS_A_UID: 'Profile whose username equals a sign-in UID. This is the only shape the fallback removed in 9.26 could have matched. Review it by hand.',
};

export function formatReport(report: ProfileKeyReport): string {
  const lines = [
    `Profiles: ${report.profiles}. Sign-in accounts: ${report.accounts}. Accounts with a profile at users/{uid}: ${report.keyedCorrectly}.`,
  ];
  const urgent = report.findings.filter(f => f.kind === 'PROFILE_UNDER_OTHER_ID' || f.kind === 'USERNAME_IS_A_UID');
  lines.push(urgent.length ? `${urgent.length} profile(s) need attention.` : 'No profile is stored under the wrong ID. Nobody loses user admin access because of 9.26.');
  for (const kind of Object.keys(EXPLAIN) as FindingKind[]) {
    const rows = report.findings.filter(f => f.kind === kind);
    if (!rows.length) continue;
    lines.push('', `${kind} (${rows.length})`, `  ${EXPLAIN[kind]}`);
    for (const f of rows) {
      lines.push('  - ' + [f.email && `email ${f.email}`, f.uid && `uid ${f.uid}`, f.profileId && `profile ${f.profileId}`, f.role && `role ${f.role}`, f.profileId && (f.active ? 'active' : 'inactive')].filter(Boolean).join(', '));
    }
  }
  return lines.join('\n');
}
