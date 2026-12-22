/**
 * Roles & access, grouped the way the menu is laid out (owner, 14 Dec 2026).
 *
 * One tick on screen can stand for several stored permissions that only make sense together (placing an order
 * needs four of them). Nothing about the stored permissions changes: no role is converted and the server and
 * database rules read the same names as before. A role saved earlier with only some of a tick's permissions
 * shows as "partly on" until someone ticks or unticks it.
 */
export type PermissionTick = { label: string; description: string; ids: string[] };
export type PermissionGroup = { title: string; hint: string; ticks: PermissionTick[] };

export const PERMISSION_GROUPS: PermissionGroup[] = [
  { title: 'Orders', hint: 'Placing and following supplier orders', ticks: [
    { label: 'Place orders', description: 'Start an order, save and edit drafts, delete their own drafts and send the order to the supplier.', ids: ['place_orders', 'create_orders', 'edit_drafts', 'submit_orders', 'delete_drafts'] },
    { label: 'See order history', description: 'Open past orders for their branches and suppliers.', ids: ['view_order_history'] },
    { label: 'Cancel orders', description: 'Cancel an order that has been sent.', ids: ['cancel_orders'] },
    { label: 'See prices', description: 'See prices and order totals. Needed for checking invoices.', ids: ['view_prices'] },
    { label: 'See incoming orders', description: 'For a branch that supplies others: see the orders it has received.', ids: ['view_received_orders'] },
    { label: 'See every branch', description: 'See data for all branches, not only their own.', ids: ['view_global_data'] },
    { label: 'See reports', description: 'Open Insights and reports. Also tick See prices.', ids: ['view_reports'] },
  ]},
  { title: 'Deliveries & invoices', hint: 'Checking what arrived and what was billed', ticks: [
    { label: 'Upload invoices & report deliveries', description: 'The staff upload page and delivery checks. Does not open Accounts review.', ids: ['scan_invoices'] },
    { label: 'Check invoices (Accounts)', description: 'Open Check invoices, raise claims and record credit notes. Also tick See prices.', ids: ['review_invoices'] },
    { label: 'Approve claims & credit notes', description: 'Approve or send back claims someone else prepared. Also tick See prices.', ids: ['approve_invoice_credits'] },
  ]},
  { title: 'Catalogue & prices', hint: 'Products, categories and what they cost', ticks: [
    { label: 'Manage products', description: 'Add and edit products, Bulk edit and import files.', ids: ['manage_products'] },
    { label: 'Manage categories', description: 'Add, rename and reorder categories.', ids: ['manage_categories'] },
    { label: 'Upload spec sheets', description: 'Attach supplier specification files to products.', ids: ['manage_product_specs'] },
    { label: 'See price changes', description: 'Open Price approvals & history.', ids: ['view_price_changes'] },
    { label: 'Approve or reject price changes', description: 'Decide on prices other people proposed.', ids: ['approve_price_changes', 'reject_price_changes'] },
    { label: 'Set prices without approval', description: 'Their own price changes apply straight away and they can remove a price. The owner and GM always have this.', ids: ['set_prices_directly'] },
    { label: 'New items from invoices', description: 'Add or link items a supplier billed that are not in the catalogue.', ids: ['manage_new_items'] },
  ]},
  { title: 'HACCP', hint: 'Kitchen safety checks and records', ticks: [
    { label: 'Open HACCP', description: 'See kitchen checks, temperatures and corrective actions.', ids: ['view_kitchen_safety'] },
    { label: 'Record checks', description: 'Record temperatures, checklists and delivery temperatures.', ids: ['record_kitchen_checks'] },
    { label: 'Review records', description: 'Manager review and closing corrective actions.', ids: ['review_kitchen_records'] },
    { label: 'Set up HACCP', description: 'Edit equipment, checklists, schedules and limits.', ids: ['manage_kitchen_safety'] },
  ]},
  { title: 'Menu & Recipes', hint: 'Standard recipes and allergens', ticks: [
    { label: 'Open Menu & Recipes', description: 'See recipes, cards and supplier specifications.', ids: ['view_menu_recipes'] },
    { label: 'Edit recipes', description: 'Create recipe drafts and choose supplier products.', ids: ['edit_menu_recipes'] },
    { label: 'Approve recipes', description: 'Approve recipe content.', ids: ['approve_menu_recipes'] },
    { label: 'Review and approve allergens', description: 'Record allergen answers and approve dish allergens.', ids: ['approve_menu_allergens'] },
  ]},
  { title: 'Stock & Waste', hint: 'Stock takes and the waste log', ticks: [
    { label: 'Open Stock & Waste', description: 'See stock takes, deliveries into stock and the waste log.', ids: ['view_stock'] },
    { label: 'Count stock', description: 'Start, fill in and submit stock takes.', ids: ['count_stock'] },
    { label: 'Approve stock takes', description: 'See expected stock, approve or send back stock takes.', ids: ['approve_stock_counts'] },
    { label: 'Record waste', description: 'Add waste entries and cancel their own mistakes.', ids: ['record_waste'] },
  ]},
  { title: 'Settings', hint: 'Each page also needs “Open Settings”', ticks: [
    { label: 'Open Settings', description: 'Shows Settings in the menu. Tick the pages they may open below.', ids: ['admin_access'] },
    { label: 'Team', description: 'Add and edit staff accounts.', ids: ['manage_users'] },
    { label: 'Roles & access', description: 'Change what each role can do.', ids: ['manage_roles'] },
    { label: 'Branches', description: 'Edit branch details, days and email.', ids: ['manage_branches'] },
    { label: 'Departments', description: 'Open the Departments page (only the owner or GM can save).', ids: ['manage_departments'] },
    { label: 'Suppliers', description: 'Add and edit suppliers and delivery times.', ids: ['manage_suppliers'] },
    { label: 'Accounts settings', description: 'Accounts email for claims and invoice check rules.', ids: ['manage_price_monitoring'] },
    { label: 'Service status', description: 'Email and scanning status, office copy.', ids: ['manage_email_config'] },
    { label: 'Audit history', description: 'See the record of changes.', ids: ['view_audit_logs'] },
    { label: 'Backup & restore', description: 'Download backups and import or export lists.', ids: ['manage_data'] },
  ]},
];

export type TickState = 'on' | 'partly' | 'off';
export const tickState = (tick: PermissionTick, held: readonly string[]): TickState => {
  const n = tick.ids.filter(id => held.includes(id)).length;
  return n === tick.ids.length ? 'on' : n ? 'partly' : 'off';
};
/** Ticking turns every permission of the tick on; unticking (from on) turns them all off. Other permissions are untouched. */
export function toggleTick<T extends string>(tick: PermissionTick, held: readonly T[]): T[] {
  return tickState(tick, held) === 'on' ? held.filter(id => !tick.ids.includes(id)) : [...new Set([...held, ...(tick.ids as T[])])];
}

/** Ready-made starting points when adding a role. They only pre-tick the boxes; nothing is saved until Save role. */
const PLACE = ['place_orders', 'create_orders', 'edit_drafts', 'submit_orders', 'delete_drafts'];
const STAFF = [...PLACE, 'view_order_history', 'scan_invoices', 'view_kitchen_safety', 'record_kitchen_checks', 'record_waste'];
const MANAGER = [...STAFF, 'view_prices', 'cancel_orders', 'view_reports', 'view_price_changes', 'review_kitchen_records', 'view_stock', 'count_stock'];
export const ROLE_TEMPLATES: { id: string; name: string; description: string; ids: string[] }[] = [
  { id: 'kitchen', name: 'Kitchen or floor staff', description: 'Orders, invoice upload, HACCP checks and waste. No prices.', ids: STAFF },
  { id: 'haccp', name: 'HACCP only', description: 'Records kitchen checks. Cannot order.', ids: ['view_kitchen_safety', 'record_kitchen_checks'] },
  { id: 'manager', name: 'Branch manager', description: 'Everything staff do, plus prices, cancelling, reports, HACCP review and stock counts.', ids: MANAGER },
  { id: 'approver', name: 'Senior manager (approver)', description: 'Branch manager, plus approving price changes, claims and stock takes.', ids: [...MANAGER, 'approve_price_changes', 'reject_price_changes', 'approve_invoice_credits', 'approve_stock_counts'] },
  { id: 'accounts', name: 'Accounts', description: 'Checks invoices and raises claims, sees prices and reports, opens Accounts settings. Cannot order.', ids: ['view_order_history', 'view_prices', 'view_reports', 'scan_invoices', 'review_invoices', 'view_price_changes', 'admin_access', 'manage_price_monitoring'] },
];
