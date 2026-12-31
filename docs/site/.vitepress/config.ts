import { defineConfig, type DefaultTheme } from 'vitepress'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { base, host, repo, sections } from './pages.ts'

const pages = sections.flatMap((section) => section.items)
const { version } = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../package.json'), 'utf8'))

function navigation(zh: boolean): DefaultTheme.Config {
  const tr = (en: string, cn: string) => (zh ? cn : en)
  const link = (slug: string) => (zh ? '/zh/' : '/') + slug
  const item = (slug: string, en: string, cn: string) => ({ text: tr(en, cn), link: link(slug) })
  return {
    nav: [
      item('getting-started', 'Docs', '文档'),
      item('api', 'API reference', 'API 参考'),
      item('comparison', 'Benchmarks', '性能对比'),
      {
        text: 'v' + version,
        items: [
          item('changelog', 'Changelog', '变更日志'),
          item('upgrade', 'Upgrade to 0.1', '升级到 0.1'),
          { text: 'npm', link: 'https://www.npmjs.com/package/@redbao/better-mcp' },
        ],
      },
    ],
    sidebar: sections.map((section) => ({
      text: tr(...section.title),
      items: section.items.map((page) => item(page.slug, ...page.title)),
    })),
    outline: { level: [2, 3], label: tr('On this page', '本页导航') },
    docFooter: { prev: tr('Previous page', '上一页'), next: tr('Next page', '下一页') },
    returnToTopLabel: tr('Back to top', '回到顶部'),
    sidebarMenuLabel: tr('Menu', '目录'),
    langMenuLabel: tr('Change language', '切换语言'),
    darkModeSwitchLabel: tr('Appearance', '外观'),
    lightModeSwitchTitle: tr('Switch to light theme', '使用浅色模式'),
    darkModeSwitchTitle: tr('Switch to dark theme', '使用深色模式'),
    footer: {
      message: `<a href="${base}LICENSE.txt">${tr('MIT License', 'MIT 许可证')}</a> · <a href="${base}NOTICE.txt">${tr('Third-party notices', '第三方许可')}</a>`,
    },
  }
}

export default defineConfig({
  title: 'better-mcp',
  description: 'Type-safe MCP tools for local calls, HTTP and stdio.',
  base,
  srcDir: 'generated',
  srcExclude: ['public/**'],
  outDir: '../../artifacts/site',
  router: { prefetchLinks: false },
  lang: 'en',
  cleanUrls: false,
  vite: { build: { emptyOutDir: true } },
  head: [['link', { rel: 'icon', type: 'image/svg+xml', href: base + 'icon.svg' }]],
  sitemap: { hostname: host + base },
  transformHead({ pageData }) {
    return pageData.isNotFound ? [['meta', { name: 'robots', content: 'noindex' }]] : []
  },
  transformPageData(pageData) {
    // Put the tags in page data so VitePress also updates them on client navigation.
    if (pageData.isNotFound) return
    const path = pageData.relativePath.replace(/index\.md$/, '').replace(/\.md$/, '.html')
    const en = path.replace(/^zh\//, '')
    const canonical = host + base + path
    const page = pages.find((p) => en === p.slug + '.html')
    const zh = path.startsWith('zh/')
    if (page) pageData.description = page.description[zh ? 1 : 0]
    pageData.frontmatter.head = [
      ...(pageData.frontmatter.head ?? []),
      ['link', { rel: 'canonical', href: canonical }],
      ['link', { rel: 'alternate', hreflang: 'en', href: host + base + en }],
      ['link', { rel: 'alternate', hreflang: 'zh-CN', href: host + base + 'zh/' + en }],
      ['link', { rel: 'alternate', hreflang: 'x-default', href: host + base + en }],
      ['meta', { property: 'og:url', content: canonical }],
      ['meta', { property: 'og:title', content: page ? pageData.title + ' · better-mcp' : pageData.title }],
      ['meta', { property: 'og:type', content: 'website' }],
      ['meta', { property: 'og:locale', content: zh ? 'zh_CN' : 'en_US' }],
      ['meta', { property: 'og:description', content: pageData.description }],
    ]
  },
  locales: {
    root: { label: 'English', lang: 'en', themeConfig: navigation(false) },
    zh: {
      label: '简体中文',
      lang: 'zh-CN',
      description: '本地调用、HTTP 和 stdio 共用的 TypeScript MCP 工具框架。',
      themeConfig: navigation(true),
    },
  },
  themeConfig: {
    logo: { src: '/icon.svg', alt: '' },
    socialLinks: [{ icon: 'github', link: repo }],
    search: {
      provider: 'local',
      options: {
        disableQueryPersistence: true,
        miniSearch: {
          options: {
            // Include Han bigrams so Chinese terms match without whitespace.
            tokenize: (value: string) =>
              (value.match(/[\p{Script=Han}]+|[\p{Letter}\p{Number}_]+/gu) ?? []).flatMap((word) =>
                /\p{Script=Han}/u.test(word) && word.length > 2
                  ? Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2))
                  : [word],
              ),
          },
        },
        locales: {
          zh: {
            translations: {
              button: { buttonText: '搜索文档', buttonAriaLabel: '搜索文档' },
              modal: {
                noResultsText: '没有找到相关内容',
                resetButtonTitle: '清除搜索',
                displayDetails: '显示详情',
                backButtonTitle: '返回',
                footer: { selectText: '选择', navigateText: '切换', closeText: '关闭' },
              },
            },
          },
        },
      },
    },
  },
  markdown: {
    theme: { light: 'github-light', dark: 'github-dark' },
    lineNumbers: false,
    config(md) {
      // The built-in language picker preserves the hash. Add the translated
      // heading's ID too so shared section links work even without JavaScript.
      const aliases = new Map<string, Map<string, string>>()
      function headings(relativePath: string) {
        const path = resolve(import.meta.dirname, '../generated', relativePath)
        return md
          .parse(readFileSync(path, 'utf8'), { relativePath, path })
          .filter((token) => token.type === 'heading_open')
      }
      for (const { slug } of pages) {
        const path = slug + '.md'
        const translated = 'zh/' + path
        const en = headings(path),
          zh = headings(translated)
        if (en.map((h) => h.tag).join() !== zh.map((h) => h.tag).join()) {
          throw new Error('Check the bilingual heading order in ' + slug)
        }
        const links = new Map<string, string>()
        en.forEach((heading, i) => {
          const original = heading.attrGet('id')
          const translation = zh[i]!.attrGet('id')
          if (original && translation && original !== translation) links.set(original, translation)
        })
        aliases.set(path, links)
        aliases.set(translated, new Map([...links].map(([a, b]) => [b, a])))
      }
      md.renderer.rules.heading_open = (tokens, idx, opts, env, self) => {
        const id = aliases.get(env.relativePath)?.get(tokens[idx]!.attrGet('id') ?? '')
        const alias = id
          ? `<span class="translated-anchor" id="${md.utils.escapeHtml(id)}" aria-hidden="true"></span>`
          : ''
        return self.renderToken(tokens, idx, opts) + alias
      }
    },
  },
})
