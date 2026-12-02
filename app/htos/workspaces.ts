// The three HTOS workspaces. One login and shared data; each workspace has its own menu.
// Kept free of React and store imports so it can be unit tested offline.

export type WorkspaceId = 'orders' | 'kitchen' | 'menu';

export interface WorkspaceInfo {
  id: WorkspaceId;
  name: string;
  short: string;
  description: string;
  home: string;
}

export const WORKSPACES: Record<WorkspaceId, WorkspaceInfo> = {
  orders: {id:'orders', name:'HTOS Orders', short:'Orders', description:'Place orders, receive deliveries, check invoices, stock and waste.', home:'/overview'},
  kitchen: {id:'kitchen', name:'HTOS Kitchen Safety', short:'Kitchen Safety', description:'Daily HACCP checks, temperatures, corrective actions and the inspection pack.', home:'/kitchen'},
  menu: {id:'menu', name:'HTOS Menu & Recipes', short:'Menu & Recipes', description:'Standard recipes, allergen review and Team Menu Cards.', home:'/menu'},
};
export const WORKSPACE_ORDER: WorkspaceId[] = ['orders', 'kitchen', 'menu'];

// Kitchen Safety sections. They used to be a row of tabs; now they are the workspace menu.
export interface KitchenSection {id: string; label: string; permission?: string; online?: boolean}
export const KITCHEN_SECTIONS: KitchenSection[] = [
  {id:'today', label:'Today'},
  {id:'record', label:'Record a check'},
  {id:'actions', label:'Corrective actions', online:true},
  {id:'records', label:'Records', online:true},
  {id:'scores', label:'Scores', online:true},
  {id:'documents', label:'Documents', online:true},
  {id:'allergens', label:'Allergens', online:true},
  {id:'pack', label:'Inspection pack', permission:'review_kitchen_records', online:true},
  {id:'setup', label:'Setup', permission:'manage_kitchen_safety', online:true},
];

export const MENU_SECTIONS = [
  {id:'dish', label:'Menu dishes'},
  {id:'preparation', label:'Preparation recipes'},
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

/** For now only the owner and GMs can open Kitchen Safety and Menu & Recipes (owner decision, 2 Dec 2026). */
export const EARLY_ACCESS_ROLES = ['CREATOR', 'GM'];
export function hasEarlyAccess(role?: string | null): boolean { return !!role && EARLY_ACCESS_ROLES.includes(role); }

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
