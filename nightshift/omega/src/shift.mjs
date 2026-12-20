import { mkdirSync, readFileSync, appendFileSync, writeFileSync, renameSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { tickDocs } from './docs-workflow.ts'

const [source, destination, mode] = process.argv.slice(2)
if (!source || !destination || (mode && mode !== '--once')) throw Error('Expected SOURCE NEW_DIRECTORY [--once]')
const root = resolve(destination)
mkdirSync(root) // Exclusive run directory, never mix two processes
const start = Date.now()
const boot = performance.now()
let prior, changed=0, held=0, errors=0
const interval = 300000
const duration = mode ? 0 : 6.5 * 3600000
const read = path => readFileSync(path, 'utf8')
const model = process.env.DOCS_OMEGA_MODEL || undefined
const worker = process.env.DOCS_ENABLE_TIRION === '1' ? {
  executable: process.env.TIRION_BIN || 'tirion',
  profile: process.env.TIRION_PROFILE, model: process.env.TIRION_MODEL
} : undefined
if (worker && (!worker.profile || !worker.model)) throw Error('Missing Tirion profile or model')
const log = join(root, 'shift.jsonl')
function record(event) {
  const row = { elapsedMs: Math.round(performance.now()-boot), at: new Date().toISOString(), ...event }
  appendFileSync(log, JSON.stringify(row) + '\n')
  console.log(row)
}
record({kind:'start', interval, duration, model:model || 'scripted', tirion:Boolean(worker)})
for (let n = 0; ; n++) {
  const now = Date.now()
  try {
    const result = await tickDocs(root, source, now, interval, model, worker)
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
    if (mode) process.exitCode = 1
  }
  if (now-start >= duration || errors >= 3) break
  await wait(Math.max(1000, start+(n+1)*interval-Date.now()))
}
record({kind:'end'})
