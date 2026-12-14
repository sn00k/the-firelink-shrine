import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import worker, { EmbersRetention } from './index.ts'

const orig = 'https://worker.test'
const token = 'x'.repeat(43)
const inverted = (id) => ('published/' + String(9_999_999_999_999-Number(id.slice(0,13))).padStart(13,'0') + id.slice(13))
const ids = Array.from({length:28},(_, i)=>String(1700000000000 + i) + '-' + String(100000000000000000n+BigInt(i)))
const sha = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))).toString('hex')
const storage = {
  sql: null,
  transactionSync(f) {
    db.exec('BEGIN')
    try {const value=f();db.exec('COMMIT');return value}
    catch(e){db.exec('ROLLBACK');throw e}
  },
}
const db = new DatabaseSync(':memory:')
storage.sql = {exec(q, ...args) {
  const operation = db.prepare(q)
  if (q.startsWith('SELECT')) return { toArray: () => operation.all(...args) }
  operation.run(...args); return {toArray:()=>[]}
}}

test('production Worker entry point seeds cold catalog, protects private pagination and serves archived media', async () => {
  const records = new Map(ids.map(id=>[inverted(id),{value:new Uint8Array([5,6]),metadata:{mime:'image/png',caption:id,size:2}}]))
  records.set('settings/pinned-embers',{value:JSON.stringify([ids[0]])})
  const deletes=[]
  const env = {
    TEST_ONLY:'true', PREVIEW_READ_KEY_SHA256:sha, EMBERS_PINNING_ENABLED:'true',
    EMBERS_RETENTION_MODE:'seed',
    EMBERS_KV:{
      list:async({prefix})=>({keys:[...records].filter(([k])=>k.startsWith(prefix)).map(([name,v])=>({name,metadata:v.metadata})), list_complete:true}),
      get:async k=>records.get(k)?.value??null,
      getWithMetadata:async k=>records.get(k)??{value:null},
      put:async(k,value,{metadata})=>records.set(k,{value,metadata}),
      delete:async k=>{deletes.push(k);records.delete(k)},
    },
  }
  let coordinator = new EmbersRetention({storage},env)
  env.EMBERS_RETENTION = {idFromName:()=>1,get:()=>({fetch:r=>coordinator.fetch(r)})}
  const rt=(u,options)=>coordinator.fetch(new Request('https://retention.internal'+u,options))
  const req=(u,auth=true)=>worker.fetch(new Request(orig+u,{headers:auth?{'x-embers-preview-key':token}:{}}),env,{waitUntil:()=>{}})
  const tasks=[]
  worker.scheduled({},env,{waitUntil:p=>tasks.push(p)})
  await Promise.all(tasks)
  assert.deepEqual(deletes,[])
  env.EMBERS_RETENTION_MODE='review'
  coordinator = new EmbersRetention({storage},env)
  assert.equal((await req('/api/embers',false)).status,404)
  const first=await (await req('/api/embers')).json()
  assert.equal(first.items.length,25)
  assert.equal(first.items[0].id,ids[0])
  assert.equal(first.items[0].pinned,true)
  const second=await (await req('/api/embers?before='+first.nextCursor)).json()
  assert.deepEqual(second.items.map(i=>i.id),[ids[3],ids[2],ids[1]])
  assert.equal(second.nextCursor,null)
  assert.deepEqual(new Uint8Array(await (await req('/media/'+ids[2])).arrayBuffer()),new Uint8Array([5,6]))
  assert.equal((await req('/api/embers?before=bad')).status,400)
  const incoming='1700000008000-100000000000000099'
  assert.equal((await rt('/publish?id='+incoming,{method:'POST',headers:{'content-type':'image/png'},body:new Uint8Array([1,2,3])})).status,409)
  env.EMBERS_RETENTION_MODE='active'
  assert.equal(await (await rt('/publish?id='+incoming+'&caption=test',{method:'POST',headers:{'content-type':'image/png'},body:new Uint8Array([1,2,3])})).json(),true)
  assert.equal((await (await req('/api/embers')).json()).items[1].id,incoming)
  assert.equal(await (await rt('/remove?id='+incoming,{method:'DELETE'})).json(),true)
  assert.equal((await req('/media/'+incoming)).status,404)
  assert.deepEqual(deletes,[inverted(incoming)])
})
