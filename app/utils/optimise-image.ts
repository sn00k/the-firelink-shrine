import { readPhotoDimensions } from './photo-dimensions.ts'

export const maxInputMB = 40
export const maxInputBytes = maxInputMB * 1_000_000
export const maxOutputBytes = 700_000
const maxInputPixels = 24_000_000
const maxCanvasPixels = 9_000_000
const maxInputEdge = 12_000
const maxCanvasEdge = 4096
const highQuality = 0.96
const minimumQuality = 0.78

const inputTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif'])
const genericTypes = new Set(['', 'application/octet-stream'])

export function acceptsPhoto(file: Pick<File, 'type' | 'name'>) {
  return inputTypes.has(file.type) ||
    (genericTypes.has(file.type) && /\.(png|jpe?g|webp|heic|heif)$/i.test(file.name))
}

export class PhotoDimensionsError extends Error {}

export function initialPhotoSize(width: number, height: number) {
  if (width <= 0 || height <= 0 ||
      Math.max(width, height) > maxInputEdge || width * height > maxInputPixels) {
    throw new PhotoDimensionsError('Image exceeds the dimension limits')
  }
  return Math.min(maxCanvasEdge, Math.max(width, height),
    Math.floor(Math.max(width, height) * Math.sqrt(maxCanvasPixels / (width * height))))
}

export async function encodeCanvas(
  encode: (type: string, quality: number) => Promise<Blob | null>,
) {
  // Some browsers return a PNG or null for unsupported WebP.
  for (const type of ['image/webp', 'image/jpeg']) {
    const attempt = async (quality: number) => {
      const blob = await encode(type, quality).catch(() => null)
      return blob?.type === type && blob.size > 0 ? blob : null
    }
    const best = await attempt(highQuality)
    if (!best) continue
    if (best.size <= maxOutputBytes) return best

    let low = minimumQuality
    let high = highQuality
    let candidate = await attempt(low)
    if (!candidate || candidate.size > maxOutputBytes) return null

    for (let i = 0; i < 4; i++) {
      const quality = (low + high) / 2
      const blob = await attempt(quality)
      if (blob && blob.size <= maxOutputBytes) {
        candidate = blob
        low = quality
      } else {
        high = quality
      }
    }
    return candidate
  }
  return null
}

async function decodePhoto(file: File) {
  const url = URL.createObjectURL(file)
  const img = new Image()
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('Could not decode image'))
      img.src = url
    })
    return { source: img as CanvasImageSource, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) }
  } catch (error) {
    URL.revokeObjectURL(url)
    if (typeof createImageBitmap !== 'function') throw error
    const bitmap = await createImageBitmap(file)
    return { source: bitmap as CanvasImageSource, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() }
  }
}

export async function optimisePhoto(file: File) {
  if (file.size > maxInputBytes) throw new Error('Image exceeds the file size limit')
  const dimensions = await readPhotoDimensions(file)
  if (dimensions) initialPhotoSize(dimensions.width, dimensions.height)
  const photo = await decodePhoto(file)
  const canvas = document.createElement('canvas')
  try {
    const ctx = canvas.getContext('2d')
    const extent = Math.max(photo.width, photo.height)
    let edge = initialPhotoSize(photo.width, photo.height)
    if (!ctx) throw new Error('Could not create image canvas')
    while (edge > 0) {
      const ratio = edge / extent
      canvas.width = Math.max(1, Math.floor(photo.width * ratio + 1e-8))
      canvas.height = Math.max(1, Math.floor(photo.height * ratio + 1e-8))
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(photo.source, 0, 0, canvas.width, canvas.height)
      let flattened = false
      const blob = await encodeCanvas((type, quality) => {
        if (type === 'image/jpeg' && !flattened) {
          ctx.save()
          ctx.globalCompositeOperation = 'destination-over'
          ctx.fillStyle = '#fff'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          ctx.restore()
          flattened = true
        }
        return new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, quality))
      })
      if (blob) return { blob, width: canvas.width, height: canvas.height }
      if (edge <= 128) break
      edge = Math.max(128, Math.floor(edge * 0.87))
    }
    throw new Error('Could not compress image')
  } finally {
    canvas.width = canvas.height = 1
    photo.close()
  }
}
