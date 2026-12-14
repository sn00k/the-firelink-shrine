import test from 'node:test'
import assert from 'node:assert/strict'
import { serveGallery } from '../worker/sites-preview.ts'

const origin = 'https://firelink.test'
const data = { EMBERS_PREVIEW_KEY:'j'.repeat(43) }
const publicData = {...data,FIRELINK_PUBLIC_READ:'true'}
const known = '1797180558405-1581711640397881528'
const actual = '/media/' + known
const missing = '/media/1797180558405-1581711640397881511'
const today = new Date().toISOString()
const calls=[]
const send=async (url, opts) => {
  const path=new URL(url).pathname
  calls.push(path)
  assert.equal(opts.headers['x-embers-preview-key'],data.EMBERS_PREVIEW_KEY)
  assert.equal(opts.redirect,'manual')
  if (path === '/api/embers') return Response.json({items:[{id:known, caption:'Coal', createdAt:today, pinned:true, src:'https://example.test/never-forward'}]})
  if (path === '/api/bonfire') return Response.json({
    event:{title:'Raid',startsAt:today,url:'https://discord.com/events/187816636110209035/1581711640397881528',location:'Voice – Undead Settlement',description:'Guild night'},
  })
  if (path === actual) return new Response(new Uint8Array([0x89,0x50,0x4e,0x47]),{headers:{'content-type':'image/png'}})
  throw new Error('an unexpected path reached the upstream worker')
}
function caches() {
  const entries = new Map()
  return { entries, match:async key=>entries.get(key.url)?.clone(), put:async (key,res)=>entries.set(key.url,res) }
}
test('private mode is still authenticated and never reads a public cache', async () => {
  const cache=caches()
  calls.length=0
  assert.equal((await serveGallery(new Request(origin+'/api/embers'), data, send, undefined, cache)).status,404)
  assert.deepEqual(calls,[])
  const response=await serveGallery(new Request(origin+'/api/bonfire',{headers:{'oai-authenticated-user-id':'owner'}}), data, send, undefined, cache)
  assert.equal((await response.json()).event.location,'Voice – Undead Settlement')
  assert.equal(cache.entries.size,0)
})
test('public mode permits only opt-in reads; rejected media IDs and writes never reach storage', async () => {
  const cache=caches()
  calls.length=0
  const get=(path,init)=>serveGallery(new Request(origin+path,init),publicData,send,undefined,cache)
  const first=await get('/api/embers?a=first')
  assert.equal(first.status,200)
  assert.equal(first.headers.get('cache-control'),'private, no-store')
  assert.equal((await first.json()).items[0].src,actual)
  assert.equal((await get('/api/embers?a=second')).status,200)
  assert.equal((await get(missing)).status,404)
  assert.equal((await get(actual)).headers.get('content-type'),'image/png')
  assert.equal((await get(actual)).status,200)
  const { event }=await (await get('/api/bonfire')).json()
  assert.equal(event.description,'Guild night')
  assert.equal(event.location,'Discord voice')
  assert.equal((await get(actual,{method:'POST'})).status,404)
  assert.equal((await get('/api/discord')).status,404)
  assert.deepEqual(calls,['/api/embers',actual,'/api/bonfire'])
  assert.ok([...cache.entries.values()].every(res=>res.headers.get('cache-control')==='public, max-age=30'))
})
