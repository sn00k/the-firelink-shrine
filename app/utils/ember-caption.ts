// Parse a deliberately small subset of Discord formatting. The view renders
// these values as text nodes, never as HTML supplied by a caption author.
type Segment = { tag: 'em' | 'strong' | null, text: string }

export function parseEmberCaption(value: string) {
  const segments: Segment[] = []
  const pattern = /(?<!\*)\*\*(?![\s*])([^*\r\n]*?[^\s*])\*\*(?!\*)|(?<!\*)\*(?![\s*])([^*\r\n]*?[^\s*])\*(?!\*)/gu
  let offset = 0
  for (const match of value.matchAll(pattern)) {
    if (match.index > offset) segments.push({ tag: null, text: value.slice(offset, match.index) })
    segments.push({ tag: match[1] === undefined ? 'em' : 'strong', text: match[1] ?? match[2] ?? match[0] })
    offset = match.index + match[0].length
  }
  if (offset < value.length) segments.push({ tag: null, text: value.slice(offset) })
  return segments
}

export function plainEmberCaption(value: string) {
  return parseEmberCaption(value).map(({ text }) => text).join('')
}
