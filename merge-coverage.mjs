import {readFileSync,appendFileSync} from 'node:fs'
const required=['verify-shift.mjs','monitor.mjs','nightshift/omega/src/shift.mjs','nightshift/omega/src/pull-the-plug.mjs','nightshift/omega/src/sonar-review.mjs']
let report='',sources=[]
for(let attempt=0;attempt<20;attempt++){
  report=readFileSync('coverage/runtime.info','utf8').replace(/^SF:.*$/gm,line=>line.replaceAll('\\','/'))
  sources=report.split('\n').filter(line=>line.startsWith('SF:')).map(line=>line.trim().slice(3))
  if(required.every(file=>sources.includes(file)))break
  await new Promise(resolve=>setTimeout(resolve,50))
}
for(const file of required){
  if(!sources.includes(file))throw Error('Missing runtime coverage for '+file)
}
appendFileSync('coverage/lcov.info','\n'+report)
