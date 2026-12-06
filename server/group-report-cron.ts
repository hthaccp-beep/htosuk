import type {VercelRequest,VercelResponse} from '@vercel/node';
import nodemailer from 'nodemailer';
import {timingSafeEqual} from 'node:crypto';
import {getAdmin} from '../api/firebase-admin.ts';
import {getBranchEmailAccount} from '../api/admin/branch-email.ts';
import {externalServiceEnabled} from './htos-runtime.ts';
import {runGroupWeekEmail} from './group-report-service.ts';

/** Monday weekly group report email, served from the workspace function (GET ?job=group-week-email). Vercel cron only. */
export async function groupWeekEmailCron(req:VercelRequest, res:VercelResponse) {
  res.setHeader('Cache-Control','no-store');
  const secret = process.env.CRON_SECRET;
  const given = String(req.headers.authorization||'');
  const expected = `Bearer ${secret}`;
  if (!secret || given.length!==expected.length || !timingSafeEqual(Buffer.from(given),Buffer.from(expected))) return res.status(401).json({error:'Not allowed.'});
  if (!externalServiceEnabled('EMAIL')) return res.status(200).json({skipped:'Email is not enabled on this deployment.'});
  const {db} = getAdmin();
  const result = await runGroupWeekEmail({db,env:process.env,account:getBranchEmailAccount as any,deliver:async(mail,config)=>{
    const transport = nodemailer.createTransport(config);
    try { const sent = await transport.sendMail(mail); return {accepted:(sent.accepted||[]).map(String),rejected:(sent.rejected||[]).map(String)}; }
    finally { transport.close(); }
  }});
  return res.status(200).json(result);
}
