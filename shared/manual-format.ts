// Simple page formatting for the HACCP manual, typed as plain text so every version stays easy to compare:
//   # Heading            ## Sub-heading
//   - item  (or • item)  a bulleted list
//   **bold words**
//   | a | b |            a table (a row of --- under the first row makes it the header)
// Text is never treated as HTML.

export type Inline = {bold:boolean;text:string};
export type Block =
  | {type:'heading';level:1|2;text:Inline[]}
  | {type:'line';text:Inline[]}
  | {type:'gap'}
  | {type:'list';items:Inline[][]}
  | {type:'table';header:Inline[][]|null;rows:Inline[][][]};

export function inline(text:string):Inline[] {
  const out:Inline[] = [];
  const re = /\*\*([^*]+)\*\*/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m.index!>at) out.push({bold:false,text:text.slice(at,m.index)});
    out.push({bold:true,text:m[1]});
    at = m.index!+m[0].length;
  }
  if (at<text.length) out.push({bold:false,text:text.slice(at)});
  return out;
}
const cells = (line:string) => line.trim().replace(/^\|/,'').replace(/\|$/,'').split('|').map(c=>inline(c.trim()));
const isRule = (line:string) => /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line.trim());

export function parseManual(text:string):Block[] {
  const lines = String(text||'').split(/\r?\n/), out:Block[] = [];
  for (let i=0;i<lines.length;i++) {
    const line = lines[i], t = line.trim();
    if (!t) { if (out.length && out[out.length-1].type!=='gap') out.push({type:'gap'}); continue; }
    const h = /^(#{1,2})\s+(.*)$/.exec(t);
    if (h) { out.push({type:'heading',level:h[1].length as 1|2,text:inline(h[2])}); continue; }
    if (/^([-*•])\s+/.test(t)) {
      const items:Inline[][] = [];
      while (i<lines.length && /^([-*•])\s+/.test(lines[i].trim())) items.push(inline(lines[i++].trim().replace(/^([-*•])\s+/,'')));
      i--; out.push({type:'list',items}); continue;
    }
    if (t.startsWith('|')) {
      const rows:string[] = [];
      while (i<lines.length && lines[i].trim().startsWith('|')) rows.push(lines[i++]);
      i--;
      const header = rows.length>1 && isRule(rows[1]) ? cells(rows[0]) : null;
      out.push({type:'table',header,rows:rows.slice(header?2:0).filter(r=>!isRule(r)).map(cells)}); continue;
    }
    out.push({type:'line',text:inline(line)});
  }
  return out;
}

const esc = (s:string) => s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const inlineHtml = (parts:Inline[]) => parts.map(p=>p.bold?`<strong>${esc(p.text)}</strong>`:esc(p.text)).join('');
/** The same formatting as HTML, for the printed manual. */
export function manualHtml(text:string):string {
  return parseManual(text).map(b=>b.type==='heading'?`<h${b.level+2}>${inlineHtml(b.text)}</h${b.level+2}>`
    :b.type==='line'?`<p class="ln">${inlineHtml(b.text)}</p>`:b.type==='gap'?'<div class="gap"></div>'
    :b.type==='list'?`<ul>${b.items.map(i=>`<li>${inlineHtml(i)}</li>`).join('')}</ul>`
    :`<table class="tbl">${b.header?`<tr>${b.header.map(c=>`<th>${inlineHtml(c)}</th>`).join('')}</tr>`:''}${b.rows.map(r=>`<tr>${r.map(c=>`<td>${inlineHtml(c)}</td>`).join('')}</tr>`).join('')}</table>`).join('');
}
