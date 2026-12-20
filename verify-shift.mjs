import {readFileSync} from 'node:fs'
import {resolve,sep} from 'node:path'
import assert from 'node:assert/strict'
const root=process.argv[2]
if(!root)throw Error('Pass a shift evidence directory')
assert(/^runs\/[a-zA-Z0-9_-]+$/.test(root),'Expected runs/NAME')
const read=p=>{
 const path=resolve(root,p)
 if(!path.startsWith(resolve('runs')+sep)) throw Error('Outside runs directory')
 return readFileSync(path,'utf8')
}
const rows=p=>read(p).trim().split('\n').map(x=>JSON.parse(x))
const log=rows('shift.jsonl')
const start=log.shift(),end=log.pop()
assert.equal(start.kind,'start')
assert.equal(start.interval,300000)
assert.equal(end?.kind,'end','Incomplete shift')
const ids=new Set(),slots=new Set(),agentRuns=new Set()
const requireLive=process.argv.includes('--require-live')
if(requireLive) assert(start.model && start.model!=='scripted','A scripted writer is not live evidence')
let elapsed=0
let previous=Date.parse(start.at)
function checkTime(row){
 const now=Date.parse(row.at)
 assert(now>=previous && now-previous<=450000,'Gap or invalid timestamp')
 previous=now
}
for(const row of log){
 checkTime(row)
 assert.equal(row.kind,'audit')
 assert(/^slot-\d+$/.test(row.slot))
 assert(!slots.has(row.slot)&&row.workflowRunId&&!ids.has(row.workflowRunId),'Repeated slot or workflow')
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
  elapsed=row.elapsedMs
  const run=JSON.parse(read(row.slot+'/result.json'))
  assert(run.id===row.workflowRunId && run.status==='succeeded')
  for(const role of ['classify','report']){
   const agent=row.agents.find(item=>item.role===role)
   const step=run.steps.find(item=>item.nodeId===role)
   assert(agent?.run && agent.trace && !agentRuns.has(agent.run),'Duplicate or missing model run')
   assert(step?.kind==='agent' && step.status==='succeeded' && step.runtimeRunId===agent.run && step.runtimeTraceId===agent.trace)
   agentRuns.add(agent.run)
  }
  assert(events.some(e=>e.kind==='triage.checked' && e.provider===start.model && e.decision===row.decision))
 }
 const collect=events.find(e=>e.kind==='collect.completed')
 assert.deepEqual(row.documented,collect.documented)
 assert.deepEqual(row.scripts,collect.scripts)
 assert.deepEqual(row.unknown,collect.documented.filter(x=>!collect.scripts.includes(x)))
}
checkTime(end)
if(requireLive) assert(log.at(-1).elapsedMs-log[0].elapsedMs>=21600000,'Insufficient monotonic duration')
assert(log.length>=73 && Date.parse(log.at(-1).at)-Date.parse(log[0].at)>=21600000,'Less than six hours between audits')
console.log({audits:ids.size,writer:start.model,tirionEnabled:start.tirion,elapsedHours:(previous-Date.parse(start.at))/3600000})
console.log('Timing and local evidence agree. Review authorship and unattended operation separately.')
