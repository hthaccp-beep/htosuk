import React from 'react';
import {Link} from 'react-router-dom';
import {ArrowRight,ChefHat,ShoppingBag,Thermometer} from 'lucide-react';
import {Heading} from './ui';
import {WORKSPACES,lastWorkspace,type WorkspaceId} from './workspaces';

export const workspaceIcons:Record<WorkspaceId,React.ElementType>={orders:ShoppingBag,kitchen:Thermometer,menu:ChefHat};

export function WorkspacePicker({workspaces,name,settings}:{workspaces:WorkspaceId[];name?:string;settings:boolean}){
  const last=lastWorkspace();
  const hour=Number(new Date().toLocaleString('en-GB',{hour:'numeric',hour12:false,timeZone:'Europe/London'}));
  const greeting=hour<12?'Good morning':hour<18?'Good afternoon':'Good evening';
  return <div className="h-picker">
    <Heading eyebrow={(name?`${greeting}, ${name.split(' ')[0]}`:greeting).toUpperCase()} title="Where would you like to work?">Choose a workspace. You can switch at any time from the top of the menu.</Heading>
    <div className="h-picker-cards">{workspaces.map(id=>{const w=WORKSPACES[id],Icon=workspaceIcons[id];return <Link key={id} to={w.home} className={`h-picker-card ws-${id}`}>
      <span className="h-picker-icon"><Icon size={24} aria-hidden="true"/></span>
      <strong>{w.name}</strong>
      <small>{w.description}</small>
      <span className="h-picker-open">{last===id&&<em>Last used</em>}Open {w.short} <ArrowRight size={16} aria-hidden="true"/></span>
    </Link>;})}</div>
    {settings&&<p className="h-picker-foot">Staff, branches, suppliers and products are shared by all workspaces. Manage them in <Link to="/settings">Settings</Link>.</p>}
  </div>;
}
