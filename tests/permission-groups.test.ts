import test from 'node:test';
import assert from 'node:assert/strict';
import {AVAILABLE_PERMISSIONS} from '../constants.ts';
import {PERMISSION_GROUPS,ROLE_TEMPLATES,tickState,toggleTick} from '../shared/permission-groups.ts';

const grouped=PERMISSION_GROUPS.flatMap(g=>g.ticks.flatMap(t=>t.ids));
test('every permission the app offers sits under exactly one grouped tick, and no tick names an unknown permission',()=>{
  const offered=AVAILABLE_PERMISSIONS.map(p=>p.id as string);
  assert.deepEqual([...grouped].sort(),[...offered].sort());
  assert.equal(new Set(grouped).size,grouped.length);
});
test('fewer boxes than stored permissions',()=>{
  const boxes=PERMISSION_GROUPS.reduce((n,g)=>n+g.ticks.length,0);
  assert.ok(boxes<AVAILABLE_PERMISSIONS.length);assert.equal(boxes,39);
});
test('a grouped tick turns all its permissions on or off and leaves the others alone',()=>{
  const place=PERMISSION_GROUPS[0].ticks[0];
  assert.equal(tickState(place,['view_prices']),'off');
  const on=toggleTick(place,['view_prices']);
  assert.equal(tickState(place,on),'on');assert.ok(on.includes('view_prices'));
  assert.deepEqual(toggleTick(place,on),['view_prices']);
});
test('a role saved with only part of a grouped tick shows as partly on, and one press completes it',()=>{
  const place=PERMISSION_GROUPS[0].ticks[0];
  assert.equal(tickState(place,['place_orders','create_orders']),'partly');
  assert.equal(tickState(place,toggleTick(place,['place_orders','create_orders'])),'on');
});
test('ready-made roles only use permissions the app offers; staff and HACCP-only never get prices or Settings',()=>{
  for(const t of ROLE_TEMPLATES)for(const id of t.ids)assert.ok(grouped.includes(id),`${t.id}: ${id}`);
  for(const id of ['kitchen','haccp']){const t=ROLE_TEMPLATES.find(x=>x.id===id)!;assert.equal(t.ids.includes('view_prices'),false);assert.equal(t.ids.includes('admin_access'),false);}
});
