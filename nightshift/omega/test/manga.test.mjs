import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRows, render, comic, storyboard, escape } from '../src/manga.mjs';
import { summarize } from '../src/handoff.mjs';
const rows=[{kind:'start',at:'2026-12-20T17:09:35Z',tirion:false},{kind:'audit',at:'2026-12-20T18:09:35Z',fingerprint:'one',unknown:['lint:console'],locations:[{name:'lint:console',line:54}],scripts:['lint'],documented:['lint:console'],agents:[{run:'r1',status:'succeeded'},{run:'r1',status:'succeeded'}],checkpoints:9,workflowRunId:'w1'},{kind:'end',at:'2026-12-20T23:39:35Z'}];
const raw=JSON.stringify(rows[0])+'\n'+JSON.stringify(rows[1])+'\n'+JSON.stringify(rows[2])+'\n';
test('shared model deduplicates agent identities but not audit observations',()=>{
 const s=summarize([...rows.slice(0,2),rows[1],rows[2]]);
 assert.equal(s.audits,2);assert.equal(s.successfulAgents,1);assert.equal(s.workflows,1);assert.equal(s.repeats,1);assert.equal(s.issues,1);assert.equal(s.checkpoints,18);
 assert.equal(storyboard(s).title,'The Missing Command');assert.match(comic(s),/CORTEX/);
});
test('parser rejects corruption, truncation, missing timezones and wrong row shapes',()=>{
 for(const text of ['','{}\n','not json\n',raw.trimEnd(),raw.replace('2026-12-20T17:09:35Z','no timestamp'),raw.replace('2026-12-20T17:09:35Z','2026-12-20T17:09:35'),raw.replace('"agents":[','"agents":null,"ignored":[')]) assert.throws(()=>parseRows(text));
 assert.equal(parseRows(raw).length,3);
 assert.throws(()=>parseRows(raw+raw));
});
test('quiet, failed, partial and recovered shifts make no invented success claim',()=>{
 const quiet=summarize([rows[0]]);assert.equal(storyboard(quiet).title,'The Quiet Watch');assert.equal(quiet.complete,false);
 const failed=summarize([rows[0],{kind:'error'},{kind:'recovery'}]);assert.equal(storyboard(failed).title,'An Unfinished Watch');assert.equal(failed.recoveries,1);
 assert.match(escape('<script>"&'),/&lt;script&gt;&quot;&amp;/);
});
test('real archive summary checks acceptance expectations rather than hard-coded counters',()=>{
 const s=summarize(parseRows(readFileSync(new URL('../../../runs/omega-shift-2/shift.jsonl',import.meta.url),'utf8')));
 assert.equal(s.audits,79);assert.equal(s.durationMs,23400764);assert.equal(s.successfulAgents,158);assert.equal(s.checkpoints,711);assert.equal(s.versions,1);assert.equal(s.issues,1);assert.equal(s.errors,0);assert.equal(s.recoveries,0);assert.equal(s.documented.length,6);assert.equal(s.scripts.length,9);assert.equal(s.tirion,false);assert.equal(s.verifiedProposals,0);
});
test('long and hostile user-controlled text stays escaped; secret evidence is rejected',()=>{
 const dir=mkdtempSync(join(tmpdir(),'manga-hostile-')),input=join(dir,'shift.jsonl'),out=join(dir,'out');
 try {
  const hostile=[rows[0],{...rows[1],unknown:['<script>alert(1)</script>','x'.repeat(400)],decision:'[click](javascript:alert(1)) & <tag>',locations:[{name:'<svg onload=x>',line:54}]},rows[2]];
  writeFileSync(input,hostile.map(JSON.stringify).join('\n')+'\n');render(input,out);
  const report=readFileSync(join(out,'HANDOFF.md'),'utf8');assert.doesNotMatch(report,/<script>|<svg onload/);assert.match(report,/&lt;script&gt;/);assert.match(report,/x{100}/);
  writeFileSync(input,raw.replace('lint:console',['github', 'pat', 'abcdefghijklmnopqrstuvwxyz1234567890'].join('_')));assert.throws(()=>render(input,out),/secret/);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('stable edition, exclusive claim, interrupted write preserves published revision',()=>{
 const dir=mkdtempSync(join(tmpdir(),'manga-test-')), input=join(dir,'shift.jsonl'),out=join(dir,'edition');
 try {
 writeFileSync(input,raw);render(input,out);const first=Object.fromEntries(readdirSync(out).map(n=>[n,readFileSync(join(out,n),'utf8')]));
 render(input,out);for(const [name,body] of Object.entries(first))assert.equal(readFileSync(join(out,name),'utf8'),body);
 assert.throws(()=>render(input,out,{beforePublish(){throw Error('interrupted');}}),/interrupted/);
 for(const [name,body] of Object.entries(first))assert.equal(readFileSync(join(out,name),'utf8'),body);
 mkdirSync(out+'.lock');assert.throws(()=>render(input,out));rmSync(out+'.lock',{recursive:true});
 const repoRoot=resolve(fileURLToPath(new URL('../../..',import.meta.url)));
 const repoArchive=join(repoRoot,'runs','omega-shift-2');
 assert.throws(()=>render(input,repoArchive),/archived evidence/);
 assert.throws(()=>render(input,dir),/archived evidence/);
 // Reject ancestor directory containing input, and reject repo archive regardless of cwd
 const nested=join(dir,'evidence','shift.jsonl');mkdirSync(join(dir,'evidence'),{recursive:true});writeFileSync(nested,raw);
 assert.throws(()=>render(nested,dir),/archived evidence/);
 const prevCwd=process.cwd();
 try {
   process.chdir(repoRoot);
   assert.throws(()=>render(nested,'runs/omega-shift-2'),/archived evidence/);
   process.chdir(join(repoRoot,'nightshift','omega'));
   assert.throws(()=>render(nested,'../../runs/omega-shift-2/receipts.zip'),/archived evidence/);
 } finally { process.chdir(prevCwd); }
 // Scoped responsive SVG CSS rule and unavailable links for absent sibling artifacts
 const html=readFileSync(join(out,'index.html'),'utf8');
 assert.match(html,/\.page>svg\{width:100%;height:auto\}/);
 assert.doesNotMatch(html,/(?:^|[},])svg\{width:100%/);
 assert.match(html,/Original handoff \(unavailable\)/);
 assert.match(html,/Audit receipts \(unavailable\)/);
 const md=readFileSync(join(out,'MORNING_REPORT.md'),'utf8');
 assert.match(md,/Original handoff \(unavailable\)/);
 assert.match(md,/Audit receipts \(unavailable\)/);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
