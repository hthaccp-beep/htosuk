import React,{useState} from 'react';
import {Check} from 'lucide-react';
import type {InvoiceIssueItem,invoiceIssueList} from '../../shared/invoice-issue-list';
import type {InvoiceSupplierMemoryEntry} from '../../shared/invoice-supplier-memory';
import type {SimpleTableMark} from '../../shared/simple-invoice-table';
import {money} from './ui';

type IssueList=ReturnType<typeof invoiceIssueList>;

const qty=(n:number|undefined)=>n==null?'—':String(n);

/** Ordered / Received / Billed with a coloured dot, so the three-way check reads at a glance. */
function Figures({item}:{item:InvoiceIssueItem}){
 const f=item.figures;if(!f)return null;
 const received=f.received==null?'unknown':f.received===f.ordered?'ok':'bad';
 const billed=f.billed==null?'unknown':f.billed===f.ordered&&(f.received==null||f.billed<=f.received)?'ok':'bad';
 const price=f.billedPrice==null||f.agreedPrice==null?'unknown':Math.round(f.billedPrice*100)===Math.round(f.agreedPrice*100)?'ok':f.billedPrice>f.agreedPrice?'bad':'ok';
 return <dl className="ic-three-way" aria-label={`Ordered, received and billed for ${item.name}`}>
  <div><dt>Ordered</dt><dd>{qty(f.ordered)} {f.unit}{f.agreedPrice!=null?` at ${money(f.agreedPrice)}`:''}</dd></div>
  <div className={`is-${received}`}><dt>Received</dt><dd><span className="ic-dot" aria-hidden="true"/>{qty(f.received)}</dd></div>
  <div className={`is-${billed==='bad'||price==='bad'?'bad':billed==='unknown'||price==='unknown'?'unknown':'ok'}`}><dt>Billed</dt><dd><span className="ic-dot" aria-hidden="true"/>{qty(f.billed)}{f.billedPrice!=null?` at ${money(f.billedPrice)}`:''}</dd></div>
 </dl>;
}

export function InvoiceCheckResult({list,claimPence,locked,busy,lines,memory,proposed,onMark,onConfirm,onProposePrice,onForget,onOpenScan}:{
 list:IssueList;
 /** The one claim figure used on the whole page, the same as the Prepare claim button (10 Dec 2026). */
 claimPence:number;
 locked:boolean;
 busy:boolean;
 lines:{id:string;name:string;unit:string}[];
 memory:InvoiceSupplierMemoryEntry[];
 proposed:Record<string,boolean>;
 onMark:(ids:string[],mark:SimpleTableMark)=>void;
 onConfirm:(pairs:{item:InvoiceIssueItem;lineId:string}[])=>void;
 onProposePrice:(item:InvoiceIssueItem)=>void;
 onForget:(key:string)=>void;
 onOpenScan:()=>void;
}){
 const [other,setOther]=useState<Record<string,string>>({});
 const uniqueMemory=memory.filter((e,i)=>memory.findIndex(x=>x.wording===e.wording&&x.productId===e.productId&&x.at===e.at)===i);
 return <>
  {list.allMatched?null:<>
   <p className="ic-result-summary">
    {list.openCount>0
     ?<><strong>{list.openCount} to decide</strong>{claimPence>0&&<> · claim <strong>{money(claimPence/100)}</strong></>}</>
     :<><strong>Nothing left to decide</strong>{claimPence>0&&<> · claim <strong>{money(claimPence/100)}</strong></>}</>}
    {list.acceptedCount>0&&list.openCount>0&&<> · {list.acceptedCount} accepted</>}
   </p>
   {list.groups.map(g=>{
    const confirmGroup=g.group==='CONFIRM';
    const quick=g.items.filter(i=>i.confirm?.quick);
    const openIds=g.items.filter(i=>i.mark==='FOLLOW').map(i=>i.id);
    return <section key={g.group} className={`ic-issue-group is-${g.group.toLowerCase()}`} aria-label={g.title}>
     <div className="ic-issue-group-head">
      <h3>{g.title} <span>({g.items.length})</span></h3>
      {!locked&&(confirmGroup
       ?quick.length>1&&<button type="button" className="ic-simple-inline-action" disabled={busy} onClick={()=>onConfirm(quick.map(item=>({item,lineId:item.lineId!})))}>Yes to all {quick.length}</button>
       :openIds.length>1&&<button type="button" className="ic-simple-inline-action" onClick={()=>onMark(openIds,'DONE')}>Accept all {openIds.length}</button>)}
     </div>
     {confirmGroup&&<p className="ic-step-note">The supplier words these items differently from your order. Confirm once and the app remembers it for every future invoice from this supplier.</p>}
     <ul className="ic-result-list">
      {g.items.map(item=>(
       <li key={item.id} className={item.mark==='DONE'&&!item.confirm?'is-accepted':'is-open'}>
        <div className="ic-result-text">
         <strong>{item.name}</strong>
         {item.problems.map(problem=><span key={problem}>{problem}</span>)}
         <Figures item={item}/>
         {item.priceRise&&item.mark==='DONE'&&!locked&&(proposed[item.id]
          ?<span className="ic-result-note"><Check size={14} aria-hidden="true"/> New price sent for approval in Price desk.</span>
          :<button type="button" className="ic-simple-inline-action" disabled={busy} onClick={()=>onProposePrice(item)}>Update agreed price to {money(item.priceRise.billed)} →</button>)}
        </div>
        {item.confirm?(
         <div className="ic-confirm-actions">
          {item.confirm.quick?<>
           <button type="button" className="ic-confirm-yes" disabled={locked||busy} onClick={()=>onConfirm([{item,lineId:item.lineId!}])}>Yes, same item</button>
           <label className="ic-confirm-other">
            <span>Different item</span>
            <select value={other[item.id]||''} disabled={locked||busy} onChange={e=>{const lineId=e.target.value;setOther(o=>({...o,[item.id]:lineId}));if(lineId)onConfirm([{item,lineId}]);}}>
             <option value="">Choose…</option>
             {lines.filter(l=>l.id!==item.lineId).map(l=><option key={l.id} value={l.id}>{l.name} ({l.unit})</option>)}
            </select>
           </label>
          </>:<button type="button" className="ic-simple-inline-action" onClick={onOpenScan}>Check in scan review →</button>}
         </div>
        ):(
         <div className="ic-simple-mark" role="group" aria-label={`Decision for ${item.name}`}>
          {(['DONE','FOLLOW'] as const).map(choice=>(
           <button key={choice} type="button" className={choice==='DONE'?'done':'follow'} disabled={locked} aria-pressed={item.mark===choice} onClick={()=>onMark([item.id],choice)}>
            {choice==='DONE'?'Accept':'Follow up'}
           </button>
          ))}
         </div>
        )}
       </li>
      ))}
     </ul>
    </section>;
   })}
   <p className="ic-step-note">Accept means the difference is fine. Follow up asks the supplier: money differences on ordered items go into the claim. Items not on the order are never in the claim; Follow up keeps them on hold for you to ask the supplier.</p>
  </>}
  {!!uniqueMemory.length&&<details className="ic-memory">
   <summary>Remembered supplier wording for this order's items ({uniqueMemory.length})</summary>
   <ul>{uniqueMemory.map(e=><li key={e.key}><span>"{e.wording}" is <strong>{e.productName}</strong> ({e.orderUnit})</span>{!locked&&<button type="button" className="ic-simple-inline-action" disabled={busy} onClick={()=>onForget(e.key)}>Forget</button>}</li>)}</ul>
  </details>}
 </>;
}
