import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, posix, resolve } from 'node:path'
import { marked } from 'marked'
import { base, host, repo, sections } from '../docs/site/.vitepress/pages.ts'
import { middlewareExamples } from './middleware-examples.ts'

const root = resolve(import.meta.dirname, '..')
const site = join(root, 'docs/site')
const src = join(site, 'generated')
const out = join(root, 'artifacts/site')
const read = (file: string) => readFileSync(join(root, file), 'utf8')
const web = host + base
const vitepress = join(site, 'node_modules/vitepress/bin/vitepress.js')
assert.ok(
  existsSync(vitepress),
  'Install the docs toolchain with pnpm --dir docs/site install --frozen-lockfile --ignore-scripts',
)
const assets = new Map([
  ['docs/api-0.1.json', 'api-0.1.json'],
  ['docs/benchmarks/0.1.0.json', 'comparison-0.1.0.json'],
  ['docs/benchmarks/0.1.0-local.json', 'comparison-0.1.0-local.json'],
  ['docs/site/icon.svg', 'icon.svg'],
  ['LICENSE', 'LICENSE.txt'],
  ['docs/site/NOTICE.txt', 'NOTICE.txt'],
])

// Keep GitHub Markdown as the single source for both languages. Remap links before
// VitePress parses them, including those from the root and the auth example.
const routes = new Map<string, string>()
for (const { slug, source, zhSource } of sections.flatMap((section) => section.items)) {
  routes.set(source + '.md', slug)
  routes.set((zhSource ?? source) + '.zh-CN.md', 'zh/' + slug)
}

function destination(source: string, href: string) {
  if (/^https:\/\//.test(href) || href.startsWith('#')) return href
  const [path, hash] = href.split('#')
  assert.ok(path && !path.includes(':') && !path.startsWith('/'), href)
  const rel = posix.normalize(posix.join(posix.dirname(source), decodeURIComponent(path)))
  assert.ok(!rel.startsWith('../'), href)
  const anchor = hash ? '#' + hash : ''
  const route = routes.get(rel)
  if (route) return '/' + route + '.md' + anchor
  if (assets.has(rel)) return '/' + assets.get(rel) + anchor
  const kind = statSync(join(root, rel)).isDirectory() ? 'tree' : 'blob'
  return `${repo}/${kind}/main/${rel}${anchor}`
}

function installs(body: string) {
  // Keep the plain npm instructions usable on GitHub and in Markdown downloads.
  const code = (manager: string, command: string) => `\`\`\`sh [${manager}]\n${command}\n\`\`\``
  const npm = 'npm install @redbao/better-mcp'
  const options = [
    code('npm', npm),
    ...['pnpm', 'yarn', 'bun'].map((manager) => code(manager, manager + ' add @redbao/better-mcp')),
  ]
  const last = npm + '\n```'
  assert.ok(body.includes(last), 'The quick start install command changed')
  return body.replace(last, '```\n\n::: code-group\n\n' + options.join('\n\n') + '\n\n:::')
}

const examples = middlewareExamples('en')
assert.deepEqual(examples, middlewareExamples('zh-CN'), 'The bilingual middleware downloads must match')
function middlewareGuide(body: string, zh: boolean) {
  for (const [name, source] of examples) {
    const block = '```ts\n' + source + '```'
    assert.ok(body.includes(block), name)
    const path = 'examples/middleware/' + name
    const label = (zh ? '下载 ' : 'Download ') + name
    body = body.replace(
      block,
      () => `${block}\n\n<a class="sample-file" href="${base}${path}" download="${name}">${label}</a>`,
    )
  }
  // Present the very same Markdown table as a switchable walkthrough. Without CSS
  // (or in a Markdown download) both sets of values are available side by side.
  const flow = marked.lexer(body).find((t) => t.type === 'table' && t.header[3]?.text.includes('x-locale'))
  assert.ok(flow, 'The greet example needs local and HTTP values')
  const controls = `<fieldset class="call-source">
  <legend>${zh ? '逐步查看 greet 的数据' : 'Follow the data through greet'}</legend>
  <label><input type="radio" name="source" value="local" checked> mcp.call</label>
  <label><input type="radio" name="source" value="http"> HTTP · x-locale: zh</label>
</fieldset>`
  body = body.replace(flow.raw, () => controls + '\n\n' + flow.raw)
  return '---\npageClass: middleware-guide\n---\n\n' + body
}

function markdown(source: string, slug: string) {
  const zh = slug.startsWith('zh/')
  let body = read(source)
  // Validate all original links, including the GitHub-only navigation line.
  const anchors = new Map<string, string>()
  const downloads = new Map<string, string>()
  marked.walkTokens(marked.lexer(body), (token) => {
    if (token.type === 'link' || token.type === 'image') {
      const url = destination(source, token.href)
      if (url.startsWith('/')) {
        const absolute = web + url.slice(1).replace(/\.md(?=#|$)/, '.html')
        downloads.set(token.raw, token.raw.replace('](' + token.href + ')', '](' + absolute + ')'))
      } else if (url !== token.href) {
        downloads.set(token.raw, token.raw.replace('](' + token.href + ')', '](' + url + ')'))
      }
      if (url !== token.href) anchors.set(token.raw, token.raw.replace('](' + token.href + ')', '](' + url + ')'))
    }
  })
  let raw = body
  for (const [before, after] of downloads) raw = raw.replaceAll(before, after)
  writeFileSync(join(src, 'public/markdown', slug + '.md'), raw)
  for (const [before, after] of anchors) body = body.replaceAll(before, after)
  // The site provides its own localized sidebars and language picker.
  body = body.replace(/^(# .+\n)\n\[[^\n]+ · \[[^\n]+\n/, '$1')
  if (slug.endsWith('overview')) body = body.replace(/^# better-mcp$/m, zh ? '# 项目概览' : '# Overview')
  if (slug.endsWith('getting-started')) body = installs(body)
  if (slug.endsWith('plugins')) body = middlewareGuide(body, zh)
  if (slug.endsWith('comparison')) {
    const path = (zh ? '../../' : '../') + '.vitepress/theme/BenchmarkExplorer.vue'
    body =
      `<script setup>\nimport BenchmarkExplorer from '${path}'\n</script>\n\n` +
      body.replace(/\n## /, '\n<BenchmarkExplorer />\n\n## ')
  }
  return body + `\n[${zh ? '查看本页源码' : 'View page source'}](${repo}/blob/main/${source})\n`
}

for (const dir of ['public/markdown/zh', 'public/zh', 'public/examples/middleware', 'zh'])
  mkdirSync(join(src, dir), { recursive: true })
for (const [name, source] of examples) writeFileSync(join(src, 'public/examples/middleware', name), source)
for (const [from, to] of assets) copyFileSync(join(root, from), join(src, 'public', to))
const study = JSON.parse(read('docs/benchmarks/0.1.0.json'))
assert.equal(study.field.samples, 405)
assert.equal(study.field.measured, 3852000)
assert.equal(study.field.host.sha256, study.sha256)
const { shared, low, bridge, bridgeSdk, single, hundred, split } = study.controls
const chart = {
  field: { groups: study.field.groups },
  controls: { shared, low, bridge, bridgeSdk, single, hundred, split },
}
writeFileSync(
  join(src, 'summary.json'),
  JSON.stringify(chart, (key, value) => {
    if (key === 'rounds' && Array.isArray(value)) return undefined
    if (['heapAfterGc', 'clientUs', 'utilization'].includes(key)) return undefined
    return value
  }),
)
for (const [source, slug] of routes) writeFileSync(join(src, slug + '.md'), markdown(source, slug))
for (const locale of ['', 'zh/']) {
  const description = locale
    ? '用 TypeScript 定义类型安全的 MCP 工具，在本地、HTTP 路由和 stdio 上复用。'
    : 'Build typed MCP tools for local calls, HTTP routes and stdio with one TypeScript definition.'
  const lang = locale ? 1 : 0
  const index = sections.map((section) => {
    const links = section.items.map(
      (page) => `- [${page.title[lang]}](${web}markdown/${locale}${page.slug}.md) — ${page.description[lang]}`,
    )
    return ['## ' + section.title[lang], '', ...links].join('\n')
  })
  writeFileSync(
    join(src, 'public', locale, 'llms.txt'),
    ['# better-mcp', '> ' + description, ...index].join('\n\n') + '\n',
  )
  const theme = (locale ? '../../' : '../') + '.vitepress/theme/Home.vue'
  writeFileSync(
    join(src, locale + 'index.md'),
    `---
layout: page
sidebar: false
aside: false
title: better-mcp · ${locale ? '用 TypeScript 定义 MCP 服务' : 'TypeScript MCP servers in a few lines'}
titleTemplate: false
description: ${description}
---
<script setup>
import Home from '${theme}'
</script>

<Home />
`,
  )
}
execFileSync(process.execPath, [vitepress, 'build'], { cwd: site, stdio: 'inherit' })

// Check the final HTML, including hash targets, locale routes and public downloads.
const files = [...routes.values(), 'index', 'zh/index'].map((name) => name + '.html')
const html = new Map(files.map((file) => [file, readFileSync(join(out, file), 'utf8')]))
// Public Markdown files are downloads. Do not index them as duplicate HTML pages.
const sitemap = readFileSync(join(out, 'sitemap.xml'), 'utf8')
const actualPages = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).sort()
const expectedPages = files.map((file) => web + file.replace(/index\.html$/, '')).sort()
assert.deepEqual(actualPages, expectedPages, 'The sitemap must list each public page exactly once')
// Keep the landing example, Markdown downloads and search results in sync.
const descriptions = new Set<string>()
for (const [file, content] of html) {
  const url = web + file.replace(/index\.html$/, '')
  assert.ok(content.includes(`rel="canonical" href="${url}"`), file + ' canonical')
  const description = content.match(/<meta name="description" content="([^"]+)"/)?.[1]
  assert.ok(description && !descriptions.has(description), file + ' needs a distinct description')
  descriptions.add(description)
  assert.ok(content.includes(`property="og:description" content="${description}"`), file + ' share description')
  if (file.endsWith('index.html')) {
    const sample = content
      .match(/<pre\b[^>]*>([\s\S]*?)<\/pre>/)?.[1]
      ?.replace(/<[^>]+>/g, '')
      .replaceAll('&#39;', "'")
      .replaceAll('&gt;', '>')
    const quickStart = read(file.startsWith('zh/') ? 'docs/quick-start.zh-CN.md' : 'docs/quick-start.md')
    assert.equal(sample, quickStart.match(/^```ts\n([\s\S]*?)\n```/m)?.[1], 'Home and quick start samples differ')
  }
}
let links = 0
for (const [file, content] of html) {
  const ids = [...content.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])
  assert.equal(new Set(ids).size, ids.length, `${file} contains duplicate IDs`)
  for (const match of content.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
    const href = match[1]!
    if (/^(?:https?:|data:|mailto:)/.test(href)) continue
    const url = new URL(href, 'https://docs.invalid' + base + file)
    assert.ok(url.pathname.startsWith(base), `${file} has an incorrect base path: ${href}`)
    let path = decodeURIComponent(url.pathname.slice(base.length))
    if (!path || path.endsWith('/')) path += 'index.html'
    assert.ok(existsSync(join(out, path)), `${file} → ${href}`)
    if (url.hash && html.has(path)) {
      const id = decodeURIComponent(url.hash.slice(1))
      assert.ok(html.get(path)!.includes(`id="${id}"`), `${file} → ${href}`)
    }
    links++
  }
}
console.log(`Verified ${files.length} localized pages and ${links} links in artifacts/site.`)
