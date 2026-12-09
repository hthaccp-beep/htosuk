import type {VercelRequest,VercelResponse} from '@vercel/node';
import {createPublicKey,timingSafeEqual,verify} from 'node:crypto';
import webpush from 'web-push';
import {getAdmin} from '../api/firebase-admin.ts';
import {runKitchenAlerts,type PushSender} from './kitchen-push.ts';

/**
 * Stage 5 phone alerts, served from the workspace function (GET ?job=kitchen-alerts).
 * Run every 10 minutes by a GitHub Actions schedule (.github/workflows/kitchen-alerts.yml), which proves who it is
 * with a GitHub sign-in token for this repository, so no secret has to be copied anywhere.
 * The Vercel CRON_SECRET is accepted too, in case the schedule later moves to Vercel.
 */
export const ALERTS_AUDIENCE = 'htos-kitchen-alerts';
export const ALERTS_REPOSITORY = 'hthaccp-beep/htosuk';
const GITHUB_ISSUER = 'https://token.actions.githubusercontent.com';

const b64url = (s:string) => Buffer.from(s.replace(/-/g,'+').replace(/_/g,'/'),'base64');
type Jwks = {keys:Record<string,any>[]};
let jwksCache:{at:number;jwks:Jwks}|null = null;
async function githubJwks(fetcher:typeof fetch):Promise<Jwks> {
  if (jwksCache && Date.now()-jwksCache.at<3600000) return jwksCache.jwks;
  const r = await fetcher(`${GITHUB_ISSUER}/.well-known/jwks`);
  if (!r.ok) throw new Error('GitHub keys unavailable');
  jwksCache = {at:Date.now(),jwks:await r.json() as Jwks};
  return jwksCache.jwks;
}

/** Checks a GitHub Actions sign-in token: signed by GitHub, for this audience, from this repository's main branch, not expired. */
export async function verifyGithubToken(token:string, opts:{now?:number;jwks?:Jwks;fetcher?:typeof fetch}={}) {
  const parts = token.split('.');
  if (parts.length!==3) return false;
  let header:any, claims:any;
  try { header = JSON.parse(b64url(parts[0]).toString()); claims = JSON.parse(b64url(parts[1]).toString()); } catch { return false; }
  if (header.alg!=='RS256' || !header.kid) return false;
  const jwks = opts.jwks || await githubJwks(opts.fetcher||fetch);
  const jwk = jwks.keys.find(k=>k.kid===header.kid);
  if (!jwk) return false;
  let ok = false;
  try { ok = verify('RSA-SHA256',Buffer.from(`${parts[0]}.${parts[1]}`),createPublicKey({key:jwk as any,format:'jwk'}),b64url(parts[2])); } catch { return false; }
  const now = Math.floor((opts.now??Date.now())/1000);
  const aud = Array.isArray(claims.aud)?claims.aud:[claims.aud];
  return ok && claims.iss===GITHUB_ISSUER && aud.includes(ALERTS_AUDIENCE) && claims.repository===ALERTS_REPOSITORY
    && claims.ref==='refs/heads/main' && Number(claims.exp)>now && Number(claims.nbf||0)<=now+60;
}

function cronSecretOk(given:string) {
  const secret = process.env.CRON_SECRET;
  const expected = `Bearer ${secret}`;
  return !!secret && given.length===expected.length && timingSafeEqual(Buffer.from(given),Buffer.from(expected));
}

export const webPushSender:PushSender = async (sub,payload,keys) => {
  try {
    await webpush.sendNotification({endpoint:sub.endpoint,keys:sub.keys},payload,{TTL:1800,urgency:'high',vapidDetails:{subject:'https://htosuk.vercel.app',publicKey:keys.publicKey,privateKey:keys.privateKey}});
    return 'sent';
  } catch (e:any) {
    return e?.statusCode===404||e?.statusCode===410?'gone':'failed';
  }
};

export async function kitchenAlertsCron(req:VercelRequest, res:VercelResponse) {
  res.setHeader('Cache-Control','no-store');
  const given = String(req.headers.authorization||'');
  const bearer = given.match(/^Bearer (.+)$/i)?.[1]||'';
  const allowedCaller = cronSecretOk(given) || (bearer && await verifyGithubToken(bearer).catch(()=>false));
  if (!allowedCaller) return res.status(401).json({error:'Not allowed.'});
  const {db} = getAdmin();
  const result = await runKitchenAlerts({db,send:webPushSender,generate:()=>webpush.generateVAPIDKeys()});
  return res.status(200).json(result);
}
