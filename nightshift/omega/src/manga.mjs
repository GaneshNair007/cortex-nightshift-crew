import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, renameSync, rmSync, existsSync, lstatSync } from 'node:fs';
import { resolve, dirname, relative, sep, join, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { summarize, handoff } from './handoff.mjs';

export const escape = value => String(value ?? 'unknown').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function parseRows(raw) {
  if (!raw.endsWith('\n')) throw Error('Incomplete final log row');
  const rows = raw.trimEnd().split('\n').map((line, i) => {
    let row;
    try { row = JSON.parse(line); } catch { throw Error(`Malformed JSON row ${i + 1}`); }
    if (!row || !['start','audit','error','recovery','end'].includes(row.kind)) throw Error(`Invalid row ${i + 1}`);
    if (typeof row.at !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(row.at) || !Number.isFinite(Date.parse(row.at))) throw Error(`Missing timezone-aware timestamp at row ${i + 1}`);
    return row;
  });
  if (rows[0]?.kind !== 'start' || rows.slice(1).some(r => r.kind === 'start') || rows.slice(0,-1).some(r => r.kind === 'end')) throw Error('Invalid shift boundaries');
  if (rows.some((r,i) => i && Date.parse(r.at) < Date.parse(rows[i-1].at))) throw Error('Nonmonotonic timestamps');
  for (const r of rows.filter(r => r.kind === 'audit')) {
    if (!Array.isArray(r.agents) || !Array.isArray(r.unknown) || !Array.isArray(r.scripts) || !Array.isArray(r.documented) || typeof r.fingerprint !== 'string') throw Error('Malformed audit');
  }
  return rows;
}
const localTime = at => at ? new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Kolkata', dateStyle:'medium', timeStyle:'short'}).format(new Date(at)) + ' IST' : 'unknown';
export function storyboard(s) {
  const missing = s.missingScripts;
  const archiveCase = missing.length === 1 && missing[0] === 'lint:console' && s.locations.some(l => l.name === 'lint:console' && l.line === 54);
  const title = archiveCase ? 'The Missing Command' : s.errors ? 'An Unfinished Watch' : missing.length ? 'Questions at Dawn' : 'The Quiet Watch';
  const decision = archiveCase ? 'Does npm run lint cover the intended console checks? If yes, update line 54. Otherwise restore the dedicated script and test it.' : missing.length ? `Review ${missing.length} missing documented command(s). Establish intended behavior before changing documentation or scripts.` : s.errors ? 'Review recorded errors before trusting this shift.' : 'Review the receipts; no missing documented command was observed.';
  const panels = [
    ['NIGHT WATCH', `Started ${localTime(s.start)}`, 'One last check before dawn.', archiveCase ? 'README quote: npm run lint:console' : 'Reading the documented commands.'],
    ['THE EMPTY SLOT', archiveCase ? 'frontend/README.md line 54' : `${missing.length} distinct missing command(s)`, archiveCase ? 'I found lint. Where is lint:console?' : missing.length ? 'The documentation and scripts disagree.' : 'No missing command observed.', '...?' ],
    ['THE DOUBLE TAKE', `${s.audits} audits / ${s.versions} input version(s)`, archiveCase ? `${s.audits} checks. Still one mystery.` : `${s.repeats} repeated observations.`, archiveCase ? 'Can we just use lint? Similar name. Same checks?' : `${s.verifiedProposals} verified proposals; ${s.errors} recorded errors.`],
    ['SUNRISE', s.complete ? 'One question before breakfast.' : 'Partial shift: not a final verdict.', decision, s.recoveries ? `${s.recoveries} recovery record(s); inspect original receipts.` : 'No recovery recorded in this shift.'],
  ];
  return { title, decision, panels };
}
// Original local vector artwork. Reused mechanical construction keeps the owl's silhouette consistent.
function owl(x,y,rotate=0,wing=0) {
  return `<g transform="translate(${x} ${y}) rotate(${rotate})" stroke="#171222" stroke-width="4" stroke-linejoin="round"><path fill="#bbb1c8" d="M-46 3 Q-105 ${-40-wing} -82 57 L-38 45 M46 3 Q105 ${-40-wing} 82 57 L38 45"/><path fill="#e9dfce" d="M-44 -38 L-51 -73 L-20 -55 Q0 -65 20 -55 L51 -73 L44 -38 Q68 45 25 70 L-25 70 Q-68 45 -44 -38Z"/><circle cy="-17" r="36" fill="#292044"/><path d="M14 -45 A29 29 0 1 0 14 11 A22 22 0 0 1 14 -45Z" fill="#ffe079"/><path d="M-8 25 L10 25 L1 38Z" fill="#ffe079"/><path d="M-41 40 Q0 58 41 40 L39 57 Q0 76 -41 57Z M25 61 L50 98 L34 105 L9 65Z" fill="#8d7aad"/><path d="M-28 46 L-24 62 M-9 52 L-6 67 M13 52 L17 66 M30 74 L40 70 M36 87 L48 82"/><path d="M-23 70 L-28 82 M23 70 L28 82"/><circle cx="-31" cy="21" r="3"/><circle cx="31" cy="21" r="3"/></g>`;
}
function scene(i,s) {
  const sky = `<rect width="700" height="340" fill="${i===3?'#ffe079':'#302047'}"/><circle cx="590" cy="66" r="31" fill="#ffe079"/><path d="M0 250V180H45V220H90V155H140V210H195V165H240V245H290V190H340V250H400V170H455V230H515V180H580V220H630V160H700V340H0Z" fill="#171222"/><path d="M0 278H700" stroke="#f4e7ce" stroke-width="5"/>`;
  if(i===0) return sky + `<path d="M345 210L540 200V282H345Z" fill="#171222" stroke="#f4e7ce" stroke-width="4"/><path d="M368 228H490M368 245H460" stroke="#ffe079" stroke-width="4"/><text x="365" y="270" fill="#f4e7ce" font-size="13">${escape(s.missingScripts[0] ? 'npm run '+s.missingScripts[0] : 'audit: no drift')}</text>` + owl(240,184,-6,22);
  if(i===1) return `<rect width="700" height="340" fill="url(#dots)"/><g fill="none" stroke="#302047" stroke-width="8"><path d="M55 55H370M55 100H330M55 145H380"/><rect x="50" y="180" width="300" height="55" stroke-dasharray="8 10"/><circle cx="310" cy="175" r="110"/><path d="M389 250L464 325" stroke-width="27"/></g>` + owl(561,186,9,0);
  if(i===2) return sky + `<g fill="#f4e7ce" stroke="#171222" stroke-width="4">${[75,160,245].map((x,i)=>`<circle cx="${x}" cy="65" r="33"/><path d="M${x} 40V65L${x+12+i*7} 76"/>`).join('')}<path d="M410 20H505V300L490 287L475 300L460 287L445 300L430 287L410 300Z"/></g><path d="M430 55H485M430 85H485M430 115H485M430 145H485M430 175H485M430 205H485" stroke="#302047" stroke-width="5"/><path d="M12 125L130 170M8 165L130 188M8 210L130 210" stroke="#ffe079" stroke-width="3"/>` + owl(285,199,4,45);
  return sky + `<path d="M0 288H700" stroke="#171222" stroke-width="35"/><path d="M425 183H518V258H425Z M518 194Q570 185 550 229H518" fill="#f4e7ce" stroke="#171222" stroke-width="6"/><path d="M375 244L490 253L458 279L348 267Z" fill="#f4e7ce" stroke="#171222" stroke-width="4"/><path d="M446 165Q429 145 450 123" fill="none" stroke="#f4e7ce" stroke-width="4"/>` + owl(235,190,-9,10);
}
const wrap = (text, max=48) => {
  const lines=[]; let line='';
  for(const word of String(text).match(/.{1,40}(?:\s|$)|\S{1,40}/g) ?? []) {
    for(const part of word.trim().split(/\s+/)) { if((line+' '+part).length>max) {lines.push(line);line='';} line+=(line?' ':'')+part; }
  }
  if(line) lines.push(line); return lines;
};
export function comic(s,sourceRevision='unknown') {
  const {title,panels}=storyboard(s);
  const widths=[870,530,630,770], xs=[30,920,30,680], ys=[150,150,780,780];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1480 1500" role="img" aria-labelledby="title desc"><title id="title">CORTEX • NIGHT SHIFT: ${escape(title)}</title><metadata>Source SHA-256 ${escape(sourceRevision)}</metadata><desc id="desc">Mechanical night owl investigates documented commands and delivers an evidence-based question. Read panels one to four. Full transcript accompanies this artwork.</desc><defs><pattern id="dots" width="12" height="12" patternUnits="userSpaceOnUse"><rect width="12" height="12" fill="#f4e7ce"/><circle cx="3" cy="3" r="1.3" fill="#8d7aad"/></pattern></defs><rect width="1480" height="1500" fill="#f4e7ce"/><g font-family="sans-serif" fill="#171222"><text x="35" y="63" font-size="47" font-weight="900">CORTEX • NIGHT SHIFT</text><text x="37" y="110" font-size="31">${escape(title)}</text>${panels.map((p,i)=>{const w=widths[i], lines=wrap(p[2],Math.floor((w-70)/13));return `<g transform="translate(${xs[i]} ${ys[i]})"><rect width="${w}" height="600" fill="#fff9ed" stroke="#171222" stroke-width="6"/><svg y="46" width="${w}" height="340" viewBox="0 0 700 340" preserveAspectRatio="xMidYMid meet">${scene(i,s)}</svg><text x="18" y="33" font-size="24" font-weight="900">${i+1}. ${escape(p[0])}</text><path d="M20 398H${w-20}V${418+lines.length*31}H20Z M90 398L70 370L115 398Z" fill="#fffdf7" stroke="#171222" stroke-width="3"/>${lines.map((l,j)=>`<text x="35" y="${430+j*31}" font-size="25">${escape(l)}</text>`).join('')}${wrap(p[3],Math.floor((w-36)/10)).map((line,j)=>`<text x="18" y="${541+j*21}" font-size="18">${escape(line)}</text>`).join('')}<text x="18" y="588" font-size="17">${escape(p[1])}</text></g>`;}).join('')}<text x="32" y="1430" font-size="23">${s.audits} audits • ${s.successfulAgents} distinct successful agent runs • ${s.checkpoints} checkpoints</text><text x="32" y="1470" font-size="21">${s.errors} recorded errors • ${s.verifiedProposals} verified proposals • Human review required</text></g></svg>`;
}
const REPO_ARCHIVE = resolve(dirname(fileURLToPath(import.meta.url)), '../../../runs');
const isSameOrInside = (parent, target) => {
  const rel = relative(parent, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};
function assertOutput(input, out) {
  if (isSameOrInside(REPO_ARCHIVE, out) || isSameOrInside(out, input)) throw Error('Output would overwrite archived evidence');
  let cursor=out;
  while(true) { if(existsSync(cursor) && lstatSync(cursor).isSymbolicLink()) throw Error('Symlink output forbidden'); const parent=dirname(cursor); if(parent===cursor)break;cursor=parent; }
}
export function render(input, output, options={}) {
  input=resolve(input); const out=resolve(output); assertOutput(input,out);
  const raw=readFileSync(input,'utf8');
  if (/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|github_pat_[a-zA-Z0-9_]{20,}|gh[pousr]_[a-zA-Z0-9]{20,}|(?:password|api[_-]?key|access[_-]?token)\s*[=:]\s*["']?[^\s"',}]{8,})/i.test(raw)) throw Error('Potential secret in source; report blocked');
  const rows=parseRows(raw), s=summarize(rows);
  const sourceRevision=createHash('sha256').update(raw).digest('hex');
  let renderedAt=options.renderedAt ?? new Date().toISOString();
  const previous=join(out,'summary.json');
  if(!options.renderedAt && existsSync(previous)) { const prior=JSON.parse(readFileSync(previous,'utf8')); if(prior.sourceRevision===sourceRevision) renderedAt=prior.renderedAt; }
  const summary={...s,sourceRevision,renderedAt,source:relative(out,input).split(sep).join('/')};
  const { title,panels,decision }=storyboard(s);
  const art=comic(s,sourceRevision), sourceLink=summary.source.split('/').map(encodeURIComponent).join('/');
  const baseDir = sourceLink.slice(0, sourceLink.lastIndexOf('/') + 1);
  const hasOriginal = existsSync(join(dirname(input), 'MORNING_REPORT.md'));
  const hasReceipts = existsSync(join(dirname(input), 'receipts.zip'));
  const original = `${baseDir}MORNING_REPORT.md`;
  const receipts = `${baseDir}receipts.zip`;
  const origMd = hasOriginal ? `[Original handoff](${original})` : 'Original handoff (unavailable)';
  const receiptsMd = hasReceipts ? `[Audit receipt bundle](${receipts})` : 'Audit receipts (unavailable)';
  const origHtml = hasOriginal ? `<a href="${escape(original)}">Original handoff</a>` : '<span>Original handoff (unavailable)</span>';
  const receiptsHtml = hasReceipts ? `<a href="${escape(receipts)}">Audit receipts</a>` : '<span>Audit receipts (unavailable)</span>';
  const transcript=panels.map((p,i)=>`${i+1}. ${p.map(escape).join(' — ')}`).join('\n\n');
  const duration=s.durationMs===null?'unknown':`${Math.floor(s.durationMs/3600000)}h ${Math.floor(s.durationMs%3600000/60000)}m ${Math.floor(s.durationMs%60000/1000)}s`;
  const evidence=`Shift duration: ${duration} (${s.durationMs===null?'unknown':(s.durationMs/3600000).toFixed(2)+' hours'}). ${s.audits} audits; ${s.successfulAgents} distinct successful agent run IDs; ${s.workflows} distinct workflows; ${s.checkpoints} checkpoint events; ${s.versions} input version(s); ${s.issues} distinct issues; ${s.repeats} repeated observations (not suppressed actions); ${s.errors} recorded errors. Documented scripts: ${s.documented?.length ?? 'unknown'}; available: ${s.scripts?.length ?? 'unknown'}. Tirion: ${s.tirion===false?'disabled':s.tirion===true?'enabled':'unknown'}. Verified proposals: ${s.verifiedProposals}. No PR recorded in source log; external PR telemetry unavailable.`;
  const md=`# CORTEX • NIGHT SHIFT\n## ${title}\n\nRendered from the ${input.includes('omega-shift-2')?'archived Omega Shift 2':'selected shift'} log.\n\n![Four-panel illustrated manga: a mechanical owl investigates documented commands, compares receipts, and delivers a question for human review.](comic.svg)\n\n[Offline viewer](index.html) · [Source log](${sourceLink}) · ${origMd} · ${receiptsMd} · [Summary](summary.json)\n\nShift: ${localTime(s.start)} → ${localTime(s.end)} (${duration}). UTC: ${s.start} → ${s.end ?? 'unknown'}.\n\nRendered: ${renderedAt}. Source SHA-256: ${sourceRevision}. ${s.complete?'Final log':'Partial log; final result unavailable'}.\n\n${evidence}\n\n## Human decision\n${decision}\n\n## Plain-text transcript\n${transcript}\n\nRecovery experiments and current branch gates are not part of these statistics. Dialogue is an interpretation, not an agent transcript. No executed lint command, repair or PR is inferred from a README quote.\n`;
  const html=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>CORTEX — ${escape(title)}</title><style>body{margin:0;background:#302047;color:#171222;font:18px/1.55 system-ui}main{max-width:1100px;margin:auto;background:#f4e7ce;padding:24px}a{color:#42216b}.page>svg{width:100%;height:auto}article{padding:18px;border:2px solid;margin:18px 0}h1,h2{line-height:1.15}code{overflow-wrap:anywhere}.mobile{display:none}@media(max-width:600px){main{padding:12px}.page{display:none}.mobile{display:block}.mobile svg{width:100%;height:260px}h1{font-size:28px}}@media print{body,main{background:white;font-size:10pt}main{padding:0}.page{display:block}.mobile,nav,.details{display:none}.page>svg{max-height:235mm}h1{font-size:16pt}@page{size:A4;margin:8mm}}</style><main><h1>CORTEX • NIGHT SHIFT</h1><h2>${escape(title)}</h2><p>Source SHA-256: <code>${sourceRevision}</code> · Rendered: ${escape(renderedAt)}</p><p>Rendered from the ${input.includes('omega-shift-2')?'archived Omega Shift 2':'selected shift'} log. Dialogue is interpretive, not a transcript.</p><nav><a href="${escape(sourceLink)}">Source log</a> · ${origHtml} · ${receiptsHtml} · <a href="summary.json">Summary</a> · <a href="comic.svg">Portable artwork</a></nav><div class="page">${art}</div><div class="mobile">${panels.map((p,i)=>`<article><h2>${i+1}. ${escape(p[0])}</h2><svg viewBox="0 0 700 340" role="img" aria-label="Mechanical owl, scene ${i+1}">${scene(i,s)}</svg><p>${escape(p[1])}</p><p>${escape(p[2])}</p><p>${escape(p[3])}</p></article>`).join('')}</div><section class="details"><h2>Human decision</h2><p>${escape(decision)}</p><p>${escape(evidence)}</p><p>Shift: ${escape(localTime(s.start))} → ${escape(localTime(s.end))} (${escape(duration)}). UTC: ${escape(s.start)} → ${escape(s.end)}.</p><p>Rendered: ${escape(renderedAt)}. Source SHA-256: <code>${sourceRevision}</code>.</p><h2>Transcript</h2>${panels.map((p,i)=>`<p>${i+1}. ${p.map(escape).join(' — ')}</p>`).join('')}<p>Separate recovery experiments and live gates are excluded. Missing telemetry is unavailable, never zero.</p></section></main></html>`;
  // Build a complete revision in staging, then publish with directory rename. A failed write cannot expose mixed outputs.
  mkdirSync(dirname(out),{recursive:true});
  const lock=out+'.lock'; mkdirSync(lock);
  const staging=out+'.staging-'+randomUUID(), backup=out+'.previous-'+randomUUID();
  try {
    mkdirSync(staging);
    for(const [name,body] of Object.entries({'comic.svg':art,'index.html':html,'MORNING_REPORT.md':md,'summary.json':JSON.stringify(summary,null,2)+'\n','HANDOFF.md':`Source SHA-256: ${sourceRevision}\nRendered: ${renderedAt}\n\n${handoff(rows)}\n`,'summary.js':`globalThis.summarizeShift = ${summarize.toString()};\nglobalThis.cortexArchivedSummary = ${JSON.stringify(summary).replaceAll('<','\\u003c')};\n`})) writeFileSync(join(staging,name),body);
    options.beforePublish?.();
    if(existsSync(out)) renameSync(out,backup);
    try {renameSync(staging,out);} catch(e) {if(existsSync(backup))renameSync(backup,out);throw e;}
    rmSync(backup,{recursive:true,force:true});
  } finally {rmSync(staging,{recursive:true,force:true});rmSync(lock,{recursive:true,force:true});}
  return summary;
}
if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  const args=process.argv.slice(2);
  if(args.length!==4 || args[0]!=='--input' || args[2]!=='--out') throw Error('Usage: report:manga -- --input LOG --out DIRECTORY');
  const s=render(args[1],args[3]); console.log(`Rendered ${s.audits} audits, source ${s.sourceRevision}`);
}
