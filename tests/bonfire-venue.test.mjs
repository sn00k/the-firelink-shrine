import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bonfireVenue } from '../app/utils/bonfire-venue.ts'

test('Bonfire distinguishes places, named voice channels and icon-only voice', () => {
  for (const location of ['Mount Hyjal','Auction House','Voice of the Vale']) {
    assert.deepEqual(bonfireVenue(location), { voice: false, name: location })
  }
  assert.deepEqual(bonfireVenue(), { voice: false, name: '' })
  assert.deepEqual(bonfireVenue('Discord voice'), { voice: true, name: '' })
  assert.deepEqual(bonfireVenue('Voice – Orgrimmar'), { voice: true, name: 'Orgrimmar' })
  assert.deepEqual(bonfireVenue('Voice: Orgrimmar'), { voice: true, name: 'Orgrimmar' })
})
