import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EmbersCoordinator } from './retention-coordinator.ts'
const a='1700000000000-100000000000000001', b='1700000001000-100000000000000002', c='1700000002000-100000000000000003'
function fixture({fail=false}={}) {
  let s={entries:[{id:a,size:6,caption:'A',state:'ready'},{id:b,size:6,caption:'B',state:'ready'}],pins:[],evicted:[]}, operations=[]
  const co = new EmbersCoordinator({
    read:async()=>structuredClone(s), commit:async next=>{s=structuredClone(next)},
    put:async id=>{operations.push(['put',id]); if(fail) throw new Error('storage offline')},
    remove:async id=>{assert.ok(s.evicted.includes(id)); operations.push(['delete',id])},
  })
  return {co,operations,state:()=>s}
}
test('concurrent pin before put protects oldest and suppresses resurrection of the next oldest', async()=>{
  const {co, operations,state}=fixture()
  await Promise.all([co.setPins([a]),co.put(c,new Uint8Array(4),'image/webp','C',15)])
  assert.deepEqual(operations,[['put',c],['delete',b]])
  assert.deepEqual(state().pins,[a])
  assert.equal(await co.put(b,new Uint8Array(1),'image/png','B',15),false)
  assert.deepEqual((await co.list()).rows.map(r=>r.id),[a,c])
})
test('storage failure does not delete an existing blob or repeat mutations', async()=>{
  const {co,operations}=fixture({fail:true})
  await assert.rejects(co.put(c,new Uint8Array(4),'image/png','C',15),/storage offline/)
  await assert.rejects(co.setPins([a]),/needs reconciliation/)
  assert.deepEqual(operations,[['put',c]])
  assert.deepEqual((await co.list()).rows.map(r=>r.id),[b,a])
})
