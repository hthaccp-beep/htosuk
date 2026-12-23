import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Loader2} from 'lucide-react';
import {useLocation} from 'react-router-dom';
import {useAppStore} from '../../store';
import {pendingWorkCount} from '../../shared/pending-work';
import {isOrdersScreen, onUploadList, UPLOAD_LIST_FORCE_AFTER, UPLOAD_LIST_FORCE_SECONDS, updateBlockerCount, updateHold} from '../../shared/update-safety';
import {setForcedReload} from '../../shared/force-reload';
import {startSafeUpdates, FORCE_AFTER, FORCE_SECONDS, type UpdateState} from './safe-updates';
import './safe-updates.css';
import release from '../../app-version.json';
import {UPDATE_REQUIRED_EVENT, WORK_SAVED_EVENT} from '../../shared/version-fetch';

export const requestUpdateCheck = () => window.dispatchEvent(new Event('htos-check-update'));

export function SafeUpdates({ready}: {ready: boolean}) {
  const location = useLocation();
  const current = useRef({ready, path: location.pathname, search: location.search});
  current.current = {ready, path: location.pathname, search: location.search};
  const controller = useRef<ReturnType<typeof startSafeUpdates>>();
  const [state, setState] = useState<UpdateState>({available: false, checking: false, applying: false, deferred: false, message: ''});
  const [dismissed, setDismissed] = useState(false);
  const [noticeHost, setNoticeHost] = useState<HTMLElement | null>(null);
  // The sign-in/workspace host can change without a route change.
  useLayoutEffect(() => { const host = document.getElementById('htos-update-notice'); if (host !== noticeHost) setNoticeHost(host); });
  // Something typed, picked or ticked on this screen that has not been saved yet. Cleared when the
  // screen changes or a save succeeds. Search boxes and filters can opt out with data-update-safe.
  const unsaved = useRef(false);
  useEffect(() => { unsaved.current = false; }, [location.pathname]);
  useEffect(() => {
    const mark = (event: Event) => {
      const target = event.target as Element | null;
      if (!target?.closest || !target.closest('#main-content') || target.closest('[data-update-ui], [data-update-safe]')) return;
      unsaved.current = true;
    };
    const saved = () => { unsaved.current = false; };
    document.addEventListener('input', mark, true); document.addEventListener('change', mark, true);
    window.addEventListener(WORK_SAVED_EVENT, saved);
    return () => { document.removeEventListener('input', mark, true); document.removeEventListener('change', mark, true); window.removeEventListener(WORK_SAVED_EVENT, saved); };
  }, []);
  const required = useRef(false);
  required.current = !!state.required;
  const frozen = useRef(false);
  useEffect(() => { const root = document.getElementById('root'); if (root) root.inert = frozen.current || !!state.required; }, [state.required]);
  useEffect(() => {
    const root = document.getElementById('root');
    const hold = () => {
      const store = useAppStore.getState();
      const controls = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type=checkbox]):not([type=radio]):not([type=hidden]), textarea')];
      return updateHold({
        ready: current.current.ready, signedIn: !!store.currentUser, path: current.current.path,
        pending: pendingWorkCount(), protectedWork: updateBlockerCount(),
        drafts: Object.keys(store.cart).length > 0 || store.manualCart.length > 0,
        teamListReady: new URLSearchParams(current.current.search).get('tab') === 'users' && !!document.querySelector('[data-update-safe-view="team"]'),
        editorOpen: [...document.querySelectorAll('dialog[open], [role=dialog], [aria-modal=true], [contenteditable=true], [aria-busy=true]')].some(element=>!element.closest('[data-update-ui]')),
        enteredText: controls.some(control => !control.disabled && !control.readOnly && !!control.value),
        unsavedChanges: unsaved.current,
      });
    };
    controller.current = startSafeUpdates({loadedVersion: release.version, hold, signedIn: () => !!useAppStore.getState().currentUser,
      pending: pendingWorkCount, forceReload: setForcedReload,
      canForce: () => !useAppStore.getState().currentUser || isOrdersScreen(current.current.path),
      // Upload & delivery list with no report open (owner, 23 Dec 2026): a phone left on an old version updates within ~20 seconds,
      // before staff start a new report, instead of after the usual 2 minutes and 30 seconds.
      forceAfter: () => onUploadList(current.current) ? UPLOAD_LIST_FORCE_AFTER : FORCE_AFTER,
      forceSeconds: () => onUploadList(current.current) ? UPLOAD_LIST_FORCE_SECONDS : FORCE_SECONDS,
      changed: next => { setState(next); if (next.available || next.applying) setDismissed(false); },
      freeze: active => { frozen.current = active; if (root) root.inert = active || required.current; },
    });
    const refused = () => controller.current?.required();
    window.addEventListener(UPDATE_REQUIRED_EVENT, refused);
    const check = () => { setDismissed(false); void controller.current?.check(); };
    window.addEventListener('htos-check-update', check);
    return () => { window.removeEventListener('htos-check-update', check); window.removeEventListener(UPDATE_REQUIRED_EVENT, refused); controller.current?.stop(); };
  }, []);
  const busy = !!(state.preparing || state.applying || state.checking);
  const progressLabel = state.reloading ? 'Reloading…' : state.applying ? 'Updating…' : 'Checking…';
  const notice = !state.required && !dismissed && !state.deferred && (state.available || state.message) ? <aside className="h-safe-update" aria-label="App updates" data-update-ui>
      <div role="status" aria-live={state.blocked ? 'assertive' : 'polite'}><strong>{state.applying ? 'Updating HTOS' : state.forced ? 'HTOS is updating' : state.preparing ? 'Checking your update' : state.blocked ? 'Update paused — your work is protected' : state.available ? 'A new HTOS update is ready' : 'HTOS updates'}</strong>
        <p>{state.message || 'HTOS updates automatically when this screen is safe and idle. Save unfinished work and close open forms first. You do not need to send an order.'}</p></div>
      <div className="h-safe-update-actions">
        {state.available || state.applying || state.forced ? <><button type="button" aria-busy={busy} disabled={busy} onClick={() => void controller.current?.apply()}>{busy&&<Loader2 className="h-update-spinner" size={18} aria-hidden="true"/>}{busy ? progressLabel : 'Update now'}</button>
          {!state.forced&&<button type="button" disabled={!!(state.applying || state.preparing)} title="Hide this notice for 15 minutes" onClick={() => { controller.current?.later(); document.querySelector<HTMLButtonElement>('.h-update-check')?.focus(); }}>Later</button>}</> :
          <button type="button" disabled={busy} onClick={() => setDismissed(true)}>Close</button>}
      </div>
    </aside> : null;
  return <>
    {noticeHost ? createPortal(notice, noticeHost) : notice}
    {state.required && !state.applying && createPortal(<div className="h-update-cover" role="alertdialog" aria-modal="true" aria-labelledby="h-update-required-title" data-update-ui>
      <strong id="h-update-required-title">Update to continue</strong>
      <p>This version of HTOS ({release.version}) is out of date. Update now to keep working. Your basket and saved work are kept.</p>
      {state.message && <p role="status" aria-live="polite">{state.message}</p>}
      <div className="h-safe-update h-update-required-actions"><div className="h-safe-update-actions"><button type="button" aria-busy={busy} disabled={busy || !state.available} onClick={() => void controller.current?.apply()}>{(busy || !state.available)&&<Loader2 className="h-update-spinner" size={18} aria-hidden="true"/>}{state.available ? (busy ? progressLabel : 'Update now') : 'Downloading the update…'}</button></div></div>
    </div>, document.body)}
    {state.applying && createPortal(<div className="h-update-cover" role="status" aria-live="polite" data-update-ui><Loader2 className="h-update-spinner" size={36} aria-hidden="true"/><strong>{state.reloading ? 'Opening updated HTOS…' : 'Updating HTOS…'}</strong><p>{state.message}</p><p>Please wait — there is no need to click again.<br/>Your saved data will stay unchanged.</p></div>, document.body)}
  </>;
}
