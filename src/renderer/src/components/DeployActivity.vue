<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { buildDeploySteps, formatDuration } from '@shared/deploy'
import type { DeployOverviewEntry } from '@shared/deploy'

const props = defineProps<{ deploy: DeployOverviewEntry; dropdown?: boolean; open?: boolean }>()
const emit = defineEmits<{ click: [] }>()

const now = ref(Date.now())
let clock: ReturnType<typeof setInterval> | undefined
onMounted(() => { clock = setInterval(() => (now.value = Date.now()), 1000) })
onUnmounted(() => { if (clock) clearInterval(clock) })

const activity = computed(() => {
  const { root, manifest, snapshot } = props.deploy
  const operation = snapshot.operation
  if (!operation) return null
  const release = snapshot.current?.tag === operation.release_tag ? snapshot.current : snapshot.releases.find((r) => r.tag === operation.release_tag) ?? null
  const steps = buildDeploySteps(manifest, release)
  const stage = steps.find((step) => step.status === 'running')
  const progress = stage ? `Etapa ${stage.index} de ${steps.length} · ${stage.title}` : 'Em execução'
  const started = Date.parse(operation.started_at || release?.created_at || '')
  const elapsed = Number.isFinite(started) ? formatDuration(now.value - started) : ''
  const project = root.split(/[/\\]/).filter(Boolean).pop() ?? root
  const name = props.dropdown ? manifest.name : `Deploy ${project}`
  return { project, progress, elapsed, name, counter: stage ? `${stage.index}/${steps.length}` : '' }
})
</script>

<template>
  <button
    v-if="activity"
    type="button"
    class="activity"
    :class="{ on: open }"
    :aria-expanded="dropdown ? !!open : undefined"
    :title="$t('Deploy {value1} · {value2}{value3} — {value4}', { value1: (activity.project), value2: (activity.progress), value3: (activity.elapsed ? ` · ${activity.elapsed}` : ''), value4: (dropdown ? (open ? 'Fechar menu de deploy' : 'Abrir menu de deploy') : 'Abrir deploys') })"
    @click="emit('click')"
  >
    <span class="spinner" aria-hidden="true" />
    <strong class="name">{{ activity.name }}</strong>
    <strong class="counter">{{ activity.counter || $t('em execução') }}</strong>
  </button>
</template>

<style scoped>
.activity { display: flex; align-items: center; gap: 5px; flex: none; min-width: 0; max-width: 100%; height: 24px; padding: 0 8px; border: 1px solid transparent; border-radius: 6px; background: var(--accent-soft); font-size: 11px; color: color-mix(in srgb, var(--accent) 65%, var(--text)); white-space: nowrap; -webkit-app-region: no-drag; }
.activity:hover, .activity.on { background: color-mix(in srgb, var(--accent) 18%, var(--panel)); }
.activity .spinner { width: 10px; height: 10px; border-width: 1.5px; }
.name { min-width: 0; max-width: 140px; overflow: hidden; text-overflow: ellipsis; }
.counter { flex: none; }
@media (prefers-reduced-motion: reduce) { .activity .spinner { animation: none; } }
@media (max-width: 900px) { .name { max-width: 100px; } }
</style>
