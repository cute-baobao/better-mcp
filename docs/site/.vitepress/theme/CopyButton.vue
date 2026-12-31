<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useData } from 'vitepress'

const props = defineProps<{ label: string; text: string | (() => Promise<string>); showLabel?: boolean }>()
const { lang } = useData()
const status = ref<'idle' | 'copied' | 'failed'>('idle')
const title = computed(() => {
  const zh = lang.value.startsWith('zh')
  if (status.value === 'copied') return zh ? '已复制' : 'Copied'
  if (status.value === 'failed') return zh ? '复制失败，请手动复制' : 'Copy failed. Select the text instead.'
  return props.label
})

let timer: ReturnType<typeof setTimeout>
onBeforeUnmount(() => clearTimeout(timer))
async function copy() {
  clearTimeout(timer)
  try {
    if (typeof props.text === 'string') {
      await navigator.clipboard.writeText(props.text)
    } else if (window.ClipboardItem && navigator.clipboard.write) {
      // Keep the clipboard request within the click even if the Markdown is still loading.
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/plain': props.text().then((text) => new Blob([text], { type: 'text/plain' })),
        }),
      ])
    } else {
      await navigator.clipboard.writeText(await props.text())
    }
    status.value = 'copied'
  } catch {
    status.value = 'failed'
  }
  timer = setTimeout(() => {
    status.value = 'idle'
  }, 1900)
}
</script>

<template>
  <button
    type="button"
    class="copy-action"
    :class="{ labelled: showLabel }"
    :aria-label="title"
    :title="title"
    @click="copy"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path v-if="status === 'copied'" d="m4 12 5 5L20 6" />
      <path v-else-if="status === 'failed'" d="M6 6l12 12M18 6 6 18" />
      <g v-else>
        <rect x="8" y="8" width="13" height="13" rx="2" />
        <path d="M15 4v0a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v9a1 1 0 0 0 1 1h0" />
      </g>
    </svg>
    <span aria-live="polite" :class="{ 'visually-hidden': !showLabel }">{{ title }}</span>
  </button>
</template>

<style scoped>
.copy-action {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-width: 36px;
  height: 36px;
  border-radius: 5px;
  color: var(--vp-c-text-2);
  font: 500 13px/1.5 var(--vp-font-family-base);
}
.copy-action:hover {
  background: var(--vp-c-default-soft);
  color: var(--vp-c-text-1);
}
.copy-action.labelled {
  border: 1px solid var(--vp-c-divider);
  padding: 0 10px;
  height: 32px;
}
svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.visually-hidden {
  position: absolute;
  clip-path: inset(50%);
  width: 1px;
  height: 1px;
  overflow: hidden;
}
</style>
