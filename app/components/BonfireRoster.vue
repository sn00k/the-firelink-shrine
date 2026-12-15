<script setup lang="ts">
import { computed } from 'vue'
import { raidClassColor, raidIconSrc, raidRoleNames, raidStatusNames } from '../utils/bonfire-roster.ts'

type Count = { name: string; count: number; iconId?: string }
type RaidClass = Count & { specs?: Count[] }
const props = defineProps<{ classes?: RaidClass[]; roles?: Count[]; statuses?: Count[]; confirmedCount?: number }>()
const confirmed = computed(() => props.confirmedCount ?? props.classes?.reduce((total, entry) => total + entry.count, 0))
const orderedRoles = computed(() => raidRoleNames.flatMap(name => {
  const role = props.roles?.find(entry => entry.name === name)
  return role ? [role] : []
}))
const orderedStatuses = computed(() => raidStatusNames.flatMap(name => {
  const status = props.statuses?.find(entry => entry.name === name && entry.count > 0)
  return status ? [status] : []
}))
const hideBroken = (event: Event) => { if (event.currentTarget instanceof HTMLImageElement) event.currentTarget.hidden = true }
</script>

<template>
  <div class="raid-roster" role="group" aria-label="Raid roster">
    <p v-if="confirmed !== undefined" class="confirmed">{{ confirmed }} confirmed</p>
    <p v-else class="unavailable">Class counts unavailable</p>
    <div v-if="orderedRoles.length" class="roles" role="list" aria-label="Roles">
      <span v-for="role in orderedRoles" :key="role.name" class="role" role="listitem">
        <img v-if="raidIconSrc(role.iconId)" :key="role.iconId" :src="raidIconSrc(role.iconId)" alt="" width="17" height="17" loading="lazy" referrerpolicy="no-referrer" @error="hideBroken">
        {{ role.name }} <b>{{ role.count }}</b>
      </span>
    </div>
    <div v-if="classes?.length" class="classes" role="list" aria-label="Classes">
      <div v-for="entry in classes" :key="entry.name" class="class-row" role="listitem">
        <div class="class-name" :style="{ color: raidClassColor(entry.name) }">
          <img v-if="raidIconSrc(entry.iconId)" :key="entry.iconId" :src="raidIconSrc(entry.iconId)" alt="" width="18" height="18" loading="lazy" referrerpolicy="no-referrer" @error="hideBroken">
          <b>{{ entry.name }} ({{ entry.count }})</b>
        </div>
        <div v-if="entry.specs?.length" class="specs">
          <span v-for="spec in entry.specs" :key="spec.name" class="spec">
            <img v-if="raidIconSrc(spec.iconId)" :key="spec.iconId" :src="raidIconSrc(spec.iconId)" alt="" width="16" height="16" loading="lazy" referrerpolicy="no-referrer" @error="hideBroken">
            {{ spec.name }} ×{{ spec.count }}
          </span>
        </div>
      </div>
    </div>
    <div v-if="orderedStatuses.length" class="statuses" role="list" aria-label="Other responses">
      <span v-for="status in orderedStatuses" :key="status.name" class="status" role="listitem">
        <img v-if="raidIconSrc(status.iconId)" :key="status.iconId" :src="raidIconSrc(status.iconId)" alt="" width="16" height="16" loading="lazy" referrerpolicy="no-referrer" @error="hideBroken">
        {{ status.name }} <b>{{ status.count }}</b>
      </span>
    </div>
  </div>
</template>

<style scoped>
.raid-roster{display:grid;gap:.45rem;color:var(--muted);font-size:.875rem;line-height:1.45;margin:.65rem 0 0;min-width:0}
.raid-roster p{margin:0;font:inherit}
.raid-roster .confirmed{color:var(--ink,#f1eadb);font-weight:700}
.roles,.specs{display:flex;flex-wrap:wrap;gap:.24rem .75rem;min-width:0}
.role,.spec,.class-name{display:inline-flex;align-items:center;gap:.32rem;overflow-wrap:anywhere;min-width:0}
.roles{column-gap:0}
.role:not(:last-child)::after{content:"";width:.2rem;height:.2rem;background:currentColor;border-radius:50%;margin:0 .55rem;opacity:.65}
.classes{display:grid;gap:.32rem}
.class-row{display:grid;gap:.12rem}
.specs{padding-inline-start:.6rem}
.statuses{display:flex;flex-wrap:wrap;gap:.22rem .75rem;margin-top:.12rem;padding-top:.32rem;border-top:1px solid var(--line);font-size:.83rem}
.status{display:inline-flex;align-items:center;gap:.32rem}
img{border-radius:3px;object-fit:contain;flex:none}
img[hidden]{display:none}
</style>
