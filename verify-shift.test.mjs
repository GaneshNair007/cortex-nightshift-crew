import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'

// Synthetic records are restricted to temporary test directories.
const verifier=fileURLToPath(new URL('./verify-shift.mjs',import.meta.url))
function verify(t,change=()=>{},progress=false){
 const cwd=mkdtempSync(join(tmpdir(),'audit-test-'))
 t.after(()=>rmSync(cwd,{recursive:true,force:true}))
 const root=join(cwd,'runs','fixture')
 const interval=300000,model='fixture',fingerprint='a'.repeat(64)
 const base=Math.floor(Date.now()/interval)*interval-72*interval-2000
 const time=elapsedMs=>({elapsedMs,at:new Date(base+elapsedMs).toISOString()})
 const lines=rows=>rows.map(r=>JSON.stringify(r)).join('\n')+'\n'
 const rows=[{...time(0),kind:'start',model,interval}]
 for(let i=0;i<=72;i++){
  const slot='slot-'+Math.floor((base+i*interval)/interval)*interval
  const workflowRunId='workflow-'+i
  const dir=join(root,slot)
  mkdirSync(dir,{recursive:true})
  const agents=['classify','report'].map(role=>({role,run:role+i,trace:'trace-'+role+i,status:'succeeded'}))
  const row={kind:'audit',...time(i*interval+1000),slot,workflowRunId,agents,
   fingerprint,inputChanged:i===0,writerVerified:true,checkpoints:1,unknown:[],documented:[],scripts:[],decision:'OK'}
  const events=[{kind:'collect.completed',fingerprint,scripts:[],documented:[]},
   {kind:'compare.completed',unknown:[]},{kind:'triage.checked',provider:model,decision:'OK'},
   {kind:'report.verified'},{kind:'workflow.checkpointed'},{status:'succeeded'}]
  if(i===72) change(row,events)
  rows.push(row)
  const steps=agents.map(a=>({kind:'agent',nodeId:a.role,status:a.status,runtimeRunId:a.run,runtimeTraceId:a.trace}))
  writeFileSync(join(dir,'events.jsonl'),lines(events))
  writeFileSync(join(dir,'checkpoint.json'),JSON.stringify({workflowRunId}))
  writeFileSync(join(dir,'result.json'),JSON.stringify({id:workflowRunId,status:'succeeded',steps}))
 }
 if(!progress)rows.push({...time(72*interval+1000),kind:'end'})
 writeFileSync(join(root,'shift.jsonl'),lines(rows))
 return spawnSync(process.execPath,[verifier,'runs/fixture','--require-live',...(progress?['--progress']:[])],{cwd,encoding:'utf8'})
}
test('six hours with simultaneous last audit and end',t=>{
 const result=verify(t)
 assert.equal(result.status,0,result.stderr)
})
test('progress never certifies an unfinished shift',t=>{
 const result=verify(t,undefined,true)
 assert.equal(result.status,0,result.stderr)
 assert.equal(JSON.parse(result.stdout).qualified,false)
})
for(const [message,change] of [
 ['Report verification failed',r=>r.writerVerified=false],
 ['duplicate trace',r=>r.agents[0].trace='trace-classify0'],
 ['Input fingerprint mismatch',r=>r.fingerprint='b'.repeat(64)],
 ['Incorrect change flag',r=>r.inputChanged=true],
 ['Missing or repeated',(_,events)=>events.unshift(events[0])],
 ['Wall clock and elapsed time disagree',r=>r.elapsedMs-=6000]
])test(message,t=>{
 const result=verify(t,change)
 assert.equal(result.status,1)
 assert.ok(result.stderr.includes(message),result.stderr)
})
