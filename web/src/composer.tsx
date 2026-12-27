import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import * as L from 'lucide-react'
import { api, attempt, short, toast, useApi, useLocal, type View } from './store.ts'
import { Hearing, join, Mic, useDictation } from './dictation.tsx'
import { ModeHint, modeHint, programName } from './codex.tsx'
import { Button, effortOptions, Menu, MODES, modelOptions, Select, useAppState } from './ui.tsx'

export function Ring({ used, max, size = 22 }: { used: number; max: number; size?: number }) {
  const f = max ? Math.min(1, used / max) : 0, r = size / 2 - 2.5, c = 2 * Math.PI * r
  return <span className="ring" title={max ? `${short(used)} of ${short(max)} context used` : 'Context use is known after the first turn'}><svg width={size} height={size}><circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line2)" strokeWidth="3" /><circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={f > 0.85 ? 'var(--bad-mark)' : f > 0.65 ? 'var(--warn-mark)' : 'var(--run)'} strokeWidth="3" strokeLinecap="round" strokeDasharray={`${c * f} ${c}`} /></svg></span>
}
export type Settings = { model: string; effort: string; mode: string }
export function Pickers({ value, onChange, backend }: { backend?: string; value: Settings; onChange: (p: Partial<Settings>) => void }) {
  const s = useAppState(), m = MODES[value.mode] ?? MODES.default
  return <><span className="pick" title={backend === 'codex' ? modeHint(value.mode, s?.codex?.full) : undefined}><Select title="Permission mode" icon={m.icon} value={value.mode} onChange={mode => onChange({ mode })} options={Object.entries(MODES).map(([k, v]) => [k, v.label])} /></span><Select title="Model" value={value.model} onChange={model => onChange({ model })} options={modelOptions(s, backend)} /><span className="hide-s"><Select title="Effort" value={value.effort} onChange={effort => onChange({ effort })} options={effortOptions(s, backend, value.model)} /></span></>
}
const shrink = (file: Blob) => new Promise<string>((ok, no) => {
  const url = URL.createObjectURL(file), img = new Image()
  img.onload = () => { const k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k; c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); ok(c.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.88)) }
  img.onerror = () => no(new Error('That file is not an image Claude can read.')); img.src = url
})

export function Composer({ id, cwd, view, settings, onSettings, onSend, autoFocus, placeholder, onSide, plain, backend = view?.backend }: { /** The program that gets the message. */ backend?: string; onSide?: (text: string, images: string[]) => Promise<boolean>; plain?: boolean; id: string; cwd: string; view?: View; settings: Settings; onSettings: (p: Partial<Settings>) => void; onSend: (text: string, images: string[], how?: 'queue' | 'steer' | 'stop') => Promise<boolean>; autoFocus?: boolean; placeholder?: string }) {
  const [text, setText] = useLocal(`draft:${id}`, ''), [images, setImages] = useState<string[]>([]), [busy, setBusy] = useState(false), [drop, setDrop] = useState(false), [pop, setPop] = useState<{ kind: '/' | '@'; q: string; from: number }>(), [at, setAt] = useState(0)
  const slash = backend !== 'codex', name = programName(backend)
  const box = useRef<HTMLTextAreaElement>(null), file = useRef<HTMLInputElement>(null)
  const commands = useApi<any[]>(slash ? `/api/commands?cwd=${encodeURIComponent(cwd)}` : null, ['settings']).data ?? []
  const files = useApi<any[]>(pop?.kind === '@' ? `/api/find?cwd=${encodeURIComponent(cwd)}&q=${encodeURIComponent(pop.q)}` : null).data ?? []
  const working = !!view && ['running', 'waiting', 'starting'].includes(view.state)
  const choices = pop?.kind === '/' ? [...(onSide ? [{ name: 'btw', description: 'Ask on the side. The main chat stays as it is.' }] : []), ...commands].filter(c => c.name.toLowerCase().includes(pop.q.toLowerCase())).slice(0, 40).map(c => ({ key: c.name, label: `/${c.name}`, hint: c.description })) : files.slice(0, 20).map(f => ({ key: f.path, label: f.name, hint: '' }))
  useLayoutEffect(() => { const b = box.current; if (b) { b.style.height = '0'; b.style.height = `${Math.min(b.scrollHeight + 2, innerHeight * 0.4)}px` } }, [text])
  useEffect(() => { setAt(0) }, [pop?.q, pop?.kind])
  // Spoken words go in at the cursor, which then moves behind them.
  const latest = useRef(text); latest.current = text
  const d = useDictation(w => { const c = document.activeElement === box.current ? box.current!.selectionStart : latest.current.length, head = join(latest.current.slice(0, c), w), tail = latest.current.slice(c); setText(latest.current = head + (tail && !/^\s/.test(tail) ? ' ' : '') + tail); requestAnimationFrame(() => box.current?.setSelectionRange(head.length, head.length)) }, { get: () => latest.current, set: t => setText(latest.current = t), cwd })
  const type = (v: string, caret: number) => {
    setText(v); const before = v.slice(0, caret), m = /(^|\s)([@/])([^\s@]*)$/.exec(before)
    setPop(m && (m[2] === '@' || /^\/\S*$/.test(before)) ? { kind: m[2] as any, q: m[3], from: caret - m[3].length - 1 } : undefined)
  }
  const choose = (label: string) => { const c = box.current!.selectionStart, n = `${text.slice(0, pop!.from)}${pop!.kind === '@' ? '@' : ''}${label} ${text.slice(c)}`; setText(n); setPop(undefined); box.current!.focus() }
  const add = async (list: Iterable<File>) => { for (const f of list) if (f.type.startsWith('image/')) await attempt(async () => { const d = await shrink(f); setImages(i => [...i, d].slice(0, 8)) }); else toast('Only images can be attached. Mention files in the project with @.', true) }
  const send = async (how?: 'queue' | 'steer' | 'stop' | 'side') => { const said = join(latest.current, d.finish()); if ((!said.trim() && !images.length) || busy) return; setBusy(true); const aside = onSide && /^(?:\/btw\s|btw[:,]\s?)\s*([\s\S]+)/i.exec(said); if (aside ? await onSide(aside[1], images) : how === 'side' ? await onSide!(said, images) : await onSend(said, images, how)) { setText(''); setImages([]) } else setText(said); setBusy(false); box.current?.focus() }
  return <div className="compose"><div>
    {view && view.queue.length > 0 && <div className="queue">{view.queue.map(q => <div key={q.id}><L.ListEnd size={14} className="muted" /><span className="grow clip">{q.text || 'Images'}{q.images ? ` · ${q.images} image${q.images > 1 ? 's' : ''}` : ''}</span><Button small kind="quiet" icon={L.Pencil} title="Edit" onClick={() => { setText(text ? `${text}\n${q.text}` : q.text); void api('DELETE', `/api/queue/${q.id}`); box.current?.focus() }} /><Button small kind="quiet" icon={L.X} title="Remove from the queue" onClick={() => attempt(() => api('DELETE', `/api/queue/${q.id}`))} /></div>)}</div>}
    <div className={`box ${drop ? 'drop' : ''}`} onDragOver={e => { e.preventDefault(); setDrop(true) }} onDragLeave={() => setDrop(false)} onDrop={e => { e.preventDefault(); setDrop(false); void add(e.dataTransfer.files) }}>
      {pop && choices.length > 0 && <div className="pop" role="listbox">{choices.map((c, i) => <button type="button" key={c.key} role="option" aria-selected={i === at} className={i === at ? 'on' : ''} ref={i === at ? e => e?.scrollIntoView({ block: 'nearest' }) : undefined} onPointerDown={e => { e.preventDefault(); choose(c.label) }}><b>{c.label}</b><small className="clip">{c.hint}</small></button>)}</div>}
      {images.length > 0 && <div className="thumbs">{images.map((s, i) => <span key={i}><img src={s} alt={`Attachment ${i + 1}`} /><button type="button" aria-label="Remove image" onClick={() => setImages(images.filter((_, k) => k !== i))}><L.X size={11} /></button></span>)}</div>}
      <textarea ref={box} rows={1} value={text} autoFocus={autoFocus} placeholder={placeholder ?? (working ? 'Add a follow-up. It is sent when this turn ends.' : slash ? 'Message Claude. Use @ for files and / for commands.' : `Message ${name}. Use @ for files.`)} aria-label="Message"
        onChange={e => type(e.target.value, e.target.selectionStart)} onBlur={() => setPop(undefined)} onPaste={e => { const f = [...e.clipboardData.files]; if (f.length) { e.preventDefault(); void add(f) } }}
        onKeyDown={e => {
          if (pop && choices.length) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); return setAt(a => (a + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length) }
            if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return choose(choices[at].label) }
            if (e.key === 'Escape') { e.preventDefault(); return setPop(undefined) }
          }
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { if (matchMedia('(pointer:coarse)').matches && !e.metaKey && !e.ctrlKey) return; e.preventDefault(); void send(e.altKey && onSide ? 'side' : working && (e.metaKey || e.ctrlKey) ? 'steer' : undefined) }
          if (e.key === 'Escape' && working) { e.preventDefault(); void attempt(() => api('POST', `/api/threads/${id}/stop`)) }
        }} />
      <Hearing d={d} />
      <footer><input ref={file} type="file" accept="image/*" multiple hidden onChange={e => { void add([...e.target.files!]); e.target.value = '' }} /><Button small kind="quiet" icon={L.Paperclip} title="Attach images" onClick={() => file.current?.click()} /><Mic d={d} />
        {!plain && <Pickers backend={backend} value={settings} onChange={onSettings} />}{onSide && <Button small kind="quiet" icon={L.MessagesSquare} title={text.trim() ? 'Send this as a side chat (Alt+Enter)' : 'Start a side chat'} onClick={() => text.trim() || d.heard ? void send('side') : void onSide('', [])} />}<span className="grow" />{view && <Ring {...view.context} />}
        {working && <Button small icon={L.Square} title="Stop this turn (Esc)" onClick={() => attempt(() => api('POST', `/api/threads/${id}/stop`))} style={{ marginLeft: 5 }} />}
        {working && (text.trim() || d.heard) ? <Menu button={o => <Button small kind="main" icon={L.ListEnd} busy={busy} onClick={o}>Send</Button>} items={[{ label: 'Queue', hint: 'Sent when this turn ends · Enter', icon: L.ListEnd, run: () => send('queue') }, { label: 'Send now', hint: `${name} reads it at its next step · Ctrl+Enter`, icon: L.CornerDownRight, run: () => send('steer') }, ...(onSide ? [{ label: 'Side chat', hint: 'Asks a copy, while this goes on · Alt+Enter', icon: L.MessagesSquare, run: () => send('side') }] : []), { label: 'Stop and send', hint: 'Interrupts what it is doing', icon: L.OctagonX, run: () => send('stop') }]} />
          : <Button small kind="main" icon={L.ArrowUp} busy={busy} disabled={!text.trim() && !images.length && !d.heard} title="Send" onClick={() => send()} style={{ marginLeft: 5 }} />}
      </footer>
    </div>{backend === 'codex' && !plain && <ModeHint mode={settings.mode} />}</div></div>
}
