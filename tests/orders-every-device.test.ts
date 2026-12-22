import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {StillToDo} from '../app/htos/ui';

const read=(file:string)=>readFileSync(new URL(`../app/htos/${file}`,import.meta.url),'utf8');
const render=(element:React.ReactElement)=>renderToStaticMarkup(element);

test('Review order: each thing still to do is a button that jumps to its box', () => {
  const html=render(React.createElement(StillToDo,{items:['Enter your name','Confirm you have checked the order'],required:true,onPick:()=>{}}));
  assert.equal(html.match(/<button type="button"/g)?.length,2);
  assert.match(html,/can-pick/);assert.match(html,/Required field/);
});
test('every other screen keeps the plain list of things to do', () => {
  const html=render(React.createElement(StillToDo,{items:['type a name']}));
  assert.doesNotMatch(html,/<button|can-pick/);assert.match(html,/<li>Type a name<\/li>/);
});
test('a login without prices is told why no prices show', () => {
  const source=read('OrderMinimum.tsx');
  assert.match(source,/!showPrices&&<small>\{t\('Prices are hidden for your login\. The supplier minimum is still checked when the order is saved\.'\)\}/);
});
test('Insights needs See prices as well, in the menu and at the address', () => {
  const app=read('HtosApp.tsx');
  assert.match(app,/n\.path!=='\/reports'\|\|can\(user,'view_prices'\)/);
  assert.match(app,/path="\/reports" element=\{<Guard permission="view_reports"><Guard permission="view_prices">/);
});
test('offline wording fits phones, iPads and computers', () => {
  for(const file of ['HtosApp.tsx','Orders.tsx','OfflineOrders.tsx','translations/zh.ts','translations/ne.ts','translations/pt.ts','translations/ro.ts'])assert.doesNotMatch(read(file),/this phone/,file);
});
test('phones do not link to pages that only open on a computer or iPad', () => {
  assert.match(read('HtosApp.tsx'),/phone\?<p className="h-radar-note">/);
  assert.match(read('InvoiceCheckRules.tsx'),/:phone\?<span/);
  assert.match(read('InvoiceAiAllowance.tsx'),/!settingsPage&&!phone/);
});
