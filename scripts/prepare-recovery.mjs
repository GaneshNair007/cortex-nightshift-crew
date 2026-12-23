import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const target=process.argv[2]
if(!target)throw Error('Pass the CORTEX-CLOUD-AUTOPILOT- frontend directory')
const scriptNames=Object.keys(JSON.parse(readFileSync(join(target,'package.json'),'utf8')).scripts)
const manifest=JSON.stringify({scripts:Object.fromEntries(scriptNames.map(name=>[name,'']))})+'\r\n'
const readme=readFileSync(join(target,'README.md'),'utf8').replaceAll('\r\n','\n').trimEnd()+'\r\n'
const hash=createHash('sha256').update(JSON.stringify([manifest,readme])).digest('hex')
assert.equal(hash,'feee982de7e26f7acd2bbd5f311f450dcdf0f1c94a7251389df82851e6191823','Public source changed. Do not substitute a different input.')
mkdirSync('runs',{recursive:true})
mkdirSync('runs/public-source')
writeFileSync('runs/public-source/package.json',manifest,{flag:'wx'})
writeFileSync('runs/public-source/README.md',readme,{flag:'wx'})
console.log('Pinned public README and script names prepared.')
