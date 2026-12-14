import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatBonfireDate } from '../app/utils/bonfire-date.ts'

test('Bonfire shows a local start and optional same-day end', () => {
  const startsAt = '2026-12-14T20:00:00Z'
  assert.equal(formatBonfireDate(startsAt), 'Mon 14 Dec · 21:00 CET')
  assert.equal(formatBonfireDate(startsAt, '2026-12-14T22:00:00Z'), 'Mon 14 Dec · 21:00–23:00 CET')
  assert.equal(formatBonfireDate(startsAt, '2026-12-14T19:00:00Z'), formatBonfireDate(startsAt))
})
test('Bonfire names the end day across Stockholm midnight', () => {
  assert.match(formatBonfireDate('2026-12-14T20:00:00Z','2026-12-14T23:30:00Z'), /21:00 CET → Tue 15 Dec · 00:30 CET/)
})
