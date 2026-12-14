import React, {useState} from 'react';
import {useAppStore} from '../../store';
import type {Branch} from '../../types';

/**
 * Departments, opening days and closing times for a branch (owner, 9 Dec 2026). Kept on the branch so Orders,
 * HACCP and Menu share them. HACCP uses them to show only this branch's departments, to skip closed days, and to
 * mark checks not done by closing time as missed.
 */
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
type Hours = NonNullable<Branch['openingHours']>;
const defaultHours = (): Hours => DAYS.map(() => ({closed: false, open: '', close: ''}));
const input = 'border border-gray-300 rounded-lg p-2 text-sm outline-none focus:ring-2 focus:ring-brand-500';

export function BranchDays({branch, onChange}: {branch: Branch; onChange: (b: Branch) => void}) {
  const departments = useAppStore(s => s.departments).filter(d => !d.archived).sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));
  const [newDate, setNewDate] = useState('');
  const chosen = branch.haccpDepartmentIds?.length ? branch.haccpDepartmentIds : departments.map(d => d.id);
  const hours = branch.openingHours?.length === 7 ? branch.openingHours : defaultHours();
  const setHours = (i: number, patch: Partial<Hours[number]>) => onChange({...branch, openingHours: hours.map((h, j) => j === i ? {...h, ...patch} : h)});
  const toggleDept = (id: string, on: boolean) => {
    const next = on ? [...new Set([...chosen, id])] : chosen.filter(x => x !== id);
    onChange({...branch, haccpDepartmentIds: next.length === departments.length ? [] : next});
  };
  const closed = branch.closedDates || [];
  return <div className="space-y-4 border border-gray-200 rounded-xl p-4" aria-label="Departments and opening hours">
    <div>
      <div className="text-xs font-bold text-gray-500 uppercase mb-2">Departments at this branch</div>
      {departments.length ? <div className="flex flex-wrap gap-3">{departments.map(d => <label key={d.id} className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={chosen.includes(d.id)} disabled={chosen.length === 1 && chosen.includes(d.id)} onChange={e => toggleDept(d.id, e.target.checked)} /> {d.name}</label>)}</div>
        : <p className="text-xs text-gray-500">No departments yet. Add them in Settings › Locations › Departments.</p>}
      <p className="text-xs text-gray-500 mt-1">HACCP shows only these departments for this branch, for example no Bar at a takeaway.{chosen.length === 1 && ' The last ticked department is greyed because a branch needs at least one.'} To add a department to this list, go to Settings › Locations › Departments.</p>
    </div>
    <div>
      <div className="text-xs font-bold text-gray-500 uppercase mb-2">Opening hours</div>
      <div className="space-y-1.5">{DAYS.map((day, i) => <div key={day} className="flex flex-wrap items-center gap-2 text-sm">
        <span className="w-24">{day}</span>
        <label className="flex items-center gap-1"><input type="checkbox" checked={hours[i].closed} onChange={e => setHours(i, {closed: e.target.checked})} /> Closed</label>
        {!hours[i].closed && <>
          <input aria-label={`${day} opens`} type="time" value={hours[i].open} onChange={e => setHours(i, {open: e.target.value})} className={input} />
          <span>to</span>
          <input aria-label={`${day} closes`} type="time" value={hours[i].close} onChange={e => setHours(i, {close: e.target.value})} className={input} />
        </>}
      </div>)}</div>
      <p className="text-xs text-gray-500 mt-1">No HACCP checks are due on closed days. A check not done by closing time shows as missed. Leave the times blank to keep the day open until midnight.</p>
    </div>
    <div>
      <div className="text-xs font-bold text-gray-500 uppercase mb-2">Closed on these dates</div>
      <div className="flex flex-wrap gap-2 mb-2">{closed.map(d => <span key={d} className="inline-flex items-center gap-1 bg-gray-100 rounded-lg px-2 py-1 text-xs">{new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'})}
        <button type="button" aria-label={`Remove ${d}`} onClick={() => onChange({...branch, closedDates: closed.filter(x => x !== d)})}>×</button></span>)}</div>
      <div className="flex gap-2"><input aria-label="Closed date" type="date" value={newDate} onChange={e => setNewDate(e.target.value)} className={input} />
        <button type="button" disabled={!newDate || closed.includes(newDate)} onClick={() => { onChange({...branch, closedDates: [...closed, newDate].sort()}); setNewDate(''); }} className="px-3 py-1.5 text-sm font-bold rounded-lg bg-gray-100 hover:bg-gray-200 disabled:opacity-50">Add date</button></div>
      <p className="text-xs text-gray-500 mt-1">For example Christmas Day, or a closure for works.</p>
    </div>
  </div>;
}
