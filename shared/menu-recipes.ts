// Recipe content is independent of its screen and printed layout.
export const RECIPE_UNITS = ['g', 'kg', 'ml', 'l', 'each', 'portion'] as const;
export type RecipeUnit = typeof RECIPE_UNITS[number];
export type RecipeKind = 'dish' | 'preparation';
export interface ProductChoice {
  productId: string;
  supplierId: string;
  productName: string;
  supplierName: string;
  itemCode: string;
  packSize: string;
  note: string;
}
export interface RecipeIngredient {
  id: string;
  name: string;
  quantity: number | null;
  unit: RecipeUnit | '';
  source: 'product' | 'preparation';
  preferred: ProductChoice | null;
  alternatives: ProductChoice[];
  preparationId: string;
  preparationName: string;
  note: string;
  /** Line cost copied from an imported costing sheet, for reference only until a supplier product is linked. */
  referenceCost?: number | null;
}
/** What the printed menu and delivery listings say about a dish. Shown for review; never treated as approved allergen data. */
export interface MenuInfo {
  prices: {label: string; price: number}[];
  dietary: string[];
  /** Allergens as printed on the table menu. */
  menuAllergens: string[];
  deliveroo: {code: string; name: string; description: string; price: number; allergens: string[]}[];
  /** Points an importer flagged for a person to check. */
  checks: string[];
  importedAt: string;
}
export interface RecipeContent {
  id: string;
  code: string;
  name: string;
  category: string;
  kind: RecipeKind;
  photo: string;
  /** Menu description shown on the team card. */
  description: string;
  yieldQuantity: number | null;
  yieldUnit: RecipeUnit | '';
  portions: number | null;
  /** Serving size of one portion, for example 450 g. */
  portionQuantity: number | null;
  portionUnit: RecipeUnit | '';
  ingredients: RecipeIngredient[];
  method: string;
  plating: string;
  /** Takeaway packing standard. */
  packing: string;
  /** Allergens the kitchen may add through shared equipment or handling, recorded by a person. */
  crossContact: string[];
  /** Next review date, YYYY-MM-DD, if set. */
  reviewDate: string;
  notes: string;
  sourceReference: string;
  menuInfo?: MenuInfo | null;
}
export interface Recipe extends RecipeContent {
  version: number;
  /** 'approved' only after both chef and manager approval. */
  status: 'draft' | 'approved';
  updatedAt: string;
  updatedBy: string;
  updatedByName: string;
  chefApprovedAt: string;
  chefApprovedBy: string;
  chefApprovedByName: string;
  /** Manager approval (the final recipe approval). */
  approvedAt: string;
  approvedByName: string;
  dependencyHash: string;
  // Allergen approval is separate from recipe approval. Fields read by the Kitchen Safety allergen matrix.
  allergenStatus: 'not_reviewed' | 'reviewed';
  allergens: Partial<Record<string, 'CONTAINS' | 'MAY_CONTAIN' | 'FREE'>>;
  allergenReviewedByName: string;
  allergenReviewedAt: string;
  /** Dependency fingerprint and recipe content fingerprint the allergen approval was given against. */
  allergenDependencyHash: string;
  allergenContentHash: string;
  /** 'product:<id>' and 'recipe:<id>' keys this approval relied on, so a change can reopen it. */
  allergenSources: string[];
}
export interface RecipeSummary {
  id: string; code: string; name: string; category: string; kind: RecipeKind;
  version: number; status: 'draft' | 'approved'; updatedAt: string;
}
export interface MenuProduct {
  id: string; supplierId: string; name: string; itemCode: string; packSize: string;
}
export interface Specification {
  id: string; productId: string; supplierId: string; fileName: string;
  mime: string; bytes: number; specificationDate: string; note: string;
  uploadedAt: string; uploadedByName: string; status: 'unreviewed'; checksum: string;
}
export interface RecipeDetail {
  recipe: Recipe; sourceChanged: boolean; issues: string[];
  /** Worked out now from reviewed specifications; not approved until allergen approval. */
  allergenSummary?: import('./menu-allergens').DishAllergenLine[];
  /** The allergen approval no longer matches the recipe or its sources. */
  allergenChanged?: boolean;
}
export function newIngredient(): RecipeIngredient {
  return {id: crypto.randomUUID(), name: '', quantity: null, unit: '', source: 'product', preferred: null,
    alternatives: [], preparationId: '', preparationName: '', note: ''};
}
export function newRecipe(kind: RecipeKind = 'dish'): RecipeContent {
  return {id: crypto.randomUUID(), code: '', name: '', category: '', kind, photo: '', description: '', yieldQuantity: null,
    yieldUnit: '', portions: null, portionQuantity: null, portionUnit: '', ingredients: [], method: '', plating: '', packing: '',
    crossContact: [], reviewDate: '', notes: '', sourceReference: ''};
}
// Transcribed from the supplied workbook, Standard Recipe!A4:D15. No inferred quantities or products.
export function greenSaladExample(): RecipeContent {
  return {...newRecipe(), code: 'S1', name: 'Green Salad', category: 'Salads',
    ingredients: ['Mixed Leaves', 'Tomatoes', 'Avocado', 'Cucumber', 'Wakame', 'Wafu Dressing']
      .map(name => ({...newIngredient(), name})),
    sourceReference: 'HT Standard Recipe Cards_3.xlsx · Standard Recipe!A4:D15',
    notes: 'Source draft. Confirm the complete recipe, quantities and exact supplier products before approval.'};
}
// User-selected example from Standard Recipe!A1029:D1042; no inferred quantities or product links.
export function tofuVegetableRamenExample(): RecipeContent {
  return {...newRecipe(), code: 'N2', name: 'Tofu & Vegetable Ramen',
    ingredients: ['Ramen Noodle', 'Tofu', 'Rapeseed Flower', 'Ajitsuke Menma', 'Kikurage Fungus', 'Spring Onion', 'Seaweed', 'Creamy Ramen Soup']
      .map(name => ({...newIngredient(), name})),
    sourceReference: 'HT Standard Recipe Cards_3.xlsx · Standard Recipe!A1029:D1042'};
}
// From the 2 December 2026 handover. Only the details stated there; everything else stays blank until confirmed.
export function katsuCurrySauceExample(): RecipeContent {
  return {...newRecipe('preparation'), code: 'P-KATSU', name: 'Katsu Curry Sauce', category: 'Sauces',
    ingredients: [{...newIngredient(), name: 'Japanese curry sauce mix',
      note: 'Candidate: House Foods Java Curry Sauce Mix (EU), 1 kg. Supplied documents conflict; confirm the exact product before linking.'}],
    sourceReference: 'Menu & Recipes handover, 2 December 2026',
    notes: 'Reusable sauce for R4 and future dishes. Quantities, yield, method and product link not yet confirmed.'};
}
export function chickenKatsuCurryExample(sauceId = ''): RecipeContent {
  return {...newRecipe('dish'), code: 'R4', name: 'Chicken Katsu Curry', category: 'Rice',
    description: 'Crispy panko-breaded chicken served with a thick Japanese curry sauce and steamed rice.',
    ingredients: [
      {...newIngredient(), name: 'Plain Rice', note: 'Supplier product not yet confirmed.'},
      {...newIngredient(), name: 'Chicken Katsu', note: 'Expected product: Foodfellas Katsu Breaded Chicken Fillet, code FFFR-2738. Link the exact HTOS product.'},
      {...newIngredient(), name: 'Katsu Sauce', source: 'preparation', preparationId: sauceId, preparationName: sauceId ? 'P-KATSU · Katsu Curry Sauce' : ''}],
    sourceReference: 'Menu & Recipes handover, 2 December 2026',
    notes: 'Quantities, yield, portion size, method, plating, packing and approvals not yet confirmed.'};
}
/** Older saved recipes predate some fields; fill them so screens and checks treat them as blank. */
export function withRecipeDefaults<T extends Partial<Recipe>>(recipe: T): T & RecipeContent {
  return {description: '', portionQuantity: null, portionUnit: '', packing: '', crossContact: [], reviewDate: '',
    chefApprovedAt: '', chefApprovedBy: '', chefApprovedByName: '', allergens: {}, allergenReviewedByName: '', allergenReviewedAt: '',
    allergenDependencyHash: '', allergenContentHash: '', allergenSources: [], ...recipe} as T & RecipeContent;
}
const isPositiveNumber = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

export function recipeGaps(recipe: RecipeContent): string[] {
  const missing: string[] = [];
  if (!recipe.category.trim()) missing.push('Add a category.');
  if (!isPositiveNumber(recipe.yieldQuantity) || !recipe.yieldUnit) missing.push('Add the usable batch yield and unit.');
  if (!isPositiveNumber(recipe.portions)) missing.push('Add the number of portions.');
  if (recipe.kind === 'dish' && !recipe.description?.trim()) missing.push('Add the menu description.');
  if (recipe.kind === 'dish' && (!isPositiveNumber(recipe.portionQuantity) || !recipe.portionUnit)) missing.push('Add the serving size and unit.');
  if (!recipe.method.trim()) missing.push('Add the preparation method.');
  if (recipe.kind === 'dish' && !recipe.plating.trim()) missing.push('Add plating instructions.');
  if (!recipe.ingredients.length) missing.push('Add the ingredients.');
  for (const [index, row] of recipe.ingredients.entries()) {
    const label = row.name || `Ingredient ${index + 1}`;
    if (!row.name.trim()) missing.push(`${label}: add a name.`);
    if (!isPositiveNumber(row.quantity) || !row.unit) missing.push(`${label}: add a quantity and unit.`);
    if (row.source === 'product' && !row.preferred) missing.push(`${label}: select a supplier product.`);
    if (row.source === 'preparation' && !row.preparationId) missing.push(`${label}: select a preparation recipe.`);
  }
  return missing;
}
export const SPEC_MAX_BYTES = 2 * 1024 * 1024;
export const SPEC_EXTENSIONS = ['pdf', 'xlsx', 'xls', 'docx', 'doc', 'csv', 'txt', 'png', 'jpg', 'jpeg'] as const;
