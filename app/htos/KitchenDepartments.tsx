import React,{createContext,useContext,useState} from 'react';
import {Field} from './ui';
import {tr} from './i18n';

/**
 * Departments in HACCP (owner, 9 Dec 2026): Bar, Kitchen, Sushi and so on, from Settings > Departments,
 * limited to the ones each branch has (Settings > Branches). Fridges and checklists belong to one department.
 * Items saved before departments existed have none: they are shown under Kitchen until a manager moves them.
 */
export interface Dept {id:string;name:string}
interface DeptState {list:Dept[];filter:string;setFilter:(id:string)=>void}
const DeptContext=createContext<DeptState>({list:[],filter:'',setFilter:()=>{}});
const FILTER_KEY='htos-haccp-department';

export function DepartmentsProvider({list,children}:{list:Dept[];children:React.ReactNode}){
 const [filter,setRaw]=useState(()=>{try{return localStorage.getItem(FILTER_KEY)||'';}catch{return '';}});
 const setFilter=(id:string)=>{setRaw(id);try{localStorage.setItem(FILTER_KEY,id);}catch{/* private mode */}};
 // A department the branch does not have (another branch was picked) falls back to All.
 const shown=list.some(d=>d.id===filter)?filter:'';
 return <DeptContext.Provider value={{list,filter:shown,setFilter}}>{children}</DeptContext.Provider>;
}
export const useDepartments=()=>useContext(DeptContext);
/** The department older items without one are shown under: Kitchen, or else the first department. */
export const fallbackDept=(list:Dept[])=>list.find(d=>/kitchen/i.test(d.name))?.id||list[0]?.id||'';
/** The department an item is shown under. */
export const deptOf=(id:string|undefined,list:Dept[])=>id&&list.some(d=>d.id===id)?id:fallbackDept(list);
export const deptName=(id:string|undefined,list:Dept[])=>list.find(d=>d.id===deptOf(id,list))?.name||'';
/** The department a new item starts in: the one filtered on, else Kitchen. */
export const newItemDept=(s:DeptState)=>s.filter||fallbackDept(s.list);

export function DepartmentFilter({className=''}:{className?:string}){
 const {list,filter,setFilter}=useDepartments();
 if(list.length<2)return null;
 return <div className={`lf-tabs ks-dept-filter ${className}`} role="tablist" aria-label={tr('Department')}>
  {[{id:'',name:tr('All')},...list].map(d=><button key={d.id||'all'} type="button" role="tab" aria-selected={filter===d.id} className={filter===d.id?'on':''} onClick={()=>setFilter(d.id)}>{d.name}</button>)}
 </div>;
}
export function DepartmentPicker({value,onChange}:{value:string|undefined;onChange:(id:string)=>void}){
 const {list}=useDepartments();
 if(!list.length)return null;
 return <Field label={tr('Department')}><select value={deptOf(value,list)} onChange={e=>onChange(e.target.value)}>{list.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>;
}
export function DeptTag({id}:{id:string|undefined}){
 const {list}=useDepartments();
 const name=list.length>1?deptName(id,list):'';
 return name?<span className="ks-dept-tag">{name}</span>:null;
}
