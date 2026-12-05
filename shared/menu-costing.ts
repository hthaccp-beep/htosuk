// Recipe costing: pure calculations shared by the server and screens. Money is in pounds, rounded only for display.
export const COST_UNITS = ['g', 'kg', 'ml', 'l', 'each', 'portion'] as const;
export type CostUnit = typeof COST_UNITS[number];
const BASE: Record<CostUnit, {dim: 'mass' | 'volume' | 'count'; factor: number}> = {
  g: {dim: 'mass', factor: 1}, kg: {dim: 'mass', factor: 1000}, ml: {dim: 'volume', factor: 1}, l: {dim: 'volume', factor: 1000},
  each: {dim: 'count', factor: 1}, portion: {dim: 'count', factor: 1}
};
/** Converts an amount between units of the same kind (g↔kg, ml↔l, each↔portion). Null when the kinds differ. */
export function convert(quantity: number, from: CostUnit, to: CostUnit): number | null {
  const a = BASE[from], b = BASE[to];
  if (!a || !b || a.dim !== b.dim) return null;
  return quantity * a.factor / b.factor;
}

/** How one ingredient name is costed. Chosen once by a person and applied to every recipe that uses that name. */
export interface IngredientMatch {
  key: string;
  name: string;
  productId: string;
  supplierId: string;
  productName: string;
  supplierName: string;
  itemCode: string;
  packSize: string;
  /** Which approved price buys the stated contents. */
  basis: 'pack' | 'case';
  /** What that pack or case holds, e.g. 1000 g or 50 each. */
  contains: number;
  containsUnit: CostUnit;
  /** Usable share after trimming, defrosting or cooking loss; 100 means all of it. */
  yieldPercent: number;
  /** Unit of recipe amounts that have none (most Cost of HT lines only give a number), e.g. 300 means 300 g. */
  recipeUnit?: CostUnit | null;
  updatedAt: string;
  updatedByName: string;
}
export const ingredientKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/ /g, '-').slice(0, 100) || 'unnamed';

/** Best guess from a catalogue pack size such as "1kg", "5 x 2 kg", "12x1L" or "50pcs". A person confirms it before saving. */
export function guessContents(packSize: string): {contains: number; unit: CostUnit} | null {
  const text = packSize.toLowerCase().replace(/,/g, '.');
  const m = text.match(/(?:(\d+(?:\.\d+)?)\s*[x×*]\s*)?(\d+(?:\.\d+)?)\s*(kg|g|ml|cl|ltr|lt|l|pcs|pc|pieces|each|ea)\b/);
  if (!m) return null;
  const count = m[1] ? Number(m[1]) : 1, size = Number(m[2]);
  const unit = m[3];
  if (unit === 'cl') return {contains: count * size * 10, unit: 'ml'};
  if (unit === 'ltr' || unit === 'lt') return {contains: count * size, unit: 'l'};
  if (['pcs', 'pc', 'pieces', 'ea'].includes(unit)) return {contains: count * size, unit: 'each'};
  return {contains: count * size, unit: unit as CostUnit};
}

export type PricedProduct = {casePrice?: number | null; packPrice?: number | null; active?: boolean; name?: string};
export type LineResult = {
  name: string; quantity: number | null; unit: string;
  cost: number | null;
  /** live = from an approved supplier price, sheet = Cost of HT figure, none = not costed yet */
  source: 'live' | 'sheet' | 'none';
  sheetCost: number | null;
  problem: string;
  productName?: string;
  /** True when the recipe gave no unit and the match's recipe unit was used. */
  unitFromMatch?: boolean;
  unitPrice?: number | null;
};
/** Cost of one recipe line from its match and the product's approved price, falling back to the costing sheet. */
export function costLine(line: {name: string; quantity: number | null; unit: string; referenceCost?: number | null}, match: IngredientMatch | undefined, product: PricedProduct | undefined): LineResult {
  const sheet = typeof line.referenceCost === 'number' ? line.referenceCost : null;
  const base: LineResult = {name: line.name, quantity: line.quantity, unit: line.unit, cost: sheet, source: sheet == null ? 'none' : 'sheet', sheetCost: sheet, problem: ''};
  if (!match) return {...base, problem: 'Not matched to a supplier product yet.'};
  const withProduct = {...base, unit: line.unit || match.recipeUnit || '', unitFromMatch: !line.unit, productName: match.productName};
  if (!product || product.active === false) return {...withProduct, problem: `${match.productName} is missing or inactive in the catalogue.`};
  const price = match.basis === 'case' ? product.casePrice : product.packPrice;
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return {...withProduct, problem: `${match.productName} has no approved ${match.basis} price.`};
  if (!(match.contains > 0)) return {...withProduct, problem: 'The pack contents are not recorded.'};
  const usable = match.contains * Math.min(Math.max(match.yieldPercent || 100, 1), 100) / 100;
  const unitPrice = price / usable;
  const unit = (line.unit || match.recipeUnit || '') as CostUnit;
  if (line.quantity == null || !unit) return {...withProduct, unitPrice, problem: 'The recipe quantity or unit is missing.'};
  const amount = convert(line.quantity, unit, match.containsUnit);
  if (amount == null) return {...withProduct, unitPrice, problem: `The recipe uses ${unit} but the product is costed in ${match.containsUnit}.`};
  return {...withProduct, unitPrice, cost: amount * unitPrice, source: 'live', problem: ''};
}

export type PriceLine = {label: string; price: number};
export type DishCost = {
  id: string; code: string; name: string; category: string; kind: 'dish' | 'preparation';
  cost: number | null; liveLines: number; sheetLines: number; missingLines: number; lines: LineResult[];
  packagingCost: number;
  tablePrices: PriceLine[]; deliverooPrices: {code: string; price: number}[];
  sheetTotal: number | null;
};
export const VAT_RATE = 0.2;
/** Cost as a share of the price without VAT, and the gross profit left. Prices on the menu include VAT. */
export function margins(cost: number | null, priceIncVat: number, commissionPercent = 0) {
  if (cost == null || !(priceIncVat > 0)) return null;
  const net = priceIncVat / (1 + VAT_RATE) * (1 - commissionPercent / 100);
  if (!(net > 0)) return null;
  const costPercent = cost / net * 100;
  return {net, costPercent, gpPercent: 100 - costPercent, profit: net - cost};
}
export function summariseDish(recipe: {id: string; code: string; name: string; category: string; kind: 'dish' | 'preparation';
  ingredients: {name: string; quantity: number | null; unit: string; referenceCost?: number | null}[];
  menuInfo?: {prices: PriceLine[]; deliveroo: {code: string; price: number}[]} | null},
  matches: Map<string, IngredientMatch>, products: Map<string, PricedProduct>, packagingCost = 0, sheetTotal: number | null = null): DishCost {
  const lines = recipe.ingredients.map(i => {const m = matches.get(ingredientKey(i.name)); return costLine(i, m, m ? products.get(m.productId) : undefined);});
  const costed = lines.filter(l => l.cost != null);
  return {id: recipe.id, code: recipe.code, name: recipe.name, category: recipe.category, kind: recipe.kind,
    cost: lines.length && costed.length === lines.length ? lines.reduce((s, l) => s + (l.cost || 0), 0) : null,
    liveLines: lines.filter(l => l.source === 'live').length, sheetLines: lines.filter(l => l.source === 'sheet').length,
    missingLines: lines.filter(l => l.cost == null).length, lines, packagingCost,
    tablePrices: recipe.menuInfo?.prices || [], deliverooPrices: (recipe.menuInfo?.deliveroo || []).map(d => ({code: d.code, price: d.price})), sheetTotal};
}
/** A dish counts as changed when its cost moves by at least 5% or 10p since the last calculation. */
export function costChanged(before: number | null, after: number | null) {
  if (before == null || after == null) return false;
  const diff = Math.abs(after - before);
  return diff >= 0.10 || (before > 0 && diff / before >= 0.05);
}
