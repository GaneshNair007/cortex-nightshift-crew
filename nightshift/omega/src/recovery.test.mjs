import test from 'node:test'
import assert from 'node:assert/strict'
import {planResume} from './recovery.mjs'
const first={kind:'start',at:new Date(0).toISOString(),duration:6000,interval:1000}
const audit={kind:'audit',slot:'slot-1000',fingerprint:'source-a'}
const plan=(rows,state,now=1200)=>planResume([first,...rows],{intervalMs:1000,...state},now)
test('pending epoch zero is retained',()=>{
 assert.equal(plan([],{pendingSlot:0}).next,0)
})
test('completed slot without log is replayed from disk',()=>{
 const p=plan([],{lastCompletedSlot:1000})
 assert.equal(p.replay,true)
 assert.equal(p.next,1000)
})
test('prior fingerprint, original start and error count survive',()=>{
 assert.deepEqual(plan([audit,{kind:'error'},{kind:'recovery'}],{lastCompletedSlot:1000}),
  {start:0,prior:'source-a',next:2000,replay:false,errors:1})
 assert.equal(plan([audit],{lastCompletedSlot:1000},6000).next,6000)
})
test('reject finished, inconsistent and malformed shifts',()=>{
 for(const rows of [[first],[audit,audit],[{kind:'end'}],[null],[{kind:'audit'}]]){
   assert.throws(()=>plan(rows,{}))
 }
 for(const state of [{pendingSlot:-1},{pendingSlot:500},{pendingSlot:2000},{intervalMs:0},{pendingSlot:1000,lastCompletedSlot:1000}]){
   assert.throws(()=>plan([],state))
 }
})
