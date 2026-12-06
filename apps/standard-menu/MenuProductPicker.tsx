import React, {useEffect, useRef, useState} from 'react';
import {FileText, Search, ArrowRight} from 'lucide-react';
import {useMenuSession} from './session';
import type {MenuProduct, ProductChoice} from '../../shared/menu-recipes';
import {Button, Field, Modal, Empty} from '../../app/htos/ui';
import {useMenuApi} from './menuApi';
import {SpecSidePanel} from './SpecSidePanel';

export function MenuProductPicker({onChoose,onClose,excluded=[],initialSupplier='',ingredientName}: {
  onChoose:(choice:ProductChoice)=>void;onClose:()=>void;excluded?:string[];initialSupplier?:string;ingredientName?:string;
}) {
  const api = useMenuApi();
  const {suppliers:allowed,supplierCursor,loadMoreSuppliers} = useMenuSession();
  const [supplierId,setSupplier] = useState(initialSupplier),[products,setProducts] = useState<MenuProduct[]>([]);
  const [cursor,setCursor] = useState<string|null>(null),[search,setSearch] = useState('');
  const [loading,setLoading] = useState(false),[error,setError] = useState('');
  const [specProduct,setSpecProduct] = useState<ProductChoice|null>(null);
  const generation = useRef(0);
  async function load(id:string,more=false) {
    const current = ++generation.current;setLoading(true);setError('');
    try {
      const result = await api({action:'menu-products',supplierId:id,cursor:more ? cursor : null});
      if (current !== generation.current) return;
      setProducts(p => more ? [...new Map([...p,...result.products].map((x:MenuProduct)=>[x.id,x])).values()] : result.products);setCursor(result.cursor);
    } catch(e) {if(current===generation.current)setError((e as Error).message);}
    finally {if(current===generation.current)setLoading(false);}
  }
  useEffect(() => {setProducts([]);setCursor(null);setSearch('');if(supplierId)void load(supplierId);return()=>{generation.current++;};},[supplierId]);
  const choice = (p:MenuProduct):ProductChoice => ({productId:p.id,supplierId:p.supplierId,productName:p.name,itemCode:p.itemCode,
    packSize:p.packSize,supplierName:allowed.find(s=>s.id===p.supplierId)?.name || '',note:''});
  const matches = products.filter(p => `${p.name} ${p.itemCode}`.toLowerCase().includes(search.toLowerCase()));
  return <Modal title="Select supplier, then product" onClose={onClose} wide className="m-picker">
    {ingredientName&&<p className="m-help">Ingredient: <strong>{ingredientName}</strong></p>}
    {supplierCursor&&<Button variant="secondary" busy={loading} onClick={async()=>{setLoading(true);try{await loadMoreSuppliers();}catch(e){setError((e as Error).message);}finally{setLoading(false);}}}>Load more suppliers</Button>}<div className="m-picker-tools"><Field label="Supplier"><select aria-label="Supplier" value={supplierId} onChange={e=>setSupplier(e.target.value)}><option value="">Select a supplier</option>{allowed.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
      <Field label="Search loaded products"><div className="m-search"><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Product name or code" disabled={!supplierId}/></div></Field></div>
    {error&&<div role="alert" className="h-notice error">{error} {supplierId&&<Button variant="quiet" onClick={()=>void load(supplierId)}>Retry</Button>}</div>}
    {!supplierId ? <Empty title="Choose the supplier first">Products come from your existing HTOS catalogue.</Empty> : <>
      <p className="m-help">{products.length} products loaded. {cursor ? 'Load more to search the rest of this supplier’s catalogue.' : 'All available products from this supplier are loaded.'}</p>
      <div className="m-product-results">{matches.map(p=><div className="m-product-result" key={p.id}><div><strong>{p.name}</strong><small>{p.itemCode || 'No product code'} · {p.packSize || 'Pack size not recorded'}</small></div><Button variant="quiet" aria-label={`Specifications for ${p.name}`} onClick={()=>setSpecProduct(choice(p))}><FileText size={17}/><span>Specs</span></Button><Button variant="secondary" disabled={excluded.includes(p.id)} onClick={()=>onChoose(choice(p))}>{excluded.includes(p.id)?'Selected':'Select'}<ArrowRight size={15}/></Button></div>)}</div>
      {!loading&&!matches.length&&<Empty title={products.length?'No matching loaded products':'No available products'}>{cursor?'Load more products or change the search.':'Choose another supplier or check the catalogue.'}</Empty>}
      {loading&&<p role="status">Loading products…</p>}{cursor&&<Button variant="secondary" busy={loading} onClick={()=>void load(supplierId,true)}>Load more products</Button>}
    </>}
    {specProduct&&<ProductSpecifications product={specProduct} onClose={()=>setSpecProduct(null)}/>}
  </Modal>;
}

/** Spec sheets for one product. Menu and the Orders bulk editor share the same side panel. */
export function ProductSpecifications({product,onClose,onChanged}: {product:ProductChoice;onClose:()=>void;onChanged?:()=>void}) {
  return <SpecSidePanel product={product} onClose={onClose} onChanged={onChanged}/>;
}
