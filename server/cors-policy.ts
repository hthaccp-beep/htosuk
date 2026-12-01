/**
 * One browser-origin policy for every HTOS API route.
 *
 * API calls are authorised by a Firebase bearer token, never by cookies, so
 * CORS is a second line of defence. It still matters: it stops other websites
 * from driving the API with a token they obtained, and it should be the same
 * everywhere so routes cannot drift apart.
 */
type Env = Record<string, string | undefined>;

const PLATFORM_SUFFIXES = ['.vercel.app', '.vercel.sh', '.run.app', '.googleusercontent.com', '.web.app', '.firebaseapp.com'];

const isLocalDevelopment = (env: Env) => env.NODE_ENV !== 'production' && !env.VERCEL_ENV;

/** Exact origins that are always trusted, plus APP_ORIGIN/VERCEL_URL when valid https origins. */
export function trustedOrigins(env: Env): Set<string> {
  const origins = new Set(['https://ordersystem2027.vercel.app']);
  for (const input of [env.APP_ORIGIN, env.VERCEL_URL && `https://${env.VERCEL_URL}`]) {
    if (!input) continue;
    try {
      const url = new URL(input);
      if (url.protocol === 'https:' && url.origin === input) origins.add(url.origin);
    } catch { /* Invalid configuration never broadens access. */ }
  }
  if (isLocalDevelopment(env)) {
    origins.add('http://localhost:3000');
    origins.add('http://localhost:5173');
  }
  return origins;
}

export function isTrustedOrigin(origin: string, env: Env, hostHeader?: string | string[]): boolean {
  if (typeof origin !== 'string' || !origin) return false;
  if (trustedOrigins(env).has(origin)) return true;
  let parsed: URL;
  try { parsed = new URL(origin); } catch { return false; }
  if (parsed.origin !== origin) return false;
  const host = typeof hostHeader === 'string' ? hostHeader.trim().toLowerCase() : '';
  // Same deployment: the page and the API share one host.
  if (host && parsed.host.toLowerCase() === host && (parsed.protocol === 'https:' || isLocalDevelopment(env))) return true;
  const hostname = parsed.hostname.toLowerCase();
  if (parsed.protocol === 'https:' && PLATFORM_SUFFIXES.some(suffix => hostname.endsWith(suffix))) return true;
  if (isLocalDevelopment(env) && (hostname === 'localhost' || hostname === '127.0.0.1')) return true;
  return false;
}

/** Sets Access-Control-Allow-Origin only for trusted origins. Returns whether the origin is trusted. */
export function applyCorsOrigin(res: { setHeader(name: string, value: string): unknown }, origin: unknown, env: Env, hostHeader?: string | string[]): boolean {
  res.setHeader('Vary', 'Origin');
  if (typeof origin !== 'string' || !isTrustedOrigin(origin, env, hostHeader)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  return true;
}
