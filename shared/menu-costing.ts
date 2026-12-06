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

/** One supplier product an ingredient can be bought as, and how much its priced pack or case holds. */
export interface MatchOption {
  productId: string;
  supplierId: string;
  productName: string;
  supplierName: string;
  itemCode: string;
  packSize: string;
  basis: 'pack' | 'case';
  contains: number;
  containsUnit: CostUnit;
}
/** How one ingredient name is costed. Chosen once by a person and applied to every recipe that uses that name. */
export interface IngredientMatch {
  key: string;
  name: string;
  /** Other suppliers' products for the same ingredient. Used when the main product has no usable price. */
  alternatives?: MatchOption[];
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
  /** Set when an alternative supplier product was used because the main one had no usable price. */
  usedAlternative?: string;
  /** An alternative product that would make this line at least 5% cheaper. */
  cheaper?: {productName: string; supplierName: string; cost: number} | null;
};
/** Price per recipe unit (g, ml, each…) for one product option, or why it can't be priced. */
export function optionUnitPrice(option: MatchOption, product: PricedProduct | undefined, yieldPercent: number): {unitPrice: number} | {problem: string} {
  if (!product || product.active === false) return {problem: `${option.productName} is missing or inactive in the catalogue.`};
  const price = option.basis === 'case' ? product.casePrice : product.packPrice;
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return {problem: `${option.productName} has no approved ${option.basis} price.`};
  if (!(option.contains > 0)) return {problem: 'The pack contents are not recorded.'};
  return {unitPrice: price / (option.contains * Math.min(Math.max(yieldPercent || 100, 1), 100) / 100)};
}
/** Cost of one recipe line from its match and the products' approved prices, falling back to the costing sheet.
 *  The main product is used; an alternative only when the main one can't be priced. A cheaper alternative is pointed out. */
export function costLine(line: {name: string; quantity: number | null; unit: string; referenceCost?: number | null}, match: IngredientMatch | undefined, products: Map<string, PricedProduct>): LineResult {
  const sheet = typeof line.referenceCost === 'number' ? line.referenceCost : null;
  const base: LineResult = {name: line.name, quantity: line.quantity, unit: line.unit, cost: sheet, source: sheet == null ? 'none' : 'sheet', sheetCost: sheet, problem: ''};
  if (!match) return {...base, problem: 'Not matched to a supplier product yet.'};
  const unit = (line.unit || match.recipeUnit || '') as CostUnit;
  const withProduct = {...base, unit: line.unit || match.recipeUnit || '', unitFromMatch: !line.unit, productName: match.productName};
  const options: MatchOption[] = [match, ...(match.alternatives || [])];
  const priced = options.map(o => ({o, r: optionUnitPrice(o, products.get(o.productId), match.yieldPercent)}));
  const mainProblem = 'problem' in priced[0].r ? priced[0].r.problem : '';
  const usable = priced.flatMap(p => 'unitPrice' in p.r ? [{o: p.o, unitPrice: p.r.unitPrice}] : []);
  if (!usable.length) return {...withProduct, problem: mainProblem};
  if (line.quantity == null || !unit) return {...withProduct, productName: usable[0].o.productName, unitPrice: usable[0].unitPrice, problem: 'The recipe quantity or unit is missing.'};
  const costs = usable.map(u => {const amount = convert(line.quantity!, unit, u.o.containsUnit); return {...u, cost: amount == null ? null : amount * u.unitPrice};});
  const chosen = costs.find(c => c.cost != null);
  if (!chosen) return {...withProduct, productName: usable[0].o.productName, unitPrice: usable[0].unitPrice, problem: `The recipe uses ${unit} but the product is costed in ${usable[0].o.containsUnit}.`};
  const alt = chosen.o !== match;
  const note = alt ? `${mainProblem || `${match.productName} can't be used for this unit.`} Using alternative ${chosen.o.productName} (${chosen.o.supplierName}).` : '';
  let cheaper: LineResult['cheaper'] = null;
  for (const c of costs) if (c.cost != null && c.o !== chosen.o && c.cost < chosen.cost! * 0.95 && (!cheaper || c.cost < cheaper.cost)) cheaper = {productName: c.o.productName, supplierName: c.o.supplierName, cost: c.cost};
  return {...withProduct, productName: chosen.o.productName, usedAlternative: alt ? chosen.o.productName : '', unitPrice: chosen.unitPrice,
    cost: chosen.cost, source: 'live', problem: note, cheaper};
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
  const lines = recipe.ingredients.map(i => {const m = matches.get(ingredientKey(i.name)); return costLine(i, m, products);});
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

/** What one supplier price change would do to the dishes that use the product (option I, owner 6 Dec 2026).
 *  Uses the saved costing sheet: only the lines matched to this product are re-costed, before and after,
 *  so the comparison is like for like even when the sheet is a little old. */
export type DishImpact = {
  code: string; name: string; kind: 'dish' | 'preparation';
  before: number; after: number; ingredients: string[];
  tablePrice: number | null; gpBefore: number | null; gpAfter: number | null; belowTarget: boolean;
  cheaper: {ingredient: string; productName: string; supplierName: string; saving: number}[];
};
export type PriceImpact = {dishes: DishImpact[]; incomplete: number; targetGp: number; calculatedAt: string};
export function priceImpact(dishes: DishCost[], matches: IngredientMatch[], productId: string, products: Map<string, PricedProduct>,
  proposed: PricedProduct, targetGp: number, calculatedAt = ''): PriceImpact {
  const byKey = new Map(matches.filter(m => m.productId === productId).map(m => [m.key, m]));
  const after = new Map(products); after.set(productId, {...products.get(productId), ...(proposed.casePrice != null ? {casePrice: proposed.casePrice} : {}), ...(proposed.packPrice != null ? {packPrice: proposed.packPrice} : {})});
  const result: DishImpact[] = [];
  let incomplete = 0;
  for (const d of dishes) {
    let costBefore = d.cost, costAfter = d.cost, touched = false;
    const ingredients: string[] = [], cheaper: DishImpact['cheaper'] = [];
    for (const l of d.lines) {
      const m = byKey.get(ingredientKey(l.name));
      if (!m) continue;
      const line = {name: l.name, quantity: l.quantity, unit: l.unitFromMatch ? '' : l.unit, referenceCost: l.sheetCost};
      const was = costLine(line, m, products), now = costLine(line, m, after);
      if (was.cost == null || now.cost == null || costBefore == null || costAfter == null) { costBefore = costAfter = null; touched = true; continue; }
      touched = true; ingredients.push(l.name);
      costBefore += was.cost - (l.cost || 0); costAfter += now.cost - (l.cost || 0);
      if (now.cheaper && now.cheaper.cost < now.cost) cheaper.push({ingredient: l.name, productName: now.cheaper.productName, supplierName: now.cheaper.supplierName, saving: now.cost - now.cheaper.cost});
    }
    if (!touched) continue;
    if (costBefore == null || costAfter == null) { incomplete++; continue; }
    const tablePrice = d.tablePrices[0]?.price ?? null;
    const gpBefore = tablePrice == null ? null : margins(costBefore, tablePrice)?.gpPercent ?? null;
    const gpAfter = tablePrice == null ? null : margins(costAfter, tablePrice)?.gpPercent ?? null;
    result.push({code: d.code, name: d.name, kind: d.kind, before: costBefore, after: costAfter, ingredients, tablePrice, gpBefore, gpAfter,
      belowTarget: gpAfter != null && gpAfter < targetGp, cheaper});
  }
  result.sort((a, b) => (b.after - b.before) - (a.after - a.before) || a.code.localeCompare(b.code, 'en', {numeric: true}));
  return {dishes: result, incomplete, targetGp, calculatedAt};
}
