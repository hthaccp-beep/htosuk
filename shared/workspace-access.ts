// Which workspaces (Orders, HACCP, Menu) a person may open. Owner decision, 7 Dec 2026:
// one login per person, with an Orders / HACCP / Menu tick for each person in Staff settings.
// Kept free of React, Firebase and store imports so the browser, the server and tests share it.

export type ModuleId = 'orders' | 'kitchen' | 'menu';
export const MODULE_IDS: ModuleId[] = ['orders', 'kitchen', 'menu'];
export const MODULE_LABELS: Record<ModuleId, string> = {orders: 'Orders', kitchen: 'HACCP', menu: 'Menu'};

/** Permissions that only make sense inside one workspace. Unticking the workspace switches them off. */
export const MODULE_PERMISSIONS: Record<ModuleId, readonly string[]> = {
  orders: [
    'place_orders', 'create_orders', 'edit_drafts', 'submit_orders', 'view_order_history', 'view_received_orders',
    'view_other_users_orders', 'amend_orders', 'approve_orders', 'cancel_orders', 'delete_orders', 'delete_drafts',
    'scan_invoices', 'review_invoices', 'approve_invoice_credits',
    'view_price_changes', 'approve_price_changes', 'reject_price_changes', 'set_prices_directly', 'manage_new_items', 'view_price_history', 'manage_price_monitoring',
    'count_stock', 'approve_stock_counts',
  ],
  kitchen: ['view_kitchen_safety', 'record_kitchen_checks', 'review_kitchen_records', 'manage_kitchen_safety'],
  menu: ['view_menu_recipes', 'edit_menu_recipes', 'approve_menu_recipes', 'approve_menu_allergens'],
};

/** A tick on its own lets the person open the workspace and do the everyday work there. Review, setup and approval stay with their role. */
export const MODULE_BASIC_PERMISSIONS: Record<ModuleId, readonly string[]> = {
  orders: [],
  kitchen: ['view_kitchen_safety', 'record_kitchen_checks'],
  menu: ['view_menu_recipes'],
};

const moduleOf = new Map<string, ModuleId>();
for (const id of MODULE_IDS) for (const p of MODULE_PERMISSIONS[id]) moduleOf.set(p, id);
export function permissionModule(permission: string): ModuleId | null { return moduleOf.get(permission) || null; }

export interface ModuleUser { role?: string | null; workspaces?: unknown; }

/** The ticked workspaces, or null when the person has never been given ticks (they keep the access they had before ticks existed). The owner is never limited. */
export function tickedModules(user: ModuleUser | null | undefined): ModuleId[] | null {
  if (!user || user.role === 'CREATOR' || !Array.isArray(user.workspaces)) return null;
  return MODULE_IDS.filter(id => (user.workspaces as unknown[]).includes(id));
}

/** Before ticks: everyone opens Orders; only the owner and GMs open HACCP and Menu (owner decision, 2 Dec 2026). */
export const LEGACY_FULL_ACCESS_ROLES = ['CREATOR', 'GM'];
export function moduleOpen(user: ModuleUser | null | undefined, module: ModuleId): boolean {
  if (!user) return false;
  if (user.role === 'CREATOR') return true;
  const ticked = tickedModules(user);
  if (ticked) return ticked.includes(module);
  return module === 'orders' || LEGACY_FULL_ACCESS_ROLES.includes(String(user.role || ''));
}

/** What the ticks say about one permission: false = switched off, true = given by the tick, undefined = the role decides. */
export function moduleDecision(user: ModuleUser | null | undefined, permission: string): boolean | undefined {
  const ticked = tickedModules(user);
  if (!ticked) return undefined;
  const module = permissionModule(permission);
  if (!module) return undefined;
  if (!ticked.includes(module)) return false;
  return MODULE_BASIC_PERMISSIONS[module].includes(permission) ? true : undefined;
}

/** The ticks a person has now, for the Staff settings form (legacy people show what they can open today). */
export function currentTicks(user: ModuleUser | null | undefined): ModuleId[] {
  return MODULE_IDS.filter(id => moduleOpen(user, id));
}

/** Clean a list of ticks sent by the browser. */
export function cleanTicks(value: unknown): ModuleId[] | null {
  if (!Array.isArray(value)) return null;
  if (value.some(v => typeof v !== 'string' || !MODULE_IDS.includes(v as ModuleId))) return null;
  return MODULE_IDS.filter(id => value.includes(id));
}

/** Staff with Orders ticked still record delivery temperatures inside Orders, even without HACCP ticked. */
export const DELIVERY_TEMPERATURE_ACTIONS = ['ks-delivery-get', 'ks-delivery-record', 'ks-delivery-storage'];
export function withoutTicks<T extends ModuleUser>(user: T): T {
  if (!tickedModules(user)) return user;
  const copy = {...user} as T & {workspaces?: unknown};
  delete copy.workspaces;
  return copy;
}
/** 9.84: a person with the HACCP tick keeps what that tick gives (before, the tick was dropped here and only the role counted, so the probe step vanished). */
export function deliveryTemperatureUser<T extends ModuleUser>(user: T): T {
  return moduleOpen(user, 'orders') && !moduleOpen(user, 'kitchen') ? withoutTicks(user) : user;
}
