// How the sign-in check reads the live profile document (fix 8 Dec 2026).
// With no connection, Firestore reports a missing cached profile; we pass a marker instead of
// signing out. HTOS windows share one profile listener, and a marker relayed to another
// window arrives as a copy, so it must be recognised by its content, never by identity.
export const OFFLINE_PROFILE = Object.freeze({offline: true});

export function isOfflineProfile(profile: unknown): boolean {
  return !!profile && typeof profile === 'object' && (profile as any).offline === true && !('active' in (profile as object));
}

/** offline: keep the person signed in; inactive: the server says the account is missing or switched off. */
export function profileStatus(profile: unknown): 'offline' | 'inactive' | 'active' {
  if (isOfflineProfile(profile)) return 'offline';
  if (!profile || typeof profile !== 'object' || (profile as any).active !== true) return 'inactive';
  return 'active';
}
