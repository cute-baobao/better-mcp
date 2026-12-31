<script setup lang="ts">
import { computed } from 'vue'
import { useData, withBase } from 'vitepress'
import CopyButton from './CopyButton.vue'

const { page, lang, theme } = useData()
const zh = computed(() => lang.value.startsWith('zh'))
const file = computed(() => withBase('/markdown/' + page.value.relativePath))
const section = computed(() => {
  const slug = '/' + page.value.relativePath.slice(0, -3)
  return theme.value.sidebar.find((group: { items: { link: string }[] }) =>
    group.items.some((item) => item.link === slug),
  )?.text
})
async function markdown() {
  const res = await fetch(file.value)
  if (!res.ok) throw new Error(String(res.status))
  return res.text()
}
</script>

<template>
  <div class="doc-tools">
    <span class="section">{{ section }}</span>
    <CopyButton :key="file" :text="markdown" :label="zh ? '复制 Markdown' : 'Copy Markdown'" show-label />
    <a
      :href="file"
      download
      :aria-label="zh ? '下载 Markdown' : 'Download Markdown'"
      :title="zh ? '下载 Markdown' : 'Download Markdown'"
    >
      <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" /></svg>
    </a>
  </div>
</template>

<style scoped>
.doc-tools {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: -4px 0 18px;
}
.section {
  color: var(--vp-c-text-2);
  font-size: 13px;
  font-weight: 500;
  margin-right: auto;
}
a {
  border: 1px solid var(--vp-c-divider);
  border-radius: 5px;
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  color: var(--vp-c-text-2);
}
a:hover {
  background: var(--vp-c-default-soft);
  color: var(--vp-c-text-1);
}
svg {
  width: 17px;
  height: 17px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
