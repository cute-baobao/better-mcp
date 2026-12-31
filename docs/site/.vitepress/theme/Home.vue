<script setup lang="ts">
import { computed, ref } from 'vue'
import { useData, withBase } from 'vitepress'
import CopyButton from './CopyButton.vue'

const { lang } = useData()
const zh = computed(() => lang.value.startsWith('zh'))
const t = (en: string, cn: string) => zh.value ? cn : en
const href = (slug: string) => withBase((zh.value ? '/zh/' : '/') + slug + '.html')
const selected = ref(0)
const modes = computed(() => [
  { name: 'HTTP', code: 'await mcp.listen(3000)\nconsole.log(mcp.url)', result: 'http://127.0.0.1:3000/mcp' },
  { name: 'stdio', code: 'await mcp.stdio()', result: t('Run node server.ts from your MCP client', '让 MCP 客户端运行 node server.ts') },
  { name: t('Local', '本地'), code: "console.log(await mcp.call('ping'))\nawait mcp.close()", result: 'pong' },
])
const example = computed(() => modes.value[selected.value]!)
const install = 'npm install @redbao/better-mcp'
const source = ref<HTMLElement>()
const readSource = async () => source.value!.textContent!
const paths = computed(() => [
  {
    slug: 'api', hash: '#definetool',
    title: t('Type your tools', '为工具定义参数'),
    detail: t('Describe inputs with Zod and let TypeScript infer the types in your handler.', '用 Zod 描述入参，TypeScript 自动推导处理函数的参数类型。'),
    icon: 'M8 4H6a1 1 0 0 0-1 1v5l-2 2 2 2v5a1 1 0 0 0 1 1h2M16 4h2a1 1 0 0 1 1 1v5l2 2-2 2v5a1 1 0 0 1-1 1h-2M9 12h.05M12 12h.05M15 12h.05',
  },
  {
    slug: 'guide', hash: t('#framework-adapters', '#框架适配器'),
    title: t('Connect an app', '接入现有应用'),
    detail: t('Use a Fetch handler or an adapter for Next.js, Hono, Express and more.', '把 mcp.fetch 挂到 HTTP 路由，或选用 Hono、Express、Next.js 等框架的适配器。'),
    icon: 'M3 4h6v6H3zM15 14h6v6h-6zM6 10v4a3 3 0 0 0 3 3h6M15 7h6m-3-3v6',
  },
  {
    slug: 'comparison', hash: '',
    title: t('Compare MCP servers', '比较服务性能'),
    detail: t('See how 12 implementations handle tool calls, progress tokens and large results.', '按场景比较 12 个实现的吞吐量、延迟和内存，查看每一轮实测数据。'),
    icon: 'M3 20h18M6 16v-4m6 4V4m6 12V8',
  },
])
</script>

<template>
  <main class="landing">
    <div class="hero">
      <section class="intro">
        <div class="eyeline">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m2 7 5 5-5 5m8-5h12"/></svg>
          Model Context Protocol
        </div>
        <h1 v-if="zh">几行 TypeScript，<br>搭起 MCP 服务。</h1>
        <h1 v-else>An MCP server<br>in a few lines.</h1>
        <p>{{ t('Turn a TypeScript function into an MCP tool. Serve it over HTTP, connect it over stdio, or call it directly in a test.', '把函数写成 MCP 工具，客户端就能通过 HTTP 或 stdio 调用它。写测试时，直接调用同一个函数。') }}</p>
        <div class="actions">
          <a class="primary" :href="href('getting-started')">
            {{ t('Get started', '快速开始') }}
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>
          </a>
          <a class="secondary" :href="href('api')">{{ t('API reference', 'API 参考') }}</a>
        </div>
        <div class="install">
          <span aria-hidden="true">$</span>
          <code>{{ install }}</code>
          <CopyButton :label="t('Copy command', '复制安装命令')" :text="install" />
        </div>
      </section>
      <section class="demo" :aria-label="t('TypeScript example', 'TypeScript 示例')">
        <div class="editor">
          <div class="editor-header">
            <span class="filename"><b>TS</b> server.ts</span>
            <div class="modes" role="group" :aria-label="t('Run the tool with', '运行方式')">
              <button v-for="(mode, i) in modes" :key="mode.name" type="button" :aria-pressed="selected === i" @click="selected = i">{{ mode.name }}</button>
            </div>
            <CopyButton :label="t('Copy server.ts', '复制 server.ts')" :text="readSource" />
          </div>
          <pre tabindex="0" dir="ltr"><code ref="source"><i>import</i> { defineMcp } <i>from</i> <span class="module"><s>'@redbao/better-mcp'</s></span>

<i>const</i> mcp = <b>defineMcp</b>({
  name: <s>'hello'</s>,
  tools: { <b>ping</b>: () <i>=&gt;</i> <s>'pong'</s> },
})

<span class="entry" aria-live="polite">{{ example.code }}</span></code></pre>
          <div class="result">
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m5 6 6 6-6 6m9 0h6"/></svg>
            <code>{{ example.result }}</code>
          </div>
        </div>
      </section>
    </div>
    <nav class="paths" :aria-label="t('Documentation paths', '文档入口')">
      <a v-for="path in paths" :key="path.slug" :href="href(path.slug) + path.hash">
        <svg aria-hidden="true" viewBox="0 0 24 24"><path :d="path.icon"/></svg>
        <strong>{{ path.title }} <span aria-hidden="true">→</span></strong>
        <p>{{ path.detail }}</p>
      </a>
    </nav>
  </main>
</template>

<style scoped>
.landing {
  --gutter: clamp(28px, 4vw, 64px);
  max-width: 1248px;
  margin-inline: auto;
  border-inline: 1px solid var(--vp-c-divider);
}
.hero {
  display: grid;
  grid-template-columns: .93fr 1.07fr;
  align-items: center;
  gap: clamp(24px, 3vw, 52px);
  padding: clamp(60px, 6.6vw, 100px) var(--gutter);
}
.intro, .demo { min-width: 0; }
svg {
  stroke: currentColor;
  fill: none;
  stroke-width: 1.65;
  stroke-linecap: round;
  stroke-linejoin: round;
  width: 18px;
  height: 18px;
}
.eyeline {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 24px;
  font: 500 12px/1.5 var(--vp-font-family-mono);
  letter-spacing: .06em;
  color: var(--vp-c-text-2);
  text-transform: uppercase;
}
.eyeline svg { width: 23px; height: 23px; }
h1 { font-size: clamp(48px, 5.15vw, 74px); font-weight: 640; line-height: 1.06; letter-spacing: -.046em; }
h1:lang(zh) { font-size: clamp(40px, 4.1vw, 60px); font-weight: 650; letter-spacing: -.032em; line-height: 1.24; }
.intro p {
  font-size: clamp(17px, 1.35vw, 19px);
  line-height: 1.65;
  color: var(--vp-c-text-2);
  max-width: 445px;
  margin: 24px 0 30px;
  text-wrap: pretty;
}
.actions, .install, .actions a, .editor-header, .filename, .modes, .result { display: flex; align-items: center; }
.actions { gap: 12px; flex-wrap: wrap; }
.actions a {
  font-size: 15px;
  font-weight: 550;
  gap: 18px;
  padding: 0 20px;
  min-height: 46px;
  border-radius: 6px;
  transition: background .15s;
}
.primary { color: var(--vp-c-bg); background: var(--vp-c-text-1); }
.primary:hover { background: var(--vp-c-brand-2); }
.secondary { border: 1px solid var(--vp-c-border); }
.secondary:hover { background: var(--vp-c-bg-soft); }
.install {
  gap: 10px;
  margin-top: 18px;
  color: var(--vp-c-text-2);
  font: 13px/1.6 var(--vp-font-family-mono);
}
.install code { overflow-wrap: anywhere; }
.demo { position: relative; isolation: isolate; padding: 24px 12px; }
.demo::before {
  content: '';
  position: absolute;
  inset: -44px -26px;
  z-index: -1;
  background: radial-gradient(var(--grid-dot) .9px, transparent 1.1px) center / 13px 13px;
  mask-image: radial-gradient(ellipse 70% 69%, #000 42%, transparent 100%);
}
.editor {
  background: var(--vp-c-bg);
  border-radius: 9px;
  border: 1px solid var(--vp-c-border);
  box-shadow: 0 18px 36px -23px #0003, 0 2px 4px #00000006;
  color: var(--vp-c-text-1);
  overflow: hidden;
}
.editor-header {
  padding: 0 10px 0 22px;
  border-bottom: 1px solid var(--vp-c-divider);
  gap: 14px;
}
.filename { gap: 9px; font: 13px/1.5 var(--vp-font-family-mono); margin-right: auto; }
.filename b { color: var(--syntax-fn); font: 700 12px var(--vp-font-family-base); }
.modes { gap: 3px; }
.modes button {
  position: relative;
  padding: 0 10px;
  height: 53px;
  color: var(--vp-c-text-2);
  font-size: 13px;
  font-weight: 500;
}
.modes button[aria-pressed=true], .modes button:hover { color: var(--vp-c-text-1); }
.modes button[aria-pressed=true]::after { content: ''; position: absolute; bottom: -1px; inset-inline: 6px; height: 2px; background: currentColor; }
pre {
  overflow: auto;
  padding: 24px clamp(14px, 2vw, 28px);
  font: clamp(12px, 1.12vw, 14px)/1.82 var(--vp-font-family-mono);
  tab-size: 2;
}
pre i { color: var(--syntax-keyword); font-style: normal; }
pre s { color: var(--syntax-string); text-decoration: none; }
pre b { color: var(--syntax-fn); font-weight: 500; }
.entry { display: inline-block; min-height: 2lh; vertical-align: top; }
.result {
  background: var(--vp-c-bg-soft);
  border-top: 1px solid var(--vp-c-divider);
  padding: 15px clamp(14px, 2vw, 28px);
  gap: 12px;
  font: 13px/1.65 var(--vp-font-family-mono);
  color: var(--vp-c-text-2);
}
.result svg { flex: none; }
.paths { position: relative; border-top: 1px solid var(--vp-c-divider); display: grid; grid-template-columns: repeat(3,1fr); }
.paths::before,.paths::after {
  content: '';
  position: absolute;
  top: -6.5px;
  left: -6.5px;
  width: 13px;
  height: 13px;
  background: linear-gradient(currentColor 0 0) center/100% 1px no-repeat, linear-gradient(currentColor 0 0) center/1px 100% no-repeat;
  opacity: .5;
}
.paths::after { left: auto; right: -6.5px; }
.paths a { display: flex; flex-direction: column; gap: 9px; padding: 38px var(--gutter) 50px; transition: background .15s; }
.paths a + a { border-left: 1px solid var(--vp-c-divider); }
.paths a:hover { background: var(--vp-c-bg-soft); }
.paths svg { width: 24px; height: 24px; margin-bottom: 10px; }
.paths strong { font-size: 17px; font-weight: 600; display: flex; align-items: center; gap: 12px; }
.paths span { font-size: 20px; font-weight: 400; color: var(--vp-c-text-3); transition: transform .15s; }
.paths a:hover span { transform: translateX(4px); color: var(--vp-c-text-1); }
.paths p { color: var(--vp-c-text-2); font-size: 15px; line-height: 1.65; }
@media (max-width: 1260px) {
  .landing { border-inline: 0; }
  .paths::before, .paths::after { display: none; }
}
@media (max-width: 960px) {
  .landing { max-width: 720px; }
  .hero { grid-template-columns: 100%; gap: 36px; padding-block: 56px; }
  .intro p { max-width: 545px; }
  .demo { padding: 0; }
  .demo::before { inset: -22px; }
  .paths { grid-template-columns: 1fr; padding-bottom: 20px; }
  .paths a { display: grid; grid-template-columns: 32px 1fr; gap: 6px 10px; padding: 26px var(--gutter); }
  .paths a + a { border-left: 0; border-top: 1px solid var(--vp-c-divider); }
  .paths p { grid-column: 2; }
}
@media (max-width: 560px) {
  .landing { --gutter: 20px; }
  .hero { gap: 24px; padding-block: 38px; }
  .eyeline { margin-bottom: 14px; font-size: 11px; }
  h1 { font-size: clamp(37px, 11.4vw, 54px); }
  h1:lang(zh) { font-size: clamp(32px, 9.3vw, 46px); }
  .intro p { font-size: 16px; margin: 18px 0 22px; }
  .install { margin-top: 12px; font-size: 12px; gap: 6px; }
  .actions a { padding: 0 15px; gap: 12px; }
  .demo::before { inset: -16px; }
  .editor-header { gap: 6px; padding: 0 6px 0 14px; }
  .filename { font-size: 12px; gap: 6px; }
  .modes button { padding: 0 7px; height: 46px; }
  pre { padding: 18px 14px; font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.66; }
  .result { font-size: 12px; padding: 12px 14px; }
}
@media (max-width: 470px) {
  .module { display: inline-block; padding-left: 2ch; }
}
@media (max-width: 355px) {
  .landing { --gutter: 16px; }
  .filename b { display: none; }
  .editor-header { gap: 2px; }
  .modes button { padding: 0 5px; }
}
</style>
