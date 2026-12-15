import type { BonfireEvent, ClassCount, RaidRoleCount, RaidStatusCount, DiscordChannel, DiscordMessage } from './types.ts'

const API = 'https://raid-helper.dev/api/v4'
const BOT = '579155972115660803'
const ID = /^\d{17,20}$/
type ReadDiscord = <T>(path: string) => Promise<T | null>
const classes = new Map([
  'Death Knight', 'Demon Hunter', 'Druid', 'Evoker', 'Hunter', 'Mage', 'Monk', 'Paladin',
  'Priest', 'Rogue', 'Shaman', 'Warlock', 'Warrior',
].map(name => [name.toLowerCase(), name]))
const asRecord = (x: unknown) => x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : null

const specsByClass: Record<string, string[]> = {
  'Death Knight': ['Blood', 'Frost', 'Unholy'],
  'Demon Hunter': ['Havoc', 'Vengeance', 'Devourer'],
  Druid: ['Balance', 'Feral', 'Guardian', 'Restoration'],
  Evoker: ['Devastation', 'Preservation', 'Augmentation'],
  Hunter: ['Beast Mastery', 'Marksmanship', 'Survival'],
  Mage: ['Arcane', 'Fire', 'Frost'], Monk: ['Brewmaster', 'Mistweaver', 'Windwalker'],
  Paladin: ['Holy', 'Protection', 'Retribution'], Priest: ['Discipline', 'Holy', 'Shadow'],
  Rogue: ['Assassination', 'Combat', 'Outlaw', 'Subtlety'],
  Shaman: ['Elemental', 'Enhancement', 'Restoration'],
  Warlock: ['Affliction', 'Demonology', 'Destruction'], Warrior: ['Arms', 'Fury', 'Protection'],
}
const roles = ['Tanks', 'Healers', 'Melee', 'Ranged'] as const
const roleNames = { tank: 'Tanks', tanks: 'Tanks', healer: 'Healers', healers: 'Healers', melee: 'Melee', ranged: 'Ranged' } as const
type Role = typeof roles[number]
const normalized = (name: unknown) => typeof name === 'string' ? name.trim().toLowerCase() : ''
const roleName = (name: unknown): Role | undefined => {
  const key = normalized(name)
  return Object.hasOwn(roleNames, key) ? roleNames[key as keyof typeof roleNames] : undefined
}
function emojiId(value: unknown): string | undefined {
  // IDs or Discord emoji markup only; never let a URL or arbitrary label reach the site.
  if (typeof value !== 'string') return
  return ID.test(value) ? value : /^<a?:[a-zA-Z0-9_]{2,32}:(\d{17,20})>$/.exec(value)?.[1]
}
const templateRows = (raw: unknown) => Array.isArray(raw)
  ? raw.slice(0, 100).flatMap(value => { const row = asRecord(value); return row ? [row] : [] })
  : []
function iconFor(row: Record<string, unknown> | undefined) {
  return emojiId(row?.emoteId) ?? emojiId(row?.iconId) ?? emojiId(row?.emojiId) ?? emojiId(row?.emoji) ?? emojiId(row?.icon)
}
function withIcon(iconId: string | undefined) { return iconId ? { iconId } : {} }
const statuses = ['Bench', 'Late', 'Tentative'] as const
const statusNames = [...statuses, 'Absence'] as const
type SignupStatus = typeof statusNames[number]

function signupStatus(row: Record<string, unknown>): SignupStatus | undefined {
  const values = [row.status, row.className, row.type].map(normalized)
  // Absence always suppresses publication, even on a conflicting record.
  if (values.includes('absence')) return 'Absence'
  return statuses.find(name => values.includes(normalized(name)))
}
export function summariseRaidSignups(raw: unknown, classTemplate: unknown, roleTemplate: unknown) {
  if (!Array.isArray(raw)) return
  const meta = new Map(templateRows(classTemplate).map(row => [normalized(row.name ?? row.cName ?? row.className), row]))
  const roleMeta = new Map(templateRows(roleTemplate).map(row => [roleName(row.name ?? row.cName ?? row.roleName), row]))
  const counts = new Map<string, { count: number; specs: Map<string, number> }>()
  const roleCounts = new Map<Role, number>()
  const seen = new Set<string>()
  const rows = raw.slice(0, 500).flatMap(value => {
    const row = asRecord(value)
    const id = row?.userId
    return row && typeof id === 'string' && ID.test(id) &&
      ![row.status, row.type, row.className].some(value => normalized(value) === 'secondary')
      ? [{ row, id }] : []
  })
  const statusByUser = new Map<string, SignupStatus>()
  for (const { row, id } of rows) {
    const status = signupStatus(row)
    if (status && (!statusByUser.has(id) || status === 'Absence')) statusByUser.set(id, status)
  }
  const statusCounts = new Map<SignupStatus, number>()
  for (const status of statusByUser.values()) statusCounts.set(status, (statusCounts.get(status) ?? 0) + 1)
  for (const { row, id } of rows) {
    const name = classes.get(normalized(row.className))
    if (!name || row.status !== 'primary' || statusByUser.has(id) || seen.has(id)) continue
    seen.add(id)
    const group = counts.get(name) ?? { count: 0, specs: new Map<string, number>() }
    const spec = specsByClass[name]?.find(spec => normalized(spec) === normalized(row.specName))
    group.count++
    if (spec) group.specs.set(spec, (group.specs.get(spec) ?? 0) + 1)
    counts.set(name, group)
    const role = roleName(row.roleName)
    if (role) roleCounts.set(role, (roleCounts.get(role) ?? 0) + 1)
  }
  const classRows: ClassCount[] = [...counts].sort(([a],[b]) => a.localeCompare(b)).map(([name, group]) => {
    const tpl = meta.get(normalized(name))
    const specMeta = new Map(templateRows(tpl?.specs ?? tpl?.specializations).map(row => [normalized(row.name ?? row.cName ?? row.specName), row]))
    const specs = [...group.specs].sort(([a],[b]) => a.localeCompare(b)).map(([name, count]) => ({
      name, count, ...withIcon(iconFor(specMeta.get(normalized(name)))),
    }))
    return { name, count: group.count, ...withIcon(iconFor(tpl)), ...(specs.length ? { specs } : {}) }
  })
  const roleRows: RaidRoleCount[] = roles.map(name => ({
    name, count: roleCounts.get(name) ?? 0, ...withIcon(iconFor(roleMeta.get(name))),
  }))
  const statusRows: RaidStatusCount[] = statuses.flatMap(name => {
    const count = statusCounts.get(name)
    return count ? [{ name, count, ...withIcon(iconFor(meta.get(normalized(name)))) }] : []
  })
  return { classes: classRows, roles: roleRows, confirmedCount: seen.size,
    ...(statusRows.length ? { statuses: statusRows } : {}) }

}

export function summariseRaidClasses(raw: unknown): ClassCount[] | undefined {
  return summariseRaidSignups(raw, undefined, undefined)?.classes
}

export function asRaidEvent(value: unknown, guild: string, channel: string, id: string, now: number): BonfireEvent | null {
  const row = asRecord(value)
  if (!row || row.id !== id || row.serverId !== guild || row.channelId !== channel
    || ![guild, channel, id].every(x => ID.test(x)) || row.cancelled === true || row.canceled === true
    || (typeof row.status === 'string' && /^cancel+ed$/i.test(row.status))) return null
  const starts = typeof row.startTime === 'number' ? row.startTime * 1000 : NaN
  const ends = typeof row.endTime === 'number' ? row.endTime * 1000 : NaN
  if (!Number.isFinite(starts) || starts < now || starts > now + 366 * 86400_000) return null
  const title = typeof row.title === 'string' ? row.title.replace(/^Web:\s*/i, '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 100) : ''
  if (!title) return null
  const signupSummary = summariseRaidSignups(row.signUps, row.classes, row.roles)
  return {
    title, startsAt: new Date(starts).toISOString(),
    ...(Number.isFinite(ends) && ends > starts && ends - starts <= 7 * 86400_000 ? { endsAt: new Date(ends).toISOString() } : {}),
    url: 'https://discord.com/channels/' + guild + '/' + channel + '/' + id,
    source: 'raid-helper',
    ...signupSummary,
  }
}

export async function readRaidEvents(guild: string, channel: string | undefined, read: ReadDiscord, now: number, send = fetch) {
  if (!channel || !ID.test(channel) || !ID.test(guild)) return []
  // Only the specifically approved guild channel is queried. Never read or match
  // arbitrary links or messages from members.
  const info = await read<DiscordChannel & { type?: number }>('/channels/' + channel)
  if (info?.guild_id !== guild || info.id !== channel || info.type !== 0) return []
  const messages = await read<DiscordMessage[]>('/channels/' + channel + '/messages?limit=30')
  if (!Array.isArray(messages)) return []
  const ids = [...new Set(messages.filter(m => m?.channel_id === channel && m.author?.id === BOT
    && m.author.bot === true && typeof m.id === 'string' && ID.test(m.id)).map(m => m.id))].slice(0, 20)
  const signal = AbortSignal.timeout(2500)
  const raids: BonfireEvent[] = []
  // Bounded public detail reads. No server-wide Raid-Helper key is needed.
  for (let i = 0; i < ids.length && !signal.aborted; i += 5) {
    await Promise.all(ids.slice(i, i + 5).map(async id => {
      try {
        const response = await send(API + '/events/' + id, { redirect: 'manual', signal })
        if (!response.ok) return
        const event = asRaidEvent(await response.json(), guild, channel, id, now)
        if (event) raids.push(event)
      } catch { /* missing/expired raid does not remove existing Discord events */ }
    }))
  }
  return raids
}

export function mergeBonfireEvents(discord: BonfireEvent[], raids: BonfireEvent[]) {
  return [...discord, ...raids].sort((a,b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.url.localeCompare(b.url)).slice(0,3)
}
