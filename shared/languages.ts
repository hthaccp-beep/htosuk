/** Screen languages a person can choose (owner, 12 Dec 2026). Records, emails and reports stay in English. */
export const LANGUAGES=[
  {code:'en',name:'English',english:'English',html:'en-GB'},
  {code:'zh',name:'中文（简体）',english:'Chinese (simplified)',html:'zh-Hans'},
  {code:'ne',name:'नेपाली',english:'Nepali',html:'ne'},
  {code:'pt',name:'Português',english:'Portuguese',html:'pt'},
  {code:'ro',name:'Română',english:'Romanian',html:'ro'},
] as const;
export type LanguageCode=typeof LANGUAGES[number]['code'];
export const isLanguage=(value:unknown):value is LanguageCode=>LANGUAGES.some(l=>l.code===value);
/** Fills {name} placeholders. Unknown placeholders stay as typed so a missing value is visible, never blank. */
export function fillPlaceholders(text:string,vars?:Record<string,string|number>){
  return vars?text.replace(/\{(\w+)\}/g,(whole,key)=>key in vars?String(vars[key]):whole):text;
}
