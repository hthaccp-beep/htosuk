import type {OrderRecord} from '../types.ts';

type People=Pick<OrderRecord,'orderedByUserId'|'orderedByNameSnapshot'|'sentByUserId'|'sentByNameSnapshot'|'orderedByEnteredName'>;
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
 * signedInAs is the login that pressed Send, shown in HTOS (not to suppliers) when it differs from the typed name.
 */
export function orderOwner(order:Partial<People>){
  const {createdBy,sentBy}=orderPeople(order);
  const typed=(order.orderedByEnteredName||'').trim();
  if(!typed)return {name:sentBy?`${createdBy} (sent by ${sentBy})`:createdBy,typed:false,signedInAs:'',startedBy:''};
  const login=sentBy||createdBy;
  return {name:typed,typed:true,signedInAs:login&&!same(login,typed)?login:'',startedBy:sentBy&&!same(createdBy,typed)?createdBy:''};
}

/** One line for the supplier email, PDF and WhatsApp, e.g. "Ken", or "Ken (sent by Mei)" on older orders. */
export function orderedByText(order:Partial<People>){
  return orderOwner(order).name;
}
