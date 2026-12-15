<script setup lang="ts">
import EmberCaption from "./components/EmberCaption.ts"
import BonfireVenue from "./components/BonfireVenue.vue"
import BonfireRoster from "./components/BonfireRoster.vue"
import { plainEmberCaption } from "./utils/ember-caption.ts"
import { acceptsPhoto, maxInputBytes, maxInputMB, optimisePhoto, PhotoDimensionsError } from "./utils/optimise-image"
import { formatBonfireDate } from "./utils/bonfire-date.ts"
import { EMBER_BATCH, visibleEmbers } from "./utils/ember-display.ts"
type RosterCount = { name: string; count: number; iconId?: string }
type EventInfo = { source?: 'raid-helper'; classes?: (RosterCount & { specs?: RosterCount[] })[]; roles?: RosterCount[]; statuses?: (RosterCount & {name: 'Bench' | 'Late' | 'Tentative'})[]; confirmedCount?: number; title: string; startsAt: string; url: string; kind?: string; endsAt?: string; location?: string; description?: string }
type Ember = { id: string; src: string; caption: string; createdAt: string; pinned?: boolean }
const config = useRuntimeConfig().public
const live = String(config.useLiveApi) === 'true'
const event = ref<EventInfo | null>(live ? null : { title: 'An Evening by the Fire', startsAt: '2026-12-19T19:00:00+01:00', url: '', kind: 'Guild Night' })
const upcoming = ref<EventInfo[]>([])
const demo: Ember[] = [
  { id: 'ridge', src: '/art/ridge.svg', caption: 'Last light over the mountain pass', createdAt: '' },
  { id: 'hall', src: '/art/hall.svg', caption: 'A moment of rest among the ruins', createdAt: '' },
  { id: 'crossing', src: '/art/crossing.svg', caption: 'The road back to the fire', createdAt: '' },
]
const embers = ref<Ember[]>(live ? [] : demo)
const latestLimit = ref(EMBER_BATCH)
const nextCursor = ref<string | null>(null)
const loadingOlder = ref(false)
const olderError = ref(false)
type GalleryPage = { items: Ember[], nextCursor?: string | null }
const gallerySection = ref<HTMLElement>()
const latestCount = computed(() => embers.value.filter(ember => !ember.pinned).length)
const visible = computed(() => visibleEmbers(embers.value, latestLimit.value))
const shownEmbers = computed(() => [...visible.value.pinned, ...visible.value.latest])
const activeEmber = computed(() => shownEmbers.value[active.value])
const galleryGroups = computed(() => [
  { title: 'Pinned Embers', key: 'pinned', items: visible.value.pinned },
  { title: 'Latest Embers', key: 'latest', items: visible.value.latest },
].filter(group => group.key === 'latest' || group.items.length))
const pending = ref(live)
const galleryError = ref(false)
const dialog = ref<HTMLDialogElement>()
const viewerStage = ref<HTMLElement>()
const viewerImage = ref<HTMLElement>()
const viewerExpanded = ref(false)
const viewerZoom = ref(1)
const viewerDragging = ref(false)
let backdropPress = false

type Point = { x: number; y: number }
type ViewerPointer = { start: Point; last: Point; current: Point; moved: boolean }
const viewerPointers = new Map<number, ViewerPointer>()
let pinch: { distance: number; zoom: number; anchor: Point } | undefined
let zoomUpdate = 0

function resetViewerZoom() {
  const stage = viewerStage.value
  for (const id of viewerPointers.keys()) {
    if (stage?.hasPointerCapture(id)) stage.releasePointerCapture(id)
  }
  viewerPointers.clear()
  pinch = undefined
  viewerDragging.value = false
  zoomUpdate++
  viewerZoom.value = 1
  stage?.scrollTo(0, 0)
}
function viewerAnchor(point: Point): Point {
  const box = viewerImage.value?.getBoundingClientRect()
  if (!box?.width || !box.height) return { x: .5, y: .5 }
  return { x: (point.x - box.left) / box.width, y: (point.y - box.top) / box.height }
}
function zoomViewer(level: number, anchor: Point, destination: Point) {
  const stage = viewerStage.value
  const image = viewerImage.value
  if (!stage || !image) return
  const next = Math.max(1, Math.min(3, level))
  const update = ++zoomUpdate
  viewerZoom.value = next
  void nextTick(() => {
    if (update !== zoomUpdate || !dialog.value?.open) return
    const box = image.getBoundingClientRect()
    stage.scrollTo(
      stage.scrollLeft + box.left + box.width * anchor.x - destination.x,
      stage.scrollTop + box.top + box.height * anchor.y - destination.y,
    )
  })
}
function changeViewerZoom(step: number) {
  const stage = viewerStage.value
  if (!stage) return
  const { left, top } = stage.getBoundingClientRect()
  const center = { x: left + stage.clientWidth / 2, y: top + stage.clientHeight / 2 }
  zoomViewer(viewerZoom.value + step, viewerAnchor(center), center)
}
function pinchGeometry() {
  const [a, b] = Array.from(viewerPointers.values(), pointer => pointer.current)
  if (!a || !b) return
  return {
    distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
  }
}
function beginImageGesture(e: PointerEvent) {
  const stage = viewerStage.value
  if (!stage || e.button !== 0 || !viewerImage.value?.contains(e.target as Node)
    || viewerPointers.size >= 2 || (viewerPointers.size && e.pointerType !== 'touch')) return
  const point = { x: e.clientX, y: e.clientY }
  viewerPointers.set(e.pointerId, { start: point, last: point, current: point, moved: false })
  stage.setPointerCapture(e.pointerId)
  const geometry = pinchGeometry()
  if (geometry) {
    pinch = { distance: geometry.distance, zoom: viewerZoom.value, anchor: viewerAnchor(geometry.center) }
    for (const pointer of viewerPointers.values()) pointer.moved = true
  }
}
function moveImageGesture(e: PointerEvent) {
  const stage = viewerStage.value
  const pointer = viewerPointers.get(e.pointerId)
  if (!stage || !pointer) return
  const point = pointer.current = { x: e.clientX, y: e.clientY }
  const geometry = pinch && pinchGeometry()
  if (pinch && geometry) {
    zoomViewer(pinch.zoom * geometry.distance / pinch.distance, pinch.anchor, geometry.center)
    return
  }
  if (!pointer.moved && Math.hypot(point.x - pointer.start.x, point.y - pointer.start.y) < 5) return
  pointer.moved = true
  if (viewerZoom.value > 1) {
    viewerDragging.value = true
    stage.scrollBy(pointer.last.x - point.x, pointer.last.y - point.y)
  }
  pointer.last = point
}
function endImageGesture(e: PointerEvent) {
  const pointer = viewerPointers.get(e.pointerId)
  if (!pointer) return
  const canClick = e.type === 'pointerup' && e.pointerType !== 'touch' && !pointer.moved
    && Math.hypot(e.clientX - pointer.start.x, e.clientY - pointer.start.y) < 5
  viewerPointers.delete(e.pointerId)
  pinch = undefined
  for (const remaining of viewerPointers.values()) remaining.last = remaining.current
  viewerDragging.value = false
  if (canClick) {
    const point = { x: e.clientX, y: e.clientY }
    zoomViewer(viewerZoom.value > 1 ? 1 : 2, viewerAnchor(point), point)
  }
}
function toggleViewerSize() {
  viewerExpanded.value = !viewerExpanded.value
  resetViewerZoom()
}
function isViewerBackdrop(e: MouseEvent) {
  const viewer = dialog.value
  if (!viewer || e.target !== viewer) return false
  const { left, right, top, bottom } = viewer.getBoundingClientRect()
  return e.clientX < left || e.clientX >= right || e.clientY < top || e.clientY >= bottom
}
function startViewerPointer(e: PointerEvent) {
  backdropPress = e.isPrimary && e.button === 0 && isViewerBackdrop(e)
}
function finishViewerClick(e: MouseEvent) {
  if (backdropPress && isViewerBackdrop(e)) dialog.value?.close()
  backdropPress = false
}
function navigateViewer(e: KeyboardEvent, direction: number) {
  if (viewerZoom.value > 1 && e.target === viewerStage.value) return
  e.preventDefault()
  shift(direction)
}

const prep = ref<HTMLDialogElement>()
const active = ref(0)
const trigger = ref<HTMLElement>()
const prepared = ref('')
const savedName = ref('')
const prepStatus = ref('')
const prepBusy = ref(false)
const eventPending = ref(live)
const eventError = ref(false)
const date = computed(() => {
  if (!event.value) return ''
  return formatBonfireDate(event.value.startsAt, event.value.endsAt)
})
async function refreshGallery() {
  if ((pending.value && embers.value.length) || loadingOlder.value) return
  pending.value = true
  galleryError.value = false
  try {
    const page = await $fetch<GalleryPage>('/api/embers', { cache: 'no-store' })
    dialog.value?.close()
    active.value = 0
    if (!Array.isArray(page.items)) throw new Error('Invalid gallery response')
    embers.value = page.items
    nextCursor.value = typeof page.nextCursor === 'string' ? page.nextCursor : null
    latestLimit.value = EMBER_BATCH
    olderError.value = false
  } catch {
    galleryError.value = true
  } finally {
    pending.value = false
  }
}
async function refreshBonfire() {
  eventPending.value = true
  eventError.value = false
  try {
    const data = await $fetch<{ event: EventInfo | null; upcoming?: EventInfo[] }>('/api/bonfire', { cache: 'no-store' })
    event.value = data.event ?? null
    upcoming.value = Array.isArray(data.upcoming) ? data.upcoming.slice(0, 2) : []
  } catch {
    eventError.value = true
  } finally {
    eventPending.value = false
  }
}
onMounted(() => { if (live) { void refreshGallery(); void refreshBonfire() } })

async function showMore() {
  if (pending.value || loadingOlder.value) return
  const offset = visible.value.latest.length
  if (latestCount.value <= offset && nextCursor.value) {
    const before = nextCursor.value
    loadingOlder.value = true
    olderError.value = false
    try {
      const page = await $fetch<GalleryPage>('/api/embers', { query: { before }, cache: 'no-store' })
      if (!Array.isArray(page.items)) throw new Error('Invalid gallery response')
      const known = new Set(embers.value.map(({ id }) => id))
      const add = page.items.filter(ember => {
        if (ember.pinned || known.has(ember.id)) return false
        known.add(ember.id)
        return true
      })
      embers.value = [...embers.value, ...add]
      nextCursor.value = typeof page.nextCursor === 'string' && page.nextCursor !== before ? page.nextCursor : null
    } catch {
      olderError.value = true
      return
    } finally { loadingOlder.value = false }
  }
  latestLimit.value = offset + EMBER_BATCH
  await nextTick()
  gallerySection.value?.querySelectorAll<HTMLButtonElement>('.ember-group-latest .tile')[offset]?.focus()
}
function show(id: string, e: MouseEvent) {
  const i = shownEmbers.value.findIndex(ember => ember.id === id)
  if (i < 0) return
  active.value = i
  viewerExpanded.value = false
  backdropPress = false
  resetViewerZoom()
  trigger.value = e.currentTarget as HTMLElement
  dialog.value?.showModal()
}
function restore() {
  viewerExpanded.value = false
  backdropPress = false
  resetViewerZoom()
  trigger.value?.focus()
}
function shift(d: number) {
  const length = shownEmbers.value.length
  if (length <= 1) return
  active.value = (active.value + d + length) % length
  resetViewerZoom()
}
async function prepare(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file || prepBusy.value) return
  input.value = ''
  if (prepared.value) URL.revokeObjectURL(prepared.value)
  prepared.value = ''
  if (file.size > maxInputBytes) {
    prepStatus.value = 'This image is over ' + maxInputMB + ' MB. Choose a smaller file.'
    return
  }
  if (!acceptsPhoto(file)) {
    prepStatus.value = 'Choose a PNG, JPEG, WebP or HEIC/HEIF photo.'
    return
  }
  prepBusy.value = true
  prepStatus.value = 'Optimising image…'
  try {
    const { blob, width, height } = await optimisePhoto(file)
    const extension = blob.type === 'image/webp' ? 'webp' : 'jpg'
    prepared.value = URL.createObjectURL(blob)
    savedName.value = (file.name.replace(/\.[^.]+$/, '') || 'ember') + '.' + extension
    prepStatus.value = 'Ready · ' + Math.ceil(blob.size / 1000) + ' KB · ' + (extension === 'webp' ? 'WebP' : 'JPEG') + ' · ' + width + ' × ' + height
  } catch (error) {
    prepStatus.value = error instanceof PhotoDimensionsError
      ? 'This photo exceeds 24 megapixels or 12,000 pixels on one side. Resize it and try again.'
      : 'This browser couldn’t optimise this photo. Try a JPEG or PNG version.'
  } finally {
    prepBusy.value = false
  }
}
onBeforeUnmount(() => { if (prepared.value) URL.revokeObjectURL(prepared.value) })
</script>

<template>
  <div class="shell">
    <a class="skip" href="#main">Skip to content</a>
    <header class="top">
      <div class="wrap bar">
        <a class="brand" href="#" aria-label="The Firelink Shrine, home"><img src="/art/crest.svg" alt="" width="34" height="34"><span>THE FIRELINK SHRINE</span></a>
        <nav aria-label="Main navigation"><a href="#bonfire">Bonfire</a><a href="#armory">Armory</a><a href="#embers">Embers</a></nav>
      </div>
    </header>
    <main id="main">
      <section class="hero" aria-labelledby="main-title">
        <div class="wrap hero-inner">
          <div class="hero-copy">
            <p class="eyebrow"><span class="spark"></span> WORLD OF WARCRAFT · FOREVER</p>
            <h1 id="main-title">The Firelink<br><em>Shrine</em></h1>
            <p class="intro">A place by the fire for our guild. The next adventure in Azeroth starts here.</p>
            <a class="button" href="#bonfire">Gather at the Bonfire <span aria-hidden="true">↓</span></a>
          </div>
          <div class="art-caption" aria-hidden="true">01 / THE SHRINE</div>
        </div>
      </section>
      <div class="wrap main-body">
        <section id="bonfire" class="bonfire">
          <p class="eyebrow"><span class="spark"></span> 01 / NEXT GUILD NIGHT</p>
          <div class="row"><div><h2>The Bonfire</h2>
            <template v-if="event"><h3>{{ event.title }}</h3><time :datetime="event.startsAt">{{ date }}</time><BonfireVenue :location="event.location" icon-only />
              <details v-if="event.description && (event.description.length > 180 || event.description.split('\n').length > 3)" :key="event.url" class="bonfire-details">
                <summary>Event description</summary>
                <p class="bonfire-summary">{{ event.description }}</p>
              </details>
              <p v-else-if="event.description" class="bonfire-summary">{{ event.description }}</p>
              <BonfireVenue :location="event.location" />
              <BonfireRoster v-if="event.source === 'raid-helper'" :classes="event.classes" :roles="event.roles" :statuses="event.statuses" :confirmed-count="event.confirmedCount" />
            </template>
            <p v-else-if="eventPending">Checking Discord for the next event…</p>
            <p v-else-if="eventError">Discord events are currently unavailable.</p>
            <p v-else>No upcoming guild events.</p>
          </div>
          <a v-if="event?.url" class="button secondary" :href="event.url" target="_blank" rel="noopener noreferrer">{{ event.source === 'raid-helper' ? 'Sign up in Discord' : 'Open in Discord' }} <span aria-hidden="true">↗</span></a>
          <span v-else-if="!live" class="pill">Sample event</span>
          </div>
          <div v-if="upcoming.length" class="bonfire-upcoming">
            <h3>Upcoming Events</h3>
            <ul>
              <li v-for="later in upcoming" :key="later.url">
                <a :href="later.url" target="_blank" rel="noopener noreferrer">
                  <div><strong>{{ later.title }}</strong>
                    <div class="upcoming-when"><time :datetime="later.startsAt">{{ formatBonfireDate(later.startsAt) }}</time><BonfireVenue :location="later.location" icon-only /></div>
                    <BonfireVenue :location="later.location" />
                    <template v-if="later.source === 'raid-helper'">
                      <BonfireRoster :classes="later.classes" :roles="later.roles" :statuses="later.statuses" :confirmed-count="later.confirmedCount" />
                      <span class="raid-signup-label">Sign up in Discord</span>
                    </template>
                  </div><span class="upcoming-arrow" aria-hidden="true">↗</span>
                </a>
              </li>
            </ul>
          </div>
        </section>
        <section id="armory" class="armory row">
          <div class="armory-copy"><img src="/art/crest.svg" alt="" width="56" height="56"><div><p class="eyebrow">02 / GUILD ROSTER</p><h2>Armory</h2><p>Find our guild and its members in Blizzard’s Forever Armory.</p></div></div>
          <a class="text-btn" :href="String(config.armoryUrl)" target="_blank" rel="noopener noreferrer">View Guild Roster <span aria-hidden="true">↗</span></a>
        </section>
        <section id="embers" ref="gallerySection" class="embers">
          <p class="eyebrow"><span class="spark"></span> 03 / GALLERY</p>
          <div class="row gallery-intro"><div><h2>Embers</h2><p>{{ live ? 'Screenshots, guild moments, and stories worth sharing around the fire.' : 'A preview of where guild screenshots will go. The images below are illustrations.' }}</p></div>
          <button type="button" class="text-btn" @click="prep?.showModal()">Optimise an Image <span aria-hidden="true">↗</span></button></div>
          <button v-if="live" type="button" class="button secondary gallery-refresh" :disabled="pending || loadingOlder" @click="refreshGallery">Refresh gallery</button>
          <p v-if="pending" role="status">Loading images…</p><p v-else-if="galleryError">Couldn’t load the gallery.</p><p v-else-if="!embers.length">No images posted yet.</p>
          <template v-else>
            <section v-for="group in galleryGroups" :key="group.key" class="ember-group" :class="'ember-group-' + group.key" :aria-labelledby="'embers-' + group.key">
              <h3 :id="'embers-' + group.key" class="ember-group-title"><span v-if="group.key === 'pinned'" class="ember-pin" aria-hidden="true">📌</span>{{ group.title }}</h3>
              <p v-if="!group.items.length" class="ember-group-empty">No unpinned images yet.</p>
              <div v-else class="grid">
                <button type="button" class="tile" v-for="(ember, i) in group.items" :key="ember.id" :aria-label="ember.caption ? 'Open image: ' + plainEmberCaption(ember.caption) : 'Open gallery image ' + (i + 1)" @click="show(ember.id, $event)">
                  <img :src="ember.src" alt="" loading="lazy"><span v-if="ember.caption" class="tile-caption"><EmberCaption :caption="ember.caption" /><small aria-hidden="true">↗</small></span>
                </button>
              </div>
              <button v-if="group.key === 'latest' && (group.items.length < latestCount || nextCursor)" class="button secondary gallery-more" type="button" :disabled="pending || loadingOlder" @click="showMore">{{ loadingOlder ? 'Loading…' : 'Load more' }}</button>
              <p v-if="group.key === 'latest' && olderError" role="status">Couldn’t load older images. Try again.</p>
            </section>
          </template>
        </section>
      </div>
    </main>
    <footer><div class="wrap row"><a class="brand" href="#"><img src="/art/crest.svg" alt="" width="28" height="28"> THE FIRELINK SHRINE</a><small>{{ live ? 'A World of Warcraft: Forever guild' : 'Private preview · sample content' }}</small></div></footer>
    <dialog ref="dialog" class="viewer" :class="{ 'viewer-expanded': viewerExpanded }" aria-label="Image viewer"
      @close="restore" @pointerdown="startViewerPointer" @pointercancel="backdropPress = false" @click="finishViewerClick"
      @keydown.left="navigateViewer($event, -1)" @keydown.right="navigateViewer($event, 1)">
      <template v-if="activeEmber">
        <div class="dialog-top viewer-toolbar">
          <span>{{ active + 1 }} / {{ shownEmbers.length }}</span>
          <div class="viewer-actions" role="group" aria-label="Image display controls">
            <button type="button" class="viewer-size" @click="toggleViewerSize">{{ viewerExpanded ? 'Exit fullscreen' : 'Fullscreen' }}</button>
            <button type="button" aria-label="Zoom out" :disabled="viewerZoom <= 1" @click="changeViewerZoom(-.5)">−</button>
            <output class="viewer-zoom" aria-label="Zoom level">{{ Math.round(viewerZoom * 100) }}%</output>
            <button type="button" aria-label="Zoom in" :disabled="viewerZoom >= 3" @click="changeViewerZoom(.5)">+</button>
            <button type="button" autofocus @click="dialog?.close()" aria-label="Close image viewer">✕</button>
          </div>
        </div>
        <div ref="viewerStage" class="viewer-stage" :class="{ 'is-zoomed': viewerZoom > 1, 'is-dragging': viewerDragging }"
          :tabindex="viewerZoom > 1 ? 0 : undefined" role="region" aria-label="Gallery image"
          @pointerdown="beginImageGesture" @pointermove="moveImageGesture" @pointerup="endImageGesture"
          @pointercancel="endImageGesture" @lostpointercapture="endImageGesture">
          <div ref="viewerImage" class="viewer-image" :style="{ width: viewerZoom * 100 + '%', height: viewerZoom * 100 + '%' }">
            <img :src="activeEmber.src" :alt="plainEmberCaption(activeEmber.caption) || 'Guild image'" draggable="false">
          </div>
        </div>
        <div class="dialog-top viewer-caption">
          <button type="button" @click="shift(-1)" :disabled="shownEmbers.length < 2" aria-label="Previous image">←</button>
          <EmberCaption v-if="activeEmber.caption" :caption="activeEmber.caption" />
          <button type="button" @click="shift(1)" :disabled="shownEmbers.length < 2" aria-label="Next image">→</button>
        </div>
      </template>
    </dialog>
    <dialog ref="prep" class="prep" aria-labelledby="prep-title">
      <div class="dialog-top"><h2 id="prep-title">Optimise an Ember</h2><button type="button" @click="prep?.close()" aria-label="Close image optimiser">✕</button></div>
      <p v-if="live">Firelink Keeper automatically optimises PNG, JPEG and WebP attachments up to 20 MB for Embers. Gallery copies are at most 2 MB; the originals stay in Discord.</p>
      <p>Need a smaller file before posting? Choose an original up to {{ maxInputMB }} MB to optimise it in your browser. Nothing is uploaded.</p>
      <label class="file-label">Choose image<input type="file" accept="image/*" :disabled="prepBusy" @change="prepare"></label>
      <p role="status">{{ prepStatus }}</p>
      <a v-if="prepared" :href="prepared" :download="savedName" class="button">Download image <span aria-hidden="true">↓</span></a>
      <p v-if="prepared">Post the downloaded image in <strong>#embers</strong>. An Ember Keeper can add it to the gallery with 🔥.</p>
    </dialog>
  </div>
</template>

<style>
:root{color-scheme:dark;--base:#121112;--panel:#1b1716;--ink:#f2e8d8;--muted:#c0b3a5;--fire:#f2b27e;--line:#3a2d27;--serif:Georgia,'Times New Roman',serif;--sans:system-ui,-apple-system,sans-serif}
*,*::before,*::after{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:1.5rem}body{margin:0;background:var(--base);color:var(--ink);font:16px/1.6 var(--sans)}a{color:inherit;text-decoration:none}button{font:inherit;color:inherit}button,a,input{touch-action:manipulation}button:focus-visible,a:focus-visible,input:focus-visible{outline:2px solid #ffc390;outline-offset:4px}p{margin:0 0 1rem;color:var(--muted)}h1,h2,h3{font-family:var(--serif);font-weight:400;margin:0}h2{font-size:clamp(2rem,4vw,3rem);line-height:1.15;margin-bottom:.6rem}h3{font-size:1.4rem;margin-bottom:.15rem}.wrap{width:min(1150px,calc(100% - 88px));margin-inline:auto}.skip{position:absolute;left:1rem;top:-8rem;z-index:10;background:#493023;padding:1rem}.skip:focus{top:1rem}.top{background:#121012;border-bottom:1px solid #342a28}.bar{height:74px;display:flex;align-items:center;justify-content:space-between;gap:18px}.brand{display:inline-flex;align-items:center;gap:12px;font:700 12px/1.35 var(--sans);letter-spacing:.14em}.bar nav{display:flex;gap:clamp(14px,4vw,38px);font-size:.875rem;color:var(--muted)}.bar nav a:hover,.text-btn:hover{color:#ffd2af}.hero{background:#1b1617;position:relative;isolation:isolate;border-bottom:1px solid var(--line);overflow:hidden}.hero:before,.hero:after{content:"";position:absolute;inset:0;z-index:-1}.hero:before{background:url('/art/shrine.svg') center 53%/cover no-repeat}.hero:after{background:linear-gradient(90deg,rgba(13,11,13,.96),rgba(17,14,16,.91) 23%,rgba(17,14,16,.52) 48%,transparent 73%),linear-gradient(0deg,#121112 0%,transparent 20%)}.hero-inner{min-height:570px;display:flex;align-items:center;position:relative;padding-block:64px 93px}.hero-copy{max-width:620px}.eyebrow{font:700 .7rem/1.5 var(--sans);letter-spacing:.2em;color:var(--fire);margin:0 0 .85rem}.spark{width:7px;height:7px;display:inline-block;background:var(--fire);transform:rotate(45deg);margin-right:9px;vertical-align:1px;box-shadow:0 0 10px #ed925e99}.hero h1{font-size:clamp(3.9rem,8vw,7.8rem);line-height:.86;letter-spacing:-.058em;margin-bottom:1.35rem}.hero h1 em{color:var(--fire);font-style:normal}.intro{font-size:1.04rem;max-width:31ch;margin-bottom:1.6rem}.button{display:inline-flex;align-items:center;gap:1.6rem;padding:.7rem 1.15rem;border:1px solid #a36945;background:#2c1d17;color:#ffd2ad;font-size:.88rem;font-weight:650;cursor:pointer}.button:hover{background:#482b1e}.secondary{background:transparent}.art-caption{position:absolute;right:0;bottom:2.2rem;color:#d4a980;letter-spacing:.18em;font-size:.65rem}.main-body{padding-bottom:72px}.bonfire{padding:1.7rem 2rem 1.8rem;background:linear-gradient(120deg,#241a17,#171516 72%);border:1px solid #5b3b2b;border-top-color:#a06642;margin-top:-30px;position:relative;box-shadow:0 15px 40px #0005}.row{display:flex;align-items:center;justify-content:space-between;gap:24px}.row p:last-child{margin-bottom:0}time{color:var(--muted);font-size:.91rem}.bonfire-summary{white-space:pre-wrap;overflow-wrap:anywhere}.bonfire-details{margin:.35rem 0;color:var(--muted)}.bonfire-details summary{cursor:pointer;color:var(--fire);font-size:.91rem}.bonfire-summary{font-size:.91rem;margin:.25rem 0 0}.pill{border:1px solid #69503f;color:#e0bb9d;font-size:.72rem;letter-spacing:.08em;text-transform:uppercase;padding:.4rem .65rem;white-space:nowrap}.armory{padding:2.1rem 0;border-bottom:1px solid var(--line)}.armory-copy{display:flex;align-items:center;gap:20px}.armory-copy .eyebrow{margin-bottom:.3rem}.armory h2{font-size:2rem;margin-bottom:.25rem}.text-btn{color:var(--fire);font-weight:650;font-size:.86rem;background:none;border:0;padding:0;cursor:pointer;white-space:nowrap}.text-btn span{margin-left:.5rem}.embers{margin-top:3rem}.gallery-intro{margin-bottom:1.5rem}.gallery-refresh{margin-bottom:1rem}.ember-group{margin-top:1.2rem}.ember-group+.ember-group{margin-top:2rem;padding-top:1.35rem;border-top:1px solid var(--line)}.ember-group-title{margin:0 0 .75rem;color:var(--ink)}.ember-pin{font-size:.77em;margin-right:.45rem}.ember-group-empty{font-size:.9rem;margin:.25rem 0 0}.ember-group-pinned .tile{border-color:#76513b}.grid{display:grid;align-items:start;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}.tile{display:block;text-align:left;background:#1f1917;border:1px solid #4a372b;padding:0;cursor:zoom-in;overflow:hidden}.tile:hover{border-color:var(--fire)}.tile img{display:block;width:100%;aspect-ratio:1.88;object-fit:cover}.tile-caption{padding:.75rem .85rem;display:flex;justify-content:space-between;gap:8px;font-size:.83rem}.ember-caption{min-width:0;overflow-wrap:anywhere}.tile small{color:var(--fire)}.gallery-more{margin-top:1rem}.bonfire-upcoming{margin-top:1.1rem;padding-top:.85rem;border-top:1px solid var(--line)}.bonfire-upcoming h3{font-size:1.25rem}.bonfire-upcoming ul{list-style:none;padding:0;margin:.15rem 0 0}.bonfire-upcoming li+li{border-top:1px solid var(--line)}.bonfire-upcoming a{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:.65rem 0}.bonfire-upcoming a:hover strong,.bonfire-upcoming .upcoming-arrow{color:var(--fire)}.bonfire-upcoming time,.bonfire-upcoming .venue{color:var(--muted);font-size:.83rem}.upcoming-when{line-height:1.45}footer{border-top:1px solid var(--line);padding:1.2rem 0;color:var(--muted)}dialog{width:min(880px,calc(100% - 32px));max-height:calc(100% - 32px);border:1px solid #72503b;background:var(--panel);color:var(--ink);padding:16px}dialog::backdrop{background:#0d0a0bf0}.dialog-top{display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:.4rem 0}.dialog-top button{background:#30221c;border:1px solid #72503b;min-height:42px;min-width:42px;cursor:pointer}.prep{width:min(550px,calc(100% - 32px));padding:20px}.prep h2{font-size:1.8rem;margin:0}.file-label{display:block;margin-bottom:1rem}.file-label input{display:block;width:100%;margin-top:.45rem}.prep p:last-child{margin:1rem 0 0}
@media(max-width:720px){.wrap{width:calc(100% - 36px)}.bar{height:auto;min-height:64px;gap:10px}.brand{font-size:9px;gap:7px;letter-spacing:.1em}.brand img{width:30px}.bar nav{font-size:.76rem;gap:11px}.hero-inner{min-height:450px;padding:48px 0 70px}.hero h1{font-size:clamp(3.2rem,12vw,5.6rem)}.hero:before{background-position:66% 52%}.hero:after{background:linear-gradient(90deg,#120f13f6,#171016a8 52%,#17101616),linear-gradient(0deg,#121112 0%,transparent 23%)}.art-caption{display:none}.bonfire{padding:1.2rem}.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.armory-copy{gap:12px}.armory-copy img{width:42px;height:42px}.armory,.gallery-intro{align-items:flex-start;flex-direction:column;gap:10px}.bonfire .row{align-items:flex-start;flex-direction:column;gap:10px}footer .row{gap:8px}footer small{font-size:.68rem}}
@media(max-width:380px){.wrap{width:calc(100% - 24px)}.bar nav{gap:8px}.grid{grid-template-columns:1fr}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}

.viewer[open]{display:flex;flex-direction:column;gap:.45rem;max-height:calc(100dvh - 24px);padding:clamp(8px,2vw,16px);overscroll-behavior:contain}
.viewer.viewer-expanded{width:calc(100% - 12px);height:calc(100dvh - 12px);max-width:none;max-height:calc(100dvh - 12px)}
.viewer .dialog-top{flex-shrink:0;gap:.5rem;padding:0}
.viewer .viewer-toolbar{flex-wrap:wrap;font-size:.875rem}
.viewer-actions{display:flex;flex-wrap:wrap;align-items:center;gap:.25rem;margin-left:auto}
.viewer-actions .viewer-size{padding-inline:.6rem;white-space:nowrap}
.viewer-zoom{min-width:3ch;text-align:center;font-variant-numeric:tabular-nums;color:var(--muted)}
.viewer button:disabled{opacity:.45;cursor:default}
.viewer-stage{width:100%;height:62vh;height:62dvh;min-height:0;overflow:auto;overscroll-behavior:contain;touch-action:none;background:#0d0c0c}
.viewer-expanded .viewer-stage{flex:1}
.viewer-stage:focus-visible{outline:2px solid var(--fire);outline-offset:-2px}
.viewer-image img{display:block;width:100%;height:100%;object-fit:contain;user-select:none;cursor:zoom-in}
.viewer-stage.is-zoomed .viewer-image img{cursor:grab}
.viewer-stage.is-dragging,.viewer-stage.is-dragging .viewer-image img{cursor:grabbing}
.viewer-caption .ember-caption{max-height:20dvh;overflow:auto;text-align:center}
.raid-signup-label{display:inline-block;margin-top:.35rem;color:var(--fire);font-size:.875rem}
</style>
