import React, {useEffect, useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {Link2, RefreshCw, Unplug} from 'lucide-react';
import {useAppStore} from '../../store';
import {Button, Empty, Panel, Tag, api, day, useAction} from './ui';

type Location = {id: string; name: string; status: string; address: string};
type Status = {configured: boolean; connected: boolean; redirectUrl: string; scopes: string[];
  settings: null | {merchantName: string; locations: Location[]; branchByLocation: Record<string, string>; connectedAt: string; connectedByName: string; checkedAt: string}};
const RESULT: Record<string, [string, string]> = {
  connected: ['', 'Square is connected. Match each Square location to its HTOS branch below.'],
  declined: ['error', 'Square was not connected because access was declined in Square.'],
  expired: ['error', 'The Square sign-in took too long or was opened twice. Choose Connect Square again.'],
  'not-configured': ['error', 'The Square app settings are missing in Vercel. Add them, redeploy, then connect again.'],
  failed: ['error', 'Square could not be connected. Choose Connect Square to try again.'],
};

/** Settings → Square tills (owner, 6 Dec 2026): read-only link to Square for Restaurants, step 1 of option A. */
export function SquareSettings() {
  const store = useAppStore(), action = useAction(), [params] = useSearchParams();
  const [status, setStatus] = useState<Status | null>(null);
  const load = () => action.run(async () => setStatus(await api('/api/admin/workspace', {action: 'square-status'})), '');
  useEffect(() => {void load();}, []);
  const result = RESULT[params.get('square') || ''];
  const branches = store.branches.filter(b => b.active);
  const settings = status?.settings;
  const matched = settings ? Object.keys(settings.branchByLocation).length : 0;
  return <div className="h-system-workspace">
    {result && <div className={`h-notice ${result[0]}`} role="status">{result[1]}</div>}
    <Panel title="Square tills" subtitle="Read-only link to your Square for Restaurants account, so HTOS can use each branch's dish sales">
      <div className="h-settings-body">
        {action.feedback}
        {!status ? <p role="status">Checking the Square connection…</p>
          : !status.configured ? <>
            <p>HTOS needs a Square app before it can connect. In Square's Developer Console:</p>
            <ol className="h-square-steps">
              <li>Create an application called <strong>HTOS</strong>.</li>
              <li>Open <strong>OAuth</strong>, switch to <strong>Production</strong>, and set the Redirect URL to <code>{status.redirectUrl}</code>.</li>
              <li>In Vercel, add <code>SQUARE_APPLICATION_ID</code> and <code>SQUARE_APPLICATION_SECRET</code> for Production, then redeploy.</li>
            </ol>
            <p className="h-muted">Never paste the application secret into a chat or email.</p>
          </> : !status.connected ? <>
            <p>Connecting opens Square. Sign in with the Hare &amp; Tortoise owner account and approve. HTOS asks only to read: {status.scopes.map(s => s.toLowerCase().replace(/_/g, ' ')).join(', ')}. It cannot change anything in Square.</p>
            <Button busy={action.busy} onClick={() => action.run(async () => {const r = await api('/api/admin/workspace', {action: 'square-connect-start'}); window.location.assign(r.url);}, 'Opening Square…')}><Link2 size={16}/> Connect Square</Button>
          </> : settings ? <>
            <div className="h-mini-stats"><div><span>Square account</span><strong>{settings.merchantName || 'Connected'}</strong></div>
              <div><span>Connected</span><strong>{day(settings.connectedAt)}</strong></div>
              <div><span>Branches matched</span><strong>{matched} of {settings.locations.filter(l => l.status === 'ACTIVE').length}</strong></div></div>
            {settings.locations.length ? <div className="h-table-wrap"><table className="h-table"><thead><tr><th>Square location</th><th>Status</th><th>HTOS branch</th></tr></thead>
              <tbody>{settings.locations.map(l => <tr key={l.id}><td><strong>{l.name}</strong><small>{l.address || l.id}</small></td>
                <td><Tag tone={l.status === 'ACTIVE' ? 'green' : ''}>{l.status === 'ACTIVE' ? 'Active' : 'Inactive'}</Tag></td>
                <td><select aria-label={`HTOS branch for ${l.name}`} value={settings.branchByLocation[l.id] || ''} disabled={action.busy}
                  onChange={e => action.run(async () => {const r = await api('/api/admin/workspace', {action: 'square-branch-match', locationId: l.id, branchId: e.target.value}); setStatus({...status, settings: r.settings});}, 'Branch match saved.')}>
                  <option value="">Not matched</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></td></tr>)}</tbody></table></div>
              : <Empty title="No Square locations found">Choose Refresh after adding locations in Square.</Empty>}
            <p className="h-muted">Locations last read {day(settings.checkedAt)}. Connected by {settings.connectedByName}. Dish sales import is the next step.</p>
            <div className="h-actions">
              <Button variant="secondary" busy={action.busy} onClick={() => action.run(async () => {const r = await api('/api/admin/workspace', {action: 'square-locations-refresh'}); setStatus({...status, settings: r.settings});}, 'Locations refreshed from Square.')}><RefreshCw size={16}/> Refresh locations</Button>
              <Button variant="danger" busy={action.busy} onClick={() => action.run(async () => {await api('/api/admin/workspace', {action: 'square-disconnect'}); await load();}, 'Square disconnected.')}><Unplug size={16}/> Disconnect</Button>
            </div>
          </> : <p>Connected. <Button variant="quiet" onClick={() => action.run(async () => {const r = await api('/api/admin/workspace', {action: 'square-locations-refresh'}); setStatus({...status, settings: r.settings});}, '')}>Read locations</Button></p>}
      </div>
    </Panel>
  </div>;
}
