<script setup lang="ts">
import { computed } from 'vue'
import type { AgentMissionProgress } from '@shared/agentMissionProgress'
import { t } from '../i18n'

const props = defineProps<{ progress: AgentMissionProgress }>()
const percent = computed(() => props.progress.completed / props.progress.total * 100)
const description = computed(() => {
  const p = props.progress
  const status = t(p.status === 'completed' ? 'Missão concluída' : p.status === 'paused' ? 'Missão pausada' : 'Missão em andamento')
  return `${p.label}: ${p.completed}/${p.total}${p.unit ? ` ${p.unit}` : ''} · ${Math.floor(percent.value)}% · ${status}`
})
</script>

<template>
  <span v-if="progress.total >= 3" class="mission-progress" :class="progress.status" role="progressbar" tabindex="0"
    :title="description" :aria-label="progress.label" :aria-valuenow="progress.completed"
    :aria-valuemin="0" :aria-valuemax="progress.total" :aria-valuetext="description">
    <span class="mission-count" aria-hidden="true">{{ progress.completed }}/{{ progress.total }}</span>
    <span class="mission-track" aria-hidden="true"><span class="mission-fill" :style="{ width: `${percent}%` }" /></span>
  </span>
</template>

<style scoped>
.mission-progress { display: inline-flex; flex: none; flex-direction: column; gap: 4px; min-width: 76px; color: var(--muted); vertical-align: middle; }
.mission-count { font-size: 10px; line-height: 1; font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
.mission-track { display: block; height: 3px; border-radius: 2px; overflow: hidden; background: var(--border); }
.mission-fill { display: block; height: 100%; background: var(--accent); transition: width 180ms ease; }
.mission-progress.completed .mission-fill { background: var(--add); }
.mission-progress.paused .mission-fill { background: var(--muted); }
.mission-progress:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; border-radius: 2px; }
@media (prefers-reduced-motion: reduce) { .mission-fill { transition: none; } }
</style>
