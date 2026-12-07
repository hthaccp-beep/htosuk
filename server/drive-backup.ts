// Weekly complete backup copied to a Google Drive Shared drive folder.
// Work runs in short steps (each well inside the function time limit). Progress is saved after every file,
// so a step that is cut off simply carries on from the last saved file next time.
import type {Firestore} from 'firebase-admin/firestore';
import {listBackupAreas,readBackupPage,type BackupArea} from './complete-backup.ts';
import {driveFolderId,DriveError,type DriveClient} from './google-drive.ts';

export const DRIVE_CONFIG_DOC='settings/backup_drive';
export const DRIVE_STATE_DOC='_backup_state/drive';
export const KEEP_WEEKLY_COPIES=12;
const FILE_BYTES=4_000_000; // Drive's simple upload takes up to 5 MB per file
const RUN_PREFIX='HTOS backup ';

export type DriveRunState={
 status:'running'|'done'|'failed';runId:string;runFolderId:string;areas:BackupArea[];areaIndex:number;cursor:string|null;limit:number;part:number;
 files:number;records:number;bytes:number;startedAt:string;updatedAt:string;finishedAt?:string;error?:string;steps:number;lastSuccessAt?:string;lastSuccessFiles?:number;
};
export type DriveStatus={configured:boolean;folderId?:string;folderName?:string;run?:Omit<DriveRunState,'areas'|'cursor'|'runFolderId'>&{area?:string;areaCount:number}};

export function londonDate(now:Date){return new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);}
export function londonWeekday(now:Date){return new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',weekday:'short'}).format(now);}

export async function driveStatus(db:Firestore):Promise<DriveStatus>{
 const [config,state]=await Promise.all([db.doc(DRIVE_CONFIG_DOC).get(),db.doc(DRIVE_STATE_DOC).get()]);
 const c=config.data(),s=state.data() as DriveRunState|undefined;
 const out:DriveStatus={configured:!!c?.folderId,...(c?.folderId?{folderId:c.folderId,folderName:c.folderName}:{})};
 if(s){const {areas,cursor,runFolderId,...rest}=s;out.run={...rest,areaCount:areas?.length||0,...(s.status==='running'&&areas?.[s.areaIndex]?{area:areas[s.areaIndex].label}:{})};}
 return out;
}

export async function saveDriveFolder(db:Firestore,drive:DriveClient,input:unknown,uid:string){
 const folderId=driveFolderId(input);
 if(!folderId)throw new DriveError('Paste the link of a folder inside your Shared drive.');
 const {name}=await drive.check(folderId);
 await db.doc(DRIVE_CONFIG_DOC).set({folderId,folderName:name,setBy:uid,setAt:new Date().toISOString()});
 return {folderId,folderName:name};
}

/** True when the weekly copy should start: Sunday (London) and no copy has finished in the last 5 days. */
export function weeklyCopyDue(state:DriveRunState|undefined,now:Date){
 if(state?.status==='running')return false;
 if(londonWeekday(now)!=='Sun')return false;
 const last=state?.lastSuccessAt?Date.parse(state.lastSuccessAt):0;
 return now.getTime()-last>5*24*3600_000;
}

/**
 * Runs one step of the copy. start=true begins a new copy when none is running.
 * Returns the run's state after the step; status 'running' means another step is needed.
 */
export async function driveBackupStep(db:Firestore,drive:DriveClient,opts:{start:boolean;budgetMs:number;now?:()=>number}):Promise<{status:'not-configured'|'idle'|DriveRunState['status'];state?:DriveRunState}>{
 const now=opts.now||Date.now,began=now();
 const config=(await db.doc(DRIVE_CONFIG_DOC).get()).data();
 if(!config?.folderId)return {status:'not-configured'};
 const stateRef=db.doc(DRIVE_STATE_DOC);
 let state=(await stateRef.get()).data() as DriveRunState|undefined;
 const save=async()=>{state!.updatedAt=new Date(now()).toISOString();await stateRef.set(state!);};
 if(state?.status!=='running'){
  if(!opts.start)return {status:'idle',state};
  const day=londonDate(new Date(now()));
  const runFolderId=await drive.createFolder(RUN_PREFIX+day,config.folderId);
  state={status:'running',runId:day+'-'+Math.random().toString(36).slice(2,8),runFolderId,areas:await listBackupAreas(db),areaIndex:0,cursor:null,limit:100,part:0,files:0,records:0,bytes:0,
   startedAt:new Date(now()).toISOString(),updatedAt:new Date(now()).toISOString(),steps:0,...(state?.lastSuccessAt?{lastSuccessAt:state.lastSuccessAt,lastSuccessFiles:state.lastSuccessFiles}:{})};
  await save();
 }
 const s=state!;s.steps++;
 try{
  while(now()-began<opts.budgetMs){
   const area=s.areas[s.areaIndex];
   if(!area){
    s.status='done';s.finishedAt=new Date(now()).toISOString();s.lastSuccessAt=s.finishedAt;s.lastSuccessFiles=s.files;delete s.error;
    await save();
    await pruneOldCopies(drive,config.folderId).catch(()=>{/* pruning is best effort */});
    return {status:'done',state:s};
   }
   const page=await readBackupPage(db,area.id,s.cursor,s.limit,FILE_BYTES);
   if(page.records.length){
    s.part++;
    const content=JSON.stringify({type:'htos-complete-backup',version:2,area:area.id,label:area.label,part:s.part,runId:s.runId,createdAt:s.startedAt,records:page.records});
    await drive.uploadJson(`${area.label} - part ${String(s.part).padStart(3,'0')}.json`,s.runFolderId,content);
    s.files++;s.records+=page.records.length;s.bytes+=Buffer.byteLength(content);
   }
   s.limit=page.nextLimit;
   if(page.cursor)s.cursor=page.cursor;else{s.areaIndex++;s.cursor=null;s.part=0;s.limit=100;}
   await save();
  }
  return {status:'running',state:s};
 }catch(e){
  s.status='failed';s.error=e instanceof Error?e.message.slice(0,300):'The copy stopped.';s.finishedAt=new Date(now()).toISOString();
  await save();
  return {status:'failed',state:s};
 }
}

/** Keeps the newest weekly copies; older "HTOS backup YYYY-MM-DD" folders go to the Drive bin. */
export async function pruneOldCopies(drive:DriveClient,folderId:string,keep=KEEP_WEEKLY_COPIES){
 const runs=(await drive.listFolders(folderId)).filter(f=>f.name.startsWith(RUN_PREFIX)).sort((a,b)=>b.name.localeCompare(a.name));
 for(const old of runs.slice(keep))await drive.trash(old.id);
 return runs.slice(keep).length;
}
