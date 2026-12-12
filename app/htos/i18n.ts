import {useCallback,useSyncExternalStore} from 'react';
import {LANGUAGES,fillPlaceholders,isLanguage,type LanguageCode} from '../../shared/languages';
import zh from './translations/zh';
import ne from './translations/ne';
import pt from './translations/pt';
import ro from './translations/ro';

/**
 * Screen wording in the person's own language (owner, 12 Dec 2026).
 * The English text is the key. Anything not translated yet shows in English, so a screen never breaks.
 * Supplier emails, order records, product names and EHO reports always stay in English.
 */
export const DICTIONARIES:Record<Exclude<LanguageCode,'en'>,Record<string,string>>={zh,ne,pt,ro};
const KEY='htos-language';
const listeners=new Set<()=>void>();
function stored():LanguageCode{try{const value=localStorage.getItem(KEY);return isLanguage(value)?value:'en';}catch{return 'en';}}
let current:LanguageCode=typeof window==='undefined'?'en':stored();
function applyHtmlLang(){if(typeof document!=='undefined')document.documentElement.lang=LANGUAGES.find(l=>l.code===current)?.html||'en-GB';}
applyHtmlLang();

export const currentLanguage=()=>current;
export function setLanguage(code:LanguageCode){
  if(!isLanguage(code)||code===current)return;
  current=code;
  try{localStorage.setItem(KEY,code);}catch{/* private mode: still applies until the page closes */}
  applyHtmlLang();
  listeners.forEach(listener=>listener());
}
const subscribe=(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};};

export type Translate=(english:string,vars?:Record<string,string|number>)=>string;
export function translate(english:string,vars?:Record<string,string|number>,code:LanguageCode=current){
  const text=code==='en'?english:DICTIONARIES[code][english]??english;
  return fillPlaceholders(text,vars);
}
/** Re-renders the screen when the person changes language. */
export function useLanguage(){return useSyncExternalStore(subscribe,currentLanguage,()=>'en' as LanguageCode);}
export function useT():Translate{
  const code=useLanguage();
  return useCallback((english,vars)=>translate(english,vars,code),[code]);
}
/** Plain function for screens re-drawn when the language changes (the page area is keyed by language). */
export function tr(english:string,vars?:Record<string,string|number>){return translate(english,vars);}
/** Screen version of shared limitLabel (the saved/English wording stays in shared/kitchen-safety.ts). */
export function trLimit(min:number|null,max:number|null,unit='°C'){
  if(min==null&&max==null)return tr('No draft limit set');
  const range=min!=null&&max!=null?tr('{min} to {max}',{min:`${min}`,max:`${max}${unit}`}):min!=null?tr('at least {n}',{n:`${min}${unit}`}):tr('at most {n}',{n:`${max}${unit}`});
  return tr('Draft limit {range}',{range})+' · '+tr('Awaiting HACCP approval');
}
