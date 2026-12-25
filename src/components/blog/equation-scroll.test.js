import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import autoprefixer from 'autoprefixer'
import katex from 'katex'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { launchBrowser } from '../../../scripts/launchBrowser.js'
import { macrosForShapes } from '../../katexMacros.js'

test('equations pass vertical wheel input to the page and retain horizontal scrolling', { timeout: 60000 }, async (context) => {
  let browser
  try {
    browser = await launchBrowser()
  } catch {
    context.skip('Chromium is unavailable')
    return
  }

  try {
    const sourceCss = await readFile('src/index.css', 'utf8')
    const siteCss = await postcss([tailwindcss(), autoprefixer()]).process(sourceCss, { from: 'src/index.css' })
    const katexCss = await readFile('node_modules/katex/dist/katex.min.css', 'utf8')
    const expressions = [
      String.raw`O = QK^TV`,
      String.raw`\shape{H_t}{d_k,d_v}=\shape{H_{t-1}}{d_k,d_v}+\shape{k_t^T}{d_k,1}\shape{v_t}{1,d_v}`,
      String.raw`\shape{O_{t:t+B}}{B,d_v}=\shape{Q_{t:t+B}}{B,d_k}\shape{H_t}{d_k,d_v}+[\shape{Q_{t:t+B}}{B,d_k}\shape{K_{t:t+B}^T}{d_k,B}]\shape{V_{t:t+B}}{B,d_v}+\shape{Q_{t:t+B}}{B,d_k}\shape{H_t}{d_k,d_v}+\shape{Q_{t:t+B}}{B,d_k}\shape{H_t}{d_k,d_v}`,
    ]
    const equationsHtml = expressions.map((expression, index) => {
      const math = katex.renderToString(expression, { displayMode: true, macros: macrosForShapes(true) })
      const shapeClass = index ? 'equation-with-shapes' : ''
      return `<div class="equation ${shapeClass}"><div class="equation-body"><div class="equation-content"><div class="equation-content-inner">${math}</div></div></div></div>`
    }).join('')
    for (const width of [375, 1200]) {
      const page = await browser.newPage({ viewport: { width, height: 700 } })
      await page.setContent(`<style>${katexCss}\n${siteCss.css}\nhtml,body{scroll-behavior:auto}</style><div id="root"><div style="height:800px"></div>${equationsHtml}<div style="height:1500px"></div></div>`)
      const equations = page.locator('.equation')
      const count = await equations.count()
      assert.equal(count, expressions.length)
      let horizontalCount = 0

      for (let index = 0; index < count; index += 1) {
        const body = equations.nth(index).locator('.equation-body')
        await body.scrollIntoViewIfNeeded()
        await body.hover()
        const before = await body.evaluate((element) => ({
          page: scrollY,
          top: element.scrollTop,
          horizontal: element.scrollWidth - element.clientWidth,
          overscroll: getComputedStyle(element).overscrollBehaviorY,
        }))
        const attemptedScroll = await body.evaluate((element) => { element.scrollTop = 100; return element.scrollTop })
        assert.equal(attemptedScroll, 0, `equation ${index} has a vertical scroll range at ${width}px`)
        await page.mouse.wheel(0, 120)
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        const after = await body.evaluate((element) => ({ page: scrollY, top: element.scrollTop }))
        assert.equal(after.top, before.top, `equation ${index} scrolled vertically at ${width}px`)
        assert.ok(after.page > before.page, `equation ${index} trapped vertical scrolling at ${width}px`)
        assert.equal(before.overscroll, 'auto')
        await page.mouse.wheel(0, -120)
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        const afterUp = await body.evaluate((element) => ({ page: scrollY, top: element.scrollTop }))
        assert.equal(afterUp.top, before.top, `equation ${index} scrolled vertically upward at ${width}px`)
        assert.ok(afterUp.page < after.page, `equation ${index} trapped upward scrolling at ${width}px`)
        if (before.horizontal > 2) {
          const left = await body.evaluate((element) => { element.scrollLeft = 50; return element.scrollLeft })
          assert.ok(left > 0, `equation ${index} cannot scroll horizontally`)
          horizontalCount += 1
        }
      }

      if (width === 375) {
        assert.ok(horizontalCount > 0)
        const body = equations.last().locator('.equation-body')
        const fitted = await body.evaluate((element) => {
          const content = element.querySelector('.equation-content')
          const inner = element.querySelector('.equation-content-inner')
          const scale = element.clientWidth / inner.scrollWidth
          content.style.width = `${inner.scrollWidth * scale}px`
          content.style.height = `${inner.scrollHeight * scale}px`
          inner.style.transform = `scale(${scale})`
          inner.style.transformOrigin = 'top left'
          element.classList.add('equation-body-fitted')
          element.scrollTop = 100
          return { scale, scrollTop: element.scrollTop }
        })
        assert.ok(fitted.scale < 1)
        assert.equal(fitted.scrollTop, 0, 'fitted equation has a vertical scroll range')
      }
      const clipped = await equations.locator('.katex-display').evaluateAll((displays) => displays.flatMap((display, index) => {
        const bounds = display.getBoundingClientRect()
        return [...display.querySelectorAll('.katex-html [style*="color:royalblue"] .mopen')].filter((label) => {
          const labelBounds = label.getBoundingClientRect()
          return labelBounds.top < bounds.top - 0.5 || labelBounds.bottom > bounds.bottom + 0.5
        }).map(() => index)
      }))
      assert.deepEqual(clipped, [], `shape labels are clipped at ${width}px`)
      await page.close()
    }
  } finally {
    await browser.close()
  }
})