// The build, sidebar and Markdown index share one bilingual inventory.
export const repo = 'https://github.com/cute-baobao/better-mcp'
export const host = 'https://cute-baobao.github.io'
export const base = '/better-mcp/'

type Localized = [en: string, zh: string]
interface Page {
  slug: string
  source: string
  zhSource?: string
  title: Localized
  description: Localized
}

export const sections: { title: Localized; items: Page[] }[] = [
  {
    title: ['Get started', '开始使用'],
    items: [
      {
        slug: 'getting-started',
        source: 'docs/quick-start',
        title: ['Quick start', '快速开始'],
        description: [
          'Install better-mcp and build a TypeScript MCP server in one file. Call ping over HTTP with curl and check for pong.',
          '用一个 TypeScript 文件定义 MCP 服务。安装 better-mcp，启动本地 HTTP 服务，用 curl 调用 ping 并验证 pong。',
        ],
      },
      {
        slug: 'overview',
        source: 'README',
        title: ['Overview', '项目概览'],
        description: [
          'Define typed MCP tools with Zod, reuse them over HTTP or stdio, and test tool contracts with the better-mcp CLI.',
          '用 Zod 定义带类型的 MCP 工具，复用 HTTP 和 stdio 入口，并通过 better-mcp CLI 检查工具契约。',
        ],
      },
    ],
  },
  {
    title: ['Build a server', '开发服务'],
    items: [
      {
        slug: 'api',
        source: 'docs/api',
        title: ['API reference', 'API 参考'],
        description: [
          'Look up defineMcp, defineTool, call, fetch, listen, stdio and close. Check which methods are available with authentication or on Edge.',
          '查看 defineMcp、defineTool 和实例方法的用法、类型与错误处理，了解认证和 Edge 运行时的限制。',
        ],
      },
      {
        slug: 'guide',
        source: 'docs/guide',
        title: ['Tools & transports', '工具与传输'],
        description: [
          'Validate tool inputs, set timeouts, connect stdio clients and mount better-mcp in Hono, Express, Next.js or another web framework.',
          '校验 MCP 工具参数，设置超时，配置 stdio 客户端，并把服务接入 Hono、Express、Next.js 等框架。',
        ],
      },
      {
        slug: 'auth',
        source: 'examples/auth/README',
        title: ['Authentication', '身份认证'],
        description: [
          'Protect MCP tools with Better Auth, OAuth, API keys or JWT. Test client permissions for discovery and execution over HTTP.',
          '使用 Better Auth、OAuth、API 密钥或 JWT 保护 MCP 工具，测试 HTTP 客户端发现与调用工具的权限。',
        ],
      },
      {
        slug: 'plugins',
        source: 'docs/plugins',
        title: ['Middleware & plugins', '中间件与插件'],
        description: [
          'Write tool middleware with defineMiddleware. Inspect ctx, use next(), add fields with extend and block writes in three runnable TypeScript examples.',
          '用三个可运行的 TypeScript 示例学习 better-mcp 工具中间件。查看 ctx 的六个字段，学习如何用 next() 放行、用 extend 传递数据，以及怎样拒绝写入。',
        ],
      },
      {
        slug: 'edge',
        source: 'docs/edge',
        title: ['Edge runtimes', 'Edge 运行时'],
        description: [
          'Use the Fetch-only better-mcp entry point for Edge. Check tested runtimes, cancellation behavior and the Worker example.',
          '用基于 Fetch 的入口在 Edge 运行 MCP 服务，查看运行时兼容性、取消行为和 Worker 示例。',
        ],
      },
    ],
  },
  {
    title: ['Performance', '性能'],
    items: [
      {
        slug: 'comparison',
        source: 'docs/comparison',
        title: ['Server comparison', '框架性能对比'],
        description: [
          'Compare 12 MCP server implementations on seven workloads. Explore throughput, P95 latency, memory and CPU and download the per-round data.',
          '对比 12 个 MCP 服务端实现在 7 种负载下的吞吐量、P95 延迟、内存与 CPU 消耗，可下载每轮测量数据。',
        ],
      },
      {
        slug: 'bench',
        source: 'docs/bench',
        title: ['Run benchmarks', '运行基准测试'],
        description: [
          'Run paired better-mcp benchmarks, compare 0.1.0 with earlier versions and interpret the 128 MiB capacity test.',
          '运行 better-mcp 配对基准测试，比较 0.1.0 和旧版本，并解读 128 MiB 内存限制下的容量结果。',
        ],
      },
    ],
  },
  {
    title: ['Project', '项目'],
    items: [
      {
        slug: 'upgrade',
        source: 'docs/upgrade',
        title: ['Upgrade to 0.1', '升级到 0.1'],
        description: [
          'Migrate an existing MCP server to better-mcp 0.1.x and verify compatibility with the public API and tool contracts.',
          '将已有 MCP 服务迁移到 better-mcp 0.1.x，检查公开 API 与工具契约的兼容性。',
        ],
      },
      {
        slug: 'changelog',
        source: 'CHANGELOG',
        zhSource: 'docs/changelog',
        title: ['Changelog', '变更日志'],
        description: [
          'Review changes to better-mcp releases, including framework adapters, tool behavior, CLI features and compatibility.',
          '查看 better-mcp 各版本的框架适配、工具行为、CLI 和兼容性变更。',
        ],
      },
      {
        slug: 'roadmap',
        source: 'docs/roadmap',
        title: ['Roadmap', '版本路线图'],
        description: [
          'Follow the better-mcp roadmap and the acceptance criteria for new MCP server features and supported runtimes.',
          '了解 better-mcp 的版本规划、MCP 服务端功能和运行时支持的验收条件。',
        ],
      },
      {
        slug: 'releasing',
        source: 'RELEASING',
        zhSource: 'docs/releasing',
        title: ['Release process', '发布流程'],
        description: [
          'Rehearse an upgrade, test a packed better-mcp release, preview the documentation and verify npm publishing through GitHub Actions.',
          '进行升级演练，检验 better-mcp 安装包，预览文档并核对 GitHub Actions 的 npm 发布结果。',
        ],
      },
    ],
  },
]
