export { EmbersRetention } from './retention-object.ts'
import type { Entry as RetentionEntry } from './retention-coordinator.ts'
import { defaultEdgeCache } from './cache.ts'
import { mergeBonfireEvents, readRaidEvents } from './raid-helper.ts'
import type {
  DiscordAttachment, DiscordChannel, DiscordCommand, DiscordInteraction, DiscordMember, DiscordMessage,
  DiscordScheduledEvent, DiscordUser, ImageMime, ImageStorage, WorkerContext, WorkerEnv,
} from './types.ts'

type CheckedAttachment = { attachment: DiscordAttachment, url: URL }
type MemberCache = Map<string, boolean | null>
type DiscordReader = <T>(path: string) => Promise<T | null> | null

const API = 'https://discord.com/api/v10'
const SOURCE_MAX = 20_000_000
const WEBSITE_MAX = 1_000_000
const OPTIMISED_MAX = 2_000_000
const SIZE_WARNING_TTL = 8 * 86400
const SIZE_WARNING = (limitMB: number) => 'This image is too large for Embers (' + limitMB + ' MB max). Use [Optimise an Image](<https://firelink.robins.nu/>) on the guild site, then post the smaller file and add 🔥 to the new post.'
const OPTIMISATION_WARNING = 'I could not optimise this image for Embers. Use [Optimise an Image](<https://firelink.robins.nu/>) on the guild site, then post the smaller file and add 🔥 to the new post.'
const HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net'])
const isImageMime = (value: unknown): value is ImageMime =>
  value === 'image/png' || value === 'image/jpeg' || value === 'image/webp'
const ID = /^\d{17,20}$/
const ITEM = /^\d{13}-\d{17,20}$/
const PREFIX = 'published/'
const PINS_KEY = 'settings/pinned-embers'
const PIN_LIMIT = 6
// Workers Free allows 50 external subrequests per invocation. Leave headroom
// and reserve 12 for pin checks even during a busy flame scan.
const SCHEDULED_FETCH_LIMIT = 44
const PIN_FETCH_RESERVE = 12
const SCAN_AGE = 7 * 86400_000
const TOMBSTONE_SECONDS = 8 * 86400
const GUILD_EPOCH = 1420070400000n
const MAX_TIME = 9_999_999_999_999
const encoder = new TextEncoder()
const decoder = new TextDecoder()
const headers = { 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' }
const json = (body: unknown, status = 200) => Response.json(body, { status, headers })
const ephemeral = (content: string) => json({ type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } })
const text = (value: unknown, limit: number) => typeof value === 'string' ? value.trim().slice(0, limit) : ''
const isID = (s: unknown): s is string => typeof s === 'string' && ID.test(s)
const listIDs = (s: unknown) => String(s ?? '').split(/[\s,]+/).filter(isID)
const hasAllowedRole = (member: DiscordMember | null | undefined, roles: readonly string[]) => Array.isArray(member?.roles) && member.roles.some(role => roles.includes(role))
const itemID = (time: number, id: string) => String(time).padStart(13, '0') + '-' + id
const discordMillis = (id: string) => Number((BigInt(id) >> 22n) + GUILD_EPOCH)
const messageItem = (id: string) => itemID(discordMillis(id), id)
const keyFor = (id: string) => PREFIX + itemID(MAX_TIME - Number(id.slice(0, 13)), id.slice(14))
class UserError extends Error {}

const retentionActive = (env: WorkerEnv) => env.EMBERS_RETENTION_MODE === 'active'
const retentionReadable = (env: WorkerEnv) => retentionActive(env) || env.EMBERS_RETENTION_MODE === 'review'
const galleryPaused = (env: WorkerEnv) => ['pause', 'seed', 'review'].includes(env.EMBERS_RETENTION_MODE ?? '')
async function retentionRead<T>(env: WorkerEnv, route: string, init?: RequestInit): Promise<T> {
  const binding = env.EMBERS_RETENTION
  if (!binding) throw new UserError('Embers storage is temporarily unavailable.')
  const protectedHeaders = new Headers(init?.headers)
  protectedHeaders.set('x-firelink-retention-mode', env.EMBERS_RETENTION_MODE ?? '')
  const response = await binding.get(binding.idFromName('guild-gallery')).fetch(new Request('https://retention.internal' + route, { ...init, headers: protectedHeaders }))
  if (!response.ok) throw new UserError('Embers storage is temporarily unavailable.')
  return (await response.json()) as T
}
const retentionStatus = (env: WorkerEnv, id: string) =>
  retentionRead<{ready: boolean; evicted: boolean; paused: boolean} | null>(env, '/status?id=' + id)

// Preserve the same media IDs and metadata if the guild later migrates to R2.
function storage(env: WorkerEnv): ImageStorage | undefined {
  if (env.EMBERS_KV) {
    const kv = env.EMBERS_KV
    return {
      async list({ prefix, limit }) {
        const { keys } = await kv.list({ prefix, limit })
        return { objects: keys.map(({ name, metadata }) => ({ key: name, customMetadata: metadata })) }
      },
      async get(key) {
        const { value, metadata } = await kv.getWithMetadata(key, 'arrayBuffer')
        return value === null ? null : { body: value, size: value.byteLength, httpMetadata: { contentType: metadata?.mime } }
      },
      async head(key) {
        const { value } = await kv.getWithMetadata(key, 'stream')
        if (value) await value.cancel()
        return value !== null
      },
      async put(key, bytes, { httpMetadata, customMetadata }) {
        // App guardrail, not an atomic quota: KV lists are eventually consistent.
        // On Workers Free, the platform's hard limits still reject overages.
        const { keys, list_complete } = await kv.list({ prefix: PREFIX, limit: 200 })
        if ((!list_complete || keys.length >= 200) && !keys.some(x => x.name === key)) {
          throw new UserError('The gallery is full. Remove an image before adding another.')
        }
        await kv.put(key, bytes, { metadata: { mime: httpMetadata.contentType, caption: customMetadata.caption, size: bytes.byteLength } })
      },
      delete: key => kv.delete(key),
    }
  }
  return env.EMBERS
}

const bonfirePlace = /^[\p{L}\p{N}][\p{L}\p{N} ,’'()–-]{0,59}$/u

async function privateVoiceLabel(event: DiscordScheduledEvent, env: WorkerEnv) {
  // Avoid disclosing private channel names on a public Worker route.
  if (env.TEST_ONLY !== 'true' || event.entity_type !== 2) return ''
  const fallback = 'Discord voice'
  if (!isID(event.channel_id)) return fallback
  // The exact channel ID originated in the guild-scoped, Discord-authenticated event.
  // Read only that channel, and never its messages or member list.
  const channel = await guildGet<DiscordChannel>('/channels/' + event.channel_id, env)
  if (!channel || (channel.id != null && channel.id !== event.channel_id)
      || (channel.guild_id != null && channel.guild_id !== env.DISCORD_GUILD_ID)) return fallback
  const displayName = channel.name ?? channel.display_name
  if (typeof displayName !== 'string') return fallback
  const name = displayName.normalize('NFKC').replace(/[^\p{L}\p{N} ,’'()–-]/gu, ' ').replace(/ +/g, ' ').trim().slice(0, 52).trimEnd()
  return name ? 'Voice – ' + name : fallback
}

async function bonfire(request: Request, env: WorkerEnv) {
  const empty = () => json({ event: null, upcoming: [] }, 503)
  if (!isID(env.DISCORD_GUILD_ID) || !env.DISCORD_BOT_TOKEN) return empty()
  const key = new Request(new URL('/_firelink-cache/bonfire-v8/' + env.DISCORD_GUILD_ID + '/' + (isID(env.RAID_SIGNUP_CHANNEL_ID) ? env.RAID_SIGNUP_CHANNEL_ID : 'disabled'), request.url))
  const cache = defaultEdgeCache()
  try {
    const cached = await cache?.match(key)
    if (cached) return json(await cached.json())
  } catch { /* optional cache */ }
  const now = Date.now()
  const guild = env.DISCORD_GUILD_ID
  const [raw, raids] = await Promise.all([
    guildGet<unknown>('/guilds/' + guild + '/scheduled-events?with_user_count=false', env),
    readRaidEvents(guild, env.RAID_SIGNUP_CHANNEL_ID, path => guildGet(path, env), now),
  ])
  if (!Array.isArray(raw) && !raids.length) return empty()
  const eligible = (Array.isArray(raw) ? raw as DiscordScheduledEvent[] : []).filter((x) => x?.status === 1 && isID(x.id)
    && typeof x.name === 'string' && /^Web:\s*\S/i.test(x.name)
    && typeof x.scheduled_start_time === 'string' && Date.parse(x.scheduled_start_time) >= now)
    .sort((a, b) => Date.parse(a.scheduled_start_time) - Date.parse(b.scheduled_start_time) || a.id.localeCompare(b.id)).slice(0, 3)
  const events = await Promise.all(eligible.map(async (next, index) => {
    const place = next.entity_type === 3 && typeof next.entity_metadata?.location === 'string'
      ? next.entity_metadata.location.trim() : await privateVoiceLabel(next, env)
    // The location may be a private channel or invite instead of a place.
    const plainPlace = bonfirePlace.test(place)
    const end = next.scheduled_end_time ? Date.parse(next.scheduled_end_time) : NaN
    const description = index === 0 && typeof next.description === 'string' ? next.description.trim().slice(0, 1000) : ''
    return {
      title: text(next.name.replace(/^Web:\s*/i, ''), 100),
      startsAt: new Date(next.scheduled_start_time).toISOString(),
      ...(Number.isFinite(end) && end > Date.parse(next.scheduled_start_time) ? { endsAt: new Date(end).toISOString() } : {}),
      ...(plainPlace ? { location: place } : {}),
      ...(description ? { description } : {}),
      url: 'https://discord.com/events/' + env.DISCORD_GUILD_ID + '/' + next.id,
      kind: next.entity_type === 1 ? 'Stage' : next.entity_type === 2 ? 'Voice channel' : 'Guild event',
    }
  }))
  const merged = mergeBonfireEvents(events, raids)
  const payload = { event: merged[0] ?? null, upcoming: merged.slice(1).map(({ description: _description, ...event }) => event) }
  try {
    await cache?.put(key, Response.json(payload, { headers: { 'cache-control': 'public, max-age=60' } }))
  } catch { /* optional cache */ }
  return json(payload)
}

async function loadPins(env: WorkerEnv): Promise<string[]> {
  if (!env.EMBERS_KV || env.EMBERS_PINNING_ENABLED !== 'true') return []
  if (retentionReadable(env)) return (await retentionRead<string[] | null>(env, '/pins')) ?? []
  try {
    const ids: unknown = JSON.parse((await env.EMBERS_KV.get(PINS_KEY)) ?? '[]')
    return Array.isArray(ids) ? [...new Set(ids.filter((id: unknown): id is string => typeof id === 'string' && ITEM.test(id)))].slice(0, PIN_LIMIT) : []
  } catch { return [] }
}

function galleryItem(id: string, caption: unknown) {
  return { id, src: '/media/' + id, caption: text(caption, 140),
    createdAt: new Date(Number(id.slice(0, 13))).toISOString() }
}

async function gallery(env: WorkerEnv, before?: string | null) {
  if (before && !ITEM.test(before)) return json({ items: [] }, 400)
  if (env.EMBERS_RETENTION_MODE === 'seed' && !before) {
    // The preview-key authenticated Site read can bootstrap this paused
    // deployment without waiting for Cron propagation. It never evicts.
    try { await retentionRead(env, '/seed', { method: 'POST' }) } catch { /* serve the legacy read while seeding is unavailable */ }
  }
  if (retentionReadable(env)) {
    const page = await retentionRead<{rows: Array<RetentionEntry & {pinned?: boolean}>; nextCursor?: string | null} | null>(
      env, '/catalog' + (before ? '?before=' + before : ''),
    )
    if (!page) return json({ items: [] }, 503)
    return json({
      items: page.rows.map(r => ({ ...galleryItem(r.id, r.caption), ...(r.pinned ? {pinned: true} : {}) })),
      nextCursor: page.nextCursor ?? null,
    })
  }
  if (before) return json({ items: [], nextCursor: null })
  const store = storage(env)
  if (!store) return json({ items: [] }, 503)
  const pinIds = await loadPins(env)
  const listingLimit = env.TEST_ONLY === 'true' ? 200 : 24 + pinIds.length
  const { objects } = await store.list({ prefix: PREFIX, limit: listingLimit, include: ['customMetadata'] })
  const items = objects.flatMap(object => {
    const key = object.key.slice(PREFIX.length)
    if (!ITEM.test(key)) return []
    const id = itemID(MAX_TIME - Number(key.slice(0, 13)), key.slice(14))
    return [galleryItem(id, object.customMetadata?.caption)]
  })
  if (!pinIds.length) return json({ items })
  const byId = new Map(items.map(item => [item.id, item]))
  const pinned = []
  for (const id of pinIds) {
    let item = byId.get(id)
    if (!item) {
      const row = await env.EMBERS_KV?.getWithMetadata(keyFor(id), 'stream')
      if (row?.value) {
        await row.value.cancel()
        item = galleryItem(id, row.metadata?.caption)
      }
    }
    if (item) pinned.push({ ...item, pinned: true })
  }
  return json({ items: [...pinned, ...items.filter(item => !pinIds.includes(item.id)).slice(0, listingLimit - pinned.length)] })
}

async function media(request: Request, env: WorkerEnv, id: string) {
  const store = storage(env)
  if (!store || !ITEM.test(id)) return json({ error: 'Image not found.' }, 404)
  if (retentionReadable(env) && !(await retentionStatus(env, id))?.ready) return json({ error: 'Image not found.' }, 404)
  const object = await store.get(keyFor(id))
  const mime = object?.httpMetadata?.contentType
  if (!object || !isImageMime(mime)) return json({ error: 'Image not found.' }, 404)
  if (request.method === 'HEAD' && object.body instanceof ReadableStream) await object.body.cancel()
  return new Response(request.method === 'HEAD' ? null : object.body, {
    headers: { ...headers, 'content-type': mime, 'content-length': String(object.size) },
  })
}

function decodeHex(value: unknown, size: number) {
  if (typeof value !== 'string' || value.length !== 2 * size || !/^[0-9a-f]+$/i.test(value)) throw new Error('Bad hex')
  return Uint8Array.from(value.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))
}

async function readLimited(body: ReadableStream<Uint8Array> | null, max: number) {
  if (!body) return new Uint8Array()
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.length
      if (length > max) {
        await reader.cancel().catch(() => {})
        throw new UserError('The file is too large.')
      }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
  return bytes
}

async function verify(request: Request, publicKey: string): Promise<DiscordInteraction> {
  const timestamp = request.headers.get('x-signature-timestamp')
  if (!timestamp || !/^\d{10}$/.test(timestamp) || Math.abs(Date.now() - Number(timestamp) * 1000) > 300_000) {
    throw new Error('Bad timestamp')
  }
  const signature = decodeHex(request.headers.get('x-signature-ed25519'), 64)
  const body = await readLimited(request.body, 64_000)
  const time = encoder.encode(timestamp)
  const message = new Uint8Array(time.length + body.length)
  message.set(time)
  message.set(body, time.length)
  const key = await crypto.subtle.importKey('raw', decodeHex(publicKey, 32), 'Ed25519', false, ['verify'])
  if (!await crypto.subtle.verify('Ed25519', key, signature, message)) throw new Error('Bad signature')
  return JSON.parse(decoder.decode(body))
}

function sniff(bytes: Uint8Array, complete = true): ImageMime | null {
  if (bytes.length < 16) return null
  const head = Array.from(bytes.subarray(0, 12))
  if (head.slice(0, 8).join(',') === '137,80,78,71,13,10,26,10' &&
      head.slice(8, 12).join(',') === '0,0,0,13') return 'image/png'
  if (head[0] === 255 && head[1] === 216 && head[2] === 255 &&
      (!complete || (bytes.at(-2) === 255 && bytes.at(-1) === 217))) return 'image/jpeg'
  if (decoder.decode(bytes.subarray(0, 4)) === 'RIFF' &&
      decoder.decode(bytes.subarray(8, 12)) === 'WEBP') return 'image/webp'
  return null
}

// Peek at the format before using the Images service, then stream the source
// once without buffering a full 10 MB screenshot in the Worker.
async function imageStream(body: ReadableStream<Uint8Array> | null, max: number) {
  if (!body) throw new UserError('Could not read the attachment.')
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  let done = false
  let released = false
  async function finish(cancel = false) {
    if (released) return
    released = true
    try {
      if (cancel) await reader.cancel().catch(() => {})
    } finally { reader.releaseLock() }
  }
  async function next() {
    const result = await reader.read()
    done = result.done
    if (result.done) return
    length += result.value.length
    if (length > max) throw new UserError('The original image must be 20 MB or smaller. Use Optimise an Image at https://firelink.robins.nu/ and try again.')
    return result.value
  }
  try {
    while (length < 16 && !done) {
      const chunk = await next()
      if (chunk) chunks.push(chunk)
    }
    const header = new Uint8Array(Math.min(length, 16))
    let offset = 0
    for (const chunk of chunks) {
      const part = chunk.subarray(0, header.length - offset)
      header.set(part, offset)
      offset += part.length
    }
    const mime = sniff(header, false)
    if (!mime) throw new UserError('Use a valid PNG, JPEG or WebP image.')
    return { mime, close: finish, stream: new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const chunk = chunks.length ? chunks.shift() : (!done ? await next() : null)
          if (chunk) controller.enqueue(chunk)
          else { controller.close(); await finish() }
        } catch (error) { controller.error(error); await finish(true) }
      },
      cancel: () => finish(true),
    }) }
  } catch (error) { await finish(true); throw error }
}

function validateAttachment(data: DiscordCommand, env: WorkerEnv) {
  const aid = data.options?.find((option) => ['image', 'bild'].includes(option.name) && option.type === 11)?.value
  const attachment = isID(aid) ? data.resolved?.attachments?.[aid] : undefined
  return checkedAttachment(attachment, aid, env)
}

function checkedAttachment(attachment: DiscordAttachment | undefined, aid: unknown, env: WorkerEnv): CheckedAttachment {
  if (!attachment || !Number.isSafeInteger(attachment.size) || attachment.size < 1) throw new UserError('Attach an image using the image option.')
  if (attachment.size > SOURCE_MAX) throw new UserError('The original image must be 20 MB or smaller. Use Optimise an Image at https://firelink.robins.nu/ and try again.')
  if (!env.IMAGES && attachment.size > WEBSITE_MAX) throw new UserError('The image is over 1 MB. Use Optimise an Image at https://firelink.robins.nu/ and try again.')
  let url
  try { url = new URL(attachment.url) } catch { throw new UserError('Could not read the attachment from Discord.') }
  const path = /^\/(?:attachments|ephemeral-attachments)\/(\d{17,20})\/(\d{17,20})\/[^/]+$/.exec(url.pathname)
  if (url.protocol !== 'https:' || !HOSTS.has(url.hostname) || url.username || url.password || url.port
      || !path || path[2] !== aid) throw new UserError('The attachment must come from Discord.')
  return { attachment, url }
}

async function saveImage({ attachment, url }: CheckedAttachment, env: WorkerEnv, id: string, caption: string) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12_000)
  try {
    await downloadAndSave(url, attachment, env, id, caption, controller.signal)
  } finally { clearTimeout(timer) }
}

async function downloadAndSave(url: URL, attachment: DiscordAttachment, env: WorkerEnv, id: string, caption: string, signal: AbortSignal) {
  let response
  try { response = await fetch(url.href, { redirect: 'manual', signal }) }
  catch { throw new UserError('Could not download the attachment from Discord. Try again.') }
  if (!response.ok) throw new UserError('Could not download the attachment from Discord.')
  let bytes: Uint8Array<ArrayBuffer>
  let mime: ImageMime | null
  if (env.IMAGES && attachment.size > WEBSITE_MAX) {
    const input = await imageStream(response.body, SOURCE_MAX)
    try {
      if (attachment.content_type && attachment.content_type !== input.mime) {
        throw new UserError('The attachment type does not match the file.')
      }
      const result = (await env.IMAGES.input(input.stream)
        .transform({ width: 2048, height: 2048, fit: 'scale-down' })
        .output({ format: 'image/webp', quality: 82, anim: false })).response()
      if (!result.ok) {
        try { await result.body?.cancel() } catch { /* response already closed */ }
        if (result.status >= 400 && result.status < 500 && result.status !== 429) {
          throw new UserError('Cloudflare could not optimise the image. Use Optimise an Image at https://firelink.robins.nu/ and try again.')
        }
        throw new Error('Image transformation failed')
      }
      try { bytes = await readLimited(result.body, OPTIMISED_MAX) } catch (error) {
        if (error instanceof UserError) throw new UserError('The optimised image is over 2 MB. Use Optimise an Image at https://firelink.robins.nu/ and try again.')
        throw error
      }
      mime = sniff(bytes)
      if (mime !== 'image/webp') throw new Error('Unexpected image output')
    } catch (error) {
      if (error instanceof UserError) throw error
      throw new UserError('Could not optimise the image. Try again later.')
    } finally { await input.close(true) }
  } else {
    bytes = await readLimited(response.body, WEBSITE_MAX)
    mime = sniff(bytes)
    if (!mime || (attachment.content_type && attachment.content_type !== mime)) {
      throw new UserError('Use a valid PNG, JPEG or WebP image.')
    }
  }
  const store = storage(env)
  if (!store) throw new UserError('Gallery storage is not connected.')
  if (galleryPaused(env)) throw new UserError('Embers is temporarily read-only.')
  if (retentionActive(env)) {
    const params = new URLSearchParams({ id, caption })
    const saved = await retentionRead<boolean>(env, '/publish?' + params, { method: 'POST', headers: { 'content-type': mime }, body: bytes })
    if (!saved) throw new UserError('This image is already in Embers or was removed from the gallery.')
    return
  }
  await store.put(keyFor(id), bytes, {
    httpMetadata: { contentType: mime, cacheControl: 'no-store' },
    customMetadata: { caption },
  })
}

async function editOriginal(interaction: { application_id: string, token: string }, content: string) {
  const url = API + '/webhooks/' + interaction.application_id + '/' + encodeURIComponent(interaction.token) + '/messages/@original'
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 4000)
    try {
      const response = await fetch(url, {
        method: 'PATCH', redirect: 'manual', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content, allowed_mentions: { parse: [] } }), signal: controller.signal,
      })
      const status = response.status
      await response.body?.cancel().catch(() => {})
      if (response.ok) return
      if (status !== 429 && status < 500) throw new UserError('Discord rejected the interaction reply (' + status + ')')
    } catch (error) {
      if (error instanceof UserError) throw error
      // Never retain an exception from fetch: it can include the interaction token.
    } finally { clearTimeout(timer) }
    if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 750))
  }
  throw new UserError('Discord interaction reply unavailable')
}

// Limit both scheduled reads and publication to the opt-in gallery channel.
async function guildGet<T>(path: string, env: WorkerEnv): Promise<T | null> {
  const token = env.DISCORD_BOT_TOKEN?.trim()
  if (!token) return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 3500)
  try {
    const response = await fetch(API + path, { redirect: 'manual', signal: controller.signal,
      headers: { authorization: 'Bot ' + token } })
    if (!response.ok) return null
    return await response.json()
  } catch { return null }
  finally { clearTimeout(timer) }
}

async function authorisedReaction(message: DiscordMessage, env: WorkerEnv, roleIds: readonly string[], memberCache: MemberCache, readDiscord: DiscordReader, emoji = '🔥') {
  const users = await readDiscord<DiscordUser[]>('/channels/' + env.DISCORD_EMBERS_CHANNEL_ID + '/messages/' + message.id +
    '/reactions/' + encodeURIComponent(emoji) + '?limit=25&type=0')
  if (!Array.isArray(users)) return null
  let lookups = 0
  let uncertain = false
  for (const user of users) {
    if (!isID(user?.id) || user.bot) continue
    if (!memberCache.has(user.id)) {
      if (++lookups > 6) { uncertain = true; continue }
      const member = await readDiscord<DiscordMember>('/guilds/' + env.DISCORD_GUILD_ID + '/members/' + user.id)
      memberCache.set(user.id, Array.isArray(member?.roles) ? hasAllowedRole(member, roleIds) : null)
    }
    const approved = memberCache.get(user.id)
    if (approved === true) return true
    if (approved === null) uncertain = true
  }
  // An unavailable membership check never grants a new action. Keep existing
  // pins stable until membership can actually be checked.
  return uncertain ? null : false
}

async function replyToEmber(messageId: string, env: WorkerEnv, content: string, nonce: string) {
  if (!isID(messageId) || !isID(env.DISCORD_EMBERS_CHANNEL_ID)) return false
  const token = env.DISCORD_BOT_TOKEN?.trim()
  if (!token) return false
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 3500)
  try {
    const response = await fetch(API + '/channels/' + env.DISCORD_EMBERS_CHANNEL_ID + '/messages', {
      method: 'POST', redirect: 'manual', signal: controller.signal,
      headers: { authorization: 'Bot ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({
        content,
        message_reference: { message_id: messageId, fail_if_not_exists: true },
        allowed_mentions: { parse: [], replied_user: false },
        nonce,
        enforce_nonce: true,
      }),
    })
    await response.body?.cancel().catch(() => {})
    return response.ok
  } catch { return false }
  finally { clearTimeout(timer) }
}

async function confirmImage(messageId: string, env: WorkerEnv) {
  if (env.EMBERS_CONFIRM_PUBLICATION !== 'true') return
  await replyToEmber(messageId, env, 'Image added to Embers. 🔥',
    BigInt(messageId).toString(36) + '-' + Math.floor(Date.now()/120000).toString(36))
}

function hasReaction(message: DiscordMessage, emoji: string) {
  return message.reactions?.some(r => r?.emoji?.name === emoji && r.emoji.id == null && r.count_details?.normal !== 0) ?? false
}

async function refreshPins(messages: DiscordMessage[], env: WorkerEnv, roles: readonly string[], memberCache: MemberCache, earliest: number, readDiscord: DiscordReader) {
  if (env.EMBERS_PINNING_ENABLED !== 'true' || !env.EMBERS_KV) return
  const channel = env.DISCORD_EMBERS_CHANNEL_ID
  const store = storage(env)
  if (!store) return
  const old = await loadPins(env)
  const next = []
  const candidates = messages.filter(m => isID(m?.id) && m.channel_id === channel && !m.author?.bot)
  const byMessage = new Map(candidates.map(m => [m.id, m]))
  for (const id of old) {
    if (!await store.head(keyFor(id))) continue
    const sourceId = id.slice(14)
    const message = byMessage.get(sourceId) ?? await readDiscord<DiscordMessage>('/channels/' + channel + '/messages/' + sourceId)
    // Keep an existing pin when Discord is temporarily unavailable.
    if (!message) { next.push(id); continue }
    if (message.id !== sourceId || message.channel_id !== channel || !hasReaction(message, '📌')) continue
    const approved = await authorisedReaction(message, env, roles, memberCache, readDiscord, '📌')
    if (approved !== false) next.push(id)
  }
  // Existing pins keep their position. For pins first seen in the same scan,
  // keep Discord's original post order, so a series reads left to right.
  for (const message of candidates.filter(m => discordMillis(m.id) >= earliest && hasReaction(m, '📌')).reverse().slice(0, PIN_LIMIT)) {
    if (next.length >= PIN_LIMIT) break
    const id = messageItem(message.id)
    if (!old.includes(id) && await store.head(keyFor(id)) &&
      await authorisedReaction(message, env, roles, memberCache, readDiscord, '📌')) next.push(id)
  }
  if (old.join() !== next.join()) {
    if (retentionActive(env)) await retentionRead(env, '/pins', { method: 'POST', body: JSON.stringify(next) })
    else await env.EMBERS_KV.put(PINS_KEY, JSON.stringify(next))
  }
}

async function refreshFlames(env: WorkerEnv) {
  if (env.EMBERS_RETENTION_MODE === 'seed') {
    await retentionRead(env, '/seed', { method: 'POST' })
    return
  }
  if (galleryPaused(env)) return
  if (env.EMBERS_REACTIONS_ENABLED !== 'true' || !env.EMBERS_KV ||
      !isID(env.DISCORD_GUILD_ID) || !isID(env.DISCORD_EMBERS_CHANNEL_ID)) return
  const roles = listIDs(env.DISCORD_ALLOWED_ROLE_IDS)
  if (!roles.length) return
  const start = Number(env.EMBERS_REACTIONS_NOT_BEFORE)
  if (!Number.isSafeInteger(start) || start < Number(GUILD_EPOCH)) return
  const earliest = Math.max(start, Date.now() - SCAN_AGE)
  const channel = env.DISCORD_EMBERS_CHANNEL_ID
  let remainingFetches = SCHEDULED_FETCH_LIMIT
  const consume = (count: number, reserve = 0) => {
    if (remainingFetches - count < reserve) return false
    remainingFetches -= count
    return true
  }
  const readDiscord: DiscordReader = <T>(path: string) => consume(1) ? guildGet<T>(path, env) : null
  const readFlames: DiscordReader = <T>(path: string) => consume(1, PIN_FETCH_RESERVE) ? guildGet<T>(path, env) : null
  const messages = await readFlames<DiscordMessage[]>('/channels/' + channel + '/messages?limit=25')
  if (!Array.isArray(messages)) return
  const store = storage(env)
  if (!store) return
  const memberCache: MemberCache = new Map()
  // Scan a bounded recent window on the free tier. Store at most one image per message.
  for (const m of messages.filter(m => isID(m?.id) && m.channel_id === channel && !m.author?.bot &&
      discordMillis(m.id) >= earliest &&
      hasReaction(m, '🔥'))) {
    if (remainingFetches <= PIN_FETCH_RESERVE + 2) break
    let source: CheckedAttachment | undefined
    let tooLarge = false
    for (const a of Array.isArray(m.attachments) ? m.attachments : []) {
      if (!isID(a?.id) || !isImageMime(a.content_type)) continue
      if (Number.isSafeInteger(a.size) && a.size > (env.IMAGES ? SOURCE_MAX : WEBSITE_MAX)) {
        tooLarge = true
        continue
      }
      try { source = checkedAttachment(a, a.id, env); break } catch { /* not an eligible upload */ }
    }
    if (!source && !tooLarge) continue
    const id = messageItem(m.id)
    try {
      if (await env.EMBERS_KV.get('suppressed/' + m.id)) continue
      if (retentionActive(env)) {
        const status = await retentionStatus(env, id)
        if (!status || status.paused) break
        if (status.ready || status.evicted) continue
      } else if (await store.head(keyFor(id))) continue
      const warningKey = 'warned-size/' + m.id
      if (await env.EMBERS_KV.get(warningKey)) continue
      if (!await authorisedReaction(m, env, roles, memberCache, readFlames)) continue
      if (await env.EMBERS_KV.get('suppressed/' + m.id)) continue
      if (!source) {
        if (!consume(1, PIN_FETCH_RESERVE)) break
        // A stable nonce handles closely spaced retries; the KV marker covers later scans.
        if (await replyToEmber(m.id, env, SIZE_WARNING(env.IMAGES ? 20 : 1), 'size-' + BigInt(m.id).toString(36))) {
          await env.EMBERS_KV.put(warningKey, '1', { expirationTtl: SIZE_WARNING_TTL })
        }
        continue
      }
      // One attachment download and, if enabled, one confirmation.
      if (!consume(2, PIN_FETCH_RESERVE)) break
      // Copy only an explicit caption line, never surrounding chat or the attachment's alt text.
      const caption = typeof m.content === 'string'
        ? text(/^[\t ]*Caption:[\t ]*(.*)$/im.exec(m.content)?.[1], 140) : ''
      try {
        await saveImage(source, env, id, caption)
      } catch (error) {
        if (env.IMAGES && error instanceof UserError && /^(The optimised image is over|Cloudflare could not optimise the image)/.test(error.message)) {
          if (await replyToEmber(m.id, env, OPTIMISATION_WARNING, 'size-' + BigInt(m.id).toString(36))) {
            await env.EMBERS_KV.put(warningKey, '1', { expirationTtl: SIZE_WARNING_TTL })
          }
        }
        continue
      }
      await confirmImage(m.id, env)
    } catch { /* don't log image links or message data */ }
  }
  await refreshPins(messages, env, roles, memberCache, earliest, readDiscord)
}

async function resetFlame(messageId: string, env: WorkerEnv) {
  const token = env.DISCORD_BOT_TOKEN?.trim()
  if (!token || !isID(messageId) || !isID(env.DISCORD_EMBERS_CHANNEL_ID)) return false
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 3500)
  try {
    const result = await fetch(API + '/channels/' + env.DISCORD_EMBERS_CHANNEL_ID + '/messages/' +
      messageId + '/reactions/' + encodeURIComponent('🔥'), {
      method: 'DELETE', redirect: 'manual', signal: controller.signal, headers: { authorization: 'Bot ' + token },
    })
    await result.body?.cancel().catch(() => {})
    return result.status === 204
  } catch { return false }
  finally { clearTimeout(timer) }
}

async function discord(request: Request, env: WorkerEnv, ctx: WorkerContext) {
  if (!env.DISCORD_PUBLIC_KEY) return json({ error: 'Discord is not connected.' }, 503)
  let interaction: DiscordInteraction
  try { interaction = await verify(request, env.DISCORD_PUBLIC_KEY) } catch { return json({ error: 'Invalid signature.' }, 401) }
  if (!interaction || typeof interaction !== 'object') return json({ error: 'Invalid request.' }, 400)
  if (interaction.type === 1) return json({ type: 1 })
  if (interaction.type !== 2 || !isID(interaction.id) || !isID(env.DISCORD_APPLICATION_ID)
      || interaction.application_id !== env.DISCORD_APPLICATION_ID || typeof interaction.token !== 'string') {
    return ephemeral('This command is not supported.')
  }
  const allowed = listIDs(env.DISCORD_ALLOWED_ROLE_IDS)
  const authorised = hasAllowedRole(interaction.member, allowed)
  const channel = interaction.channel_id ?? interaction.channel?.id
  const parentChannel = isID(env.DISCORD_CHANNEL_ID) && channel === env.DISCORD_CHANNEL_ID
  const embersChannel = isID(env.DISCORD_EMBERS_CHANNEL_ID) && channel === env.DISCORD_EMBERS_CHANNEL_ID
  if (!isID(env.DISCORD_GUILD_ID) || interaction.guild_id !== env.DISCORD_GUILD_ID ||
      !(parentChannel || embersChannel)) {
    return ephemeral('You are not authorised to use this command here.')
  }
  if (!authorised) {
    return ephemeral('Only Ember Keepers can use this command.')
  }
  const store = storage(env)
  if (!store) return ephemeral('Gallery storage is not connected.')
  const { application_id, token } = interaction
  const data = interaction.data
  if (!data) return ephemeral('This command is not supported.')
  const fromMessage = data?.type === 3 && data.name === 'Remove from Embers'
  const selected = fromMessage && isID(data.target_id) ? data.resolved?.messages?.[data.target_id] : null
  if (fromMessage && (!embersChannel || !selected || selected.id !== data.target_id || selected.channel_id !== channel)) {
    return ephemeral('Choose an image message in the Embers channel.')
  }
  const remove = data?.name === 'ember-remove' || fromMessage
  if (data?.name !== 'ember' && !remove) return ephemeral('This command is not supported.')
  const target = fromMessage && selected ? messageItem(selected.id) : remove ? data.options?.find((option) => option.name === 'id')?.value : null
  if (remove && (typeof target !== 'string' || !ITEM.test(target))) {
    return ephemeral('Use the image ID from the bot confirmation.')
  }
  const removeId = remove && typeof target === 'string' ? target : null
  let file: CheckedAttachment | undefined
  if (!remove) {
    try { file = validateAttachment(data, env) }
    catch (error) {
      return ephemeral(error instanceof UserError ? error.message : 'Could not read the attachment.')
    }
  }
  const caption = text(data.options?.find((option) => ['caption', 'bildtext'].includes(option.name))?.value, 140)
  // Snowflake timestamp makes the object ID stable across Discord delivery retries.
  const id = messageItem(interaction.id)
  ctx.waitUntil((async () => {
    let content
    try {
      if (galleryPaused(env)) throw new UserError('Embers is temporarily read-only.')
      if (removeId) {
        const exists = retentionActive(env) ? (await retentionStatus(env, removeId))?.ready : await store.head(keyFor(removeId))
        if (!exists) throw new UserError(env.TEST_ONLY === 'true' ? 'Image not found in private test storage.' : 'Image not found in the gallery.')
        const suppressionKey = 'suppressed/' + removeId.slice(14)
        const guard = env.EMBERS_REACTIONS_ENABLED === 'true' ? env.EMBERS_KV : undefined
        if (guard) {
          // A still-present approval reaction must not republish a removed image.
          await guard.put(suppressionKey, '1', { expirationTtl: TOMBSTONE_SECONDS })
        }
        if (retentionActive(env)) await retentionRead(env, '/remove?id=' + removeId, { method: 'DELETE' })
        else await store.delete(keyFor(removeId))
        content = 'Image removed from Embers.'
        if (fromMessage && selected && guard && env.EMBERS_RESET_REACTIONS === 'true') {
          let reset = false
          if (await resetFlame(selected.id, env)) {
            try {
              await guard.delete(suppressionKey)
              reset = true
            } catch { /* remain blocked rather than risk republishing */ }
          }
          content += reset
            ? ' The 🔥 reactions were cleared. A new approved 🔥 can add it again.'
            : ' Automatic re-publication stays blocked because the approval could not be reset.'
        }
      } else {
        if (!file) throw new UserError('Could not read the attachment.')
        await saveImage(file, env, id, caption)
        content = (env.TEST_ONLY === 'true' ? 'Image saved to private test storage. ID: ' : 'Image published in Embers. ID: ') + id + '. Use /ember-remove to delete it.'
      }
    } catch (error) {
      content = error instanceof UserError ? error.message : 'Something went wrong. Try again shortly.'
    }
    await editOriginal({ application_id, token }, content)
  })())
  return json({ type: 5, data: { flags: 64 } })
}

async function canReadPreview(request: Request, env: WorkerEnv) {
  const given = request.headers.get('x-embers-preview-key') ?? ''
  if (!/^[A-Za-z0-9_-]{43}$/.test(given) || !env.PREVIEW_READ_KEY_SHA256) return false
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(given)))
  const expected = decodeHex(env.PREVIEW_READ_KEY_SHA256, 32)
  return hash.reduce((difference, b, i) => difference | (b ^ (expected[i] ?? 0)), 0) === 0
}

export default {
  scheduled(_event: unknown, env: WorkerEnv, ctx: WorkerContext) { ctx.waitUntil(refreshFlames(env)) },
  async fetch(request: Request, env: WorkerEnv, ctx: WorkerContext) {
    const { pathname } = new URL(request.url)
    try {
      if (pathname === '/api/discord') return request.method === 'POST'
        ? await discord(request, env, ctx) : json({ error: 'Method not allowed.' }, 405)
      // The test Worker only serves opted-in data via the authenticated Site proxy.
      if (env.TEST_ONLY === 'true') {
        if (request.method === 'GET' && pathname === '/api/bonfire'
            && env.BONFIRE_PREVIEW_ENABLED === 'true' && await canReadPreview(request, env)) {
          return await bonfire(request, env)
        }
        if (request.method === 'GET' && (pathname === '/api/embers' || pathname.startsWith('/media/'))
            && await canReadPreview(request, env)) {
          return pathname === '/api/embers' ? await gallery(env, new URL(request.url).searchParams.get('before')) : await media(request, env, pathname.slice(7))
        }
        return json({ error: 'The test environment is private.' }, 404)
      }
      if (pathname === '/api/bonfire') return request.method === 'GET'
        ? await bonfire(request, env) : json({ error: 'Method not allowed.' }, 405)
      if (pathname === '/api/embers') return request.method === 'GET'
        ? await gallery(env, new URL(request.url).searchParams.get('before')) : json({ error: 'Method not allowed.' }, 405)
      if (pathname.startsWith('/media/')) return ['GET', 'HEAD'].includes(request.method)
        ? await media(request, env, pathname.slice(7)) : json({ error: 'Method not allowed.' }, 405)
      if (pathname.startsWith('/api/')) return json({ error: 'Not found.' }, 404)
      return env.ASSETS ? await env.ASSETS.fetch(request) : json({ error: 'Site not built.' }, 404)
    } catch {
      return json({ error: 'Service unavailable.' }, 503)
    }
  },
}
