import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {LANGUAGES,fillPlaceholders,isLanguage} from '../shared/languages.ts';
import {DICTIONARIES,translate} from '../app/htos/i18n.ts';
import {saveUserLanguage,UserLanguageError} from '../server/user-language-service.ts';

// Screens translated in release 1 (owner chose "staff screens first, all languages", 12 Dec 2026).
const TRANSLATED_FILES=['Orders.tsx','OrderBuilderParts.tsx','OrderDetailsDialog.tsx','OrderMinimum.tsx','OrderSendWorkflow.tsx','HtosApp.tsx','SignOutConfirmation.tsx','LanguagePicker.tsx'];
// Release 2 (owner: "translate order history, check list and upload"): every staff page reached from the Orders menu.
const TRANSLATED_FILES_2=['OrderHistory.tsx','Checklists.tsx','DeliveryChecks.tsx','StaffDeliveryReport.tsx','StaffScanCapture.tsx','StaffUploadSummary.tsx','SnapFirstInvoice.tsx','DeliveryTemperatures.tsx','OrderCommunication.tsx','OfflineOrders.tsx','LaterDeliveries.tsx','InvoiceUploadPreview.tsx','InvoiceUploadStatus.tsx','RefundRequest.tsx','InvoiceCaseCommon.tsx','InvoicePhotoPreparation.tsx','DamageEvidence.tsx','Orders.tsx','HtosApp.tsx','ui.tsx','OrderBuilderParts.tsx'];
// Release 3 (owner: "langua and hacp please build"): HACCP daily tasks, forms and records. Saved record wording stays English.
const TRANSLATED_FILES_3=['KitchenSafety.tsx','KitchenForms.tsx','KitchenPages.tsx','KitchenChecklists.tsx','KitchenPlans.tsx','KitchenBranches.tsx','LeafeKit.tsx','KitchenGroupSheet.tsx','KitchenSetupGuide.tsx','KitchenDepartments.tsx'];
const placeholders=(text:string)=>[...text.matchAll(/\{\w+\}/g)].map(m=>m[0]).sort().join();

test('the owner’s five languages are offered, English first', () => {
  assert.deepEqual(LANGUAGES.map(l=>l.code),['en','zh','ne','pt','ro']);
  assert.ok(isLanguage('pt'));assert.ok(!isLanguage('tet'));assert.ok(!isLanguage(undefined));
});

test('anything not translated yet shows in English, and placeholders are filled', () => {
  assert.equal(translate('A sentence nobody translated',undefined,'zh'),'A sentence nobody translated');
  assert.equal(translate('Place order',undefined,'en'),'Place order');
  assert.equal(translate('Place order',undefined,'ro'),'Plasați comanda');
  assert.equal(translate('Step {n} of 4',{n:2},'pt'),'Passo 2 de 4');
  assert.equal(fillPlaceholders('Hi {name} {missing}',{name:'Rajesh'}),'Hi Rajesh {missing}');
});

test('every language has the same wording list, with the same placeholders as the English', () => {
  const english=Object.keys(DICTIONARIES.zh).sort();
  for(const [code,words] of Object.entries(DICTIONARIES)){
    assert.deepEqual(Object.keys(words).sort(),english,`${code} has a different list of wording`);
    for(const [source,text] of Object.entries(words)){
      assert.ok(text.trim(),`${code}: empty translation for "${source}"`);
      assert.equal(placeholders(text),placeholders(source),`${code}: placeholders differ for "${source}"`);
    }
  }
});

test('no wording on the translated screens slips through untranslated', () => {
  for(const file of TRANSLATED_FILES){
    const source=readFileSync(new URL(`../app/htos/${file}`,import.meta.url),'utf8');
    for(const match of source.matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)){
      for(const [code,words] of Object.entries(DICTIONARIES))assert.ok(match[1] in words,`${file}: "${match[1]}" has no ${code} translation`);
    }
  }
});

test('release 2 pages: every tr(...) wording has all four translations', () => {
  for(const file of [...TRANSLATED_FILES_2,...TRANSLATED_FILES_3]){
    const source=readFileSync(new URL(`../app/htos/${file}`,import.meta.url),'utf8');
    for(const match of source.matchAll(/\btr\('((?:[^'\\]|\\.)*)'/g)){
      const english=match[1].replace(/\\'/g,"'");
      for(const [code,words] of Object.entries(DICTIONARIES))assert.ok(english in words,`${file}: "${english}" has no ${code} translation`);
    }
  }
});

test('records, emails and product names are never translated', () => {
  for(const file of ['../utils/orderEmail.ts','../shared/order-entry.ts']){
    let source='';try{source=readFileSync(new URL(file,import.meta.url),'utf8');}catch{continue;}
    assert.doesNotMatch(source,/i18n|useT\(|translate\(/,`${file} must stay in English`);
  }
});

function fakeDb(profile:Record<string,unknown>|null){
  const updates:Record<string,unknown>[]=[];
  return {updates,db:{collection:(name:string)=>{assert.equal(name,'users');return {doc:(_id:string)=>({get:async()=>({exists:!!profile,data:()=>profile}),update:async(patch:Record<string,unknown>)=>{updates.push(patch);}})};}}};
}
test('a person saves only their own language, and only a listed one', async () => {
  const ok=fakeDb({active:true,role:'STAFF'});
  assert.deepEqual(await saveUserLanguage(ok.db,'u1',{language:'ne',role:'CREATOR'}),{language:'ne'});
  assert.deepEqual(Object.keys(ok.updates[0]).sort(),['language','updatedAt']);
  await assert.rejects(saveUserLanguage(ok.db,'u1',{language:'xx'}),UserLanguageError);
  await assert.rejects(saveUserLanguage(fakeDb({active:false}).db,'u1',{language:'zh'}),(e:UserLanguageError)=>e.status===403);
  await assert.rejects(saveUserLanguage(fakeDb(null).db,'u1',{language:'zh'}),(e:UserLanguageError)=>e.status===403);
  const same=fakeDb({active:true,language:'pt'});await saveUserLanguage(same.db,'u1',{language:'pt'});assert.equal(same.updates.length,0);
});
