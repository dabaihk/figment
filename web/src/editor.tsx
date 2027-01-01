import { useEffect, useRef, useState } from 'react'
import * as L from 'lucide-react'
import { basicSetup } from 'codemirror'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { languages } from '@codemirror/language-data'
import { LanguageDescription } from '@codemirror/language'
import { oneDark } from '@codemirror/theme-one-dark'
import { api, attempt, folder } from './store.ts'
import { Button, Empty, Loading } from './ui.tsx'
import { isMarkdown, Md } from './content.tsx'

export default function Editor({ path, line, section, onBack }: { path: string; line?: number; section?: string; onBack: () => void }) {
  const [f, set] = useState<any>(), [error, fail] = useState(''), [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false), [shown, setShown] = useState(isMarkdown(path) && !line)
  const at = useRef<HTMLDivElement>(null), view = useRef<EditorView>(undefined), draft = useRef('')
  const load = () => { fail(''); setDirty(false); api('GET', `/api/file?path=${encodeURIComponent(path)}`).then(v => { draft.current = v.text; set(v) }, e => fail(e.message)) }
  useEffect(load, [path])
  useEffect(() => { setShown(isMarkdown(path) && !line) }, [path, line, section])
  const save = async () => { setBusy(true); await attempt(async () => { const r = await api('PUT', '/api/file', { path, text: draft.current, mtime: f.mtime }); set({ ...f, mtime: r.mtime, text: draft.current }); setDirty(false) }, 'Saved'); setBusy(false) }
  const saver = useRef(save); saver.current = save
  useEffect(() => {
    if (f?.kind !== 'text' || shown || !at.current) return
    const lang = new Compartment(), dark = getComputedStyle(document.documentElement).colorScheme === 'dark'
    const v = (view.current = new EditorView({ parent: at.current, state: EditorState.create({ doc: draft.current, extensions: [basicSetup, lang.of([]), ...(dark ? [oneDark] : []), EditorView.updateListener.of(u => { if (u.docChanged) { draft.current = u.state.doc.toString(); setDirty(true) } }), keymap.of([{ key: 'Mod-s', run: () => { void saver.current(); return true } }])] }) }))
    void LanguageDescription.matchFilename(languages, folder(path))?.load().then(l => { if (view.current === v) v.dispatch({ effects: lang.reconfigure(l) }) })
    if (line) { const l = v.state.doc.line(Math.min(line, v.state.doc.lines)); v.dispatch({ selection: { anchor: l.from }, effects: EditorView.scrollIntoView(l.from, { y: 'center' }) }) }
    return () => { v.destroy(); if (view.current === v) view.current = undefined }
  }, [f?.path, f?.kind, shown, line])
  return <div className="editor" style={{ flex: 1 }}><header><Button small kind="quiet" icon={L.ChevronLeft} title="Back" onClick={onBack} /><span className="grow clip" title={path}><b>{folder(path)}</b>{dirty && <span className="muted"> · not saved</span>}</span>{isMarkdown(path) && <Button small kind="quiet" onClick={() => setShown(!shown)}>{shown ? 'Edit' : 'Read'}</Button>}<a className="btn quiet small only" href={`/api/raw?path=${encodeURIComponent(path)}`} title="Download" aria-label="Download"><L.Download size={14} /></a>{f?.kind === 'text' && !shown && <Button small kind="main" disabled={!dirty} busy={busy} onClick={save}>Save</Button>}</header>
    <div className="in">{error ? <Empty icon={L.FileX} title="This file cannot be opened" action={<Button onClick={load}>Try again</Button>}>{error}</Empty> : !f ? <Loading /> : f.kind === 'image' ? <div className="pad"><img src={f.text} alt={folder(path)} style={{ maxWidth: '100%' }} /></div> : f.kind !== 'text' ? <Empty icon={L.FileX} title={f.kind === 'large' ? 'Too large to show' : 'Not a text file'}>You can still download it.</Empty> : shown ? <div className="pad"><Md text={draft.current} section={section} cwd={path.slice(0, path.lastIndexOf('/'))} /></div> : <div ref={at} style={{ height: '100%' }} />}</div></div>
}
