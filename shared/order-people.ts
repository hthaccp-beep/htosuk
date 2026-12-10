import type {OrderRecord} from '../types.ts';

type People=Pick<OrderRecord,'orderedByUserId'|'orderedByNameSnapshot'|'sentByUserId'|'sentByNameSnapshot'>;

/** Who started the order and, when someone else pressed Send, who sent it. Names are saved from each person's own login. */
export function orderPeople(order:Partial<People>){
  const createdBy=(order.orderedByNameSnapshot||'').trim();
  const sender=(order.sentByNameSnapshot||'').trim();
  const sentBy=sender&&order.sentByUserId!==order.orderedByUserId?sender:'';
  return {createdBy:createdBy||sender,sentBy:createdBy?sentBy:''};
}

/** One line for the supplier email, PDF and WhatsApp, e.g. "Ken" or "Ken (sent by Mei)". */
export function orderedByText(order:Partial<People>){
  const {createdBy,sentBy}=orderPeople(order);
  return sentBy?`${createdBy} (sent by ${sentBy})`:createdBy;
}
