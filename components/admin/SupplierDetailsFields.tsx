import React, {useState} from 'react';
import type {Branch, DeliverySlot, DeliverySlotSettings, Supplier} from '../../types';
import {DELIVERY_SLOTS, deliverySlotNames, describeDeliveryRules, slotsFromNote} from '../../utils/deliveryScheduler';
import './supplier-details.css';

type Section = 'details' | 'ordering' | 'branches';
// Keep an empty amount while typing; convert it to zero only when saving.
export type SupplierDetailsDraft = Omit<Supplier, 'minimumOrderAmount'> & {minimumOrderAmount?: number | ''};
const sections: {id: Section; label: string}[] = [
  {id: 'details', label: 'Details'}, {id: 'ordering', label: 'Ordering'}, {id: 'branches', label: 'Branches'},
];

const slotDefaults: Record<DeliverySlot, {cutoff: string; daysBefore: number}> = {AM: {cutoff: '22:00', daysBefore: 1}, PM: {cutoff: '11:00', daysBefore: 0}};

type BranchSlotMode = 'default' | 'own' | 'off'; // 'off' = AM only, no PM at this branch
const offSlots = (): DeliverySlotSettings => ({AM: {enabled: false, ...slotDefaults.AM}, PM: {enabled: false, ...slotDefaults.PM}});
/** Stored for a branch without PM delivery; AM keeps following the supplier's times. */
const noPmSlots = (): DeliverySlotSettings => ({PM: {enabled: false, ...slotDefaults.PM}});
/** Reuses the per-branch delivery times map: no entry = supplier times, entry with a time on = own times, entry with nothing on = AM only (no PM). */
const branchSlotMode = (supplier: SupplierDetailsDraft, branchId: string): BranchSlotMode => {
  const own = supplier.deliverySlots?.[branchId];
  return !own ? 'default' : Object.values(own).some(rule => rule?.enabled) ? 'own' : 'off';
};
function setBranchSlotMode(supplier: SupplierDetailsDraft, branchId: string, mode: BranchSlotMode): Partial<SupplierDetailsDraft> {
  const all = {...supplier.deliverySlots};
  if (mode === 'default') delete all[branchId];
  else if (mode === 'off') all[branchId] = noPmSlots();
  else {
    const copy: DeliverySlotSettings = JSON.parse(JSON.stringify(all.default || offSlots()));
    if (!Object.values(copy).some(rule => rule?.enabled)) { copy.AM = {enabled: true, ...slotDefaults.AM}; copy.PM = {enabled: true, ...slotDefaults.PM}; }
    all[branchId] = copy;
  }
  return {deliverySlots: all};
}

/** AM and PM delivery times, each with its own order cut-off. */
function DeliveryTimes({value, onChange, label}: {value: DeliverySlotSettings; onChange: (value: DeliverySlotSettings) => void; label: string}) {
  return <div className="supplier-slots">
    {DELIVERY_SLOTS.map(slot => {
      const rule = value[slot] || {enabled: false, ...slotDefaults[slot]};
      const set = (patch: Partial<typeof rule>) => onChange({...value, [slot]: {...rule, ...patch}});
      return <div className="supplier-slot" key={slot}>
        <label className="supplier-check"><input type="checkbox" aria-label={`${deliverySlotNames[slot]} delivery${label}`} checked={rule.enabled} onChange={e => set({enabled: e.target.checked})}/>{deliverySlotNames[slot]} delivery</label>
        <div className="supplier-slot-rule" aria-disabled={!rule.enabled}>
          <span>Order by</span>
          <input type="time" aria-label={`${deliverySlotNames[slot]} cut-off time${label}`} required={rule.enabled} disabled={!rule.enabled} value={rule.cutoff} onChange={e => set({cutoff: e.target.value})}/>
          <select aria-label={`${deliverySlotNames[slot]} cut-off day${label}`} disabled={!rule.enabled} value={rule.daysBefore} onChange={e => set({daysBefore: Number(e.target.value)})}>
            <option value={0}>the same day</option><option value={1}>the day before</option><option value={2}>2 days before</option><option value={3}>3 days before</option>
          </select>
        </div>
      </div>;
    })}
  </div>;
}

/** Presentation only: all edits remain in the parent's protected supplier draft. */
export function SupplierDetailsFields({supplier, branches, onChange, disabled}: {
  supplier: SupplierDetailsDraft; branches: Branch[]; onChange: (supplier: SupplierDetailsDraft) => void; disabled: boolean;
}) {
  const [section, setSection] = useState<Section>('details');
  const change = (patch: Partial<SupplierDetailsDraft>) => onChange({...supplier, ...patch});
  const allBranches = supplier.allBranches ?? true;
  const minimum = supplier.minimumOrderAmount || 0;
  const money = (value: number) => new Intl.NumberFormat('en-GB', {style: 'currency', currency: 'GBP'}).format(value);
  // Native validation still reaches required/invalid fields in another section.
  const revealInvalid = (event: React.InvalidEvent<HTMLFieldSetElement>) => {
    const target = event.target as unknown;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement)) return;
    const panel = target.closest<HTMLElement>('[data-supplier-section]');
    if (panel?.hidden || target.closest('details:not([open])')) {
      event.preventDefault();
      if (panel) setSection(panel.dataset.supplierSection as Section);
      let parent = target.parentElement;
      while (parent) { if (parent instanceof HTMLDetailsElement) parent.open = true; parent = parent.parentElement; }
      requestAnimationFrame(() => {target.focus(); target.reportValidity();});
    }
  };
  return <>
    <nav className="supplier-sections" aria-label="Supplier sections">
      {sections.map(item => <button key={item.id} type="button" aria-pressed={section === item.id} aria-controls={`supplier-section-${item.id}`} disabled={disabled} onClick={() => setSection(item.id)}>{item.label}</button>)}
    </nav>
    <fieldset disabled={disabled} onInvalidCapture={revealInvalid} className="supplier-fields">
      <section id="supplier-section-details" data-supplier-section="details" hidden={section !== 'details'}>
        <h4>Name and contact</h4>
        <div className="supplier-grid">
          <label className="supplier-wide">Supplier name<input aria-label="Supplier name" required value={supplier.name} onChange={e => change({name: e.target.value})}/></label>
          <label className="supplier-wide">Order email addresses<textarea aria-label="Order Email(s)" rows={2} value={supplier.email || ''} onChange={e => change({email: e.target.value})} placeholder="orders@example.com, accounts@example.com"/><small>Separate addresses with commas. These receive the order.</small></label>
          <label>Sales contact<input aria-label="Contact name" value={supplier.contactName || ''} onChange={e => change({contactName: e.target.value})}/></label>
          <label>Contact phone<input aria-label="Phone" type="tel" value={supplier.contactPhone || ''} onChange={e => change({contactPhone: e.target.value})}/></label>
        </div>
        <label className="supplier-check supplier-status"><input type="checkbox" checked={supplier.active ?? true} onChange={e => change({active: e.target.checked})}/>Supplier active</label>
      </section>
      <section id="supplier-section-ordering" data-supplier-section="ordering" hidden={section !== 'ordering'}>
        <h4>Ordering defaults</h4>
        <p>Used by every branch unless you enter a different value under Branches.</p>
        <div className="supplier-grid">
          <label>Account code<input aria-label="Global account code" value={supplier.globalAccountCode || ''} onChange={e => change({globalAccountCode: e.target.value})} placeholder="Optional"/></label>
          <label>Minimum order · £ excl. VAT<input aria-label="Default minimum order amount" type="number" min="0" max="1000000" step="0.01" value={supplier.minimumOrderAmount ?? 0} onChange={e => change({minimumOrderAmount: e.target.value === '' ? '' : Number(e.target.value)})}/><small>Blank or 0 means no minimum. Below-minimum orders can still be sent and are flagged in Order history.</small></label>
          <label className="supplier-wide">Delivery instructions<input aria-label="Default schedule" value={supplier.deliverySchedules?.default || ''} onChange={e => change({deliverySchedules: {...supplier.deliverySchedules, default: e.target.value}})} placeholder="e.g. Order by 10 pm for next-day delivery"/><small>{Object.values(supplier.deliverySlots?.default || {}).some(rule => rule?.enabled) ? 'A note shown to staff when they order. The cut-offs come from Delivery times below.' : 'A note shown to staff when they order. Set delivery-day restrictions under Branches.'}</small></label>
          <div className="supplier-wide supplier-delivery-times">
            <strong>Delivery times and cut-offs</strong>
            <small>Switch on each delivery the supplier offers. Staff can only choose a delivery before its cut-off. Leave both off to keep one next-day delivery.</small>
            <DeliveryTimes label="" value={supplier.deliverySlots?.default || {}} onChange={value => change({deliverySlots: {...supplier.deliverySlots, default: value}})}/>
            {(() => { const found = slotsFromNote(supplier.deliverySchedules?.default); return found && !supplier.deliverySlots?.default ? <button type="button" className="h-button secondary supplier-use-note" onClick={() => change({deliverySlots: {...supplier.deliverySlots, default: found}})}>Use the times in the note above</button> : null; })()}
            {!!supplier.deliverySlots?.default?.PM?.enabled && (() => {
              const listed = branches.filter(b => allBranches || (supplier.availableBranchIds || []).includes(b.id));
              const using = listed.filter(b => branchSlotMode(supplier, b.id) !== 'off');
              return <fieldset className="supplier-slot-branches">
                <legend>Branches that use PM delivery</legend>
                <small>Morning (AM) delivery is used at every branch. Untick a branch that cannot have afternoon (PM) delivery. {using.length} of {listed.length} branches use PM.</small>
                <div>{listed.map(b => {
                  const mode = branchSlotMode(supplier, b.id);
                  return <label key={b.id} className="supplier-check"><input type="checkbox" aria-label={`Use PM delivery at ${b.name}`} checked={mode !== 'off'} onChange={e => change(setBranchSlotMode(supplier, b.id, e.target.checked ? 'default' : 'off'))}/>{b.name}{mode === 'own' && <small> · own times</small>}</label>;
                })}</div>
                <div className="supplier-slot-branches-actions"><button type="button" className="h-button secondary" onClick={() => change({deliverySlots: Object.fromEntries(Object.entries(supplier.deliverySlots || {}).filter(([key]) => key === 'default' || branchSlotMode(supplier, key) === 'own'))})}>Tick all</button><button type="button" className="h-button secondary" onClick={() => { let next: SupplierDetailsDraft = supplier; for (const b of listed) next = {...next, ...setBranchSlotMode(next, b.id, 'off')}; change({deliverySlots: next.deliverySlots}); }}>Untick all</button></div>
              </fieldset>;
            })()}
            <p className="supplier-reads-as" role="status"><b>HTOS uses:</b> {describeDeliveryRules(supplier as Supplier)}{supplier.deliverySlots?.default?.PM?.enabled ? ' (PM at ticked branches only)' : ''}</p>
          </div>
          <label>Send orders by<select aria-label="Preferred method" value={supplier.preferredMethod || 'EMAIL'} onChange={e => change({preferredMethod: e.target.value as Supplier['preferredMethod']})}><option value="EMAIL">Email only</option><option value="WHATSAPP">WhatsApp only</option><option value="BOTH">Email and WhatsApp</option></select></label>
          {(supplier.preferredMethod === 'WHATSAPP' || supplier.preferredMethod === 'BOTH') && <label>WhatsApp number<input aria-label="WhatsApp Number (Required)" type="tel" required value={supplier.mobileNumber || ''} onChange={e => change({mobileNumber: e.target.value})}/><small>Required for WhatsApp orders.</small></label>}
          {(() => { const linked = branches.find(b => b.id === supplier.linkedBranchId); return <div className="supplier-wide supplier-type-note" role="note" aria-label="Supplier type"><strong>Supplier type: {supplier.linkedBranchId ? `Internal${linked ? ` (${linked.name})` : ''}` : 'External supplier'}</strong>
            <small>{supplier.linkedBranchId ? 'HTOS made this supplier because the branch has “Acts as Supplier” ticked. To stop it, untick that box on the branch under Settings › Branches.' : 'To let one branch supply the others, tick “Acts as Supplier” on that branch under Settings › Branches. HTOS then adds its supplier here for you.'}</small></div>; })()}
        </div>
      </section>
      <section id="supplier-section-branches" data-supplier-section="branches" hidden={section !== 'branches'}>
        <h4>Branch access and exceptions</h4>
        <label className="supplier-check"><input type="checkbox" checked={allBranches} onChange={e => change({allBranches: e.target.checked, availableBranchIds: e.target.checked ? [] : (supplier.availableBranchIds || [])})}/>Available at all branches</label>
        <p>{allBranches ? 'All branches are included. Open a branch only if its details differ.' : 'Tick the branches that can order. Open a branch to change its details.'} Admins and General Managers can order from all active suppliers across branches.</p>
        <p className="supplier-default-note">Blank fields use the supplier default. Minimum order: <strong>{money(minimum)}</strong>. Enter 0 for no minimum.</p>
        <div className="supplier-branch-list" aria-label="Serviced branches">
          {branches.map(branch => {
            const included = allBranches || (supplier.availableBranchIds || []).includes(branch.id);
            const code = supplier.branchAccountCodes?.[branch.id];
            const amount = supplier.branchMinimumOrderAmounts?.[branch.id];
            const schedule = supplier.deliverySchedules?.[branch.id];
            const days = supplier.deliveryRules?.[branch.id] || [];
            const branchSlots = supplier.deliverySlots?.[branch.id];
            const custom = !!code || amount !== undefined || !!schedule || days.length > 0 || !!branchSlots;
            return <div className="supplier-branch-row" key={branch.id}>
              {!allBranches && <label className="supplier-branch-access"><input type="checkbox" aria-label={`Allow orders from ${branch.name}`} checked={included} onChange={e => {
                const ids = supplier.availableBranchIds || [];
                change({availableBranchIds: e.target.checked ? [...ids, branch.id] : ids.filter(id => id !== branch.id)});
              }}/></label>}
              <details>
                <summary><span><strong>{branch.name}</strong><small>{branch.code}{!included ? ' · Not selected' : ''} · {custom ? 'Custom settings' : 'Uses defaults'}</small></span><span className="supplier-branch-minimum">{money(amount ?? minimum)}<small>Minimum</small></span></summary>
                <div className="supplier-branch-fields">
                  <div className="supplier-grid">
                    <label>Account code<input aria-label={`Account code for ${branch.name}`} value={code || ''} placeholder={supplier.globalAccountCode ? `Default: ${supplier.globalAccountCode}` : 'Use default'} onChange={e => change({branchAccountCodes: {...supplier.branchAccountCodes, [branch.id]: e.target.value}})}/></label>
                    <label>Minimum order · £ excl. VAT<input aria-label={`Minimum order for ${branch.name}`} type="number" min="0" max="1000000" step="0.01" value={amount ?? ''} placeholder={`Default: ${money(minimum)}`} onChange={e => {
                      const amounts = {...supplier.branchMinimumOrderAmounts};
                      if (e.target.value === '') delete amounts[branch.id]; else amounts[branch.id] = Number(e.target.value);
                      change({branchMinimumOrderAmounts: amounts});
                    }}/></label>
                    <label className="supplier-wide">Delivery instructions<input aria-label={`Delivery instructions for ${branch.name}`} value={schedule || ''} placeholder={supplier.deliverySchedules?.default ? `Default: ${supplier.deliverySchedules.default}` : 'Use default'} onChange={e => change({deliverySchedules: {...supplier.deliverySchedules, [branch.id]: e.target.value}})}/></label>
                  </div>
                  <fieldset className="supplier-days"><legend>Allowed delivery days</legend><div>{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((label, day) => <label key={day}><input type="checkbox" aria-label={`${label} delivery for ${branch.name}`} checked={days.includes(day)} onChange={e => {
                    const rules = {...supplier.deliveryRules};
                    const next = e.target.checked ? [...days, day] : days.filter(d => d !== day);
                    if (next.length) rules[branch.id] = next; else delete rules[branch.id];
                    change({deliveryRules: rules});
                  }}/>{label}</label>)}</div><small>No days ticked means no weekday restriction.</small></fieldset>
                  <div className="supplier-delivery-times">
                    {(() => { const mode = branchSlotMode(supplier, branch.id); const pmOn = !!supplier.deliverySlots?.default?.PM?.enabled; return <div className="supplier-slot-mode">
                      <small>{mode === 'own' ? 'This branch has its own delivery times.' : !pmOn ? 'Uses the supplier’s delivery times.' : mode === 'off' ? 'AM delivery only. PM is unticked for this branch under Ordering › Branches that use PM delivery.' : 'Uses the supplier’s AM and PM times. To stop PM here, untick this branch under Ordering › Branches that use PM delivery.'}</small>
                      <label className="supplier-check"><input type="checkbox" aria-label={`Different delivery times for ${branch.name}`} checked={mode === 'own'} onChange={e => change(setBranchSlotMode(supplier, branch.id, e.target.checked ? 'own' : 'default'))}/>Different times for this branch</label>
                    </div>; })()}
                    {branchSlotMode(supplier, branch.id) === 'own' && <DeliveryTimes label={` for ${branch.name}`} value={branchSlots!} onChange={value => change({deliverySlots: {...supplier.deliverySlots, [branch.id]: value}})}/>}
                    <p className="supplier-reads-as"><b>HTOS uses:</b> {describeDeliveryRules(supplier as Supplier, branch.id)}</p>
                  </div>
                </div>
              </details>
            </div>;
          })}
          {branches.length === 0 && <p>No branches are available.</p>}
        </div>
      </section>
    </fieldset>
  </>;
}
