import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import type { WorkerContext } from '../worker/types.ts'

async function run() {
  const bot = (await import(pathToFileURL(resolve('dist-bot/index.js')).href)).default as typeof import('../worker/index.ts').default
  const site = (await import(pathToFileURL(resolve('dist/server/index.js')).href)).default as typeof import('../worker/sites-entry.ts').default
  const context: WorkerContext = { waitUntil: () => {} }
  const base = 'https://firelink.test'
  const request = (path: string, init?: RequestInit) => new Request(base + path, init)

  const home = await site.fetch(request('/'), {}, context)
  assert.equal(home.status, 200)
  assert.match(await home.text(), /The Firelink Shrine/)
  assert.equal((await site.fetch(request('/api/embers'), {}, context)).status, 404)
  assert.equal((await site.fetch(request('/api/embers', { method: 'POST' }), { FIRELINK_PUBLIC_READ: 'true' }, context)).status, 404)

  const orig = globalThis.fetch
  try {
    globalThis.fetch = async (input, init) => {
      assert.match(String(input), /\/api\/embers$/)
      assert.ok(new Headers(init?.headers).get('x-embers-preview-key'))
      return Response.json({ items: [] })
    }
    const gallery = await site.fetch(request('/api/embers'), {
      FIRELINK_PUBLIC_READ: 'true', EMBERS_PREVIEW_KEY: 't'.repeat(43),
    }, context)
    assert.equal(gallery.status, 200)
    assert.deepEqual(await gallery.json(), { items: [] })
  } finally { globalThis.fetch = orig }

  const keys = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])
  const publicKey = Buffer.from(await crypto.subtle.exportKey('raw', keys.publicKey)).toString('hex')
  const timestamp = String(Math.floor(Date.now() / 1000))
  const body = JSON.stringify({ type: 1 })
  const signature = Buffer.from(await crypto.subtle.sign('Ed25519', keys.privateKey, new TextEncoder().encode(timestamp + body))).toString('hex')
  const response = await bot.fetch(request('/api/discord', {
    method: 'POST', body, headers: { 'x-signature-timestamp': timestamp, 'x-signature-ed25519': signature },
  }), { DISCORD_PUBLIC_KEY: publicKey, TEST_ONLY: 'true' }, context)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { type: 1 })
  assert.equal((await bot.fetch(request('/api/embers'), { TEST_ONLY: 'true' }, context)).status, 404)
  console.log('Built site and bot passed smoke checks.')
}

await run()
