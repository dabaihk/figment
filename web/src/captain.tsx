// Who the captain is: a name and a picture, asked for once on the bridge and kept in the settings.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import * as L from 'lucide-react'
import { api, attempt } from './store.ts'
import { Button, Dialog, Field, type Captain } from './ui.tsx'
import { ACCEPT, prepare } from './faces.tsx'
import { say } from './voice.ts'

const save = (b: { name?: string; picture?: string | null }, done?: string) => attempt(() => api('PUT', '/api/captain', b), done)

export function CaptainForm({ captain, children }: { captain?: Captain; children?: ReactNode }) {
  const [name, setName] = useState(captain?.name ?? ''), [pic, setPic] = useState<string | null>(), [busy, setBusy] = useState(false), pick = useRef<HTMLInputElement>(null), first = useRef<HTMLInputElement>(null)
  useEffect(() => { if (!captain) first.current?.focus() }, []) // after the dialog has opened, which puts the focus on its first button
  const src = pic === undefined ? captain?.picture : pic, choose = () => { pick.current!.value = ''; pick.current!.click() }
  const submit = async () => { setBusy(true); const ok = await save({ name, ...(pic !== undefined && { picture: pic }) }, say.aboard(name.trim())); setBusy(false); if (ok) setPic(undefined) }
  return <form className="captain" onSubmit={e => { e.preventDefault(); void submit() }}>
    <input ref={pick} type="file" accept={ACCEPT} hidden aria-label="Your picture" onChange={e => { const f = e.target.files?.[0]; if (f) void attempt(async () => setPic(await prepare(f))) }} />
    <button type="button" className={`pic ${src ? '' : 'none'}`} aria-label={src ? 'Change your picture' : 'Choose your picture'} onClick={choose}>{src ? <img src={src} alt="" /> : <L.ImageUp size={24} strokeWidth={1.5} />}</button>
    <div className="grow"><Field label="Your name">{i => <input id={i} ref={first} required pattern=".*\S.*" value={name} maxLength={60} autoComplete="name" onChange={e => setName(e.target.value)} />}</Field>
      <div className="row wrap"><Button small icon={L.ImageUp} onClick={choose}>{src ? 'Change picture' : 'Choose a picture'}</Button>{src && <Button small kind="quiet" icon={L.Trash2} onClick={() => setPic(null)}>Remove</Button>}</div></div>
    <footer>{children}<Button type="submit" kind="main" busy={busy} disabled={!name.trim()}>Save</Button></footer></form>
}
/** Shown until it is answered or skipped. Closing it only puts it off until the page is opened again. */
let later = false
export function Welcome() {
  const [shut, setShut] = useState(later)
  if (shut) return null
  return <Dialog title={say.welcome} onClose={() => { later = true; setShut(true) }}><p className="muted" style={{ marginBottom: 16 }}>{say.welcomeMore}</p>
    <CaptainForm><Button kind="quiet" onClick={() => save({})}>Skip</Button></CaptainForm></Dialog>
}
