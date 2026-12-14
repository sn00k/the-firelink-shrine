export function bonfireVenue(location?: string | null) {
  const value = location?.trim() ?? ''
  if (value === 'Discord voice') return { voice: true, name: '' }
  const voice = /^Voice[:–-]?\s*(?:[–-]\s*)?(.+)$/u.exec(value)
  if (voice?.[1] && /^Voice(?:\s+[–-]|:)/u.test(value)) return { voice: true, name: voice[1].trim() }
  const legacyVoice = /^(.+) \(voice\)$/u.exec(value)
  return legacyVoice?.[1] ? { voice: true, name: legacyVoice[1] } : { voice: false, name: value }
}
