<script setup lang="ts">
import { computed, ref } from 'vue'
import { useData, withBase } from 'vitepress'
import { repo } from '../pages.ts'
import study from '../../generated/summary.json'

interface Sample {
  rps: number
  p50: number
  p95: number
  p99: number
  peakRss: number
  serverUs: number
  iqr: number[]
}
type Metric = Exclude<keyof Sample, 'iqr'>
interface Group {
  calls: number
  rounds: number
  concurrency: number
  warmup: number
  tools: number
  byTarget: Record<string, Sample>
}
interface Choice {
  id: string
  title: string
  note: string
  group: Group
}

const { lang } = useData()
const t = (en: string, zh: string) => (lang.value.startsWith('zh') ? zh : en)
const scenario = ref('plain')
const metric = ref<Metric>('rps')
const throughput = computed(() => metric.value === 'rps')
const metrics = computed<Record<Metric, string>>(() => ({
  rps: t('Throughput · calls/s', '吞吐量 · 次/秒'),
  p50: t('P50 latency · ms', 'P50 延迟 · ms'),
  p95: t('P95 latency · ms', 'P95 延迟 · ms'),
  p99: t('P99 latency · ms', 'P99 延迟 · ms'),
  peakRss: t('Peak server RSS · MiB', '服务端峰值 RSS · MiB'),
  serverUs: t('Server CPU · µs/call', '服务端 CPU · 微秒/次'),
}))

const labels: Record<string, string> = {
  better: 'better-mcp',
  sdk2: 'MCP SDK v2',
  sdk1: 'MCP SDK v1',
  fast: 'FastMCP TS',
  use: 'mcp-use',
  hono: 'Hono MCP',
  vercel: 'Vercel mcp-handler',
  mastra: 'Mastra MCP',
  lovable: 'Lovable MCP JS',
  tanstack: 'TanStack AI MCP',
  tmcp: 'tmcp',
  prefect: 'Prefect FastMCP TS',
  'better-node-sdk': 'better-mcp · SDK Node',
  'better-web': 'better-mcp · Web',
  'better-hono': 'better-mcp · Hono',
  'better-drain': 'better-mcp · drain',
  'better-read': 'better-mcp · read',
  'sdk2-better': 'SDK v2 · better-mcp',
  'sdk2-web': 'SDK v2 · Web',
  'use-node-sdk': 'mcp-use · SDK Node',
  'lovable-route': 'Lovable · TanStack',
}
function name(id: string) {
  if (id === 'sdk2-low') return t('SDK v2 · low-level', 'SDK v2 · 底层接口')
  const split = /^(better|sdk2)-([12])$/.exec(id)
  if (!split) return labels[id] ?? id
  return labels[split[1]!] + ' · ' + t(split[2] === '1' ? '1 client' : '2 clients', split[2] + ' 个客户端')
}

const groups = computed(() => {
  const workloads: Record<string, [string, string]> = {
    plain: [
      t('Small SSE response', '小结果 SSE'),
      t(
        'Calls read0 with empty arguments and reads the full SSE response.',
        '调用无参数工具 read0，读取完整 SSE 响应。',
      ),
    ],
    auth: [
      t('Synthetic Bearer check', '模拟 Bearer 校验'),
      t(
        'A fixed token is checked locally. better-mcp and FastMCP TS use built-in hooks, the others use a request guard.',
        '本地校验固定令牌。better-mcp 和 FastMCP TS 使用内置钩子，其余入口在处理请求前校验。',
      ),
    ],
    sdk: [
      t('Progress token', '进度标识'),
      t(
        'Requests include a progress token. The tool sends no progress notifications.',
        '请求携带进度标识，工具未发送进度通知。',
      ),
    ],
    modern: [
      t('Modern MCP', '新版 MCP'),
      t(
        'Protocol 2026-07-28. tmcp returns SSE, other entries return JSON.',
        '协议版本为 2026-07-28。tmcp 返回 SSE，其他入口返回 JSON。',
      ),
    ],
    typed: [
      t('Integer argument', '整数参数'),
      t(
        'The tool accepts one integer. The client checks the returned value on each call.',
        '工具接收一个整数，客户端逐次核对返回值。',
      ),
    ],
    delay: [
      t('5 ms tool delay', '工具等待 5 ms'),
      t(
        'The integer tool waits on a 5 ms timer. Scheduling time can vary.',
        '整数工具设置 5 ms 的定时等待，实际耗时受调度影响。',
      ),
    ],
    large: [
      t('16 KiB padding', '16 KiB 填充'),
      t(
        'Both text and structured content include the same 16 KiB of padding.',
        '文本和结构化结果各包含同一段 16 KiB 的填充内容。',
      ),
    ],
  }
  const variants = (source: Record<string, Group>, prefix = '', heading = '', detail = ''): Choice[] =>
    Object.entries(source).map(([id, group]) => {
      const [title, note] = workloads[id]!
      const protocol =
        id === 'modern' && !group.byTarget.tmcp
          ? t('Protocol 2026-07-28 with JSON responses.', '协议版本为 2026-07-28，入口均返回 JSON。')
          : note
      return {
        id: prefix + id,
        title: heading + title,
        group,
        note: [detail, protocol].filter(Boolean).join(' '),
      }
    })
  const { controls } = study
  const bridge = t(
    'The drain and read variants isolate response writing and request conversion. Both are experimental.',
    'drain 和 read 分别测试响应写入和请求转换，两者均为实验实现。',
  )
  const scale = t(
    'Only read0 is called. This varies the registered tool count and excludes discovery time.',
    '只调用 read0，改变注册工具数量，计时不含工具发现。',
  )
  const comparisons: Choice[] = [
    ...variants(
      controls.shared,
      'shared-',
      t('Adapter · ', '适配器 · '),
      t(
        'better-mcp and mcp-use keep their default adapters. The SDK Node variant and remaining entries use the SDK adapter.',
        'better-mcp 和 mcp-use 保留默认适配器。标有 SDK Node 的版本及其他入口共用官方适配器。',
      ),
    ),
    ...variants(
      controls.low,
      'low-',
      t('Low-level SDK · ', '底层 SDK · '),
      t(
        'The low-level SDK uses a shared tool registry. The high-level SDK registers tools per request.',
        '底层 SDK 共用工具注册表，高层 SDK 在每次请求时注册工具。',
      ),
    ),
    {
      id: 'bridge',
      title: t('Node adapters · SSE', 'Node 适配器 · SSE'),
      group: controls.bridge,
      note: bridge,
    },
    {
      id: 'bridgeSdk',
      title: t('Node adapters · progress token', 'Node 适配器 · 进度标识'),
      group: controls.bridgeSdk,
      note: bridge + ' ' + workloads.sdk![1],
    },
    { id: 'single', title: t('One registered tool', '注册 1 个工具'), group: controls.single, note: scale },
    {
      id: 'hundred',
      title: t('100 registered tools', '注册 100 个工具'),
      group: controls.hundred,
      note: scale,
    },
    {
      id: 'split',
      title: t('One or two clients', '单进程与双进程客户端'),
      group: controls.split,
      note: t(
        'The same total concurrency is divided between one or two load generator processes.',
        '总并发数保持不变，由一个或两个客户端进程分担负载。',
      ),
    },
  ]
  return [
    { title: t('Frameworks', '框架对比'), options: variants(study.field.groups) },
    { title: t('Controls', '对照实验'), options: comparisons },
  ]
})

const choice = computed(() => groups.value.flatMap((g) => g.options).find((opt) => opt.id === scenario.value)!)
const current = computed(() => choice.value.group)
function format(value: number, digits = 0) {
  return value.toLocaleString(t('en-US', 'zh-CN'), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}
const results = computed(() => {
  const key = metric.value
  const entries = Object.entries(current.value.byTarget)
  const maximum = Math.max(...entries.map(([, data]) => data[key]))
  const digits = throughput.value ? 0 : key === 'peakRss' || key === 'serverUs' ? 1 : 2
  return entries
    .sort(([, a], [, b]) => (a[key] - b[key]) * (throughput.value ? -1 : 1))
    .map(([id, data]) => ({
      id,
      name: name(id),
      highlight: /^better(?:-[12])?$/.test(id),
      width: ((100 * data[key]) / maximum).toFixed(3) + '%',
      value: format(key === 'peakRss' ? data[key] / 2 ** 20 : data[key], digits),
      range: data.iqr.map((x) => format(x)).join('–'),
    }))
})
const conditions = computed(() => {
  const { tools, concurrency, rounds, calls, warmup } = current.value
  return [
    tools + t(tools === 1 ? ' tool' : ' tools', ' 个工具'),
    concurrency + t(' in flight', ' 并发'),
    rounds + t(' rounds', ' 轮'),
    t('Per round, ', '每轮预热 ') +
      format(warmup) +
      t(' warm-ups + ', ' 次，测量 ') +
      format(calls) +
      t(' calls', ' 次'),
  ].join(' · ')
})
const description = computed(() => {
  if (throughput.value)
    return t(
      'P25–P75 spans the middle half of the per-round throughput values.',
      'P25–P75 表示各轮吞吐量从第 25 到第 75 百分位的区间。',
    )
  if (metric.value === 'peakRss')
    return t(
      'Each round records peak resident memory over the server process lifetime, including startup.',
      '每轮统计服务进程整个生命周期内的峰值常驻内存，包含启动阶段。',
    )
  if (metric.value === 'serverUs')
    return t(
      'Each round divides server CPU time by the measured call count.',
      '每轮用服务端 CPU 耗时除以测量阶段的调用次数。',
    )
  return t(
    'Each round computes its own latency percentile. The chart shows the median of those values.',
    '各轮先分别计算延迟百分位，图中显示这些百分位数的中位数。',
  )
})
</script>

<template>
  <section class="benchmark vp-raw" :aria-label="t('Compare benchmark results', '性能结果对比')">
    <div class="filters">
      <label>
        {{ t('Workload', '测试场景') }}
        <select v-model="scenario">
          <optgroup v-for="group in groups" :key="group.title" :label="group.title">
            <option v-for="item in group.options" :key="item.id" :value="item.id">{{ item.title }}</option>
          </optgroup>
        </select>
      </label>
      <label>
        {{ t('Metric', '指标') }}
        <select v-model="metric">
          <option v-for="(title, id) in metrics" :key="id" :value="id">{{ title }}</option>
        </select>
      </label>
    </div>

    <div class="reading" role="status" aria-atomic="true">
      <strong>{{ metrics[metric] }}</strong>
      <span>{{ throughput ? t('Higher is better', '越高越好') : t('Lower is better', '越低越好') }}</span>
      <div>{{ conditions }}</div>
    </div>
    <div class="row heading" :class="{ throughput }" aria-hidden="true">
      <span>{{ t('Implementation', '实现') }}</span>
      <span class="value">{{ t('Median', '中位数') }}</span>
      <span v-if="throughput" class="range">P25–P75</span>
    </div>
    <ol :aria-label="choice.title + ' · ' + metrics[metric]" role="list">
      <li v-for="row in results" :key="row.id" class="row" :class="{ throughput, highlight: row.highlight }">
        <span class="name">{{ row.name }}</span>
        <span class="track" aria-hidden="true"><span :style="{ width: row.width }"></span></span>
        <span class="value"
          ><span class="sr-only">{{ t('Median ', '中位数 ') }}</span
          >{{ row.value }}</span
        >
        <span v-if="throughput" class="range"><span class="sr-only">P25–P75 </span>{{ row.range }}</span>
      </li>
    </ol>
    <div class="notes">
      <div>{{ description }}</div>
      <div>{{ choice.note }}</div>
      <div>
        {{
          t(
            'Local HTTP only. Compare entries within the selected workload.',
            '仅测本机 HTTP，请在所选组内比较。',
          )
        }}
      </div>
      <div class="downloads">
        <a :href="withBase('/comparison-0.1.0.json')" download>{{
          t('Download rounds (JSON)', '下载逐轮数据（JSON）')
        }}</a>
        <a :href="repo + '/tree/main/scripts/comparison'">{{ t('Reproduce the study', '复现步骤') }}</a>
        <a :href="withBase(t('/bench.html', '/zh/bench.html'))">{{ t('Compare versions', '版本对比') }}</a>
      </div>
    </div>
  </section>
</template>

<style scoped>
.benchmark {
  --accent: var(--chart-accent);
  container: benchmark / inline-size;
  margin: 24px 0;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  font: 14px/1.5 var(--vp-font-family-base);
  font-variant-numeric: tabular-nums;
}
.filters {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
  gap: 12px;
  padding: 16px;
  background: var(--vp-c-bg-soft);
  border-radius: 8px 8px 0 0;
}
label {
  display: grid;
  gap: 4px;
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
}
select {
  appearance: auto;
  width: 100%;
  min-width: 0;
  height: 42px;
  padding: 0 8px;
  border: 1px solid var(--vp-c-border);
  border-radius: 6px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  cursor: pointer;
  font: 400 14px var(--vp-font-family-base);
}
select:focus-visible {
  outline: 3px solid var(--accent);
  outline-offset: 2px;
}
.reading,
.notes {
  padding: 12px 16px;
  color: var(--vp-c-text-2);
  font-size: 13px;
}
.reading strong {
  margin-right: 10px;
  color: var(--vp-c-text-1);
  font-size: 15px;
}
.reading div {
  margin-top: 3px;
}
.notes {
  border-top: 1px solid var(--vp-c-divider);
}
.notes div + div {
  margin-top: 4px;
}
.notes .downloads {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 18px;
  margin-top: 12px;
}
.downloads a {
  color: var(--vp-c-text-1);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.benchmark ol {
  list-style: none;
  margin: 0 16px 12px;
  padding: 0;
}
.row {
  display: grid;
  grid-template-columns: minmax(0, 10rem) minmax(2rem, 1fr) 4.5rem;
  grid-template-areas: 'name bar value';
  align-items: center;
  gap: 10px;
}
.throughput {
  grid-template-columns: minmax(0, 10rem) minmax(2rem, 1fr) 4.5rem 7.25rem;
  grid-template-areas: 'name bar value range';
}
.heading {
  margin: 0 16px;
  padding: 6px 0;
  border-block: 1px solid var(--vp-c-divider);
  color: var(--vp-c-text-2);
  font-size: 12px;
}
.heading span:first-child,
.name {
  grid-area: name;
}
.benchmark li {
  margin: 0;
  padding: 6px 0;
  line-height: 1.4;
}
.name {
  overflow-wrap: anywhere;
}
.track {
  grid-area: bar;
  height: 9px;
  border-radius: 2px;
  background: var(--vp-c-default-soft);
}
.track span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--vp-c-text-2);
}
.value,
.range {
  text-align: right;
  white-space: nowrap;
}
.value {
  grid-area: value;
  font-weight: 600;
}
.range {
  grid-area: range;
  color: var(--vp-c-text-2);
  font-size: 12px;
}
.highlight .name,
.highlight .value {
  color: var(--accent);
  font-weight: 700;
}
.highlight .track span {
  background: var(--accent);
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
@container benchmark (max-width: 520px) {
  .filters {
    grid-template-columns: minmax(0, 1fr);
  }
  select {
    font-size: 16px;
  }
  .row {
    grid-template-columns: minmax(0, 1fr) max-content;
    grid-template-areas: 'name value' 'bar bar';
    gap: 4px 12px;
  }
  .throughput {
    grid-template-columns: minmax(0, 1fr) 7.25rem;
    grid-template-areas: 'name value' 'bar range';
  }
  .heading {
    grid-template-areas: 'name value';
  }
  .heading.throughput {
    grid-template-areas: 'name value' 'name range';
  }
  .track {
    height: 7px;
  }
  .benchmark li {
    padding: 9px 0;
  }
}
@media (forced-colors: active) {
  .track {
    border: 1px solid CanvasText;
  }
  .track span {
    background: CanvasText;
    forced-color-adjust: none;
  }
}
</style>
