// The projects of this installation. Each has a folder, a crew, a board, standing orders and a log of its own.
import { useEffect, useState } from 'react'
import * as L from 'lucide-react'
import { api, attempt, go, openProject, plural, project } from './store.ts'
import { Button, confirm, Empty, Field, Head, Link, Loading, Menu, Select, Tabs, useAppState, useProjects, type Project } from './ui.tsx'

export function ProjectMenu() {
  const list = useProjects().data, cur = list?.find(p => p.id === project), others = (list ?? []).filter(p => p.id !== project).reduce((n, p) => n + p.decide, 0)
  useEffect(() => { if (list && !cur) openProject('main') }, [list, cur]) // it was removed, here or in another tab
  return <Menu align="left" button={o => <button type="button" onClick={o} title={cur ? `Project: ${cur.name}` : 'Project'}><L.Box size={20} strokeWidth={1.9} /><span>{cur?.name ?? 'Project'}</span>{others > 0 && <em title="Decisions waiting in other projects">{others}</em>}</button>} items={[
    ...(list ?? []).map(p => ({ label: p.name, hint: p.decide ? `${plural(p.decide, 'decision')} waiting` : p.folder, icon: L.Box, on: p.id === project, run: () => { if (p.id !== project) openProject(p.id) } })),
    null, { label: 'New project', icon: L.FolderPlus, run: () => go('/projects/new') }, { label: 'All projects', icon: L.Boxes, run: () => go('/projects') }]} />
}
export function Projects() {
  const list = useProjects().data
  if (!list) return <Loading />
  return <div className="page" style={{ maxWidth: 880 }}><Head title="Projects" sub="Each has its own folder, crew, board, standing orders and log."><Button kind="main" icon={L.FolderPlus} onClick={() => go('/projects/new')}>New project</Button></Head>
    <div className="card">{list.map((p, n) => <div key={p.id} className="pad row" style={n ? { borderTop: '1px solid var(--line)' } : undefined}><span className="sq"><L.Box size={18} /></span><Link to={`/projects/${p.id}`} className="grow" style={{ minWidth: 0 }}><b className="clip" style={{ display: 'block' }}>{p.name}</b><small className="muted clip" style={{ display: 'block' }}>{[p.agents ? plural(p.agents, 'agent') : 'No crew yet', p.decide ? `${plural(p.decide, 'decision')} waiting` : '', p.folder].filter(Boolean).join(' · ')}</small></Link>{p.id === project ? <span className="chip good"><L.Check size={13} />Open</span> : <Button small onClick={() => openProject(p.id)}>Open</Button>}</div>)}</div></div>
}
type From = 'empty' | 'repo' | 'folder'
export function ProjectNew() {
  const s = useAppState(), list = useProjects().data, [from, setFrom] = useState<From>('empty'), [f, set] = useState({ name: '', repo: '', folder: '', crew_from: '' }), [busy, setBusy] = useState(false), p = (v: Partial<typeof f>) => set({ ...f, ...v })
  if (!s || !list) return <Loading />
  const crews = list.filter(x => x.agents), submit = async () => {
    setBusy(true)
    const r = await attempt<Project>(() => api('POST', '/api/projects', { name: f.name, crew_from: f.crew_from || undefined, ...(from === 'empty' ? {} : { [from]: f[from] }) }))
    setBusy(false); if (r) openProject(r.id, f.crew_from ? '/team' : '/setup')
  }
  return <div className="page" style={{ maxWidth: 720 }}><Head back={['/projects', 'Projects']} title="New project" /><form className="form" onSubmit={e => { e.preventDefault(); void submit() }}>
    <Field label="Name" wide>{i => <input id={i} required autoFocus maxLength={60} value={f.name} onChange={e => p({ name: e.target.value })} />}</Field>
    <div className="field wide"><Tabs value={from} onChange={setFrom} tabs={[['empty', 'Start empty', L.FilePlus], ['repo', 'Clone a repository', L.GitBranch], ['folder', 'Use a folder', L.Folder]]} />{from === 'empty' && <small>{`Makes a folder with a new git repository in ${s.projects}.`}</small>}</div>
    {from === 'repo' && <Field wide label="Repository" hint={`Cloned into ${s.projects}, with the git access this server has.`}>{i => <input id={i} required placeholder="https://github.com/you/project.git" value={f.repo} onChange={e => p({ repo: e.target.value })} />}</Field>}
    {from === 'folder' && <Field wide label="Folder on this server" hint={`Stays where it is. Inside ${s.roots.join(' or ')}.`}>{i => <input id={i} required value={f.folder} onChange={e => p({ folder: e.target.value })} />}</Field>}
    <Field wide label="Crew" hint={f.crew_from ? 'A copy with the same roles and limits. From then on the two crews are separate. Standing orders are not copied.' : 'Pip, the quartermaster, helps you put a crew together next.'}>{i => <Select id={i} value={f.crew_from} onChange={crew_from => p({ crew_from })} options={[['', 'Start without a crew'], ...crews.map(x => [x.id, `Copy the crew of ${x.name}`] as [string, string])]} />}</Field>
    <div className="form-end"><Button type="submit" kind="main" icon={L.FolderPlus} busy={busy}>{busy && from === 'repo' ? 'Cloning' : 'Create project'}</Button></div></form></div>
}
export function ProjectEditor({ id }: { id: string }) {
  const list = useProjects().data, p = list?.find(x => x.id === id)
  if (!list) return <Loading />
  return p ? <Edit key={`${p.name}:${p.folder}`} p={p} /> : <div className="page"><Empty icon={L.Box} title="That project does not exist" action={<Button onClick={() => go('/projects')}>All projects</Button>} /></div>
}
function Edit({ p }: { p: Project }) {
  const [name, setName] = useState(p.name), [folder, setFolder] = useState(p.folder)
  return <div className="page" style={{ maxWidth: 720 }}><Head back={['/projects', 'Projects']} title={p.name}>{p.id !== project && <Button icon={L.LogIn} onClick={() => openProject(p.id)}>Open</Button>}{!p.home && <Button kind="quiet" icon={L.Trash2} title="Remove this project" onClick={async () => {
    if (!await confirm(`Remove ${p.name}?`, 'Its crew and standing orders stop. The folder, its files and all records stay, and come back when you add the same folder again.', 'Remove')) return
    if (await attempt(async () => { await api('DELETE', `/api/projects/${p.id}`); return true })) { if (p.id === project) openProject('main', '/projects'); else go('/projects', true) }
  }} />}</Head><form className="form" onSubmit={e => { e.preventDefault(); void attempt(() => api('PUT', `/api/projects/${p.id}`, { name, folder }), 'Saved') }}>
    <Field wide label="Name">{i => <input id={i} required maxLength={60} value={name} onChange={e => setName(e.target.value)} />}</Field>
    <Field wide label="Folder" hint="Agents that work in this folder move with it. Nothing on disk is moved.">{i => <input id={i} required value={folder} onChange={e => setFolder(e.target.value)} />}</Field>
    <div className="form-end"><Button type="submit" kind="main" disabled={name === p.name && folder === p.folder}>Save</Button></div></form></div>
}
