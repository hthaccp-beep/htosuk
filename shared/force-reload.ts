// When another HTOS window forces an update, this window must reload without the
// browser's "Leave site?" prompt, or it would keep running code the update removed.
// Only beforeunload warnings are affected, and only after a forced update starts.
let forcing = false;
const wrapped = new WeakMap<object, EventListener>();
type Target = Pick<Window, 'addEventListener' | 'removeEventListener'>;
export function installForceReloadBypass(target: Target) {
  const add = target.addEventListener.bind(target), remove = target.removeEventListener.bind(target);
  const wrap = (listener: EventListenerOrEventListenerObject) => {
    let result = wrapped.get(listener);
    if (!result) {
      result = function (this: unknown, event: Event) {
        if (forcing) return;
        return typeof listener === 'function' ? listener.call(this, event) : listener.handleEvent(event);
      };
      wrapped.set(listener, result);
    }
    return result;
  };
  target.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) =>
    add(type, (type === 'beforeunload' && listener ? wrap(listener) : listener) as EventListenerOrEventListenerObject, options)) as Target['addEventListener'];
  target.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) =>
    remove(type, (type === 'beforeunload' && listener ? wrapped.get(listener) || listener : listener) as EventListenerOrEventListenerObject, options)) as Target['removeEventListener'];
}
export const setForcedReload = (active: boolean) => { forcing = active; };

/** Removes the marker the service worker adds when it reloads this window. */
export function cleanReloadMarker(location: Pick<Location, 'href'>, history: Pick<History, 'replaceState' | 'state'>) {
  const url = new URL(location.href);
  if (!url.searchParams.has('htos-reload')) return;
  url.searchParams.delete('htos-reload');
  history.replaceState(history.state, '', url.pathname + url.search + url.hash);
}
