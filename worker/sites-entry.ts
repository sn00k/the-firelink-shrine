import { notFound, serveGallery } from './sites-preview.ts'
import type { SiteEnv, WorkerContext } from './types.ts'

declare const __FIRELINK_SITE_ASSETS__: Record<string, [mime: string, base64: string]>
const assets = __FIRELINK_SITE_ASSETS__

export default {
  fetch(request: Request, env: SiteEnv, ctx: WorkerContext): Promise<Response> | Response {
    const { pathname } = new URL(request.url)
    if (pathname.startsWith('/api/') || pathname.startsWith('/media/')) {
      return serveGallery(request, env, fetch, ctx)
    }
    if (!['GET', 'HEAD'].includes(request.method)) return notFound()
    const assetPath = pathname === '/' ? '/index.html' : pathname
    const asset = Object.hasOwn(assets, assetPath) ? assets[assetPath] : null
    if (!asset) return notFound()
    const [mime, bytes] = asset
    return new Response(request.method === 'HEAD' ? null : Uint8Array.from(atob(bytes), x => x.charCodeAt(0)), {
      headers: { 'content-type': mime, 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' },
    })
  },
}
