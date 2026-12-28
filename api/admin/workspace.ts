import {invoiceCaseAction} from '../../server/invoice-case-service.ts';
import {resolveBudgetConfig} from '../../server/invoice-reading-budget.ts';
import {invoiceEmailAction} from '../../server/invoice-case-email.ts';
import {configuredInvoiceReader} from '../../server/invoice-reader-connection.ts';
import {invoiceAiTrialAction} from '../../server/invoice-ai-trial.ts';
import {invoiceFileMoveAction} from '../../server/invoice-file-move.ts';
import {invoiceCheckResetAction} from '../../server/invoice-check-reset.ts';
import {identifyInvoicePhoto,configuredIdentifyReader} from '../../server/invoice-identify.ts';
import {InvoiceCaseError} from '../../server/invoice-case-validation.ts';
import {removePriceRecords} from '../../server/price-record-removal-service.ts';
import {PriceOperationError} from '../../server/price-change-service.ts';
import {serviceReadiness} from '../../server/service-readiness.ts';
import {secureRead} from '../../server/secure-read-service.ts';
import {overviewDashboard} from '../../server/overview-service.ts';
import {OrderAuthorizationError} from '../../server/order-authorization.ts';
import nodemailer from 'nodemailer';
import {helpAction} from '../../server/help-service.ts';
import {HelpError} from '../../server/help-validation.ts';
import {menuAction} from '../../server/menu-service.ts';
import {MenuError} from '../../server/menu-validation.ts';
import {kitchenAction,KitchenError} from '../../server/kitchen-safety-service.ts';
import {kitchenRemindersCron} from '../../server/kitchen-reminders-cron.ts';
import {kitchenAlertsCron} from '../../server/kitchen-alerts-cron.ts';
import {squareAction,squareCallback,SquareError} from '../../server/square-service.ts';
import {groupReportAction,GroupReportError} from '../../server/group-report-service.ts';
import {groupWeekEmailCron} from '../../server/group-report-cron.ts';
import {stockAction,StockError} from '../../server/stock-service.ts';
import {reserveEmailSend} from '../../server/email-rate-limit.ts';
import {saveDeliveryCheck} from '../../server/delivery-check-service.ts';
import {supplierCaseAction} from '../../server/supplier-case-service.ts';
import {databaseErrorMessage,isDatabaseQuotaError} from '../../shared/database-errors.ts';
import {orderEmailRouting,branchSmtpConfig} from '../../server/email-service.ts';
import {branchTestEmail,testEmailFailure} from '../../server/branch-email-test.ts';
import {getBranchEmailAccount,getOfficeCopy,getEmailCopies,normalizeBranchEmailCc,BRANCH_EMAIL_COLLECTION,assertBranchEmailId} from './branch-email.ts';
import {OFFICE_COPY_DOC,parseOfficeCopy,parseAccountsEmail,accountsReadyRows} from '../../shared/office-copy.ts';
import {checkUserActionPermission} from '../../server/order-authorization.ts';
import {hasBranchScope,hasSupplierScope} from '../../shared/order-scope.ts';
import {externalServiceEnabled} from '../../server/htos-runtime.ts';
import {saveOrderEntry} from '../../server/order-entry-service.ts';
import {saveFulfillment} from '../../server/fulfillment-workflow-service.ts';
import type {VercelRequest,VercelResponse} from '@vercel/node';
import {getAdmin} from '../firebase-admin.ts';
import {authorizeWorkspaceAction,safeBackupRecord} from '../../server/workspace-admin-service.ts';
import {restoreFingerprint,validateRestoreRecord} from '../../server/configuration-restore-service.ts';
import {recordAdminEvent} from '../../server/admin-audit.ts';
import {saveProductWorkbench,removeSelectedProducts} from '../../server/product-workbench-service.ts';
import {saveInvoiceReview} from '../../server/invoice-workflow-service.ts';
import {supplierCatalogImport} from '../../server/supplier-catalog-service.ts';
import {catalogueErrorPayload} from '../../shared/catalogue-errors.ts';
import {databaseUsageAction,DatabaseUsageError} from '../../server/database-usage-service.ts';
import {metered,currentReads} from '../../server/read-meter.ts';
import {addReadCounts,validCounts,ReadLogError,readTodayLog} from '../../server/read-log-service.ts';
import {backupAction,backupErrorStatus,driveBackupCron,googleBackupStatus} from '../../server/backup-service.ts';
import {driveClient} from '../../server/google-drive.ts';
import {parseServiceAccount,readServerConfig} from '../../server/htos-runtime.ts';
import {refuseOutdatedClient} from '../../server/client-version.ts';
import {saveUserLanguage,UserLanguageError} from '../../server/user-language-service.ts';

// Every request is metered: the response carries X-HTOS-Reads (documents this request read), which the
// device adds to HTOS's own read log. Cron jobs log their reads directly.
export default async function handler(req:VercelRequest,res:VercelResponse){
 const json=res.json.bind(res);
 (res as any).json=(body:any)=>{try{res.setHeader('X-HTOS-Reads',String(currentReads()));res.setHeader('Access-Control-Expose-Headers','X-HTOS-Reads');}catch{/* headers already sent */}return json(body);};
 const {reads}=await metered(()=>handle(req,res));
 const job=req.method==='GET'?String(req.query?.job||''):'';
 if(job&&reads>0){try{await addReadCounts(getAdmin().db,{['cron.'+job.replace(/[^a-z0-9-]/g,'').slice(0,28)]:reads});}catch{/* the log must never break a job */}}
}
async function handle(req:VercelRequest,res:VercelResponse){
 res.setHeader('Cache-Control','no-store');
 if(req.method==='GET'&&req.query?.job==='kitchen-reminders')return kitchenRemindersCron(req,res);
 if(req.method==='GET'&&req.query?.job==='kitchen-alerts')return kitchenAlertsCron(req,res);
 if(req.method==='GET'&&req.query?.job==='group-week-email')return groupWeekEmailCron(req,res);
 if(req.method==='GET'&&req.query?.job==='drive-backup')return driveBackupCron(req,res,{db:()=>getAdmin().db,drive:robotDrive});
 if(req.method==='GET'&&req.query?.job==='square-callback'){
  try{const {db}=getAdmin();const r=await squareCallback(db,req.query as Record<string,unknown>,process.env);res.statusCode=302;res.setHeader('Location',r.redirect);return res.end();}
  catch{res.statusCode=302;res.setHeader('Location','/settings');return res.end();}
 }
 if(req.method!=='POST')return res.status(405).json({error:'POST required.'});
 if(refuseOutdatedClient(req,res))return;
 const token=req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
 if(!token)return res.status(401).json({error:'Please sign in.'});
 try{
  const {auth,db}=getAdmin();let uid:string;
  try{uid=(await auth.verifyIdToken(token,true)).uid;}catch{return res.status(401).json({error:'Please sign in again.'});}
  const action=req.body?.action;
  if(action==='read-log'){
   try{return res.status(200).json(await addReadCounts(db,validCounts(req.body?.counts)));}
   catch(e){return res.status(e instanceof ReadLogError?400:503).json({error:e instanceof ReadLogError?e.message:'The read log could not be saved.'});}
  }
  if(typeof action==='string'&&action.startsWith('backup-')){
   try{
    const {app}=getAdmin();const credential=(app.options as any).credential;
    return res.status(200).json(await backupAction({db,uid,drive:robotDrive,robot:()=>robotAccount().client_email,google:()=>googleBackupStatus(String(app.options.projectId||''),async()=>{if(!credential)throw new Error('unavailable');return (await credential.getAccessToken()).access_token;})},req.body));
   }catch(e){return res.status(isDatabaseQuotaError(e)?503:backupErrorStatus(e)).json({error:databaseErrorMessage(e,backupErrorStatus(e)!==500?(e as Error).message:'The backup could not be completed. Please try again.')});}
  }
  if(action==='database-usage'){
   try{
    const {app}=getAdmin();const credential=(app.options as any).credential;
    return res.status(200).json(await databaseUsageAction(db,uid,{projectId:String(app.options.projectId||''),fetch:globalThis.fetch,log:()=>readTodayLog(db),token:async()=>{if(!credential)throw new DatabaseUsageError('unavailable',503);return (await credential.getAccessToken()).access_token;}}));
   }catch(e){return res.status(e instanceof DatabaseUsageError?e.status:isDatabaseQuotaError(e)?503:500).json({error:e instanceof DatabaseUsageError?e.message:databaseErrorMessage(e,'Database use could not be checked.')});}
  }
  if(typeof action==='string'&&action.startsWith('invoice-case-')){
   try{
    if(action.startsWith('invoice-case-email-'))return res.status(200).json(await invoiceEmailAction({db,account:getBranchEmailAccount,env:process.env,reserveSend:uid=>reserveEmailSend(db,uid),deliver:async(mail,config)=>{const transport=nodemailer.createTransport(config);try{const result=await transport.sendMail(mail);return {accepted:(result.accepted||[]).map(String),rejected:(result.rejected||[]).map(String)};}finally{transport.close();}}},uid,req.body));
    if(action.startsWith('invoice-case-ai-trial-'))return res.status(200).json(await invoiceAiTrialAction(db,uid,req.body));
    if(action==='invoice-case-files-status'||action==='invoice-case-files-move')return res.status(200).json(await invoiceFileMoveAction(db,uid,req.body));
    if(action.startsWith('invoice-case-reset-'))return res.status(200).json(await invoiceCheckResetAction(db,uid,req.body));
    if(action==='invoice-case-identify')return res.status(200).json(await identifyInvoicePhoto(db,uid,req.body,configuredIdentifyReader(process.env,globalThis.fetch)));
    if(action==='invoice-case-read')throw new InvoiceCaseError('Use the invoice reading endpoint.',400);
    const reader=['invoice-case-reading-status','invoice-case-reading-retry'].includes(action)?configuredInvoiceReader(db,process.env,globalThis.fetch):undefined;
    return res.status(200).json(await invoiceCaseAction(db,uid,req.body,process.env.HTOS_ENABLE_INVOICE_CASES==='true',reader,action.startsWith('invoice-case-ai-allowance')?await resolveBudgetConfig(db,process.env):undefined));
   }
   catch(e){return res.status(e instanceof InvoiceCaseError?e.status:503).json({error:e instanceof InvoiceCaseError?e.message:databaseErrorMessage(e,'Invoice workflow unavailable. Your edits remain on screen; no automatic retry has been made.')});}
  }
  if(action==='price-record-delete'){
   try{return res.status(200).json(await removePriceRecords(db,uid,req.body));}
   catch(e){return res.status(e instanceof PriceOperationError?e.status:503).json({error:e instanceof PriceOperationError?e.message:'Deletion could not be completed. Retry the same selection.'});}
  }
  if(action==='set-language'){
   try{return res.status(200).json(await saveUserLanguage(db as any,uid,req.body));}
   catch(e){return res.status(e instanceof UserLanguageError?e.status:503).json({error:e instanceof UserLanguageError?e.message:databaseErrorMessage(e,'Your language could not be saved. It still applies on this device.')});}
  }
  if(action==='overview-dashboard'){
   try{return res.status(200).json(await overviewDashboard(db,uid));}
   catch(e){return res.status(e instanceof OrderAuthorizationError?e.status:503).json({error:e instanceof OrderAuthorizationError?e.message:databaseErrorMessage(e,'The Overview could not be loaded. Please retry.')});}
  }
  if(action==='data-read'){
   try{return res.status(200).json(await secureRead(db,uid,req.body));}
   catch(e){return res.status(e instanceof OrderAuthorizationError?e.status:503).json({error:e instanceof OrderAuthorizationError?e.message:databaseErrorMessage(e,'Records could not be loaded. Please retry.')});}
  }
  if(['case-preview','case-send','case-credit','case-resolve','case-reconcile'].includes(action)){
   const [profile,permissions]=await Promise.all([db.collection('users').doc(uid).get(),db.collection('settings').doc('role_permissions').get()]);
   if(!profile.exists||!checkUserActionPermission({...profile.data(),id:uid} as any,'view_prices',permissions.data()?.map))return res.status(403).json({error:'Price access is required for this review.'});
  }
  if(typeof action==='string'&&action.startsWith('help-')){
   try{return res.status(200).json(await helpAction(db,uid,req.body));}
   catch(e){return res.status(isDatabaseQuotaError(e)?503:e instanceof HelpError?e.status:500).json({error:databaseErrorMessage(e,e instanceof HelpError?e.message:'Help could not complete this request. Your draft is still available. Please retry.')});}
  }
  if(typeof action==='string'&&action.startsWith('menu-')){
   try{return res.status(200).json(await menuAction(db,uid,req.body));}
   catch(e){return res.status(isDatabaseQuotaError(e)?503:e instanceof MenuError?e.status:500).json({error:databaseErrorMessage(e,e instanceof MenuError?e.message:'Unable to complete this recipe action. Your edits are still available; please retry.')});}
  }
  if(typeof action==='string'&&action.startsWith('group-week')){
   try{return res.status(200).json(await groupReportAction(db,uid,req.body));}
   catch(e){return res.status(isDatabaseQuotaError(e)?503:e instanceof GroupReportError?e.status:500).json({error:databaseErrorMessage(e,e instanceof GroupReportError?e.message:'The weekly report could not be loaded. Please retry.')});}
  }
  if(typeof action==='string'&&action.startsWith('square-')){
   try{return res.status(200).json(await squareAction(db,uid,req.body,process.env));}
   catch(e){return res.status(isDatabaseQuotaError(e)?503:e instanceof SquareError?e.status:500).json({error:databaseErrorMessage(e,e instanceof SquareError?e.message:'Square could not be reached. Nothing was changed; please retry.')});}
  }
  if(typeof action==='string'&&action.startsWith('ks-')){
   try{return res.status(200).json(await kitchenAction(db,uid,req.body));}
   catch(e){return res.status(isDatabaseQuotaError(e)?503:e instanceof KitchenError?e.status:500).json({error:databaseErrorMessage(e,e instanceof KitchenError?e.message:'HACCP could not save or load this. Your entries are still on screen; please retry.')});}
  }
  if(typeof action==='string'&&action.startsWith('stock-')){
   try{return res.status(200).json(await stockAction(db,uid,req.body));}
   catch(e){return res.status(isDatabaseQuotaError(e)?503:e instanceof StockError?e.status:500).json({error:databaseErrorMessage(e,e instanceof StockError?e.message:'Stock & Waste could not save or load this. Your entries are still on screen; please retry.')});}
  }
  if(action==='catalog-preview'||action==='catalog-commit'){
   try{return res.status(200).json(await supplierCatalogImport(db,uid,req.body));}
   catch(e){return res.status(isDatabaseQuotaError(e)?503:400).json({error:databaseErrorMessage(e,(e as Error).message),...catalogueErrorPayload(e),...(isDatabaseQuotaError(e)?{code:'DATABASE_QUOTA_EXCEEDED'}:{})});}
  }
  if(action==='delivery-check'||['case-preview','case-send','case-credit','case-resolve','case-reconcile'].includes(action)){
   try{return res.status(200).json(action==='delivery-check'?await saveDeliveryCheck(db,uid,req.body):await supplierCaseAction({db,account:getBranchEmailAccount,env:process.env,reserveSend:uid=>reserveEmailSend(db,uid),deliver:async(mail,config)=>{const transport=nodemailer.createTransport(config);try{const result=await transport.sendMail(mail);return {accepted:(result.accepted||[]).map(String),rejected:(result.rejected||[]).map(String)};}finally{transport.close();}}},uid,req.body));}
   catch(e){return res.status(isDatabaseQuotaError(e)?503:400).json({error:databaseErrorMessage(e,(e as Error).message)});}
  }
  // These services authorize against fresh user/role records inside their transaction.
  if(action==='order-save'){
   try{return res.status(200).json(await saveOrderEntry(db,uid,req.body));}
   catch(e){return res.status(isDatabaseQuotaError(e)?503:400).json({error:databaseErrorMessage(e,(e as Error).message),...(isDatabaseQuotaError(e)?{code:'DATABASE_QUOTA_EXCEEDED'}:{})});}
  }
  if(action==='fulfillment'){
   try{return res.status(200).json(await saveFulfillment(db,uid,req.body));}
   catch(e){return res.status(isDatabaseQuotaError(e)?503:400).json({error:databaseErrorMessage(e,(e as Error).message),...(isDatabaseQuotaError(e)?{code:'DATABASE_QUOTA_EXCEEDED'}:{})});}
  }
  if(action==='invoice-review'){
   try{return res.status(200).json(await saveInvoiceReview(db,uid,req.body));}
   catch(e){return res.status(isDatabaseQuotaError(e)?503:400).json({error:databaseErrorMessage(e,(e as Error).message),...(isDatabaseQuotaError(e)?{code:'DATABASE_QUOTA_EXCEEDED'}:{})});}
  }
  if(action==='product-bulk'||action==='product-remove'){
   try{return res.status(200).json(await (action==='product-remove'?removeSelectedProducts:saveProductWorkbench)(db,uid,req.body));}
   catch(e){return res.status(isDatabaseQuotaError(e)?503:400).json({error:databaseErrorMessage(e,(e as Error).message),...(isDatabaseQuotaError(e)?{code:'DATABASE_QUOTA_EXCEEDED'}:{})});}
  }
  const user=(await db.collection('users').doc(uid).get()).data();
  const roles=(await db.collection('settings').doc('role_permissions').get()).data()?.map||{};

  if(action==='order-email-preview'){
   const {branchId,supplierId}=req.body;
   if(![branchId,supplierId].every(v=>typeof v==='string'&&/^[\w-]{1,128}$/.test(v)))return res.status(400).json({error:'Invalid branch or supplier.'});
   if(!checkUserActionPermission(user as any,'submit_orders',roles)||!hasBranchScope(user as any,branchId)||!hasSupplierScope(user as any,supplierId))return res.status(403).json({error:'You cannot send orders for this branch or supplier.'});
   try{
    const [branch,supplier]=await Promise.all([db.collection('branches').doc(branchId).get(),db.collection('suppliers').doc(supplierId).get()]);
    if(branch.data()?.active!==true||supplier.data()?.active!==true)throw new Error('Choose an active branch and supplier.');
    const route=orderEmailRouting(branch.data()!,supplier.data()!,await getBranchEmailAccount(branchId),process.env);
    return res.status(200).json({...route,ready:externalServiceEnabled('EMAIL'),...(!externalServiceEnabled('EMAIL')?{error:'Email sending is disabled. Ask the workspace owner to enable it before confirming this order.'}:{})});
   }catch(e){return res.status(isDatabaseQuotaError(e)?503:400).json({error:databaseErrorMessage(e,(e as Error).message),...(isDatabaseQuotaError(e)?{code:'DATABASE_QUOTA_EXCEEDED'}:{})});}
  }
  if(action==='office-copy-save'){
   // The address copied on every supplier email: only the workspace owner may change it.
   if(user?.active!==true||user.role!=='CREATOR')return res.status(403).json({error:'Only the workspace owner can change the office copy address.'});
   let officeCopy:string;
   try{officeCopy=parseOfficeCopy(req.body.officeCopy);}catch(e){return res.status(400).json({error:(e as Error).message});}
   try{
    await db.collection('settings').doc(OFFICE_COPY_DOC).set({officeCopy,updatedAt:new Date().toISOString(),updatedBy:uid},{merge:true});
    try{await recordAdminEvent(req,'SYSTEM',OFFICE_COPY_DOC,'OFFICE_COPY_CHANGE');}catch{/* The address is saved; a missing audit line must not undo it. */}
    return res.status(200).json({officeCopy});
   }catch(e){return res.status(503).json({error:databaseErrorMessage(e,'The office copy address could not be saved. Please try again.'),...(isDatabaseQuotaError(e)?{code:'DATABASE_QUOTA_EXCEEDED'}:{})});}
  }
  if(action==='branch-email-test'){
   // "Send test email" in a branch's Email settings: one email from the branch mailbox to itself, nothing to a supplier.
   if(user?.active!==true||!['CREATOR','GM'].includes(user.role))return res.status(403).json({error:'Only the owner or GM can send a test email.'});
   let branchId:string;
   try{branchId=assertBranchEmailId(req.body.branchId);}catch(e){return res.status(400).json({error:(e as Error).message});}
   if(!externalServiceEnabled('EMAIL'))return res.status(400).json({error:'Email sending is switched off for the whole app, so no test can be sent. See Settings › System › Service status.'});
   try{
    const branch=(await db.collection('branches').doc(branchId).get()).data();
    if(!branch)return res.status(404).json({error:'Branch not found.'});
    const {config,from}=branchSmtpConfig(process.env as any,await getBranchEmailAccount(branchId) as any,branch);
    if(!await reserveEmailSend(db,uid))return res.status(429).json({error:'Too many emails were sent in the last minute. Wait a minute and try again.'});
    const transport=nodemailer.createTransport(config as any);
    try{await transport.sendMail(branchTestEmail(String(branch.name||''),from,new Date()));}
    catch(e){return res.status(400).json({error:testEmailFailure(e)});}
    finally{transport.close();}
    return res.status(200).json({sentTo:from});
   }catch(e){return res.status(isDatabaseQuotaError(e)?503:400).json({error:databaseErrorMessage(e,(e as Error).message)});}
  }
  if(action==='accounts-setup'||action==='accounts-email-save'||action==='accounts-branch-save'){
   // Settings › Accounts: the Accounts email copied on claim emails, and a ready check for each branch.
   const owner=user?.active===true&&['CREATOR','GM'].includes(user.role);
   if(!owner&&!(user?.active===true&&checkUserActionPermission({...user,id:uid} as any,'admin_access',roles)&&checkUserActionPermission({...user,id:uid} as any,'manage_price_monitoring',roles)))return res.status(403).json({error:'Accounts settings are not available to your account.'});
   try{
    if(action!=='accounts-setup'&&!owner)return res.status(403).json({error:'Only the owner or GM can change the Accounts email.'});
    if(action==='accounts-email-save'){
     let accountsEmail:string[];
     try{accountsEmail=parseAccountsEmail(req.body.accountsEmail);}catch(e){return res.status(400).json({error:(e as Error).message});}
     await db.collection('settings').doc(OFFICE_COPY_DOC).set({accountsEmail,accountsUpdatedAt:new Date().toISOString(),accountsUpdatedBy:uid},{merge:true});
     try{await recordAdminEvent(req,'SYSTEM',OFFICE_COPY_DOC,'ACCOUNTS_EMAIL_CHANGE');}catch{/* Saved; a missing audit line must not undo it. */}
    }
    if(action==='accounts-branch-save'){
     let branchId:string,own:string[];
     try{branchId=assertBranchEmailId(req.body.branchId);own=normalizeBranchEmailCc(typeof req.body.accountsCc==='string'?req.body.accountsCc:null);}catch(e){return res.status(400).json({error:(e as Error).message});}
     const ref=db.collection(BRANCH_EMAIL_COLLECTION).doc(branchId);
     if(!(await ref.get()).exists)return res.status(400).json({error:'Set up this branch’s mailbox first (Settings › Branches › Email settings). The group Accounts email is used until then.'});
     await ref.update({accountsCc:own,updatedBy:uid,updatedAt:new Date().toISOString()});
     try{await recordAdminEvent(req,'BRANCH',branchId,'ACCOUNTS_EMAIL_CHANGE');}catch{/* Saved; a missing audit line must not undo it. */}
    }
    const [copies,branches,mailboxes]=await Promise.all([getEmailCopies(),db.collection('branches').get(),db.collection(BRANCH_EMAIL_COLLECTION).select('user','accountsCc').get()]);
    const boxes=Object.fromEntries(mailboxes.docs.map(d=>[d.id,d.data()]));
    return res.status(200).json({accountsEmail:copies.accountsEmail,canEdit:owner,emailOn:externalServiceEnabled('EMAIL'),branches:accountsReadyRows(branches.docs.map(d=>({...d.data(),id:d.id})),boxes,copies.accountsEmail)});
   }catch(e){return res.status(503).json({error:databaseErrorMessage(e,'Accounts settings could not be loaded or saved. Please try again.'),...(isDatabaseQuotaError(e)?{code:'DATABASE_QUOTA_EXCEEDED'}:{})});}
  }
  if(action==='restore-preview'||action==='restore-commit'){
   if(user?.active!==true||user.role!=='CREATOR')return res.status(403).json({error:'Only the workspace owner can restore configuration.'});
   const {collection,records,expected}=req.body;
   if(!Array.isArray(records)||!records.length||records.length>100)return res.status(400).json({error:'Restore up to 100 records per batch.'});
   let validated:any[];
   try{validated=records.map(r=>validateRestoreRecord(collection,r));}catch(e){return res.status(isDatabaseQuotaError(e)?503:400).json({error:databaseErrorMessage(e,(e as Error).message),...(isDatabaseQuotaError(e)?{code:'DATABASE_QUOTA_EXCEEDED'}:{})});}
   if(new Set(validated.map(r=>r.id)).size!==validated.length)return res.status(400).json({error:'Duplicate record IDs.'});
   let result:{expected:string[];create:number;update:number};
   try{
    result=await db.runTransaction(async tx=>{
     const profile=(await tx.get(db.collection('users').doc(uid))).data();if(profile?.active!==true||profile.role!=='CREATOR')throw new OrderAuthorizationError(403,'Owner access changed.');
     const docs=await Promise.all(validated.map(r=>tx.get(db.collection(collection).doc(r.id))));
     const versions=docs.map(d=>restoreFingerprint(d.exists?d.data():null));
     if(action==='restore-commit'){
      if(!Array.isArray(expected)||expected.length!==versions.length||versions.some((v,i)=>v!==expected[i]))throw new OrderAuthorizationError(409,'Records changed after preview. Preview the backup again before restoring.');
      validated.forEach((r,i)=>{const {id,...value}=r;tx.set(docs[i].ref,collection==='settings'?value:r,{merge:true});});
     }
     return {expected:versions,create:docs.filter(d=>!d.exists).length,update:docs.filter(d=>d.exists).length};
    });
   }catch(e){if(e instanceof OrderAuthorizationError)return res.status(e.status).json({error:e.message});throw e;}
   let auditWarning:string|undefined;
   if(action==='restore-commit')try{await recordAdminEvent(req,'SYSTEM',collection,'CONFIGURATION_RESTORE');}catch{auditWarning='Restore succeeded but the audit entry could not be recorded.';}
   return res.status(200).json({...result,...(auditWarning?{auditWarning}:{})});
  }
  if(action==='backup'&&!checkUserActionPermission({...user,id:uid} as any,'view_prices',roles))return res.status(403).json({error:'Price access is required for a full backup.'});
  if(!authorizeWorkspaceAction(user,action,roles))return res.status(403).json({error:'This administration action is not available to your account.'});
  if(action==='status')return res.status(200).json({...serviceReadiness(),officeCopy:await getOfficeCopy(),canEditOfficeCopy:user?.role==='CREATOR'});
  if(action==='audit'){
   let query=db.collection('_audit_logs').orderBy('timestamp','desc').orderBy('__name__','desc').limit(100);
   if(req.body.cursor){let cursor:unknown;try{cursor=JSON.parse(String(req.body.cursor));}catch{return res.status(400).json({error:'Invalid audit cursor.'});}if(!Array.isArray(cursor)||cursor.length!==2||cursor.some(v=>typeof v!=='string'))return res.status(400).json({error:'Invalid audit cursor.'});query=query.startAfter(...cursor);}
   const records=(await query.get()).docs;
   return res.status(200).json({logs:records.map(d=>{const value={...d.data(),id:d.id} as any;if(!checkUserActionPermission({...user,id:uid} as any,'view_prices',roles))delete value.details;return value;}),cursor:records.length===100?JSON.stringify([records.at(-1)!.data().timestamp,records.at(-1)!.id]):null});
  }
  const data:Record<string,any[]>={};
  // Fetch every page, rather than exporting only the recent records loaded by the UI.
  for(const collection of ['branches','suppliers','categories','products','orders','roles','users']){
   data[collection]=[];let cursor:string|undefined;
   for(;;){let query=db.collection(collection).orderBy('__name__').limit(500);if(cursor)query=query.startAfter(cursor);const page=await query.get();data[collection].push(...page.docs.map(d=>safeBackupRecord({...d.data(),id:d.id})));if(page.size<500)break;cursor=page.docs.at(-1)!.id;}
  }
  const settings=(await db.collection('settings').get()).docs;
  const config=Object.fromEntries(settings.filter(d=>['role_permissions','price_monitoring','email_config'].includes(d.id)).map(d=>[d.id,safeBackupRecord(d.data())]));
  return res.status(200).json({type:'htos-full-backup',version:1,timestamp:new Date().toISOString(),data,settings:config});
 }catch(error){return res.status(isDatabaseQuotaError(error)?503:500).json({error:databaseErrorMessage(error,'Unable to load administration data. Please retry.'),...(isDatabaseQuotaError(error)?{code:'DATABASE_QUOTA_EXCEEDED'}:{})});}
}



function robotAccount(){return parseServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT_KEY,readServerConfig(process.env).projectId);}
function robotDrive(){return driveClient(robotAccount());}
