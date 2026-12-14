export const EMBER_BATCH = 6
export const PIN_LIMIT = 6
export function visibleEmbers<T extends { pinned?: boolean }>(embers: readonly T[], limit = EMBER_BATCH) {
  return {
    pinned: embers.filter(ember => ember.pinned === true).slice(0, PIN_LIMIT),
    latest: embers.filter(ember => ember.pinned !== true).slice(0, limit),
  }
}
