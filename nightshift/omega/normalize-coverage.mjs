import { readFileSync, writeFileSync } from 'node:fs'
const path = 'coverage/lcov.info'
let count = 0
const lines = readFileSync(path,'utf8').split('\n').map(line=>{
  if (!line.startsWith('SF:')) return line
  const source = line.slice(3).trim().replaceAll('\\','/').replace(/^\.\//,'')
  if (!source.startsWith('src/') || source.includes('..')) throw Error('Unexpected source path')
  count++
  return 'SF:nightshift/omega/'+source
})
if (!count) throw Error('No sources in LCOV')
writeFileSync(path, lines.join('\n'))
