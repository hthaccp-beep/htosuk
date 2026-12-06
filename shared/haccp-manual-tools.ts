// Helpers for the HACCP manual editor: suggested updates, comparing versions, and the limits check.
// Pure functions only (used by the app, the server and the tests).
import type {DeliveryLimits,Equipment,ProcessLimits} from './kitchen-safety.ts';

// ---------- suggested updates ----------

export type SuggestionStatus = 'OPEN'|'DONE'|'SKIPPED';
export interface ManualSuggestion {id:string;text:string;status:SuggestionStatus;
  /** Why it was skipped (needed), or a short note when done. */
  note:string;byName:string;at:string}
export const suggestionStatuses:SuggestionStatus[] = ['OPEN','DONE','SKIPPED'];
export const SUGGESTION_LIMITS = {count:60,text:1000,note:300};

/** Split an older free-text "suggested updates" note into one item per sentence or line. */
export function splitSuggestions(notes:string):string[] {
  return String(notes||'').split(/\n+|(?<=[.!?])\s+(?=[A-Z"“一-鿿])/).map(s=>s.trim()).filter(Boolean);
}

/** The page's suggestions, turning the older single note into items when the page has none yet. */
export function pageSuggestions(page:{suggestions?:ManualSuggestion[];reviewNotes?:string}):ManualSuggestion[] {
  if (Array.isArray(page.suggestions)) return page.suggestions;
  return splitSuggestions(page.reviewNotes||'').map((text,i)=>({id:`s${i+1}`,text,status:'OPEN',note:'',byName:'',at:''}));
}
export const openSuggestions = (list:ManualSuggestion[]) => list.filter(s=>s.status==='OPEN');
/** The plain-text list kept in reviewNotes, so older screens and the printout still show what is left to do. */
export const suggestionsToNotes = (list:ManualSuggestion[]) => openSuggestions(list).map(s=>s.text).join('\n');

/**
 * A suggestion that names an exact change, such as: Replace "old words" with "new words", or Fix "old" to "new".
 * Returns null when the suggestion is an instruction to write by hand.
 */
export function suggestedReplacement(text:string):{from:string;to:string}|null {
  const m = /\b(?:replace|fix|change)\s+["“]([^"”]{2,300})["”]\s+(?:with|to|into)\s+["“]([^"”]{1,500})["”]/i.exec(text);
  return m ? {from:m[1],to:m[2]} : null;
}
/** Apply a replacement to page text. Returns null when the old words are not in the page. */
export function applyReplacement(body:string, r:{from:string;to:string}):string|null {
  const at = body.indexOf(r.from);
  if (at<0) return null;
  return body.slice(0,at)+r.to+body.slice(at+r.from.length);
}

// ---------- comparing two versions of a page ----------

export type DiffPart = {kind:'same'|'added'|'removed';text:string};
const tokens = (s:string):string[] => [...(s.match(/\s+|[^\s]+/g)||[])];

/** Word-level comparison of two texts. Long pages fall back to line-by-line so it stays quick. */
export function diffText(before:string, after:string):DiffPart[] {
  const a = before||'', b = after||'';
  if (a===b) return a?[{kind:'same',text:a}]:[];
  // Trim the shared start and end first, so a small change in a long page stays word-by-word.
  const x = tokens(a), y = tokens(b);
  let start = 0; while (start<x.length && start<y.length && x[start]===y[start]) start++;
  let endX = x.length, endY = y.length; while (endX>start && endY>start && x[endX-1]===y[endY-1]) { endX--; endY--; }
  let xs = x.slice(start,endX), ys = y.slice(start,endY);
  if (xs.length*ys.length > 2_500_000) { xs = xs.join('').split(/(?<=\n)/); ys = ys.join('').split(/(?<=\n)/); }
  const head = x.slice(0,start).join(''), tail = x.slice(endX).join('');
  if (xs.length*ys.length > 6_000_000) return [...(head?[{kind:'same' as const,text:head}]:[]),...(xs.length?[{kind:'removed' as const,text:xs.join('')}]:[]),...(ys.length?[{kind:'added' as const,text:ys.join('')}]:[]),...(tail?[{kind:'same' as const,text:tail}]:[])];
  const n = xs.length, m = ys.length;
  const table = Array.from({length:n+1},()=>new Uint32Array(m+1));
  for (let i=n-1;i>=0;i--) for (let j=m-1;j>=0;j--) table[i][j] = xs[i]===ys[j] ? table[i+1][j+1]+1 : Math.max(table[i+1][j],table[i][j+1]);
  const out:DiffPart[] = [];
  const push = (kind:DiffPart['kind'], text:string) => { const last = out[out.length-1]; if (last && last.kind===kind) last.text += text; else if (text) out.push({kind,text}); };
  push('same',head);
  let i=0, j=0;
  while (i<n && j<m) {
    if (xs[i]===ys[j]) { push('same',xs[i]); i++; j++; }
    else if (table[i+1][j]>=table[i][j+1]) push('removed',xs[i++]);
    else push('added',ys[j++]);
  }
  while (i<n) push('removed',xs[i++]);
  while (j<m) push('added',ys[j++]);
  push('same',tail);
  return out;
}
export const diffChanged = (parts:DiffPart[]) => parts.some(p=>p.kind!=='same');

// ---------- limits check: numbers in the manual against the limits the forms use ----------

export type LimitKey = 'cooking'|'reheating'|'hotHold'|'coldHold'|'deliveryChilled'|'deliveryFrozen'|'freezer'|'coolingTarget'|'coolingTime'|'ricePh';
export const LIMIT_CHECKS:{key:LimitKey;label:string;unit:'°C'|'pH'|'minutes';direction:'min'|'max'}[] = [
  {key:'cooking',label:'Cooking: core temperature at least',unit:'°C',direction:'min'},
  {key:'reheating',label:'Reheating: core temperature at least',unit:'°C',direction:'min'},
  {key:'hotHold',label:'Hot holding: at least',unit:'°C',direction:'min'},
  {key:'coldHold',label:'Fridges and chilled food: no warmer than',unit:'°C',direction:'max'},
  {key:'freezer',label:'Freezers: no warmer than',unit:'°C',direction:'max'},
  {key:'deliveryChilled',label:'Chilled deliveries: reject warmer than',unit:'°C',direction:'max'},
  {key:'deliveryFrozen',label:'Frozen deliveries: reject warmer than',unit:'°C',direction:'max'},
  {key:'coolingTarget',label:'Cooling: cool down to',unit:'°C',direction:'max'},
  {key:'coolingTime',label:'Cooling: within',unit:'minutes',direction:'max'},
  {key:'ricePh',label:'Sushi rice: pH no higher than',unit:'pH',direction:'max'},
];

// Words that tell us which limit a number belongs to. The nearest word before the number wins.
const CUES:{key:LimitKey;re:RegExp;range:[number,number]}[] = [
  {key:'reheating',re:/re-?heat\w*/gi,range:[60,100]},
  {key:'hotHold',re:/hot[- ]?hold\w*|keep\w* hot|hot food\w*|bain[- ]?marie|danger zone|maintain\w* at/gi,range:[55,80]},
  {key:'cooking',re:/\bcook(?:ed|ing|s)?\b|core temp\w*|thickest part/gi,range:[60,100]},
  {key:'coolingTarget',re:/\bcool(?:ed|ing|s)?\b(?! place)/gi,range:[-5,25]},
  {key:'deliveryFrozen',re:/frozen (?:deliver\w*|goods|food\w*)|deliver\w*[^.]{0,40}frozen/gi,range:[-40,-5]},
  {key:'freezer',re:/freezers?\b/gi,range:[-40,-5]},
  {key:'deliveryChilled',re:/deliver\w*|receiv\w*|transport\w*|chilled deliver\w*/gi,range:[-2,10]},
  {key:'coldHold',re:/fridges?|refrigerat\w*|chill\w*|cold food\w*|cold hold\w*|high risk foods? stored|stored at/gi,range:[-2,10]},
];
const TEMP = /(-?\d{1,3}(?:\.\d)?)\s*(?:°|º|˚|o)\s*C\b|(-?\d{1,3}(?:\.\d)?)\s*℃/g;

export interface ManualMention {key:LimitKey;value:number;pageId:string;pageTitle:string;snippet:string}

/** Find the numbers in the manual that look like limits used by the HACCP forms. */
type TextPage = {id:string;title:string;body:string;archived?:boolean;ccps?:{step:string;hazard:string;limit:string}[]};
/** Page text plus its CCP table rows, one line each, so CCP limits are checked too. */
export const pageText = (p:TextPage) => [p.body||'',...(p.ccps||[]).filter(r=>r.limit).map(r=>`${r.step}: ${r.limit}`)].join('\n');
export function manualMentions(pages:TextPage[]):ManualMention[] {
  const out:ManualMention[] = [];
  const add = (m:ManualMention) => { if (!out.some(o=>o.key===m.key&&o.value===m.value&&o.pageId===m.pageId)) out.push(m); };
  for (const page of pages) {
    if (page.archived) continue;
    for (const raw of pageText(page).split(/\n|(?<=[.;])\s+/)) {
      if (!raw.trim() || /°\s*F|buffer|calibrat|ice water|boiling|electrode|solution|LCD/i.test(raw)) continue;
      // A range such as 1-4°C or -18°C to -22°C counts as its warmer end, which is the one a check fails on.
      const line = raw.trim().replace(/(-?\d{1,3}(?:\.\d)?)\s*(?:(?:°|º|˚|o)\s*C)?\s*(?:-|–|to)\s*(-?\d{1,3}(?:\.\d)?)\s*((?:°|º|˚|o)\s*C)/g,(_m,a,b,u)=>`${Math.max(Number(a),Number(b))}${u}`);
      const original = raw.trim(), snippet = original.length>160 ? original.slice(0,157)+'…' : original;
      // Temperatures: pick the closest cue word before the number (or just after it).
      const cues:{key:LimitKey;at:number;end:number;range:[number,number]}[] = [];
      for (const c of CUES) for (const m of line.matchAll(c.re)) cues.push({key:c.key,at:m.index!,end:m.index!+m[0].length,range:c.range});
      for (const t of line.matchAll(TEMP)) {
        const value = Number(t[1]??t[2]), at = t.index!;
        const fits = cues.filter(c=>value>=c.range[0]&&value<=c.range[1]);
        const before = fits.filter(c=>c.end<=at && at-c.end<=90).sort((p,q)=>q.end-p.end)[0];
        const after = fits.filter(c=>c.at>at && c.at-at<=30).sort((p,q)=>p.at-q.at)[0];
        const cue = before||after;
        if (cue) add({key:cue.key,value,pageId:page.id,pageTitle:page.title,snippet});
      }
      // Cooling time, only on lines about cooling.
      if (/\bcool(?:ed|ing|s)?\b/i.test(line)) for (const t of line.matchAll(/(\d{1,3}(?:\.\d)?)\s*(minutes?|mins?|hours?|hrs?)\b/gi)) {
        const minutes = /^h/i.test(t[2]) ? Number(t[1])*60 : Number(t[1]);
        if (minutes>=30 && minutes<=480) add({key:'coolingTime',value:minutes,pageId:page.id,pageTitle:page.title,snippet});
      }
      // Sushi rice pH: values a cook would aim for (not buffers or cleaning chemicals).
      if (/\bpH\b/.test(line) && !/disinfect|detergent|chemical|C5/i.test(line))
        for (const t of line.matchAll(/\bpH\b[^0-9]{0,24}?([3-5](?:\.\d{1,2})?)\b/g)) add({key:'ricePh',value:Number(t[1]),pageId:page.id,pageTitle:page.title,snippet});
    }
  }
  return out;
}

export type LimitState = 'MATCH'|'DIFFERENT'|'NOT_SET'|'NOT_IN_MANUAL';
export interface LimitRow {key:LimitKey;label:string;unit:string;state:LimitState;
  /** Distinct values the manual gives, in the order first found. */
  manualValues:number[];mentions:ManualMention[];
  /** What the forms use: one entry per setting (company-wide limit or a piece of equipment). */
  formValues:{source:string;value:number|null}[];
  /** The manual gives more than one value for the same limit. */
  manualDisagrees:boolean}

/** Compare the manual with the draft limits the forms use. Never changes anything. */
export function limitsCheck(pages:TextPage[], forms:{process:ProcessLimits;delivery:DeliveryLimits;equipment:Equipment[]}):LimitRow[] {
  const mentions = manualMentions(pages);
  const P = forms.process, D = forms.delivery;
  const units = (kind:Equipment['kind']) => forms.equipment.filter(e=>e.active&&e.kind===kind).map(e=>({source:e.name,value:e.draftMax}));
  const formValues:Record<LimitKey,{source:string;value:number|null}[]> = {
    cooking:[{source:'Cooking records',value:P.cookingMin}],
    reheating:[{source:'Reheating records',value:P.reheatingMin}],
    hotHold:[{source:'Hot holding records',value:P.hotHoldMin},...forms.equipment.filter(e=>e.active&&e.kind==='HOT_HOLD').map(e=>({source:e.name,value:e.draftMin}))],
    coldHold:[{source:'Cold holding records',value:P.coldHoldMax},...units('FRIDGE')],
    freezer:units('FREEZER'),
    deliveryChilled:[{source:'Delivery temperatures (chilled)',value:D.chilledMax}],
    deliveryFrozen:[{source:'Delivery temperatures (frozen)',value:D.frozenMax}],
    coolingTarget:[{source:'Live cooling',value:P.coolingTargetMax}],
    coolingTime:[{source:'Live cooling',value:P.coolingMaxMinutes}],
    ricePh:[{source:'Sushi rice pH records',value:P.riceMaxPh}],
  };
  return LIMIT_CHECKS.map(c=>{
    const found = mentions.filter(m=>m.key===c.key);
    const manualValues = [...new Set(found.map(m=>m.value))];
    const set = formValues[c.key];
    const state:LimitState = !manualValues.length ? 'NOT_IN_MANUAL'
      : !set.length || set.some(f=>f.value==null) ? (set.some(f=>f.value!=null&&!manualValues.includes(f.value)) ? 'DIFFERENT' : 'NOT_SET')
      : set.every(f=>manualValues.length===1&&f.value===manualValues[0]) ? 'MATCH' : 'DIFFERENT';
    return {key:c.key,label:c.label,unit:c.unit,state,manualValues,mentions:found,formValues:set,manualDisagrees:manualValues.length>1};
  });
}
