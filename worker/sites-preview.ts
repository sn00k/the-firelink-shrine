import { defaultEdgeCache } from './cache.ts'
import type { BonfireEvent, EmberItem, SiteEnv, WorkerContext } from './types.ts'

const upstream = 'https://firelink-shrine-test.robin-41b.workers.dev'
const item = /^\/media\/\d{13}-\d{17,20}$/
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

  if (!publicRead) return readUpstream(path, key, false, send)
  // Cache only successful, sanitised responses for public readers, not private
  // previews. A normal refresh sees edits within the short freshness window.
  const cachedRead = async (target: string) => {
    const cacheKey = new Request(url.origin + '/_firelink-public-cache/v1' + target)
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

  if (item.test(path)) {
    // Refuse invented media IDs without forwarding each guess to the storage Worker.
    const manifest = await cachedRead('/api/embers')
    if (!manifest.ok) return new Response(null, { status: 503, headers: clean })
    const { items } = await manifest.json() as { items: EmberItem[] }
    if (!items.some(entry => entry.src === path)) return notFound()
  }
  return cachedRead(path)
}

async function readUpstream(path: string, key: string, publicRead: boolean, send: typeof fetch) {
  try {
    const resp = await send(upstream + path, { redirect: 'manual', headers: { 'x-embers-preview-key': key } })
    if (path === '/api/bonfire') {
      if (resp.status === 404) return notFound()
      if (!resp.ok) return Response.json({ event: null }, { status: 503, headers: clean })
      const { event, upcoming } = await resp.json() as { event?: BonfireEvent | null, upcoming?: BonfireEvent[] }
      const sanitize = (event: BonfireEvent | null | undefined, includeDescription = false) => event && typeof event.title === 'string' && event.title.trim()
        && typeof event.startsAt === 'string' && Number.isFinite(Date.parse(event.startsAt))
        && typeof event.url === 'string' && /^https:\/\/discord\.com\/events\/\d{17,20}\/\d{17,20}$/.test(event.url) ? {
        title: event.title.slice(0, 100), startsAt: event.startsAt, url: event.url,
        ...(typeof event.endsAt === 'string' && Date.parse(event.endsAt) > Date.parse(event.startsAt) ? { endsAt: event.endsAt } : {}),
        ...(includeDescription && typeof event.description === 'string' && event.description.trim()
          ? { description: event.description.trim().slice(0, 1000) } : {}),
        ...(typeof event.location === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} ,’'()–-]{0,59}$/u.test(event.location)
          ? { location: publicRead && /^Voice [–-] /i.test(event.location) ? 'Discord voice' : event.location } : {}),
      } : null
      return Response.json({
        event: sanitize(event, true),
        upcoming: (Array.isArray(upcoming) ? upcoming : []).slice(0, 2).map(later => sanitize(later)).filter(Boolean),
      }, { headers: clean })
    }
    if (resp.status === 404 && path !== '/api/embers') return notFound()
    if (!resp.ok) throw new Error('Unavailable')
    if (path === '/api/embers') {
      const result = await resp.json() as { items?: EmberItem[] }
      const items = (Array.isArray(result.items) ? result.items : []).slice(0, 200).flatMap(({ id, caption, createdAt, pinned }) =>
        typeof id === 'string' && item.test('/media/' + id)
          ? [{ id, src: '/media/' + id, caption: String(caption ?? '').slice(0, 140), createdAt, ...(pinned === true ? { pinned: true } : {}) }] : [])
      return Response.json({ items }, { headers: clean })
    }
    const mime = resp.headers.get('content-type')
    if (!mime || !types.has(mime)) return notFound()
    return new Response(resp.body, { headers: { ...clean, 'content-type': mime } })
  } catch {
    return new Response(null, { status: 503, headers: clean })
  }
}
