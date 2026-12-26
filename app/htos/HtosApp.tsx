import {changeAffects,changedAction} from '../../shared/change-impact';
import {countedSnapshot} from '../../shared/read-tally';
import {usePhoneLayout} from './usePhoneLayout';
import {HtosRouter} from './HtosRouter';
import {AppRecovery} from '../../components/AppRecovery';
import {SafeUpdates,requestUpdateCheck} from './SafeUpdates';
import {SignOutConfirmation} from './SignOutConfirmation';
import {pendingWorkCount,subscribePendingWork} from '../../shared/pending-work';
import {databaseErrorMessage} from '../../shared/database-errors';
import {useDatabaseStatus} from '../../hooks/databaseStatus';
import React, { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { HashRouter, Route, Routes, Navigate, useNavigate, useLocation, Link } from 'react-router-dom';
import { onAuthStateChanged, signInWithEmailAndPassword, sendPasswordResetEmail, signOut } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { Rocket, LayoutGrid, ShoppingBag, ClipboardList, ClipboardCheck, Truck, TrendingUp, LineChart, Settings2, PanelLeftOpen, PanelLeftClose, LogOut, Menu, X, Printer, Thermometer, Boxes, ArrowUpRight, ArrowRight, Check, CircleHelp, Wrench, BookOpen, CookingPot, CalendarCheck, TriangleAlert, Star, FolderOpen, ShieldCheck, FileText, Repeat2, LayoutDashboard, Snowflake, BookCheck, Trash2, FileCheck2, PoundSterling } from 'lucide-react';
import { auth, db } from '../../firebase-config';
import { useAppStore, can, canApproveCredits } from '../../store';
import { useAutoLogout } from '../../hooks/useAutoLogout';
import { useFirestoreSync } from '../../hooks/useFirestoreSync';
import {shareFirestore,releaseIdleListeners} from '../../hooks/sharedFirestore';
import {useDatabaseUsage,DatabaseUsageBadge,useReadLogFlush} from './DatabaseUsage';
import {incomingSupplierBranches} from '../../shared/order-scope';
import type { User, Permission } from '../../types';
import { Button, Field, Heading, Panel, Empty, Tag, money, day, total, shortId, useAction, Modal, api } from './ui';
import type { OrderRecord } from '../../types';
const HelpPanel=lazy(()=>import('./HelpPanel'));
const Checklists=lazy(()=>import('./Checklists'));
const NewOrder=lazy(()=>import('./Orders').then(m=>({default:m.NewOrder})));
const OrderBook=lazy(()=>import('./OrderHistory').then(m=>({default:m.OrderBook})));
import { EmailStatus,OrderEmail } from './OrderCommunication';
const DeliveryChecks=lazy(()=>import('./DeliveryChecks').then(m=>({default:m.DeliveryChecks})));
const PriceDesk=lazy(()=>import('./Catalogue').then(m=>({default:m.PriceDesk})));
const Administration=lazy(()=>import('./Administration').then(m=>({default:m.Administration})));
const Reports=lazy(()=>import('./Management').then(m=>({default:m.Reports})));
const KitchenSafety=lazy(()=>import('./KitchenSafety'));
const StockWaste=lazy(()=>import('./StockWaste'));
const MenuWorkspace=lazy(()=>import('./MenuWorkspace'));
import {WorkspacePicker,workspaceIcons} from './WorkspacePicker';
import {OFFLINE_PROFILE,profileStatus} from '../../shared/profile-status';
import {signInAddress} from '../../shared/login-rules';
import {WORKSPACES,KITCHEN_SECTIONS,KITCHEN_GROUPS,KITCHEN_HOME_TAB,MENU_SECTIONS,workspaceForPath,availableWorkspaces,homeFor,rememberWorkspace,lastWorkspace,moduleOpen,wasteInHaccp,type WorkspaceId} from './workspaces';
import release from '../../app-version.json';
import './htos.css';
import './responsive.css';
import './brand.css';
import './rail.css';
import './polish.css';
import './design5.css';
import './mobile-usability.css';
import './checklists.css';
import './workspaces.css';
import './controls.css';
import {openFromOrderPack,scheduleOrderPackSave,useOfflineState} from './offlineMode';
import {OfflineOrdersPanel} from './OfflineOrders';
import {LanguagePicker} from './LanguagePicker';
import {setLanguage,useT,useLanguage,tr} from './i18n';

function AppVersion({check=false}:{check?:boolean}){return <small className="h-app-version">{tr('Version {version}',{version:release.version})}{check&&<button type="button" className="h-update-check" onClick={requestUpdateCheck}>{tr('Check for updates')}</button>}</small>;}

export function Brand({light=false}:{light?:boolean}) {return <div className={`h-brand ${light?'light':''}`} role="img" aria-label="HTOS · Hare & Tortoise"><span className="h-brandmark" aria-hidden="true"><i/><i/><i/><i/></span><span className="h-brand-wordmark">htos<span className="h-brand-dot">.</span><small>HARE &amp; TORTOISE</small></span></div>;}
export function Login({notice}:{notice:string}) {
  const navigate=useNavigate();
  const [email,setEmail]=useState(''),[password,setPassword]=useState(''); const action=useAction(),t=useT();
  const signIn=(event:React.FormEvent)=>{event.preventDefault();action.run(async()=>{
    try{await signInWithEmailAndPassword(auth,signInAddress(email),password);navigate('/',{replace:true});}catch(e:any){throw new Error(t(['auth/invalid-credential','auth/wrong-password','auth/user-not-found'].includes(e.code)?'The username, email or password is incorrect. Please try again.':e.code==='auth/too-many-requests'?'Too many attempts. Please wait a few minutes.':'Unable to sign in. Check your connection and try again.'));}
  },'');};
  return <div className="h-login"><section className="h-login-story"><Brand light/><div><span className="h-eyebrow">{tr('YOUR OPERATIONS, IN ORDER')}</span><h1>{tr('A better day')}<br/>{tr('starts here')}<span>.</span></h1><p>{tr('One place for your branches, suppliers and every order in between.')}</p><div className="h-login-steps"><span><i>01</i> {tr('Order with confidence')}</span><span><i>02</i> {tr('Keep deliveries on track')}</span><span><i>03</i> {tr('Know where every pound goes')}</span></div></div><footer>{tr('HTOS · Built around your working day')}</footer><div className="h-orbit" aria-hidden="true"/></section><section className="h-login-form"><div className="h-login-mobile"><Brand/></div><div className="h-login-card"><div id="htos-update-notice"/><span className="h-eyebrow">{t('Welcome to your workspace').toUpperCase()}</span><h2>{t('Let’s get to work.')}</h2><p>{t('Sign in with your username or email.')}</p>{notice&&<div className="h-notice error">{tr(notice)}</div>}<form onSubmit={signIn}><Field label={t('Username or email')}><input type="text" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required value={email} onChange={e=>setEmail(e.target.value)} placeholder="sam.soho or you@company.com"/></Field><Field label={t('Password or PIN')}><input type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)} placeholder={t('Your password or PIN')}/></Field>{action.feedback}<Button type="submit" busy={action.busy}>{t('Open my workspace')} <ArrowRight size={18}/></Button><button type="button" className="h-text-button" disabled={action.busy} onClick={()=>action.run(async()=>{if(!email.trim())throw new Error(t('Enter your email address first.'));if(!email.includes('@'))throw new Error(t('Usernames cannot get a reset email. Ask your manager to reset your password or PIN in Staff settings.'));await sendPasswordResetEmail(auth,email.trim());},t('If an account exists, a reset link is on its way. Check your inbox and spam folder.'))}>{t('Forgot your password?')}</button></form><LanguagePicker variant="login"/><div className="h-login-help"><CircleHelp size={16}/><span>{t('New to the team? Ask your administrator for an account.')}</span></div><AppVersion check/></div></section></div>;
}
function Session() {
  const user=useAppStore(s=>s.currentUser),setUser=useAppStore(s=>s.setCurrentUser); const [ready,setReady]=useState(false),[notice,setNotice]=useState('');
  const location=useLocation();
  useFirestoreSync(user,location.pathname+location.search,import.meta.env.VITE_ENABLE_INVOICE_CASES==='true');
  // Signed out or switched account: drop kept page data at once (it is kept up to 10 minutes otherwise).
  useEffect(()=>{if(!user)releaseIdleListeners();},[user?.id]);
  useReadLogFlush(!!user);
  useEffect(()=>{let stopProfile:(()=>void)|undefined;let generation=0,lastAccount=''; const stopAuth=onAuthStateChanged(auth,account=>{
    const current=++generation;stopProfile?.();setUser(null);useDatabaseStatus.getState().reset();
    if(!account){setReady(true);return;}
    // Lists stay in memory for a while to save reads. A different person signing in on this device starts from a fresh page.
    if(lastAccount&&lastAccount!==account.uid&&typeof window!=='undefined'){window.location.reload();return;}
    lastAccount=account.uid;
    if(typeof navigator!=='undefined'&&!navigator.onLine&&openFromOrderPack(account.uid))setReady(true);
    stopProfile=shareFirestore('profile:'+account.uid,'profile',(next,error)=>onSnapshot(doc(db,'users',account.uid),countedSnapshot('profile',(snapshot:any)=>next(snapshot.exists()?snapshot.data():snapshot.metadata?.fromCache?OFFLINE_PROFILE:null)),error),(profile:any)=>{
      if(current!==generation)return;
      // No connection to check the account: open from this device's order pack rather than signing out.
      const status=profileStatus(profile);
      if(status==='offline'){if(!useAppStore.getState().currentUser&&!openFromOrderPack(account.uid))setNotice('You are offline. Connect to the internet to open HTOS.');setReady(true);return;}
      if(status==='inactive'){setNotice('Your account is not active. Please contact your administrator.');setReady(true);void signOut(auth);return;}
      setUser({...profile,id:account.uid} as User);setNotice('');setReady(true);
    },(error)=>{if(current!==generation)return;
      // Lost connection while signed in: stay signed in and keep working offline.
      if(!navigator.onLine&&(useAppStore.getState().currentUser||openFromOrderPack(account.uid))){setReady(true);return;}setUser(null);setNotice(databaseErrorMessage(error,'We could not verify your account. Check your connection and sign in again.'));setReady(true);});
  });return()=>{generation++;stopAuth();stopProfile?.();};},[setUser]);
  return <><SafeUpdates ready={ready}/>{!ready?<div className="h-loading"><Brand/><p>{tr('Opening your workspace…')}</p></div>:user?<Workspace/>:<Login notice={notice}/>}</>;
}
const navigation: {path:string;label:string;icon:React.ElementType;permission?:Permission}[]=[
  {path:'/overview',label:'Overview',icon:LayoutGrid},{path:'/new-order',label:'Place order',icon:ShoppingBag,permission:'place_orders'},
  {path:'/checklists',label:'Order checklist',icon:Printer,permission:'place_orders'},
  {path:'/orders',label:'Order history',icon:ClipboardList,permission:'view_order_history'},
  {path:'/deliveries',label:'Incoming orders',icon:Truck,permission:'view_received_orders'},
  {path:'/checks',label:'Delivery & Invoice Check',icon:ClipboardCheck,permission:'scan_invoices'},
  {path:'/stock',label:'Stock & Waste',icon:Boxes,permission:'view_stock'},
  {path:'/reports',label:'Insights',icon:LineChart,permission:'view_reports'},
];
function Guard({permission,children}:{permission:Permission;children:React.ReactNode}) {const {currentUser:user,branches}=useAppStore();const assigned=permission!=='view_received_orders'||!!user&&incomingSupplierBranches(user,branches).length>0;
 // Orders pages need the Orders tick; HACCP, Menu and Settings have their own checks.
 const ordersPage=!['admin_access','view_kitchen_safety','view_menu_recipes'].includes(permission);
 return assigned&&(!ordersPage||moduleOpen(user,'orders'))&&(can(user,permission)||(permission==='scan_invoices'&&import.meta.env.VITE_ENABLE_INVOICE_CASES==='true'&&(can(user,'review_invoices')&&can(user,'view_prices')||canApproveCredits(user))))?<>{children}</>:<Empty title={tr('This area is not part of your access')}>{permission==='view_received_orders'?tr('Incoming orders are available to users assigned to a supplying branch.'):tr('Ask your administrator if your role needs this feature.')}</Empty>;}
function EarlyAccess(){return <Empty title={tr('This workspace is not ticked for you')}>{tr('Ask your manager to tick it for you in Staff settings.')}</Empty>;}
export function Workspace() {
  const navigate=useNavigate();
  const [helpOpen,setHelpOpen]=useState(false);
  const [signOutOpen,setSignOutOpen]=useState(false);
  const pendingWork=useSyncExternalStore(subscribePendingWork,pendingWorkCount);
  useEffect(()=>{if(!pendingWork)return;const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[pendingWork]);
  const quotaMessage=useDatabaseStatus(s=>s.quotaMessage),databaseUsage=useDatabaseUsage();
  const {currentUser:user,logout,priceChangeNotices,branches}=useAppStore();const [expanded,setExpanded]=useState(()=>window.matchMedia('(pointer:coarse)').matches),[open,setOpen]=useState(false),[online,setOnline]=useState(navigator.onLine);
  const phone=usePhoneLayout(),t=useT();
  // A language change redraws every screen in place (no remount), so an order being built is kept (owner, 13 Dec 2026).
  useLanguage();
  const location=useLocation();
  // The language saved on the person's profile follows them to any phone or tablet.
  useEffect(()=>{if(user?.language)setLanguage(user.language);},[user?.id,user?.language]);

  const phoneBottomPaths=['/overview','/new-order','/orders','/deliveries','/checks'];
  const phonePaths=['/',...phoneBottomPaths,'/checklists','/kitchen','/stock','/menu'];
  const incomingAssigned=!!user&&incomingSupplierBranches(user,branches).length>0;
  const ordersNavigation=navigation.filter(n=>(n.path!=='/reports'||can(user,'view_prices'))&&(!n.permission||can(user,n.permission)||(n.path==='/checks'&&import.meta.env.VITE_ENABLE_INVOICE_CASES==='true'&&(can(user,'review_invoices')&&can(user,'view_prices')||canApproveCredits(user))))&&(n.path!=='/deliveries'||incomingAssigned)).map(n=>n.path==='/checks'&&import.meta.env.VITE_ENABLE_INVOICE_CASES==='true'?{...n,label:can(user,'review_invoices')&&can(user,'view_prices')?'Accounts invoice review':canApproveCredits(user)&&!can(user,'scan_invoices')?'Claim approvals':'Upload & delivery'}:n);
  const availableNavigation=ordersNavigation.filter(n=>!phone||phonePaths.includes(n.path));
  // Three workspaces share one login. Overview alone does not count as Orders access.
  const workspaces=availableWorkspaces({orders:moduleOpen(user,'orders')&&ordersNavigation.some(n=>n.path!=='/overview'),kitchen:can(user,'view_kitchen_safety')&&moduleOpen(user,'kitchen'),menu:can(user,'view_menu_recipes')&&moduleOpen(user,'menu')});
  const pathWorkspace=workspaceForPath(location.pathname);
  const remembered=lastWorkspace();
  const current:WorkspaceId|null=pathWorkspace||(location.pathname!=='/'&&remembered&&workspaces.includes(remembered)?remembered:null);
  useEffect(()=>{if(pathWorkspace)rememberWorkspace(pathWorkspace);},[pathWorkspace]);
  const params=new URLSearchParams(location.search);
  const kitchenLink=(tab:string)=>{const next=new URLSearchParams();const branch=location.pathname==='/kitchen'?params.get('branch'):'';if(branch)next.set('branch',branch);next.set('tab',tab);return '/kitchen?'+next.toString();};
  const kitchenIcons:Record<string,React.ElementType>={start:Rocket,manual:BookOpen,checklists:ClipboardCheck,overview:LayoutDashboard,today:CalendarCheck,forms:BookCheck,cooking:CookingPot,cooling:Snowflake,deliveries:Truck,record:Thermometer,actions:TriangleAlert,records:ClipboardList,scores:Star,documents:FolderOpen,allergens:ShieldCheck,pack:FileText,eho:FileCheck2,setup:Wrench,waste:Trash2};
  type MenuItem={to:string;label:string;short?:string;icon:React.ElementType;active:boolean;group?:string};
  const at=(path:string)=>location.pathname===path;
  const workspaceMenu:MenuItem[]=current==='kitchen'?KITCHEN_SECTIONS.filter(t=>!t.hidden&&(!t.permission||can(user,t.permission as Permission))).map(t=>({to:kitchenLink(t.id),label:t.label,group:KITCHEN_GROUPS[t.group],short:t.id==='today'?'Daily':t.id==='forms'?'Forms':t.id==='record'?'Temps':t.id==='actions'?'Actions':undefined,icon:kitchenIcons[t.id]||CalendarCheck,active:at('/kitchen')&&(params.get('tab')||KITCHEN_HOME_TAB)===t.id}))
    :current==='menu'?MENU_SECTIONS.filter(m=>!('permission' in m)||can(user,m.permission as Permission)).map(m=>({to:'/menu?kind='+m.id,label:m.label,short:m.id==='dish'?'Dishes':m.id==='costing'?'Costing':'Preparations',icon:m.id==='dish'?BookOpen:m.id==='costing'?PoundSterling:CookingPot,active:at('/menu')&&(params.get('kind')||'dish')===m.id}))
    :current==='orders'?availableNavigation.map(n=>({to:n.path,label:n.path==='/stock'&&wasteInHaccp(user)?'Stock':n.label,icon:n.icon,active:at(n.path)}))
    :workspaces.map(id=>({to:WORKSPACES[id].home,label:WORKSPACES[id].name,icon:workspaceIcons[id],active:false}));
  const menuItems:MenuItem[]=[...workspaceMenu,...(can(user,'admin_access')&&!phone?[{to:'/settings',label:'Settings',icon:Settings2,active:at('/settings')}]:[])];
  const bottomItems:MenuItem[]=current==='orders'?workspaceMenu.filter(n=>phoneBottomPaths.includes(n.to)).map(n=>({...n,short:n.label})):current==='kitchen'?workspaceMenu.filter(n=>['Daily tasks','Cooking & reheating','More routines','HACCP forms'].includes(n.label)):current==='menu'?workspaceMenu:[];
  const homeRedirect=homeFor(workspaces);
  const mobileRedirect=phone&&!phonePaths.includes(location.pathname);
  // Keep this device's order pack fresh while online, so ordering still works if the internet drops.
  const packProducts=useAppStore(s=>s.products),packBranches=useAppStore(s=>s.branches),packSuppliers=useAppStore(s=>s.suppliers),packCategories=useAppStore(s=>s.categories);
  useEffect(()=>{if(online)scheduleOrderPackSave();},[online,packProducts,packBranches,packSuppliers,packCategories]);
  const packSavedAt=useOfflineState(s=>s.packSavedAt);
  useEffect(()=>{const changed=()=>setOnline(navigator.onLine);window.addEventListener('online',changed);window.addEventListener('offline',changed);return()=>{window.removeEventListener('online',changed);window.removeEventListener('offline',changed);};},[]);
  const navRef=useRef<HTMLElement>(null),menuRef=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(!open)return;
    const previousOverflow=document.body.style.overflow;
    document.body.style.overflow='hidden';
    const nav=navRef.current;
    nav?.querySelector<HTMLElement>('button,a')?.focus();
    const keys=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){event.preventDefault();setOpen(false);}
      if(event.key!=='Tab'||!nav)return;
      const controls=Array.from(nav.querySelectorAll<HTMLElement>('a,button')).filter(el=>el.getClientRects().length&&!el.hasAttribute('disabled'));
      const first=controls[0],last=controls[controls.length-1];
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
    };
    const wide=window.matchMedia('(min-width:1101px)');
    const resized=()=>{if(wide.matches)setOpen(false);};
    document.addEventListener('keydown',keys);wide.addEventListener('change',resized);
    return()=>{document.body.style.overflow=previousOverflow;document.removeEventListener('keydown',keys);wide.removeEventListener('change',resized);menuRef.current?.focus();};
  },[open]);
  const session=useAutoLogout();
  const pending=priceChangeNotices.filter(p=>p.status==='PENDING').length;
  return <div className={`h-app ${expanded?'is-nav-expanded':''}`}><a className="h-skip-link" href="#main-content" onClick={e=>{e.preventDefault();document.getElementById('main-content')?.focus();}}>{tr('Skip to content')}</a>{helpOpen&&<Suspense fallback={<Modal title={tr('Opening Help')} onClose={()=>setHelpOpen(false)}><p role="status">{tr('Loading Help…')}</p></Modal>}><HelpPanel owner={user?.role==='CREATOR'} page={location.pathname} onClose={()=>setHelpOpen(false)}/></Suspense>}{signOutOpen&&<SignOutConfirmation onClose={()=>setSignOutOpen(false)} onSignOut={logout}/>} {session.isWarning&&<Modal title={tr('Still working?')} onClose={session.keepAlive}><p>{tr('Your session will close in {n} seconds.',{n:session.timeLeft})}</p><p>{tr('Unsaved changes may be lost. Choose Keep working, then save your work.')}</p><Button onClick={session.keepAlive}>{tr('Keep working')}</Button></Modal>}<aside ref={navRef} id="workspace-navigation" aria-label={tr('Workspace navigation')} role={open?'dialog':undefined} aria-modal={open||undefined} className={`h-sidebar ${open?'open':''}`}><div className="h-sidebar-top"><Brand light/><button className="h-mobile-only h-icon-button" aria-label={tr('Close navigation')} onClick={()=>setOpen(false)}><X/></button></div><button type="button" className="h-rail-toggle" aria-controls="workspace-navigation" aria-expanded={expanded} aria-label={expanded?tr('Collapse menu'):tr('Expand menu')} title={expanded?tr('Collapse menu'):tr('Expand menu')} onClick={()=>setExpanded(v=>!v)}>{expanded?<PanelLeftClose size={20}/>:<PanelLeftOpen size={20}/>}<span>{expanded?tr('Collapse menu'):tr('Expand menu')}</span></button><div className="h-workspace-label">{current?WORKSPACES[current].name.toUpperCase():'YOUR WORKSPACES'}</div><nav aria-label={current?WORKSPACES[current].name+' menu':'Workspaces'} className={current?`ws-${current}`:''}>{menuItems.map(({to,label,icon:Icon,active,group},i)=><React.Fragment key={to}>{group&&group!==menuItems[i-1]?.group&&<div className="h-nav-group" role="presentation">{t(group)}</div>}<Link to={to} aria-label={t(label)} title={t(label)} aria-current={active?'page':undefined} onClick={()=>setOpen(false)} className={active?'active':''}><Icon size={19} aria-hidden="true"/><span>{t(label)}</span></Link></React.Fragment>)}</nav><div className="h-sidebar-bottom"><div className="h-account" title={user?.displayName}><span className="h-avatar">{user?.displayName.slice(0,2).toUpperCase()}</span><div><strong>{user?.displayName}</strong><small>{user?.role==='CREATOR'?tr('Workspace owner'):user?.role.replace(/_/g,' ')}</small></div></div><LanguagePicker save/><button className="h-signout" aria-label={t('Sign out')} title={t('Sign out')} onClick={()=>{setOpen(false);setSignOutOpen(true);}}><LogOut size={17} aria-hidden="true"/><span>{t('Sign out')}</span></button><AppVersion check/></div></aside>{open&&<button className="h-nav-shade" aria-label={tr('Close navigation')} onClick={()=>setOpen(false)}/>}<div className="h-workspace" {...(open?{inert:''} as any:{})}><header className="h-topbar"><div><button ref={menuRef} className="h-mobile-only h-icon-button" aria-controls="workspace-navigation" aria-expanded={open} aria-label={tr('Open navigation')} onClick={()=>setOpen(true)}><Menu/></button><span className="h-workspace-caption">{current?WORKSPACES[current].name:'HTOS'}<AppVersion check/></span>{workspaces.length>1&&<nav className="h-ws-tabs" aria-label={tr('Switch workspace')}>{workspaces.map(id=>{const Icon=workspaceIcons[id];const active=id===current;return <Link key={id} to={WORKSPACES[id].home} className={`ws-${id} ${active?'active':''}`} aria-current={active?'page':undefined} title={WORKSPACES[id].name}><Icon size={16} aria-hidden="true"/><span>{WORKSPACES[id].short}</span></Link>;})}</nav>}</div><div><button type="button" className="h-text-button" onClick={()=>setHelpOpen(true)}><CircleHelp size={18} aria-hidden="true"/> {t('Help')}</button><span className={`h-connection ${online?'':'offline'} ${quotaMessage?'limited':''}`} title={t(quotaMessage?'Database limited':online?'Connected':'Offline')}><i/>{t(quotaMessage?'Database limited':online?'Connected':'Offline')}</span><DatabaseUsageBadge usage={databaseUsage}/><span className="h-top-date">{new Date().toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'long',timeZone:'Europe/London'})}</span></div></header><div id="htos-update-notice"/>{!online&&<div className="h-notice error">{tr('You’re offline. Orders can still be confirmed and sent by text, phone or print. HACCP checks save on this device. Other changes need the internet.')}{packSavedAt&&` ${tr('Lists are this device’s copy from {time}.',{time:new Date(packSavedAt).toLocaleString('en-GB',{weekday:'short',hour:'2-digit',minute:'2-digit'})})}`}</div>}<OfflineOrdersPanel online={online}/>{quotaMessage&&<div className="h-notice error" role="alert">{quotaMessage} Previously loaded lists may be out of date. Reload after the database is available again.</div>}<main id="main-content" tabIndex={-1} className="h-content"><AppRecovery resetKey={location.pathname+location.search} onOverview={()=>navigate('/')}><Suspense fallback={<div className="h-page-loading" role="status"><span className="h-loading-dot"/>{tr('Opening this screen…')}</div>}><Routes>{mobileRedirect?<Route path="*" element={<Navigate to="/" replace/>}/>:<><Route path="/" element={homeRedirect?<Navigate to={homeRedirect} replace/>:workspaces.length?<WorkspacePicker workspaces={workspaces} name={user?.displayName} settings={can(user,'admin_access')&&!phone}/>:<Navigate to="/overview" replace/>}/><Route path="/overview" element={<Overview/>}/><Route path="/checklists" element={<Guard permission="place_orders"><Checklists/></Guard>}/><Route path="/new-order" element={<Guard permission="place_orders"><NewOrder/></Guard>}/><Route path="/orders" element={<Guard permission="view_order_history"><OrderBook/></Guard>}/><Route path="/deliveries" element={<Guard permission="view_received_orders"><OrderBook incoming/></Guard>}/><Route path="/catalogue" element={<Navigate to="/settings?tab=products" replace/>}/><Route path="/prices" element={<Navigate to="/checks" replace/>}/><Route path="/checks" element={<Guard permission="scan_invoices"><DeliveryChecks/></Guard>}/><Route path="/catalogue-prices" element={<Guard permission="view_price_changes"><PriceDesk/></Guard>}/><Route path="/kitchen" element={moduleOpen(user,'kitchen')?<Guard permission="view_kitchen_safety"><KitchenSafety/></Guard>:<EarlyAccess/>}/><Route path="/stock" element={<Guard permission="view_stock"><StockWaste/></Guard>}/><Route path="/menu" element={moduleOpen(user,'menu')?<Guard permission="view_menu_recipes"><MenuWorkspace/></Guard>:<EarlyAccess/>}/><Route path="/reports" element={<Guard permission="view_reports"><Guard permission="view_prices"><Reports/></Guard></Guard>}/><Route path="/settings" element={<Guard permission="admin_access"><Administration/></Guard>}/><Route path="*" element={<Navigate to="/" replace/>}/></>}</Routes></Suspense></AppRecovery></main>{bottomItems.length>0&&<nav className={`h-bottom-nav ${current?`ws-${current}`:""}`} aria-label={tr('Quick navigation')}>{bottomItems.map(({to,label,short,icon:Icon,active})=><Link key={to} to={to} aria-current={active?'page':undefined} className={active?'active':''}><Icon size={21}/><span>{t(short||label)}</span></Link>)}</nav>}</div></div>;
}
// Light Overview (owner, 10 Dec 2026): counts and the latest orders from the server, instead of every order from the last 45 days.
type OverviewData={drafts:number;awaiting:number;today:OrderRecord[];latest:OrderRecord[]};
function useOverviewData(enabled:boolean){
  const [data,setData]=useState<OverviewData|null>(null),[error,setError]=useState('');
  useEffect(()=>{
    if(!enabled)return;
    let live=true,last=0;
    const load=()=>{last=Date.now();api('/api/admin/workspace',{action:'overview-dashboard'}).then(d=>{if(live){setData(d as OverviewData);setError('');}}).catch(e=>{if(live)setError(e instanceof Error?e.message:String(e));});};
    // Again after your own saves, and on return to the window at most every 5 minutes. No polling.
    const focus=()=>{if(document.visibilityState==='visible'&&Date.now()-last>=5*60*1000)load();};
    const changed=(event:Event)=>{if(changeAffects('orders',changedAction(event)))load();};
    load();window.addEventListener('htos-data-changed',changed);window.addEventListener('focus',focus);
    return()=>{live=false;window.removeEventListener('htos-data-changed',changed);window.removeEventListener('focus',focus);};
  },[enabled]);
  return {data,error};
}
function Overview(){
  const {currentUser:user,branches,suppliers,products,priceChangeNotices}=useAppStore();const navigate=useNavigate(),phone=usePhoneLayout();
  const {data,error}=useOverviewData(!!user&&moduleOpen(user,'orders'));
  const visibleOrders=data?.latest||[],placed=(data?.today||[]).filter(o=>o.status==='PLACED');
  const drafts={length:data?.drafts??0},awaiting={length:data?.awaiting??0};
  const isOwner=can(user,'manage_branches');const setup=[{name:'Add your branches',detail:'Set up the locations you order for.',done:branches.length>0,to:'/settings?tab=branches'},{name:'Connect your suppliers',detail:'Add contacts and delivery preferences.',done:suppliers.length>0,to:'/settings?tab=suppliers'},{name:'Build your catalogue',detail:'Add products or import your supplier list.',done:products.length>0,to:'/settings?tab=products'}];
  return <><Heading eyebrow={tr('THE BIG PICTURE')} title={tr('Overview')} action={can(user,'place_orders')&&<div className="h-overview-actions"><Button variant="secondary" onClick={()=>navigate('/checklists')}><Printer size={18}/> {tr('Order checklist')}</Button><Button onClick={()=>navigate('/new-order')}>{tr('Place order')} <ArrowUpRight size={18}/></Button></div>}>{tr('Here’s what’s happening across your workspace.')}</Heading>{error&&<p className="h-notice error" role="alert">{error}</p>}<section className="h-metrics">{[{label:'Orders today',value:data?placed.length:'…',note:'Placed since midnight',icon:ClipboardList},{label:'Awaiting receipt',value:awaiting.length,note:'Ready to follow up',icon:Truck},{label:'Saved drafts',value:drafts.length,note:'Pick up where you left off',icon:ShoppingBag},{label:can(user,'view_prices')?'Order value today':'Active suppliers',value:can(user,'view_prices')?(data?money(placed.reduce((a,o)=>a+total(o),0)):'…'):suppliers.filter(s=>s.active).length,note:can(user,'view_prices')?'At the time of ordering':'Your supplier network',icon:TrendingUp}].map(({label,value,note,icon:Icon})=><div className="h-metric" key={label}><div><span>{tr(label)}</span><Icon size={18}/></div><strong>{value}</strong><small>{tr(note)}</small></div>)}</section>{isOwner&&setup.some(s=>!s.done)&&<section className="h-getstarted"><div><span className="h-eyebrow">{tr('MAKE IT YOURS')}</span><h2>{tr('Your workspace, ready for its first order.')}</h2><p>{tr('Start with the essentials. Your business data stays in your own HTOS database.')}</p></div><div className="h-setup-steps">{setup.map((step,i)=><button key={step.name} disabled={phone} onClick={()=>navigate(step.to)}><span className={step.done?'done':''}>{step.done?<Check size={17}/>:`0${i+1}`}</span><div><strong>{tr(step.name)}</strong><small>{tr(phone?'Open on a computer or iPad':step.detail)}</small></div><ArrowRight size={17}/></button>)}</div></section>}<div className="h-overview-grid"><Panel title={tr('Latest activity')} subtitle="Your 5 most recent orders" action={<Link className="h-text-link" to="/orders">{tr('View history')} <ArrowRight size={16}/></Link>}>{visibleOrders.length?<div className="h-activity-list">{[...visibleOrders].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,6).map(order=><div className="h-activity-entry" key={order.id}><Link to={`/orders?order=${order.id}`}><span className="h-activity-icon"><ShoppingBag size={19}/></span><div><strong>{order.supplierNameSnapshot}</strong><small>{order.branchNameSnapshot} · {day(order.createdAt)} · #{shortId(order.id)}</small></div></Link><div className="h-activity-status"><EmailStatus order={order}/>{order.status==='PLACED'&&order.emailStatus!=='SENT'&&<OrderEmail order={order}/>}</div></div>)}</div>:<Empty title={tr('A fresh start')}>{can(user,'manage_products')?tr('Your first order will appear here. Set up your catalogue, then place an order when you’re ready.'):tr('Your orders will appear here. Tap Place order to start one.')}</Empty>}</Panel><Panel title={tr('On your radar')} subtitle="A little clarity for your day"><div className="h-radar"><Link to="/orders?status=DRAFT"><span>{tr('Orders to finish')}</span><b>{drafts.length}</b><ArrowUpRight size={17}/></Link>{can(user,'view_received_orders')&&user&&incomingSupplierBranches(user,branches).length>0&&<Link to="/deliveries"><span>{tr('Deliveries to receive')}</span><b>{awaiting.length}</b><ArrowUpRight size={17}/></Link>}{can(user,'view_price_changes')&&(phone?<p className="h-radar-note"><span>{tr('Catalogue price approvals')}<small>{tr('Open on a computer or iPad')}</small></span><b>{priceChangeNotices.filter(p=>p.status==='PENDING').length}</b></p>:<Link to="/catalogue-prices"><span>{tr('Catalogue price approvals')}</span><b>{priceChangeNotices.filter(p=>p.status==='PENDING').length}</b><ArrowUpRight size={17}/></Link>)}{can(user,'scan_invoices')&&<Link to="/checks"><span>{tr('Deliveries to report')}</span><ArrowUpRight size={17}/></Link>}</div><div className="h-tip"><span>{tr('GOOD TO KNOW')}</span><p>{tr('Order prices are saved when you place an order, so later catalogue changes don’t change your history.')}</p></div></Panel></div></>;
}
export default function HtosApp(){return <HtosRouter><Session/></HtosRouter>;}

