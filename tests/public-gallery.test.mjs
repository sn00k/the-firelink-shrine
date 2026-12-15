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

test('older gallery pages and their media are only fetched with signed references', async () => {
  const paths = []
  const older = '1797180558000-1581711640397881529'
  const olderMedia = '/media/' + older
  const get = path => serveGallery(new Request(origin + path), publicData, async url => {
    const target = new URL(url)
    paths.push(target.pathname + target.search)
    if (target.pathname === '/api/embers' && !target.search) {
      return Response.json({ items: [{ id: known, pinned: true }], nextCursor: known })
    }
    if (target.pathname === '/api/embers' && target.search === '?before=' + known) {
      return Response.json({ items: [{ id: older, caption: 'Older ember' }, { id: known, pinned: true }] })
    }
    if (target.pathname === olderMedia) return new Response('image', { headers: { 'content-type': 'image/webp' } })
    return new Response(null, { status: 404 })
  }, undefined, cache)
  const cache = caches()
  const first = await (await get('/api/embers')).json()
  assert.match(first.nextCursor, new RegExp('^' + known + '\\.[0-9a-f]{64}$'))
  assert.match(first.items[0].src, /\?v=[0-9a-f]{64}$/)
  assert.equal((await get('/api/embers?before=' + known)).status, 404)
  assert.equal((await get('/api/embers?before=' + first.nextCursor + '.extra')).status, 404)
  assert.equal((await get(olderMedia)).status, 404)
  assert.deepEqual(paths, ['/api/embers'])
  const olderPage = await (await get('/api/embers?before=' + first.nextCursor)).json()
  assert.equal(olderPage.nextCursor, undefined)
  assert.equal(olderPage.items.length, 1)
  assert.equal(olderPage.items[0].id, older)
  const asset = olderPage.items[0].src
  assert.equal((await get(asset.replace(older, known))).status, 404)
  assert.equal(await (await get(asset)).text(), 'image')
  assert.deepEqual(paths, ['/api/embers', '/api/embers?before=' + known, olderMedia])
})
test('raid cards can link directly to the signup message without exposing its roster or description', async () => {
  const url = 'https://discord.com/channels/100000000000000001/100000000000000002/100000000000000003'
  const fake = { title:'Mount Hyjal',startsAt:today,url,source:'raid-helper', description:'private text',
    signUps:[{ name:'Player' }], classes:[{name:'Mage',count:2,userId:'secret'}, {name:'Not a class',count:1}] }
  const resp = await serveGallery(new Request(origin+'/api/bonfire'), publicData, async()=>Response.json({
    event:fake,upcoming:[{...fake,url:'https://example.test/raid'}],
  }), undefined, caches())
  const { event, upcoming } = await resp.json()
  assert.deepEqual(event,{title:'Mount Hyjal',startsAt:today,url,source:'raid-helper',classes:[{name:'Mage',count:2}]})
  assert.deepEqual(upcoming,[])
})

test('raid composition exposes only validated aggregate roles, specs and icon IDs', async () => {
  const url = 'https://discord.com/channels/100000000000000001/100000000000000002/100000000000000003'
  const fake = { title:'Mount Hyjal', startsAt:today, url, source:'raid-helper', confirmedCount:2,
    statuses:[{name:'Late',count:1,userId:'secret'},{name:'Bench',count:2,iconId:'123456789012345678'},
      {name:'Tentative',count:0},{name:'Absence',count:9}],
    roles:[{name:'Tanks',count:0,userId:'secret'}, {name:'Ranged',count:2,iconId:'592446395596931072'},
      {name:'Dps',count:2}, {name:'Melee',count:-1}],
    classes:[{name:'Mage',count:2,iconId:'579532030161977355',specs:[
      {name:'Arcane',count:1,iconId:'637564231545389056',userId:'secret'},
      {name:'Frost',count:1,iconId:'https://example.test/a'}, {name:'Fire',count:3},
      {name:'<script>',count:1}]}] }
  const resp = await serveGallery(new Request(origin+'/api/bonfire'), publicData,
    async()=>Response.json({event:fake}), undefined, caches())
  const { event } = await resp.json()
  assert.deepEqual(event,{title:'Mount Hyjal',startsAt:today,url,source:'raid-helper',confirmedCount:2,
    statuses:[{name:'Bench',count:2,iconId:'123456789012345678'},{name:'Late',count:1}],
    roles:[{name:'Tanks',count:0},{name:'Ranged',count:2,iconId:'592446395596931072'}],
    classes:[{name:'Mage',count:2,iconId:'579532030161977355',specs:[
      {name:'Arcane',count:1,iconId:'637564231545389056'},{name:'Frost',count:1}]}]})
})
