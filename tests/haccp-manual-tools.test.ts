import test from 'node:test';
import assert from 'node:assert/strict';
import {STARTER_MANUAL} from '../shared/haccp-manual-starter.ts';
import {applyReplacement,diffText,limitsCheck,manualMentions,pageSuggestions,splitSuggestions,suggestedReplacement,suggestionsToNotes} from '../shared/haccp-manual-tools.ts';
import {manualPrintHtml} from '../app/htos/KitchenManual.tsx';

test('suggested updates split into one item each and exact changes can be applied', () => {
  assert.deepEqual(splitSuggestions('Fix "pets" to "pests". Reheat to 75°C (now 82°C on p.10). Add the E. coli O157 two-stage clean.\nCheck the team.'),
    ['Fix "pets" to "pests".','Reheat to 75°C (now 82°C on p.10).','Add the E. coli O157 two-stage clean.','Check the team.']);
  const items = pageSuggestions({reviewNotes:'One. Two.'});
  assert.deepEqual(items.map(s=>[s.id,s.status]),[['s1','OPEN'],['s2','OPEN']]);
  assert.equal(suggestionsToNotes([{...items[0],status:'DONE'},items[1]]),'Two.');
  const r = suggestedReplacement('Fix "free from pets" to "free from pests".')!;
  assert.deepEqual(r,{from:'free from pets',to:'free from pests'});
  assert.equal(applyReplacement('Keep it free from pets at all times.',r),'Keep it free from pests at all times.');
  assert.equal(applyReplacement('No match here.',r),null);
  assert.equal(suggestedReplacement('Add a complaint log.'),null);
  // Every exact change in the starter manual can be applied to its page.
  for (const p of STARTER_MANUAL) for (const s of splitSuggestions(p.reviewNotes)) { const x = suggestedReplacement(s); if (x) assert.ok(applyReplacement(p.body,x)!=null,`${p.id}: ${x.from}`); }
});

test('comparing versions marks added and removed words, and long pages stay quick', () => {
  assert.deepEqual(diffText('Keep hot food at 65°C or above.','Keep hot food at 63°C or above.'),
    [{kind:'same',text:'Keep hot food at '},{kind:'removed',text:'65°C'},{kind:'added',text:'63°C'},{kind:'same',text:' or above.'}]);
  assert.deepEqual(diffText('same','same'),[{kind:'same',text:'same'}]);
  assert.deepEqual(diffText('','new'),[{kind:'added',text:'new'}]);
  const long = Array.from({length:6000},(_,i)=>`line ${i} words here`).join('\n');
  const started = Date.now();
  const parts = diffText(long,long.replace('line 3000 words','line 3000 changed words'));
  assert.ok(Date.now()-started<3000);
  assert.equal(parts.filter(p=>p.kind==='added').map(p=>p.text).join(''),'changed ');
  // Joining the kept and added parts always rebuilds the new text.
  assert.equal(parts.filter(p=>p.kind!=='removed').map(p=>p.text).join(''),long.replace('line 3000 words','line 3000 changed words'));
});

test('limits check finds the manual numbers, flags conflicts and never treats blanks as a match', () => {
  const found = manualMentions(STARTER_MANUAL);
  const values = (k:string) => [...new Set(found.filter(m=>m.key===k).map(m=>m.value))].sort((a,b)=>a-b);
  assert.deepEqual(values('hotHold'),[60,63,65],'the conflicting hot holding temperatures are all found');
  assert.ok(values('cooking').includes(75));
  assert.deepEqual(values('reheating'),[82]);
  assert.ok(values('ricePh').includes(4.3) && !values('ricePh').includes(4.01),'pH meter buffers are not rice limits');
  assert.ok(values('coldHold').includes(4),'a 1-4°C range counts as its warmer end');
  assert.ok(!values('coldHold').includes(1));
  assert.deepEqual(values('freezer'),[-18]);
  const blank = {cookingMin:null,reheatingMin:null,hotHoldMin:null,coldHoldMax:null,coolingTargetMax:null,coolingMaxMinutes:null,probeTolerance:null,riceMaxPh:null,phTolerance:null,version:0,updatedAt:'',updatedByName:''};
  const pages = [{id:'a',title:'Cooking',body:'Cook to 75°C core.\nKeep hot food at 63°C or above.'}];
  const rows = limitsCheck(pages,{process:blank,delivery:{chilledMax:null,frozenMax:null,version:0,updatedAt:'',updatedByName:''},equipment:[]});
  const row = (k:string,r=rows) => r.find(x=>x.key===k)!;
  assert.equal(row('cooking').state,'NOT_SET');
  assert.equal(row('ricePh').state,'NOT_IN_MANUAL');
  const set = limitsCheck(pages,{process:{...blank,cookingMin:75,hotHoldMin:65},delivery:{chilledMax:null,frozenMax:null,version:0,updatedAt:'',updatedByName:''},
    equipment:[{id:'h',branchId:'b1',name:'Bain marie',kind:'HOT_HOLD',location:'',active:true,draftMin:63,draftMax:null,checks:[],responsibleRole:'',version:1,updatedAt:'',updatedBy:'',updatedByName:''}]});
  assert.equal(row('cooking',set).state,'MATCH');
  assert.equal(row('hotHold',set).state,'DIFFERENT');
  assert.deepEqual(row('hotHold',set).formValues.map(f=>f.value),[65,63]);
  assert.equal(limitsCheck([{...pages[0],archived:true}],{process:blank,delivery:{chilledMax:null,frozenMax:null,version:0,updatedAt:'',updatedByName:''},equipment:[]}).every(r=>r.state==='NOT_IN_MANUAL'),true,'archived pages are ignored');
});

test('printed manual: approved wording only, drafts marked, document control on every section', () => {
  const base = {chapter:'1. Intro',order:1,links:[],reviewNotes:'',archived:false,updatedAt:'2026-12-05T10:00:00Z',updatedByName:'GM',sourcePages:[],reviewDue:'2027-12-01'};
  const pages:any[] = [
    {...base,id:'a',title:'Approved then edited',body:'New <draft> text',status:'DRAFT',version:3,approvedVersion:2,approvedAt:'2026-12-04T10:00:00Z',approvedByName:'Owner',approvedTitle:'Approved title',approvedBody:'Approved text',changeLog:[{version:2,approvedAt:'2026-12-04T10:00:00Z',approvedByName:'Owner',reasons:['Hot holding to 63°C']}]},
    {...base,id:'b',title:'Never approved',body:'Draft only',status:'DRAFT',version:1,approvedVersion:0,approvedAt:'',approvedByName:''},
  ];
  const approved = manualPrintHtml(pages,'approved',new Date('2026-12-06T10:00:00Z'));
  assert.ok(approved.includes('Approved text') && !approved.includes('New &lt;draft&gt; text'),'prints the approved wording, not the newer draft');
  assert.ok(approved.includes('Left out because they have no approved version yet: Never approved'));
  assert.ok(approved.includes('Uncontrolled when printed') && approved.includes('Section 1 of 1') && approved.includes('Hot holding to 63°C'));
  const all = manualPrintHtml(pages,'all',new Date('2026-12-06T10:00:00Z'));
  assert.ok(all.includes('New &lt;draft&gt; text'),'text is escaped');
  assert.equal((all.match(/DRAFT: not approved/g)||[]).length,2);
  assert.ok(all.includes('Section 2 of 2'));
});

test('page formatting: headings, lists, bold and tables, never HTML', async () => {
  const {parseManual,manualHtml} = await import('../shared/manual-format.ts');
  const blocks = parseManual('# Title\n## Sub\n• one\n- two\nPlain **bold** line\n\n| A | B |\n| --- | --- |\n| 1 | <b>2</b> |\n-18°C is not a list');
  assert.deepEqual(blocks.map(b=>b.type),['heading','heading','list','line','gap','table','line']);
  const html = manualHtml('Plain **bold** <script>x</script>\n| A | B |\n| --- | --- |\n| 1 | 2 |');
  assert.ok(html.includes('<strong>bold</strong>') && html.includes('&lt;script&gt;') && !html.includes('<script>'));
  assert.ok(html.includes('<th>A</th>') && html.includes('<td>2</td>'));
});
