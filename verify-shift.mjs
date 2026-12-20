import {readFileSync} from 'node:fs'
import {resolve,sep} from 'node:path'
import assert from 'node:assert/strict'
const [root,...flags]=process.argv.slice(2)
assert(flags.every(f=>['--require-live','--progress'].includes(f)),'Unknown verification flag')
const progress=flags.includes('--progress')
if(!root)throw Error('Pass a shift evidence directory')
assert(/^runs\/[a-zA-Z0-9_-]+$/.test(root),'Expected runs/NAME')
const read=p=>{
 const path=resolve(root,p)
 if(!path.startsWith(resolve('runs')+sep)) throw Error('Outside runs directory')
 return readFileSync(path,'utf8')
}
const rows=p=>read(p).trim().split('\n').map(x=>JSON.parse(x))
const log=rows('shift.jsonl')
const start=log.shift()
const end=log.at(-1)?.kind==='end'?log.pop():undefined
assert.equal(start.kind,'start')
assert.equal(start.interval,300000)
assert(progress || end,'Incomplete shift')
assert(log.length>0,'No completed audits')
const traces=new Set()
let priorFingerprint
const ids=new Set(),slots=new Set(),agentRuns=new Set()
const requireLive=flags.includes('--require-live')
if(requireLive) assert(typeof start.model==='string' && start.model.trim() && start.model!=='scripted','A scripted writer is not live evidence')
let elapsed=0
let previous=Date.parse(start.at)
function checkTime(row){
 const now=Date.parse(row.at)
 assert((now>previous || (row===end && now===previous)) && now-previous<=450000,'Gap or invalid timestamp')
 previous=now
}
for(const row of log){
 checkTime(row)
 assert.equal(row.kind,'audit')
 assert.equal(row.writerVerified,true,'Report verification failed')
 assert(/^slot-\d+$/.test(row.slot))
 assert(!slots.has(row.slot)&&row.workflowRunId&&!ids.has(row.workflowRunId),'Repeated slot or workflow')
 const slotTime=Number(row.slot.slice(5))
 assert(slotTime%start.interval===0 && slotTime<=previous && previous-slotTime<2*start.interval,'Invalid schedule slot')
 slots.add(row.slot)
 ids.add(row.workflowRunId)
 const events=rows(row.slot+'/events.jsonl')
 const checkpoint=JSON.parse(read(row.slot+'/checkpoint.json'))
 assert.equal(checkpoint.workflowRunId,row.workflowRunId)
 assert.equal(events.filter(e=>e.kind==='workflow.checkpointed').length,row.checkpoints)
 assert(row.checkpoints>0 && events.some(e=>e.kind==='report.verified'))
 assert.equal(events.at(-1).status,'succeeded')
 if(requireLive){
  assert(row.elapsedMs>elapsed && row.elapsedMs-elapsed<=450000,'Monotonic time discontinuity')
  assert(Number.isSafeInteger(row.elapsedMs) && Math.abs(Date.parse(row.at)-Date.parse(start.at)-row.elapsedMs)<5000,'Wall clock and elapsed time disagree')
  elapsed=row.elapsedMs
  const run=JSON.parse(read(row.slot+'/result.json'))
  assert(run.id===row.workflowRunId && run.status==='succeeded')
  for(const role of ['classify','report']){
   const agent=row.agents.find(item=>item.role===role)
   const step=run.steps.find(item=>item.nodeId===role)
   assert(agent?.run && agent.trace && !agentRuns.has(agent.run),'Duplicate or missing model run')
   assert(step?.kind==='agent' && step.status==='succeeded' && step.runtimeRunId===agent.run && step.runtimeTraceId===agent.trace)
   assert(agent.status==='succeeded' && !traces.has(agent.trace),'Failed agent or duplicate trace')
   traces.add(agent.trace)
   agentRuns.add(agent.run)
  }
  assert(events.some(e=>e.kind==='triage.checked' && e.provider===start.model && e.decision===row.decision))
 }
 const single=kind=>{
  const matches=events.filter(e=>e.kind===kind)
  assert.equal(matches.length,1,'Missing or repeated '+kind)
  return matches[0]
 }
 const collect=single('collect.completed')
 assert.equal(row.fingerprint,collect.fingerprint,'Input fingerprint mismatch')
 assert.match(row.fingerprint,/^[a-f0-9]{64}$/)
 assert.equal(row.inputChanged,priorFingerprint!==row.fingerprint,'Incorrect change flag')
 priorFingerprint=row.fingerprint
 assert.deepEqual(row.unknown,single('compare.completed').unknown)
 assert.equal(row.decision,single('triage.checked').decision)
 single('report.verified')
 assert.deepEqual(row.documented,collect.documented)
 assert.deepEqual(row.scripts,collect.scripts)
 assert.deepEqual(row.unknown,collect.documented.filter(x=>!collect.scripts.includes(x)))
}
const span=Date.parse(log.at(-1).at)-Date.parse(log[0].at)
if(end){
 checkTime(end)
 if(requireLive) assert(Number.isSafeInteger(end.elapsedMs) && end.elapsedMs>=elapsed && end.elapsedMs-elapsed<=450000,'Invalid end time')
}
if(progress){
 const age=Date.now()-previous
 const stalled=!end && (age>450000 || age< -5000)
 console.log(JSON.stringify({status:end?'ended-unverified':stalled?'stalled':'running',
  audits:ids.size,agentRuns:agentRuns.size,minutes:Math.floor(span/60000),lastAudit:log.at(-1).at,
  qualified:false,reason:'Progress only. Run full verification after completion.'}))
 if(stalled) process.exitCode=1
}else{
 if(requireLive) assert(log.at(-1).elapsedMs-log[0].elapsedMs>=21600000,'Insufficient monotonic duration')
 assert(log.length>=73 && span>=21600000,'Less than six hours between audits')
 console.log({audits:ids.size,writer:start.model,tirionEnabled:start.tirion,elapsedHours:span/3600000})
 console.log('Timing and local evidence agree. Review authorship and unattended operation separately.')
}
