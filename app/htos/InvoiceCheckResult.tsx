import React,{useState} from 'react';
import {Check} from 'lucide-react';
import type {InvoiceIssueItem,invoiceIssueList} from '../../shared/invoice-issue-list';
import type {InvoiceBranchNameEntry,InvoiceSupplierMemoryEntry,InvoiceSupplierNameEntry} from '../../shared/invoice-supplier-memory';
import {InvoiceCodeUpdate} from './InvoiceCodeUpdate';
import type {SimpleTableMark} from '../../shared/simple-invoice-table';
import {money} from './ui';

type IssueList=ReturnType<typeof invoiceIssueList>;

const qty=(n:number|undefined)=>n==null?'—':String(n);

/** Ordered / Received / Billed with a coloured dot, so the three-way check reads at a glance. */
function resultText(item:InvoiceIssueItem){
 if(item.confirm||item.pair)return 'Answer the question';
 if(item.mark==='DONE')return 'OK, accepted';
 if(item.estimatePence>0)return money(item.estimatePence/100)+' to claim';
 return 'To decide';
}
function Figures({item}:{item:InvoiceIssueItem}){
 const f=item.figures;if(!f)return null;
 const received=f.received==null?'unknown':f.received===f.ordered?'ok':'bad';
 // Charged by weight: the billed figure is a weight, so only the price per kg decides the colour.
 const billed=f.billed==null?'unknown':f.perWeight||f.billed===f.ordered&&(f.received==null||f.billed<=f.received)?'ok':'bad';
 const price=f.billedPrice==null||f.agreedPrice==null?'unknown':Math.round(f.billedPrice*100)===Math.round(f.agreedPrice*100)?'ok':f.billedPrice>f.agreedPrice?'bad':'ok';
 return <dl className="ic-three-way" aria-label={`Ordered, received and billed for ${item.name}`}>
  <div><dt>Ordered</dt><dd>{qty(f.ordered)} {f.unit}{f.agreedPrice!=null?` at ${money(f.agreedPrice)}`:''}</dd></div>
  <div className={`is-${received}`}><dt>Received</dt><dd><span className="ic-dot" aria-hidden="true"/>{qty(f.received)}</dd></div>
  <div className={`is-${billed==='bad'||price==='bad'?'bad':billed==='unknown'||price==='unknown'?'unknown':'ok'}`}><dt>Billed</dt><dd><span className="ic-dot" aria-hidden="true"/>{qty(f.billed)}{f.perWeight?` ${f.perWeight}`:''}{f.billedPrice!=null?` at ${money(f.billedPrice)}${f.perWeight?'/'+f.perWeight:''}`:''}</dd></div>
  <div className={`ic-result-cell is-${item.mark==='DONE'&&!item.confirm&&!item.pair?'ok':item.estimatePence>0?'bad':'unknown'}`}><dt>Result</dt><dd>{resultText(item)}</dd></div>
 </dl>;
}

/** 9.103 "Correct": fix the billed quantity or price on the card. The AI's own reading stays in scan review. */
function CorrectFigures({item,onCorrect}:{item:InvoiceIssueItem;onCorrect:(id:string,field:'qty'|'price',value:string)=>void}){
 const [open,setOpen]=useState(false);
 const f=item.figures;if(!f)return null;
 if(!open)return <button type="button" className="ic-simple-inline-action ic-correct-open" onClick={()=>setOpen(true)}>Correct the figures</button>;
 return <div className="ic-correct" role="group" aria-label={`Correct the invoice figures for ${item.name}`}>
  <label><span>Billed {f.perWeight||f.unit}</span><input type="number" min="0" step="any" defaultValue={f.billed??''} onChange={e=>onCorrect(item.id,'qty',e.target.value)}/></label>
  <label><span>Price £{f.perWeight?' per '+f.perWeight:''}</span><input type="number" min="0" step="0.01" defaultValue={f.billedPrice??''} onChange={e=>onCorrect(item.id,'price',e.target.value)}/></label>
  <small>Type what the invoice really says, then press Save. The AI's reading is kept in scan review.</small>
 </div>;
}

export function InvoiceCheckResult({list,claimPence,locked,busy,lines,supplierId,memory,names=[],branchNames=[],branchName='',onForgetBranchName,onPickLine,proposed,onMark,onConfirm,onPair,onProposePrice,onForget,onForgetName,onOpenScan,onNotice,orderIds=[],onCorrect}:{
 list:IssueList;
 /** The one claim figure used on the whole page, the same as the Prepare claim button (10 Dec 2026). */
 claimPence:number;
 locked:boolean;
 busy:boolean;
 lines:{id:string;name:string;unit:string;productId?:string}[];
 supplierId?:string;
 memory:InvoiceSupplierMemoryEntry[];
 /** Names this supplier prints on invoices, confirmed by Accounts (19 Dec 2026). */
 names?:InvoiceSupplierNameEntry[];
 /** How this supplier prints the order's branch, confirmed by Accounts (20 Dec 2026). */
 branchNames?:InvoiceBranchNameEntry[];
 branchName?:string;
 onForgetBranchName?:(key:string)=>void;
 /** "This is…": the extra invoice line is this ordered item (20 Dec 2026). */
 onPickLine?:(item:InvoiceIssueItem,lineId:string)=>void;
 proposed:Record<string,boolean>;
 onMark:(ids:string[],mark:SimpleTableMark)=>void;
 onConfirm:(pairs:{item:InvoiceIssueItem;lineId:string}[])=>void;
 /** Yes, same item: pairs an extra invoice line, or confirms a weight-priced line (19 Dec 2026). */
 onPair?:(item:InvoiceIssueItem)=>void;
 onForgetName?:(key:string)=>void;
 onNotice?:(message:string)=>void;
 /** Order(s) this invoice is for: "See the order as sent" opens Order details in a new tab (9.103). */
 orderIds?:string[];
 onCorrect?:(id:string,field:'qty'|'price',value:string)=>void;
 onProposePrice:(item:InvoiceIssueItem)=>void;
 onForget:(key:string)=>void;
 onOpenScan:()=>void;
}){
 const [other,setOther]=useState<Record<string,string>>({});
 const thisIs=(item:InvoiceIssueItem)=>item.kind==='EXTRA'&&item.source&&onPickLine&&!locked&&list.unbilledLines.length>0
  ?<label className="ic-confirm-other ic-this-is">
    <span>{item.pair?'Or this is…':'This is…'}</span>
    <select value="" disabled={busy} aria-label={`Which ordered item is ${item.name}?`} onChange={e=>{if(e.target.value)onPickLine(item,e.target.value);}}>
     <option value="">Choose the ordered item…</option>
     {list.unbilledLines.filter(l=>l.lineId!==item.pair?.lineId).map(l=><option key={l.lineId} value={l.lineId}>{l.name} ({l.unit})</option>)}
    </select>
   </label>:null;
 const uniqueMemory=memory.filter((e,i)=>memory.findIndex(x=>x.wording===e.wording&&x.productId===e.productId&&x.at===e.at)===i);
 return <>
  {list.allMatched?null:<>
   <p className="ic-result-summary">
    {list.openCount>0
     ?<><strong>{list.openCount} to decide</strong>{claimPence>0&&<> · claim <strong>{money(claimPence/100)}</strong></>}</>
     :<><strong>Nothing left to decide</strong>{claimPence>0&&<> · claim <strong>{money(claimPence/100)}</strong></>}</>}
    {list.acceptedCount>0&&list.openCount>0&&<> · {list.acceptedCount} accepted</>}
    {orderIds.map(id=><React.Fragment key={id}> · <a className="ic-simple-inline-action" href={'#/orders?order='+encodeURIComponent(id)} target="_blank" rel="noopener noreferrer">See the order as sent ↗</a></React.Fragment>)}
   </p>
   {list.groups.map(g=>{
    const confirmGroup=g.group==='CONFIRM';
    const quick=g.items.filter(i=>i.confirm?.quick&&!i.confirm.byWeight);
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
         {item.kind==='ORDERED'&&!item.confirm&&!locked&&onCorrect&&<CorrectFigures item={item} onCorrect={onCorrect}/>}
         {item.codeDiff&&!item.confirm&&!locked&&<span className="ic-code-choice">
          <span>Supplier code {item.codeDiff.theirs}, our code {item.codeDiff.ours}.</span>
          <button type="button" className="ic-simple-inline-action" disabled={busy} aria-pressed={item.mark==='DONE'} onClick={()=>onMark([item.id],'DONE')}>Same item, keep our code</button>
          {(()=>{const line=lines.find(l=>l.id===item.lineId);return line?.productId&&supplierId?<InvoiceCodeUpdate productId={line.productId} supplierId={supplierId} oldCode={item.codeDiff.ours} newCode={item.codeDiff.theirs} disabled={busy} onUpdated={message=>{onMark([item.id],'DONE');onNotice?.(message);}}/>:null;})()}
         </span>}
         {item.priceRise&&item.mark==='DONE'&&!locked&&(proposed[item.id]
          ?<span className="ic-result-note"><Check size={14} aria-hidden="true"/> New price sent for approval in Price desk.</span>
          :<button type="button" className="ic-simple-inline-action" disabled={busy} onClick={()=>onProposePrice(item)}>Update agreed price to {money(item.priceRise.billed)} →</button>)}
        </div>
        {item.confirm?(
         <div className="ic-confirm-actions">
          {item.confirm.byWeight&&onPair?<>
           <button type="button" className="ic-confirm-yes" disabled={locked||busy} onClick={()=>onPair(item)}>Yes, same item, charged by weight</button>
           <button type="button" className="ic-simple-inline-action" onClick={onOpenScan}>No, check in scan review →</button>
          </>:item.confirm.quick?<>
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
        ):item.pair&&onPair&&!locked?(
         <div className="ic-confirm-actions">
          <button type="button" className="ic-confirm-yes" disabled={busy} onClick={()=>onPair(item)}>{item.pair.byWeight?'Yes, same item, charged by weight':'Yes, same item'}</button>
          {thisIs(item)}
          <div className="ic-simple-mark" role="group" aria-label={`Not the same item: decision for ${item.name}`}>
           <span className="ic-mark-label">If not:</span>
           {(['DONE','FOLLOW'] as const).map(choice=>(
            <button key={choice} type="button" className={choice==='DONE'?'done':'follow'} aria-pressed={item.mark===choice} onClick={()=>onMark([item.id],choice)}>
             {choice==='DONE'?'Fine, accept':'Ask supplier'}
            </button>
           ))}
          </div>
         </div>
        ):(
         <div className="ic-extra-decision">
         {thisIs(item)}
         <div className="ic-simple-mark" role="group" aria-label={`Decision for ${item.name}`}>
          {(['DONE','FOLLOW'] as const).map(choice=>(
           <button key={choice} type="button" className={choice==='DONE'?'done':'follow'} disabled={locked} aria-pressed={item.mark===choice} onClick={()=>onMark([item.id],choice)}>
            {choice==='DONE'?'Fine, accept':item.kind==='EXTRA'?'Ask supplier':'Claim / ask supplier'}
           </button>
          ))}
         </div>
         </div>
        )}
       </li>
      ))}
     </ul>
    </section>;
   })}
   <p className="ic-step-note"><strong>Fine, accept</strong> means the difference is OK. <strong>Claim / ask supplier</strong> puts money differences on ordered items into the claim. Items not on the order are never in the claim: <strong>Ask supplier</strong> keeps them open for you to ask.</p>
  </>}
  {(!!uniqueMemory.length||!!names.length||!!branchNames.length)&&<details className="ic-memory">
   <summary>Remembered for this supplier ({uniqueMemory.length+names.length+branchNames.length})</summary>
   <p className="ic-step-note">Things Accounts confirmed once, so the app does not ask again. Forget one if it was a mistake: the app will ask again on the next invoice.</p>
   <ul>
    {names.map(n=><li key={'name:'+n.key}><span>Invoice name "{n.name}" is this supplier</span>{!locked&&onForgetName&&<button type="button" className="ic-simple-inline-action" disabled={busy} onClick={()=>onForgetName(n.key)}>Forget</button>}</li>)}
    {branchNames.map(n=><li key={'branch:'+n.key}><span>Branch name "{n.name}" is {branchName||'this branch'}</span>{!locked&&onForgetBranchName&&<button type="button" className="ic-simple-inline-action" disabled={busy} onClick={()=>onForgetBranchName(n.key)}>Forget</button>}</li>)}
    {uniqueMemory.map(e=><li key={e.key}><span>"{e.wording}" is <strong>{e.productName}</strong> ({e.orderUnit}){e.byWeight?`, charged per ${e.invoiceUnit}`:e.perOrderUnit?`, 1 ${e.orderUnit} = ${e.perOrderUnit} ${e.invoiceUnit}`:''}</span>{!locked&&<button type="button" className="ic-simple-inline-action" disabled={busy} onClick={()=>onForget(e.key)}>Forget</button>}</li>)}
   </ul>
  </details>}
 </>;
}
