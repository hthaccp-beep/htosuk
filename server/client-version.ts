import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {mustUpdate, UPDATE_REQUIRED, UPDATE_REQUIRED_MESSAGE, VERSION_HEADER} from '../shared/app-release.ts';
import {isReadOnlyAction} from '../shared/read-only-actions.ts';

let cached: {minimum?: string} | undefined;
/** The published release (same app-version.json the screens read). Read once per server instance. */
export function publishedRelease(read: () => string = () => readFileSync(join(process.cwd(), 'app-version.json'), 'utf8')): {minimum?: string} {
  if (!cached) { try { cached = JSON.parse(read()); } catch { cached = {}; } }
  return cached!;
}
export function resetPublishedReleaseCache() { cached = undefined; }

type Req = {headers: Record<string, string | string[] | undefined>; body?: any};
type Res = {status(code: number): {json(body: unknown): unknown}};
/**
 * For a must-update release: refuse saves from screens older than "minimum" with a clear
 * "Update to continue" answer. Reads are always allowed. Returns true when it answered.
 */
export function refuseOutdatedClient(req: Req, res: Res, minimum = publishedRelease().minimum): boolean {
  const action = typeof req.body?.action === 'string' ? req.body.action : undefined;
  if (isReadOnlyAction(action)) return false;
  const raw = req.headers[VERSION_HEADER.toLowerCase()];
  const version = Array.isArray(raw) ? raw[0] : raw;
  if (!mustUpdate(version, minimum)) return false;
  res.status(426).json({error: UPDATE_REQUIRED_MESSAGE, code: UPDATE_REQUIRED, minimum});
  return true;
}
