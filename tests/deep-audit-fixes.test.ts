import test from 'node:test';
import assert from 'node:assert/strict';

import { createUserAdminHandler, type UserAdminDependencies, type UserDoc } from '../server/user-admin-service.ts';
import { validateOrderCreation, validateOrderDeletion, OrderAuthorizationError } from '../server/order-authorization.ts';
import { renderCreditClaimEmailHtml } from '../server/email-outbox-service.ts';
import { generateOrderEmailContent, generateCreditNoteEmailContent } from '../utils/orderEmail.ts';
import { secureRead } from '../server/secure-read-service.ts';
import { invoiceCaseAction } from '../server/invoice-case-service.ts';
import { validateOcrAuthorization, validateOcrPayload, OcrSecurityError } from '../server/ocr-security.ts';
import { calculateOrderTotals } from '../utils/orderPricing.ts';
import { computeFulfillmentStatus } from '../utils/fulfillmentEngine.ts';
import { isOpenOrActionable } from '../utils/orderLifecycle.ts';
import { sanitizePersistencePayload } from '../store.ts';
import { recipeGaps, newRecipe, newIngredient } from '../shared/menu-recipes.ts';
import { activateDuePriceNotices } from '../utils/priceScheduler.ts';
import {
  formatSupplierItemCode,
  formatSupplierOptionLabel,
  buildSimpleInvoiceTable,
} from '../shared/simple-invoice-table.ts';
import { day, ukDateKey } from '../app/htos/ui.tsx';
import { extractionCase } from './fixtures/invoice-extraction.ts';

function mockResponse() {
  const res = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: undefined as any,
    setHeader(name: string, value: string) {
      res.headers[name] = value;
      return res;
    },
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(data: unknown) {
      res.body = data;
      return res;
    },
    end() {
      return res;
    },
  };
  return res;
}

function makeUserAdminDeps(users: Record<string, UserDoc>, rolePerms?: Record<string, string[]>): UserAdminDependencies {
  const store = { ...users };
  return {
    verifyToken: async (token: string) => ({ uid: token }),
    getUser: async (uid: string) => store[uid],
    getBranch: async (branchId: string) => ({ id: branchId, name: `Branch ${branchId}` }),
    createUserAuth: async ({ email }) => ({ uid: `uid_${email}` }),
    updateUserAuth: async () => {},
    revokeUserTokens: async () => {},
    deleteUserAuth: async () => {},
    createUserProfile: async (uid, data) => { store[uid] = data; },
    updateUserProfile: async (uid, data) => { store[uid] = { ...store[uid], ...data }; },
    deleteUserProfile: async (uid) => { delete store[uid]; },
    getRolePermissions: async () => rolePerms,
  };
}

// 1. Manager privilege escalation & supplier/department containment
test('1. Manager cannot grant restricted privileges or out-of-scope suppliers/departments to Staff', async () => {
  const manager: UserDoc = {
    id: 'mgr1',
    username: 'mgr@example.test',
    displayName: 'Branch Manager',
    role: 'MANAGER',
    branchId: 'b1',
    branchIds: ['b1'],
    allBranches: false,
    allSuppliers: false,
    supplierIds: ['s1'],
    allDepartments: false,
    departmentIds: ['d1'],
    active: true,
  };
  const staff: UserDoc = {
    id: 'staff1',
    username: 'staff@example.test',
    displayName: 'Branch Staff',
    role: 'STAFF',
    branchId: 'b1',
    branchIds: ['b1'],
    allBranches: false,
    allSuppliers: false,
    supplierIds: ['s1'],
    allDepartments: false,
    departmentIds: ['d1'],
    active: true,
  };

  const handler = createUserAdminHandler(makeUserAdminDeps({ mgr1: manager, staff1: staff }));

  // Attempt granting admin_access
  const resAdmin = mockResponse();
  await handler(
    {
      method: 'POST',
      headers: { authorization: 'Bearer mgr1' },
      body: { action: 'update', data: { id: 'staff1', permissionMode: 'CUSTOM', customPermissions: ['create_orders', 'admin_access'] } },
    },
    resAdmin
  );
  assert.equal(resAdmin.statusCode, 403);

  // Attempt granting out-of-scope supplier
  const resSupplier = mockResponse();
  await handler(
    {
      method: 'POST',
      headers: { authorization: 'Bearer mgr1' },
      body: { action: 'update', data: { id: 'staff1', allSuppliers: false, supplierIds: ['s1', 's2'] } },
    },
    resSupplier
  );
  assert.equal(resSupplier.statusCode, 403);

  // Attempt granting out-of-scope department
  const resDept = mockResponse();
  await handler(
    {
      method: 'POST',
      headers: { authorization: 'Bearer mgr1' },
      body: { action: 'update', data: { id: 'staff1', allDepartments: false, departmentIds: ['d1', 'd2'] } },
    },
    resDept
  );
  assert.equal(resDept.statusCode, 403);
});

// 2. Manager cannot delete multi-branch Staff spanning another branch or escalate own permissions
test('2. Manager cannot delete multi-branch Staff outside their branch or self-escalate permissions', async () => {
  const manager: UserDoc = {
    id: 'mgr1',
    username: 'mgr@example.test',
    displayName: 'Branch Manager',
    role: 'MANAGER',
    branchId: 'b1',
    branchIds: ['b1'],
    allBranches: false,
    active: true,
  };
  const multiBranchStaff: UserDoc = {
    id: 'staff2',
    username: 'multi@example.test',
    displayName: 'Multi Branch Staff',
    role: 'STAFF',
    branchId: 'b1',
    branchIds: ['b1', 'b2'],
    allBranches: false,
    active: true,
  };

  const handler = createUserAdminHandler(makeUserAdminDeps({ mgr1: manager, staff2: multiBranchStaff }));

  const resDel = mockResponse();
  await handler(
    { method: 'POST', headers: { authorization: 'Bearer mgr1' }, body: { action: 'delete', data: { id: 'staff2' } } },
    resDel
  );
  assert.equal(resDel.statusCode, 403);

  // Self-permission escalation guard
  const resSelf = mockResponse();
  await handler(
    {
      method: 'POST',
      headers: { authorization: 'Bearer mgr1' },
      body: { action: 'update', data: { id: 'mgr1', permissionMode: 'CUSTOM', customPermissions: ['manage_users', 'admin_access'] } },
    },
    resSelf
  );
  assert.equal(resSelf.statusCode, 403);
});

// 3. settings/role_permissions threading in server/order-authorization.ts
test('3. Order authorization honors custom settings/role_permissions overrides', () => {
  const staff = {
    id: 'u1',
    role: 'STAFF' as const,
    branchId: 'b1',
    branchIds: ['b1'],
    active: true,
    allSuppliers: true,
    allDepartments: true,
  };

  // Revoke create_orders from STAFF via settings/role_permissions
  assert.throws(
    () =>
      validateOrderCreation(
        staff,
        { id: 'ord1', orderedByUserId: 'u1', branchId: 'b1', supplierId: 's1', status: 'PLACED', items: [] },
        { STAFF: ['view_orders'] }
      ),
    (err: unknown) => err instanceof OrderAuthorizationError && err.status === 403
  );

  // Grant delete_drafts to MANAGER via settings/role_permissions for deleting another user's DRAFT
  const manager = {
    id: 'm1',
    role: 'MANAGER' as const,
    branchId: 'b1',
    branchIds: ['b1'],
    active: true,
    allSuppliers: true,
  };
  assert.doesNotThrow(() =>
    validateOrderDeletion(
      manager,
      { id: 'ord1', branchId: 'b1', supplierId: 's1', status: 'DRAFT', orderedByUserId: 'other' } as any,
      { MANAGER: ['delete_drafts'] }
    )
  );
  // Revoking delete_drafts denies MANAGER from deleting another user's DRAFT
  assert.throws(
    () =>
      validateOrderDeletion(
        manager,
        { id: 'ord1', branchId: 'b1', supplierId: 's1', status: 'DRAFT', orderedByUserId: 'other' } as any,
        { MANAGER: ['view_orders'] }
      ),
    (err: unknown) => err instanceof OrderAuthorizationError && err.status === 403
  );
});

// 4. HTML escaping in email-outbox-service.ts and utils/orderEmail.ts
test('4. Credit claim and order email HTML templates escape untrusted HTML/script characters', () => {
  const xss = '<script>alert("xss")</script><img src=x onerror=alert(1)>';
  const claimHtml = renderCreditClaimEmailHtml(
    {
      cnRef: `CN-${xss}`,
      claimDate: '2026-06-15T10:00:00.000Z',
      invoiceNumber: `INV-${xss}`,
      totalClaimAmount: 12.5,
      supplierEmail: 'supplier@example.test',
      branchCcEmail: 'branch@example.test',
      emailStatus: 'PENDING',
      notes: xss,
      items: [{ id: 'item1', description: xss, issueType: 'SHORTAGE', orderedQtyStr: '1', deliveredQtyStr: '0', expectedPrice: 12.5, invoicedPrice: 12.5, claimAmount: 12.5 }],
    },
    { id: 'b1', name: `Branch ${xss}` } as any,
    { id: 's1', name: `Supplier ${xss}` } as any
  );
  assert.equal(claimHtml.includes('<script>'), false);
  assert.equal(claimHtml.includes('<img src=x'), false);
  assert.ok(claimHtml.includes('&lt;script&gt;'));

  const order: any = {
    id: 'ord-123456',
    branchId: 'b1',
    supplierId: 's1',
    branchName: `Branch ${xss}`,
    supplierName: `Supplier ${xss}`,
    createdAt: '2026-06-15T10:00:00.000Z',
    deliveryDate: '2026-06-16',
    createdByUserName: xss,
    notes: xss,
    items: [{ productId: 'p1', productNameSnapshot: xss, itemCodeSnapshot: xss, caseQty: 1, packQty: 0 }],
    manualItems: [{ id: 'm1', description: xss, caseQty: 1, packQty: 0, note: xss }],
  };
  const orderMail = generateOrderEmailContent(order, { id: 'b1', name: `Branch ${xss}` } as any, { id: 's1', name: `Supplier ${xss}` } as any);
  assert.equal(orderMail.htmlBody.includes('<script>'), false);
  assert.ok(orderMail.htmlBody.includes('&lt;script&gt;'));

  const cnMail = generateCreditNoteEmailContent(
    order,
    { id: 'b1', name: `Branch ${xss}` } as any,
    { id: 's1', name: `Supplier ${xss}` } as any,
    {
      cnRef: `CN-${xss}`,
      claimDate: '2026-06-16T10:00:00.000Z',
      invoiceNumber: `INV-${xss}`,
      totalClaimAmount: 10,
      supplierEmail: 's@example.test',
      emailStatus: 'PENDING',
      items: [{ description: xss, issueType: 'PRICE_OVERCHARGE', orderedQtyStr: '1', deliveredQtyStr: '1', expectedPrice: 10, invoicedPrice: 20, claimAmount: 10 }],
    } as any
  );
  assert.equal(cnMail.htmlBody.includes('<script>'), false);
  assert.ok(cnMail.htmlBody.includes('&lt;script&gt;'));
});

// 5. Block linked-supplier DRAFT order reads in server/secure-read-service.ts
test('5. secureRead blocks linked-supplier reads of DRAFT orders from other branches', async () => {
  const docs: Record<string, any> = {
    'users/u_supplier': {
      role: 'STAFF',
      active: true,
      branchId: 'b_kitchen',
      branchIds: ['b_kitchen'],
      allBranches: false,
      allSuppliers: false,
      supplierIds: [],
      permissionMode: 'CUSTOM',
      customPermissions: ['view_received_orders'],
    },
    'settings/role_permissions': { map: {} },
    'branches/b_kitchen': { name: 'Central Kitchen', actsAsSupplier: true, active: true },
    'suppliers/s_kitchen': { name: 'Central Kitchen', linkedBranchId: 'b_kitchen', active: true },
    'orders/ord_draft': {
      branchId: 'b_other',
      supplierId: 's_kitchen',
      status: 'DRAFT',
      createdAt: '2026-06-15T10:00:00.000Z',
      items: [],
    },
    'orders/ord_placed': {
      branchId: 'b_other',
      supplierId: 's_kitchen',
      status: 'PLACED',
      createdAt: '2026-06-15T10:05:00.000Z',
      items: [],
    },
  };

  const makeSnap = (path: string) => ({
    id: path.split('/').at(-1),
    exists: path in docs,
    data: () => (path in docs ? structuredClone(docs[path]) : undefined),
  });
  const docRef = (path: string) => ({ get: async () => makeSnap(path) });
  const db: any = {
    doc: docRef,
    collection: (col: string) => {
      const filters: Array<[string, string, any]> = [];
      const q: any = {
        doc: (id: string) => docRef(`${col}/${id}`),
        where(field: string, op: string, val: any) {
          filters.push([field, op, val]);
          return q;
        },
        orderBy() {
          return q;
        },
        startAfter() {
          return q;
        },
        limit() {
          return q;
        },
        async get() {
          const matched = Object.keys(docs)
            .filter((k) => k.startsWith(`${col}/`))
            .filter((k) =>
              filters.every(([f, op, v]) => {
                const val = docs[k][f];
                if (op === '==') return val === v;
                if (op === '>=') return val >= v;
                if (op === '<=') return val <= v;
                return true;
              })
            )
            .map(makeSnap);
          return { docs: matched };
        },
      };
      return q;
    },
  };

  // Single-order lookup of another branch's DRAFT should be denied
  await assert.rejects(
    () => secureRead(db, 'u_supplier', { resource: 'orders', id: 'ord_draft' }),
    /access|permission/i
  );

  // Incoming query by supplierId should return PLACED orders and omit DRAFT orders
  const incoming = await secureRead(db, 'u_supplier', { resource: 'orders', supplierId: 's_kitchen' });
  assert.deepEqual(incoming.records.map((r: any) => r.id), ['ord_placed']);
});

// 6. Invoice case service: enforce view_prices on CREDIT download
test('6. invoiceCaseAction blocks CREDIT document download when user lacks view_prices', async () => {
  const data = new Map<string, any>(Object.entries({
    'users/u_noprice': {
      role: 'STAFF',
      active: true,
      branchId: 'b1',
      branchIds: ['b1'],
      allBranches: false,
      allSuppliers: true,
      permissionMode: 'CUSTOM',
      customPermissions: ['scan_invoices', 'review_invoices'], // explicitly no view_prices
    },
    'settings/role_permissions': { map: {} },
    '_invoice_cases/case1': {
      id: 'case1',
      branchId: 'b1',
      supplierId: 's1',
      status: 'DRAFT',
      documents: [{ id: 'doc_credit', kind: 'CREDIT', name: 'cn.pdf', mime: 'application/pdf', size: 10, sha256: 'abc' }],
    },
  }));
  const docRef = (path: string) => ({
    get: async () => ({ id: path.split('/').at(-1), exists: data.has(path), data: () => structuredClone(data.get(path)) }),
  });
  const db: any = {
    doc: docRef,
    collection: (col: string) => ({
      doc: (id: string) => docRef(`${col}/${id}`),
      get: async () => ({ docs: [] }),
    }),
  };

  await assert.rejects(
    () => invoiceCaseAction(db, 'u_noprice', { action: 'invoice-case-document', caseId: 'case1', documentId: 'doc_credit' }, true),
    /Document not available/i
  );
});

// 7. Strict active/branch/PDF header checks in server/ocr-security.ts
test('7. OCR security rejects inactive users, out-of-scope branches, and invalid PDF headers', () => {
  assert.throws(
    () =>
      validateOcrAuthorization(
        { id: 'u1', role: 'STAFF', branchId: 'b1', active: false },
        { branchId: 'b1' }
      ),
    (err: unknown) => err instanceof OcrSecurityError && err.status === 403
  );

  assert.throws(
    () =>
      validateOcrAuthorization(
        { id: 'u1', role: 'STAFF', branchId: 'b1', branchIds: ['b1'], allBranches: false, active: true },
        { branchId: 'b2' }
      ),
    (err: unknown) => err instanceof OcrSecurityError && err.status === 403
  );

  // Forged PDF without %PDF- magic bytes
  assert.throws(
    () =>
      validateOcrPayload({
        base64str: Buffer.from('NOT_A_PDF_FILE_CONTENT').toString('base64'),
        mimeType: 'application/pdf',
      }),
    (err: unknown) => err instanceof OcrSecurityError && err.status === 400
  );

  // Valid PDF passes
  const valid = validateOcrPayload({
    base64str: Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF').toString('base64'),
    mimeType: 'application/pdf',
  });
  assert.equal(valid.mimeType, 'application/pdf');
});

// 8. orderPricing.ts VAT fallback to product.vatRate
test('8. calculateOrderTotals falls back to product.vatRate when item.vatRate is omitted', () => {
  const result = calculateOrderTotals(
    [{ productId: 'p1', productNameSnapshot: 'Drinks', caseQty: 2, packQty: 0, casePriceSnapshot: 10, packPriceSnapshot: 0 }],
    [],
    [{ id: 'p1', name: 'Drinks', vatRate: 0.2, casePrice: 10, packPrice: 0 } as any]
  );
  assert.equal(result.pricedSubtotal, 20);
  assert.equal(result.vatTotal, 4);
  assert.equal(result.grandTotal, 24);
});

// 9. fulfillmentEngine.ts: over-shipping on one line must not mask shortages on another
test('9. computeFulfillmentStatus reports PARTIAL when one line is over-shipped and another is short', () => {
  const res = computeFulfillmentStatus([
    { productId: 'p1', productNameSnapshot: 'Item A', caseQty: 10, packQty: 0, sentCaseQty: 12, sentPackQty: 0 },
    { productId: 'p2', productNameSnapshot: 'Item B', caseQty: 10, packQty: 0, sentCaseQty: 8, sentPackQty: 0, shortageReason: 'Out of Stock' },
  ]);
  assert.equal(res.status, 'PARTIAL');
  assert.equal(res.hasShortages, true);
  assert.equal(res.totalShortUnits, 2);
  assert.equal(res.shortItemCount, 1);
});

// 10. orderLifecycle.ts: CANCELLED and archived orders are not open/actionable
test('10. isOpenOrActionable returns false for CANCELLED and archived orders', () => {
  assert.equal(
    isOpenOrActionable({ status: 'CANCELLED', receivedStatus: 'NEW', fulfillmentStatus: 'UNFULFILLED' }),
    false
  );
  assert.equal(
    isOpenOrActionable({ status: 'PLACED', archived: true, receivedStatus: 'NEW' }),
    false
  );
});

// 11. store.ts recursive sanitizePersistencePayload
test('11. sanitizePersistencePayload recursively strips nested undefined fields while keeping 0, false, empty string, and null', () => {
  const cleaned: any = sanitizePersistencePayload({
    top: 'ok',
    removed: undefined,
    zero: 0,
    empty: '',
    flag: false,
    nullable: null,
    nested: { keep: 1, drop: undefined, deeper: { drop2: undefined, keep2: 'yes' } },
    items: [{ id: 'a', note: undefined, qty: 0 }, undefined, { id: 'b', qty: 2 }],
  });
  assert.equal('removed' in cleaned, false);
  assert.equal(cleaned.zero, 0);
  assert.equal(cleaned.empty, '');
  assert.equal(cleaned.flag, false);
  assert.equal(cleaned.nullable, null);
  assert.equal('drop' in cleaned.nested, false);
  assert.equal('drop2' in cleaned.nested.deeper, false);
  assert.equal(cleaned.nested.deeper.keep2, 'yes');
  assert.equal(cleaned.items.length, 2);
  assert.equal('note' in cleaned.items[0], false);
});

// 12. shared/menu-recipes.ts rejects zero, negative, and NaN quantities/portions
test('12. recipeGaps flags zero, negative, and NaN yields, portions, and ingredient quantities', () => {
  const recipe = newRecipe('dish');
  recipe.category = 'Mains';
  recipe.yieldQuantity = -5;
  recipe.yieldUnit = 'kg';
  recipe.portions = 0;
  recipe.method = 'Cook thoroughly.';
  recipe.plating = 'Serve hot.';
  const ing = newIngredient();
  ing.name = 'Sauce';
  ing.quantity = Number.NaN;
  ing.unit = 'ml';
  ing.preferred = {
    productId: 'p1',
    supplierId: 's1',
    productName: 'Soy Sauce',
    supplierName: 'Supplier A',
    itemCode: 'S1',
    packSize: '1L',
    note: '',
  };
  recipe.ingredients = [ing];

  const gaps = recipeGaps(recipe);
  assert.ok(gaps.some((g) => g.includes('yield')));
  assert.ok(gaps.some((g) => g.includes('portions')));
  assert.ok(gaps.some((g) => g.includes('Sauce') && g.includes('quantity')));
});

// 13. utils/priceScheduler.ts unique UUID IDs & accurate preserved unit prices
test('13. activateDuePriceNotices preserves unaffected unit prices in history and generates unique IDs', () => {
  const products: any[] = [
    { id: 'p1', name: 'Noodles', itemCode: 'N1', supplierId: 's1', casePrice: 25, packPrice: 5 },
    { id: 'p2', name: 'Broth', itemCode: 'B1', supplierId: 's1', casePrice: 30, packPrice: 6 },
  ];
  const notices: any[] = [
    {
      id: 'n1',
      productId: 'p1',
      productName: 'Noodles',
      itemCode: 'N1',
      supplierId: 's1',
      supplierName: 'Sup',
      status: 'APPROVED',
      effectiveDate: '2026-01-01',
      oldCasePrice: 25,
      newCasePrice: 0, // legacy 0 while updating pack price -> preserve 25
      oldPackPrice: 5,
      newPackPrice: 6,
      invoiceNumber: 'INV-1',
    },
    {
      id: 'n2',
      productId: 'p2',
      productName: 'Broth',
      itemCode: 'B1',
      supplierId: 's1',
      supplierName: 'Sup',
      status: 'APPROVED',
      effectiveDate: '2026-01-01',
      oldCasePrice: 30,
      newCasePrice: 32,
      oldPackPrice: 6,
      newPackPrice: 6,
      invoiceNumber: 'INV-2',
    },
  ];
  const res = activateDuePriceNotices({ notices, products, currentDateIso: '2026-06-15' });
  assert.equal(res.updatedProducts[0].casePrice, 25);
  assert.equal(res.updatedProducts[0].packPrice, 6);
  assert.equal(res.generatedHistoryRecords.length, 2);
  assert.equal(res.generatedHistoryRecords[0].newCasePrice, 25);
  assert.notEqual(res.generatedHistoryRecords[0].id, res.generatedHistoryRecords[1].id);
});

// 14. UK Europe/London date formatting across ui.tsx
test('14. UK date helpers handle BST timestamps consistently in Europe/London timezone', () => {
  // 2026-06-15 23:30 UTC is 2026-06-16 00:30 BST in London
  assert.equal(ukDateKey('2026-06-15T23:30:00.000Z'), '2026-06-16');
  assert.equal(day('2026-06-15'), '15 Jun 2026');
  assert.equal(day('2026-06-15T23:30:00.000Z'), '16 Jun 2026');
});

// 15. Simple invoice table preserves clean supplier code/label formatting and alphabetical sorting
test('15. simple-invoice-table hides raw UUID codes and sorts supplier options alphabetically', () => {
  assert.equal(formatSupplierItemCode('001789b5-2a73-4060-b6be-4f2613b33fba'), '');
  assert.equal(formatSupplierItemCode('FS-102'), 'FS-102');
  assert.equal(formatSupplierOptionLabel({ code: '001789b5-2a73-4060-b6be-4f2613b33fba', name: 'Onion', price: 0 }), 'Onion');
  assert.equal(formatSupplierOptionLabel({ code: 'ON01', name: 'Onion', price: 12.5 }), 'Onion · ON01 (£12.50)');

  const baseCase = extractionCase();
  const table = buildSimpleInvoiceTable(baseCase, [
    { id: 'p2', supplierId: baseCase.supplierId, itemCode: '001789b5-2a73-4060-b6be-4f2613b33fba', name: 'Spinach', casePrice: 0, packPrice: 0, active: true } as any,
    { id: 'p1', supplierId: baseCase.supplierId, itemCode: 'AP01', name: 'Apple', casePrice: 10, packPrice: 0, active: true } as any,
  ]);
  assert.deepEqual(
    table.supplierOptions.map((o) => formatSupplierOptionLabel(o)),
    ['Apple · AP01 (£10.00)', 'Spinach']
  );
});
