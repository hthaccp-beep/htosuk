import {UPDATE_REQUIRED, VERSION_HEADER} from './app-release';
import {isReadOnlyAction} from './read-only-actions';

/** Fired after any successful save to HTOS, so the update check knows nothing is left unsaved. */
export const WORK_SAVED_EVENT = 'htos-work-saved';
/** Fired when the server says this version is too old to save. */
export const UPDATE_REQUIRED_EVENT = 'htos-update-required';

type Win = {fetch: typeof fetch; location: {origin: string}; dispatchEvent(event: Event): boolean};
const actionOf = (body: unknown) => {
  if (typeof body !== 'string' || body.length > 2_000_000) return undefined;
  try { const value = JSON.parse(body); return typeof value?.action === 'string' ? value.action : ''; } catch { return undefined; }
};

/**
 * Every call to HTOS's own /api tells the server which version this screen runs, so a
 * must-update release can refuse saves from old screens. Also reports saves and refusals
 * to the update check. Nothing else about the request changes.
 */
export function installVersionedFetch(win: Win, version: string) {
  if ((win.fetch as any).htosVersioned) return;
  const original = win.fetch.bind(win) as typeof fetch;
  const wrapped = (async (input: RequestInfo | URL, init?: RequestInit) => {
    let url: URL | null = null;
    try { url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url, win.location.origin); } catch { url = null; }
    if (!url || url.origin !== win.location.origin || !url.pathname.startsWith('/api/')) return original(input, init);
    const headers = new Headers(init?.headers || (typeof input === 'object' && 'headers' in input ? input.headers : undefined));
    headers.set(VERSION_HEADER, version);
    const response = await original(input, {...init, headers});
    const method = String(init?.method || (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase();
    if (method === 'POST') {
      if (response.status === 426) {
        const body = await response.clone().json().catch(() => null);
        if (body?.code === UPDATE_REQUIRED) win.dispatchEvent(new CustomEvent(UPDATE_REQUIRED_EVENT));
      } else if (response.ok) {
        const action = actionOf(init?.body);
        // Form uploads and unknown bodies count as saves; reads never do.
        if (!isReadOnlyAction(action)) win.dispatchEvent(new CustomEvent(WORK_SAVED_EVENT, {detail: {action}}));
      }
    }
    return response;
  }) as typeof fetch;
  (wrapped as any).htosVersioned = true;
  win.fetch = wrapped;
}
