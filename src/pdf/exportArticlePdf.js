// Exports a blog article as a text-based PDF, without the print dialog.
//
// The article is cloned off-screen at the printable page width and laid out by
// the browser. That layout is then read back and replayed as real PDF text,
// vector rectangles and embedded images, so the result stays selectable,
// searchable and sharp at any zoom.

import { nextPaint } from '../lib/dom.js'
import { svg2pdf } from 'svg2pdf.js'
import { collectDrawOps } from './drawOps.js'
import { embedKatexFonts, toWinAnsi } from './fonts.js'
import { collectBlocks, computePageBreaks } from './pagination.js'
import { CONTENT_PX, MARGIN, MM_PER_PX, PT_PER_PX } from './page.js'

const waitForImages = (root, timeoutMs = 20000) => {
  const pending = Array.from(root.querySelectorAll('img'))
    .map((img) => img.complete
      ? (img.decode ? img.decode().catch(() => {}) : Promise.resolve())
      : new Promise((resolve) => {
        img.addEventListener('load', resolve, { once: true })
        img.addEventListener('error', resolve, { once: true })
      }))

  if (!pending.length) return Promise.resolve()

  let timeout
  return Promise.race([
    Promise.all(pending),
    new Promise((resolve) => { timeout = setTimeout(resolve, timeoutMs) }),
  ]).finally(() => clearTimeout(timeout))
}

// List markers are painted by the browser rather than being real nodes, so they
// are replaced with text that the DOM walk can actually see.
const materialiseListMarkers = (root) => {
  for (const list of root.querySelectorAll('ul, ol')) {
    const ordered = list.tagName === 'OL'
    const first = Number(list.getAttribute('start') || 1)
    list.style.listStyle = 'none'

    let index = first
    for (const item of list.children) {
      if (item.tagName !== 'LI') continue

      item.style.position = 'relative'
      const marker = document.createElement('span')
      marker.textContent = ordered ? `${index}.` : '\u2022'
      marker.style.cssText = 'position:absolute;left:-1.5em;top:0;width:1.5em'
      item.insertBefore(marker, item.firstChild)
      index += 1
    }
  }
}

const fitDisplayEquations = (root) => {
  const availableWidth = CONTENT_PX.width - 8

  for (const display of root.querySelectorAll('.katex-display')) {
    const math = display.querySelector('.katex')
    if (!math) continue

    const width = math.getBoundingClientRect().width
    if (width <= availableWidth) continue

    const size = parseFloat(getComputedStyle(math).fontSize)
    if (!size) continue

    math.style.setProperty('font-size', `${size * availableWidth / width}px`, 'important')
  }
}

const buildOffscreenClone = (article) => {
  const container = document.createElement('div')
  container.className = 'pdf-paper'
  container.setAttribute('aria-hidden', 'true')
  container.style.cssText = [
    'position:absolute',
    'top:0',
    'left:-100000px',
    `width:${CONTENT_PX.width}px`,
    'background:#ffffff',
    'pointer-events:none',
  ].join(';')

  const clone = article.cloneNode(true)
  clone.querySelectorAll('.no-print').forEach((node) => node.remove())
  for (const node of [clone, ...clone.querySelectorAll('[id]')]) {
    if (!node.id) continue
    node.dataset.pdfTargetId = node.id
    node.removeAttribute('id')
  }
  clone.querySelectorAll('img').forEach((img) => {
    img.loading = 'eager'
    img.style.opacity = '1'
  })
  materialiseListMarkers(clone)

  container.appendChild(clone)
  document.body.appendChild(container)
  return { container, clone }
}

const replaceExtensibleDelimiters = async (root) => {
  const delimiters = [...root.querySelectorAll('.katex .delimsizing.mult svg, .katex .sqrt svg, .katex .stretchy svg')]

  await Promise.all(delimiters.map(async (svg) => {
    const box = svg.getBoundingClientRect()
    if (box.width <= 0 || box.height <= 0) return

    const copy = svg.cloneNode(true)
    copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    copy.setAttribute('width', `${Math.ceil(box.width * 4)}px`)
    copy.setAttribute('height', `${Math.ceil(box.height * 4)}px`)

    const sourceNodes = [svg, ...svg.querySelectorAll('*')]
    const copyNodes = [copy, ...copy.querySelectorAll('*')]
    sourceNodes.forEach((source, index) => {
      const style = getComputedStyle(source)
      const target = copyNodes[index]
      if (style.fill !== 'none') target.setAttribute('fill', style.fill)
      if (style.stroke !== 'none') target.setAttribute('stroke', style.stroke)
      if (style.strokeWidth !== '0px') target.setAttribute('stroke-width', style.strokeWidth)
      if (style.strokeLinecap !== 'butt') target.setAttribute('stroke-linecap', style.strokeLinecap)
      if (style.strokeLinejoin !== 'miter') target.setAttribute('stroke-linejoin', style.strokeLinejoin)
      if (style.fillRule !== 'nonzero') target.setAttribute('fill-rule', style.fillRule)
      target.setAttribute('opacity', style.opacity)
    })

    const image = new Image()
    image.alt = ''
    image.setAttribute('aria-hidden', 'true')
    image.dataset.pdfDelimiter = 'true'
    image.style.cssText = [
      'display:inline-block',
      `width:${box.width}px`,
      `height:${box.height}px`,
      `vertical-align:${getComputedStyle(svg).verticalAlign}`,
      'max-width:none',
      'max-height:none',
    ].join(';')
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`

    try {
      await image.decode()
      svg.replaceWith(image)
      const shifted = image.getBoundingClientRect()
      image.style.position = 'relative'
      image.style.top = `${box.top - shifted.top}px`
    } catch {
      // Leave the original SVG untouched if this browser cannot decode it.
    }
  }))
}

const imageCache = new Map()

// Images are embedded as-is where possible so nothing is re-compressed.
const encodeImage = async (element) => {
  const src = element.currentSrc || element.src
  if (imageCache.has(src)) return imageCache.get(src)

  const encode = async () => {
    let blob = null
    try {
      const response = await fetch(src)
      blob = await response.blob()
      if (blob.type === 'image/svg+xml') {
        const svgText = await blob.text()
        if (/<image\b/i.test(svgText)) {
          const fallbackSource = src.replace(/\.svg(?=([?#]|$))/i, '.png')
          if (fallbackSource !== src) {
            blob = await (await fetch(fallbackSource)).blob()
          }
        } else {
          const document = new DOMParser().parseFromString(svgText, 'image/svg+xml')
          const svg = document.documentElement
          if (svg?.tagName?.toLowerCase() === 'svg') {
            for (const image of svg.querySelectorAll('image')) {
              const href = image.getAttribute('href')
                || image.getAttributeNS('http://www.w3.org/1999/xlink', 'href')
                || image.getAttribute('xlink:href')
              if (href) image.setAttribute('href', href)
            }
            return { svg }
          }
        }
      }
      if (blob.type === 'image/png' || blob.type === 'image/jpeg') {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result)
          reader.onerror = reject
          reader.readAsDataURL(blob)
        })
        return { dataUrl, format: blob.type === 'image/png' ? 'PNG' : 'JPEG' }
      }
    } catch {
      // Fall through to rasterising whatever the browser managed to decode.
    }

    const canvas = document.createElement('canvas')
    const box = element.getBoundingClientRect()
    canvas.width = Math.max(1, Math.ceil(element.naturalWidth || box.width * 2))
    canvas.height = Math.max(1, Math.ceil(element.naturalHeight || box.height * 2))
    if (!canvas.width || !canvas.height) return null

    const ctx = canvas.getContext('2d')
    ctx.drawImage(element, 0, 0, canvas.width, canvas.height)
    return { dataUrl: canvas.toDataURL('image/png'), format: 'PNG' }
  }

  const promise = encode().catch(() => null)
  imageCache.set(src, promise)
  return promise
}

const setFillColor = (pdf, color) => pdf.setFillColor(color.r, color.g, color.b)

const drawText = (pdf, op, y, katexFonts) => {
  const size = op.sizePx * PT_PER_PX
  if (size <= 0) return

  if (op.katex) {
    const fontName = katexFonts.get(`${op.family}|${op.variant}`)
    if (!fontName) return
    pdf.setFont(fontName, 'normal')
  } else {
    const mono = /mono|courier|consolas|menlo/i.test(op.family)
    pdf.setFont(mono ? 'courier' : 'helvetica', op.variant === 'regular' ? 'normal' : op.variant)
  }

  pdf.setFontSize(size)
  pdf.setTextColor(op.color.r, op.color.g, op.color.b)

  const text = op.katex ? op.text : toWinAnsi(op.text)
  const x = MARGIN.left + op.x * MM_PER_PX
  const targetWidth = op.width * MM_PER_PX

  // Nudge letter spacing so each run occupies exactly the width the browser
  // measured. Keeps runs from drifting out of their column.
  let charSpace = 0
  if (text.length > 1 && targetWidth > 0) {
    const naturalWidth = pdf.getTextWidth(text)
    const delta = targetWidth - naturalWidth
    if (Math.abs(delta) < targetWidth * 0.25) {
      charSpace = delta / (text.length - 1)
    }
  }

  if (charSpace) pdf.setCharSpace(charSpace)
  pdf.text(text, x, y, { baseline: 'alphabetic' })
  if (charSpace) pdf.setCharSpace(0)

  if (op.underline) {
    const thickness = Math.max(0.12, op.sizePx * 0.05 * MM_PER_PX)
    setFillColor(pdf, op.color)
    pdf.rect(x, y + op.sizePx * 0.12 * MM_PER_PX, targetWidth, thickness, 'F')
  }
}

export const exportArticlePdf = async ({ article, fileName, onProgress, returnBytes = false }) => {
  const report = (value) => onProgress && onProgress(Math.min(1, Math.max(0, value)))

  report(0.02)
  const { jsPDF } = await import('jspdf')

  const { container, clone } = buildOffscreenClone(article)

  try {
    if (document.fonts?.ready) await document.fonts.ready
    await nextPaint()
    fitDisplayEquations(clone)
    await replaceExtensibleDelimiters(clone)
    await waitForImages(clone)
    if (document.fonts?.ready) await document.fonts.ready
    await nextPaint()
    report(0.1)

    const totalHeight = clone.getBoundingClientRect().height
    if (totalHeight < 1) throw new Error('The article has no measurable content to export')

    const breaks = computePageBreaks(collectBlocks(clone), totalHeight)
    const pageCount = breaks.length - 1

    const { ops, katexFaces } = collectDrawOps(clone)
    const rootTop = clone.getBoundingClientRect().top
    const destinations = new Map()
    for (const element of clone.querySelectorAll('[data-pdf-target-id]')) {
      destinations.set(
        element.dataset.pdfTargetId,
        element.getBoundingClientRect().top - rootTop,
      )
    }
    const slug = new URLSearchParams(window.location.search).get('post')
      || window.location.hash.match(/^#?blog\/([^/]+)/)?.[1]
    const articlePath = slug ? `/blog/${slug}/` : window.location.pathname
    const normalizePath = (path) => path.replace(/\/+$/, '') || '/'
    report(0.35)

    const pdf = new jsPDF({
      unit: 'mm',
      format: 'a4',
      orientation: 'portrait',
      compress: true,
      putOnlyUsedFonts: true,
    })
    pdf.setProperties({ title: fileName })

    const katexFonts = await embedKatexFonts(pdf, katexFaces)
    report(0.5)

    const images = new Map()
    await Promise.all(ops
      .filter((op) => op.kind === 'image')
      .map(async (op) => images.set(op, await encodeImage(op.element))))
    report(0.6)

    // Each operation belongs to the page its top edge falls on.
    const pageOf = (top) => {
      let low = 0
      let high = pageCount - 1

      while (low < high) {
        const middle = Math.ceil((low + high) / 2)
        if (top >= breaks[middle] - 0.5) low = middle
        else high = middle - 1
      }

      return low
    }

    const buckets = Array.from({ length: pageCount }, () => [])
    for (const op of ops) {
      if (op.kind !== 'rect') {
        buckets[pageOf(op.y)].push(op)
        continue
      }

      // A code panel can now flow across a break, so the fill and borders
      // around it are repeated on every page they reach into.
      for (let page = pageOf(op.y); page <= pageOf(op.y + op.h); page += 1) {
        if (op.y < breaks[page + 1] && op.y + op.h > breaks[page]) buckets[page].push(op)
      }
    }

    for (let page = 0; page < pageCount; page += 1) {
      if (page > 0) pdf.addPage()
      const pageTop = breaks[page]
      const pageBottom = breaks[page + 1]

      for (const op of buckets[page]) {
        const y = MARGIN.top + (op.y - pageTop) * MM_PER_PX
        const x = MARGIN.left + op.x * MM_PER_PX

        if (op.kind === 'rect') {
          const top = Math.max(op.y, pageTop)
          const bottom = Math.min(op.y + op.h, pageBottom)
          const h = (bottom - top) * MM_PER_PX
          if (h <= 0.01) continue

          setFillColor(pdf, op.color)
          const w = op.w * MM_PER_PX
          const trimmed = top > op.y + 0.01 || bottom < op.y + op.h - 0.01
          const yTop = MARGIN.top + (top - pageTop) * MM_PER_PX

          // Rounding only survives while both ends of the shape are intact.
          if (op.radius > 0 && !trimmed) {
            const r = Math.min(op.radius * MM_PER_PX, w / 2, h / 2)
            pdf.roundedRect(x, yTop, w, h, r, r, 'F')
          } else {
            pdf.rect(x, yTop, w, h, 'F')
          }
        } else if (op.kind === 'image') {
          const image = images.get(op)
          if (image?.svg) {
            await svg2pdf(image.svg, pdf, {
              x,
              y,
              width: op.w * MM_PER_PX,
              height: op.h * MM_PER_PX,
              loadImages: true,
            })
          } else if (image) {
            pdf.addImage(image.dataUrl, image.format, x, y, op.w * MM_PER_PX, op.h * MM_PER_PX, undefined, 'FAST')
          }
        } else if (op.kind === 'link') {
          const linkUrl = new URL(op.url, window.location.href)
          let targetId = linkUrl.hash.slice(1)
          try {
            targetId = decodeURIComponent(targetId)
          } catch {
            // Keep the undecoded fragment if it contains malformed escapes.
          }
          const sameArticle = linkUrl.origin === window.location.origin
            && normalizePath(linkUrl.pathname) === normalizePath(articlePath)
          const destinationY = sameArticle
            ? destinations.get(targetId)
            : undefined

          if (destinationY !== undefined) {
            const destinationPage = pageOf(destinationY)
            const destinationTop = MARGIN.top
              + (destinationY - breaks[destinationPage]) * MM_PER_PX
            pdf.link(x, y, op.w * MM_PER_PX, op.h * MM_PER_PX, {
              pageNumber: destinationPage + 1,
              top: destinationTop,
            })
          } else {
            pdf.link(x, y, op.w * MM_PER_PX, op.h * MM_PER_PX, { url: op.url })
          }
        } else if (op.kind === 'text') {
          drawText(pdf, op, y, katexFonts)
        }
      }

      report(0.6 + 0.38 * ((page + 1) / pageCount))
    }

    if (returnBytes) {
      report(1)
      return pdf.output('datauristring')
    }

    pdf.save(`${fileName}.pdf`)
    report(1)
  } finally {
    container.remove()
  }
}
