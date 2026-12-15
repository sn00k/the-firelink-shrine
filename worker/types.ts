export type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp'
export type ImageMetadata = { mime?: ImageMime, caption?: string, size?: number }
type AssetReader = { fetch(request: Request): Promise<Response> }
type KvListOptions = { prefix: string, limit: number, cursor?: string }
type KvPutOptions = { metadata?: ImageMetadata, expirationTtl?: number }
interface EmberKV {
  get(key: string): Promise<string | null>
  getWithMetadata(key: string, type: 'arrayBuffer'): Promise<{ value: ArrayBuffer | null, metadata?: ImageMetadata | null }>
  getWithMetadata(key: string, type: 'stream'): Promise<{ value: ReadableStream<Uint8Array> | null, metadata?: ImageMetadata | null }>
  list(options: KvListOptions): Promise<{ keys: Array<{ name: string, metadata?: ImageMetadata }>, list_complete: boolean, cursor?: string }>
  put(key: string, value: string | Uint8Array<ArrayBuffer>, options?: KvPutOptions): Promise<void>
  delete(key: string): Promise<void>
}
type BucketPutOptions = {
  httpMetadata: { contentType: ImageMime, cacheControl: string }
  customMetadata: { caption: string }
}
type StoredImage = {
  body: ReadableStream<Uint8Array> | ArrayBuffer
  size: number
  httpMetadata?: { contentType?: string }
}
export interface ImageStorage {
  list(options: KvListOptions & { include?: Array<'customMetadata'> }): Promise<{
    objects: Array<{ key: string, customMetadata?: { caption?: string } }>
  }>
  get(key: string): Promise<StoredImage | null | undefined>
  head(key: string): Promise<unknown>
  put(key: string, value: Uint8Array<ArrayBuffer>, options: BucketPutOptions): Promise<unknown>
  delete(key: string): Promise<void>
}
interface ImageTransformer {
  transform(options: { width: number, height: number, fit: 'scale-down' }): ImageTransformer
  output(options: { format: 'image/webp', quality: number, anim: boolean }): Promise<{ response(): Response }>
}
export interface WorkerEnv {
  EMBERS_RETENTION?: { idFromName(name: string): unknown; get(id: unknown): {fetch(request: Request): Promise<Response>} }
  EMBERS_RETENTION_MODE?: string
  ASSETS?: AssetReader
  EMBERS?: ImageStorage
  EMBERS_KV?: EmberKV
  IMAGES?: { input(stream: ReadableStream<Uint8Array>): ImageTransformer }
  DISCORD_PUBLIC_KEY?: string
  DISCORD_BOT_TOKEN?: string
  DISCORD_GUILD_ID?: string
  DISCORD_APPLICATION_ID?: string
  DISCORD_CHANNEL_ID?: string
  DISCORD_EMBERS_CHANNEL_ID?: string
  DISCORD_ALLOWED_ROLE_IDS?: string
  EMBERS_REACTIONS_NOT_BEFORE?: string
  EMBERS_REACTIONS_ENABLED?: string
  EMBERS_CONFIRM_PUBLICATION?: string
  EMBERS_PINNING_ENABLED?: string
  EMBERS_RESET_REACTIONS?: string
  BONFIRE_PREVIEW_ENABLED?: string
  RAID_SIGNUP_CHANNEL_ID?: string
  TEST_ONLY?: string
  PREVIEW_READ_KEY_SHA256?: string
}
export interface SiteEnv {
  EMBERS_PREVIEW_KEY?: string
  FIRELINK_PUBLIC_READ?: string
}
export interface WorkerContext { waitUntil(task: Promise<unknown>): void }

export interface DiscordUser { id: string, bot?: boolean }
export interface DiscordMember { roles?: string[] }
export interface DiscordChannel { id?: string, guild_id?: string, name?: string, display_name?: string }
export interface DiscordAttachment { id?: string, size: number, url: string, content_type?: string }
export interface DiscordMessage {
  id: string
  channel_id: string
  author?: DiscordUser
  content?: string
  attachments?: DiscordAttachment[]
  reactions?: Array<{ emoji?: { name?: string, id?: string | null }, count_details?: { normal?: number } }>
}
export interface DiscordScheduledEvent {
  id: string
  name: string
  status: number
  entity_type: number
  channel_id?: string | null
  scheduled_start_time: string
  scheduled_end_time?: string | null
  description?: string | null
  entity_metadata?: { location?: string } | null
}
export interface DiscordCommand {
  type?: number
  name?: string
  target_id?: string
  options?: Array<{ name: string, type?: number, value: unknown }>
  resolved?: {
    attachments?: Record<string, DiscordAttachment>
    messages?: Record<string, DiscordMessage>
  }
}
export interface DiscordInteraction {
  type: number
  id?: string
  application_id?: string
  token?: string
  member?: DiscordMember
  guild_id?: string
  channel_id?: string
  channel?: DiscordChannel
  data?: DiscordCommand
}
export interface EmberItem {
  id: string
  src: string
  caption: string
  createdAt: string
  pinned?: boolean
}
export type SignupCount = { name: string; count: number; iconId?: string }
export type ClassCount = SignupCount & { specs?: SignupCount[] }
export type RaidRoleCount = SignupCount & { name: 'Tanks' | 'Healers' | 'Melee' | 'Ranged' }
export type RaidStatusCount = SignupCount & { name: 'Bench' | 'Late' | 'Tentative' }
export interface BonfireEvent {
  source?: 'raid-helper'
  classes?: ClassCount[]
  roles?: RaidRoleCount[]
  statuses?: RaidStatusCount[]
  confirmedCount?: number
  title: string
  startsAt: string
  url: string
  kind?: string
  endsAt?: string
  location?: string
  description?: string
}
