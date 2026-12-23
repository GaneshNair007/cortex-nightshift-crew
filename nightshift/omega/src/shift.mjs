import { createHash } from "node:crypto"
import { createServer } from "node:net"
import { once } from "node:events"
import { planResume } from "./recovery.mjs"
import { existsSync, realpathSync, mkdirSync, readFileSync, appendFileSync, writeFileSync, renameSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { tickDocs } from './docs-workflow.ts'

const [source, destination, mode] = process.argv.slice(2)
if (!source || !destination || (mode && !['--once','--resume'].includes(mode))) throw Error('Expected SOURCE DIRECTORY [--once|--resume]')
const root = resolve(destination)
const resume = mode === '--resume'
if (!resume) mkdirSync(root)
// The process owns this local lock. The OS releases it even on abrupt exit.
const id = createHash('sha256').update(realpathSync.native(root)).digest('hex').slice(0,32)
const lock = createServer(client => client.destroy())
lock.listen(process.platform==='win32' ? '\\\\.\\pipe\\omega-'+id : '\0omega-'+id)
await once(lock,'listening')
lock.unref()
let start = Date.now(), offset=0
const boot = performance.now()
let prior, changed=0, held=0, errors=0
const interval = 300000
let duration = mode==='--once' ? 0 : 6.5 * 3600000
const read = path => readFileSync(path, 'utf8')
const model = process.env.DOCS_OMEGA_MODEL || undefined
const worker = process.env.DOCS_ENABLE_TIRION === '1' ? {
  executable: process.env.TIRION_BIN || 'tirion',
  profile: process.env.TIRION_PROFILE, model: process.env.TIRION_MODEL
} : undefined
if (worker && (!worker.profile || !worker.model)) throw Error('Missing Tirion profile or model')
const log = join(root, 'shift.jsonl')
function record(event) {
  const row = { elapsedMs: offset+Math.round(performance.now()-boot), at: new Date().toISOString(), ...event }
  appendFileSync(log, JSON.stringify(row) + '\n')
  console.log(row)
}
let replay=false, next=start
if (resume) {
  const raw=read(log)
  if (!raw.endsWith('\n')) throw Error('Incomplete final log row')
  const rows=raw.trim().split('\n').map(JSON.parse)
  const first=rows[0]
  const schedule=JSON.parse(read(join(root,'schedule.json')))
  const plan=planResume(rows,schedule,Date.now())
  if (interval!==first.interval || schedule.sourceDir!==resolve(source) ||
      schedule.liveModel!==model || first.model!==(model||'scripted') ||
      JSON.stringify(schedule.worker)!==JSON.stringify(worker) ||
      first.tirion!==Boolean(worker)) throw Error('Configuration changed')
  duration=first.duration
  ;({start,prior,errors,next,replay}=plan)
  changed=rows.filter(r=>r.kind==='audit'&&r.inputChanged).length
  held=rows.filter(r=>r.kind==='audit'&&r.decision==='HOLD').length
  const last=rows.at(-1)
  if (!Number.isSafeInteger(last.elapsedMs)) throw Error('Missing elapsed time')
  offset=last.elapsedMs
  const slot=schedule.pendingSlot??schedule.lastCompletedSlot
  const dir=join(root,'slot-'+slot)
  const checkpoint=join(dir,'checkpoint.json')
  const saved=existsSync(checkpoint)?JSON.parse(read(checkpoint)):null
  const events=join(dir,'events.jsonl')
  if (existsSync(events)) {
    const collected=read(events).trim().split('\n').map(JSON.parse).find(e=>e.kind==='collect.completed')
    const hash=createHash('sha256').update(JSON.stringify(['package.json','README.md'].map(n=>read(join(source,n))))).digest('hex')
    if ((replay || schedule.pendingSlot!==undefined) && collected && collected.fingerprint!==hash) throw Error('Input changed during interruption')
  }
  if (schedule.pendingSlot!==undefined && worker && existsSync(join(dir,'tirion-proposal')) &&
      !existsSync(join(dir,'tirion-proposal','result.json'))) throw Error('Interrupted proposal requires review')
  if (slot===undefined || (!saved && existsSync(events))) throw Error('Required checkpoint missing')
  if (replay && (!saved || !existsSync(join(dir,'result.json')))) throw Error('Missing replay evidence')
  if (schedule.pendingSlot===undefined && !replay) {
    const audit=rows.filter(r=>r.kind==='audit').at(-1)
    if (!audit || !existsSync(join(root,'MORNING_REPORT.md')) ||
        !read(join(root,'MORNING_REPORT.md')).includes(audit.workflowRunId)) {
      throw Error('Missing or stale handoff requires review')
    }
  }
  record({kind:'recovery',slot,previousRun:saved?.workflowRunId,checkpoint:saved?.checkpoint?.id,replay})
  if (schedule.pendingSlot===undefined && !replay && Date.now()-start>=duration) {
    record({kind:'end'})
    process.exit(0)
  }
} else record({kind:'start', interval, duration, model:model || 'scripted', tirion:Boolean(worker)})
for (;;) {
  if (next>Date.now()) await wait(next-Date.now())
  const now = Date.now()
  try {
    const result = replay ? {status:'completed',slot:next} : await tickDocs(root, source, now, interval, model, worker)
    replay=false
    const slot = 'slot-' + result.slot
    const dir = join(root, slot)
    if (result.status !== 'completed') throw Error(result.status)
    const events = read(join(dir,'events.jsonl')).trim().split('\n').map(line => JSON.parse(line))
    const {documented,scripts,fingerprint} = events.find(e => e.kind === 'collect.completed')
    const {unknown} = events.find(e => e.kind === 'compare.completed')
    const lines = read(join(source,'README.md')).split(/\r?\n/)
    const locations = unknown.flatMap(name => lines.flatMap((line,i) =>
      [...line.matchAll(/\bnpm run ([\w:-]+)/g)].some(m => m[1] === name) ? [{name,line:i+1}] : []))
    const {workflowRunId} = JSON.parse(read(join(dir,'checkpoint.json')))
    const proposal = events.find(e => e.kind === 'tirion.completed')
    const workflow = JSON.parse(read(join(dir,'result.json')))
    if (workflow.status!=='succeeded'||workflow.id!==workflowRunId) throw Error('Mismatched workflow result')
    const agents = workflow.steps.filter(step=>step.kind==='agent').map(step=>({
      role:step.nodeId,run:step.runtimeRunId,trace:step.runtimeTraceId,status:step.status
    }))
    if (model && !['classify','report'].every(role=>agents.some(a=>a.role===role && a.run && a.trace && a.status==='succeeded'))) throw Error('Incomplete live agent chain')
    const inputChanged = prior !== fingerprint
    if (inputChanged) changed++
    prior = fingerprint
    const decision = events.find(e=>e.kind==='triage.checked')?.decision
    const writerVerified = events.some(e=>e.kind==='report.verified')
    if (decision==='HOLD') held++
    record({kind:'audit', slot, agents, inputChanged, decision, fingerprint, writerVerified, workflowRunId, documented, scripts, unknown, locations,
      checkpoints:events.filter(e => e.kind === 'workflow.checkpointed').length,
      proposal:proposal?.status, session:proposal?.sessionId})
    const report = ['# Morning handoff',new Date().toISOString(),
      'Input versions observed: '+changed+' | Holds: '+held+' | Errors: '+errors,
      documented.length + ' distinct npm scripts checked against ' + scripts.length + ' available.',
      ...locations.map(x => '- README.md line '+x.line+' references missing script '+x.name),
      unknown.length ? 'Check the intended npm script before merging any change.' : 'No missing documented script detected.',
      'Triage: '+(decision || 'not requested'), 'Writer: '+(writerVerified ? model || 'scripted' : 'deterministic fallback'), 'Omega run: '+workflowRunId].join('\n\n')
    writeFileSync(join(root,'report.tmp'),report)
    renameSync(join(root,'report.tmp'),join(root,'MORNING_REPORT.md'))
  } catch(error) {
    errors++
    record({kind:'error', reason:error.name})
    console.error(error)
    if (resume || duration===0 || replay) { process.exitCode=1; break }
  }
  if (now-start >= duration || errors >= 3) break
  next=start+(Math.floor((now-start)/interval)+1)*interval
}
record({kind:'end'})
