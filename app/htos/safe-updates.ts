import {mustUpdate} from '../../shared/app-release';
export type UpdateState = {available: boolean; checking: boolean; applying: boolean; preparing?: boolean; reloading?: boolean; blocked?: boolean; deferred: boolean; message: string; forced?: boolean; countdown?: number;
  /** This version is older than the release's "minimum": HTOS must update before work carries on. */
  required?: boolean};
type Channel = {postMessage(data: unknown): void; addEventListener(type: 'message', fn: (event: MessageEvent) => void): void; removeEventListener(type: 'message', fn: (event: MessageEvent) => void): void; close?(): void};
type Options = {
  loadedVersion: string;
  hold: () => string;
  signedIn: () => boolean;
  changed: (state: UpdateState) => void;
  freeze: (active: boolean) => void;
  reload?: () => void;
  /** Actions still talking to the server; a forced update waits a little for these. */
  pending?: () => number;
  /** Lets a forced reload skip "Leave site?" prompts. */
  forceReload?: (active: boolean) => void;
  /** True on screens where a waiting update may be forced after a warning (HTOS Orders screens). */
  canForce?: () => boolean;
  /** Tests only: shorter FORCE_AFTER / FORCE_SECONDS. */
  /** A number, or read each second (the upload list updates sooner, 23 Dec 2026). */
  forceAfter?: number | (() => number); forceSeconds?: number | (() => number);
  /** Talks to the other HTOS tabs and installed-app windows on this device. */
  channel?: () => Channel | null;
};

const CHECK_INTERVAL = 60_000;
const UPDATE_RECEIPT = 'htos-update-target';
export const FORCE_SECONDS = 30;
const HELLO_WAIT = 700;
const PENDING_GRACE = 20_000;
const FOLLOW_TIMEOUT = 25_000;
/** A minimised or background window checks for a new release this often. */
const HIDDEN_CHECK_INTERVAL = 5 * 60_000;
/** On Orders screens an update that is ready is forced this long after it arrived, after a FORCE_SECONDS warning. */
export const FORCE_AFTER = 2 * 60_000;
const defaultChannel = (): Channel | null => typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('htos-update');
const windows = (count: number) => count === 1 ? '1 other HTOS window' : `${count} other HTOS windows`;

/** One controller for the entire tab. Static assets only; no Firebase or business APIs. */
export function startSafeUpdates(options: Options) {
  let registration: ServiceWorkerRegistration | undefined;
  let stopped = false, lastCheck = 0, lastActivity = Date.now(), laterUntil = 0, attemptAfter = 0;
  let applyingWorker: ServiceWorker | null = null, token = '';
  let discovery = 0;
  let manualRequested = false;
  let confirmAfterDownload = false;
  const versions = new WeakMap<ServiceWorker, string>();
  let latestVersion = '';
  let minimum = '';
  let requiredAttemptAfter = 0, requiredSince = 0;
  /** Forced update of this window (Orders screens): when the warning ends, and whether it is running. */
  let availableSince = 0, selfForceUntil = 0, forcing = false, forcingSince = 0;
  let versionRequest: AbortController | undefined;
  const tabId = crypto.randomUUID();
  let channel: Channel | null = null;
  try { channel = (options.channel || defaultChannel)(); } catch { channel = null; }
  /** Round this tab started (as the window where Update now was pressed). */
  let asking: {id: string; finish: () => void; cancel: () => void; seen: Map<string, string>} | null = null;
  let round = '';
  /** Round started elsewhere that this window has agreed to follow. */
  let following = '';
  let countdownRound = '', countdownUntil = 0, countdownTimer: ReturnType<typeof setInterval> | undefined;
  let followTimeout: ReturnType<typeof setTimeout> | undefined;
  const readRelease = async () => {
    const abort = new AbortController();
    versionRequest = abort;
    const timer = setTimeout(() => abort.abort(), 8000);
    try {
      const response = await fetch('/app-version.json', {cache: 'no-store', credentials: 'same-origin', signal: abort.signal});
      const value = response.ok ? await response.json() : null;
      if (!value || typeof value.version !== 'string' || !value.version.trim() || value.version.length > 64) throw new Error('invalid release');
      minimum = typeof value.minimum === 'string' && value.minimum.length <= 64 ? value.minimum : '';
      const required = mustUpdate(options.loadedVersion, minimum);
      if (required !== !!state.required) { requiredSince = required ? Date.now() : 0; publish({required, ...(required ? {deferred: false} : {})}); }
      return value.version as string;
    } finally { clearTimeout(timer); if (versionRequest === abort) versionRequest = undefined; }
  };
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let confirmationTimeout: ReturnType<typeof setTimeout> | undefined;
  let state: UpdateState = {available: false, checking: false, applying: false, deferred: false, message: ''};
  const publish = (patch: Partial<UpdateState>) => {
    if (!stopped) {
      const clearPause = patch.message === '' || patch.checking || patch.preparing || patch.applying || patch.available === false;
      state = {...state, ...(clearPause ? {blocked: false} : {}), ...patch};
      options.changed(state);
    }
  };
  const confirmCurrent = () => {
    if (stopped || latestVersion !== options.loadedVersion || registration?.installing) return;
    confirmAfterDownload = false;
    const message = `Your app is up to date — version ${options.loadedVersion}.`;
    clearTimeout(confirmationTimeout);
    publish({available: false, deferred: false, message});
    confirmationTimeout = setTimeout(() => {
      // A newer update or warning must not be dismissed by an earlier confirmation.
      if (!state.available && !state.checking && !state.applying && state.message === message) publish({message: ''});
    }, 5000);
  };
  const discover = async () => {
    if (state.reloading) return;
    const sequence = ++discovery;
    const waiting = registration?.waiting;
    if (!waiting) {
      if (!state.applying) publish({available: false, message: latestVersion && latestVersion !== options.loadedVersion ? 'A new version is being prepared. Keep working while it downloads.' : ''});
      if (confirmAfterDownload && !registration?.installing && !state.applying) confirmCurrent();
      return;
    }
    let version = versions.get(waiting);
    if (!version) {
      version = await new Promise<string | undefined>(resolve => {
        const channel = new MessageChannel();
        const done = (value?: string) => { clearTimeout(timer); channel.port1.close(); channel.port2.close(); resolve(value); };
        const timer = setTimeout(() => done(), 1500);
        channel.port1.onmessage = event => done(typeof event.data?.version === 'string' ? event.data.version : undefined);
        try { waiting.postMessage({type: 'HTOS_RELEASE'}, [channel.port2]); } catch { done(); }
      });
      if (version) versions.set(waiting, version);
    }
    if (stopped || state.reloading || sequence !== discovery || registration?.waiting !== waiting) return;
    // The loaded app, published release and downloaded worker are separate facts.
    // Never activate stale/unknown code or mistake a stalled download for success.
    if (latestVersion === options.loadedVersion) {
      if (confirmAfterDownload && !registration?.installing) confirmCurrent();
      else publish({available: false, deferred: false, message: ''});
    } else if (version && version === latestVersion) { confirmAfterDownload = false; publish({available: true}); }
    else publish({available: false, message: 'The downloaded update is not yet verified. Keep working; HTOS will check again.'});
  };
  const cancelRound = () => {
    asking?.cancel(); asking = null;
    if (!round) return;
    const id = round; round = '';
    try { channel?.postMessage({type: 'HTOS_UPDATE_CANCEL', round: id, from: tabId}); } catch { /* Other windows time out on their own. */ }
  };
  const thaw = (message: string, quiet = false) => {
    clearTimeout(timeout); applyingWorker = null; options.freeze(false); options.forceReload?.(false);
    forcing = false; selfForceUntil = 0;
    cancelRound();
    attemptAfter = Date.now() + 60_000;
    publish({applying: false, preparing: false, reloading: false, forced: false, countdown: undefined, ...(quiet ? {message: '', blocked: false} : {blocked: true, message})});
  };
  // ---- Other windows: follow an update started in another HTOS window. ----
  const stopCountdown = () => { clearInterval(countdownTimer); countdownTimer = undefined; countdownRound = ''; };
  const reply = (round: string, status: 'ready' | 'busy' | 'waiting') => {
    try { channel?.postMessage({type: 'HTOS_UPDATE_REPLY', round, from: tabId, status}); } catch { /* The initiator's deadline covers this. */ }
  };
  const releaseFollow = (message: string) => {
    clearTimeout(followTimeout); following = ''; stopCountdown();
    options.freeze(false); options.forceReload?.(false);
    publish({applying: false, reloading: false, forced: false, countdown: undefined, message});
  };
  const follow = (round: string) => {
    stopCountdown(); following = round;
    // Nothing new may start in this window; it reloads when the new version takes over.
    options.forceReload?.(true); options.freeze(true);
    publish({applying: true, forced: true, countdown: undefined, deferred: false, message: 'HTOS was updated in another window. Updating this window too…'});
    reply(round, 'ready');
    clearTimeout(followTimeout);
    followTimeout = setTimeout(() => releaseFollow('The update did not finish. Your work is unchanged. HTOS will try again.'), FOLLOW_TIMEOUT);
  };
  const countdownStep = () => {
    if (!countdownRound) return;
    const busyNow = options.hold(), pendingNow = options.pending?.() || 0;
    const left = Math.max(0, Math.ceil((countdownUntil - Date.now()) / 1000));
    if (!busyNow && !pendingNow) { follow(countdownRound); return; }
    if (left > 0) { publish({forced: true, countdown: left, deferred: false, message: `HTOS was updated in another window. This window will update in ${left} seconds. Save what you are doing now.`}); return; }
    // Never cut off an action that is still being saved; wait a little longer for it.
    if (pendingNow && Date.now() < countdownUntil + PENDING_GRACE) { publish({forced: true, countdown: 0, message: 'Finishing the action that is being saved, then updating…'}); return; }
    follow(countdownRound);
  };
  const onChannel = (event: MessageEvent) => {
    const data = event.data;
    if (stopped || !data || data.from === tabId || typeof data.round !== 'string') return;
    if (data.type === 'HTOS_UPDATE_REPLY') {
      if (asking && data.round === asking.id && typeof data.from === 'string') { asking.seen.set(data.from, data.status); asking.finish(); }
      return;
    }
    if (data.type === 'HTOS_UPDATE_CANCEL') {
      if (data.round === following) releaseFollow('');
      else if (data.round === countdownRound) { stopCountdown(); publish({forced: false, countdown: undefined, message: ''}); }
      return;
    }
    if (data.type !== 'HTOS_UPDATE_ASK') return;
    // This window is already updating itself; it will reload with everyone else.
    if (asking || applyingWorker || state.reloading || following) { reply(data.round, 'ready'); return; }
    const busyNow = options.hold() || (options.pending?.() || 0) > 0;
    if (data.mode !== 'force') { if (busyNow) reply(data.round, 'busy'); else follow(data.round); return; }
    if (!busyNow) { follow(data.round); return; }
    reply(data.round, 'waiting');
    stopCountdown(); countdownRound = data.round;
    const seconds = Number.isFinite(data.seconds) ? Math.min(Math.max(Number(data.seconds), 5), 120) : FORCE_SECONDS;
    countdownUntil = Date.now() + seconds * 1000;
    countdownTimer = setInterval(countdownStep, 1000);
    countdownStep();
  };
  channel?.addEventListener('message', onChannel);
  // ---- This window pressed Update now (or is updating itself when idle). ----
  const askOthers = (force: boolean) => new Promise<{count: number; ok: boolean}>(resolve => {
    if (!channel) { resolve({count: 0, ok: true}); return; }
    const id = crypto.randomUUID(), seen = new Map<string, string>();
    const started = Date.now(), cap = started + (force ? FORCE_SECONDS * 1000 + PENDING_GRACE + 3000 : HELLO_WAIT);
    let settled = false, helloDone = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const done = (ok: boolean) => { if (settled) return; settled = true; timers.forEach(clearTimeout); if (asking?.id === id) asking = null; resolve({count: seen.size, ok}); };
    const evaluate = () => {
      if (settled) return;
      const statuses = [...seen.values()];
      if (!force && statuses.includes('busy')) { done(false); return; }
      if (!helloDone) return;
      const waiting = statuses.filter(status => status !== 'ready').length;
      if (!waiting || Date.now() >= cap) { done(true); return; }
      publish({message: `Updating every open HTOS window. Waiting up to ${FORCE_SECONDS} seconds for ${windows(waiting)} to save…`});
    };
    asking = {id, seen, finish: evaluate, cancel: () => done(false)}; round = id;
    timers.push(setTimeout(() => { helloDone = true; evaluate(); }, HELLO_WAIT));
    if (force) timers.push(setTimeout(() => done(true), cap - started));
    try { channel.postMessage({type: 'HTOS_UPDATE_ASK', round: id, from: tabId, mode: force ? 'force' : 'auto', seconds: FORCE_SECONDS}); }
    catch { done(true); }
  });
  const watch = (worker: ServiceWorker | null) => {
    worker?.addEventListener('statechange', () => {
      if (stopped) return;
      void discover();
      if (worker.state === 'redundant') { confirmAfterDownload = false; publish({message: 'The update could not finish downloading. Your work is unchanged. Check again when connected.'}); }
    });
  };
  const connect = async () => {
    if (!('serviceWorker' in navigator)) throw new Error('unsupported');
    if (!registration) {
      registration = await navigator.serviceWorker.register('/sw.js', {scope: '/', updateViaCache: 'none'});
      if (stopped) return;
      registration.addEventListener('updatefound', () => watch(registration?.installing || null));
      watch(registration.installing); await discover();
    }
  };
  const check = async (manual = false) => {
    if (stopped || state.applying || state.preparing) return;
    if (state.checking) {
      if (manual) { manualRequested = true; publish({deferred: false, message: 'Checking for updates…'}); }
      return;
    }
    if (!manual && !state.required && Date.now() - lastCheck < CHECK_INTERVAL) return;
    if (manual) publish({deferred: false});
    lastCheck = Date.now();
    if (!navigator.onLine) { publish({message: 'You’re offline. Updates will be checked after reconnecting.'}); return; }
    publish({checking: true, ...(manual ? {message: 'Checking for updates…'} : {})});
    try {
      latestVersion = await readRelease();
      if (stopped) return;
      await connect();
      if (stopped) return;
      await registration?.update();
      if (stopped) return;
      await discover();
      if ((manual || manualRequested) && state.available) publish({message: 'An update is ready.'});
      else if ((manual || manualRequested) && registration?.installing) { confirmAfterDownload = true; publish({message: 'Downloading an update. Keep working while it finishes.'}); }
      else if (manual || manualRequested) confirmCurrent();
      // Only this tab's successful activation writes this receipt; no form data.
      try {
        const receipt = JSON.parse(sessionStorage.getItem(UPDATE_RECEIPT) || 'null');
        if (receipt?.version === options.loadedVersion && latestVersion === options.loadedVersion) {
          sessionStorage.removeItem(UPDATE_RECEIPT);
          if (Date.now() - receipt.at >= 0 && Date.now() - receipt.at < 300_000) confirmCurrent();
        }
      } catch { /* Storage can be disabled; updating must still work. */ }
    } catch {
      latestVersion = '';
      confirmAfterDownload = false;
      publish({message: 'Updates could not be checked. Keep working and try again when connected.'});
    } finally { manualRequested = false; publish({checking: false}); }
  };
  /** What stops an update now. A must-update release only waits (up to 20 s) for saves still running. */
  const currentHold = () => {
    if (!state.required && !forcing) return options.hold();
    const pendingNow = options.pending?.() || 0;
    return pendingNow && Date.now() < (forcing ? forcingSince : requiredSince) + PENDING_GRACE ? 'Finishing the action that is being saved, then updating…' : '';
  };
  const apply = async (manual = true) => {
    // Pressing Update now during a countdown from another window: go straight away.
    if (countdownRound) { follow(countdownRound); return; }
    if (stopped || state.applying || state.preparing || state.checking || !state.available || !registration?.waiting) return;
    // Lock the button synchronously, before even the first worker lookup awaits.
    publish({preparing: true, message: 'Checking it is safe to update…'});
    try {
    await discover();
    if (!state.available && !stopped) { confirmCurrent(); return; }
    if (stopped || state.applying || !state.available || !registration?.waiting) return;
    const hold = currentHold();
    if (hold) { publish({blocked: true, message: hold}); return; }
    if (!navigator.onLine) { publish({message: 'Reconnect before updating. Your work is unchanged.'}); return; }
    const waiting = registration.waiting;
    // Freeze first, and re-check after the bounded connection probe. No interactions
    // or submissions can race with activation; failed attempts always release the UI.
    options.freeze(true); publish({applying: true, message: 'Preparing the update…'});
    try {
      const publishedVersion = await readRelease();
      if (stopped) return;
      if (versions.get(waiting) !== publishedVersion || publishedVersion === options.loadedVersion) {
        latestVersion = publishedVersion;
        thaw('The published update changed. Your work is unchanged. Check for updates again.');
        await discover();
        return;
      }
      const heldNow = currentHold();
      if (heldNow || registration.waiting !== waiting) { thaw(heldNow || 'The update changed. Please check again.'); return; }
      if (state.required || forcing) options.forceReload?.(true);
      token = crypto.randomUUID(); applyingWorker = waiting;
      publish({message: manual ? 'Updating every open HTOS window…' : 'Checking other HTOS windows…'});
      const others = await askOthers(manual);
      if (stopped || applyingWorker !== waiting) return;
      // An automatic update never interrupts work in another window; it simply tries later.
      if (!others.ok) { thaw('', true); return; }
      if (registration.waiting !== waiting) { thaw('The update changed. Please check again.'); return; }
      timeout = setTimeout(() => thaw('The update is taking longer than expected. Keep working and try again.'), 15_000);
      publish({message: others.count ? 'Applying the update in every HTOS window…' : 'Applying the update…'});
      waiting.postMessage({type: 'HTOS_SAFE_ACTIVATE', token, force: manual, expected: others.count + 1});
    } catch { thaw('The update could not connect. Your work is unchanged. Try again when connected.'); }
    } finally { publish({preparing: false}); }
  };
  const message = (event: MessageEvent) => {
    if (event.source === applyingWorker && event.data?.token === token && event.data?.type === 'HTOS_UPDATE_HELD')
      thaw('', true); // Automatic attempt: another window was opened meanwhile. Try again later.
  };
  const controller = () => {
    if (following && !stopped) {
      clearTimeout(followTimeout); following = '';
      try { sessionStorage.setItem(UPDATE_RECEIPT, JSON.stringify({version: latestVersion, at: Date.now()})); } catch { /* Optional success receipt only. */ }
      publish({available: false, applying: true, reloading: true, deferred: false, message: 'Update ready. Reloading HTOS…'});
      try { (options.reload || (() => window.location.reload()))(); } catch { releaseFollow('Reloading did not finish. Refresh this page to finish the update.'); }
      return;
    }
    if (!applyingWorker || stopped) { void discover(); return; }
    // An unexpected newly started operation must never be interrupted (unless this version must update).
    const hold = currentHold();
    if (hold) { thaw(hold); return; }
    clearTimeout(timeout); applyingWorker = null;
    try { sessionStorage.setItem(UPDATE_RECEIPT, JSON.stringify({version: latestVersion, at: Date.now()})); } catch { /* Optional success receipt only. */ }
    // Keep the progress cover and interaction lock until the new page opens.
    publish({available: false, applying: true, reloading: true, deferred: false, message: 'Update ready. Reloading HTOS…'});
    timeout = setTimeout(() => thaw('Reloading did not finish. Your work is unchanged. Save any unfinished work before refreshing the page.'), 15_000);
    try { (options.reload || (() => window.location.reload()))(); }
    catch { thaw('Reloading did not finish. Your work is unchanged. Save any unfinished work before refreshing the page.'); }
  };
  const activity = (event: Event) => {
    if (state.applying) { event.preventDefault(); event.stopImmediatePropagation(); return; }
    lastActivity = Date.now();
  };
  /** Nobody is looking at a minimised or background window: update it as soon as it is safe. */
  const quietUpdate = () => {
    if (navigator.onLine && state.available && !state.applying && !state.checking && !state.preparing && !countdownRound && !following && Date.now() >= attemptAfter && !options.hold()) void apply(false);
  };
  const visible = () => {
    if (document.visibilityState === 'visible') { lastActivity = Date.now(); void check(); }
    else quietUpdate();
  };
  const online = () => { lastCheck = 0; void check(); };
  const startForcing = () => { selfForceUntil = 0; forcing = true; forcingSince = Date.now(); void apply(true); };
  /** Orders screens: an update waiting longer than FORCE_AFTER gets a short warning, then goes through. */
  const forceWhenDue = () => {
    if (!state.available) { availableSince = 0; selfForceUntil = 0; return false; }
    if (!availableSince) availableSince = Date.now();
    if (state.applying || state.preparing || state.checking || countdownRound || following || forcing || !navigator.onLine) return !!selfForceUntil;
    if (!selfForceUntil) {
      if (Date.now() - availableSince < (typeof options.forceAfter === 'function' ? options.forceAfter() : options.forceAfter ?? FORCE_AFTER) || !(options.canForce?.() ?? false)) return false;
      selfForceUntil = Date.now() + (typeof options.forceSeconds === 'function' ? options.forceSeconds() : options.forceSeconds ?? FORCE_SECONDS) * 1000;
    }
    const left = Math.max(0, Math.ceil((selfForceUntil - Date.now()) / 1000));
    if (left > 0) publish({forced: true, countdown: left, deferred: false, message: `HTOS will update in ${left} seconds. Save what you are doing now. Your basket is kept.`});
    else startForcing();
    return true;
  };
  const tick = setInterval(() => {
    if (!state.required && forceWhenDue()) return;
    if (state.required) {
      // Must update: check often, and update as soon as the new version has downloaded.
      if (Date.now() - lastCheck >= 15_000) void check();
      if (navigator.onLine && state.available && !state.applying && !state.checking && !state.preparing && Date.now() >= requiredAttemptAfter) { requiredAttemptAfter = Date.now() + 5000; void apply(true); }
      return;
    }
    if (document.visibilityState !== 'visible') {
      if (Date.now() - lastCheck >= HIDDEN_CHECK_INTERVAL) void check();
      quietUpdate();
      return;
    }
    if (state.deferred && Date.now() >= laterUntil) publish({deferred: false, message: ''});
    if (Date.now() - lastCheck >= CHECK_INTERVAL) void check();
    const idleFor = options.signedIn() ? 60_000 : 10_000;
    if (navigator.onLine && state.available && !state.applying && !state.checking && Date.now() >= Math.max(laterUntil, attemptAfter) && Date.now() - lastActivity >= idleFor && !options.hold()) void apply(false);
  }, 1000);
  for (const name of ['pointerdown', 'keydown', 'input', 'change', 'submit', 'click']) document.addEventListener(name, activity, true);
  document.addEventListener('visibilitychange', visible);
  window.addEventListener('online', online);
  navigator.serviceWorker?.addEventListener('message', message);
  navigator.serviceWorker?.addEventListener('controllerchange', controller);
  void check();
  return {
    check: () => check(true),
    apply: (manual = true) => { if (selfForceUntil) { startForcing(); return Promise.resolve(); } return apply(manual); },
    /** The server refused a save because this version is too old: re-read the release now. */
    required: () => { lastCheck = 0; void check(); },
    later: () => { if(state.required || selfForceUntil || forcing || state.applying || state.preparing || countdownRound)return; laterUntil = Date.now() + 15 * 60_000; publish({deferred: true, message: ''}); },
    stop: () => {
      cancelRound(); stopCountdown(); clearTimeout(followTimeout);
      channel?.removeEventListener('message', onChannel); try { channel?.close?.(); } catch { /* Already closed. */ }
      stopped = true; versionRequest?.abort(); clearInterval(tick); clearTimeout(timeout); clearTimeout(confirmationTimeout); options.freeze(false);
      for (const name of ['pointerdown', 'keydown', 'input', 'change', 'submit', 'click']) document.removeEventListener(name, activity, true);
      document.removeEventListener('visibilitychange', visible); window.removeEventListener('online', online);
      navigator.serviceWorker?.removeEventListener('message', message);
      navigator.serviceWorker?.removeEventListener('controllerchange', controller);
    },
  };
}
