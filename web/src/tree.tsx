import { useState } from 'react'
import * as L from 'lucide-react'
import { useApi } from './store.ts'
import { Loading } from './ui.tsx'
type Entry = { name: string; path: string; folder: boolean; size: number; mtime: number; secret: boolean }
const icon = (e: Entry) => e.secret ? L.Lock : /\.(png|jpe?g|gif|webp|svg)$/i.test(e.name) ? L.Image : /\.(ts|tsx|js|jsx|py|rs|go|sh|css|html|json|toml|ya?ml)$/i.test(e.name) ? L.FileCode : /\.(md|txt|pdf)$/i.test(e.name) ? L.FileText : L.File
const size = (n: number) => n < 1024 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1024)} kB` : `${(n / 1e6).toFixed(1)} MB`
export function Tree({ root, onOpen, current }: { root: string; onOpen: (p: string) => void; current?: string }) {
  const [q, set] = useState(''), hits = useApi<{ name: string; path: string }[]>(q.trim() ? `/api/find?cwd=${encodeURIComponent(root)}&q=${encodeURIComponent(q)}` : null).data, [deep, setDeep] = useState(false), found = useApi<{ path: string; name: string; line: number; text: string }[]>(deep && q.trim().length > 1 ? `/api/grep?cwd=${encodeURIComponent(root)}&q=${encodeURIComponent(q)}` : null).data
  return <><div className="row" style={{ marginBottom: 8 }}><input value={q} onChange={e => set(e.target.value)} placeholder={deep ? 'Search inside files' : 'Find a file'} aria-label="Find a file" /><button type="button" className="btn small quiet only" aria-pressed={deep} title={deep ? 'Search file names' : 'Search inside files'} aria-label="Search inside files" onClick={() => setDeep(!deep)} style={deep ? { background: 'var(--sunk)', color: 'var(--ink)' } : undefined}><L.TextSearch size={15} /></button></div>
    {q.trim() ? deep ? <div className="files">{found?.map((f, i) => <button type="button" key={i} className="fitem" onClick={() => onOpen(`${f.path}#${f.line}`)} style={{ alignItems: 'flex-start' }}><L.TextSearch size={14} style={{ marginTop: 4 }} /><span className="grow"><span className="clip" style={{ display: 'block' }}>{f.name}:{f.line}</span><span className="mono muted clip" style={{ display: 'block' }}>{f.text.trim()}</span></span></button>)}{found && !found.length && <p className="muted">Nothing matches.</p>}</div>
      : <div className="files">{hits?.map(f => <button type="button" key={f.path} className="fitem" onClick={() => onOpen(f.path)}><L.File size={14} /><span className="clip">{f.name}</span></button>)}{hits && !hits.length && <p className="muted">No file matches.</p>}</div>
      : <Dir path={root} depth={0} onOpen={onOpen} current={current} />}</>
}
function Dir({ path, depth, onOpen, current }: { path: string; depth: number; onOpen: (p: string) => void; current?: string }) {
  const d = useApi<{ entries: Entry[] }>(`/api/files?path=${encodeURIComponent(path)}`, ['files']), [open, set] = useState<Set<string>>(() => new Set(current ? [...Array(30).keys()].map(n => current.split('/').slice(0, n).join('/')) : []))
  if (!d.data) return d.error ? <p className="muted">{d.error}</p> : depth ? null : <Loading />
  return <div className="files">{d.data.entries.map(e => <div key={e.path}><button type="button" className={`fitem ${current === e.path ? 'on' : ''}`} style={{ paddingLeft: 8 + depth * 14 }} disabled={e.secret} title={e.secret ? 'Files with keys or passwords are not opened here' : e.name} aria-expanded={e.folder ? open.has(e.path) : undefined}
    onClick={() => { if (!e.folder) return onOpen(e.path); const n = new Set(open); if (!n.delete(e.path)) n.add(e.path); set(n) }}>{e.folder ? open.has(e.path) ? <L.FolderOpen size={14} /> : <L.Folder size={14} /> : (I => <I size={14} />)(icon(e))}<span className="clip">{e.name}</span>{!e.folder && <small>{size(e.size)}</small>}</button>{e.folder && open.has(e.path) && <Dir path={e.path} depth={depth + 1} onOpen={onOpen} current={current} />}</div>)}{!d.data.entries.length && <p className="muted" style={{ paddingLeft: 8 + depth * 14 }}>Empty folder</p>}</div>
}
