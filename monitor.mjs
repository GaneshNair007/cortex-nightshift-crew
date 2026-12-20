import {readFileSync, appendFileSync, existsSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {setTimeout as wait} from 'node:timers/promises'

// Observe a separate runner. Never write into its evidence directory.
const dir = process.argv[2]
if (!/^runs\/[\w-]+$/.test(dir ?? '')) throw Error('Use runs/NAME')
const path = dir + '/shift.jsonl'
const record = data => {
  const row = JSON.stringify({checkedAt:new Date().toISOString(), ...data})
  appendFileSync(dir + '-monitor.jsonl', row + '\n')

}
const read = () => readFileSync(path,'utf8').trim().split('\n').map(line=>JSON.parse(line))
if (!existsSync(path)) throw Error('Start the shift first')
let count = 0
for (;;) {
  const rows = read()
  const start = rows[0]
  const last = rows.at(-1)
  if (start.kind !== 'start' || start.interval !== 300000 || !Number.isFinite(Date.parse(last.at))) throw Error('Invalid shift')
  const audits = rows.filter(r=>r.kind==='audit')
  const errors = rows.filter(r=>r.kind==='error').length
  if (count !== rows.length) {
    record({phase:last.kind,audits:audits.length,errors,liveWriterConfigured:start.model!=='scripted',tirionEnabled:start.tirion===true,latest:new Date(last.at).toISOString()})
    count = rows.length
  }
  if (last.kind === 'end') {
    const result = spawnSync(process.execPath,['verify-shift.mjs',dir,'--require-live'],{encoding:'utf8',timeout:60000})
    record({timingVerified:result.status===0,liveWriterConfigured:start.model!=='scripted',
      sessionRecorded:audits.some(a=>a.proposal==='verified' && a.session),
      manualReview:['Tirion authorship','unattended execution','PR gate','demo and feedback']})
    process.exitCode = result.status===0 ? 0 : 1
    break
  }
  if (Date.now()-Date.parse(last.at)>start.interval*1.5 || Date.now()-Date.parse(start.at)>7*3600000) {
    record({phase:'stalled',latest:new Date(last.at).toISOString()})
    process.exitCode = 1
    break
  }
  await wait(30000)
}
