const timeZone = 'Europe/Stockholm'
const calendar = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short' })
const dayKey = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' })
const clock = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const abbreviation = new Intl.DateTimeFormat('en-GB', { timeZone, timeZoneName: 'short' })
const zone = (date: Date) => abbreviation.formatToParts(date).find(part => part.type === 'timeZoneName')?.value ?? ''
const shortDate = (date: Date) => calendar.format(date).replace(',', '').replace(/\bSept\b/, 'Sep')
export function formatBonfireDate(startsAt: string, endsAt?: string | null) {
  const start = new Date(startsAt)
  const startDate = shortDate(start)
  const end = new Date(endsAt ?? NaN)
  if (!(end > start)) return `${startDate} · ${clock.format(start)} ${zone(start)}`
  if (dayKey.format(end) === dayKey.format(start) && zone(start) === zone(end)) {
    return `${startDate} · ${clock.format(start)}–${clock.format(end)} ${zone(end)}`
  }
  return `${startDate} · ${clock.format(start)} ${zone(start)} → ${shortDate(end)} · ${clock.format(end)} ${zone(end)}`
}
