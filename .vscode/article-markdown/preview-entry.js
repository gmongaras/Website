import katex from 'katex'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server.browser'
import { Shapes } from 'lucide-react'
import { macrosForShapes } from '../../src/katexMacros.js'

let showAll = true
const shapeIcon = renderToStaticMarkup(createElement(Shapes, { 'aria-hidden': true }))

const render = (math, visible) => {
  const source = math.dataset.shapeSource
  const displayMode = Boolean(math.closest('.katex-display'))
  const template = document.createElement('template')
  template.innerHTML = katex.renderToString(source, {
    displayMode,
    macros: macrosForShapes(visible),
    throwOnError: false,
  })
  math.innerHTML = template.content.querySelector('.katex').innerHTML
  math.dataset.shapeVisible = String(visible)
}

const updateButton = (button, visible, scope) => {
  const label = `${visible ? 'Hide' : 'Show'} shapes ${scope}`
  button.title = label
  button.setAttribute('aria-label', label)
  button.setAttribute('aria-pressed', String(visible))
  if (!button.dataset.shapeIcon) {
    button.innerHTML = shapeIcon
    button.dataset.shapeIcon = 'true'
  }
}

const placed = new WeakSet()

// VS Code scrolls to hidden lines too, and a hidden element reports position 0.
const placeOnSummary = (element, marker) => {
  if (placed.has(element)) return
  placed.add(element)
  const measure = element.getBoundingClientRect.bind(element)
  element.getBoundingClientRect = () => {
    let container = null
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (parent.matches('details.article-note:not([open])') && parent.querySelector(':scope > summary') !== element) {
        container = parent
      } else if (parent.matches('.article-code-block.collapsed')) {
        container = parent
      }
    }
    if (!container) return measure()

    const summary = container.matches('details')
      ? container.querySelector(':scope > summary')
      : container.querySelector(':scope > .article-code-header')
    if (!summary) return measure()

    const header = summary.getBoundingClientRect()
    const start = Number(summary.dataset.line)
    let after = container.nextElementSibling
    while (after && !after.dataset.line) after = after.nextElementSibling
    const span = Number(after?.dataset.line) - start
    const progress = span > 0 ? Math.min(1, Math.max(0, (Number(marker.dataset.line) - start) / span)) : 0
    // VS Code strips a code block's padding from its rectangle.
    const style = marker === element ? null : getComputedStyle(element)
    const top = parseFloat(style?.paddingTop) || 0
    const bottom = parseFloat(style?.paddingBottom) || 0
    return new DOMRect(header.x, header.top + header.height * progress - top, header.width, top + bottom)
  }
}

const placeHiddenLines = () => {
  document.querySelectorAll('details.article-note .code-line, .article-code-block pre code.code-line').forEach((marker) => {
    const isCode = marker.tagName === 'CODE' && marker.parentElement.tagName === 'PRE'
    placeOnSummary(isCode ? marker.parentElement : marker, marker)
  })
}

const enhance = () => {
  placeHiddenLines()
  const maths = [...document.querySelectorAll('.katex')].filter((math) => {
    const source = math.dataset.shapeSource || math.querySelector('annotation[encoding="application/x-tex"]')?.textContent
    if (!source || !/\\shape\s*\{/.test(source)) return false
    math.dataset.shapeSource = source
    return true
  })
  if (!maths.length) {
    document.querySelector('.article-shapes-global')?.remove()
    return
  }

  let globalButton = document.querySelector('.article-shapes-global')
  if (!globalButton) {
    globalButton = document.createElement('button')
    globalButton.type = 'button'
    globalButton.className = 'article-shapes-global'
    globalButton.addEventListener('click', () => {
      showAll = !showAll
      document.querySelectorAll('.katex[data-shape-source]').forEach((math) => {
        render(math, showAll)
        const button = math.closest('.katex-display')?.querySelector('.article-shapes-equation')
        if (button) updateButton(button, showAll, 'in this equation')
      })
      updateButton(globalButton, showAll, 'throughout article')
    })
    document.body.prepend(globalButton)
  }
  updateButton(globalButton, showAll, 'throughout article')

  maths.forEach((math) => {
    if (!math.dataset.shapeVisible) render(math, showAll)
    const display = math.closest('.katex-display')
    if (!display || display.querySelector('.article-shapes-equation')) return
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'article-shapes-equation'
    button.addEventListener('click', () => {
      const current = display.querySelector('.katex[data-shape-source]')
      if (!current) return
      const visible = current.dataset.shapeVisible !== 'true'
      render(current, visible)
      updateButton(button, visible, 'in this equation')
    })
    updateButton(button, math.dataset.shapeVisible === 'true', 'in this equation')
    display.append(button)
  })
}

const collapsedCodeBlocks = new Map()
const attachedCodeButtons = new WeakSet()
let previousCodeBlockCount = null

const codeBlockContent = (block) => JSON.stringify([
  block.querySelector('.article-code-language')?.textContent || '',
  block.querySelector('pre code')?.textContent || '',
])

const codeBlockKey = (block) => {
  const index = block.getAttribute('data-code-index')
  if (index !== null) return `index:${index}`

  const sourceLine = block.querySelector('pre')?.getAttribute('data-line')
    || block.querySelector('[data-line]')?.getAttribute('data-line')
    || block.querySelector('.article-code-header')?.nextElementSibling?.getAttribute('data-line')
  if (sourceLine) return `line:${sourceLine}`

  const code = block.querySelector('pre code')?.textContent || ''
  const language = block.querySelector('.article-code-language')?.textContent || ''
  return `code:${language}:${code.slice(0, 80)}`
}

const enhanceCodeBlocks = () => {
  const blocks = [...document.querySelectorAll('.article-code-block')]
  if (previousCodeBlockCount !== null && blocks.length !== previousCodeBlockCount) {
    const remaining = new Set(blocks)
    const moved = new Map()
    for (const content of collapsedCodeBlocks.values()) {
      const match = [...remaining].find((block) => codeBlockContent(block) === content)
      if (!match) continue
      moved.set(codeBlockKey(match), content)
      remaining.delete(match)
    }
    collapsedCodeBlocks.clear()
    moved.forEach((content, key) => collapsedCodeBlocks.set(key, content))
  }
  previousCodeBlockCount = blocks.length

  blocks.forEach((block) => {
    const key = codeBlockKey(block)
    if (collapsedCodeBlocks.has(key)) {
      collapsedCodeBlocks.set(key, codeBlockContent(block))
      block.classList.add('collapsed')
      const savedButton = block.querySelector('.article-code-toggle')
      savedButton?.setAttribute('aria-expanded', 'false')
      savedButton?.setAttribute('aria-label', 'Expand code')
      const savedArrow = savedButton?.querySelector('[aria-hidden="true"]')
      if (savedArrow && savedArrow.textContent !== '▶') savedArrow.textContent = '▶'
      const savedLabel = savedButton?.querySelector('.article-code-toggle-label')
      if (savedLabel && savedLabel.textContent !== 'Expand') savedLabel.textContent = 'Expand'
    }
  })

  document.querySelectorAll('.article-code-toggle').forEach((button) => {
    if (attachedCodeButtons.has(button)) return
    attachedCodeButtons.add(button)
    button.addEventListener('click', () => {
      const block = button.closest('.article-code-block')
      const collapsed = block.classList.toggle('collapsed')
      const key = codeBlockKey(block)
      if (collapsed) collapsedCodeBlocks.set(key, codeBlockContent(block))
      else collapsedCodeBlocks.delete(key)
      button.setAttribute('aria-expanded', String(!collapsed))
      button.setAttribute('aria-label', collapsed ? 'Expand code' : 'Collapse code')
      button.querySelector('[aria-hidden="true"]').textContent = collapsed ? '▶' : '▼'
      const label = button.querySelector('.article-code-toggle-label')
      if (label) label.textContent = collapsed ? 'Expand' : 'Collapse'
      window.dispatchEvent(new Event('resize'))
    })
  })
}

const start = () => {
  enhance()
  enhanceCodeBlocks()
  new MutationObserver(() => {
    enhance()
    enhanceCodeBlocks()
  }).observe(document.body, { childList: true, subtree: true })

  window.addEventListener('pageshow', refreshPreview)
  window.addEventListener('resize', enhance)
  window.addEventListener('vscode.markdown.updateContent', () => {
    enhance()
    enhanceCodeBlocks()
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshPreview()
  })
  window.addEventListener('focus', refreshPreview)
}

const refreshPreview = () => {
  enhance()
  enhanceCodeBlocks()
  window.dispatchEvent(new Event('resize'))
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
else start()