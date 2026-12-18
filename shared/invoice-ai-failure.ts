/** What the AI service answered for a failed invoice part (bounded codes only, never message text). */
export interface AiFailureDetail {httpStatus?:number;phase?:string;errorCode?:string;elapsedMs?:number}

/**
 * 18 Dec 2026: plain words for why the AI could not read a part, and what fixes it, so the owner is not
 * left guessing between the OpenAI account, the key and the app.
 */
export function aiFailureText(d:AiFailureDetail|null|undefined):{text:string;code:string}|null{
 if(!d)return null;
 const code=[d.httpStatus,d.errorCode,d.phase].filter(Boolean).join(' ');
 const c=d.errorCode||'',s=d.httpStatus;
 let text:string;
 if(c==='insufficient_quota'||c==='billing_hard_limit_reached')text='OpenAI says the AI account has no credit left. Top up credit on the OpenAI account (platform.openai.com, Billing), then press Try again.';
 else if(s===429)text='OpenAI said there were too many requests at once. Wait a minute, then press Try again.';
 else if(s===401||c==='invalid_api_key')text='OpenAI did not accept the app\'s key. The key saved in Vercel (HTOS_INVOICE_OPENAI_API_KEY) needs replacing.';
 else if(s===403)text='OpenAI refused this key (403). Check the key\'s project and its allowed models on the OpenAI account.';
 else if(s===404||c==='model_not_found')text='The AI model the app uses is not available on this OpenAI account.';
 else if(s===400)text='OpenAI did not accept the app\'s request (400). This needs a fix in the app, not on the account.';
 else if(s&&s>=500)text='OpenAI had a fault on its side. Press Try again in a few minutes.';
 else if(c.startsWith('incomplete_max_output'))text='This part of the invoice had more text than the AI\'s answer limit. This needs a fix in the app.';
 else if(c.startsWith('incomplete_'))text='The AI stopped its answer early. Press Try again.';
 else if(d.phase==='VALIDATION'||d.phase==='BODY')text='The AI answered, but its answer did not fit the invoice layout. Press Try again; if it fails again, type the figures from the scan.';
 else if(c==='ABORT_ERR'||(d.elapsedMs!=null&&d.elapsedMs>=85000))text='The AI did not answer within 90 seconds. Press Try again.';
 else if(d.phase==='REQUEST')text='The app could not reach the AI service (connection problem). Press Try again.';
 else return null;
 return {text,code};
}
