import test from 'node:test'
import assert from 'node:assert/strict'
import { readPhotoDimensions } from '../app/utils/photo-dimensions.ts'
import { maxInputBytes, optimisePhoto, PhotoDimensionsError } from '../app/utils/optimise-image.ts'

const png = (width, height) => {
  const b = Buffer.alloc(24)
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b)
  b.writeUInt32BE(width, 16)
  b.writeUInt32BE(height, 20)
  return b
}
const jpeg = Buffer.from('ffd8ffe000040102ffc2000b0806400f0001011100', 'hex')

test('preflight reads original PNG and progressive JPEG dimensions', async () => {
  for (const header of [png(3840, 1600), jpeg]) {
    assert.deepEqual(await readPhotoDimensions(new Blob([header])), {width: 3840, height: 1600})
  }
})

test('preflight reads extended, lossless and lossy WebP canvas dimensions', async () => {
  const webp = (tag, length) => {
    const b = Buffer.alloc(30)
    b.write('RIFF', 0)
    b.write('WEBP', 8)
    b.write(tag, 12)
    b.writeUInt32LE(length, 16)
    return b
  }
  const extended = webp('VP8X', 10)
  extended.writeUIntLE(3839, 24, 3)
  extended.writeUIntLE(1599, 27, 3)
  const lossless = webp('VP8L', 5)
  lossless[20] = 0x2f
  lossless.writeUInt32LE(3839 | (1599 << 14), 21)
  const lossy = webp('VP8 ', 10)
  Buffer.from('9d012a', 'hex').copy(lossy, 23)
  lossy.writeUInt16LE(3840, 26)
  lossy.writeUInt16LE(1600, 28)
  for (const header of [extended, lossless, lossy]) {
    assert.deepEqual(await readPhotoDimensions(new Blob([header])), {width: 3840, height: 1600})
  }
})

test('truncated or unrecognised headers return unknown', async () => {
  for (const data of [png(3840, 1600).subarray(0, 16), jpeg.subarray(0, 12), Buffer.from('example')]) {
    assert.equal(await readPhotoDimensions(new Blob([data])), null)
  }
})

test('rejects large files and excessive PNG dimensions before invoking the browser decoder', async () => {
  await assert.rejects(optimisePhoto({size: maxInputBytes + 1}), /file size limit/)
  await assert.rejects(optimisePhoto(new Blob([png(12000, 12000)])), PhotoDimensionsError)
})
