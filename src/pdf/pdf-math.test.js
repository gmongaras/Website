import assert from 'node:assert/strict'
import test from 'node:test'
import katex from 'katex'
import { createServer } from 'vite'
import { launchBrowser } from '../../scripts/launchBrowser.js'
import { macrosForShapes } from '../katexMacros.js'

test('PDF export excludes shape phantoms and includes underbraces', { timeout: 60000 }, async (context) => {
  let browser
  try {
    browser = await launchBrowser()
  } catch {
    context.skip('Chromium is unavailable')
    return
  }

  const server = await createServer({ server: { host: '127.0.0.1', port: 0 } })
  try {
    await server.listen()
    const origin = server.resolvedUrls.local[0]
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
    await page.goto(new URL('/robots.txt', origin).href, { waitUntil: 'domcontentloaded' })
    await page.addStyleTag({ url: new URL('/src/index.css?direct', origin).href })
    await page.addStyleTag({ url: new URL('/node_modules/katex/dist/katex.min.css', origin).href })

    const shapes = katex.renderToString(String.raw`\shape{H_t}{d_k,d_v}`, {
      displayMode: true,
      macros: macrosForShapes(true),
    })
    const braces = katex.renderToString(String.raw`\underbrace{qH}_{\text{past}}+\underbrace{qK^TV}_{\text{within block}}`, {
      displayMode: true,
    })
    const result = await page.evaluate(async ({ shapes, braces }) => {
      const { collectDrawOps } = await import('/src/pdf/drawOps.js')
      const container = document.createElement('div')
      container.className = 'pdf-paper'
      container.innerHTML = `<article class="pdf-article"><div class="pdf-block">${shapes}</div><div class="pdf-block">${braces}</div></article>`
      document.body.appendChild(container)
      const article = container.querySelector('article')
      const texts = collectDrawOps(article).ops.filter((op) => op.kind === 'text').map((op) => op.text)
      const phantom = article.querySelector('[style*="color:transparent"]')
      const computedPhantomColor = getComputedStyle(phantom).color
      let convertedBraces = 0
      const replaceWith = Element.prototype.replaceWith
      Element.prototype.replaceWith = function (...nodes) {
        if (this.matches('.katex .stretchy svg')) convertedBraces += 1
        return replaceWith.apply(this, nodes)
      }
      try {
        const { exportArticlePdf } = await import('/src/pdf/exportArticlePdf.js')
        const pdf = await exportArticlePdf({ article, fileName: 'math-test', returnBytes: true })
        return { texts, computedPhantomColor, convertedBraces, pdf }
      } finally {
        Element.prototype.replaceWith = replaceWith
        container.remove()
      }
    }, { shapes, braces })

    assert.notEqual(result.computedPhantomColor, 'rgba(0, 0, 0, 0)')
    assert.equal(result.texts.filter((text) => text === 'H').length, 2)
    assert.equal(result.texts.filter((text) => text === 'd').length, 2)
    assert.equal(result.texts.filter((text) => text === 'T').length, 1)
    assert.equal(result.convertedBraces, 6)
    assert.match(result.pdf, /^data:application\/pdf/)
    assert.equal(Buffer.from(result.pdf.split(',')[1], 'base64').subarray(0, 4).toString(), '%PDF')
  } finally {
    await server.close()
    await browser.close()
  }
})