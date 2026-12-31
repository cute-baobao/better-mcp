import { existsSync } from 'node:fs'
import { json, jsonl, quantile } from './aggregate.mjs'
import assert from 'node:assert/strict'
import { queue } from './standards.mjs'
export function isCancellation(s) {
  return (
    (s.pattern === 'operation cancelled' && s.sample_error === 'operation cancelled') ||
    (s.pattern === 'HTTP <NUM>: operation cancelled' && s.sample_error === 'HTTP 200: operation cancelled')
  )
}

const unique = (rows, k = 'target') => [...new Set(rows.map((r) => r[k]))]
const group = (rows, t) => rows.filter((r) => r.target === t)
const med = (array, fn) => quantile(array.map(fn))
const exists = (n) => existsSync('data/' + n + '.jsonl')
const positive = (n) => Number.isFinite(n) && n > 0
const validCount = (n) => Number.isSafeInteger(n) && n >= 0
function checkLatency({ p50, p95, p99 }) {
  assert.ok([p50, p95, p99].every(positive) && p50 <= p95 && p95 <= p99, 'Invalid latency percentiles')
}
const byRound = (rows, num) => {
  for (const r of rows) {
    assert.equal(typeof r.target, 'string')
    assert.ok(r.round > 0 && r.round <= num)
  }
  assert.deepEqual(unique(rows).sort(), [...queue].sort())
  for (const t of queue)
    assert.deepEqual(
      group(rows, t)
        .map((r) => r.round)
        .sort((a, b) => a - b),
      Array.from({ length: num }, (_, i) => i + 1),
    )
}
export function first(all = jsonl('first')) {
  assert.equal(all.length, queue.length * 10)
  const levels = {}
  for (const n of [1, 30]) {
    const samples = all.filter((x) => x.tools === n)
    byRound(samples, 5)
    for (const row of samples) {
      assert.equal(row.node, 'v22.24.0')
      for (const [window, minimum] of [
        [row.warmup, 50],
        [row.sample, 300],
        [row.steady, 1250],
      ]) {
        assert.ok(validCount(window.count) && window.count >= 5)
        assert.ok(positive(window.duration) && window.duration >= minimum)
        checkLatency(window.first)
        checkLatency(window.body)
        for (const p of ['p50', 'p95', 'p99'])
          assert.ok(window.first[p] <= window.body[p], 'First chunk cannot follow body completion')
      }
      assert.equal(row.executed, row.warmup.count + row.sample.count + row.steady.count)
    }
    const out = queue.map((t) => {
      const s = group(samples, t)
      const v = (k, f) => med(s, (r) => r[k].first[f])
      return [
        t,
        v('sample', 'p50'),
        v('sample', 'p95'),
        v('steady', 'p50'),
        v('steady', 'p95'),
        s.reduce((a, b) => a + b.sample.count, 0),
      ]
    })
    levels[n] = {
      cols: ['框架', '首块 P50 ms', '首块 P95 ms', '延长测量 P50 ms', '延长测量 P95 ms', '短窗口样本'],
      rows: out,
      order: -1,
      decimals: [3, 3, 3, 3, 0],
    }
  }
  return {
    title: 'SSE 首块',
    source: 'tan',
    description:
      '借用 TanStack AI 的首块计时思路。单并发调用一个带整数参数的工具，计到第一次 reader.read() 返回，再读完并核对内容。预热 ≥50 ms，测 ≥300 ms 且至少 5 次，独立启动 5 轮。',
    levels,
    suffix: ' 个工具',
    note: '原脚本用模拟聊天流。这里测的是本机 HTTP 上的单帧 MCP 结果，包括传输时间，不代表模型首字耗时。紧接着多测 1.25 秒，观察短窗口对预热的敏感性。',
  }
}
export function cold(all = jsonl('cold')) {
  const valid = all.filter((x) => !x.warmup)
  assert.ok(all.every((r) => positive(r.ms) && r.node === 'v24.15.0' && r.os === 'darwin' && r.arch === 'arm64'))
  assert.ok(all.every((r) => r.warmup === r.round <= 0))
  byRound(valid, 100)
  assert.deepEqual(unique(all).sort(), [...queue].sort())
  const rows = queue.map((t) => {
    assert.deepEqual(
      group(all, t)
        .filter((r) => r.warmup)
        .map((r) => r.round),
      Array.from({ length: 10 }, (_, i) => i - 9),
    )
    const s = group(valid, t).map((r) => r.ms)
    assert.equal(group(all, t).length, 110)
    return [t, ...[0.5, 0.25, 0.75, 0.95, 0.99].map((p) => quantile(s, p)), s.length]
  })
  return {
    title: '冷启动',
    source: 'use',
    description:
      '沿用 mcp-use 的进程启动测法。Node 24.15.0，每项轮换启动，预热 10 次，记录 100 次，前一进程退出后才启动下一个。',
    cols: ['框架', 'TCP 就绪 P50 ms', 'P25 ms', 'P75 ms', 'P95 ms', 'P99 ms', '记录次数'],
    rows,
    order: -1,
    decimals: [2, 2, 2, 2, 2, 0],
    note: '从创建 Node 子进程前计到本地 TCP 连接成功。包含统一的模块加载、工具注册和 IPC 通知。磁盘与操作系统缓存可复用，首个 MCP 请求和云平台容器调度未计时。',
  }
}
export function steps(all = jsonl('steps')) {
  assert.equal(unique(all).length, queue.length)
  const count = group(all, 'better').length
  byRound(all, count)
  const levels = {}
  for (const r of all) {
    const x = r.data.result ?? r.data
    assert.equal(r.measured + 1, r.executed)
    assert.equal(r.node, 'v22.24.0')
    assert.equal(r.suppress, false)
    assert.ok(positive(r.client.cpuUs) && positive(r.client.peakRss) && validCount(r.warnings))
    assert.equal(r.measured, x.requests)
    assert.equal(x.errors, 0)
    assert.equal(x.toolErrors, 0)
    for (const s of x.stages) {
      assert.equal(s.stepBy, 'concurrency')
      assert.equal(s.concurrency, s.level)
      assert.equal(s.durationMs, 30000)
      assert.ok(positive(s.elapsedMs) && s.elapsedMs >= s.durationMs - 1)
      assert.ok(validCount(s.ok) && s.ok > 0)
      assert.equal(s.ok, s.requests)
      assert.equal(s.errorRate, 0)
      assert.equal(s.errors, 0)
      assert.equal(s.toolErrors, 0)
      // Inspector rounds both elapsedMs and okThroughput. Count the time to drain in-flight calls.
      assert.ok(positive(s.okThroughput) && Math.abs(s.okThroughput - (1000 * s.ok) / s.elapsedMs) < 0.1)
      checkLatency(s.latencyMs)
    }
    assert.equal(r.version, '2.21.0')
    assert.equal(x.requests, x.ok)
    assert.equal(x.errorRate, 0)
    assert.equal(
      x.stages.reduce((a, s) => a + s.ok, 0),
      r.measured,
    )
    assert.deepEqual(
      x.stages.map((s) => s.level),
      [10, 25, 50, 100],
    )
  }
  for (const n of [10, 25, 50, 100]) {
    const out = queue.map((t) => {
      const s = group(all, t).map((r) => (r.data.result ?? r.data).stages.find((x) => x.level === n))
      return [
        t,
        med(s, (r) => r.okThroughput),
        ...['p50', 'p95', 'p99'].map((k) => med(s, (r) => r.latencyMs[k])),
        s.reduce((a, r) => a + r.ok, 0),
        0,
      ]
    })
    levels[n] = {
      cols: ['框架', '成功调用/秒', 'P50 ms', 'P95 ms', 'P99 ms', '成功数', '错误数'],
      rows: out,
      order: 1,
      decimals: [0, 2, 2, 2, 0, 0],
    }
  }
  return {
    title: 'Inspector 阶梯',
    source: 'inspector',
    description:
      '官方 Inspector CLI 2.21.0，Node 22.24.0。依次运行 10、25、50、100 并发，每档 30 秒，调用 benchmark_echo，错误率上限设为 0。共 ' +
      count +
      ' 组。',
    levels,
    suffix: ' 并发',
    note: 'CLI 单进程生成负载。每组均核对成功总数与服务端执行数。客户端的 AbortSignal 监听器警告和 CPU 开销可能影响吞吐，这组适合看端到端延迟，不能据此推算服务端容量。',
  }
}
function checkAllocations(assignments, stages) {
  // A worker receives contiguous lease ranges, with a fresh allocation at each stage.
  let next = 0
  for (const { stage, load, duration_ms } of stages) {
    const start = next
    let allocated = 0
    while (assignments[next]?.stage === stage) {
      const { from, to, ms } = assignments[next++]
      assert.equal(from, allocated)
      assert.ok(validCount(to) && to > from && to <= load.target_vus)
      assert.ok(positive(ms) && ms <= duration_ms)
      allocated = to
    }
    if (stage === 'ramp') assert.ok(allocated > 5, 'No increase beyond baseline')
    else {
      assert.equal(next - start, 1)
      assert.equal(allocated, load.target_vus)
    }
  }
  assert.equal(next, assignments.length, 'Unexpected worker allocation')
}

// Validate one captured run for diagnosis. Only drill() accepts a complete study.
export function validateDrillRun(r, stages) {
  const m = r.metrics,
    tc = m.by_tool.benchmark_echo
  assert.equal(r.run.state, 'completed')
  const id = r.run.run_id
  assert.ok(typeof id === 'string' && id.length > 0, 'Missing run ID')
  assert.equal(m.run_id, id)
  assert.equal(r.stability.run_id, id)
  if (r.errors) assert.equal(r.errors.run_id, id)
  assert.equal(r.node, 'v24.15.0')
  assert.ok(!m.operations_truncated && !r.stability.data_truncated)
  assert.ok(
    [m.total_ops, m.failed_ops, tc.total_ops, tc.failure_ops, tc.success_ops, r.server.executed].every(validCount),
  )
  const signatures = r.errors?.signatures ?? []
  assert.ok(signatures.every((s) => isCancellation(s) && validCount(s.count) && s.count > 0))
  const cancellations = signatures.reduce((total, signature) => total + signature.count, 0)
  assert.equal(r.cancelled, cancellations, 'Unverified cancellation count')
  assert.equal(m.failed_ops, r.cancelled)
  assert.equal(r.otherErrors, 0)
  assert.ok(m.total_ops > m.failed_ops)
  assert.equal(tc.success_ops + tc.failure_ops, tc.total_ops)
  assert.ok(tc.failure_ops <= m.failed_ops && tc.success_ops <= m.total_ops - m.failed_ops)
  assert.equal(r.share, tc.total_ops / m.total_ops)
  checkAllocations(r.assignments, stages)
  assert.equal(r.arch, 'arm64')
  assert.ok(Number.isFinite(m.latency_p95_ms) && Number.isFinite(m.latency_p99_ms))
  assert.ok(m.latency_p95_ms >= 0 && m.latency_p95_ms <= m.latency_p99_ms)
  assert.ok(Number.isFinite(r.stability.stability_score))
  assert.equal(r.stability.protocol_error_rate, 0)
  assert.ok(r.share > 0.88 && r.share < 0.92)
  assert.ok(Math.abs(m.throughput - (1000 * m.total_ops) / m.duration_ms) < 0.0001)
  assert.ok(
    tc.success_ops <= r.server.executed && r.server.executed <= tc.total_ops,
    r.target + ' server count ' + r.server.executed + ' vs ' + [tc.success_ops, tc.total_ops],
  )
  assert.ok(positive(m.duration_ms) && m.duration_ms >= 21000 && m.duration_ms <= 26600)
}

export function drill(name = 'drill', cfg = json('data/' + name + '.config.json'), rows = jsonl(name)) {
  const alt = name === 'drill50'
  const base = cfg.base
  assert.ok(['drill', 'drill50'].includes(name))
  assert.equal(cfg.rounds, 3)
  assert.equal(cfg.commit, '284244af63efb109959ccf3cecea0000bad3bfe3')
  assert.deepEqual(cfg.roster, queue)
  assert.equal(rows.length, queue.length * 3)
  assert.equal(base.target.protocol_version, '2026-07-28')
  assert.deepEqual(
    base.workload.operation_mix.map((op) => op.operation),
    ['tools_list', 'tools_call'],
  )
  assert.equal(base.workload.tools.templates.length, 1)
  assert.ok(base.stages.every((s) => s.enabled === true))
  assert.deepEqual(
    base.stages.map((s) => s.stage),
    ['preflight', 'baseline', 'ramp', ...(alt ? ['soak'] : [])],
  )
  assert.equal(base.workload.in_flight_per_vu, 1)
  assert.equal(base.workload.think_time.mode, 'none')
  assert.equal(base.workload.tools.templates[0].weight, 9)
  assert.equal(base.workload.tools.templates[0].tool_name, 'benchmark_echo')
  assert.deepEqual(
    base.workload.operation_mix.map((op) => op.weight),
    [1, 9],
  )
  assert.deepEqual(
    base.stages.map((s) => s.duration_ms),
    alt ? [3000, 5000, 12500, 2500] : [3000, 5000, 15000],
  )
  assert.deepEqual(
    base.stages.map((s) => s.load.target_vus),
    alt ? [1, 5, 50, 50] : [1, 5, 50],
  )
  byRound(rows, 3)
  const runIds = new Set()
  for (const r of rows) {
    validateDrillRun(r, base.stages)
    assert.ok(!runIds.has(r.run.run_id), 'Duplicate run ID')
    runIds.add(r.run.run_id)
  }
  const tops = rows.map((r) => Math.max(...r.assignments.map((a) => a.to)))
  const span = (a) => (Math.min(...a) === Math.max(...a) ? String(a[0]) : Math.min(...a) + '–' + Math.max(...a))
  const stats = {
    max: span(tops),
    total: rows.reduce((s, r) => s + r.metrics.total_ops, 0),
    errors: rows.reduce((s, r) => s + r.metrics.failed_ops, 0),
    byTarget: Object.fromEntries(
      queue.map((t) => {
        const x = group(rows, t)
        return [
          t,
          {
            all: x.map((r) => r.metrics.throughput),
            success: x.map((r) => (1000 * (r.metrics.total_ops - r.metrics.failed_ops)) / r.metrics.duration_ms),
            cancels: x.map((r) => r.cancelled),
            mix: x.map((r) => r.share),
            p95: x.map((r) => r.metrics.latency_p95_ms),
            p99: x.map((r) => r.metrics.latency_p99_ms),
            calls: x.map((r) => r.metrics.by_tool.benchmark_echo.total_ops),
            actual: x.map((r) => r.server.executed),
            maxVus: x.map((r) => Math.max(...r.assignments.map((a) => a.to))),
            scores: x.map((r) => r.stability.stability_score),
          },
        ]
      }),
    ),
  }
  const out = queue.map((t) => {
    const x = stats.byTarget[t]
    return [
      t,
      quantile(x.success),
      quantile(x.p95),
      quantile(x.p99),
      quantile(x.all),
      quantile(x.mix) * 100,
      x.cancels.reduce((a, b) => a + b, 0),
      quantile(x.scores),
    ]
  })
  const rates = rows.map((r) => r.share)
  const minRate = (Math.min(...rates) * 100).toFixed(2),
    maxRate = (Math.max(...rates) * 100).toFixed(2)
  return {
    title: alt ? '50 用户复核' : 'MCP Drill',
    source: 'use',
    description:
      '沿用 mcp-use 的混合负载。Node 24.15.0，Linux ARM64，每次重新启动服务、控制器和压测工作进程，3 轮轮换顺序。预检 3 秒，5 个虚拟用户跑 5 秒，' +
      (alt ? '再用 12.5 秒逐级增加，最后 2.5 秒分配 50 个用户。' : '最后 15 秒配置目标 50 个用户。'),
    stats,
    cols: ['框架', '成功操作/秒', 'P95 ms', 'P99 ms', '总操作/秒', '调用占比 %', '取消次数', '稳定分'],
    rows: out,
    order: 1,
    decimals: [0, 0, 0, 0, 2, 0, 0],
    sub:
      ' 实测调用占 ' + minRate + '%–' + maxRate + '%，其余为工具发现。取消次数为 3 轮合计，其余列取各轮中位数。',
    note:
      (alt
        ? '补充实验保留总时长和权重，分出一段 50 用户负载。表里是全程数据，不能当成恒定 50 并发的成绩。'
        : '工作进程实际分配的最高用户数为 ' + stats.max + '。请在「50 用户复核」查看补足最后一级的结果。') +
      ' 压测器把在途取消记录为失败，成功吞吐已扣除这些操作。P95、P99 和稳定分来自 MCP Drill。',
  }
}
export function collect() {
  const report = {}
  for (const [name, fn] of Object.entries({ drill, drill50: () => drill('drill50'), steps, cold, first }))
    if (exists(name)) report[name] = fn()
  return report
}
