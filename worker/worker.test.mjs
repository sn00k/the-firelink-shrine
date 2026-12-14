import test from 'node:test'
import assert from 'node:assert/strict'
import worker from './index.ts'

const origin = 'https://firelink.test'
const guild = '100000000000000001'
const channel = '100000000000000002'
const role = '100000000000000003'
const application = '100000000000000004'
const attachment = '100000000000000005'
const next = '100000000000000006'
const pairs = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])
const publicKey = Buffer.from(await crypto.subtle.exportKey('raw', pairs.publicKey)).toString('hex')
const deliveryMillis = Date.now()
const interactionID = String((BigInt(deliveryMillis - 1420070400000) << 22n) + 1n)
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR0sAAAAASUVORK5CYII=', 'base64')
const url = 'https://cdn.discordapp.com/attachments/' + channel + '/' + attachment + '/screenshot.png'
const env = { DISCORD_GUILD_ID: guild, DISCORD_CHANNEL_ID: channel, DISCORD_ALLOWED_ROLE_IDS: role,
  DISCORD_APPLICATION_ID: application, DISCORD_PUBLIC_KEY: publicKey, DISCORD_BOT_TOKEN: 'test-token' }
const gallery = () => {
  const values = new Map()
  return {
    list: async ({ prefix, limit }) => ({ objects: [...values.keys()].filter((k) => k.startsWith(prefix)).sort().slice(0, limit)
      .map((key) => ({ key, customMetadata: values.get(key).customMetadata })) }),
    put: async (key, bytes, info) => values.set(key, { ...info, bytes: Uint8Array.from(bytes) }),
    get: async (key) => {
      const o = values.get(key)
      return o && { ...o, size: o.bytes.length, body: new Response(o.bytes).body }
    },
    delete: async (key) => values.delete(key),
    head: async (key) => values.get(key),
  }
}
async function signedRequest(payload, { corrupt = false, age = 0 } = {}) {
  const timestamp = String(Math.floor(Date.now() / 1000) - age)
  const body = JSON.stringify(payload)
  const signature = corrupt ? 'ab'.repeat(64) : Buffer.from(await crypto.subtle.sign('Ed25519', pairs.privateKey,
    Buffer.from(timestamp + body))).toString('hex')
  return new Request(origin + '/api/discord', { method: 'POST', body,
    headers: { 'x-signature-timestamp': timestamp, 'x-signature-ed25519': signature } })
}
const command = (data, overrides = {}) => ({ id: interactionID, type: 2, guild_id: guild, channel_id: channel,
  application_id: application, member: { roles: [role] }, token: 'test-reply-token', data, ...overrides })
const add = (file = {}) => ({ name: 'ember', options: [
  { type: 11, name: 'bild', value: attachment }, { type: 3, name: 'bildtext', value: 'Rätt eld.' },
], resolved: { attachments: { [attachment]: { url, size: png.length, content_type: 'image/png', ...file } } } })

async function dispatch(path, config = {}, method = 'GET') {
  return worker.fetch(new Request(origin + path, { method }), config, { waitUntil: () => {} })
}
async function feed(payload, config = env, sign = {}) {
  const background = []
  const response = await worker.fetch(await signedRequest(payload, sign), config, { waitUntil: (p) => background.push(p) })
  await Promise.all(background)
  return [response.status, await response.json()]
}

test('honest fallback without bindings and delegation of static paths', async () => {
  assert.equal((await dispatch('/api/bonfire')).status, 503)
  assert.equal((await dispatch('/api/embers')).status, 503)
  assert.equal((await dispatch('/api/missing')).status, 404)
  assert.equal(await (await dispatch('/', { ASSETS: { fetch: () => new Response('shrine') } })).text(), 'shrine')
})

test('only next eligible Discord event and safe fields are emitted', async (t) => {
  const date = (delta) => new Date(Date.now() + delta).toISOString()
  const event = (id, name, offset, status = 1) => ({
    id, name, status, description: 'private internal details', entity_metadata: { location: 'private' },
    scheduled_start_time: date(offset), entity_type: 2,
  })
  t.mock.method(globalThis, 'fetch', (link, init) => {
    assert.match(link, /scheduled-events/)
    assert.equal(init.headers.authorization, 'Bot test-token')
    return Promise.resolve(Response.json([
      event('100000000000000008', 'Intern middag', 100),
      event('100000000000000009', 'Web: Inställt', 200, 4),
      event('100000000000000010', 'Web: Tidigare', -6000),
      event('100000000000000011', 'Web: Senare', 20_000),
      event(next, ' Web: Inledande blanksteg ignoreras', 1000),
      event(next, 'Web: Nästa spelkväll', 6000),
    ]))
  })
  const { event: found } = await (await dispatch('/api/bonfire', env)).json()
  assert.equal(found.title, 'Nästa spelkväll')
  assert.equal(found.url, 'https://discord.com/events/' + guild + '/' + next)
  assert.deepEqual(Object.keys(found).sort(), ['description', 'kind', 'startsAt', 'title', 'url'])
})

test('Discord PING, invalid signature, timestamp, and publication permissions', async () => {
  assert.deepEqual(await feed({ type: 1 }), [200, { type: 1 }])
  assert.equal((await feed({ type: 1 }, env, { corrupt: true }))[0], 401)
  assert.equal((await feed({ type: 1 }, env, { age: 600 }))[0], 401)
  for (const override of [{ member: { roles: [] } }, { guild_id: channel }, { channel_id: guild }]) {
    const [, body] = await feed(command(add(), override))
    assert.equal(body.type, 4)
    assert.match(body.data.content, /not authorised|Only Ember Keepers/)
  }
})

test('a signed command publishes a validated image, lists it, and removes it', async (t) => {
  const messages = []
  t.mock.method(globalThis, 'fetch', (link, init) => {
    if (init.method === 'PATCH') {
      messages.push(JSON.parse(init.body).content)
      return Promise.resolve(Response.json({}))
    }
    assert.equal(String(link), url)
    assert.equal(init.redirect, 'manual')
    return Promise.resolve(new Response(png))
  })
  const config = { ...env, EMBERS: gallery() }
  assert.deepEqual(await feed(command(add()), config), [200, { type: 5, data: { flags: 64 } }])
  const { items } = await (await dispatch('/api/embers', config)).json()
  assert.equal(items.length, 1)
  assert.equal(items[0].caption, 'Rätt eld.')
  assert.equal(items[0].id, deliveryMillis + '-' + interactionID)
  assert.match(messages[0], /Image published/)
  const response = await dispatch(items[0].src, config)
  assert.equal(response.headers.get('content-type'), 'image/png')
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png)
  assert.equal(await (await dispatch(items[0].src, config, 'HEAD')).text(), '')
  const remove = { name: 'ember-remove', options: [{ name: 'id', value: items[0].id }] }
  await feed(command(remove), config)
  assert.match(messages.at(-1), /Image removed/)
  assert.equal((await dispatch(items[0].src, config)).status, 404)
  assert.deepEqual(await (await dispatch('/api/embers', config)).json(), { items: [] })
})

test('larger, foreign and disguised attachments never reach R2', async (t) => {
  const messages = []
  let downloads = 0
  t.mock.method(globalThis, 'fetch', (link, init) => {
    if (init.method === 'PATCH') {
      messages.push(JSON.parse(init.body).content)
      return Promise.resolve(Response.json({}))
    }
    assert.equal(String(link), url)
    downloads++
    return Promise.resolve(new Response('<svg>this is not really a PNG</svg>'))
  })
  const config = { ...env, EMBERS: gallery() }
  for (const file of [{ size: 20_000_001 }, { size: 1_000_001 }, { url: 'https://cdn.discordapp.com.attacker.test/attachments/1' }, {}]) {
    const [, reply] = await feed(command(add(file)), config)
    if (reply.type === 4) messages.push(reply.data.content)
  }
  assert.match(messages[0], /20 MB/)
  assert.match(messages[1], /1 MB/)
  assert.match(messages[2], /from Discord/)
  assert.match(messages[3], /PNG/)
  assert.equal(downloads, 1)
  assert.deepEqual(await (await dispatch('/api/embers', config)).json(), { items: [] })
})

test('Images binding streams a larger upload and R2 receives only the small WebP', async (t) => {
  const screenshot = Buffer.alloc(20_000_000)
  png.copy(screenshot)
  const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64')
  const messages = []
  t.mock.method(globalThis, 'fetch', (link, init) => {
    if (init.method === 'PATCH') {
      messages.push(JSON.parse(init.body).content)
      return Promise.resolve(Response.json({}))
    }
    assert.equal(String(link), url)
    return Promise.resolve(new Response(screenshot))
  })
  const config = { ...env, EMBERS: gallery(), IMAGES: {
    input(stream) {
      return { transform(transform) {
        assert.deepEqual(transform, { width: 2048, height: 2048, fit: 'scale-down' })
        return { async output(options) {
          assert.deepEqual(options, { format: 'image/webp', quality: 82, anim: false })
          const received = Buffer.from(await new Response(stream).arrayBuffer())
          assert.deepEqual(received, screenshot)
          return { response: () => new Response(webp) }
        } }
      } }
    },
  } }
  await feed(command(add({ size: screenshot.length })), config)
  const { items } = await (await dispatch('/api/embers', config)).json()
  assert.equal(items.length, 1)
  assert.match(messages[0], /Image published/)
  const response = await dispatch(items[0].src, config)
  assert.equal(response.headers.get('content-type'), 'image/webp')
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), webp)
})


test('rejects transformed output above 2 MB without storing the original', async (t) => {
  const output = Buffer.alloc(2_000_001)
  output.write('RIFF', 0)
  output.write('WEBP', 8)
  const replies = []
  t.mock.method(globalThis, 'fetch', (link, init) => {
    if (init.method === 'PATCH') {
      replies.push(JSON.parse(init.body).content)
      return Promise.resolve(Response.json({}))
    }
    assert.equal(String(link), url)
    return Promise.resolve(new Response(png))
  })
  const config = { ...env, EMBERS: gallery(), IMAGES: {
    input(stream) {
      return { transform() { return { async output() {
        await new Response(stream).arrayBuffer()
        return { response: () => new Response(output) }
      } } } }
    },
  } }
  await feed(command(add({ size: 1_000_001 })), config)
  assert.match(replies[0], /over 2 MB.*Optimise an Image/)
  assert.deepEqual(await (await dispatch('/api/embers', config)).json(), { items: [] })
})

test('private KV staging: keeper saves and removes, but direct reads are blocked', async (t) => {
  const values = new Map()
  const messages = []
  const user = '100000000000000011'
  const config = { ...env, TEST_ONLY: 'true', EMBERS_KV: {
    list: async ({ limit }) => ({
      keys: [...values.keys()].slice(0, limit).map(name => ({ name })), list_complete: values.size <= limit,
    }),
    put: async (key, value, { metadata }) => { values.set(key, { value: Uint8Array.from(value), metadata }) },
    getWithMetadata: async key => values.has(key) ? { value: new Response(values.get(key).value).body } : { value: null },
    delete: key => values.delete(key),
  } }
  t.mock.method(globalThis, 'fetch', (link, init) => {
    if (init.method === 'PATCH') {
      messages.push(JSON.parse(init.body).content)
      return Promise.resolve(Response.json({}))
    }
    assert.equal(String(link), url)
    return Promise.resolve(new Response(png))
  })
  const tester = { member: { user: { id: user }, roles: [role] } }
  assert.equal((await feed(command(add(), {member:{roles:[]}}), config))[1].type, 4)
  assert.equal((await feed(command(add(), { ...tester, channel_id: guild }), config))[1].type, 4)
  assert.equal((await feed(command(add(), tester), config))[1].type, 5)
  assert.equal(values.size, 1)
  assert.deepEqual([...values.values()][0].metadata, { mime: 'image/png', caption: 'Rätt eld.', size: png.length })
  assert.match(messages.at(-1), /private test storage/)
  const id = deliveryMillis + '-' + interactionID
  for (const path of ['/', '/api/embers', '/api/bonfire', '/media/' + id]) {
    assert.equal((await dispatch(path, config)).status, 404)
  }
  await feed(command({ name: 'ember-remove', options: [{ name: 'id', value: id }] }, tester), config)
  assert.equal(values.size, 0)
  for (let i = 0; i < 200; i++) values.set('published/' + i, {})
  await feed(command(add(), tester), config)
  assert.equal(values.size, 200)
  assert.match(messages.at(-1), /gallery is full/)
})

test('English slash options accept a signed Discord ephemeral JPEG, without allowing arbitrary URLs', async (t) => {
  const calls = []
  const replies = []
  const jpeg = Uint8Array.from([255,216,255,224,1,2,3,4,5,6,7,8,9,10,255,217])
  const file = 'https://cdn.discordapp.com/ephemeral-attachments/' + channel + '/' + attachment + '/photo.jpeg?ex=aa&is=bb&hm=cc'
  t.mock.method(globalThis, 'fetch', (link, init) => {
    if (init.method === 'PATCH') {
      replies.push(JSON.parse(init.body).content)
      return Promise.resolve(Response.json({}))
    }
    calls.push(link)
    return Promise.resolve(new Response(jpeg))
  })
  const config = { ...env, EMBERS: gallery() }
  const payload = (link) => ({ name: 'ember',
    options: [{ name: 'image', type: 11, value: attachment }, { name: 'caption', type: 3, value: 'At the bonfire' }],
    resolved: { attachments: { [attachment]: { url: link, size: jpeg.length, content_type: 'image/jpeg' } } },
  })
  for (const invalid of [file.replace('cdn.discordapp.com', 'cdn.discordapp.com.example.org'),
    file.replace('/ephemeral-attachments/', '/other/'), file.replace(attachment, application)]) {
    const [, reply] = await feed(command(payload(invalid)), config)
    assert.equal(reply.type, 4)
    assert.match(reply.data.content, /from Discord/)
  }
  assert.equal((await feed(command(payload(file)), config))[1].type, 5)
  assert.deepEqual(calls, [file])
  assert.match(replies[0], /Image published/)
  assert.equal((await (await dispatch('/api/embers', config)).json()).items[0].caption, 'At the bonfire')
})

test('private Site proxy reads only authenticated gallery and media, and sees deletion', async () => {
  const { serveGallery } = await import('./sites-preview.ts')
  const key = 'x'.repeat(43)
  const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))).toString('hex')
  const id = deliveryMillis + '-' + interactionID
  const prefix = 'published/' + (9_999_999_999_999 - deliveryMillis) + '-' + interactionID
  const records = new Map([[prefix, { metadata: { mime:'image/png', caption:'Test upload' }, value: png }]])
  const config = { ...env, TEST_ONLY: 'true', PREVIEW_READ_KEY_SHA256: hash, EMBERS_KV: {
    list: async () => ({ keys: [...records].map(([name,o])=>({name,metadata:o.metadata})), list_complete:true }),
    getWithMetadata: async (name) => records.get(name) ?? { value:null },
    delete: async k => records.delete(k),
  } }
  const proxy = (path, loggedIn=true, secret=key) => serveGallery(
    new Request(origin + path,{headers: loggedIn ? {'oai-authenticated-user-id':'site-owner'} : {}}),
    {EMBERS_PREVIEW_KEY:secret},
    (target,init) => worker.fetch(new Request(target,init),config,{}),
  )
  assert.equal((await dispatch('/api/embers', config)).status,404)
  assert.equal((await dispatch('/media/'+id, config)).status,404)
  assert.equal((await proxy('/api/embers',false)).status,404)
  assert.equal((await proxy('/api/embers',true,'y'.repeat(43))).status,404)
  const items = (await (await proxy('/api/embers')).json()).items
  assert.deepEqual(items.map(i=>i.caption),['Test upload'])
  assert.match((await proxy(items[0].src)).headers.get('cache-control'), /no-store/)
  assert.deepEqual(Buffer.from(await (await proxy(items[0].src)).arrayBuffer()),png)
  assert.equal((await proxy('/api/bonfire')).status,404)
  await config.EMBERS_KV.delete(prefix)
  assert.equal((await proxy(items[0].src)).status,404)
  assert.deepEqual((await (await proxy('/api/embers')).json()).items,[])
})

const rolePreviewKey = 'r'.repeat(43)
const rolePreviewHash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rolePreviewKey))).toString('hex')
const roleOnlyPreview = (oldTester) => ({ TEST_ONLY:'true', DISCORD_ALLOWED_USER_IDS:oldTester, PREVIEW_READ_KEY_SHA256:rolePreviewHash })
async function privateEntries(config) {
  const request = new Request(origin + '/api/embers', {headers:{'x-embers-preview-key':rolePreviewKey}})
  const response = await worker.fetch(request, config, {waitUntil() {}})
  assert.equal(response.status, 200)
  return (await response.json()).items
}
test('private role-only commands ignore both admin and the old tester allowlist', async (t) => {
  const tester = '100000000000000015'
  const members = { user:{ id:tester }, roles:[], permissions:'8' }
  const config = { ...env, ...roleOnlyPreview(tester), EMBERS:gallery() }
  const fetchCalls = t.mock.method(globalThis, 'fetch', (link, init) => {
    if (init.method === 'PATCH') return Promise.resolve(Response.json({}))
    assert.equal(link, url)
    return Promise.resolve(new Response(png))
  })
  for (const data of [add(), { name:'ember-remove' }, {type:3, name:'Remove from Embers'}]) {
    const [,reply] = await feed(command(data,{member:members}),config)
    assert.equal(reply.type,4)
    assert.match(reply.data.content,/Only Ember Keepers/)
  }
  assert.equal(fetchCalls.mock.callCount(),0)
  const keeper = { user:{id:'100000000000000014'}, roles:[role], permissions:'0' }
  assert.equal((await feed(command(add(),{member:keeper,channel_id:guild}),config))[1].type,4)
  assert.equal((await feed(command(add(),{member:keeper}),{...config,DISCORD_ALLOWED_ROLE_IDS:''}))[1].type,4)
  assert.equal((await feed(command(add(),{member:keeper}),config))[1].type,5)
  assert.equal((await dispatch('/api/embers', config)).status,404)
  const [saved] = await privateEntries(config)
  const remove = { name:'ember-remove', options:[{ name:'id', value:saved.id }] }
  assert.equal((await feed(command(remove,{member:keeper}),config))[1].type,5)
  assert.equal((await privateEntries(config)).length,0)
})

test('only an authorised flame adds a channel image; context removal blocks automatic republishing', async (t) => {
  const values = new Map(), replies = [], requests = [], confirmations = []
  const author = '100000000000000013', keeper = '100000000000000014', visitor = '100000000000000015'
  let voters = [{id:visitor}], canReset = false
  const msg = { id: interactionID, channel_id: channel, author: {id:author}, content:'A cozy night message text',
    reactions: [{emoji:{name:'🔥',id:null},count_details:{normal:1}}],
    attachments:[{id:attachment,url,size:png.length,content_type:'image/png',description:'Gathered by the fire'}],
  }
  const store = {
    get: async k => values.get(k)?.value ?? null,
    put: async (k,v,o) => values.set(k,{ value:v, metadata:o.metadata }),
    list: async ({prefix}) => ({keys:[...values].filter(([k])=>k.startsWith(prefix)).map(([name,v])=>({name,metadata:v.metadata})),list_complete:true}),
    getWithMetadata: async k=>values.has(k)?{value:new Response(values.get(k).value).body}:{value:null},
    delete: async k=>values.delete(k),
  }
  const cfg = {...env, ...roleOnlyPreview(visitor), EMBERS_REACTIONS_UNTIL:'1', EMBERS_KV:store, DISCORD_EMBERS_CHANNEL_ID:channel, EMBERS_REACTIONS_ENABLED:'true',
    EMBERS_REACTIONS_NOT_BEFORE:String(deliveryMillis-1000), EMBERS_CONFIRM_PUBLICATION:'true'}
  t.mock.method(globalThis,'fetch',(link,init={})=>{
    requests.push(String(link))
    if (init.method==='POST') {
      assert.ok(link.endsWith('/channels/'+channel+'/messages'))
      const reply = JSON.parse(init.body)
      assert.equal(reply.message_reference.message_id,msg.id)
      assert.equal(reply.allowed_mentions.replied_user,false)
      assert.deepEqual(reply.allowed_mentions.parse,[])
      assert.ok(reply.enforce_nonce && reply.nonce.length<=25)
      assert.ok(values.size>0)
      confirmations.push(reply)
      return Promise.resolve(Response.json({}))
    }
    if (init.method==='DELETE') {
      assert.ok(link.endsWith('/' + encodeURIComponent('🔥')))
      if (!canReset) return Promise.resolve(new Response(null,{status:403}))
      voters = []
      return Promise.resolve(new Response(null,{status:204}))
    }
    if (init.method==='PATCH') { replies.push(JSON.parse(init.body).content);return Promise.resolve(Response.json({})) }
    if (link===url) return Promise.resolve(new Response(png))
    if (link.endsWith('/messages?limit=25')) return Promise.resolve(Response.json([{...msg,channel_id:guild},msg]))
    if (link.includes('/reactions/')) return Promise.resolve(Response.json(voters))
    if (link.includes('/members/')) return Promise.resolve(Response.json({roles:link.endsWith(keeper)?[role]:[]}))
    throw Error('Unexpected HTTP request')
  })
  async function tick(overrides={}) {
    let run
    worker.scheduled({}, {...cfg,...overrides}, {waitUntil(p){run=p}})
    return run
  }
  const items = () => privateEntries(cfg)
  await tick({EMBERS_REACTIONS_ENABLED:'false'})
  assert.equal(requests.length,0)
  await tick()
  assert.equal((await items()).length,0)
  assert.ok(!requests.includes(url))
  assert.equal(confirmations.length,0)
  voters = [{id:keeper}]
  await tick()
  const [image] = await items()
  assert.equal(image.caption,'') // neither ordinary chat nor attachment alt text is a caption
  await tick()
  assert.equal(requests.filter(x=>x===url).length,1)
  assert.equal(confirmations.length,1)
  const data = {type:3,name:'Remove from Embers',target_id:msg.id,resolved:{messages:{[msg.id]:msg}}}
  const bad = await feed(command(data,{member:{user:{id:visitor},roles:[],permissions:'8'}}),cfg)
  assert.equal(bad[1].type,4)
  assert.equal((await items()).length,1)
  const reset = {...cfg, EMBERS_RESET_REACTIONS:'true'}
  assert.equal((await feed(command(data),reset))[1].type,5)
  assert.match(replies.at(-1), /Image removed from Embers\..*stays blocked/)
  assert.equal((await items()).length,0)
  await tick()
  assert.equal((await items()).length,0)

  // Restore fixture state to test the successful reset independently.
  values.delete('suppressed/' + msg.id)
  await tick()
  assert.equal((await items()).length,1)
  canReset = true
  assert.equal((await feed(command(data),reset))[1].type,5)
  assert.match(replies.at(-1), /new approved 🔥 can add it again/)
  assert.equal((await items()).length,0)
  await tick()
  assert.equal((await items()).length,0)
  voters = [{id:keeper}]
  msg.content = ['Private notes', '  cApTiOn:  First night in Karazhan  ', ' More guild chat'].join('\n')
  await tick()
  assert.equal((await items()).length,1)
  assert.equal((await items())[0].id,image.id)
  assert.equal((await items())[0].caption,'First night in Karazhan')
})

test('pinned Embers preserve order, require authorisation, and unpin without deleting', async (t) => {
  const values = new Map()
  const older = interactionID
  const newer = String(BigInt(older) + (1000n << 22n))
  const unpublished = String(BigInt(newer) + (1000n << 22n))
  const keeper = '100000000000000014', visitor = '100000000000000015'
  const makeKey = (millis, id) => 'published/' + (9_999_999_999_999 - millis) + '-' + id
  values.set(makeKey(deliveryMillis, older), { value:png, metadata:{caption:'At the fire',mime:'image/png'} })
  values.set(makeKey(deliveryMillis+1000, newer), { value:png, metadata:{caption:'Into the depths',mime:'image/png'} })
  const store = {
    get: async k => values.get(k)?.value ?? null,
    put: async (k,v,o) => values.set(k,{ value:v, metadata:o?.metadata }),
    list: async ({prefix,limit}) => ({keys:[...values.keys()].filter(k=>k.startsWith(prefix)).sort().slice(0,limit)
      .map(name=>({name,metadata:values.get(name).metadata})),list_complete:true}),
    getWithMetadata: async k=>values.has(k)?{value:new Response(values.get(k).value).body,metadata:values.get(k).metadata}:{value:null},
    delete: async k=>values.delete(k),
  }
  const msg = (id) => ({ id, channel_id: channel, author:{id:visitor}, reactions:[{emoji:{name:'📌',id:null}}] })
  let messages = [msg(unpublished),msg(newer),msg(older)]
  const cfg = {...env, ...roleOnlyPreview(visitor), EMBERS_REACTIONS_UNTIL:'1', EMBERS_KV:store, DISCORD_EMBERS_CHANNEL_ID:channel, EMBERS_REACTIONS_ENABLED:'true',
    EMBERS_REACTIONS_NOT_BEFORE:String(deliveryMillis-1000), EMBERS_PINNING_ENABLED:'true'}
  const approved = new Set([older])
  t.mock.method(globalThis,'fetch',(link)=>{
    if (link.endsWith('/messages?limit=25')) return Promise.resolve(Response.json(messages))
    if (link.includes('/reactions/')) {
      assert.match(link, /%F0%9F%93%8C/)
      const id = link.split('/messages/')[1].split('/')[0]
      return Promise.resolve(Response.json([{id:approved.has(id)?keeper:visitor}]))
    }
    if (link.includes('/members/')) return Promise.resolve(Response.json({roles:link.endsWith(keeper)?[role]:[]}))
    throw Error('Unexpected HTTP request')
  })
  async function tick() {
    let run
    worker.scheduled({},cfg,{waitUntil(p){run=p}})
    return run
  }
  const entries = async () => (await privateEntries(cfg)).map(x=>[x.caption,x.pinned===true])
  await tick()
  assert.deepEqual(await entries(),[['At the fire',true],['Into the depths',false]])
  approved.add(newer)
  approved.add(unpublished)
  await tick()
  assert.deepEqual(await entries(),[['At the fire',true],['Into the depths',true]])
  messages = messages.map(m=>m.id===older?{...m,reactions:[]}:m)
  await tick()
  assert.deepEqual(await entries(),[['Into the depths',true],['At the fire',false]])
  messages = messages.map(m=>({...m,reactions:[]}))
  await tick()
  assert.deepEqual(await entries(),[['Into the depths',false],['At the fire',false]])
})

test('private Bonfire requires explicit opt-in and both access controls', async (t) => {
  const { serveGallery } = await import('./sites-preview.ts')
  const key = 'x'.repeat(43)
  const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))).toString('hex')
  const config = { ...env, TEST_ONLY: 'true', PREVIEW_READ_KEY_SHA256: hash }
  const proxyConfig = { EMBERS_PREVIEW_KEY: key }
  const eventURL = new URL('/api/bonfire', origin)
  let calls = 0
  let location = 'Orgrimmar'
  const end = new Date(Date.now() + 300_000).toISOString()
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    return Response.json([
      { id: application, name: 'Private event', status: 1, scheduled_start_time: new Date(Date.now() + 100_000).toISOString() },
      { id: next, name: 'Web: Test at the shrine', status: 1, scheduled_start_time: new Date(Date.now() + 200_000).toISOString(), description: 'A cozy night', entity_type: 3, entity_metadata: { location }, scheduled_end_time: end },
    ])
  })
  const relay = (url, opts) => worker.fetch(new Request(url, opts), { ...config, BONFIRE_PREVIEW_ENABLED: 'true' }, {})
  assert.equal((await serveGallery(new Request(eventURL), proxyConfig, relay)).status, 404)
  assert.equal((await relay(eventURL)).status, 404)
  assert.equal((await worker.fetch(new Request(eventURL, { headers: { 'x-embers-preview-key': key } }), config, {})).status, 404)
  assert.equal(calls, 0)
  const r = await serveGallery(new Request(eventURL, { headers: { 'oai-authenticated-user-id': 'owner' } }), proxyConfig, relay)
  assert.equal(r.status, 200)
  assert.equal(r.headers.get('cache-control'), 'private, no-store')
  const body = await r.json()
  assert.equal(body.event.title, 'Test at the shrine')
  assert.equal(body.event.url, 'https://discord.com/events/' + guild + '/' + next)
  assert.deepEqual(Object.keys(body.event).sort(), ['description', 'endsAt', 'location', 'startsAt', 'title', 'url'])
  assert.equal(body.event.location, 'Orgrimmar')
  assert.equal(body.event.description, 'A cozy night')
  assert.equal(body.event.endsAt, end)
  assert.equal(calls, 1)
  for (location of ['#praise-the-sun', 'https://discord.gg/example', '<#12345>']) {
    const restricted = await serveGallery(new Request(eventURL, { headers: { 'oai-authenticated-user-id': 'owner' } }), proxyConfig, relay)
    assert.equal((await restricted.json()).event.location, undefined)
  }
})

test('Bonfire shows the earliest three eligible events in chronological order', async (t) => {
  const { serveGallery } = await import('./sites-preview.ts')
  const auth = { 'oai-authenticated-user-id': 'owner' }
  const key = 'x'.repeat(43)
  const now = Date.now()
  const makeEvent = (suffix, name, offset, status = 1) => ({
    id: '1000000000000000' + suffix, name, status,
    description: 'A cozy night at the bonfire\n' + name + ' event details',
    scheduled_start_time: new Date(now + offset).toISOString(),
  })
  t.mock.method(globalThis, 'fetch', async () => Response.json([
    makeEvent('14', 'Web: Fourth', 240_000), makeEvent('12', 'Web: Second', 120_000),
    makeEvent('19', 'Private', 20_000), makeEvent('11', 'Web: First', 60_000),
    makeEvent('13', 'Web: Third', 180_000), makeEvent('17', 'Web: Cancelled', 25_000, 4),
    makeEvent('16', 'Web: Old', -60_000),
  ]))
  const r = await serveGallery(new Request(origin + '/api/bonfire', { headers: auth }), { EMBERS_PREVIEW_KEY: key },
    (url, opts) => worker.fetch(new Request(url, opts), env, {}))
  const result = await r.json()
  assert.equal(result.event.title, 'First')
  assert.equal(result.event.description, 'A cozy night at the bonfire\nWeb: First event details')
  assert.ok(result.upcoming.every(event => event.description === undefined))
  assert.deepEqual(result.upcoming.map(x => x.title), ['Second', 'Third'])
})

test('private voice events resolve the exact channel without exposing it on the public route', async (t) => {
  const { serveGallery } = await import('./sites-preview.ts')
  const key = 'x'.repeat(43)
  const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))).toString('hex')
  const config = { ...env, TEST_ONLY: 'true', BONFIRE_PREVIEW_ENABLED: 'true', PREVIEW_READ_KEY_SHA256: hash }
  const opts = { headers: { 'oai-authenticated-user-id': 'owner' } }
  let permission = true
  let lookups = 0
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === 'https://discord.com/api/v10/channels/' + channel) {
      lookups++
      return permission ? Response.json({ id: channel, guild_id: guild, type: 2, name: 'Orgrimmar' }) : new Response(null, { status: 403 })
    }
    assert.match(url, /scheduled-events/)
    return Response.json([{ id: next, channel_id: channel, name: 'Web: Voice hang', scheduled_start_time: new Date(Date.now() + 60_000).toISOString(), status: 1, entity_type: 2 }])
  })
  const req = new Request(origin + '/api/bonfire', opts)
  const get = () => serveGallery(req, { EMBERS_PREVIEW_KEY: key }, (url, opts) => worker.fetch(new Request(url, opts), config, {}))
  const publicEvent = await (await dispatch('/api/bonfire', env)).json()
  assert.equal(publicEvent.event.location, undefined)
  assert.equal(lookups, 0)
  const privateEvent = await (await get()).json()
  assert.equal(privateEvent.event.location, 'Voice – Orgrimmar')
  assert.equal(privateEvent.event.url, 'https://discord.com/events/' + guild + '/' + next)
  assert.equal(JSON.stringify(privateEvent).includes(channel), false)
  assert.equal(lookups, 1)
  permission = false
  const noAccess = await (await get()).json()
  assert.equal(noAccess.event.location, 'Discord voice')
  assert.equal(noAccess.event.title, 'Voice hang')
})

test('busy scheduled runs reserve pin capacity and stop under the Free external request limit', async (t) => {
  const voteIDs = (i) => Array.from({length:6}, (_,j) => ({id:String(100000000000001000n + BigInt(i * 6 + j))}))
  const messages = Array.from({length:25}, (_,i) => ({
    id:String(BigInt(interactionID)+BigInt(i)), channel_id:channel, author:{id:'100000000000000014'},
    attachments:[{id:attachment,url,size:png.length,content_type:'image/png'}],
    reactions:[{emoji:{name:'🔥',id:null}}]
  }))
  const kv = {
    get: async () => null,
    getWithMetadata: async () => ({value:null}),
    put: async () => assert.fail('an unauthorised scan must not write')
  }
  const network = t.mock.method(globalThis,'fetch',(link) => {
    if (link.endsWith('/messages?limit=25')) return Promise.resolve(Response.json(messages))
    if (link.includes('/reactions/')) {
      const seen = link.match(/messages\/(\d+)\/reactions/)[1]
      return Promise.resolve(Response.json(voteIDs(Number(BigInt(seen)-BigInt(interactionID)))))
    }
    assert.match(link,/\/members\//)
    return Promise.resolve(Response.json({roles:[]}))
  })
  let scan
  worker.scheduled({}, {...env, EMBERS_KV:kv, DISCORD_EMBERS_CHANNEL_ID:channel,
    EMBERS_REACTIONS_ENABLED:'true', EMBERS_PINNING_ENABLED:'true', EMBERS_REACTIONS_NOT_BEFORE:String(deliveryMillis-1000)},
    {waitUntil(p) { scan=p }})
  await scan
  assert.ok(network.mock.callCount() > 25)
  assert.ok(network.mock.callCount() <= 32)
})

test('1 MB attachment boundary and a role-gated size warning that survives another scan', async (t) => {
  const values = new Map(), posts = [], downloads = []
  const visitor = '100000000000000015', keeper = '100000000000000014', keeper2 = '100000000000000016'
  const id = (n) => String(BigInt(interactionID) + BigInt(n))
  const mkFile = (n, size) => ({ id:id(n), size, url:'https://cdn.discordapp.com/attachments/' + channel + '/' + id(n) + '/x.png', content_type:'image/png' })
  const exact = mkFile(10, 1_000_000), oversize = mkFile(11, 1_000_001), small = mkFile(12, 1000)
  const msg = (n, attachments) => ({id:id(n), channel_id:channel, author:{id:visitor}, attachments,
    reactions:[{emoji:{name:'🔥',id:null}}]})
  const messages = [msg(0,[oversize]),msg(1,[exact]),msg(2,[oversize,small]),msg(3,[oversize])]
  const store = {
    get: async k => values.get(k)?.value ?? null,
    put: async (k,v,o) => values.set(k,{ value:v, metadata:o?.metadata, expirationTtl:o?.expirationTtl }),
    list: async ({prefix}) => ({keys:[...values].filter(([k])=>k.startsWith(prefix)).map(([name,v])=>({name,metadata:v.metadata})),list_complete:true}),
    getWithMetadata: async k=>values.has(k)?{value:new Response(values.get(k).value).body,metadata:values.get(k).metadata}:{value:null},
    delete: async k=>values.delete(k),
  }
  let failOnce = true
  const toFull = new Uint8Array(1_000_000); toFull.set(png)
  t.mock.method(globalThis,'fetch',(link, init={})=>{
    if (init.method==='POST') {
      const body=JSON.parse(init.body)
      posts.push(body)
      if (failOnce) { failOnce=false;return Promise.resolve(new Response(null,{status:429})) }
      return Promise.resolve(Response.json({}))
    }
    if (link.endsWith('/messages?limit=25')) return Promise.resolve(Response.json(messages))
    if (link.includes('/reactions/')) return Promise.resolve(Response.json(link.includes('/messages/'+id(3)+'/') ? [{id:visitor}] : [{id:keeper},{id:keeper2}]))
    if (link.includes('/members/')) return Promise.resolve(Response.json({roles:(link.endsWith(keeper)||link.endsWith(keeper2))?[role]:[]}))
    if (link===exact.url || link===small.url) {
      downloads.push(link)
      return Promise.resolve(new Response(link===exact.url?toFull:png))
    }
    throw Error('Unexpected HTTP request')
  })
  const cfg = {...env, EMBERS_KV:store, DISCORD_EMBERS_CHANNEL_ID:channel, EMBERS_REACTIONS_ENABLED:'true', EMBERS_REACTIONS_NOT_BEFORE:String(deliveryMillis-1000)}
  async function tick() {
    let run
    worker.scheduled({},cfg,{waitUntil(p){run=p}})
    return run
  }
  await tick()
  assert.equal(values.has('warned-size/'+id(0)),false)
  await tick()
  assert.ok(values.get('warned-size/'+id(0)).expirationTtl >= 7*86400)
  await tick()
  assert.deepEqual(downloads,[exact.url,small.url])
  assert.equal(posts.length,2) // one rejected attempt, then a confirmed warning
  for (const body of posts) {
    assert.equal(body.message_reference.message_id,id(0))
    assert.deepEqual(body.allowed_mentions,{parse:[],replied_user:false})
    assert.match(body.content,/1 MB max/)
    assert.match(body.content,/Optimise an Image.*https:\/\/firelink\.robins\.nu/)
    assert.ok(body.enforce_nonce && body.nonce.length<=25)
  }
  assert.equal(posts[0].nonce,posts[1].nonce)
  assert.equal([...values.keys()].filter(k=>k.startsWith('published/')).length,2)
})
