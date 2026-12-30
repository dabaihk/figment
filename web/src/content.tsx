// How text, code and changes are drawn.
import { Component, memo, useMemo, useState, type ReactNode } from 'react'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import highlight from 'rehype-highlight'
import { Check, Copy } from 'lucide-react'
import { go, trouble } from './store.ts'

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
export const Md = memo(function Md({ text, cwd }: { text: string; cwd?: string }) {
  return <div className="md"><Guard key={text.length} fallback={() => <pre className="out">{text}</pre>}><Markdown remarkPlugins={[gfm]} rehypePlugins={[[highlight, { detect: false, ignoreMissing: true }]]} components={{
    pre: ({ children }) => <pre><CopyButton text={() => plain(children).replace(/\n$/, '')} />{children}</pre>,
    table: ({ children }) => <div className="tw"><table>{children}</table></div>,
    img: ({ alt }) => <span className="muted">[image: {alt || 'untitled'}]</span>,
    a: ({ href = '', children }) => {
      if (/^https?:/.test(href)) return <a href={href} target="_blank" rel="noreferrer noopener">{children}</a>
      const m = /^([^#?:]+?)(?::(\d+))?$/.exec(decoded(href))
      if (!m) return <>{children}</>
      const path = m[1].startsWith('/') ? m[1] : cwd ? `${cwd}/${m[1]}` : ''
      return path ? <a href={`/files?path=${encodeURIComponent(path)}`} onClick={e => { e.preventDefault(); go(`/files?path=${encodeURIComponent(path)}${m[2] ? `&line=${m[2]}` : ''}`) }}>{children}</a> : <>{children}</>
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
