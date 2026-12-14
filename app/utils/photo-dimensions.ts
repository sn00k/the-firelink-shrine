type Dimensions = { width: number, height: number }
const headerBytes = 256 * 1024
const sof = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

// A bounded, best-effort preflight. Unknown or truncated headers still go through
// the browser decoder and the decoded-dimensions check before a canvas is made.
export async function readPhotoDimensions(file: Blob): Promise<Dimensions | null> {
  const b = new DataView(await file.slice(0, headerBytes).arrayBuffer())
  const n = b.byteLength

  // PNG: signature and the mandatory first IHDR chunk.
  if (n >= 24 && b.getUint32(0) === 0x89504e47 && b.getUint32(4) === 0x0d0a1a0a &&
      b.getUint32(8) === 13 && b.getUint32(12) === 0x49484452) {
    return { width: b.getUint32(16), height: b.getUint32(20) }
  }

  // JPEG: find the first frame header without entering compressed scan data.
  if (n >= 4 && b.getUint16(0) === 0xffd8) {
    let i = 2
    while (i < n && b.getUint8(i++) === 0xff) {
      while (i < n && b.getUint8(i) === 0xff) i++
      if (i >= n) break
      const marker = b.getUint8(i++)
      if (marker === 0xda || marker === 0xd9 || marker === 0) break
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
      if (i + 2 > n) break
      const length = b.getUint16(i)
      if (length < 2 || i + length > n) break
      if (sof.has(marker) && length >= 8) {
        const height = b.getUint16(i + 3)
        return height ? { width: b.getUint16(i + 5), height } : null
      }
      i += length
    }
    return null
  }

  // WebP: standard extended, lossless and lossy first chunks.
  if (n >= 25 && b.getUint32(0) === 0x52494646 && b.getUint32(8) === 0x57454250) {
    const chunk = b.getUint32(12)
    const length = b.getUint32(16, true)
    const le24 = (i: number) => b.getUint16(i, true) + b.getUint8(i + 2) * 65536
    if (chunk === 0x56503858 && length >= 10 && n >= 30) {
      return { width: 1 + le24(24), height: 1 + le24(27) }
    }
    if (chunk === 0x5650384c && length >= 5 && b.getUint8(20) === 0x2f) {
      const bits = b.getUint32(21, true)
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) }
    }
    if (chunk === 0x56503820 && length >= 10 && n >= 30 &&
        (b.getUint8(20) & 1) === 0 && le24(23) === 0x2a019d) {
      return { width: b.getUint16(26, true) & 0x3fff, height: b.getUint16(28, true) & 0x3fff }
    }
  }

  return null
}
