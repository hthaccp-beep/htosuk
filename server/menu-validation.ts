import {createHash} from 'node:crypto';
import type {RecipeContent, ProductChoice, RecipeUnit, MenuInfo} from '../shared/menu-recipes.ts';
import {RECIPE_UNITS, SPEC_MAX_BYTES} from '../shared/menu-recipes.ts';
import {MENU_ALLERGENS, NUTRITION_FIELDS, type AllergenStatement, type MenuAllergen, type SupplierStatement} from '../shared/menu-allergens.ts';

export class MenuError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
export function menuId(value: unknown): string {
  if (typeof value !== 'string' || !/^[\w-]{1,100}$/.test(value)) throw new MenuError('Invalid record reference.');
  return value;
}
export function textValue(value: unknown, label: string, max = 200, required = false): string {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) throw new MenuError(`${label} is invalid or too long.`);
  const clean = value.trim();
  if (required && !clean) throw new MenuError(`Enter ${label.toLowerCase()}.`);
  return clean;
}
function amount(value: unknown): number | null {
  if (value == null || value === '') return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 1000000) throw new MenuError('Quantities must be greater than zero and no more than 1,000,000.');
  return value;
}
function unit(value: unknown): RecipeUnit | '' {
  if (value == null || value === '') return '';
  if (!RECIPE_UNITS.includes(value as RecipeUnit)) throw new MenuError('Choose a supported unit.');
  return value as RecipeUnit;
}
function productChoice(value: any): ProductChoice {
  if (!value || typeof value !== 'object') throw new MenuError('Choose a supplier product.');
  return {productId: menuId(value.productId), supplierId: menuId(value.supplierId), productName: '', supplierName: '', itemCode: '', packSize: '', note: textValue(value.note, 'Product note', 500)};
}
export function validateRecipe(value: any): RecipeContent {
  if (!value || typeof value !== 'object') throw new MenuError('Enter a recipe.');
  const code = textValue(value.code, 'Recipe code', 30, true).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{0,29}$/.test(code)) throw new MenuError('Use letters, numbers, hyphens or underscores for the recipe code.');
  if (!['dish', 'preparation'].includes(value.kind)) throw new MenuError('Choose a dish or preparation recipe.');
  if (!Array.isArray(value.ingredients) || value.ingredients.length > 60) throw new MenuError('Use up to 60 ingredient rows per recipe.');
  const ingredients = value.ingredients.map((row: any) => {
    if (!row || !['product', 'preparation'].includes(row.source) || !Array.isArray(row.alternatives) || row.alternatives.length > 8) throw new MenuError('Invalid ingredient or too many alternatives (maximum eight).');
    const preferred = row.source === 'product' && row.preferred ? productChoice(row.preferred) : null;
    const alternatives = row.source === 'product' ? row.alternatives.map(productChoice) : [];
    const ids = [preferred, ...alternatives].filter(Boolean).map((p: any) => p.productId);
    if (ids.length !== new Set(ids).size) throw new MenuError('A product can appear only once in an ingredient’s choices.');
    if (!preferred && alternatives.length) throw new MenuError('Select a preferred product before adding alternatives.');
    return {id: menuId(row.id), name: textValue(row.name, 'Ingredient name', 160), quantity: amount(row.quantity), unit: unit(row.unit),
      source: row.source, preferred, alternatives, preparationId: row.source === 'preparation' && row.preparationId ? menuId(row.preparationId) : '',
      preparationName: '', note: textValue(row.note, 'Ingredient note', 1000), referenceCost: referenceCost(row.referenceCost)};
  });
  if (new Set(ingredients.map((r: any) => r.id)).size !== ingredients.length) throw new MenuError('Ingredient row references must be unique.');
  const photo = textValue(value.photo, 'Photograph', 350000);
  if (photo) {
    const match = photo.match(/^data:image\/(jpeg|png);base64,([A-Za-z0-9+/]+={0,2})$/);
    if (!match) throw new MenuError('Use a JPG or PNG photograph, up to 250 KB.');
    const bytes = Buffer.from(match[2], 'base64');
    if (bytes.length > 250 * 1024 || !imageSignature(bytes, match[1])) throw new MenuError('Invalid photograph. Use a JPG or PNG up to 250 KB.');
  }
  const crossContact = value.crossContact == null ? [] : value.crossContact;
  if (!Array.isArray(crossContact) || crossContact.some((a: unknown) => !MENU_ALLERGENS.includes(a as MenuAllergen))) throw new MenuError('Choose kitchen cross-contact allergens from the 14 listed.');
  return {id: menuId(value.id), code, name: textValue(value.name, 'Recipe name', 160, true), kind: value.kind,
    category: textValue(value.category, 'Category', 100), photo, description: textValue(value.description, 'Menu description', 1000),
    yieldQuantity: amount(value.yieldQuantity), yieldUnit: unit(value.yieldUnit), portions: amount(value.portions),
    portionQuantity: amount(value.portionQuantity), portionUnit: unit(value.portionUnit), ingredients,
    method: textValue(value.method, 'Method', 12000), plating: textValue(value.plating, 'Plating', 5000), packing: textValue(value.packing, 'Takeaway packing', 5000),
    crossContact: MENU_ALLERGENS.filter(a => crossContact.includes(a)), reviewDate: dateValue(value.reviewDate, 'Review date'),
    notes: textValue(value.notes, 'Notes', 5000), sourceReference: textValue(value.sourceReference, 'Source reference', 500), menuInfo: menuInfo(value.menuInfo)};
}
function referenceCost(value: unknown): number | null {
  if (value == null || value === '') return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100000) throw new MenuError('Reference costs must be between £0 and £100,000.');
  return Math.round(value * 10000) / 10000;
}
function price(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 10000) throw new MenuError('Menu prices must be between £0 and £10,000.');
  return Math.round(value * 100) / 100;
}
function textList(value: unknown, label: string, max = 30, length = 300): string[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > max) throw new MenuError(`${label} is invalid.`);
  return value.map(v => textValue(v, label, length)).filter(Boolean);
}
/** Menu and delivery-listing details are kept as written so a person can compare them; they never approve allergens. */
export function menuInfo(value: any): MenuInfo | null {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new MenuError('Menu details are invalid.');
  const prices = value.prices == null ? [] : value.prices;
  const deliveroo = value.deliveroo == null ? [] : value.deliveroo;
  if (!Array.isArray(prices) || prices.length > 10 || !Array.isArray(deliveroo) || deliveroo.length > 5) throw new MenuError('Menu details are invalid.');
  return {prices: prices.map((p: any) => ({label: textValue(p?.label, 'Price label', 40), price: price(p?.price)})),
    dietary: textList(value.dietary, 'Dietary labels', 12, 60), menuAllergens: textList(value.menuAllergens, 'Menu allergens', 20, 40),
    deliveroo: deliveroo.map((d: any) => ({code: textValue(d?.code, 'Deliveroo code', 30), name: textValue(d?.name, 'Deliveroo name', 160), description: textValue(d?.description, 'Deliveroo description', 1000),
      price: price(d?.price), allergens: textList(d?.allergens, 'Deliveroo allergens', 20, 40)})),
    checks: textList(value.checks, 'Checks', 20, 400), importedAt: textValue(value.importedAt, 'Import date', 40)};
}
export function dateValue(value: unknown, label: string): string {
  const text = textValue(value, label, 10);
  if (text && (!/^\d{4}-\d{2}-\d{2}$/.test(text) || new Date(text+'T00:00:00Z').toISOString().slice(0,10) !== text)) throw new MenuError(`Enter a valid ${label.toLowerCase()}.`);
  return text;
}
function statement(value: unknown): SupplierStatement {
  if (value == null || value === '') return '';
  if (value !== 'yes' && value !== 'no') throw new MenuError('Allergen answers must be yes, no or unknown.');
  return value;
}
/** A person's review of a supplier specification. Unknown stays blank; nothing is filled in automatically. */
export function validateAllergenReview(value: any) {
  if (!value || typeof value !== 'object' || !value.allergens || typeof value.allergens !== 'object') throw new MenuError('Enter the allergen review.');
  if (value.confirmed !== true) throw new MenuError('Confirm you checked each answer against the original supplier document.');
  const allergens = {} as Record<MenuAllergen, AllergenStatement>;
  for (const name of MENU_ALLERGENS) {
    const row = value.allergens[name] || {};
    allergens[name] = {contains: statement(row.contains), mayContain: statement(row.mayContain)};
    if (allergens[name].contains === 'yes' && allergens[name].mayContain === 'yes') allergens[name].mayContain = '';
  }
  const nutrition = Array.isArray(value.nutrition) ? value.nutrition : [];
  if (nutrition.length > NUTRITION_FIELDS.length) throw new MenuError('Too many nutrition values.');
  const cleanNutrition = NUTRITION_FIELDS.map((_, i) => {
    const text = textValue(nutrition[i], 'Nutrition value', 20);
    if (text && (!/^\d+(\.\d+)?$/.test(text) || Number(text) > 100000)) throw new MenuError('Nutrition values must be numbers, or blank if not stated.');
    return text;
  });
  return {specificationId: menuId(value.specificationId), allergens, cerealTypes: textValue(value.cerealTypes, 'Cereal types', 200),
    nutTypes: textValue(value.nutTypes, 'Nut types', 200), vegetarian: statement(value.vegetarian), vegan: statement(value.vegan),
    nutritionBasis: textValue(value.nutritionBasis, 'Nutrition basis', 200), nutrition: cleanNutrition, notes: textValue(value.notes, 'Review notes', 2000)};
}
function imageSignature(bytes: Buffer, kind: string) {
  return kind === 'png' ? bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
}
export function digest(value: unknown) { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
export function validateSpecification(body: any) {
  const fileName = textValue(body.fileName, 'File name', 180, true);
  if (/[\\/<>:"|?*]/.test(fileName) || fileName.startsWith('.')) throw new MenuError('Use a simple file name without folder paths.');
  const extension = fileName.split('.').pop()!.toLowerCase();
  const types: Record<string,string> = {pdf:'application/pdf',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',xls:'application/vnd.ms-excel',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',doc:'application/msword',csv:'text/csv',txt:'text/plain',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg'};
  if (!types[extension]) throw new MenuError('Use PDF, Excel, Word, CSV, TXT, JPG or PNG.');
  if (typeof body.base64 !== 'string' || body.base64.length > Math.ceil(SPEC_MAX_BYTES / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.base64)) throw new MenuError('Choose a non-empty specification file, up to 2 MB.');
  const bytes = Buffer.from(body.base64, 'base64');
  if (!bytes.length || bytes.length > SPEC_MAX_BYTES || bytes.toString('base64') !== body.base64) throw new MenuError('The file is invalid or larger than 2 MB.');
  const start = bytes.subarray(0,8).toString('hex');
  if (extension === 'pdf' && bytes.subarray(0,5).toString() !== '%PDF-' ||
      ['xlsx','docx'].includes(extension) && !start.startsWith('504b0304') ||
      ['xls','doc'].includes(extension) && start !== 'd0cf11e0a1b11ae1' ||
      ['png','jpg','jpeg'].includes(extension) && !imageSignature(bytes,extension === 'png' ? 'png' : 'jpeg') ||
      ['csv','txt'].includes(extension) && (bytes.includes(0) || start.startsWith('4d5a'))) throw new MenuError('The file contents do not match its file type.');
  const specificationDate = dateValue(body.specificationDate, 'Specification date');
  return {fileName, mime: types[extension], bytes: bytes.length, specificationDate, note: textValue(body.note, 'Specification note', 1000),
    checksum: createHash('sha256').update(bytes).digest('hex'), base64: body.base64 as string};
}
