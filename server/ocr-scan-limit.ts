/**
 * Shared invoice-scan limit, enforced in Firestore so it holds across every
 * serverless instance. The in-memory limiter in ocr-security.ts only sees the
 * requests that reach one warm instance, so on Vercel it can be bypassed by
 * parallel or spread-out requests, and each scan is a paid Gemini call.
 *
 * `_ocr_scan_limits` has no Firestore rule, so browser clients are denied by
 * default; only the server (Admin SDK) reads and writes it.
 */
export const OCR_SCAN_LIMITS = { perUserPerMinute: 15, globalPerMinute: 120 } as const;

export type ScanReservation = { ok: true } | { ok: false; scope: 'user' | 'global' };

export async function reserveOcrScan(db: any, uid: string, now = Date.now(), limits: { perUserPerMinute: number; globalPerMinute: number } = OCR_SCAN_LIMITS): Promise<ScanReservation> {
  const refs = [
    { scope: 'user' as const, ref: db.collection('_ocr_scan_limits').doc(`user_${uid}`), limit: limits.perUserPerMinute },
    { scope: 'global' as const, ref: db.collection('_ocr_scan_limits').doc('global'), limit: limits.globalPerMinute },
  ];
  return db.runTransaction(async (tx: any) => {
    const windowStart = Math.floor(now / 60000) * 60000;
    const snaps = await Promise.all(refs.map(item => tx.get(item.ref)));
    const counts = snaps.map((snap: any) => {
      const data = snap.data();
      return data?.windowStart === windowStart && Number.isInteger(data?.count) ? Math.max(0, data.count) : 0;
    });
    const blocked = refs.find((item, index) => counts[index] >= item.limit);
    if (blocked) return { ok: false, scope: blocked.scope };
    refs.forEach((item, index) => tx.set(item.ref, { windowStart, count: counts[index] + 1 }));
    return { ok: true };
  });
}

/** Message and status for a refused or failed reservation. Fails closed: no scan without a reservation. */
export function scanLimitResponse(result: ScanReservation | 'unavailable', requestId: string) {
  if (result === 'unavailable') {
    return { status: 503, body: { error: 'Scanning is briefly unavailable. Please try again in a minute.', code: 'ERR_SCAN_LIMIT_UNAVAILABLE', requestId } };
  }
  if (result.ok) return null;
  return {
    status: 429,
    body: {
      error: result.scope === 'user'
        ? `You have reached the limit of ${OCR_SCAN_LIMITS.perUserPerMinute} scans a minute. Please wait a minute and try again.`
        : 'Many scans are running across the business right now. Please wait a minute and try again.',
      code: 'RATE_LIMIT_EXCEEDED',
      requestId,
    },
  };
}

export async function enforceSharedScanLimit(db: any, uid: string, requestId: string) {
  let result: ScanReservation | 'unavailable';
  try { result = await reserveOcrScan(db, uid); }
  catch { result = 'unavailable'; }
  return scanLimitResponse(result, requestId);
}
