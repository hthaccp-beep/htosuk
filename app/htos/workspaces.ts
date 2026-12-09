// The three HTOS workspaces. One login and shared data; each workspace has its own menu.
// Kept free of React and store imports so it can be unit tested offline.
import {moduleOpen,type ModuleUser} from '../../shared/workspace-access';
export {moduleOpen};

export type WorkspaceId = 'orders' | 'kitchen' | 'menu';

export interface WorkspaceInfo {
  id: WorkspaceId;
  name: string;
  short: string;
  description: string;
  home: string;
}

export const WORKSPACES: Record<WorkspaceId, WorkspaceInfo> = {
  orders: {id:'orders', name:'HTOS Orders', short:'Orders', description:'Place orders, receive deliveries, check invoices and stock.', home:'/overview'},
  kitchen: {id:'kitchen', name:'HTOS HACCP', short:'HACCP', description:'Daily checks, temperatures, waste log, corrective actions and the inspection pack.', home:'/kitchen'},
  menu: {id:'menu', name:'HTOS Menu', short:'Menu', description:'Standard recipes, allergen review and Team Menu Cards.', home:'/menu'},
};
export const WORKSPACE_ORDER: WorkspaceId[] = ['orders', 'kitchen', 'menu'];

// HACCP sections. They used to be a row of tabs; now they are the workspace menu.
/** hidden: still opens from an old link or bookmark, but is not in the menu (HACCP flow study, 9 Dec 2026). */
export interface KitchenSection {id: string; label: string; group: 'routines'|'intelligence'|'manager'; permission?: string; online?: boolean; hidden?: boolean}
export const KITCHEN_GROUPS = {routines:'Today', intelligence:'Intelligence', manager:'Manager'} as const;
/**
 * One flow (owner, 9 Dec 2026, HACCP flow study): staff do every check on Daily tasks, managers set everything up in
 * HACCP setup. The older ways in (Getting started, Cooking & reheating, Cooling, Checklists, More routines, HACCP forms,
 * Deliveries) are hidden from the menu so each check is listed once; their links still open.
 */
export const KITCHEN_SECTIONS: KitchenSection[] = [
  {id:'today', label:'Daily tasks', group:'routines'},
  {id:'start', label:'Getting started', group:'routines', online:true, hidden:true},
  {id:'cooking', label:'Cooking & reheating', group:'routines', hidden:true},
  {id:'cooling', label:'Cooling', group:'routines', online:true, hidden:true},
  {id:'checklists', label:'Checklists', group:'routines', hidden:true},
  {id:'record', label:'More routines', group:'routines', hidden:true},
  {id:'forms', label:'HACCP forms', group:'routines', hidden:true},
  {id:'deliveries', label:'Deliveries', group:'routines', online:true, hidden:true},
  {id:'allergens', label:'Menu allergens', group:'intelligence', online:true},
  // Waste moved here from Orders (owner, 3 Dec 2026). Uses the Stock & Waste permissions and server actions.
  {id:'waste', label:'Waste log', group:'intelligence', permission:'view_stock', online:true},
  {id:'scores', label:'Hygiene scores', group:'intelligence', online:true},
  {id:'records', label:'Records & reports', group:'manager', online:true},
  {id:'actions', label:'Corrective actions', group:'manager', online:true},
  {id:'documents', label:'Documents', group:'manager', online:true},
  {id:'setup', label:'HACCP setup', group:'manager', permission:'manage_kitchen_safety', online:true},
  // EHO report (owner, 5 Dec 2026, after the ukfoodsafety.app study): one page for an inspector visit.
  {id:'eho', label:'EHO report', group:'manager', permission:'review_kitchen_records', online:true},
  {id:'pack', label:'Inspection pack', group:'manager', permission:'review_kitchen_records', online:true},
  // The company HACCP manual (owner, 5 Dec 2026): editable pages linked to the forms.
  {id:'manual', label:'HACCP manual', group:'manager', online:true},
  {id:'overview', label:'All branches', group:'manager', online:true},
];
export const KITCHEN_HOME_TAB = 'today';

export const MENU_SECTIONS = [
  {id:'dish', label:'Menu dishes'},
  {id:'preparation', label:'Preparation recipes'},
  {id:'costing', label:'Costing', permission:'view_prices'},
] as const;

/** Pages shared by every workspace (they keep the menu of the workspace you came from). */
export const SHARED_PATHS = ['/settings'];

/** Which workspace a page belongs to. Null for the picker and shared pages. */
export function workspaceForPath(pathname: string): WorkspaceId | null {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/' || SHARED_PATHS.includes(path)) return null;
  if (path === '/kitchen' || path.startsWith('/kitchen/')) return 'kitchen';
  if (path === '/menu' || path.startsWith('/menu/')) return 'menu';
  return 'orders';
}

/** People without Orders / HACCP / Menu ticks keep the 2 Dec 2026 rule: only the owner and GMs can open Kitchen Safety and Menu & Recipes (owner decision, 2 Dec 2026). */
export const EARLY_ACCESS_ROLES = ['CREATOR', 'GM'];
export function hasEarlyAccess(role?: string | null): boolean { return !!role && EARLY_ACCESS_ROLES.includes(role); }
/** The waste log lives in HACCP. People who cannot open HACCP keep it inside Stock in Orders. */
export function wasteInHaccp(user?: string | ModuleUser | null): boolean { return typeof user === 'string' || !user ? hasEarlyAccess(user as string|null|undefined) : moduleOpen(user, 'kitchen'); }

/** Workspaces a person can open, in the fixed display order. */
export function availableWorkspaces(access: {orders: boolean; kitchen: boolean; menu: boolean}): WorkspaceId[] {
  return WORKSPACE_ORDER.filter(id => access[id]);
}

/** Where "/" should send someone: straight in when they have one workspace, otherwise the picker. */
export function homeFor(workspaces: WorkspaceId[]): string | null {
  return workspaces.length === 1 ? WORKSPACES[workspaces[0]].home : null;
}

const LAST_KEY = 'htos.lastWorkspace';
export function rememberWorkspace(id: WorkspaceId) {
  try { localStorage.setItem(LAST_KEY, id); } catch { /* private mode: nothing to remember */ }
}
export function lastWorkspace(): WorkspaceId | null {
  try {
    const value = localStorage.getItem(LAST_KEY);
    return value === 'orders' || value === 'kitchen' || value === 'menu' ? value : null;
  } catch { return null; }
}
