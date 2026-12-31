const zh = document.documentElement.lang === 'zh-CN'
for (const button of document.querySelectorAll('figure button')) {
  if (!navigator.clipboard?.writeText) break
  button.hidden = false
  button.addEventListener('click', async () => {
    const code = button.closest('figure').querySelector('code')
    try {
      await navigator.clipboard.writeText(code.textContent)
      button.textContent = zh ? '已复制' : 'Copied'
    } catch {
      const range = document.createRange()
      range.selectNodeContents(code)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      button.textContent = zh ? '已选中' : 'Selected'
    }
    setTimeout(() => { button.textContent = zh ? '复制' : 'Copy' }, 1600)
  })
}

const sections = [...document.querySelectorAll('aside a')].map(link => ({
  link, heading: document.getElementById(decodeURIComponent(link.hash.slice(1))),
}))
let current
function updateSection() {
  const next = sections.findLast(s => s.heading.getBoundingClientRect().top <= 125)?.link
  if (next === current) return
  current?.removeAttribute('aria-current')
  current = next
  current?.setAttribute('aria-current', 'location')
}
window.addEventListener('scroll', updateSection, { passive: true })
updateSection()
