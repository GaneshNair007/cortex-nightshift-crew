import {test} from 'node:test'
import assert from 'node:assert/strict'
import {review} from '../src/sonar-review.mjs'
const project='GaneshNair007_CORTEX-CLOUD-AUTOPILOT'
const page=issues=>async()=>({ok:true,json:async()=>({issues,total:issues.length})})
test('restrict all ambiguous and security-related findings',async()=>{
 const r=await review(page([{project,key:'one',type:'VULNERABILITY'},{project,key:'two',type:'BUG',impacts:[{softwareQuality:'SECURITY'}]},{project,key:'three',type:'CODE_SMELL',impacts:[{softwareQuality:'MAINTAINABILITY'}]}]))
 assert.equal(r.held,2)
 assert.equal(r.review,1)
})
test('errors must not be interpreted as clean scans',async()=>{
 await assert.rejects(review(async()=>({ok:false,status:403})),/unavailable/)
 await assert.rejects(review(page([{project,key:'a'},{project,key:'a'}])),/repeated/)
 await assert.rejects(review(async()=>({ok:true,json:async()=>({issues:[],total:3})})),/Incomplete/)
})
