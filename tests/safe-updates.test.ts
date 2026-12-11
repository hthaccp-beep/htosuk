import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {isOrdersScreen, protectUpdate, updateBlockerCount, updateHold, type UpdateSafety} from '../shared/update-safety.ts';

const clean: UpdateSafety = {ready:true,signedIn:true,path:'/',pending:0,drafts:false,protectedWork:0,editorOpen:false,enteredText:false};
test('updates are safe on the idle overview for any role, with no role or price access changes', () => {
  assert.equal(updateHold(clean),'');
  assert.equal(updateHold({...clean,signedIn:false}), '');
});
test('every unfinished-work signal independently prevents automatic and manual reload', () => {
  for (const patch of [{ready:false},{pending:1},{protectedWork:1},{editorOpen:true},{unsavedChanges:true},{enteredText:true,path:'/menu'},{drafts:true,path:'/menu'},{path:'/settings'},{path:'/menu'},{path:'/unknown'}])
    assert.ok(updateHold({...clean,...patch}),JSON.stringify(patch));
});
test('Overview (/overview) is a safe landing screen, and a saved basket no longer holds the update there', () => {
  assert.equal(updateHold({...clean,path:'/overview'}), '');
  assert.equal(updateHold({...clean,path:'/overview',drafts:true}), '');
  assert.equal(updateHold({...clean,path:'/',drafts:true}), '');
  for (const patch of [{pending:1},{protectedWork:1},{editorOpen:true},{unsavedChanges:true}])
    assert.ok(updateHold({...clean,path:'/overview',...patch}),JSON.stringify(patch));
});
test('9.81: Orders work screens update without signing out, unless something is unsaved', () => {
  for (const path of ['/new-order','/checks','/checklists','/stock','/catalogue-prices','/orders','/deliveries','/reports','/kitchen']) {
    assert.equal(updateHold({...clean,path}), '', path);
    // A search box with text, or a saved basket, no longer pauses the update on Orders screens.
    assert.equal(updateHold({...clean,path,enteredText:true,drafts:true}), '', path);
    assert.match(updateHold({...clean,path,unsavedChanges:true}), /Save or finish/, path);
    for (const patch of [{pending:1},{protectedWork:1},{editorOpen:true},{ready:false}]) assert.ok(updateHold({...clean,path,...patch}), path+JSON.stringify(patch));
  }
  // 9.82: HACCP follows the same rules. Menu is unchanged: it still pauses while signed in.
  for (const path of ['/menu']) assert.match(updateHold({...clean,path}), /return to Overview/);
});
test('nested work protection is released independently and cleanup is idempotent', () => {
  const first=protectUpdate(), second=protectUpdate();
  assert.equal(updateBlockerCount(),2); first(); first();
  assert.equal(updateBlockerCount(),1); second(); assert.equal(updateBlockerCount(),0);
});
test('only a mounted ready Team list opts Settings into safe updating', () => {
  assert.equal(updateHold({...clean,path:'/settings',teamListReady:true}), '');
  for (const patch of [{teamListReady:false},{ready:false},{pending:1},{drafts:true},{protectedWork:1},{editorOpen:true},{enteredText:true}])
    assert.ok(updateHold({...clean,path:'/settings',teamListReady:true,...patch}),JSON.stringify(patch));
  assert.ok(updateHold({...clean,path:'/menu',teamListReady:true}));
  assert.ok(updateHold({...clean,path:'/unknown',teamListReady:true}));
});
async function workerCheck(clients: {id:string;url:string;navigate?:(url:string)=>Promise<unknown>}[], sourceId='this-tab', extra:Record<string,unknown>={}) {
  const handlers: Record<string,(event:any)=>void> = {};
  let active=0, claims=0, task=Promise.resolve(); const messages:any[]=[];
  vm.runInNewContext(readFileSync(new URL('../public/htos-update-guard.js',import.meta.url),'utf8'),{
    URL,
    self:{addEventListener:(name:string,fn:any)=>handlers[name]=fn,registration:{scope:'https://test.invalid/'},
      clients:{matchAll:async()=>clients,claim:async()=>{claims++;}},skipWaiting:async()=>{active++;}},
  });
  handlers.message({data:{type:'HTOS_SAFE_ACTIVATE',token:'sample',...extra},source:{id:sourceId,postMessage:(value:any)=>messages.push(value)},waitUntil:(promise:Promise<void>)=>task=promise});
  await task;
  if (active) { handlers.activate({waitUntil:(promise:Promise<void>)=>task=promise}); await task; }
  return {active,messages,claims};
}
test('waiting worker activates only for the requesting tab when it is the only HTOS tab', async () => {
  const result = await workerCheck([{id:'this-tab',url:'https://test.invalid/#/'}]);
  assert.equal(result.active,1); assert.equal(result.claims,0);
});
test('an automatic update is held when another window has not confirmed it is idle', async () => {
  const result=await workerCheck([{id:'this-tab',url:'https://test.invalid/#/'},{id:'old-tab',url:'https://test.invalid/#/new-order'}]);
  assert.equal(result.active,0); assert.equal(result.messages[0].type,'HTOS_UPDATE_HELD');
});
test('an automatic update goes ahead when every open window confirmed it is idle', async () => {
  const visited:string[]=[];
  const result=await workerCheck([{id:'this-tab',url:'https://test.invalid/#/'},{id:'idle-tab',url:'https://test.invalid/#/orders',navigate:async url=>visited.push(url)}],'this-tab',{expected:2});
  assert.equal(result.active,1); assert.equal(visited.length,1);
});
test('Update now forces every other HTOS window, including older ones, to reload on the same screen', async () => {
  const visited:string[]=[];
  const result=await workerCheck([
    {id:'this-tab',url:'https://test.invalid/#/',navigate:async url=>{visited.push('self '+url);}},
    {id:'app-window',url:'https://test.invalid/#/checks',navigate:async url=>{visited.push(url);}},
    {id:'broken',url:'https://test.invalid/?a=1#/orders',navigate:async()=>{throw new Error('gone');}},
    {id:'elsewhere',url:'https://other.invalid/#/',navigate:async url=>{visited.push(url);}},
  ],'this-tab',{force:true});
  assert.equal(result.active,1); assert.equal(result.claims,1); assert.equal(visited.length,1);
  const url=new URL(visited[0]); assert.equal(url.hash,'#/checks'); assert.ok(url.searchParams.get('htos-reload'));
});
test('missing or mismatched requesting client cannot activate a waiting worker, even when forced', async () => {
  assert.equal((await workerCheck([])).active,0);
  assert.equal((await workerCheck([{id:'another-tab',url:'https://test.invalid/'}])).active,0);
  assert.equal((await workerCheck([{id:'another-tab',url:'https://test.invalid/'}],'this-tab',{force:true})).active,0);
});
test('a forced update skips "Leave site?" warnings only after it starts, and the reload marker is cleaned', async () => {
  const {installForceReloadBypass, setForcedReload, cleanReloadMarker} = await import('../shared/force-reload.ts');
  const target = new EventTarget() as any; installForceReloadBypass(target);
  let warned = 0; const warn = () => { warned++; };
  target.addEventListener('beforeunload', warn);
  target.dispatchEvent(new Event('beforeunload')); assert.equal(warned, 1);
  setForcedReload(true); target.dispatchEvent(new Event('beforeunload')); assert.equal(warned, 1);
  setForcedReload(false); target.removeEventListener('beforeunload', warn); target.dispatchEvent(new Event('beforeunload')); assert.equal(warned, 1);
  let replaced = '';
  cleanReloadMarker({href: 'https://x.invalid/?htos-reload=1&a=2#/checks'}, {state: null, replaceState: (_s: unknown, _t: string, url?: string | URL | null) => { replaced = String(url); }});
  assert.equal(replaced, '/?a=2#/checks');
});

test('9.82: HACCP screens get the timed forced update too; Menu and Settings do not', () => {
  assert.equal(isOrdersScreen('/kitchen'), true);
  assert.equal(isOrdersScreen('/new-order'), true);
  for (const path of ['/menu','/settings','/unknown']) assert.equal(isOrdersScreen(path), false, path);
});
