// Only in-memory flags; never stores form values, passwords or order contents.
const blockers = new Set<symbol>();
export function protectUpdate() {
  const id = Symbol();
  blockers.add(id);
  return () => { blockers.delete(id); };
}
export const updateBlockerCount = () => blockers.size;

export interface UpdateSafety {
  ready: boolean;
  signedIn: boolean;
  path: string;
  pending: number;
  drafts: boolean;
  protectedWork: number;
  editorOpen: boolean;
  /** Any non-empty text box on the screen (used on screens outside HTOS Orders). */
  enteredText: boolean;
  /** Something was typed, picked or ticked on this screen since it opened or since the last save. */
  unsavedChanges?: boolean;
  /** Opt-in from the mounted, audited Team list; never inferred from the URL alone. */
  teamListReady?: boolean;
}
/** Read-only landing and list screens. Overview moved to /overview in 9.36 and was missing here. */
const LANDING = ['/', '/overview', '/orders', '/deliveries', '/reports'];
/**
 * HTOS Orders work screens. They no longer pause updates just by being open: only real unsaved
 * work does (a change since the last save, an open dialogue, a save still running). Before 9.81
 * these screens always paused updates, so staff signed out to get the update.
 */
export const ORDERS_WORK_SCREENS = ['/new-order', '/checks', '/checklists', '/stock', '/catalogue-prices'];
/** HTOS HACCP (9.82): same rules. Cooling timers live on the server, offline checks and manual drafts stay on the device. */
export const HACCP_SCREENS = ['/kitchen'];
const ORDERS_SCREENS = [...LANDING, ...ORDERS_WORK_SCREENS, ...HACCP_SCREENS];
/** HTOS Orders and HACCP screens, where a waiting update is forced after a short warning (Menu and Settings are not). */
export const isOrdersScreen = (path: string) => ORDERS_SCREENS.includes(path);
export function updateHold(state: UpdateSafety): string {
  if (!state.ready) return 'Waiting for your workspace to finish opening.';
  if (state.pending) return 'An action is still processing. Wait for its result before updating.';
  if (state.protectedWork) return 'Save or finish your work, then update. You do not need to send an order.';
  if (state.editorOpen) return 'Finish and close the open form or dialogue before updating.';
  // Unsent baskets are kept on this device and come back after the reload.
  if (ORDERS_SCREENS.includes(state.path)) {
    if (state.unsavedChanges) return 'Save or finish what you were doing on this screen, then update. Your basket is kept.';
    return '';
  }
  if (state.drafts) return 'Save or finish your work, then open Overview to update. You do not need to send an order.';
  if (state.enteredText) return 'Finish and close the open form or dialogue before updating.';
  // Other screens (Menu, Settings, unknown) fail closed, as before.
  const readyTeamList = state.path === '/settings' && state.teamListReady === true;
  if (state.signedIn && !readyTeamList) return 'Save your work, then return to Overview to update safely.';
  return '';
}

/** Upload & delivery with no report open (23 Dec 2026): a waiting update goes through after 10 s plus a 10 s warning. */
export const onUploadList = (at: {path: string; search: string}) => at.path === '/checks' && !new URLSearchParams(at.search).get('order');
export const UPLOAD_LIST_FORCE_AFTER = 10_000, UPLOAD_LIST_FORCE_SECONDS = 10;
