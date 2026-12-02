import type {VercelRequest,VercelResponse} from '@vercel/node';
import nodemailer from 'nodemailer';
import {timingSafeEqual} from 'node:crypto';
import {getAdmin} from '../api/firebase-admin.ts';
import {getBranchEmailAccount} from '../api/admin/branch-email.ts';
import {externalServiceEnabled} from './htos-runtime.ts';
import {runKitchenReminders} from './kitchen-reminders.ts';

/** Daily Kitchen Safety summary emails, served from the workspace function (GET ?job=kitchen-reminders) so no extra Vercel function is needed.
 * Called only by the Vercel cron, which sends the CRON_SECRET as a bearer token. */
export async function kitchenRemindersCron(req:VercelRequest, res:VercelResponse) {
  res.setHeader('Cache-Control','no-store');
  const secret = process.env.CRON_SECRET;
  const given = String(req.headers.authorization||'');
  const expected = `Bearer ${secret}`;
  if (!secret || given.length!==expected.length || !timingSafeEqual(Buffer.from(given),Buffer.from(expected))) return res.status(401).json({error:'Not allowed.'});
  if (req.method!=='GET') return res.status(405).json({error:'Use GET.'});
  if (!externalServiceEnabled('EMAIL')) return res.status(200).json({skipped:'Email is not enabled on this deployment.'});
  const {db} = getAdmin();
  const result = await runKitchenReminders({db,env:process.env,account:getBranchEmailAccount as any,deliver:async(mail,config)=>{
    const transport = nodemailer.createTransport(config);
    try { const sent = await transport.sendMail(mail); return {accepted:(sent.accepted||[]).map(String),rejected:(sent.rejected||[]).map(String)}; }
    finally { transport.close(); }
  }});
  return res.status(200).json({date:result.date,sent:result.results.filter(r=>r.status==='sent').length,failed:result.results.filter(r=>r.status==='failed').length});
}
