import { defaultEdgeCache } from './cache.ts'
import type { BonfireEvent, EmberItem, SiteEnv, WorkerContext } from './types.ts'

const upstream = 'https://firelink-shrine-test.robin-41b.workers.dev'
const item = /^\/media\/\d{13}-\d{17,20}$/
const emberId = /^\d{13}-\d{17,20}$/
const encoder = new TextEncoder()
async function signer(key: string) {
  return crypto.subtle.importKey('raw', encoder.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}
async function ticket(key: CryptoKey, purpose: 'media' | 'page', id: string) {
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode('firelink-v1:' + purpose + ':' + id)))
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}
async function validTicket(key: CryptoKey, purpose: 'media' | 'page', id: string, sig: string | null) {
  if (!sig || !/^[0-9a-f]{64}$/.test(sig)) return false
  const bytes = Uint8Array.from(sig.match(/../g) ?? [], byte => parseInt(byte, 16))
  return crypto.subtle.verify('HMAC', key, bytes, encoder.encode('firelink-v1:' + purpose + ':' + id))
}

const types = new Set(['image/png', 'image/jpeg', 'image/webp'])
const clean = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' }
export const notFound = () => Response.json({ error: 'Not found.' }, { status: 404, headers: clean })
const getAllowed = (path: string) => path === '/api/embers' || path === '/api/bonfire' || item.test(path)

export async function serveGallery(request: Request, env: SiteEnv, send: typeof fetch = fetch, ctx?: WorkerContext, cache = defaultEdgeCache()) {
  const url = new URL(request.url)
  const path = url.pathname
  // The Sites dispatch enforces the site's audience on both hostnames.
  // The extra flag is off until release, even if someone changes Share early.
  const publicRead = env.FIRELINK_PUBLIC_READ === 'true'
  if (request.method !== 'GET' || !getAllowed(path) ||
      (!publicRead && !request.headers.get('oai-authenticated-user-id'))) return notFound()
  const key = env.EMBERS_PREVIEW_KEY
  if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(key)) return new Response(null, { status: 503, headers: clean })

  let target = path
  const before = url.searchParams.get('before')
  const sig = url.searchParams.get('v')
  let authorisedMedia = false
  if (path === '/api/embers' && before !== null) {
    // The site issues signed cursors only for pages returned by the bot.
    const [cursor = '', proof = ''] = before.split('.', 2)
    if (before !== cursor + '.' + proof || !emberId.test(cursor) ||
        !await validTicket(await signer(key), 'page', cursor, proof)) return notFound()
    target += '?before=' + cursor
  } else if (item.test(path) && sig !== null) {
    authorisedMedia = await validTicket(await signer(key), 'media', path.slice(7), sig)
    if (!authorisedMedia) return notFound()
  }

  if (!publicRead) return readUpstream(target, key, false, send)
  // Cache only successful, sanitised responses for public readers, not private
  // previews. A normal refresh sees edits within the short freshness window.
  const cachedRead = async (target: string) => {
    const cacheKey = new Request(url.origin + '/_firelink-public-cache/v2' + target)
    try {
      const hit = await cache?.match(cacheKey)
      if (hit) {
        const headers = new Headers(hit.headers)
        for (const [name, value] of Object.entries(clean)) headers.set(name, value)
        return new Response(hit.body, { headers })
      }
    } catch { /* proceed without a cache */ }
    const result = await readUpstream(target, key, true, send)
    if (result.ok && cache) {
      const headers = new Headers(result.headers)
      headers.set('cache-control', 'public, max-age=30')
      const pending = cache.put(cacheKey, new Response(result.clone().body, { headers })).catch(() => {})
      if (ctx?.waitUntil) ctx.waitUntil(pending)
      else await pending
    }
    return result
  }

  if (item.test(path) && !authorisedMedia) {
    // Refuse invented media IDs without forwarding each guess to the storage Worker.
    const manifest = await cachedRead('/api/embers')
    if (!manifest.ok) return new Response(null, { status: 503, headers: clean })
    const { items } = await manifest.json() as { items: EmberItem[] }
    if (!items.some(entry => '/media/' + entry.id === path)) return notFound()
  }
  return cachedRead(target)
}

async function readUpstream(path: string, key: string, publicRead: boolean, send: typeof fetch) {
  try {
    const resp = await send(upstream + path, { redirect: 'manual', headers: { 'x-embers-preview-key': key } })
    if (path === '/api/bonfire') {
      if (resp.status === 404) return notFound()
      if (!resp.ok) return Response.json({ event: null }, { status: 503, headers: clean })
      const { event, upcoming } = await resp.json() as { event?: BonfireEvent | null, upcoming?: BonfireEvent[] }
      const raidClasses = new Set(['Death Knight', 'Demon Hunter', 'Druid', 'Evoker', 'Hunter', 'Mage', 'Monk', 'Paladin', 'Priest', 'Rogue', 'Shaman', 'Warlock', 'Warrior'])
      const raidRoles = ['Tanks', 'Healers', 'Melee', 'Ranged']
      const icon = (value: unknown) => typeof value === 'string' && /^\d{17,20}$/.test(value) ? { iconId: value } : {}
      const validCount = (value: unknown, minimum = 1) => typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= 500
      const raidPath = /^https:\/\/discord\.com\/channels\/\d{17,20}\/\d{17,20}\/\d{17,20}$/
      const nativePath = /^https:\/\/discord\.com\/events\/\d{17,20}\/\d{17,20}$/
      const sanitize = (event: BonfireEvent | null | undefined, includeDescription = false) => event && typeof event.title === 'string' && event.title.trim()
        && typeof event.startsAt === 'string' && Number.isFinite(Date.parse(event.startsAt))
        && typeof event.url === 'string'
        && (event.source === 'raid-helper' ? raidPath : nativePath).test(event.url) ? {
        title: event.title.slice(0, 100), startsAt: event.startsAt, url: event.url,
        ...(typeof event.endsAt === 'string' && Date.parse(event.endsAt) > Date.parse(event.startsAt) ? { endsAt: event.endsAt } : {}),
        ...(event.source === 'raid-helper' ? {
          source: 'raid-helper',
          ...(Array.isArray(event.classes) ? {
            classes: event.classes.slice(0, 13).filter(row => row && raidClasses.has(row.name) && validCount(row.count))
              .map(row => ({
                name: row.name, count: row.count, ...icon(row.iconId),
                ...(Array.isArray(row.specs) ? {
                  specs: row.specs.slice(0, 8).filter(spec => spec && typeof spec.name === 'string'
                    && /^[A-Za-z][A-Za-z0-9 '’-]{0,31}$/.test(spec.name)
                    && validCount(spec.count) && spec.count <= row.count)
                    .map(spec => ({ name: spec.name, count: spec.count, ...icon(spec.iconId) })),
                } : {}),
              })),
          } : {}),
          ...(validCount(event.confirmedCount, 0) ? { confirmedCount: event.confirmedCount } : {}),
          ...(Array.isArray(event.statuses) ? {
            statuses: ['Bench', 'Late', 'Tentative'].flatMap(name => {
              const status = event.statuses?.slice(0, 6).find(row => row && row.name === name && validCount(row.count))
              return status ? [{ name, count: status.count, ...icon(status.iconId) }] : []
            }),
          } : {}),
          ...(Array.isArray(event.roles) ? {
            roles: raidRoles.flatMap(name => {
              const role = event.roles?.slice(0, 6).find(row => row && row.name === name && validCount(row.count, 0))
              return role ? [{ name, count: role.count, ...icon(role.iconId) }] : []
            }),
          } : {}),
        } : {
          ...(includeDescription && typeof event.description === 'string' && event.description.trim()
            ? { description: event.description.trim().slice(0, 1000) } : {}),
          ...(typeof event.location === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} ,’'()–-]{0,59}$/u.test(event.location)
            ? { location: publicRead && /^Voice [–-] /i.test(event.location) ? 'Discord voice' : event.location } : {}),
        }),
      } : null
      return Response.json({
        event: sanitize(event, true),
        upcoming: (Array.isArray(upcoming) ? upcoming : []).slice(0, 2).map(later => sanitize(later)).filter(Boolean),
      }, { headers: clean })
    }
    if (resp.status === 404) return notFound()
    if (!resp.ok) throw new Error('Unavailable')
    if (path === '/api/embers' || path.startsWith('/api/embers?before=')) {
      const result = await resp.json() as { items?: EmberItem[], nextCursor?: unknown }
      const isContinuation = path !== '/api/embers'
      const next = typeof result.nextCursor === 'string' && emberId.test(result.nextCursor) ? result.nextCursor : ''
      const sign = next || isContinuation ? await signer(key) : undefined
      const rows = (Array.isArray(result.items) ? result.items : []).slice(0, 200).filter(
        row => row && typeof row.id === 'string' && emberId.test(row.id) && !(isContinuation && row.pinned === true),
      )
      const items = await Promise.all(rows.map(async ({ id, caption, createdAt, pinned }) => ({
        id, src: '/media/' + id + (sign ? '?v=' + await ticket(sign, 'media', id) : ''),
        caption: String(caption ?? '').slice(0, 140), createdAt, ...(pinned === true ? { pinned: true } : {}),
      })))
      return Response.json({
        items,
        ...(next && sign ? { nextCursor: next + '.' + await ticket(sign, 'page', next) } : {}),
      }, { headers: clean })
    }
    const mime = resp.headers.get('content-type')
    if (!mime || !types.has(mime)) return notFound()
    return new Response(resp.body, { headers: { ...clean, 'content-type': mime } })
  } catch {
    return new Response(null, { status: 503, headers: clean })
  }
}
