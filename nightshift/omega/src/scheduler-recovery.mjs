import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {readdirSync,existsSync,readFileSync,writeFileSync} from 'node:fs'
import {setTimeout as sleep} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
const fixture=process.argv[2]==='--fixture'
const model=fixture?'ollama:fixture':'ollama:llama3.1:latest'
if(fixture)assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.OLLAMA_HOST))
let dir
const root=(fixture?'runs/fixture-recovery-':'runs/scheduler-recovery-')+Date.now()
const source=fixture?'runs/test-input':'runs/public-source'
const input=['package.json','README.md'].map(n=>readFileSync(source+'/'+n,'utf8'))
if(!fixture)assert.equal(createHash('sha256').update(JSON.stringify(input)).digest('hex'),'feee982de7e26f7acd2bbd5f311f450dcdf0f1c94a7251389df82851e6191823')
const read=n=>JSON.parse(readFileSync(dir+'/'+n+'.json','utf8'))
const launch=mode=>{
 const proc=spawn(process.execPath,[fileURLToPath(new URL('./shift.mjs',import.meta.url)),source,root,mode],{windowsHide:true,stdio:['ignore','inherit','inherit'],env:{...process.env,DOCS_ENABLE_TIRION:'0',DOCS_OMEGA_MODEL:model,OMEGA_MODEL_FIRST_BYTE_TIMEOUT_MS:fixture?'15000':'480000'}})
 return {proc,exit:once(proc,'exit')}
}
const first=launch('--once'), start=Date.now()
console.log({root,pid:first.proc.pid})
let saved
try{
 while(Date.now()-start<(fixture?60000:510000)&&first.proc.exitCode===null){
  if(!dir && existsSync(root)){
   const slot=readdirSync(root).find(n=>/^slot-\d+$/.test(n))
   if(slot)dir=root+'/'+slot
  }
  if(dir && existsSync(dir+'/events.jsonl')&&readFileSync(dir+'/events.jsonl','utf8').includes('"next":["report"]')){
   const data=read('checkpoint')
   if(data.checkpoint.nextNodeIds.includes('report')){saved=data;break}
  }
  await sleep(50)
 }
 assert(saved,'No checkpoint before report')
}finally{
 if(first.proc.exitCode===null)first.proc.kill('SIGKILL')
}
const [code,signal]=await first.exit
assert(code!==0&&signal==='SIGKILL')
assert(!existsSync(dir+'/result.json'))
assert.equal(read('checkpoint').checkpoint.id,saved.checkpoint.id)
const classifier=saved.checkpoint.state.nodes.classify
assert(classifier.traceId)
console.log({signal,workflow:saved.workflowRunId,checkpoint:saved.checkpoint.id,completed:saved.checkpoint.completedNodeIds,trace:classifier.traceId})
writeFileSync(dir+'/stop.json',JSON.stringify({at:new Date().toISOString(),pid:first.proc.pid,signal,originalRun:saved.workflowRunId,checkpoint:saved.checkpoint.id,trace:classifier.traceId},null,2),{flag:'wx'})
const second=launch('--resume')
const [status]=await second.exit
assert.equal(status,0)
const result=read('result')
assert.equal(result.status,'succeeded')
// Omega assigns each execution its own run ID. The checkpoint links both attempts.
assert(result.id && saved.workflowRunId)
assert.equal(result.checkpoints[0].id,saved.checkpoint.id)
assert.deepEqual(result.checkpoints[0].completedNodeIds,saved.checkpoint.completedNodeIds)
for (const step of saved.checkpoint.state.steps) {
 const matches=result.steps.filter(x=>x.nodeId===step.nodeId)
 assert.equal(matches.length,1)
 for(const field of ['status','startedAt','endedAt','output','runtimeRunId','runtimeTraceId'])
  assert.deepEqual(matches[0][field],step[field],step.nodeId+' '+field)
}
assert.equal(result.steps.find(x=>x.nodeId==='classify').runtimeTraceId,classifier.traceId)
const events=readFileSync(dir+'/events.jsonl','utf8').trim().split('\n').map(JSON.parse)
const counts={}
for(const key of ['collect.completed','compare.completed','triage.checked','report.verified','workflow.finished']){
 counts[key]=events.filter(x=>x.kind===key).length
 assert.equal(counts[key],1,key)
}
const rows=readFileSync(root+'/shift.jsonl','utf8').trim().split('\n').map(JSON.parse)
assert.deepEqual(rows.map(r=>r.kind),['start','recovery','audit','end'])
assert.equal(rows[1].checkpoint,saved.checkpoint.id)
assert.equal(rows[2].workflowRunId,result.id)
assert(rows[2].writerVerified)
assert(existsSync(root+'/MORNING_REPORT.md'))
const receipt={source:fixture?'CI fixture':'Public frontend README and script names',model,tirion:false,signal,firstPid:first.proc.pid,secondPid:second.proc.pid,originalRun:saved.workflowRunId,resumedRun:result.id,completed:saved.checkpoint.completedNodeIds,reportTrace:result.steps.find(x=>x.nodeId==="report").runtimeTraceId,checkpoint:saved.checkpoint.id,classifierTrace:classifier.traceId,counts,status:result.status}
writeFileSync(dir+'/recovery.json',JSON.stringify(receipt,null,2),{flag:'wx'})
console.log(receipt)
