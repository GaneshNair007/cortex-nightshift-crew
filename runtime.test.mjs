import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, readdirSync, copyFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {review} from './nightshift/omega/src/sonar-review.mjs'

const root = fileURLToPath(new URL('.', import.meta.url))
const src = 'nightshift/omega/src/'
function sandbox(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'crew-runtime-'))
  t.after(()=>rmSync(cwd,{recursive:true,force:true}))
  mkdirSync(join(cwd,'runs'))
  const env = {...process.env, DOCS_OMEGA_MODEL:'', DOCS_ENABLE_TIRION:'0',
    OMEGA_TELEMETRY:'0', DO_NOT_TRACK:'1', OTEL_SDK_DISABLED:'true'}
  const run = (script,...args)=>spawnSync(process.execPath,[join(root,script),...args],
    {cwd,env,encoding:'utf8',timeout:120000})
  const read = name=>readFileSync(join(cwd,name),'utf8')
  const write = (name,data)=>writeFileSync(join(cwd,name),data)
  return {cwd,run,read,write}
}

test('single audit finds drift, writes a report, and refuses to overwrite evidence',t=>{
  const {write,read,run}=sandbox(t)
  write('README.md','npm run lint\nnpm run lint:console\n')
  write('package.json',JSON.stringify({scripts:{lint:'tsc --noEmit'}}))
  const args=[src+'shift.mjs','.','runs/check','--once']
  const result=run(...args)
  assert.equal(result.status,0,result.stderr)
  const log=read('runs/check/shift.jsonl')
  const rows=log.trim().split('\n').map(line=>JSON.parse(line))
  assert.deepEqual(rows.map(r=>r.kind),['start','audit','end'])
  assert.deepEqual(rows[1].locations,[{name:'lint:console',line:2}])
  assert.equal(rows[1].writerVerified,true)
  assert.match(read('runs/check/MORNING_REPORT.md'),/line 2 references missing script lint:console/)
  assert.match(run(...args).stderr,/EEXIST/)
  assert.equal(read('runs/check/shift.jsonl'),log)
})

test('monitor marks overdue work stalled without altering its source',t=>{
  const {cwd,write,read,run}=sandbox(t)
  mkdirSync(join(cwd,'runs/check'))
  const log=JSON.stringify({kind:'start',at:new Date(0).toISOString(),interval:300000,model:'scripted'})+'\n'
  write('runs/check/shift.jsonl',log)
  const r=run('monitor.mjs','runs/check')
  assert.equal(r.status,1,r.stderr)
  assert.equal(JSON.parse(read('runs/check-monitor.jsonl').trim().split('\n').at(-1)).phase,'stalled')
  assert.equal(read('runs/check/shift.jsonl'),log)
})

test('monitor refuses to certify a short scripted run',t=>{
  const {cwd,write,read,run}=sandbox(t)
  mkdirSync(join(cwd,'runs/check'))
  copyFileSync(join(root,'verify-shift.mjs'),join(cwd,'verify-shift.mjs'))
  const at=new Date().toISOString()
  write('runs/check/shift.jsonl',[{kind:'start',interval:300000,model:'scripted',at},{kind:'audit',at},{kind:'end',at}].map(r=>JSON.stringify(r)).join('\n'))
  assert.equal(run('monitor.mjs','runs/check').status,1)
  const last=JSON.parse(read('runs/check-monitor.jsonl').trim().split('\n').at(-1))
  assert.equal(last.timingVerified,false)
  assert.equal(last.liveWriterConfigured,false)
})

test('recovery restarts a killed fixture without repeating collection',t=>{
  const {cwd,run,read}=sandbox(t)
  const r=run(src+'pull-the-plug.mjs')
  assert.equal(r.status,0,r.stderr)
  const dir=readdirSync(cwd).find(name=>name.startsWith('omega-recovery-'))
  const proof=JSON.parse(read(join(dir,'proof.json')))
  assert.equal(proof.signal,'SIGKILL')
  assert.equal(proof.collectionCount,1)
  assert.equal(proof.comparisonCount,1)
  assert.equal(proof.status,'succeeded')
})

test('issue review follows pagination and holds ambiguous issues',async()=>{
  const project='GaneshNair007_CORTEX-CLOUD-AUTOPILOT'
  const pages=[]
  const result=await review(async url=>{
    const key=url.searchParams.get('p')
    pages.push(key)
    return {ok:true,json:async()=>({paging:{total:2},issues:[{key,project}]})}
  })
  assert.deepEqual(pages,['1','2'])
  assert.equal(result.held,2)
})
