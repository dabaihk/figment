// The faces of the crew: every person, one person in all moods, and the form that changes the pictures.
import { useRef, useState, type DragEvent } from 'react'
import * as L from 'lucide-react'
import { api, attempt, go, plural, toast } from './store.ts'
import { Button, confirm, Empty, Field, Head, Link, Loading, useAgents, useFaces, type Face } from './ui.tsx'
import { say } from './voice.ts'

const MOODS = Object.keys(say.moods)
export const ACCEPT = 'image/png,image/jpeg,image/webp,image/avif,image/gif,image/svg+xml'
const Pic = ({ src }: { src?: string }) => src ? <span className="pic"><img src={src} alt="" /></span> : <span className="pic none"><L.ImageOff size={24} strokeWidth={1.5} /></span>
const GROUP = [['studio', 'In the studio'], ['new-crew', 'The new crew'], ['new-moods', 'The new crew, every mood'], ['everyone', 'Everyone, every mood']]
const back: [string, string] = ['/team/faces', say.faces]

export function Faces() {
  const faces = useFaces(), agents = useAgents()
  if (!faces || !agents) return <Loading />
  return <div className="page"><Head back={['/team', say.team]} title={say.faces} sub="Who your figments can look like. Every picture can be replaced with your own."><Button kind="main" icon={L.Plus} onClick={() => go('/team/faces/new')}>New person</Button></Head>
    <div className="people">{faces.map(f => { const worn = agents.filter(a => a.face === f.id); return <Link key={f.id} to={`/team/faces/${f.id}`} className="card person"><Pic src={f.portrait ?? f.moods.calm} /><b>{f.name}</b><small>{f.trait}</small><small>{worn.length ? worn.map(a => a.name).join(', ') : 'Nobody wears it'}</small></Link> })}</div>
    <section className="sec"><header><h2>Group pictures</h2></header><div className="gallery">{GROUP.map(([f, l]) => <a key={f} href={`/art/${f}.webp`} target="_blank" rel="noreferrer" className="card"><img src={`/art/${f}.webp`} alt="" loading="lazy" /><span>{l}</span></a>)}</div></section></div>
}

export function FacePage({ id }: { id: string }) {
  const faces = useFaces(), agents = useAgents(), f = faces?.find(x => x.id === id)
  if (!faces || !agents) return <Loading />
  if (!f) return <div className="page"><Empty icon={L.UserRound} title="This person does not exist" action={<Button onClick={() => go('/team/faces')}>Back to the faces</Button>} /></div>
  const worn = agents.filter(a => a.face === id)
  const drop = async () => {
    const yes = f.shipped ? await confirm(`Put ${f.name} back?`, `Your ${plural(f.changed.length, 'picture')}, the name and the description go, and the original comes back.`, 'Put back') : await confirm(`Delete ${f.name}?`, worn.length ? `${worn.map(a => a.name).join(', ')} will show an icon instead.` : 'The pictures are deleted.', 'Delete')
    if (yes && await attempt(() => api('DELETE', `/api/avatars/${id}`), f.shipped ? 'Put back' : 'Deleted') && !f.shipped) go('/team/faces')
  }
  return <div className="page"><Head back={back} title={f.name} sub={f.trait}>{(!f.shipped || f.changed.length > 0) && <Button kind="quiet" icon={f.shipped ? L.Undo2 : L.Trash2} onClick={drop}>{f.shipped ? 'Put the originals back' : 'Delete'}</Button>}<Button kind="main" icon={L.ImageUp} onClick={() => go(`/team/faces/${id}/edit`)}>Change pictures</Button></Head>
    <div className="moods">{MOODS.map(m => <div key={m} className="card mood"><Pic src={f.moods[m] ?? f.moods.calm} /><b>{say.moods[m][0]}</b><small>{say.moods[m][1]}{!f.moods[m] && '. No picture yet, so the calm one is shown'}</small></div>)}</div>
    <p className="muted" style={{ marginTop: 16 }}>{worn.length ? <>Worn by {worn.map((a, i) => <span key={a.id}>{i > 0 && ', '}<Link to={`/team/${a.id}`}>{a.name}</Link></span>)}.</> : 'Nobody wears this face. Choose it when you edit an agent.'}</p>{f.sheet && !f.changed.length && <section className="sec"><header><h2>Character sheet</h2></header><a href={f.sheet} target="_blank" rel="noreferrer"><img className="sheet card" src={f.sheet} alt={`${f.name} in seven moods, with a palette`} loading="lazy" /></a></section>}</div>
}

const url = (f: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error('That file could not be read.')); r.readAsDataURL(f) })
/** A square of at most 640 pixels, cut from the top of the picture, where faces are. Drawings and moving pictures stay as they are. */
export async function prepare(f: File) {
  if (!ACCEPT.split(',').includes(f.type)) throw new Error(`${f.name} is not a picture this site can show.`)
  if (['image/svg+xml', 'image/gif'].includes(f.type)) return url(f)
  const b = await createImageBitmap(f).catch(() => { throw new Error(`${f.name} could not be read as a picture.`) }), side = Math.min(b.width, b.height), size = Math.min(640, side), c = document.createElement('canvas')
  c.width = c.height = size; c.getContext('2d')!.drawImage(b, (b.width - side) / 2, (b.height - side) * 0.2, side, side, 0, 0, size, size); b.close()
  return c.toDataURL('image/webp', 0.9)
}
export function FaceEditor({ id }: { id?: string }) {
  const faces = useFaces(), old = faces?.find(f => f.id === id)
  if (!faces) return <Loading />
  if (id && !old) return <FacePage id={id} />
  return <FaceForm old={old} />
}
function FaceForm({ old }: { old?: Face }) {
  const [name, setName] = useState(old?.name ?? ''), [trait, setTrait] = useState(old?.trait ?? ''), [pics, setPics] = useState<Record<string, string | null>>({}), [busy, setBusy] = useState(false), [over, setOver] = useState(''), pick = useRef<HTMLInputElement>(null), slot = useRef('')
  const ready = old || pics.calm
  /** One file goes to the mood it was given to. Several are sorted by name: working.png is the working picture. */
  const take = async (files: File[], mood?: string) => {
    const sorted = files.length === 1 && mood ? [[mood, files[0]] as const] : files.map(f => [MOODS.find(m => f.name.toLowerCase().replace(/\.\w+$/, '') === m), f] as const), lost = sorted.filter(([m]) => !m).length
    await attempt(async () => { const next: Record<string, string> = {}; for (const [m, f] of sorted) if (m) next[m] = await prepare(f); setPics(p => ({ ...p, ...next })) })
    if (lost) toast(`${plural(lost, 'file')} left out: name each after its mood, such as working.png`, true)
  }
  const choose = (mood: string) => { slot.current = mood; pick.current!.value = ''; pick.current!.multiple = !mood; pick.current!.click() }
  const dropped = (e: DragEvent, mood?: string) => { e.preventDefault(); e.stopPropagation(); setOver(''); const files = [...e.dataTransfer.files]; if (files.length) void take(files, mood) }
  const save = async () => {
    setBusy(true); const r = await attempt(() => api<Face>(old ? 'PUT' : 'POST', old ? `/api/avatars/${old.id}` : '/api/avatars', { name, trait, pictures: pics }), 'Saved'); setBusy(false)
    if (r) go(`/team/faces/${r.id}`, true)
  }
  return <div className="page" onDragOver={e => e.preventDefault()} onDrop={e => dropped(e)}><Head back={old ? [`/team/faces/${old.id}`, old.name] : back} title={old ? `Edit ${old.name}` : 'New person'} sub="Drop pictures here. Files named after a mood, such as working.png, find their own place."><Button icon={L.Images} onClick={() => choose('')}>Choose several</Button></Head>
    <input ref={pick} type="file" accept={ACCEPT} hidden aria-label="Picture files" onChange={e => { const f = [...e.target.files ?? []]; if (f.length) void take(f, slot.current || undefined) }} />
    <form className="form" onSubmit={e => { e.preventDefault(); void save() }}><Field label="Name">{i => <input id={i} required value={name} maxLength={60} onChange={e => setName(e.target.value)} />}</Field><Field label="In a few words">{i => <input id={i} value={trait} maxLength={200} placeholder="Quiet, exact, remembers everything" onChange={e => setTrait(e.target.value)} />}</Field>
      <div className="wide moods">{MOODS.map(m => { const mine = pics[m] ?? (pics[m] === undefined && old?.changed.includes(m)), src = pics[m] === null ? undefined : pics[m] ?? old?.moods[m]
        return <div key={m} className={`card mood ${over === m ? 'over' : ''}`} onDragOver={e => { e.preventDefault(); setOver(m) }} onDragLeave={() => setOver('')} onDrop={e => dropped(e, m)}><Pic src={src} /><b>{say.moods[m][0]}{m === 'calm' && !old && <span className="muted"> (needed)</span>}</b><small>{pics[m] === null ? old?.shipped ? 'The original comes back when you save' : 'Removed when you save' : say.moods[m][1]}</small>
          <div className="row"><Button small icon={L.ImageUp} aria-label={`Replace the ${m} picture`} onClick={() => choose(m)}>{src ? 'Replace' : 'Choose'}</Button>{pics[m] !== undefined ? <Button small kind="quiet" icon={L.Undo2} onClick={() => setPics(({ [m]: _, ...rest }) => rest)}>Undo</Button> : mine && (old!.shipped || m !== 'calm') && <Button small kind="quiet" icon={old!.shipped ? L.Undo2 : L.Trash2} onClick={() => setPics({ ...pics, [m]: null })}>{old!.shipped ? 'Original' : 'Remove'}</Button>}</div></div> })}</div>
      <div className="form-end"><Button type="submit" kind="main" busy={busy} disabled={!name.trim() || !ready}>Save</Button><Button kind="quiet" onClick={() => go(old ? `/team/faces/${old.id}` : '/team/faces')}>Cancel</Button></div></form></div>
}
