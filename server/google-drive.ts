// Minimal Google Drive client for the weekly backup copy. Signs in as the HTOS service account
// (FIREBASE_SERVICE_ACCOUNT_KEY) with a Drive scope; works with Shared drives (supportsAllDrives).
import {createSign} from 'node:crypto';

export type ServiceAccount={client_email:string;private_key:string};
export type DriveFile={id:string;name:string;createdTime?:string};
export interface DriveClient{
 createFolder(name:string,parentId:string):Promise<string>;
 uploadJson(name:string,parentId:string,content:string):Promise<string>;
 listFolders(parentId:string):Promise<DriveFile[]>;
 trash(id:string):Promise<void>;
 check(folderId:string):Promise<{name:string}>;
}
export class DriveError extends Error{status:number;constructor(message:string,status=400){super(message);this.status=status;}}

const API='https://www.googleapis.com/drive/v3';
const FOLDER='application/vnd.google-apps.folder';

export function driveFolderId(input:unknown):string|null{
 if(typeof input!=='string')return null;
 const text=input.trim();
 const m=/\/folders\/([A-Za-z0-9_-]{10,200})/.exec(text)||/[?&]id=([A-Za-z0-9_-]{10,200})/.exec(text)||/^([A-Za-z0-9_-]{10,200})$/.exec(text);
 return m?m[1]:null;
}

function b64url(value:string|Buffer){return Buffer.from(value).toString('base64').replace(/=+$/,'').replace(/\+/g,'-').replace(/\//g,'_');}

export function driveClient(account:ServiceAccount,fetchFn:typeof fetch=globalThis.fetch):DriveClient{
 let token:{value:string;expires:number}|null=null;
 const accessToken=async()=>{
  if(token&&token.expires>Date.now()+60_000)return token.value;
  const now=Math.floor(Date.now()/1000);
  const claims={iss:account.client_email,scope:'https://www.googleapis.com/auth/drive',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+3600};
  const unsigned=b64url(JSON.stringify({alg:'RS256',typ:'JWT'}))+'.'+b64url(JSON.stringify(claims));
  const signature=b64url(createSign('RSA-SHA256').update(unsigned).sign(account.private_key));
  const r=await fetchFn('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:unsigned+'.'+signature}).toString()});
  const body:any=await r.json().catch(()=>({}));
  if(!r.ok||!body.access_token)throw new DriveError('HTOS could not sign in to Google Drive.',502);
  token={value:body.access_token,expires:Date.now()+Number(body.expires_in||3600)*1000};
  return token.value;
 };
 const call=async(url:string,init:RequestInit={})=>{
  const r=await fetchFn(url,{...init,headers:{...(init.headers||{}),Authorization:'Bearer '+await accessToken()}});
  const body:any=await r.json().catch(()=>({}));
  if(!r.ok){
   const reason=String(body?.error?.errors?.[0]?.reason||body?.error?.status||'');
   if(r.status===404)throw new DriveError('HTOS cannot see this Drive folder. Add the HTOS robot address to the Shared drive as a Content manager.',400);
   if(r.status===403&&/accessNotConfigured|SERVICE_DISABLED/i.test(reason+JSON.stringify(body)))throw new DriveError('The Google Drive API is switched off for this project. Switch it on in the Google Cloud console, then try again.',400);
   if(r.status===403&&/storageQuotaExceeded/i.test(reason+JSON.stringify(body)))throw new DriveError('This folder is in a personal My Drive. Use a folder inside a Shared drive.',400);
   if(r.status===403)throw new DriveError('HTOS is not allowed to write to this Drive folder. Give the HTOS robot Content manager access.',400);
   throw new DriveError('Google Drive did not accept the backup ('+r.status+').',502);
  }
  return body;
 };
 return {
  async createFolder(name,parentId){return (await call(`${API}/files?supportsAllDrives=true&fields=id`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,mimeType:FOLDER,parents:[parentId]})})).id;},
  async uploadJson(name,parentId,content){
   const boundary='htos'+Math.random().toString(36).slice(2);
   const body=`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({name,parents:[parentId],mimeType:'application/json'})}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${content}\r\n--${boundary}--`;
   return (await call('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id',{method:'POST',headers:{'Content-Type':`multipart/related; boundary=${boundary}`},body})).id;
  },
  async listFolders(parentId){
   const q=encodeURIComponent(`'${parentId}' in parents and mimeType='${FOLDER}' and trashed=false`);
   const out:DriveFile[]=[];let page='';
   for(let i=0;i<20;i++){
    const r=await call(`${API}/files?q=${q}&supportsAllDrives=true&includeItemsFromAllDrives=true&pageSize=100&fields=nextPageToken,files(id,name,createdTime)${page?'&pageToken='+encodeURIComponent(page):''}`);
    out.push(...(r.files||[]));if(!r.nextPageToken)break;page=r.nextPageToken;
   }
   return out;
  },
  async trash(id){await call(`${API}/files/${encodeURIComponent(id)}?supportsAllDrives=true`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({trashed:true})});},
  async check(folderId){const r=await call(`${API}/files/${encodeURIComponent(folderId)}?supportsAllDrives=true&fields=id,name,mimeType,driveId`);if(r.mimeType!==FOLDER)throw new DriveError('That link is not a Drive folder.');if(!r.driveId)throw new DriveError('This folder is in a personal My Drive. Use a folder inside a Shared drive.');return {name:r.name};},
 };
}
