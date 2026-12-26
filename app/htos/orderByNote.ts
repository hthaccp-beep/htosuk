import type {Translate} from './i18n';
import type {CutoffCountdown} from '../../utils/deliveryScheduler';

/** The cut-off countdown in the person's language. Anything not in pieces stays as written. */
export function countdownText(countdown:CutoffCountdown,t:Translate){
  const p=countdown.parts;
  if(!p?.thisDelivery)return t(countdown.text);
  return t(p.when==='today'?'Order within {left} for this delivery (cut-off {time} today).':p.when==='tomorrow'?'Order within {left} for this delivery (cut-off {time} tomorrow).':'Order within {left} for this delivery (cut-off {time} on {day}).',{left:p.left,time:p.time,day:p.day});
}
/** The order-by time in a few words (owner, 26 Dec 2026). The time left is added only in the last two hours, when it matters. */
export function orderByText(countdown:CutoffCountdown,t:Translate){
  const p=countdown.parts;
  if(!p?.thisDelivery||countdown.urgency!=='NORMAL')return countdownText(countdown,t);
  return t(p.when==='today'?'Order by {time} today':p.when==='tomorrow'?'Order by {time} tomorrow':'Order by {time} {day}',{time:p.time,day:p.day.replace(',','')});
}
