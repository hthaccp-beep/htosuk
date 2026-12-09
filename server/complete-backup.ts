// Complete backup: every HTOS record, one page at a time, so no single response passes Vercel's size limit.
// Used by the owner's "Download complete backup" button and by the weekly Google Drive copy.
import {FieldPath,Timestamp,GeoPoint,DocumentReference,type Firestore} from 'firebase-admin/firestore';

/** Root collections never copied: mailbox passwords, rate limits and the backup's own progress. */
export const BACKUP_SKIPPED_COLLECTIONS=new Set(['_branch_email_settings','_email_send_limits','help_limits','_ocr_scan_limits','_backup_state']);
/** Sub-collections HTOS writes under other records (copied as collection groups, with full paths). */
export const BACKUP_SUBCOLLECTIONS=['revisions','parts','versions','history','preparations','sections','movements','waste','counts','chunks'] as const;
/** Field names that hold secrets; removed from every record, at any depth. */
const SECRET_KEY=/(^pass$|password|secret|token|private_?key|api_?key|credential)/i;

export type BackupArea={id:string;label:string};
export type BackupRecord={path:string;data:Record<string,unknown>};
export type BackupPage={records:BackupRecord[];cursor:string|null;nextLimit:number;bytes:number};

const LABELS:Record<string,string>={
 branches:'Branches',suppliers:'Suppliers',categories:'Categories',products:'Products',orders:'Orders',users:'Team profiles',roles:'Roles',settings:'Settings',
 price_history:'Price history',price_change_notices:'Price notices',_audit_logs:'Audit history',
 ks_records:'HACCP records',ks_record_photos:'HACCP photos',ks_checklists:'HACCP checklists',ks_process_plans:'HACCP cooking items and routines',ks_checklist_versions:'HACCP checklist versions',ks_equipment:'HACCP equipment',ks_actions:'HACCP actions',ks_reviews:'HACCP reviews',ks_cooling:'HACCP cooling',ks_documents:'HACCP documents',ks_document_files:'HACCP document files',ks_settings:'HACCP settings',ks_product_storage:'HACCP product storage',
 ks_manual:'HACCP manual',ks_manual_versions:'HACCP manual versions',ks_manual_reviews:'HACCP manual reviews',ks_manual_reads:'HACCP manual reads',ks_manual_branch:'HACCP manual branch pages',ks_manual_comments:'HACCP manual comments',
 _invoice_cases:'Invoice checks',_invoice_case_documents:'Invoice documents',menu_recipes:'Menu recipes',menu_product_specs:'Product spec sheets',menu_spec_reviews:'Spec reviews',menu_costing_changes:'Menu costing changes',stock_branches:'Stock',
};
export function areaLabel(id:string){
 const [kind,name]=id.split(':');
 const base=LABELS[name]||name.replace(/^_+/,'').replace(/_/g,' ').replace(/^./,c=>c.toUpperCase());
 return kind==='group'?`${base} (inside other records)`:base;
}

/** Every area to copy: root collections found in the database (so new ones are never missed), then known sub-collections. */
export async function listBackupAreas(db:Firestore):Promise<BackupArea[]>{
 const roots=(await db.listCollections()).map(c=>c.id).filter(id=>!BACKUP_SKIPPED_COLLECTIONS.has(id)).sort();
 return [...roots.map(n=>'root:'+n),...BACKUP_SUBCOLLECTIONS.map(n=>'group:'+n)].map(id=>({id,label:areaLabel(id)}));
}

export function validArea(area:unknown):area is string{
 if(typeof area!=='string')return false;
 const m=/^(root|group):([A-Za-z0-9_-]{1,80})$/.exec(area);
 if(!m)return false;
 return m[1]==='group'?(BACKUP_SUBCOLLECTIONS as readonly string[]).includes(m[2]):!BACKUP_SKIPPED_COLLECTIONS.has(m[2]);
}

/** Firestore values as plain JSON: timestamps, references and bytes are tagged so they can be put back later. */
export function toBackupJson(value:unknown):unknown{
 if(value===null||value===undefined)return value??null;
 if(value instanceof Timestamp)return {$ts:value.toDate().toISOString()};
 if(value instanceof DocumentReference)return {$ref:value.path};
 if(value instanceof GeoPoint)return {$geo:[value.latitude,value.longitude]};
 if(value instanceof Uint8Array)return {$bytes:Buffer.from(value).toString('base64')};
 if(value instanceof Date)return {$ts:value.toISOString()};
 if(Array.isArray(value))return value.map(toBackupJson);
 if(typeof value==='object'){
  const out:Record<string,unknown>={};
  for(const [k,v] of Object.entries(value as Record<string,unknown>)){if(SECRET_KEY.test(k))continue;out[k]=toBackupJson(v);}
  return out;
 }
 return value;
}

/** Reads one page of an area. Stops early at maxBytes (at least one record), so the next page starts where this one ended. */
export async function readBackupPage(db:Firestore,area:string,cursor:string|null,limit:number,maxBytes:number):Promise<BackupPage>{
 if(!validArea(area))throw new Error('Unknown backup area.');
 const [kind,name]=area.split(':');
 const size=Math.max(1,Math.min(300,Math.floor(limit)||100));
 let query=(kind==='group'?db.collectionGroup(name):db.collection(name)).orderBy(FieldPath.documentId()).limit(size);
 if(cursor)query=query.startAfter(kind==='group'?cursor:cursor.split('/').pop()!);
 const snap=await query.get();
 const records:BackupRecord[]=[];let bytes=0;
 for(const d of snap.docs){
  const record={path:d.ref.path,data:toBackupJson(d.data()) as Record<string,unknown>};
  const length=Buffer.byteLength(JSON.stringify(record));
  if(records.length&&bytes+length>maxBytes)break;
  records.push(record);bytes+=length;
 }
 const cut=records.length<snap.size;
 const more=cut||snap.size===size;
 return {records,cursor:more&&records.length?records.at(-1)!.path:null,nextLimit:cut?Math.max(1,records.length):Math.min(300,size*2),bytes};
}

export function backupFileName(date:Date){return `HTOS-complete-backup-${date.toISOString().slice(0,10)}.json`;}
