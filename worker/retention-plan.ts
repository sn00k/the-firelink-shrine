export const RETENTION_BYTES = 850_000_000
export const LEGACY_BYTE_RESERVE = 2_000_000

type Candidate = { id: string; size?: number | null }
type Plan = { fits: true; evict: string[]; bytesAfter: number } | { fits: false; evict: [] }

// Only call with a verified complete catalog and an authoritative snapshot of
// the pinned IDs. This function performs no storage or Discord operations.
export function planRetention(
  existing: Candidate[], pins: ReadonlySet<string>, incoming: number, max = RETENTION_BYTES,
): Plan {
  if (!Number.isSafeInteger(incoming) || incoming < 1 || incoming > LEGACY_BYTE_RESERVE ||
      !Number.isSafeInteger(max) || max < 1) return { fits: false, evict: [] }
  // Existing versions could not write values above 2 MB. Unknown size is not
  // free space: reserve the full possible amount until entries are reconciled.
  const rows = new Map<string, number>()
  let total = incoming
  for (const { id, size } of existing) {
    if (!/^\d{13}-\d{17,20}$/.test(id) || rows.has(id) ||
        (size != null && (!Number.isSafeInteger(size) || size < 1 || size > LEGACY_BYTE_RESERVE))) {
      return { fits: false, evict: [] }
    }
    const bytes = size ?? LEGACY_BYTE_RESERVE
    rows.set(id, bytes)
    total += bytes
  }
  if (total <= max) return { fits: true, evict: [], bytesAfter: total }
  const evict: string[] = []
  for (const [id, bytes] of [...rows].sort(([a],[b]) => a.localeCompare(b))) {
    if (pins.has(id)) continue
    evict.push(id)
    total -= bytes
    if (total <= max) return { fits: true, evict, bytesAfter: total }
  }
  return { fits: false, evict: [] }
}
