import {readFileSync,appendFileSync} from 'node:fs'
const report=readFileSync('coverage/runtime.info','utf8').replace(/^SF:.*$/gm,line=>line.replaceAll('\\','/'))
const sources=report.split('\n').filter(line=>line.startsWith('SF:')).map(line=>line.trim().slice(3))
for(const file of ['verify-shift.mjs','monitor.mjs','nightshift/omega/src/shift.mjs','nightshift/omega/src/pull-the-plug.mjs','nightshift/omega/src/sonar-review.mjs']){
  if(!sources.includes(file))throw Error('Missing runtime coverage for '+file)
}
appendFileSync('coverage/lcov.info','\n'+report)
