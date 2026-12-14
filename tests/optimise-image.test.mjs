import test from 'node:test'
import assert from 'node:assert/strict'
import { acceptsPhoto, encodeCanvas, initialPhotoSize, maxInputBytes, maxOutputBytes, PhotoDimensionsError } from '../app/utils/optimise-image.ts'

const image = (size, type) => new Blob([new Uint8Array(size)], { type })

test('accepts native iPhone formats and recognised files missing a MIME type', () => {
  for (const [type, name] of [['image/heic', 'IMG_1.HEIC'], ['image/heif', 'IMG_2.HEIF'], ['', 'IMG_3.JPG'], ['application/octet-stream', 'IMG_4.HEIC']]) {
    assert.equal(acceptsPhoto({ type, name }), true)
  }
  assert.equal(acceptsPhoto({ type: 'image/svg+xml', name: 'image.jpg' }), false)
})

test('falls back to JPEG when the canvas returns PNG for WebP', async () => {
  const tried = []
  const result = await encodeCanvas(async (type) => {
    tried.push(type)
    return type === 'image/webp' ? image(40, 'image/png') : image(120, 'image/jpeg')
  })
  assert.deepEqual(tried, ['image/webp', 'image/jpeg'])
  assert.equal(result.type, 'image/jpeg')
})

test('keeps high quality by default and searches for the best fit within 700 KB', async () => {
  const tried = []
  const result = await encodeCanvas(async (type, quality) => {
    tried.push([type, quality])
    return image(Math.round(1000 * (100 + 700 * quality)), type)
  })
  assert.equal(result.type, 'image/webp')
  assert.ok(result.size > 690_000)
  assert.ok(result.size <= maxOutputBytes)
  assert.deepEqual(tried[0], ['image/webp', 0.96])
  assert.equal(await encodeCanvas(async type => image(maxOutputBytes + 1, type)), null)
})

test('accepts an encode of exactly 700 KB and does not pad smaller photos', async () => {
  for (const size of [120_000, maxOutputBytes]) {
    const tried = []
    const result = await encodeCanvas(async (type, quality) => {
      tried.push(quality)
      return image(size, type)
    })
    assert.deepEqual(tried, [0.96])
    assert.equal(result.size, size)
  }
})

test('starts with the full ultrawide resolution and bounds the canvas and inputs', () => {
  assert.equal(maxInputBytes, 40_000_000)
  assert.equal(initialPhotoSize(3840, 1600), 3840)
  assert.equal(initialPhotoSize(1600, 3840), 3840)
  assert.equal(initialPhotoSize(3840, 2160), 3840)
  assert.equal(initialPhotoSize(4608, 4608), 3000)
  assert.throws(() => initialPhotoSize(6000, 5000), PhotoDimensionsError)
  assert.throws(() => initialPhotoSize(13000, 50), PhotoDimensionsError)
})
