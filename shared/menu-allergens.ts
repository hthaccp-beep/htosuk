// Allergen review for Menu & Recipes.
// Three kinds of information are kept apart: what a supplier document says (a product review typed by a person),
// what the kitchen adds (cross-contact), and what an authorised person approved for a dish.
// Blank always means unknown. Missing information is never treated as allergen-free.

// Same names and order as the Kitchen Safety allergen matrix (shared/kitchen-safety.ts ALLERGENS).
export const MENU_ALLERGENS = ['Celery','Cereals containing gluten','Crustaceans','Eggs','Fish','Lupin','Milk','Molluscs','Mustard','Tree nuts','Peanuts','Sesame','Soya','Sulphites'] as const;
export type MenuAllergen = typeof MENU_ALLERGENS[number];
/** A supplier statement: 'yes', 'no', or '' when the document does not say (unknown). */
export type SupplierStatement = 'yes' | 'no' | '';
export interface AllergenStatement { contains: SupplierStatement; mayContain: SupplierStatement }
export const NUTRITION_FIELDS = ['Energy (kJ)','Energy (kcal)','Fat (g)','Saturates (g)','Carbohydrate (g)','Sugars (g)','Fibre (g)','Protein (g)','Salt (g)'] as const;

/** A person's review of one supplier specification document for one exact HTOS product. */
export interface ProductAllergenReview {
  productId: string;
  supplierId: string;
  specificationId: string;
  specificationName: string;
  specificationDate: string;
  allergens: Record<MenuAllergen, AllergenStatement>;
  cerealTypes: string;
  nutTypes: string;
  vegetarian: SupplierStatement;
  vegan: SupplierStatement;
  nutritionBasis: string;
  nutrition: string[];
  notes: string;
  revision: number;
  reviewedBy: string;
  reviewedByName: string;
  reviewedAt: string;
}

/** Values the Kitchen Safety matrix reads. '' = unknown. */
export type DishAllergenValue = 'CONTAINS' | 'MAY_CONTAIN' | 'FREE' | '';
export interface DishAllergenLine { allergen: MenuAllergen; value: DishAllergenValue; reasons: string[] }
/** One allergen source for a dish: an ingredient's preferred product and its review, if any. */
export interface AllergenSource { label: string; review: Pick<ProductAllergenReview,'allergens'> | null }

export function blankAllergens(): Record<MenuAllergen, AllergenStatement> {
  return Object.fromEntries(MENU_ALLERGENS.map(a => [a, {contains: '', mayContain: ''}])) as Record<MenuAllergen, AllergenStatement>;
}

/**
 * Works out a dish's allergen list from its ingredients' reviewed specifications and kitchen cross-contact.
 * - Any source that contains it → CONTAINS.
 * - Otherwise any supplier "may contain", or kitchen cross-contact → MAY_CONTAIN.
 * - FREE only when there is at least one source and every source has a reviewed, explicit supplier "no" for both.
 * - Anything else stays unknown ('').
 */
export function dishAllergenSummary(sources: AllergenSource[], crossContact: string[] = []): DishAllergenLine[] {
  return MENU_ALLERGENS.map(allergen => {
    const contains = sources.filter(s => s.review?.allergens?.[allergen]?.contains === 'yes').map(s => s.label);
    if (contains.length) return {allergen, value: 'CONTAINS', reasons: contains};
    const may = sources.filter(s => s.review?.allergens?.[allergen]?.mayContain === 'yes').map(s => `${s.label} (supplier may contain)`);
    if (crossContact.includes(allergen)) may.push('Kitchen cross-contact');
    if (may.length) return {allergen, value: 'MAY_CONTAIN', reasons: may};
    const unknown = sources.filter(s => s.review?.allergens?.[allergen]?.contains !== 'no' || s.review?.allergens?.[allergen]?.mayContain !== 'no').map(s => s.review ? `${s.label} (not stated)` : `${s.label} (no reviewed specification)`);
    if (!sources.length) return {allergen, value: '', reasons: ['No ingredients with a reviewed specification']};
    if (unknown.length) return {allergen, value: '', reasons: unknown};
    return {allergen, value: 'FREE', reasons: []};
  });
}
export const dishAllergenLabels: Record<DishAllergenValue, string> = {CONTAINS: 'Contains', MAY_CONTAIN: 'May contain', FREE: 'Not present (supplier stated)', '': 'Unknown'};
