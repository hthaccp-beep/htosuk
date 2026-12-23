import React, {useEffect, useState} from 'react';
import {Panel,Button,Field,Tag,api,useAction} from './ui';

// Owner-only backup panels in Settings → Backup & restore.
type GoogleStatus={checked:boolean;rewind?:boolean;daily?:string|null;weekly?:string|null;lastBackupAt?:string|null;error?:string};
type DriveRun={status:'running'|'done'|'failed';files:number;records:number;bytes:number;startedAt:string;updatedAt:string;finishedAt?:string;error?:string;lastSuccessAt?:string;lastSuccessFiles?:number;area?:string;areaIndex:number;areaCount:number};
type DriveStatus={configured:boolean;folderId?:string;folderName?:string;robot?:string;run?:DriveRun;busy?:boolean;step?:string};
const call=(body:Record<string,unknown>)=>api('/api/admin/workspace',body,{notifyChange:false});
const when=(iso?:string|null)=>iso?new Date(iso).toLocaleString('en-GB',{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'}):'never';
const days=(retention?:string|null)=>{const s=Number(String(retention||'').replace(/s$/,''));return s?Math.round(s/86400)+' days':'off';};
const mb=(bytes:number)=>bytes>=1e6?(bytes/1e6).toFixed(1)+' MB':Math.max(1,Math.round(bytes/1e3))+' KB';

export function GoogleBackupPanel(){
 const action=useAction(),[status,setStatus]=useState<GoogleStatus|null>(null);
 const check=()=>action.run(async()=>setStatus(await call({action:'backup-google-status'})),'Checked.');
 useEffect(()=>{void check();},[]);// eslint-disable-line react-hooks/exhaustive-deps
 return <Panel title="Google's automatic backups" subtitle="Nightly and weekly copies of every record, kept by Google">
  <div className="h-settings-body">
   {status?.checked?<dl className="h-backup-scope">
    <div><dt>7-day rewind</dt><dd>{status.rewind?<Tag tone="green">On</Tag>:<Tag tone="amber">Off</Tag>}</dd></div>
    <div><dt>Daily copy</dt><dd>{status.daily?<Tag tone="green">{'Kept '+days(status.daily)}</Tag>:<Tag tone="amber">Off</Tag>}</dd></div>
    <div><dt>Weekly copy</dt><dd>{status.weekly?<Tag tone="green">{'Kept '+days(status.weekly)}</Tag>:<Tag tone="amber">Off</Tag>}</dd></div>
    <div><dt>Last backup</dt><dd>{when(status.lastBackupAt)}</dd></div>
   </dl>:status?<p className="h-muted">{status.error}</p>:null}
   {status?.checked&&(!status.rewind||!status.daily||!status.weekly)&&<div className="h-notice">Some protection is off. Switch it on in the <a href="https://console.cloud.google.com/firestore/databases?project=htos-a00f0" target="_blank" rel="noreferrer">Google Cloud console</a>: Scheduled backups → Edit (Daily 14 days, Weekly 14 weeks), and Disaster recovery → Point-in-time recovery.</div>}
   <p className="h-muted">To bring something back, Google restores a copy beside the live data; nothing live is overwritten until you approve what is copied back.</p>
   <Button variant="secondary" busy={action.busy} onClick={check}>Check again</Button>{action.error&&action.feedback}
  </div>
 </Panel>;
}

export function CompleteBackupPanel(){
 const action=useAction(),[progress,setProgress]=useState('');
 const download=()=>action.run(async()=>{
  const {areas,createdAt}=await call({action:'backup-areas'}) as {areas:{id:string;label:string}[];createdAt:string};
  const parts:string[]=[`{"type":"htos-complete-backup","version":2,"createdAt":${JSON.stringify(createdAt)},"areas":{`];
  let total=0;
  for(const [i,area] of areas.entries()){
   parts.push(`${i?',':''}${JSON.stringify(area.id)}:{"label":${JSON.stringify(area.label)},"records":[`);
   let cursor:string|null=null,limit=100,first=true;
   do{
    setProgress(`Saving ${area.label} (${i+1} of ${areas.length}) · ${total.toLocaleString('en-GB')} records so far`);
    const page:{records:unknown[];cursor:string|null;nextLimit:number}=await call({action:'backup-page',area:area.id,cursor,limit});
    for(const r of page.records){parts.push((first?'':',')+JSON.stringify(r));first=false;}
    total+=page.records.length;cursor=page.cursor;limit=page.nextLimit;
   }while(cursor);
   parts.push(']}');
  }
  parts.push('}}');
  const url=URL.createObjectURL(new Blob(parts,{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download=`HTOS-complete-backup-${createdAt.slice(0,10)}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
  setProgress(`${total.toLocaleString('en-GB')} records saved.`);
 },'Complete backup downloaded.');
 return <Panel title="Download a complete backup" subtitle="Every area: orders, HACCP, invoices, prices, menu, stock and settings">
  <div className="h-settings-body">
   <p>Saves every HTOS record, including HACCP photos and invoice scans still kept in the database, as one file on this computer. Invoice files in Firebase Storage are kept there and are not in this file.</p>
   <dl className="h-backup-scope"><div><dt>Excluded</dt><dd>Passwords, mailbox credentials and other secrets.</dd></div><div><dt>Database use</dt><dd>Reads every record once. Best done outside service hours.</dd></div></dl>
   <p className="h-muted">The file can be large. Keep it somewhere private. Keep this page open until it finishes.</p>
   <Button busy={action.busy} onClick={download}>Download complete backup</Button>
   {progress&&<p className="h-muted" role="status">{progress}</p>}{action.feedback}
  </div>
 </Panel>;
}

export function DriveBackupPanel(){
 const action=useAction(),[status,setStatus]=useState<DriveStatus|null>(null),[folder,setFolder]=useState('');
 useEffect(()=>{void action.run(async()=>setStatus(await call({action:'backup-drive-status'})),'');},[]);// eslint-disable-line react-hooks/exhaustive-deps
 const save=()=>action.run(async()=>{const r=await call({action:'backup-drive-folder',folder});setStatus(await call({action:'backup-drive-status'}));setFolder('');return r;},'Drive folder saved.');
 const runNow=()=>action.run(async()=>{
  let r:DriveStatus=await call({action:'backup-drive-run'});setStatus(r);
  if(r.busy)throw new Error('A copy is already running. Check back in a few minutes.');
  for(let i=0;i<300&&r.run?.status==='running';i++){r=await call({action:'backup-drive-run',continue:true});setStatus(r);}
  if(r.run?.status==='failed')throw new Error(r.run.error||'The copy stopped.');
 },'Copy saved to Google Drive.');
 const run=status?.run;
 return <Panel title="Weekly copy to Google Drive" subtitle="A complete copy every Sunday night, outside the HTOS database">
  <div className="h-settings-body">
   {status&&!status.configured&&<ol className="h-muted">
    <li>In Google Drive, create a <strong>Shared drive</strong> (for example “HTOS backups”) and a folder inside it.</li>
    <li>Add the HTOS robot as a <strong>Content manager</strong> of that Shared drive:<br/><code>{status.robot||'(robot address unavailable)'}</code></li>
    <li>In the Google Cloud console for project htos-a00f0, switch on the <a href="https://console.cloud.google.com/apis/library/drive.googleapis.com?project=htos-a00f0" target="_blank" rel="noreferrer">Google Drive API</a>.</li>
    <li>Paste the folder link below and save.</li>
   </ol>}
   {status?.configured&&<dl className="h-backup-scope">
    <div><dt>Folder</dt><dd>{status.folderId?<a href={`https://drive.google.com/drive/folders/${status.folderId}`} target="_blank" rel="noreferrer">{status.folderName||'Open folder'}</a>:'—'}</dd></div>
    <div><dt>Last copy</dt><dd>{run?.lastSuccessAt?`${when(run.lastSuccessAt)} · ${run.lastSuccessFiles} files`:'none yet'}</dd></div>
    <div><dt>Kept</dt><dd>The newest 12 weekly copies</dd></div>
    {run?.status==='running'&&<div><dt>Now</dt><dd>Copying {run.area||'…'} ({run.areaIndex+1} of {run.areaCount}) · {run.files} files, {mb(run.bytes)}</dd></div>}
    {run?.status==='failed'&&<div><dt>Last attempt</dt><dd><Tag tone="amber">Stopped</Tag> {run.error}</dd></div>}
   </dl>}
   {status?.configured&&<Button busy={action.busy} onClick={runNow}>Save to Drive now</Button>}
   <Field label={status?.configured?'Change Drive folder':'Drive folder link'}><input value={folder} onChange={e=>setFolder(e.target.value)} placeholder="https://drive.google.com/drive/folders/…"/></Field>
   <Button variant="secondary" disabled={!folder.trim()} busy={action.busy} onClick={save}>Save folder</Button>
   {action.feedback}
  </div>
 </Panel>;
}

type FileMoveState={moved:number;alreadyInStorage:number;pictures:number;freedBytes:number;problems:{documentId:string;caseId:string;reason:string}[];cursor:string|null;done:boolean;startedAt?:string;finishedAt?:string};
type FileMoveStatus={storage:{working:boolean;reason?:string};state:FileMoveState;left:number|null};

/** 9.113 (owner, 23 Dec 2026): move invoice files saved inside the database before 9.111 into Firebase Storage. */
export function InvoiceFilesPanel(){
 const action=useAction(),[status,setStatus]=useState<FileMoveStatus|null>(null),[running,setRunning]=useState(''),stop=React.useRef(false);
 const check=()=>action.run(async()=>setStatus(await call({action:'invoice-case-files-status'})),'Checked.');
 useEffect(()=>{void check();},[]);// eslint-disable-line react-hooks/exhaustive-deps
 const move=()=>action.run(async()=>{
  stop.current=false;let restart=!status?.state||status.state.done;
  for(let round=0;round<500&&!stop.current;round++){
   const r:{state:FileMoveState;left:number|null}=await call({action:'invoice-case-files-move',restart});restart=false;
   setStatus(s=>s?{...s,state:r.state,left:r.left??s.left}:s);
   setRunning(`Moved ${r.state.moved.toLocaleString('en-GB')} files so far. Keep this page open.`);
   if(r.state.done)break;
  }
  setRunning('');
 },'Finished moving.');
 const st=status?.state,working=!!status?.storage.working;
 return <Panel title="Invoice files in Firebase Storage" subtitle="New invoices are saved in Storage. Older ones can be moved there to free the database.">
  <div className="h-settings-body">
   {status&&<dl className="h-backup-scope">
    <div><dt>Firebase Storage</dt><dd>{working?<Tag tone="green">Working</Tag>:<Tag tone="amber">Not working</Tag>}</dd></div>
    {status.left!=null&&<div><dt>Still in the database</dt><dd>{status.left.toLocaleString('en-GB')} files</dd></div>}
    {st&&(st.moved>0||st.done)&&<div><dt>Moved</dt><dd>{st.moved.toLocaleString('en-GB')} files and {st.pictures.toLocaleString('en-GB')} sets of AI pictures · {mb(st.freedBytes)} freed{st.finishedAt?' · finished '+when(st.finishedAt):''}</dd></div>}
   </dl>}
   {status&&!working&&<div className="h-notice">{status.storage.reason} Switch it on in the <a href="https://console.firebase.google.com/project/htos-a00f0/storage" target="_blank" rel="noreferrer">Firebase console</a> (Storage → Get started), then press Check again.</div>}
   <p className="h-muted">Each file is copied, read back and checked against its fingerprint before the database copy is removed. A file that does not match stays where it is and is listed below. Invoices open the same way wherever they are kept.</p>
   <p className="h-muted">Files in Storage are not in the complete backup download or the Google Drive copy.</p>
   <div className="h-actions">
    <Button busy={action.busy&&!!running} disabled={!working||action.busy} onClick={move}>{st&&!st.done&&st.cursor?'Carry on moving':'Move older invoice files'}</Button>
    {running?<Button variant="secondary" onClick={()=>{stop.current=true;}}>Pause</Button>:<Button variant="secondary" busy={action.busy&&!running} onClick={check}>Check again</Button>}
   </div>
   {running&&<p className="h-muted" role="status">{running}</p>}
   {!!st?.problems.length&&<details><summary>{st.problems.length} files stayed in the database</summary><ul>{st.problems.map(p=><li key={p.documentId}>{p.caseId?'Order '+p.caseId+': ':''}{p.reason}</li>)}</ul></details>}
   {action.feedback}
  </div>
 </Panel>;
}
