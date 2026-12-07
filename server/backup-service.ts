// Owner backup actions (workspace function): complete backup download pages, Google backup status,
// and the weekly Google Drive copy (settings, "Save to Drive now", and the Vercel cron step).
import type {Firestore} from 'firebase-admin/firestore';
import type {VercelRequest,VercelResponse} from '@vercel/node';
import {timingSafeEqual} from 'node:crypto';
import {listBackupAreas,readBackupPage,validArea} from './complete-backup.ts';
import {driveStatus,saveDriveFolder,driveBackupStep,weeklyCopyDue,DRIVE_STATE_DOC,type DriveRunState} from './drive-backup.ts';
import {DriveError,type DriveClient,type ServiceAccount} from './google-drive.ts';

export class BackupError extends Error{status:number;constructor(message:string,status=400){super(message);this.status=status;}}
export const BACKUP_ACTIONS=new Set(['backup-areas','backup-page','backup-google-status','backup-drive-status','backup-drive-folder','backup-drive-run']);
const PAGE_BYTES=3_000_000; // well under Vercel's 4.5 MB response limit
const STEP_MS=40_000;

export type BackupDeps={db:Firestore;uid:string;drive:()=>DriveClient;robot:()=>string;google:()=>Promise<GoogleBackupStatus>};
export type GoogleBackupStatus={checked:boolean;rewind?:boolean;daily?:string|null;weekly?:string|null;lastBackupAt?:string|null;error?:string};

async function requireOwner(db:Firestore,uid:string){
 const profile=(await db.collection('users').doc(uid).get()).data();
 if(profile?.active!==true||profile.role!=='CREATOR')throw new BackupError('Only the workspace owner can use backups.',403);
}

export async function backupAction(deps:BackupDeps,body:any){
 const {db,uid}=deps;
 await requireOwner(db,uid);
 switch(body?.action){
  case 'backup-areas':return {areas:await listBackupAreas(db),createdAt:new Date().toISOString()};
  case 'backup-page':{
   if(!validArea(body.area))throw new BackupError('Unknown backup area.');
   const cursor=body.cursor==null?null:String(body.cursor);
   if(cursor!==null&&(cursor.length>1500||!cursor.includes('/')))throw new BackupError('Invalid backup position.');
   return readBackupPage(db,body.area,cursor,Number(body.limit)||100,PAGE_BYTES);
  }
  case 'backup-google-status':return deps.google();
  case 'backup-drive-status':return {...await driveStatus(db),robot:safeRobot(deps)};
  case 'backup-drive-folder':return {...await saveDriveFolder(db,deps.drive(),body.folder,uid),robot:safeRobot(deps)};
  case 'backup-drive-run':{
   const state=(await db.doc(DRIVE_STATE_DOC).get()).data() as DriveRunState|undefined;
   // A step already running elsewhere (the cron) is left alone for 2 minutes.
   if(state?.status==='running'&&Date.now()-Date.parse(state.updatedAt)<120_000&&body.continue!==true)return {...await driveStatus(db),busy:true};
   const r=await driveBackupStep(db,deps.drive(),{start:body.continue!==true,budgetMs:STEP_MS});
   return {...await driveStatus(db),step:r.status};
  }
 }
 throw new BackupError('Unknown backup action.');
}
function safeRobot(deps:BackupDeps){try{return deps.robot();}catch{return '';}}

export function backupErrorStatus(e:unknown){return e instanceof BackupError||e instanceof DriveError?e.status:500;}

/** Daily Vercel cron (GET ?job=drive-backup): starts the weekly copy on Sunday, otherwise continues one in progress. */
export async function driveBackupCron(req:VercelRequest,res:VercelResponse,deps:{db:()=>Firestore;drive:()=>DriveClient;fetch?:typeof fetch;now?:()=>Date}){
 res.setHeader('Cache-Control','no-store');
 const secret=process.env.CRON_SECRET;
 const given=String(req.headers.authorization||'');
 const expected=`Bearer ${secret}`;
 if(!secret||given.length!==expected.length||!timingSafeEqual(Buffer.from(given),Buffer.from(expected)))return res.status(401).json({error:'Not allowed.'});
 const db=deps.db();
 const state=(await db.doc(DRIVE_STATE_DOC).get()).data() as DriveRunState|undefined;
 const start=weeklyCopyDue(state,(deps.now||(()=>new Date()))());
 if(state?.status!=='running'&&!start)return res.status(200).json({status:'idle'});
 let result;
 try{result=await driveBackupStep(db,deps.drive(),{start,budgetMs:STEP_MS});}
 catch(e){return res.status(200).json({status:'failed',error:e instanceof Error?e.message:'failed'});}
 // More to do: hand over to a fresh run of this job straight away, rather than waiting a day.
 if(result.status==='running'&&(result.state?.steps||0)<300){
  const host=String(req.headers['x-forwarded-host']||req.headers.host||'');
  if(/^[a-z0-9.-]+(:\d+)?$/i.test(host)){
   const ctl=new AbortController();const timer=setTimeout(()=>ctl.abort(),2500);
   try{await (deps.fetch||globalThis.fetch)(`https://${host}/api/admin/workspace?job=drive-backup`,{headers:{Authorization:expected},signal:ctl.signal});}catch{/* the next daily run carries on */}
   finally{clearTimeout(timer);}
  }
 }
 return res.status(200).json({status:result.status});
}

/** Reads Google's own backup settings for the database. Needs the robot to have Datastore view access; otherwise says it could not check. */
export async function googleBackupStatus(projectId:string,token:()=>Promise<string>,fetchFn:typeof fetch=globalThis.fetch):Promise<GoogleBackupStatus>{
 try{
  const auth={Authorization:'Bearer '+await token()};
  const base=`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}`;
  const [dbRes,schedRes,backupsRes]=await Promise.all([fetchFn(`${base}/databases/(default)`,{headers:auth}),fetchFn(`${base}/databases/(default)/backupSchedules`,{headers:auth}),fetchFn(`${base}/locations/-/backups`,{headers:auth})]);
  if(!dbRes.ok||!schedRes.ok||!backupsRes.ok)return {checked:false,error:'HTOS is not allowed to read Google backup settings. Check them in the Google Cloud console.'};
  const database:any=await dbRes.json(),schedules:any=await schedRes.json(),backups:any=await backupsRes.json();
  const list=(schedules.backupSchedules||[]) as any[];
  const daily=list.find(s=>s.dailyRecurrence),weekly=list.find(s=>s.weeklyRecurrence);
  const times=((backups.backups||[]) as any[]).filter(b=>String(b.database||'').endsWith('/databases/(default)')&&b.state==='READY').map(b=>String(b.snapshotTime||'')).sort();
  return {checked:true,rewind:database.pointInTimeRecoveryEnablement==='POINT_IN_TIME_RECOVERY_ENABLED',daily:daily?.retention||null,weekly:weekly?.retention||null,lastBackupAt:times.at(-1)||null};
 }catch{return {checked:false,error:'Google backup settings could not be checked just now.'};}
}

export function serviceRobot(account:ServiceAccount){return account.client_email;}
