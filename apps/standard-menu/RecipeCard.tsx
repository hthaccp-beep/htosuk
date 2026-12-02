import React, {useEffect} from 'react';
import {createPortal} from 'react-dom';
import {Printer} from 'lucide-react';
import type {RecipeContent, Recipe} from '../../shared/menu-recipes';
import type {DishAllergenLine} from '../../shared/menu-allergens';
import {Modal,Button,day} from '../../app/htos/ui';

const notSet = <span className="m-card-blank">Not confirmed</span>;
const qty = (n: number | null, unit: string) => n != null && unit ? `${n} ${unit}` : null;

/** A4 Team Menu Card. Recipe content stays separate from this layout; blanks show as not confirmed. */
export function RecipeCard({recipe,sourceChanged=false,unsaved=false,allergens=[],allergensApproved=false,onClose}: {
  recipe:RecipeContent|Recipe;sourceChanged?:boolean;unsaved?:boolean;allergens?:DishAllergenLine[];allergensApproved?:boolean;onClose:()=>void;
}) {
  const saved = !unsaved && 'version' in recipe ? recipe : null;
  useEffect(()=>{document.body.classList.add('m-print-mode');return()=>document.body.classList.remove('m-print-mode');},[]);
  const recipeState = !saved ? 'UNSAVED DRAFT' : saved.status==='approved'&&!sourceChanged ? `Recipe approved · version ${saved.version}` : `DRAFT · version ${saved.version} · recipe not approved`;
  const contains = allergens.filter(l=>l.value==='CONTAINS').map(l=>l.allergen), may = allergens.filter(l=>l.value==='MAY_CONTAIN').map(l=>l.allergen);
  const unknown = allergens.filter(l=>!l.value).map(l=>l.allergen);
  const card = <article className="m-recipe-card m-team-card">
    <header className="m-tc-head"><div><strong>HARE &amp; TORTOISE</strong><span>Team Menu Cards</span></div>
      <dl><div><dt>Dish code</dt><dd>{recipe.code||'—'}</dd></div><div><dt>Serving size</dt><dd>{qty(recipe.portionQuantity,recipe.portionUnit)||notSet}</dd></div><div><dt>Category</dt><dd>{recipe.category||notSet}</dd></div></dl></header>
    <div className={`m-tc-status ${saved?.status==='approved'&&!sourceChanged?'ok':''}`}>{recipeState}</div>
    {sourceChanged&&<p className="m-card-warning">A linked product, specification or preparation has changed. Review before use.</p>}
    <section className="m-tc-title"><h2>{recipe.name||'Unnamed recipe'}</h2><p>{recipe.description||(recipe.kind==='dish'?'Menu description not recorded.':'Preparation recipe')}</p></section>
    <div className="m-tc-photo">{recipe.photo?<img src={recipe.photo} alt={`${recipe.name} plated presentation`}/>:<span>Plated photograph not added</span>}</div>
    <div className="m-tc-grid">
      <section><h3>Ingredients</h3><table><thead><tr><th>Ingredient</th><th>Quantity</th></tr></thead><tbody>{recipe.ingredients.map(row=><tr key={row.id}><td><strong>{row.name||'Unnamed ingredient'}</strong><small>{row.source==='preparation'?(row.preparationName?`Prep: ${row.preparationName}`:'Preparation not linked'):row.preferred?`${row.preferred.productName} · ${row.preferred.supplierName}`:'Supplier product not confirmed'}</small></td><td>{qty(row.quantity,row.unit)||notSet}</td></tr>)}</tbody></table>
        {!recipe.ingredients.length&&<p>{notSet}</p>}
        <p className="m-tc-yield">Batch yield: {qty(recipe.yieldQuantity,recipe.yieldUnit)||notSet} · Portions: {recipe.portions??notSet}</p></section>
      <div>
        {recipe.kind==='dish'&&<section><h3>Plating standard</h3><p>{recipe.plating||notSet}</p></section>}
        {recipe.kind==='dish'&&<section><h3>Takeaway packing</h3><p>{recipe.packing||notSet}</p></section>}
        <section className={`m-tc-allergens ${allergensApproved?'ok':'draft'}`}><h3>Allergen information</h3>
          {!allergensApproved&&<p className="m-tc-draft">DRAFT · NOT APPROVED · do not use for customer allergen information</p>}
          {allergens.length?<><p><b>Contains:</b> {contains.join(', ')||'None listed'}</p><p><b>May contain:</b> {may.join(', ')||'None listed'}</p>{unknown.length>0&&<p><b>Unknown:</b> {unknown.join(', ')}</p>}</>:<p>Allergen list not worked out yet.</p>}
          {allergensApproved&&saved&&<p className="m-tc-small">Approved by {saved.allergenReviewedByName} on {day(saved.allergenReviewedAt)}</p>}
        </section>
      </div>
    </div>
    <section className="m-tc-method"><h3>Method</h3><p>{recipe.method||notSet}</p></section>
    {recipe.notes&&<section className="m-tc-method"><h3>Notes</h3><p>{recipe.notes}</p></section>}
    <footer className="m-tc-sign"><div><span>Chef approval</span><strong>{saved?.chefApprovedAt?`${saved.chefApprovedByName} · ${day(saved.chefApprovedAt)}`:'—'}</strong></div>
      <div><span>Manager approval</span><strong>{saved?.approvedAt?`${saved.approvedByName} · ${day(saved.approvedAt)}`:'—'}</strong></div>
      <div><span>Review date</span><strong>{recipe.reviewDate?day(recipe.reviewDate):'—'}</strong></div></footer>
    <p className="m-tc-small">Alternative products need their own allergen check before use.{recipe.sourceReference?` Source: ${recipe.sourceReference}.`:''}</p>
  </article>;
  return <><Modal title="Team menu card" onClose={onClose} wide className="m-card-dialog">
    <div className="m-no-print m-card-actions"><p>A4 layout. Print or choose “Save as PDF” in your browser.</p><Button onClick={()=>window.print()}><Printer size={17}/>Print card</Button></div>
    {card}
  </Modal>{createPortal(<div className="m-print-sheet" aria-hidden="true">{card}</div>,document.body)}</>;
}
