import test from 'node:test';
import assert from 'node:assert/strict';
import { requiredGate } from './required-gate.mjs';
const good={verify:'success',scan:'success',revision:'a'.repeat(40),expectedRevision:'a'.repeat(40),project:'GaneshNair007_cortex-nightshift-crew',expectedProject:'GaneshNair007_cortex-nightshift-crew',evidence:'verified'};
test('requires explicit success and exact project/revision evidence',()=>{
 assert.equal(requiredGate(good),true);
 for(const patch of [{verify:'failure'},{verify:'skipped'},{scan:'failure'},{scan:'cancelled'},{scan:'skipped'},{evidence:'pending'},{evidence:'failed'},{revision:'b'.repeat(40)},{project:'wrong'},{expectedRevision:'unknown'}]) assert.equal(requiredGate({...good,...patch}),false);
});
