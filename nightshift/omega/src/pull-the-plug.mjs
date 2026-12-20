import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {mkdtempSync,readFileSync,existsSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {once} from 'node:events'

const dir=mkdtempSync('omega-recovery-')
const entry=fileURLToPath(new URL('./docs-workflow.ts',import.meta.url))
const read=name=>readFileSync(join(dir,name),'utf8')
const env={...process.env,DOCS_ENABLE_TIRION:'0'}
writeFileSync(join(dir,'README.md'),'npm run lint\nnpm run lint:console\n')
writeFileSync(join(dir,'package.json'),JSON.stringify({scripts:{lint:'tsc --noEmit'}}))
const child=spawn(process.execPath,[entry,'--hang',dir],{env,stdio:'ignore'})
const stopped=once(child,'exit')
const limit=Date.now()+90000
try{
 while(!existsSync(join(dir,'interruption-ready'))){
   if(child.exitCode!==null||Date.now()>limit)throw Error('Checkpoint timeout')
   await delay(50)
 }
} finally {
 if(child.exitCode===null)child.kill('SIGKILL')
}
const [,signal]=await stopped
assert.equal(signal,'SIGKILL')
const checkpoint=JSON.parse(read('checkpoint.json')).checkpoint
assert(checkpoint.completedNodeIds.includes('collect'))
const resumed=spawn(process.execPath,[entry,'--resume',dir],{env,stdio:'inherit',timeout:180000})
const [code]=await once(resumed,'exit')
assert.equal(code,0)
const rows=read('events.jsonl').trim().split('\n').map(line=>JSON.parse(line))
for(const kind of ['collect.completed','compare.completed','report.verified'])assert.equal(rows.filter(r=>r.kind===kind).length,1)
const result=JSON.parse(read('result.json'))
assert.deepEqual(result.output.unknown,['lint:console'])
const agents=result.steps.filter(step=>step.kind==='agent').map(step=>({role:step.nodeId,run:step.runtimeRunId}))
if(env.DOCS_OMEGA_MODEL)assert.deepEqual(agents.map(a=>a.role),['classify','report'])
const proof={at:new Date().toISOString(),fixture:true,signal,completed:checkpoint.completedNodeIds,
  restarted:true,collectionCount:1,comparisonCount:1,model:env.DOCS_OMEGA_MODEL||'scripted',agents,status:result.status}
writeFileSync(join(dir,'proof.json'),JSON.stringify(proof,null,2))
console.log(proof)
