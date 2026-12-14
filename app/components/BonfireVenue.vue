<script setup lang="ts">
import { bonfireVenue } from '../utils/bonfire-venue.ts'
const props = defineProps<{ location?: string; iconOnly?: boolean }>()
const venue = computed(() => bonfireVenue(props.location))
</script>

<template>
  <span v-if="iconOnly ? venue.voice && !venue.name : !!venue.name"
    class="venue" :class="{ 'venue-inline': iconOnly }">
    <svg v-if="venue.voice" class="venue-icon venue-speaker" role="img" aria-label="Discord voice"
      viewBox="0 0 24 24" fill="none" focusable="false">
      <path d="M3.3 7.7h4.2l5.2-4.1a1 1 0 0 1 1.6.8v15.2a1 1 0 0 1-1.6.8l-5.2-4.1H3.3A1.8 1.8 0 0 1 1.5 14.5v-5a1.8 1.8 0 0 1 1.8-1.8Z" fill="currentColor"/>
      <path d="M16.8 8.5a4.8 4.8 0 0 1 0 7m2.8-9.7a8.5 8.5 0 0 1 0 12.4" stroke="currentColor" stroke-width="2.15" stroke-linecap="round"/>
    </svg>
    <svg v-else class="venue-icon venue-place" aria-hidden="true" focusable="false"
      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.15" stroke-linecap="round">
      <circle cx="12" cy="12" r="6.3"/>
      <path d="M12 2.4v19.2M2.4 12h19.2"/>
    </svg>
    <span v-if="venue.name" class="venue-name">{{ venue.name }}</span>
  </span>
</template>

<style scoped>
.venue { display:flex; align-items:flex-start; gap:.4em; margin:.23rem 0 0; color:var(--muted); font-size:.91rem; line-height:1.45; }
.venue-inline { display:inline-flex; align-items:center; vertical-align:middle; margin:0 0 0 .58em; }
.venue-icon { display:block; flex:none; color:var(--fire); }
.venue-place { width:1.08em; height:1.08em; margin-top:.185em; }
.venue-speaker { width:1.18em; height:1.18em; margin-top:.135em; }
.venue-inline .venue-speaker { width:1.25rem; height:1.25rem; margin:0; }
.venue-name { min-width:0; color:var(--muted); overflow-wrap:anywhere; }
</style>
