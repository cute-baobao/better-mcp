# 用 Better Auth 保护 MCP 工具

[English](./README.md) · [返回项目](../../README.zh-CN.md)

在仓库根目录执行 `npm ci` 和 `npm run test:auth`，即可使用临时账号、临时端口和真实的 MCP Test Lab 跑完下面的主要流程。无需配置外部服务。两个示例都使用内存数据库，进程退出后不会保留账号或密钥。

**Node 项目的类型检查**。若 Better Auth 1.7.32 的声明在 `skipLibCheck: false` 下报缺少 `bun:sqlite`，可执行 `npm install -D bun-types@1.5.0`，再向 `tsconfig.json` 的 `compilerOptions.types` 追加 `"bun-types/sqlite"`，保留已有的 `"node"` 等条目。这里只加载 SQLite 的类型，无需安装 Bun 运行时。

## 复用应用的登录会话

应用已配置 Better Auth 时，直接传入同一个服务端实例。[会话示例](./mcp.ts) 还启用了 Better Auth 的 `bearer({ requireSignature: true })` 插件，供支持 Bearer 的客户端使用。只使用浏览器 Cookie 可以省略这个插件。

```ts
import { defineMcp } from '@redbao/better-mcp'
import { betterAuth } from '@redbao/better-mcp/better-auth'
import { auth } from './auth.ts'
import { permissionsFor, listNotes } from './notes.ts'

export const mcp = defineMcp({
  name: 'notes',
  auth: betterAuth(auth, {
    requiredScopes: ['notes:read'],
    scopes: ({ user }) => permissionsFor(user.id),
  }),
  tools: {
    mine: { execute: (_, ctx) => listNotes({ ownerId: ctx.user.id }) },
    profile: {
      scopes: ['profile:read'],
      execute: (_, ctx) => ({ name: ctx.user.name }),
    },
  },
})
```

`permissionsFor` 由应用提供，返回当前身份获得的权限字符串数组，支持异步查询。未提供 `scopes` 回调时，默认权限为空。不要从工具参数或未经验证的请求头授予权限。工具仍需检查租户和数据归属。

- 每次 POST 先通过 `auth.api.getSession` 验证。配置了数据库或二级存储时，跳过 Cookie 缓存以检查会话是否已撤销。纯 Cookie 部署的撤销能力取决于应用的会话策略。
- 请求显式携带 `Authorization` 时，只检查该凭据。无效令牌不会回退到浏览器 Cookie。登录和续期交给应用的 Better Auth 路由。
- `context` 和内联工具可以读取有类型的 `ctx.user`、只读的 `ctx.scopes` 和 `ctx.request`。不要把完整会话、请求头或令牌返回给客户端。
- `requiredScopes` 保护整个端点。单个工具声明的 `scopes` 需要全部满足。仅隐藏工具无法阻止客户端直接调用，因此调用时还会再次执行权限检查。

## 让外部 MCP 客户端通过 OAuth 授权

客户端需要通过授权服务器发现、登录和同意页面获取访问令牌时，参照 [Hono 完整示例](./oauth.ts) 和 [Better Auth MCP 文档](https://better-auth.com/docs/plugins/mcp)。此路径使用 Better Auth 官方的 `@better-auth/mcp`，验证带资源约束的访问令牌。`ctx.user.id` 来自令牌的 `sub`，`ctx.scopes` 来自 `scope`。

```sh
npm install better-auth@^1.7.32 @better-auth/mcp@^1.7.32
```

```ts
import { betterAuthOAuth } from '@redbao/better-mcp/better-auth/oauth'

const resource = 'https://app.example.com/mcp'
const plugin = betterAuthOAuth(auth, { resource, requiredScopes: ['notes:read'] })
// 在 defineMcp 中使用 auth: plugin
```

1. 在 Better Auth 中配置 `jwt({ disableSettingJwtHeader: true })`、`disabledPaths: ['/token']` 和 `mcp({ resource, loginPage, consentPage, scopes })`。两处 `resource` 必须是同一个固定的 MCP 地址。生产环境使用 HTTPS。
2. 将 `/api/auth/*`、`/.well-known/oauth-protected-resource/mcp` 和 `/.well-known/oauth-authorization-server/api/auth` 交给 `auth.handler`。将 `/mcp` 交给 `toHonoHandler(mcp)` 或其他 HTTP 适配器。更改路径时也要调整发现地址。
3. 应用负责持久存储、密钥、登录和授权页面、客户端注册策略及权限配置。示例中的测试客户端由测试代码预先注册。自动化测试通过服务端 API 同意授权，使用 PKCE S256 交换授权码，再把令牌交给 Test Lab。

## 其他可选入口

| 导入路径 | 用法 | 由应用提供 |
| --- | --- | --- |
| `@redbao/better-mcp/auth` | `apiKey(verify, { header: 'x-api-key' })` | 校验单个请求头中的密钥，默认头名为 `x-api-key` |
| `@redbao/better-mcp/auth` | `bearer(verify)` | 校验 `Authorization: Bearer …` 中的令牌 |
| `@redbao/better-mcp/auth` | `defineAuth(request => readIdentity(request))` | 服务端认证逻辑 |
| `@redbao/better-mcp/auth/jwt` | `jwt({ key, issuer, audience, algorithms: ['RS256'] })` | 安装 `jose@^6.3.1`，提供可信密钥或 JWKS 解析器 |
| `@redbao/better-mcp/clerk` | `clerk(client, { authorizedParties: ['https://app.example.com'] })` | Clerk 后端客户端和允许的来源，仅接受用户会话 |
| `@redbao/better-mcp/auth-js` | `authJs(() => auth())` | 与当前请求绑定的 Auth.js 服务端会话读取函数 |

`apiKey` 和 `bearer` 的 `verify(value, request)` 成功时返回 `{ user, scopes?, expiresAt? }`，失败时返回 `null`，支持 Promise。`expiresAt` 使用 `Date`。`defineAuth` 使用相同的返回类型。认证服务异常时返回通用 500，不执行工具。JWT 默认要求 `typ: at+jwt`、`sub` 和 `exp`，拒绝需要额外持有证明的 `cnf` 令牌。Clerk 和 Auth.js 与 Better Auth 会话一样可用 `scopes` 回调映射权限。

## 用 MCP Test Lab 验收

在安装了本项目和 `mcp-test-lab@^2.1.2` 的应用中，用 `--url` 指定已授权的测试端点。它和 `--entry` 互斥。启用鉴权的实例只接受 HTTP，禁止 `mcp.call()` 和 stdio。通过 CI 密钥或进程环境传入 `MCP_LAB_BEARER`（原始令牌）或 `MCP_LAB_HEADERS`（自定义请求头 JSON）。不要把它们写进命令、URL、用例或快照。Test Lab 保留了 Cookie 请求头，浏览器会话可通过 `mcp.fetch()` 或框架路由测试。

```sh
npx --no-install @redbao/better-mcp --url http://127.0.0.1:3000/mcp inspect
npx --no-install @redbao/better-mcp --url http://127.0.0.1:3000/mcp call profile
npx --no-install @redbao/better-mcp --url http://127.0.0.1:3000/mcp cases ./mcp-cases.json
```

上面的端口需要应用先自行监听。只跑本仓库的 `npm run test:auth` 时，端口由测试自动分配。先审阅用例中的写入操作。[编辑者用例](./mcp-cases.json) 预期成功，[只读身份的直接写入](./write.json) 预期被拒绝，测试代码检查 HTTP 403 和零写入。

| 情况 | 预期行为 |
| --- | --- |
| 缺少凭据、会话无效或过期 | 401，连接阶段 CLI 退出码为 2 |
| 缺少端点所需权限 | 403，拒绝发现 |
| 缺少工具所需权限 | 列表隐藏工具，直接发送 `tools/call` 返回 403。失败用例的 CLI 退出码为 1 |
| 权限满足 | 可发现和调用，成功用例的 CLI 退出码为 0 |

`call` 会先发现工具，测试直接调用隐藏工具时用 `cases`。比较 `snapshot` 与 `diff` 时请保持身份一致，避免把权限差异误判为工具定义变化。
