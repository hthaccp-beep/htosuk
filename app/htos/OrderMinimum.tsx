import React from 'react';
import type {OrderMinimumCheck} from '../../shared/order-minimum';
import {money} from './ui';
import './order-minimum.css';
import {useT} from './i18n';

export function BasketTotal({check,showPrices=true,compact=false}:{check:OrderMinimumCheck;showPrices?:boolean;compact?:boolean}) {
  // An empty basket shows the minimum as plain information, not a warning (flow study 9.75).
  const empty=check.subtotal===0&&!check.unpricedItems,t=useT();
  return <div className={compact?'h-basket-total compact':'h-basket-total'} aria-label={t('Basket value')}>
    {!showPrices&&<small>{t('Prices are hidden for your login. The supplier minimum is still checked when the order is saved.')}</small>}
    {showPrices&&<strong>{t(check.unpricedItems?'Known subtotal':'Basket total')} {money(check.subtotal)} <small>{t('excl. VAT')}</small></strong>}
    {showPrices&&check.unpricedItems>0&&<small>{t('{n} item(s) need prices; not fully included.',{n:check.unpricedItems})}</small>}
    {showPrices&&check.minimum>0&&<small>{t('Supplier minimum {amount} excl. VAT',{amount:money(check.minimum)})} · {t(empty?'add items to reach it':check.needsFollowUp?'Below minimum':'Minimum met')}</small>}
    {showPrices&&check.needsFollowUp&&!empty&&<span className="h-minimum-warning" role="status">{t(check.unpricedItems?'{amount} below minimum on known prices.':'{amount} below minimum.',{amount:money(check.shortfall)})} {t('You can send this order. Manager / GM follow-up is shown when the order is opened.')}</span>}
  </div>;
}
export function MinimumFollowUp({check,showPrices=false,compact=false}:{check?:OrderMinimumCheck;showPrices?:boolean;compact?:boolean}) {
  if(!check?.needsFollowUp)return null;
  if(compact)return <span className="h-minimum-flag" role="note" title="Minimum order needs Manager / GM follow-up. Open the order for details." aria-label="Minimum order needs Manager or GM follow-up">Minimum follow-up</span>;
  return <div className="h-minimum-warning" role="note"><strong>Minimum order · Manager / GM follow-up</strong><small>{check.unpricedItems?'Minimum not confirmed: some prices are missing.':'Order placed below the supplier minimum.'}{showPrices&&` Known value ${money(check.subtotal)} / minimum ${money(check.minimum)} excl. VAT. Shortfall ${money(check.shortfall)}.`} Contact the supplier to confirm acceptance.</small></div>;
}
