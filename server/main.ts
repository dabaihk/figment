import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { extname, join, normalize } from 'node:path'
import { cpus, loadavg, totalmem, hostname, userInfo } from 'node:os'
import { createHash, randomBytes } from 'node:crypto'
import { WebSocketServer, type WebSocket } from 'ws'
import { config } from './config.ts'
import { login } from './login.ts'
import * as codexAccount from './drivers/codex-account.ts'
import { isInstalled, fullAccess } from './drivers/codex.ts'
import { all, one, run, setSetting, setting } from './db.ts'
import { bus, changed } from './bus.ts'
import * as auth from './auth.ts'
import * as mobile from './mobile.ts'
import * as T from './threads.ts'
import * as team from './team.ts'
import * as prices from './prices.ts'
import { usesCredits } from './plans.ts'
import * as backends from './backends.ts'
import { clearUp } from './processes.ts'
import * as trig from './triggers.ts'
import * as files from './files.ts'
import * as term from './term.ts'
import * as help from './help.ts'
import * as self from './self.ts'
import * as stats from './stats.ts'
import * as updates from './updates.ts'
import { chooseUsage, startUsage, usage } from './usage.ts'
import * as bugs from './bugs.ts'
import * as attention from './attention.ts'
import { settle } from './cards.ts'
import { followUp } from './followup.ts'
import * as journal from './journal.ts'
import { buildIn, buildInAll } from './builtin.ts'
import * as branches from './branches.ts'
import * as dictation from './dictation.ts'
import * as faces from './faces.ts'
import * as projects from './projects.ts'
import * as messages from './messages.ts'
import * as flows from './workflows.ts'
import * as plugins from './plugins.ts'
import * as setup from './setup.ts'
import * as onboarding from './onboarding.ts'
import * as quartermaster from './quartermaster.ts'
import { guide } from './guide.ts'
import { nodeTypes } from './nodes.ts'
import { TEMPLATES } from './templates.ts'
import { isBackend } from './drivers/index.ts'
import { Items, type Op } from './drivers/driver.ts'

const { Problem } = T
// With no way in configured, this is somebody trying it out: open it on this machine with a token for this run.
const trial = !config.hostname && !config.localSha ? randomBytes(18).toString('base64url') : ''
if (trial) config.localSha = createHash('sha256').update(trial).digest('hex')

// ---------------------------------------------------------------- account
/** The page asks often, and what it hears may be a minute old. */
const readAccount = login

// ---------------------------------------------------------------- routes
type Ctx = { q: URLSearchParams; body: any; p: string[]; who: auth.Who; /** The one the page is on. */ readonly project: string }
type Handler = (c: Ctx) => unknown
const routes: { method: string; path: string; match: RegExp; run: Handler }[] = []
const on = (method: string, path: string, h: Handler) => routes.push({ method, path, match: new RegExp(`^${path.replace(/:n/g, '(\\d+)').replace(/:id/g, '([\\w-]+)')}$`), run: h })
/** A request without the names and numbers in its address, for bug reports. */
const pattern = (method: string, path: string) => { const r = routes.find(r => r.method === method && r.match.exec(path)); return r ? `${method} ${r.path}` : 'Another request' }
/** Names the pages that are on disk now, so that a tab from before an update can tell that it is old. */
const build = () => { try { return /<script[^>]* src="([^"]+)"/.exec(readFileSync(join(import.meta.dirname, '../dist/index.html'), 'utf8'))?.[1] ?? '' } catch { return '' } }
const need = (v: string | null, what: string) => { if (!v) throw new Problem(`Missing ${what}.`); return v }

/** Nothing where Codex is not installed. Who is signed in is only told to the page of the settings. */
const codexState = async () => await isInstalled() ? { account: codexAccount.account().state, models: T.models('codex'), limits: setting('limits:codex', {}), full: fullAccess() } : null
on('GET', '/api/state', async c => ({
  build: build(), who: { name: c.who.name, via: c.who.via }, captain: faces.captain(), account: await readAccount(), limits: setting('limits', {}), project: projects.projectById(c.project), projects: config.projects, paused: projects.own(c.project, 'paused', false), mission: projects.own(c.project, 'mission', ''), dayLimit: team.dayLimit(), plans: team.plansOut(c.project), credits: usesCredits(), prices: { source: prices.SOURCE, date: prices.DATE }, automatic: team.automaticToday(), timezone: config.timezone,
  backends: backends.brief(), codex: await codexState(), models: T.models(), modes: T.MODES, efforts: T.EFFORTS, roots: files.rootList(), cwd: projects.projectById(c.project).folder, asks: T.pendingAsks().filter(a => T.thread(a.thread).project === c.project), live: team.liveRuns(), spend: stats.spend(),
  slots: { used: T.liveThreads().length, ...T.capacity(), working: team.liveRuns().length, low: T.lowMemory(), chosen: { max: setting('max_live', 0), crew: setting('max_crew', 0) } }, port: config.port, title: config.title, host: { name: hostname(), user: userInfo().username, load: loadavg()[0] / cpus().length, memory: 1 - T.freeMemory() / totalmem() },
  folders: [...new Set(T.listThreads(c.project).map(t => t.cwd).filter(Boolean))].slice(0, 30),
}))
on('POST', '/api/account/check', () => readAccount(true).then(v => { changed('account'); return v }))
on('POST', '/api/account/signin', () => term.open(config.defaultCwd, 'Sign in to Claude', `${config.claudePath} auth login --console`))
on('POST', '/api/plans/:id/try', c => { if (!isBackend(c.p[0])) throw new Problem('Unknown program.', 404); team.tryPlan(c.p[0]); return {} })
// ---- the ways to pay. No answer holds a key, only its last four characters.
const way = (id: string) => { if (!isBackend(id)) throw new Problem('Unknown backend.', 404); return id }
/** Sessions that hold an old key end, so that the next turn takes what is there now. */
const letGo = async (b: string) => { const open = T.liveThreads().filter(t => t.used === b); if (open.some(t => t.state !== 'ready')) throw new Problem('A session is at work with this key. Stop it first.', 409); await Promise.all(open.map(t => t.close())) }
const ways = async () => { await login(); return backends.list() }
on('GET', '/api/backends', ways)
on('PUT', '/api/backends/:id', c => { backends.save(way(c.p[0]), c.body); team.paysAgain(); return ways() })
on('PUT', '/api/backends/:id/key', async c => { const b = way(c.p[0]); await letGo(b); backends.enter(b, String(c.body.key ?? '')); team.paysAgain(); return ways() })
on('DELETE', '/api/backends/:id/key', async c => { const b = way(c.p[0]); await letGo(b); backends.forget(b); return ways() })
on('GET', '/api/usage', c => stats.usage(c.project, Date.now() - Math.min(366, Math.max(1, Number(c.q.get('days')) || 7)) * 86_400_000))
on('GET', '/api/codex', () => codexAccount.page())
on('POST', '/api/codex/check', () => codexAccount.page(true))
on('POST', '/api/codex/signin', async () => { if (!await isInstalled()) throw new Problem('Codex is not installed on this server.', 409); return codexAccount.signIn() })
on('POST', '/api/codex/cancel', () => codexAccount.cancel())
on('POST', '/api/codex/signout', async () => {
  const open = T.liveThreads().filter(t => t.used === 'codex'); if (open.some(t => t.state !== 'ready')) throw new Problem('A Codex session is at work. Stop it first.', 409)
  await Promise.all(open.map(t => t.close())); return codexAccount.signOut()
})
on('PUT', '/api/settings', c => { for (const k of ['max_live', 'max_crew']) if (c.body[k] !== undefined) { setSetting(k, Math.min(100, Math.max(0, Math.floor(Number(c.body[k])) || 0))); changed('settings'); void team.dispatch() } if (c.body.paused !== undefined) team.setPaused(c.project, !!c.body.paused); if (c.body.day_limit !== undefined) { setSetting('day_limit', Math.max(0, Number(c.body.day_limit) || 0)); changed('settings'); void team.dispatch() } if (c.body.codex_credits !== undefined) { setSetting('codex_credits', !!c.body.codex_credits); changed('settings'); void team.dispatch() } if (c.body.codex_full_access !== undefined) { setSetting('codex_full_access', c.body.codex_full_access === true); changed('settings'); void T.refit('codex') } if (c.body.trust) { T.trust(files.allowed(String(c.body.trust))); changed('settings') } if (c.body.mission !== undefined) { projects.setOwn(c.project, 'mission', String(c.body.mission).slice(0, 4000)); changed('settings') } return {} })

on('GET', '/api/usage-sharing', usage)
on('PUT', '/api/usage-sharing', c => {
  if (typeof c.body?.enabled !== 'boolean') throw new Problem('Choose whether to share usage data.')
  return chooseUsage(c.body.enabled)
})
on('POST', '/api/bugs/details', c => ({ details: bugs.details(c.body, pattern) }))
on('POST', '/api/bugs', c => bugs.report(c.body))
on('GET', '/api/updates', () => updates.updates())
on('PUT', '/api/updates', c => { if (typeof c.body.automatic !== 'boolean') throw new Problem('Say whether updates install themselves.'); return updates.setAutomatic(c.body.automatic) })
on('POST', '/api/updates/check', () => updates.check())
on('POST', '/api/updates/install', () => updates.install())

on('PUT', '/api/captain', c => faces.saveCaptain(c.body))

on('GET', '/api/projects', () => projects.projects().map(p => ({ ...p, home: p.id === projects.HOME, agents: team.agents(p.id).length, decide: attention.queue(p.id).items.filter(i => i.level === 'decide').length })))
on('POST', '/api/projects', async c => { const p = await projects.createProject(c.body); buildIn(p.id); return p })
on('PUT', '/api/projects/:id', c => projects.saveProject(c.p[0], c.body))
on('DELETE', '/api/projects/:id', c => projects.closeProject(c.p[0]))

on('GET', '/api/threads', c => T.listThreads(c.project))
on('POST', '/api/threads', async c => { const t = await T.startThread({ ...pickStart(c.body), human: true, project: c.project, cwd: files.allowed(c.body.cwd || projects.projectById(c.project).folder) }); return { id: t.id } })
const pickStart = (b: any) => ({ prompt: String(b.prompt ?? ''), images: b.images ?? [], model: b.model, effort: b.effort, mode: T.MODES.includes(b.mode) ? b.mode : 'default', title: b.title, backend: isBackend(b.backend) ? b.backend : undefined })
on('GET', '/api/threads/:id/earlier', c => {
  const driver = T.driverFor(c.p[0]), file = driver.fileOf(c.p[0]); if (!file) return { items: [], start: 0 }
  const r = driver.back(file, Number(c.q.get('before'))), items = new Items(); r.items.forEach(i => items.put(i))
  return { items: items.list, start: r.start }
})
on('GET', '/api/threads/:id/subagent/:id', c => T.driverFor(c.p[0]).subagent(c.p[0], c.p[1]))
on('POST', '/api/threads/:id/send', c => T.thread(c.p[0]).send(String(c.body.text ?? ''), c.body.images ?? [], c.body.how, { human: true }))
on('POST', '/api/threads/:id/stop', c => T.thread(c.p[0]).stop())
on('POST', '/api/threads/:id/close', c => T.thread(c.p[0]).close())
on('POST', '/api/threads/:id/configure', c => T.thread(c.p[0]).configure(c.body))
on('POST', '/api/threads/:id/asks/:id', c => T.thread(c.p[0]).answer(c.p[1], c.body.terminal ? { ...c.body, message: help.withOutput(c.p[0], c.p[1], c.body.message) } : c.body))
on('POST', '/api/threads/:id/asks/:id/terminal', c => help.openTerminal(c.p[0], c.p[1]))
on('POST', '/api/threads/:id/fork', async c => ({ id: await branches.fork(c.p[0], c.body.upTo) }))
on('POST', '/api/threads/:id/side', async c => ({ id: await branches.side(c.p[0], String(c.body.text ?? ''), c.body.images ?? [], c.body.upTo) }))
on('POST', '/api/threads/:id/back', c => branches.bringBack(c.p[0], c.body.how === 'summary' ? 'summary' : 'answer'))
on('POST', '/api/threads/:id/discard', c => branches.discard(c.p[0]))
on('POST', '/api/threads/:id/takeover', c => T.takeOver(c.p[0]))
on('POST', '/api/threads/:id/rename', c => T.rename(c.p[0], String(c.body.title ?? '')))
on('POST', '/api/threads/:id/mark', c => T.mark(c.p[0], Object.fromEntries(['pinned', 'archived', 'unread'].filter(k => typeof c.body[k] === 'boolean').map(k => [k, c.body[k]]))))
on('POST', '/api/threads/:id/rewind', async c => { const t = T.thread(c.p[0]); if (!t.driver.can.rewind) throw new Problem('The program behind this session cannot put files back.'); if (!t.session) throw new Problem('Files can be rewound only while the session is running here.'); return t.session.rewind(c.body.message, !!c.body.dry) })
on('POST', '/api/threads/:id/background/:id/stop', c => T.thread(c.p[0]).session?.stopJob(c.p[1]))
on('POST', '/api/dictation', c => dictation.correct(c.project, String(c.body.text ?? ''), files.allowed(c.body.cwd || projects.projectById(c.project).folder)))
on('GET', '/api/commands', c => T.commands(c.q.get('cwd') ?? ''))
on('PUT', '/api/queue/:n', c => { run('update queue set text=? where id=?', String(c.body.text ?? ''), Number(c.p[0])); poke(c.body.thread) })
on('DELETE', '/api/queue/:n', c => { const r = one('select thread_id from queue where id=?', Number(c.p[0])); run('delete from queue where id=?', Number(c.p[0])); if (r) poke(r.thread_id) })
const poke = (id: string) => { try { T.thread(id).emit('state') } catch { /* gone */ } }

on('GET', '/api/attention', c => attention.queue(c.project))
on('POST', '/api/attend', c => journal.attend(c.project))
on('GET', '/api/briefing', c => journal.briefing(c.project))
on('GET', '/api/journal', c => journal.pages(c.project, c.q.get('before') ?? undefined))
on('POST', '/api/journal/write', c => { const why = journal.keepLog(c.project, 'you'); if (why) throw new Problem(why, 409) })
on('POST', '/api/attention/read', c => attention.markRead((c.body.keys ?? []).map(String), !!c.body.unread, c.project))
on('POST', '/api/attention/settle', c => settle(c.project, String(c.body.key ?? ''), String(c.body.act ?? ''), String(c.body.note ?? '')))
on('POST', '/api/attention/snooze', c => attention.snooze(c.project, String(c.body.key), c.body))
on('POST', '/api/attention/unsnooze', c => attention.unsnooze(c.project, String(c.body.key), c.body.until))
on('POST', '/api/follow-ups', c => followUp(String(c.body.key ?? ''), c.body))
on('POST', '/api/attention/caught-up', c => attention.caughtUp(c.project))
on('GET', '/api/agents', c => c.q.get('all') ? team.everyone(c.project) : team.agents(c.project))
on('POST', '/api/agents', c => team.saveAgent(undefined, c.body, c.project))
on('PUT', '/api/agents/:id', c => team.saveAgent(c.p[0], c.body))
on('POST', '/api/agents/:id/checkin', c => team.createCheckin(c.p[0], c.body.note ?? ''))
on('GET', '/api/agents/:id/memory', c => self.allNotes(c.p[0]))
on('POST', '/api/agents/:id/memory', c => self.remember(c.p[0], String(c.body.text ?? '')))
on('DELETE', '/api/agents/:id/memory/:n', c => self.forget(c.p[0], Number(c.p[1])))
on('GET', '/api/moods', () => faces.moods())
on('GET', '/api/avatars', () => faces.faces())
on('POST', '/api/avatars', c => faces.saveFace(undefined, c.body))
on('PUT', '/api/avatars/:id', c => faces.saveFace(c.p[0], c.body))
on('DELETE', '/api/avatars/:id', c => faces.dropFace(c.p[0]))
on('GET', '/api/tasks', c => team.tasks(`t.project=? and (t.status not in ('done','canceled') or t.updated_at > ?)`, c.project, Date.now() - 14 * 86_400_000).map(team.withHeld))
on('POST', '/api/tasks', c => team.createTask(c.body, 'you', { project: c.project }))
on('GET', '/api/tasks/:n', c => ({ ...team.taskPage(Number(c.p[0])), notes: self.notesOn(Number(c.p[0])) }))
on('PUT', '/api/tasks/:n', c => team.updateTask(Number(c.p[0]), c.body))
on('DELETE', '/api/tasks/:n', c => team.deleteTask(Number(c.p[0])))
on('POST', '/api/tasks/:n/comment', c => { team.comment(Number(c.p[0]), 'you', String(c.body.body ?? '')) })
on('POST', '/api/tasks/:n/review', c => team.review(Number(c.p[0]), c.body.verdict === 'accept' ? 'accept' : 'reject', c.body.note ?? ''))
on('GET', '/api/runs', c => all(`select r.*, t.title, t.kind from runs r join tasks t on t.id=r.task_id where t.project=? and (? is null or r.agent_id=?) order by r.id desc limit 100`, c.project, c.q.get('agent'), c.q.get('agent')))
on('POST', '/api/runs/:n/rate', c => team.rate(Number(c.p[0]), Number(c.body.rating)))
on('GET', '/api/reports', c => all('select id, run_id, task_id, agent_id, title, kind, metrics, created_at, read_at, substr(body,1,280) excerpt from reports where project=? order by id desc limit 300', c.project).map(r => ({ ...r, metrics: JSON.parse(r.metrics) })))
on('GET', '/api/reports/:n', c => { const r = one('select * from reports where id=?', Number(c.p[0])); if (!r) throw new Problem('That report does not exist.', 404); return { ...r, metrics: JSON.parse(r.metrics) } })
on('DELETE', '/api/reports/:n', c => { run('delete from reports where id=?', Number(c.p[0])); changed('reports') })
on('GET', '/api/triggers', c => trig.triggers(c.project))
on('POST', '/api/triggers', c => trig.saveTrigger(undefined, c.body, c.project))
on('PUT', '/api/triggers/:id', c => trig.saveTrigger(c.p[0], c.body, c.project))
on('DELETE', '/api/triggers/:id', c => trig.deleteTrigger(c.p[0]))
on('POST', '/api/triggers/:id/fire', c => { trig.fire(c.p[0], { title: 'Run by hand' }, true); return trig.triggerById(c.p[0]) })
on('GET', '/api/events', c => all(`select * from events where project=? and type not like 'hook.%' and id < ? order by id desc limit ?`, c.project, Number(c.q.get('before') ?? Number.MAX_SAFE_INTEGER), Math.min(200, Number(c.q.get('limit') ?? 60))).map(e => ({ ...e, payload: JSON.parse(e.payload) })))
on('GET', '/api/performance', c => stats.performance(c.project, Math.min(90, Math.max(7, Number(c.q.get('days') ?? 30)))))
on('GET', '/api/timeline', c => stats.timeline(c.project, Number(c.q.get('from')), Number(c.q.get('to'))))

on('GET', '/api/channels', c => messages.channels(c.project))
on('POST', '/api/channels', c => c.body.agent ? messages.direct(c.project, 'you', String(c.body.agent)) : messages.saveChannel(undefined, c.body, c.project))
on('PUT', '/api/channels/:n', c => messages.saveChannel(Number(c.p[0]), c.body, c.project))
on('GET', '/api/channels/:n/messages', c => messages.messages(Number(c.p[0]), Number(c.q.get('before')) || undefined))
on('POST', '/api/channels/:n/messages', c => messages.say(Number(c.p[0]), String(c.body.body ?? ''), c.body.reply_to))
on('POST', '/api/channels/:n/seen', c => messages.seen(Number(c.p[0])))

on('GET', '/api/workflows', c => flows.workflows(c.project))
on('POST', '/api/workflows', c => flows.saveWorkflow(undefined, c.body, c.project))
on('GET', '/api/workflows/:id', c => flows.workflowById(c.p[0]))
on('PUT', '/api/workflows/:id', c => flows.saveWorkflow(c.p[0], c.body, c.project))
on('DELETE', '/api/workflows/:id', c => flows.deleteWorkflow(c.p[0]))
on('POST', '/api/workflows/:id/start', c => ({ id: flows.startFlow(c.p[0], c.body) }))
on('GET', '/api/node-types', () => nodeTypes())
on('GET', '/api/templates', () => [...TEMPLATES, ...plugins.templates()])
on('GET', '/api/flows', c => flows.flows(c.project, c.q.get('workflow')))
on('GET', '/api/flows/:n', c => flows.flowPage(Number(c.p[0])))
on('POST', '/api/flows/:n/stop', c => flows.stopFlow(Number(c.p[0])))
on('POST', '/api/flows/:n/resume', c => flows.resumeFlow(Number(c.p[0])))
on('POST', '/api/steps/:n/answer', c => flows.answerStep(Number(c.p[0]), c.body.yes === true, String(c.body.note ?? '')))

// The setup of a project as one document. docs/api.md describes it for scripts, `figment_guide` for agents.
on('GET', '/api/setup', c => setup.readSetup(c.project))
on('POST', '/api/setup', c => setup.applySetup(c.project, c.body))
on('POST', '/api/setup/check', c => setup.checkSetup(c.project, c.body))
on('GET', '/api/setup/guide', () => ({ text: guide() }))
on('GET', '/api/proposals/:n', c => setup.proposal(Number(c.p[0])))
on('POST', '/api/proposals/:n/answer', c => { if (typeof c.body.yes !== 'boolean') throw new Problem('Say yes or no.'); return setup.answerProposal(Number(c.p[0]), c.body.yes, String(c.body.note ?? '')) })
on('GET', '/api/onboarding', () => onboarding.QUESTIONS)
on('POST', '/api/onboarding/plan', c => { const p = onboarding.planFrom(c.project, c.body.answers); return { ...p, changes: setup.checkSetup(c.project, p.setup) } })
on('POST', '/api/onboarding/talk', c => onboarding.talk(c.project, c.body))
on('GET', '/api/quartermaster', c => quartermaster.bridge(c.project))
on('POST', '/api/quartermaster', c => quartermaster.tell(c.project, c.body))

on('GET', '/api/plugins', c => ({ plugins: plugins.plugins(c.project), libraries: plugins.LIBRARIES }))
on('POST', '/api/plugins', c => plugins.addPlugin(c.body))
on('POST', '/api/plugins/:id/update', c => plugins.updatePlugin(c.p[0]))
on('PUT', '/api/plugins/:id', c => plugins.trustPlugin(c.p[0], c.body.trusted === true))
on('DELETE', '/api/plugins/:id', c => plugins.dropPlugin(c.p[0]))
on('GET', '/api/plugins/:id/skills/:id', c => plugins.skillText(c.p[0], c.p[1]))
on('PUT', '/api/plugins/:id/skills/:id', c => plugins.give(c.p[0], c.p[1], (c.body.to ?? []).map(String), c.project))
on('POST', '/api/skills', c => plugins.writeSkill(c.body))
on('DELETE', '/api/skills/:id', c => plugins.dropSkill(c.p[0]))

on('GET', '/api/trust', c => T.trustOf(files.allowed(need(c.q.get('cwd'), 'folder')), c.q.get('backend') === 'codex' ? 'codex' : 'claude'))
on('GET', '/api/files', c => files.list(c.q.get('path') || projects.projectById(c.project).folder))
on('GET', '/api/file', c => files.read(need(c.q.get('path'), 'path')))
on('PUT', '/api/file', c => files.write(need(c.body.path, 'path'), String(c.body.text ?? ''), c.body.mtime))
on('GET', '/api/find', c => files.find(need(c.q.get('cwd'), 'folder'), c.q.get('q') ?? ''))
on('GET', '/api/grep', c => files.grep(need(c.q.get('cwd'), 'folder'), c.q.get('q') ?? ''))
on('GET', '/api/git', c => files.status(need(c.q.get('cwd'), 'folder')))
on('GET', '/api/diff', async c => ({ text: await files.diff(need(c.q.get('cwd'), 'folder'), c.q.get('path') ?? undefined) }))
on('GET', '/api/worktrees', c => files.branches(need(c.q.get('cwd'), 'folder')))
on('POST', '/api/worktrees', c => files.addWorktree(c.body.cwd, String(c.body.name ?? '')))
on('GET', '/api/terms', () => term.list())
on('POST', '/api/terms', c => term.open(c.body.cwd ? files.allowed(c.body.cwd) : projects.projectById(c.project).folder, c.body.title))
on('DELETE', '/api/terms/:id', c => term.close(c.p[0]))

// ---------------------------------------------------------------- http
const HEADERS = {
  'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
}
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp' }
const dist = join(import.meta.dirname, '../dist')
const send = (res: ServerResponse, code: number, body: unknown) => { res.writeHead(code, { ...HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body ?? {})) }
async function readText(req: IncomingMessage, max: number) {
  const parts: Buffer[] = []; let n = 0
  for await (const c of req) { n += c.length; if (n > max) throw new Problem('That is too large to send.', 413); parts.push(c) }
  return Buffer.concat(parts).toString('utf8')
}
async function readBody(req: IncomingMessage, max = 25_000_000) {
  const text = await readText(req, max)
  if (!text) return {}
  try { return JSON.parse(text) } catch { throw new Problem('The request is not valid JSON.') }
}
/** Pages say which project they are on; a plain link says it in the address. One that is gone is an error, never another project. */
const projectFor = (req: IncomingMessage, q: URLSearchParams) => projects.projectById(String(req.headers['x-figment-project'] || q.get('project') || projects.HOME)).id
/** A device may manage its own access. Only a local or certificate login can manage pairings. */
async function mobileAPI(req: IncomingMessage, res: ServerResponse, path: string, who: auth.Who) {
  if (req.headers.origin !== undefined && !auth.ownPage(req, who)) throw new Problem('Wrong origin.', 403)
  if (req.method !== 'GET') {
    const body = await readBody(req, 2048)
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length) throw new Problem('Expected an empty object.')
  }
  if (who.via === 'mobile') {
    if (who.bearer && auth.identify(req)) {
      if (path === '/api/mobile/session' && req.method === 'POST') {
        const { cookie, expires } = mobile.session(who)
        res.setHeader('set-cookie', cookie)
        return send(res, 200, { expires })
      }
      if (path === '/api/mobile/self' && req.method === 'DELETE') return send(res, 200, mobile.revoke(who.id))
    }
  } else {
    if (path === '/api/mobile' && req.method === 'GET') return send(res, 200, mobile.status())
    if (path === '/api/mobile/invite' && req.method === 'POST') return send(res, 200, mobile.invite())
    const device = /^\/api\/mobile\/devices\/([\w-]+)$/.exec(path)
    if (device && req.method === 'DELETE') return send(res, 200, mobile.revoke(device[1]))
  }
  throw new Problem('This login cannot manage those settings.', 403)
}
const server = createServer(async (req, res) => {
  try {
    if (!auth.validRequest(req)) throw new Problem('Invalid host or origin.', 403)
    const url = new URL(req.url ?? '/', 'http://x'), path = url.pathname
    if (auth.isMobileHost(req)) {
      if (path === '/local' || path.startsWith('/hooks/')) throw new Problem('Local access only.', 403)
      if (req.method !== 'GET' && req.headers['x-figment'] !== '1') throw new Problem('Missing write header.', 403)
      if (path === '/api/mobile/pair' && req.method === 'POST') return send(res, 200, mobile.pair(await readBody(req, 2048)))
    }
    // Hook calls come from this machine and carry their own secret in the path.
    const h = /^\/hooks\/([\w-]{20,})$/.exec(path)
    if (h && req.method === 'POST' && auth.isLocalHost(req)) { trig.hook(h[1], await readBody(req, 200_000)); return send(res, 202, { accepted: true }) }
    if (path === '/local' && config.localSha && auth.isLocalHost(req)) {
      if (req.method !== 'POST') { res.writeHead(200, { ...HEADERS, 'content-type': TYPES['.html'] }); return res.end('<title>Figment</title><h1>Figment</h1><p>They were once imaginary. You need a token to meet them.</p><form method="post"><label>Local token <input name="token" type="password" autofocus></label> <button>Open</button></form>') }
      const visit = auth.localLogin(new URLSearchParams(await readText(req, 2000)).get('token') ?? '')
      if (!visit) return send(res, 403, { error: 'Wrong token.' })
      res.writeHead(303, { 'set-cookie': `figment_local=${visit}; HttpOnly; SameSite=Strict; Path=/`, location: '/' }); return res.end()
    }
    const who = auth.identify(req)
    if (!who) return send(res, 403, { error: auth.isMobileHost(req) ? 'Pair this device to continue.' : 'A client certificate on the access list is needed.' })
    if (path.startsWith('/api/') && auth.crossSite(req)) return send(res, 403, { error: 'This request did not come from the site itself.' })
    if (path.startsWith('/api/') && req.method !== 'GET' && (!auth.ownPage(req, who) || req.headers['x-figment'] !== '1')) throw new Problem('This request did not come from the site itself.', 403)
    if (path === '/api/mobile' || path.startsWith('/api/mobile/')) return await mobileAPI(req, res, path, who)
    if (path === '/api/raw') { const f = files.raw(need(url.searchParams.get('path'), 'path')); res.writeHead(200, { ...HEADERS, 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}` }); return res.end(f.body) }
    if (path === '/api/journal.md') { res.writeHead(200, { ...HEADERS, 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': 'attachment; filename="captains-log.md"' }); return res.end(journal.markdown(projectFor(req, url.searchParams))) }
    if (path.startsWith('/api/')) {
      for (const r of routes) {
        const m = r.method === req.method && r.match.exec(path)
        if (!m) continue
        const body = req.method === 'GET' ? {} : await readBody(req)
        // A device may have been revoked while uploading the body.
        if (who.via === 'mobile' && req.method !== 'GET' && !auth.identify(req)) throw new Problem('Device access ended.', 403)
        return send(res, 200, await r.run({ q: url.searchParams, body, p: m.slice(1), who, get project() { return projectFor(req, url.searchParams) } }))
      }
      return send(res, 404, { error: 'No such address.' })
    }
    const face = /^\/avatars\/([a-z0-9-]+)\/([a-z]+)$/.exec(path)
    if (face || path === '/avatars/you') {
      const f = face ? faces.picture(face[1], face[2]) : faces.captainPicture(); if (!f) return send(res, 404, { error: 'No such picture.' })
      // An SVG opened by itself is a page of its own: it may run nothing and load nothing.
      res.writeHead(200, { ...HEADERS, 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox", 'content-type': f.type, 'cache-control': url.searchParams.has('v') ? 'private, max-age=31536000, immutable' : 'no-cache' }); return res.end(f.body)
    }
    const file = join(dist, normalize(path)), hit = file.startsWith(dist + '/') && existsSync(file) && statSync(file).isFile() ? file : join(dist, 'index.html')
    if (!existsSync(hit)) return send(res, 503, { error: 'The pages have not been built.' })
    res.writeHead(200, { ...HEADERS, 'content-type': TYPES[extname(hit)] ?? 'application/octet-stream', 'cache-control': path.startsWith('/assets/') ? 'private, max-age=31536000, immutable' : 'no-cache' })
    createReadStream(hit).on('error', () => res.destroy()).pipe(res)
  } catch (e: any) {
    const code = e instanceof Problem || e instanceof backends.Wrong ? e.status : 500
    if (code === 500) { console.error(e); bugs.noteError(pattern(req.method ?? '', (req.url ?? '').split('?')[0]), e) }
    if (!res.headersSent) send(res, code, { error: code === 500 ? `Something went wrong: ${e.message}` : e.message })
    else res.end()
  }
})

// ---------------------------------------------------------------- live updates
const wss = new WebSocketServer({ noServer: true, maxPayload: 8_000_000, perMessageDeflate: { threshold: 2048 } })
server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => socket.destroy())
  try {
    const who = req.url === '/ws' && auth.validRequest(req) && auth.identify(req)
    if (!who || auth.crossSite(req) || !auth.ownPage(req, who)) return void socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    wss.handleUpgrade(req, socket, head, ws => connect(ws, who))
  } catch { socket.destroy() }
})
const say = (ws: WebSocket, m: unknown) => { if (ws.readyState === 1 && ws.bufferedAmount < 30_000_000) ws.send(JSON.stringify(m)) }
bus.on('changed', what => { for (const ws of wss.clients) say(ws, { t: 'changed', what }) })
bus.on('event', e => { if (!e.type.startsWith('hook.')) for (const ws of wss.clients) say(ws, { t: 'event', e }) })

function connect(ws: WebSocket, who: auth.Who) {
  const watching = new Map<string, () => void>(), terms = new Map<string, () => void>()
  let alive = true
  ws.on('error', () => ws.terminate()) // a message that is too large, a broken frame
  if (who.via === 'mobile') mobile.track(ws, who)
  ws.on('pong', () => { alive = true })
  const beat = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping() }, 30_000)
  ws.on('message', raw => {
    if (ws.readyState !== 1 || (who.via === 'mobile' && who.expires <= Date.now())) return ws.terminate()
    let m: any
    try { m = JSON.parse(String(raw)) } catch { return }
    try {
      if (m.t === 'watch' && !watching.has(m.id)) {
        const t = T.thread(m.id); t.load(); t.viewers++; t.follow()
        run('update threads set unread=0 where id=? and unread=1', m.id)
        const ops = (o: Op[]) => say(ws, { t: 'ops', id: m.id, ops: o }), state = () => say(ws, { t: 'thread', id: m.id, view: t.view() })
        t.on('ops', ops); t.on('state', state)
        watching.set(m.id, () => { t.off('ops', ops); t.off('state', state); if (!--t.viewers) t.unfollow() })
        say(ws, { t: 'snapshot', id: m.id, items: t.items.list.slice(-400), start: t.start, view: t.view() })
      } else if (m.t === 'unwatch') { watching.get(m.id)?.(); watching.delete(m.id) }
      else if (m.t === 'term' && !terms.has(m.id)) {
        const t = term.get(m.id); if (!t) return say(ws, { t: 'term', id: m.id, d: '[This terminal is closed]\r\n' })
        const l = (d: string) => say(ws, { t: 'term', id: m.id, d })
        t.listeners.add(l); terms.set(m.id, () => t.listeners.delete(l)); say(ws, { t: 'term', id: m.id, d: t.back, first: true })
      } else if (m.t === 'unterm') { terms.get(m.id)?.(); terms.delete(m.id) }
      else if (m.t === 'type') term.get(m.id)?.p.write(String(m.d))
      else if (m.t === 'size') term.get(m.id)?.p.resize(Math.max(20, m.cols | 0), Math.max(5, m.rows | 0))
    } catch (e: any) { say(ws, { t: 'problem', id: m.id, error: e.message }) }
  })
  ws.on('close', () => { clearInterval(beat); for (const f of [...watching.values(), ...terms.values()]) f() })
}

await clearUp()
faces.castCrew(); buildInAll(); attention.startAttention(); T.watchSessions(); plugins.startPlugins(); team.startTeam(); flows.startWorkflows(); trig.startTriggers(); updates.startUpdates()
startUsage()
server.listen(config.port, '127.0.0.1', () => {
  console.log(`Figment on 127.0.0.1:${config.port}, folders ${files.rootList().join(', ')}`)
  const local = config.mobile?.host === `localhost:${config.port}` ? '127.0.0.1' : 'localhost'
  if (trial) console.log(`\n  Open   http://${local}:${config.port}/local\n  Token  ${trial}\n`)
})
let stopping = false
const stop = async () => { if (stopping) return; stopping = true; setTimeout(() => process.exit(0), 12_000); const gone = T.leave(); team.leave(); term.closeAll(); server.close(); await gone; process.exit(0) }
process.on('SIGTERM', stop); process.on('SIGINT', stop)
process.on('unhandledRejection', e => { console.error('unhandled', e); bugs.noteError('unhandled', e) })
