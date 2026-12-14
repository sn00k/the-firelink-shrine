import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planRetention } from './retention-plan.ts'
const a = '1700000000000-100000000000000001'
const b = '1700000001000-100000000000000002'
const c = '1700000002000-100000000000000003'
test('the 850,000,000-byte budget is inclusive and independent of image count', () => {
  const full = Array.from({length: 500}, (_, i) => ({
    id: '1700000000000-' + String(100000000000000000n + BigInt(i)), size: 1_699_998,
  }))
  assert.deepEqual(planRetention(full, new Set(), 1000), {fits:true, evict:[], bytesAfter:850_000_000})
})
test('over budget skips pins and always selects oldest eligible even when input is out of order', () => {
  assert.deepEqual(planRetention([{id:c,size:20},{id:a,size:20},{id:b,size:20}], new Set([a]), 20, 65),
    {fits:true,evict:[b],bytesAfter:60})
})
test('legacy unknown sizes are reserved and incomplete/corrupt state never spends deletions', () => {
  assert.deepEqual(planRetention([{id:a},{id:b,size:1}], new Set([a]), 1, 2_000_001),
    {fits:true,evict:[b],bytesAfter:2_000_001})
  assert.deepEqual(planRetention([{id:a},{id:b,size:1}], new Set([a,b]), 1, 2_000_001),{fits:false,evict:[]})
  assert.deepEqual(planRetention([{id:a,size:0}],new Set(),1),{fits:false,evict:[]})
  assert.deepEqual(planRetention([{id:a,size:1},{id:a,size:1}],new Set(),1),{fits:false,evict:[]})
})
