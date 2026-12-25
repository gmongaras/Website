const assert = require('node:assert/strict')
const test = require('node:test')
const path = require('node:path')
const { activate } = require('./extension')
const { preparePreviewMarkdown } = require('./prepare')

test('maps code environment lines inside a note to their source lines', () => {
  const source = [
    'before',
    ':::note Example',
    '\\begin{code}{python}',
    'first = 1',
    'second = 2',
    '\\end{code}',
    ':::',
    'after',
  ].join('\n')
  const { content, sourceLineMap } = preparePreviewMarkdown(source, true)
  const lines = content.split('\n')

  for (const [text, expected] of [
    ['```python', 2],
    ['first = 1', 3],
    ['second = 2', 4],
    ['```', 5],
    [':::', 6],
    ['after', 7],
  ]) {
    assert.equal(sourceLineMap[lines.indexOf(text)], expected, text)
  }
})

test('places the note source marker on its summary', () => {
  const md = {
    block: { ruler: { before() {} } },
    renderer: { rules: {}, renderAttrs: () => ' class="code-line" data-line="1"' },
    renderInline: (value) => value,
    parse: () => [],
  }
  activate().extendMarkdownIt(md)
  assert.equal(
    md.renderer.rules.sidenote_open([{ info: 'Example' }], 0),
    '<details class="article-note"><summary class="code-line" data-line="1">Example</summary>\n',
  )
})

test('assigns code block identities independently for each parse', () => {
  const fence = (info) => ({
    type: 'fence',
    info,
    map: [0, 1],
    attrSet() {},
  })
  const first = [fence('python'), fence('')]
  const second = [fence('javascript')]
  const batches = [first, second]
  const md = {
    block: { ruler: { before() {} } },
    renderer: { rules: { fence: () => '<pre><code></code></pre>' } },
    utils: { escapeHtml: (value) => value },
    parse: () => batches.shift(),
  }
  activate().extendMarkdownIt(md)
  md.parse('first', {})
  md.parse('second', {})
  assert.deepEqual(first.map((token) => token.meta.articleCodeIndex), [0, 1])
  assert.deepEqual(second.map((token) => token.meta.articleCodeIndex), [0])
  assert.match(md.renderer.rules.fence(first, 1, {}, {}, {}), /data-code-index="1"/)
})

test('renders bbm vector one as the distinct double-struck digit', async () => {
  const katex = require('katex')
  const { katexMacros } = await import('../../src/katexMacros.js')
  const settings = JSON.parse(
    require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'settings.json'), 'utf8')
      .replace(/^\s*\/\/.*$/gm, ''),
  )
  const previewMacros = settings['markdown.math.macros']
  assert.equal(previewMacros['\\mathbbm'], katexMacros['\\mathbbm'])

  for (const macros of [katexMacros, previewMacros]) {
    const html = katex.renderToString(String.raw`A+\mathbbm{1}B`, {
      throwOnError: true,
      macros: { ...macros },
    })
    const glyph = html.match(/<span class="mord">([^<]+)<\/span>/)?.[1]
    assert.equal(glyph?.codePointAt(0), 0x1d7d9)
    assert.match(html, /<span class="mord mathnormal"[^>]*>B<\/span>/)
  }
})

test('code blocks remain responsive and collapsed across preview updates', { timeout: 15000 }, async (context) => {
  const { launchBrowser } = await import('../../scripts/launchBrowser.js')
  let browser
  try {
    browser = await launchBrowser()
  } catch {
    context.skip('Chromium is unavailable')
    return
  }

  const deadline = (promise) => Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Preview event loop stalled')), 3000)),
  ])
  try {
    const page = await browser.newPage()
    const block = '<div class="article-code-block" data-code-index="0"><div class="article-code-header"><button class="article-code-toggle" aria-label="Collapse code" aria-expanded="true"><span aria-hidden="true">▼</span><span class="article-code-toggle-label">Collapse</span></button></div><pre><code class="code-line" data-line="20">line 1\nline 2\n</code></pre></div>'
    await page.setContent(`<style>.collapsed pre{display:none}</style><main>${block}</main>`)
    await page.addScriptTag({ path: path.join(__dirname, 'preview.js') })
    await deadline(page.evaluate(() => document.querySelector('.article-code-toggle').click()))
    await deadline(page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve))))
    assert.equal(await page.locator('.article-code-toggle').getAttribute('aria-expanded'), 'false')
    const geometry = await deadline(page.evaluate(() => ({
      header: document.querySelector('.article-code-header').getBoundingClientRect().top,
      code: document.querySelector('pre').getBoundingClientRect().top,
    })))
    assert.equal(geometry.code, geometry.header)

    await deadline(page.evaluate((html) => {
      document.querySelector('main').innerHTML = html
      window.dispatchEvent(new CustomEvent('vscode.markdown.updateContent'))
    }, block))
    await deadline(page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve))))
    assert.equal(await page.locator('.article-code-toggle').getAttribute('aria-expanded'), 'false')
    await deadline(page.evaluate(() => {
      const button = document.querySelector('.article-code-toggle')
      button.setAttribute('aria-label', 'Collapse code')
      button.setAttribute('aria-expanded', 'true')
      button.querySelector('.article-code-toggle-label').textContent = 'Collapse'
      window.dispatchEvent(new CustomEvent('vscode.markdown.updateContent'))
    }))
    assert.equal(await page.locator('.article-code-toggle').getAttribute('aria-expanded'), 'false')
    await deadline(page.evaluate(() => document.querySelector('.article-code-toggle').click()))
    await deadline(page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve))))
    assert.equal(await page.locator('.article-code-toggle').getAttribute('aria-expanded'), 'true')

    await deadline(page.evaluate(() => document.querySelector('.article-code-toggle').click()))
    await deadline(page.evaluate((html) => {
      const inserted = html.replace('data-line="20">line 1', 'data-line="5">new code')
      const shifted = html.replace('data-code-index="0"', 'data-code-index="1"')
      document.querySelector('main').innerHTML = inserted + shifted
      window.dispatchEvent(new CustomEvent('vscode.markdown.updateContent'))
    }, block))
    await deadline(page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve))))
    assert.equal(await page.locator('.article-code-toggle').nth(0).getAttribute('aria-expanded'), 'true')
    assert.equal(await page.locator('.article-code-toggle').nth(1).getAttribute('aria-expanded'), 'false')

    await deadline(page.evaluate((html) => {
      document.querySelector('main').innerHTML = html
      window.dispatchEvent(new CustomEvent('vscode.markdown.updateContent'))
    }, block))
    await deadline(page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve))))
    assert.equal(await page.locator('.article-code-toggle').getAttribute('aria-expanded'), 'false')
  } finally {
    await browser.close()
  }
})