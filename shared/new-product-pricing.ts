/**
 * New products follow the same price approval as price changes.
 *
 * Only the workspace owner (CREATOR) sets a new product's price directly, the
 * same rule the product workbench uses for existing products. Everyone else
 * saves the product with its price unknown and proposes the price, which an
 * approver accepts in Catalogue → Price approvals. Firestore rules enforce the
 * same split, so the browser cannot skip it.
 */
type PricedProduct = { casePrice?: unknown; packPrice?: unknown; [key: string]: unknown };

export function newProductPricesNeedApproval(user: { role?: string } | null | undefined): boolean {
  return user?.role !== 'CREATOR';
}

const positive = (value: unknown): number | undefined => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : undefined;
};

/** Removes prices from a new product and returns them as a proposal (or null when no price was entered). £0 or blank means unknown. */
export function splitNewProductPrices<T extends PricedProduct>(product: T): { product: Omit<T, 'casePrice' | 'packPrice'>; proposal: { newCasePrice?: number; newPackPrice?: number } | null } {
  const { casePrice, packPrice, ...rest } = product;
  const newCasePrice = positive(casePrice), newPackPrice = positive(packPrice);
  const proposal = newCasePrice === undefined && newPackPrice === undefined ? null : {
    ...(newCasePrice !== undefined ? { newCasePrice } : {}),
    ...(newPackPrice !== undefined ? { newPackPrice } : {}),
  };
  return { product: rest, proposal };
}

export const NEW_PRODUCT_PRICE_PENDING_MESSAGE = 'Product added. Its price now awaits approval in Catalogue → Price approvals and shows as unknown until approved.';
