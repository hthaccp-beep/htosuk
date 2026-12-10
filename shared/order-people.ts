import type {OrderRecord} from '../types.ts';

type People=Pick<OrderRecord,'orderedByUserId'|'orderedByNameSnapshot'|'sentByUserId'|'sentByNameSnapshot'|'orderedByEnteredName'>;
/** A typed name (Ordered by, Checked by): plain text on one line, control characters removed. Callers allow at most 80 characters. */
export function cleanTypedName(value:unknown){
  return typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim():'';
}
const same=(a:string,b:string)=>a.toLocaleLowerCase('en-GB')===b.toLocaleLowerCase('en-GB');

/** Who started the order and, when someone else pressed Send, who sent it. Names are saved from each person's own login. */
export function orderPeople(order:Partial<People>){
  const createdBy=(order.orderedByNameSnapshot||'').trim();
  const sender=(order.sentByNameSnapshot||'').trim();
  const sentBy=sender&&order.sentByUserId!==order.orderedByUserId?sender:'';
  return {createdBy:createdBy||sender,sentBy:createdBy?sentBy:''};
}

/**
 * Whose order it is, for every screen and document. The name typed on Review order comes first.
 * Internal to HTOS: never put it on the supplier email, PDF or WhatsApp. signedInAs is the login that pressed Send, when it differs from the typed name.
 */
export function orderOwner(order:Partial<People>){
  const {createdBy,sentBy}=orderPeople(order);
  const typed=(order.orderedByEnteredName||'').trim();
  if(!typed)return {name:sentBy?`${createdBy} (sent by ${sentBy})`:createdBy,typed:false,signedInAs:'',startedBy:''};
  const login=sentBy||createdBy;
  return {name:typed,typed:true,signedInAs:login&&!same(login,typed)?login:'',startedBy:sentBy&&!same(createdBy,typed)?createdBy:''};
}

/** One line for Order history (internal only: owner asked 2026-12-10 not to show it to suppliers), e.g. "Ken", or "Ken (sent by Mei)". */
export function orderedByText(order:Partial<People>){
  return orderOwner(order).name;
}
