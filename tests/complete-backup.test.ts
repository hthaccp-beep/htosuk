import test from 'node:test';
import assert from 'node:assert/strict';
import {Timestamp} from 'firebase-admin/firestore';
import {toBackupJson,validArea,readBackupPage,listBackupAreas} from '../server/complete-backup.ts';
import {driveFolderId} from '../server/google-drive.ts';
import {driveBackupStep,weeklyCopyDue,pruneOldCopies,DRIVE_CONFIG_DOC,DRIVE_STATE_DOC} from '../server/drive-backup.ts';
import {backupAction,driveBackupCron,BackupError} from '../server/backup-service.ts';

// In-memory stand-in for the few Firestore calls the backup uses.
function fakeDb(docs:Record<string,any>){
 const store=new Map(Object.entries(docs));
 const ref=(path:string)=>({path,id:path.split('/').pop()!,get:async()=>({exists:store.has(path),data:()=>store.get(path)}),set:async(v:any)=>{store.set(path,structuredClone(v));}});
 const query=(match:(p:string)=>boolean,limit=1e9,after='')=>({
  orderBy:()=>query(match,limit,after),
  limit:(n:number)=>query(match,n,after),
  startAfter:(c:string)=>query(match,limit,c),
  get:async()=>{
   const paths=[...store.keys()].filter(match).sort();
   const key=(p:string)=>after.includes('/')?p:p.split('/').pop()!;
   const docsOut=paths.filter(p=>!after||key(p)>after).slice(0,limit).map(p=>({id:p.split('/').pop(),ref:{path:p},data:()=>store.get(p)}));
   return {docs:docsOut,size:docsOut.length};
  },
 });
 const db:any={
  store,reads:0,
  doc:ref,
  collection:(name:string)=>{const q:any=query(p=>p.split('/').length===2&&p.startsWith(name+'/'));q.doc=(id:string)=>ref(name+'/'+id);return q;},
  collectionGroup:(name:string)=>query(p=>{const s=p.split('/');return s.length>2&&s.at(-2)===name;}),
  listCollections:async()=>[...new Set([...store.keys()].map(p=>p.split('/')[0]))].map(id=>({id})),
 };
 return db;
}
function fakeDrive(){
 const files:{name:string;parent:string;content:string}[]=[],folders:{id:string;name:string;parent:string}[]=[],trashed:string[]=[];
 return {files,folders,trashed,
  createFolder:async(name:string,parent:string)=>{const id='f'+folders.length;folders.push({id,name,parent});return id;},
  uploadJson:async(name:string,parent:string,content:string)=>{files.push({name,parent,content});return 'x'+files.length;},
  listFolders:async(parent:string)=>folders.filter(f=>f.parent===parent),
  trash:async(id:string)=>{trashed.push(id);},
  check:async()=>({name:'Backups'}),
 };
}

test('backup JSON keeps timestamps and drops secrets at any depth', () => {
 const out:any=toBackupJson({at:Timestamp.fromDate(new Date('2026-12-07T10:00:00Z')),password:'x',smtp:{pass:'y',host:'h',accessToken:'t'},author:'Ann',authorName:'Ann',list:[{apiKey:'k',name:'n'}]});
 assert.deepEqual(out,{at:{$ts:'2026-12-07T10:00:00.000Z'},smtp:{host:'h'},author:'Ann',authorName:'Ann',list:[{name:'n'}]});
});

test('backup areas reject secret collections and unknown groups', () => {
 assert.equal(validArea('root:ks_records'),true);
 assert.equal(validArea('group:parts'),true);
 assert.equal(validArea('root:_branch_email_settings'),false);
 assert.equal(validArea('group:private'),false);
 assert.equal(validArea('root:../x'),false);
});

test('area list skips mailbox credentials and includes sub-collections', async () => {
 const db=fakeDb({'orders/a':{n:1},'_branch_email_settings/b':{password:'p'},'ks_records/r':{t:1}});
 const ids=(await listBackupAreas(db)).map(a=>a.id);
 assert.ok(ids.includes('root:orders')&&ids.includes('root:ks_records')&&ids.includes('group:parts'));
 assert.ok(!ids.includes('root:_branch_email_settings'));
});

test('pages stop at the byte limit and carry on from the same place', async () => {
 const big='x'.repeat(400);
 const db=fakeDb(Object.fromEntries(Array.from({length:5},(_,i)=>[`ks_record_photos/p${i}`,{base64:big}])));
 const first=await readBackupPage(db,'root:ks_record_photos',null,100,1000);
 assert.equal(first.records.length,2);
 assert.equal(first.nextLimit,2);
 const seen=[...first.records];let cursor=first.cursor,limit=first.nextLimit;
 while(cursor){const p=await readBackupPage(db,'root:ks_record_photos',cursor,limit,1000);seen.push(...p.records);cursor=p.cursor;limit=p.nextLimit;}
 assert.deepEqual(seen.map(r=>r.path),[0,1,2,3,4].map(i=>`ks_record_photos/p${i}`));
});

test('sub-collection pages use full paths', async () => {
 const db=fakeDb({'_invoice_case_documents/d1/parts/0':{base64:'a'},'_invoice_case_documents/d2/parts/0':{base64:'b'},'orders/o':{}});
 const p=await readBackupPage(db,'group:parts',null,1,1e6);
 assert.equal(p.records[0].path,'_invoice_case_documents/d1/parts/0');
 const q=await readBackupPage(db,'group:parts',p.cursor,1,1e6);
 assert.equal(q.records[0].path,'_invoice_case_documents/d2/parts/0');
});

test('Drive folder links are read from the usual link shapes', () => {
 assert.equal(driveFolderId('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp?usp=sharing'),'1AbCdEfGhIjKlMnOp');
 assert.equal(driveFolderId('https://drive.google.com/drive/u/0/folders/0ABCdefGHIjk_LMno-1'),'0ABCdefGHIjk_LMno-1');
 assert.equal(driveFolderId('not a link'),null);
});

test('weekly copy starts on Sunday in London only once', () => {
 const sunday=new Date('2026-12-13T01:30:00Z'),monday=new Date('2026-12-14T01:30:00Z');
 assert.equal(weeklyCopyDue(undefined,sunday),true);
 assert.equal(weeklyCopyDue(undefined,monday),false);
 assert.equal(weeklyCopyDue({status:'done',lastSuccessAt:'2026-12-13T01:40:00Z'} as any,new Date('2026-12-13T09:00:00Z')),false);
 assert.equal(weeklyCopyDue({status:'running'} as any,sunday),false);
});

test('Drive copy runs in steps, resumes, records success and leaves secrets out', async () => {
 const db=fakeDb({[DRIVE_CONFIG_DOC]:{folderId:'root'},'orders/o1':{n:1},'orders/o2':{n:2},'ks_records/r1':{temp:3},'_branch_email_settings/b':{password:'p'}});
 const drive=fakeDrive();
 let t=0;const clock=()=>t;
 // First step: budget lets only one file through before the clock runs out.
 const first=await driveBackupStep(db,drive as any,{start:true,budgetMs:5,now:()=>{t+=3;return clock();}});
 assert.equal(first.status,'running');
 assert.equal(drive.folders[0].name.startsWith('HTOS backup '),true);
 let r=first;
 for(let i=0;i<50&&r.status==='running';i++)r=await driveBackupStep(db,drive as any,{start:false,budgetMs:1e9});
 assert.equal(r.status,'done');
 const all=drive.files.map(f=>f.content).join('\n');
 assert.ok(all.includes('orders/o2')&&all.includes('ks_records/r1'));
 assert.ok(!all.includes('_branch_email_settings')&&!all.includes('"password"'));
 const state=db.store.get(DRIVE_STATE_DOC);
 assert.equal(state.status,'done');
 assert.ok(state.lastSuccessAt);
 assert.equal(state.lastSuccessFiles,drive.files.length);
});

test('Drive copy reports a failure instead of looping', async () => {
 const db=fakeDb({[DRIVE_CONFIG_DOC]:{folderId:'root'},'orders/o1':{n:1}});
 const drive={...fakeDrive(),uploadJson:async()=>{throw new Error('Google Drive did not accept the backup (500).');}};
 const r=await driveBackupStep(db,drive as any,{start:true,budgetMs:1e9});
 assert.equal(r.status,'failed');
 assert.match(String(r.state?.error),/did not accept/);
});

test('no Drive folder means nothing runs', async () => {
 assert.equal((await driveBackupStep(fakeDb({}),fakeDrive() as any,{start:true,budgetMs:1e9})).status,'not-configured');
});

test('old weekly copies beyond 12 go to the Drive bin', async () => {
 const drive=fakeDrive();
 for(let d=1;d<=14;d++)await drive.createFolder(`HTOS backup 2026-10-${String(d).padStart(2,'0')}`,'root');
 await drive.createFolder('Other folder','root');
 assert.equal(await pruneOldCopies(drive as any,'root'),2);
 assert.deepEqual(drive.trashed,['f1','f0']);
});

test('backups are owner only', async () => {
 const db=fakeDb({'users/gm':{active:true,role:'GM'},'users/own':{active:true,role:'CREATOR'},'orders/o':{}});
 const deps=(uid:string)=>({db,uid,drive:()=>fakeDrive() as any,robot:()=>'robot@x',google:async()=>({checked:false})});
 await assert.rejects(backupAction(deps('gm'),{action:'backup-areas'}),(e:any)=>e instanceof BackupError&&e.status===403);
 const r:any=await backupAction(deps('own'),{action:'backup-areas'});
 assert.ok(r.areas.some((a:any)=>a.id==='root:orders'));
 await assert.rejects(backupAction(deps('own'),{action:'backup-page',area:'root:_branch_email_settings'}),/Unknown backup area/);
});

test('Drive cron needs the cron secret and stays idle mid-week', async () => {
 process.env.CRON_SECRET='s3cret';
 const res=()=>{const r:any={code:0,body:null,setHeader(){},status(c:number){r.code=c;return r;},json(b:any){r.body=b;return r;}};return r;};
 const db=fakeDb({[DRIVE_CONFIG_DOC]:{folderId:'root'}});
 const denied=res();await driveBackupCron({headers:{authorization:'Bearer nope'}} as any,denied,{db:()=>db,drive:()=>fakeDrive() as any});
 assert.equal(denied.code,401);
 const idle=res();await driveBackupCron({headers:{authorization:'Bearer s3cret'}} as any,idle,{db:()=>db,drive:()=>fakeDrive() as any,now:()=>new Date('2026-12-15T01:30:00Z')});
 assert.deepEqual(idle.body,{status:'idle'});
});
