import React,{useState} from 'react';
import {Globe} from 'lucide-react';
import {LANGUAGES,isLanguage,type LanguageCode} from '../../shared/languages';
import {setLanguage,useLanguage,useT} from './i18n';
import {api} from './ui';
import './language.css';

/**
 * One place to choose the screen language: bottom of the menu next to Sign out (and on the sign-in page).
 * Signed in, the choice is saved to the person's profile so it follows them to any phone or tablet.
 */
export function LanguagePicker({save=false,variant='menu'}:{save?:boolean;variant?:'menu'|'login'}){
  const code=useLanguage(),t=useT();
  const [error,setError]=useState('');
  const current=LANGUAGES.find(l=>l.code===code)||LANGUAGES[0];
  const choose=(next:LanguageCode)=>{
    setLanguage(next);setError('');
    if(save)void api('/api/admin/workspace',{action:'set-language',language:next},{notifyChange:false}).catch(()=>setError(t('Saved on this device only. It will be saved to your profile next time you are online.')));
  };
  // "Language" is always shown in English too, so anyone can find the switch back.
  const label=code==='en'?'Language':`${t('Language')} · Language`;
  return <div className={`h-language h-language-${variant}`}>
    <label title={label}>
      <Globe size={17} aria-hidden="true"/>
      <span className="h-language-text"><span>{label}</span><strong lang={current.html}>{current.name}</strong></span>
      <select aria-label={label} value={code} onChange={event=>{if(isLanguage(event.target.value))choose(event.target.value);}}>
        {LANGUAGES.map(l=><option key={l.code} value={l.code} lang={l.html}>{l.code==='en'?l.name:`${l.name} · ${l.english}`}</option>)}
      </select>
    </label>
    {error&&<small className="h-language-error" role="status">{error}</small>}
  </div>;
}
