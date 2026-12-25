import { Children, isValidElement, memo, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import katex from 'katex'
import { ChevronRight, Shapes, ZoomIn, ZoomOut } from 'lucide-react'
import 'katex/dist/katex.min.css'
import { macrosForShapes } from '../../katexMacros'
import { getYoutubeVideoId, normalizeLegacyMarkdown, splitHeadingLabel } from '../../lib/markdown'
import { isPlainClick, revealArticleTarget } from '../../lib/dom'
import { PrintModeContext } from '../PrintModeContext'
import { ShapeVisibilityContext } from '../ShapeVisibilityContext'
import CodeBlock from './CodeBlock'
import Figure from './Figure'
import YouTubeEmbed from './YouTubeEmbed'

const previewClosers = new Map()

const HEADING_CLASSES = {
  1: 'text-3xl font-bold mt-8 mb-6 text-white',
  2: 'text-2xl font-bold mt-8 mb-4 text-white',
  3: 'text-xl font-bold mt-8 mb-4 text-white',
}

const MarkdownImage = ({ src, alt, title }) => (
  <Figure alt={alt || ''} src={src} caption={title} />
)

// An image on its own line is parsed as a paragraph containing an image. The
// wrapping <p> is dropped so the figure keeps its own block spacing.
const MarkdownParagraph = ({ children }) => (
  Children.count(children) === 1 && isValidElement(children) && children.type === MarkdownImage
    ? children
    : <p className="mb-4 text-white/90 leading-relaxed">{children}</p>
)

const stripExplicitId = (children) => {
  const list = Children.toArray(children)
  for (let index = list.length - 1; index >= 0; index -= 1) {
    if (typeof list[index] !== 'string') continue
    list[index] = list[index].replace(/\s*\{#[A-Za-z0-9_-]+\}\s*$/, '')
    if (!list[index]) list.splice(index, 1)
    break
  }
  return list
}

const MarkdownHeading = ({ level, children }) => {
  const text = Children.toArray(children)
    .map((child) => (typeof child === 'string' ? child : ''))
    .join('')
  const label = splitHeadingLabel(text)
  const Tag = `h${level}`

  return (
    <Tag id={label.slug} className={`${HEADING_CLASSES[level]} scroll-mt-24`}>
      {label.explicit ? stripExplicitId(children) : children}
    </Tag>
  )
}

const ReferencePreview = ({ target, label, id, anchorRef, onPointerEnter, onPointerLeave }) => {
  const previewRef = useRef(null)

  useLayoutEffect(() => {
    const preview = previewRef.current
    if (!preview) return undefined

    const equation = target.classList.contains('equation')
    const source = equation ? target.querySelector('.equation-body') : target
    if (!source) return undefined

    const clone = source.cloneNode(true)
    clone.removeAttribute('id')
    clone.querySelectorAll('[id]').forEach((element) => element.removeAttribute('id'))
    clone.querySelectorAll('a').forEach((link) => link.replaceWith(document.createTextNode(link.textContent || '')))
    preview.querySelector('.reference-preview-content').replaceChildren(clone)

    const forwardWheel = (event) => {
      if (!event.deltaY) return
      event.preventDefault()
      const scroller = document.scrollingElement
      scroller.scrollTo({ top: scroller.scrollTop + event.deltaY, behavior: 'instant' })
    }

    const position = () => {
      const anchorRect = anchorRef.current?.getBoundingClientRect()
      if (!anchorRect) return

      const previewRect = preview.getBoundingClientRect()
      const left = Math.min(
        Math.max(12, anchorRect.left + anchorRect.width / 2 - previewRect.width / 2),
        window.innerWidth - previewRect.width - 12,
      )
      const below = anchorRect.bottom + 10
      const preferredTop = below + previewRect.height <= window.innerHeight - 12
        ? below
        : Math.max(12, anchorRect.top - previewRect.height - 10)
      const top = Math.max(12, Math.min(preferredTop, window.innerHeight - previewRect.height - 12))

      preview.style.left = `${left}px`
      preview.style.top = `${top}px`
    }

    position()
    preview.addEventListener('wheel', forwardWheel, { passive: false })
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      preview.removeEventListener('wheel', forwardWheel)
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [anchorRef, id, target])

  return createPortal(
    <div
      ref={previewRef}
      id={`${id}-preview`}
      className={`reference-preview ${target.classList.contains('equation') ? 'reference-preview-equation' : ''}`}
      role="tooltip"
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      <div className="reference-preview-label">{label}</div>
      <div className="reference-preview-content" />
    </div>,
    document.body,
  )
}

const MarkdownLink = ({ href, children }) => {
  const anchorRef = useRef(null)
  const closeTimer = useRef(null)
  const suppressFocusPreview = useRef(false)
  const previewId = useId()
  const [previewTarget, setPreviewTarget] = useState(null)
  const internal = typeof href === 'string' && (href.startsWith('#') || href.startsWith('/'))
  const hashIndex = typeof href === 'string' ? href.indexOf('#') : -1
  let targetId = null
  if (hashIndex >= 0) {
    try {
      targetId = decodeURIComponent(href.slice(hashIndex + 1))
    } catch {
      targetId = href.slice(hashIndex + 1)
    }
  }

  const openPreview = () => {
    window.clearTimeout(closeTimer.current)
    previewClosers.forEach((close, id) => {
      if (id !== previewId) close()
    })
    const target = targetId ? document.getElementById(targetId) : null
    if (target?.classList.contains('equation')) {
      const number = target.querySelector('.equation-number')?.textContent || ''
      setPreviewTarget({ target, label: `Equation ${number}` })
    } else if (target?.matches('.article-references li')) {
      setPreviewTarget({ target, label: `Reference [${target.value}]` })
    } else {
      setPreviewTarget(null)
    }
  }

  const scheduleClose = () => {
    window.clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(() => setPreviewTarget(null), 140)
  }

  const handleFocus = (event) => {
    if (!suppressFocusPreview.current && event.currentTarget.matches(':focus-visible')) openPreview()
  }

  const handleKeyDown = (event) => {
    if (event.key === 'Tab' && !event.altKey) suppressFocusPreview.current = false
  }

  useEffect(() => {
    previewClosers.set(previewId, () => setPreviewTarget(null))
    return () => {
      window.clearTimeout(closeTimer.current)
      previewClosers.delete(previewId)
    }
  }, [previewId])

  const handleReferenceClick = (event) => {
    if (!isPlainClick(event) || !internal || hashIndex < 0) return

    suppressFocusPreview.current = true
    window.clearTimeout(closeTimer.current)
    setPreviewTarget(null)
    event.preventDefault()
    revealArticleTarget(href.slice(hashIndex + 1))
  }

  return (
    <>
      <a
        ref={anchorRef}
        href={href}
        onClick={handleReferenceClick}
        onPointerEnter={openPreview}
        onPointerLeave={scheduleClose}
        onFocus={handleFocus}
        onKeyDown={handleKeyDown}
        onBlur={scheduleClose}
        aria-describedby={previewTarget ? `${previewId}-preview` : undefined}
        className={typeof href === 'string' && (href.startsWith('/blog/') || href.startsWith('#blog/')) ? 'article-ref' : undefined}
        target={internal ? undefined : '_blank'}
        rel={internal ? undefined : 'noreferrer'}
      >
        {children}
      </a>
      {previewTarget ? (
        <ReferencePreview
          id={previewId}
          anchorRef={anchorRef}
          target={previewTarget.target}
          label={previewTarget.label}
          onPointerEnter={() => window.clearTimeout(closeTimer.current)}
          onPointerLeave={scheduleClose}
        />
      ) : null}
    </>
  )
}

const InlineMarkdown = ({ content }) => {
  const { visible } = useContext(ShapeVisibilityContext)
  return (
    <ReactMarkdown
      remarkPlugins={REMARK_PLUGINS}
      rehypePlugins={[[rehypeKatex, { macros: macrosForShapes(visible) }]]}
      components={{ p: ({ children }) => <>{children}</> }}
    >
      {content}
    </ReactMarkdown>
  )
}

const Equation = ({ id, n, latex }) => {
  const bodyRef = useRef(null)
  const contentRef = useRef(null)
  const [fit, setFit] = useState(false)
  const [layout, setLayout] = useState({ overflows: false, scale: 1, width: 0, height: 0 })
  const shapes = useContext(ShapeVisibilityContext)
  const [localShapes, setLocalShapes] = useState(null)
  const showShapes = localShapes?.revision === shapes.revision ? localShapes.visible : shapes.visible
  const hasShapes = /\\shape\s*\{/.test(latex || '')
  const printing = useContext(PrintModeContext)
  const html = useMemo(() => katex.renderToString(latex || '', {
    displayMode: true,
    macros: macrosForShapes(showShapes),
    throwOnError: false,
  }), [latex, showShapes])

  useEffect(() => {
    const body = bodyRef.current
    const content = contentRef.current
    if (!body || !content) return undefined

    const measure = () => {
      const available = body.clientWidth
      const width = content.scrollWidth
      const height = content.scrollHeight
      const overflows = width > available + 1
      const scale = overflows && width ? Math.min(1, available / width) : 1

      setLayout((current) => (
        current.overflows === overflows
        && Math.abs(current.scale - scale) < 0.001
        && Math.abs(current.width - width) < 1
        && Math.abs(current.height - height) < 1
          ? current
          : { overflows, scale, width, height }
      ))
      if (!overflows) setFit(false)
    }

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(body)
    observer.observe(content)
    return () => observer.disconnect()
  }, [latex, showShapes])

  return (
    <div id={id || undefined} className={`equation pdf-block scroll-mt-24 ${hasShapes && !printing ? 'equation-with-shapes' : ''}`}>
      <div
        ref={bodyRef}
        className={`equation-body ${layout.overflows ? 'equation-body-overflow' : ''} ${fit ? 'equation-body-fitted' : ''}`}
      >
        <div
          className={`equation-content ${layout.overflows ? 'equation-content-overflow' : ''}`}
          style={fit ? {
            width: `${layout.width * layout.scale}px`,
            height: `${layout.height * layout.scale}px`,
          } : undefined}
        >
          <div
            ref={contentRef}
            className="equation-content-inner"
            style={fit ? { transform: `scale(${layout.scale})`, transformOrigin: 'top left' } : undefined}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        </div>
      </div>
      <div className="equation-actions">
        {hasShapes && !printing ? (
          <button
            type="button"
            className="no-print equation-fit-button"
            onClick={() => setLocalShapes({ revision: shapes.revision, visible: !showShapes })}
            aria-label={showShapes ? 'Hide shapes in this equation' : 'Show shapes in this equation'}
            title={showShapes ? 'Hide shapes in this equation' : 'Show shapes in this equation'}
            aria-pressed={showShapes}
          >
            <Shapes className={showShapes ? undefined : 'opacity-50'} aria-hidden />
          </button>
        ) : null}
        {layout.overflows && !printing ? (
          <button
            type="button"
            className="no-print equation-fit-button"
            onClick={() => setFit((current) => !current)}
            aria-label={fit ? 'Show equation at full size' : 'Fit equation to width'}
            title={fit ? 'Show full equation' : 'Fit equation to width'}
            aria-pressed={fit}
          >
            {fit ? <ZoomIn aria-hidden /> : <ZoomOut aria-hidden />}
          </button>
        ) : null}
        {n ? <span className="equation-number">({n})</span> : null}
      </div>
    </div>
  )
}

const SideNote = ({ title, body }) => {
  const printing = useContext(PrintModeContext)

  return (
    <details className="article-note" open={printing ? true : undefined}>
      <summary>
        <ChevronRight className="article-note-chevron" aria-hidden />
        <span className="article-note-title"><InlineMarkdown content={title || 'Side note'} /></span>
      </summary>
      <div className="article-note-body">
        <MarkdownContent content={body} />
      </div>
    </details>
  )
}

const Bibliography = ({ entries }) => (
  <ol className="article-references">
    {entries.map((entry) => (
      <li key={entry.id} id={entry.id} value={entry.n} className="scroll-mt-24">
        <MarkdownContent content={entry.text} compact />
      </li>
    ))}
  </ol>
)

// react-markdown routes both inline code and fenced blocks here. Fenced blocks
// carry a language class; the "youtube" language is treated as an embed.
const MarkdownCode = ({ className, children, inline }) => {
  const rawCode = String(children)

  if (inline || (!className && !rawCode.includes('\n'))) {
    return <code>{children}</code>
  }

  const language = className?.replace('language-', '') || 'text'
  const code = rawCode.replace(/\n$/, '')

  if (language === 'equation' || language === 'article-figure' || language === 'sidenote' || language === 'bibliography') {
    try {
      const data = JSON.parse(code)
      if (language === 'equation') return <Equation {...data} />
      if (language === 'article-figure') return <Figure {...data} />
      if (language === 'sidenote') return <SideNote title={data.title} body={data.body} />
      return <Bibliography entries={data.entries || []} />
    } catch {
      // A broken payload is still shown, as a code block, so the source is visible.
    }
  }

  if (language === 'youtube') {
    const videoId = getYoutubeVideoId(code)
    return videoId ? <YouTubeEmbed videoId={videoId} /> : <code>{children}</code>
  }

  if (language === 'video') {
    const src = code.trim()
    if (!/^(?:\/(?!\/)|https?:\/\/)[^\s<>"'\\]+$/i.test(src)) return <code>{children}</code>
    return (
      <div className="pdf-block my-6 min-w-0 max-w-full">
        <video className="no-print block h-auto max-w-full" src={src} controls preload="metadata" playsInline aria-label="Embedded video">
          <a href={src}>Watch video</a>
        </video>
        <p className="print-only text-sm">Video: <a href={src}>{src}</a></p>
      </div>
    )
  }

  return <CodeBlock code={code} language={language} />
}

const COMPONENTS = {
  p: MarkdownParagraph,
  img: MarkdownImage,
  h1: (props) => <MarkdownHeading level={1} {...props} />,
  h2: (props) => <MarkdownHeading level={2} {...props} />,
  h3: (props) => <MarkdownHeading level={3} {...props} />,
  ul: ({ children }) => <ul className="list-disc list-outside mb-4 space-y-1 ml-6">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal list-outside mb-4 space-y-1 ml-6">{children}</ol>,
  li: ({ children }) => <li className="mb-1 pl-2 leading-relaxed">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="border-l-4 border-accent/50 pl-4 my-4 text-white/80">{children}</blockquote>
  ),
  table: ({ children }) => (
    <div className="table-scroll my-4">
      <table>{children}</table>
    </div>
  ),
  // CodeBlock and YouTubeEmbed bring their own container, so <pre> is dropped.
  pre: ({ children }) => <>{children}</>,
  code: MarkdownCode,
  a: MarkdownLink,
}

const REMARK_PLUGINS = [remarkGfm, remarkMath]

const MarkdownContent = memo(({ content, compact = false }) => {
  const { visible } = useContext(ShapeVisibilityContext)
  return (
    <div className={compact ? 'article-markdown-compact text-white/90' : 'blog-markdown text-white/90'}>
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={[[rehypeKatex, { macros: macrosForShapes(visible) }]]}
        components={COMPONENTS}
      >
        {normalizeLegacyMarkdown(content)}
      </ReactMarkdown>
    </div>
  )
})

MarkdownContent.displayName = 'MarkdownContent'

export default MarkdownContent
