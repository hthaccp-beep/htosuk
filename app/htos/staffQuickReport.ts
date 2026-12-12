import type {ReceiptIssue} from '../../shared/invoice-case';

/** "Photo and go" (owner, 12 Dec 2026): staff keep writing shorts on the paper invoice; this one choice tells Accounts to read them from the photo. Saved as an ordinary "Other" issue, so Accounts' screens need no change. */
export const PAPER_NOTE='Shorts or problems are written on the paper invoice. Please check the photo.';
export const isPaperIssue=(i:ReceiptIssue)=>i.kind==='OTHER'&&i.id.startsWith('paper-');
/** Names typed in "Checked by" on this device, newest first, so staff tap their name instead of typing it (owner, 12 Dec 2026). Kept on the device only. */
const RECENT_NAMES_KEY='htos.recentCheckedBy';
export function recentCheckedByNames():string[]{try{const v=JSON.parse(localStorage.getItem(RECENT_NAMES_KEY)||'[]');return Array.isArray(v)?v.filter((n):n is string=>typeof n==='string'&&!!n.trim()).slice(0,6):[];}catch{return [];}}
export function rememberCheckedByName(name:string){const clean=name.trim();if(!clean)return;try{localStorage.setItem(RECENT_NAMES_KEY,JSON.stringify([clean,...recentCheckedByNames().filter(n=>n.toLowerCase()!==clean.toLowerCase())].slice(0,6)));}catch{/* private mode: typing still works */}}
