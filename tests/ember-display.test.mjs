import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EMBER_BATCH, visibleEmbers } from '../app/utils/ember-display.ts'
test('pinned items are capped and Load more reveals six without changing pins', () => {
  const pinned = Array.from({ length: 7 }, (_, i) => ({ id: 'pin' + i, pinned: true }))
  const latest = Array.from({ length: 13 }, (_, i) => ({ id: 'last' + i, pinned: false }))
  assert.deepEqual(visibleEmbers([...pinned, ...latest]), { pinned: pinned.slice(0, 6), latest: latest.slice(0, 6) })
  assert.deepEqual(visibleEmbers([...pinned, ...latest], 2 * EMBER_BATCH), { pinned: pinned.slice(0, 6), latest: latest.slice(0, 12) })
  assert.deepEqual(visibleEmbers([...pinned, ...latest], 3 * EMBER_BATCH).latest, latest)
})
