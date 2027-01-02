// How text, code and changes are drawn.
import { Component, createContext, memo, useContext, useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import Markdown, { defaultUrlTransform } from 'react-markdown'
import type { Element, Root } from 'hast'
import gfm from 'remark-gfm'
import highlight from 'rehype-highlight'
import { Check, Copy, Image } from 'lucide-react'
import { api, go, trouble } from './store.ts'

export function CopyButton({ text }: { text: () => string }) {
  const [ok, set] = useState(false)
  return <button type="button" className="btn quiet small only cp" title="Copy" aria-label="Copy" onClick={() => { void navigator.clipboard.writeText(text()).then(() => { set(true); setTimeout(() => set(false), 1400) }) }}>{ok ? <Check size={14} /> : <Copy size={14} />}</button>
}
/** An error for a bug report: what it says, and where. */
export const said = (e: unknown) => e instanceof Error ? (e.stack?.includes(e.message) ? e.stack : `${e.message}\n${e.stack ?? ''}`).split('\n').slice(0, 5).join('\n') : String(e)
/** Keeps one broken piece of content, or one broken page, from taking everything else with it. */
export class Guard extends Component<{ children: ReactNode; fallback: (again: () => void) => ReactNode }, { bad: boolean }> {
  state = { bad: false }
  static getDerivedStateFromError() { return { bad: true } }
  componentDidCatch(e: unknown) { trouble(said(e)) }
  render() { return this.state.bad ? this.props.fallback(() => this.setState({ bad: false })) : this.props.children }
}
const decoded = (t: string) => { try { return decodeURIComponent(t) } catch { return t } }
const plain = (n: any): string => typeof n === 'string' ? n : Array.isArray(n) ? n.map(plain).join('') : n?.props?.children ? plain(n.props.children) : ''
export const MarkdownFolder = createContext<string | undefined>(undefined)
export const isMarkdown = (path: string) => /\.(?:md|markdown|mdown|mkd|mkdn)$/i.test(path)
const slug = (s: string) => s.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}_\s-]/gu, '').replace(/\s/g, '-')
const headingText = (n: Element): string => n.children.map(c => c.type === 'text' ? c.value : c.type === 'element' ? headingText(c) : '').join('')

/** Several messages on the same page can use the same headings and footnote names. */
function anchors(prefix: string) {
  return (tree: Root) => {
    const seen = new Map<string, number>()
    function visit(parent: Root | Element, inLink = false) {
      parent.children.forEach((el, i) => {
        if (el.type !== 'element') return
        const p = el.properties
        if (inLink && el.tagName === 'img') {
          // A linked badge already has a destination. Don't nest controls inside its link.
          parent.children[i] = { type: 'text', value: String(p.alt || 'Image') }
          return
        }
        if (p.id) p.id = prefix + p.id
        else if (/^h[1-6]$/.test(el.tagName)) {
          const base = slug(headingText(el))
          let key = base, index = seen.get(base) ?? 0
          while (seen.has(key)) key = base + '-' + ++index
          seen.set(base, index)
          seen.set(key, 0)
          p.id = prefix + 'heading-' + key
        }
        if (p.id && el.tagName !== 'a') p.tabIndex = -1
        if (p.dataFootnoteRef) p.ariaDescribedBy = [prefix + 'footnote-label']
        if (typeof p.href === 'string' && p.href.startsWith('#')) {
          const id = p.href.slice(1)
          const target = p.dataFootnoteRef || 'dataFootnoteBackref' in p ? id : 'heading-' + slug(decoded(id))
          p.href = '#' + encodeURIComponent(prefix + target)
        }
        visit(el, inLink || el.tagName === 'a')
      })
    }
    visit(tree)
  }
}
function localPath(path: string, cwd?: string) {
  if (!path || /[:?\\\x00-\x1f]/.test(path) || path.startsWith('//')) return
  return path.startsWith('/') ? path : cwd ? `${cwd}/${path.replace(/^\.\//, '')}` : undefined
}
function fileLink(href: string, cwd?: string) {
  const [file, fragment] = href.split('#').map(decoded)
  const line = /:([1-9]\d*)$/.exec(file)?.[1] ?? /^L([1-9]\d*)(?:-L?\d+)?$/i.exec(fragment)?.[1]
  const path = localPath(file.replace(/:[1-9]\d*$/, ''), cwd)
  if (!path) return
  return `/files?path=${encodeURIComponent(path)}` + (line ? `&line=${line}` : fragment && isMarkdown(path) ? `&section=${encodeURIComponent(fragment)}` : '')
}
function jump(id: string) {
  const target = document.getElementById(id)
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({ block: 'start' })
}

/** Only read local images on request, through the same checks as the file viewer. */
function LocalImage({ path, alt, title }: { path: string; alt: string; title?: string }) {
  const [src, set] = useState(''), [busy, loading] = useState(false), [failed, fail] = useState(false)
  async function show() {
    loading(true)
    try {
      const file = await api('GET', `/api/file?path=${encodeURIComponent(path)}`)
      if (file.kind === 'image') set(file.text)
      else fail(true)
    } catch { fail(true) } finally { loading(false) }
  }
  if (failed) return <span className="muted">Image unavailable · {alt || path}</span>
  if (src) return <img src={src} alt={alt} title={title} onError={() => fail(true)} />
  return <button type="button" className="md-image" title={path} disabled={busy} onClick={show}><Image size={15} />Show image · {alt || path}</button>
}
export const Md = memo(function Md({ text, cwd, section }: { text: string; cwd?: string; section?: string }) {
  const prefix = useId() + '-', folder = useContext(MarkdownFolder), base = cwd || folder
  useEffect(() => { if (section) jump(prefix + 'heading-' + slug(section)) }, [section, prefix])
  return <div className="md"><Guard key={text.length} fallback={() => <pre className="out">{text}</pre>}><Markdown remarkPlugins={[gfm]} rehypePlugins={[[anchors, prefix], [highlight, { detect: false, ignoreMissing: true }]]}
    urlTransform={url => /^[^:/?#]+\.\w+:[1-9]\d*$/.test(url) ? './' + url : defaultUrlTransform(url)} components={{
    pre: ({ children }) => <pre><CopyButton text={() => plain(children).replace(/\n$/, '')} />{children}</pre>,
    table: ({ children }) => <div className="tw"><table>{children}</table></div>,
    img: ({ alt = '', src, title }) => {
      const url = typeof src === 'string' ? src : ''
      if (/^https?:\/\//i.test(url)) return <a href={url} className="md-image" target="_blank" rel="noreferrer noopener" title={url}><Image size={15} />Open image · {alt || url}</a>
      const path = localPath(decoded(url.split('#')[0]), base)
      return path ? <LocalImage key={path} path={path} alt={alt} title={title} /> : <span className="muted">{alt || 'Image unavailable'}</span>
    },
    a: ({ node, href = '', children, ...props }) => {
      if (/^https?:\/\//i.test(href)) return <a {...props} href={href} target="_blank" rel="noreferrer noopener">{children}</a>
      if (/^mailto:/i.test(href)) return <a {...props} href={href}>{children}</a>
      if (href.startsWith('#')) return <a {...props} href={href} onClick={e => { e.preventDefault(); jump(decoded(href.slice(1))) }}>{children}</a>
      const to = fileLink(href, base)
      return to ? <a {...props} href={to} onClick={e => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); go(to) } }}>{children}</a> : <>{children}</>
    },
  }}>{text}</Markdown></Guard></div>
})

type Line = { k: 'a' | 'd' | '' | 'h'; n?: number; t: string }
/** Line changes between two texts. Beyond a size where that is slow, everything counts as replaced. */
export function lineDiff(a: string, b: string): Line[] {
  const cut = (t: string) => t === '' ? [] : t.replace(/\n$/, '').split('\n'), x = cut(a), y = cut(b)
  let s = 0; while (s < x.length && s < y.length && x[s] === y[s]) s++
  let e = 0; while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++
  const p = x.slice(s, x.length - e), q = y.slice(s, y.length - e), out: Line[] = []
  const ctx = 3
  for (let i = Math.max(0, s - ctx); i < s; i++) out.push({ k: '', n: i + 1, t: x[i] })
  if (p.length * q.length > 400_000) { p.forEach((t, i) => out.push({ k: 'd', n: s + i + 1, t })); q.forEach((t, i) => out.push({ k: 'a', n: s + i + 1, t })) }
  else {
    const w = q.length + 1, l = new Uint32Array((p.length + 1) * w)
    for (let i = p.length - 1; i >= 0; i--) for (let j = q.length - 1; j >= 0; j--) l[i * w + j] = p[i] === q[j] ? l[(i + 1) * w + j + 1] + 1 : Math.max(l[(i + 1) * w + j], l[i * w + j + 1])
    let i = 0, j = 0
    while (i < p.length || j < q.length) {
      if (i < p.length && j < q.length && p[i] === q[j]) { out.push({ k: '', n: s + j + 1, t: q[j] }); i++; j++ }
      else if (i < p.length && (j >= q.length || l[(i + 1) * w + j] >= l[i * w + j + 1])) { out.push({ k: 'd', n: s + i + 1, t: p[i] }); i++ }
      else { out.push({ k: 'a', n: s + j + 1, t: q[j] }); j++ }
    }
  }
  for (let i = 0; i < Math.min(e, ctx); i++) out.push({ k: '', n: y.length - e + i + 1, t: y[y.length - e + i] })
  return out
}
export function parseDiff(text: string): Line[] {
  const out: Line[] = []; let a = 0, b = 0
  for (const t of text.split('\n')) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)/.exec(t)
    if (h) { a = Number(h[1]); b = Number(h[2]); out.push({ k: 'h', t: h[3].trim() || `Line ${b}` }) }
    else if (!out.length || t.startsWith('\\')) { if (/^Binary/.test(t)) out.push({ k: 'h', t }) }
    else if (t[0] === '+') out.push({ k: 'a', n: b++, t: t.slice(1) })
    else if (t[0] === '-') out.push({ k: 'd', n: a++, t: t.slice(1) })
    else if (t[0] === ' ') { a++; out.push({ k: '', n: b++, t: t.slice(1) }) }
  }
  return out
}
export function Diff({ lines }: { lines: Line[] }) {
  const [all, set] = useState(false), cut = !all && lines.length > 400
  if (!lines.length) return <p className="muted">No differences to show.</p>
  return <div className="diff">{(cut ? lines.slice(0, 400) : lines).map((l, i) => l.k === 'h' ? <div key={i} className="h">{l.t}</div> : <div key={i} className={l.k}><i>{l.n}</i><span>{l.k === 'a' ? '+' : l.k === 'd' ? '−' : ''}</span><span>{l.t || ' '}</span></div>)}{cut && <button className="btn quiet small" onClick={() => set(true)}>Show all {lines.length} lines</button>}</div>
}
export const count = (l: Line[]) => ({ add: l.filter(x => x.k === 'a').length, del: l.filter(x => x.k === 'd').length })
export function EditDiff({ before, after }: { before: string; after: string }) { const lines = useMemo(() => lineDiff(before, after), [before, after]); return <Diff lines={lines} /> }
export const Plus = ({ a, d }: { a: number; d: number }): ReactNode => <span className="num">{a > 0 && <span style={{ color: 'var(--good)' }}>+{a}</span>} {d > 0 && <span style={{ color: 'var(--bad)' }}>−{d}</span>}</span>
