import {isLanguage,type LanguageCode} from '../shared/languages.ts';

export class UserLanguageError extends Error{status:number;constructor(message:string,status=400){super(message);this.status=status;}}
type Db={collection(name:string):{doc(id:string):{get():Promise<{exists:boolean;data():any}>;update(patch:Record<string,unknown>):Promise<unknown>}}};

/** Saves the signed-in person's own screen language. Only this one field can change here. */
export async function saveUserLanguage(db:Db,uid:string,body:unknown):Promise<{language:LanguageCode}>{
  const language=(body as {language?:unknown}|null)?.language;
  if(!isLanguage(language))throw new UserLanguageError('Choose one of the listed languages.');
  const ref=db.collection('users').doc(uid);
  const snapshot=await ref.get();
  if(!snapshot.exists||snapshot.data()?.active===false)throw new UserLanguageError('Your account is not active.',403);
  if(snapshot.data()?.language!==language)await ref.update({language,updatedAt:new Date().toISOString()});
  return {language};
}
