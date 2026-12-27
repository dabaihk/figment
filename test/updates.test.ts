// Updates: what the updater installs, what it leaves alone, how it goes back, and what the page may ask of it.
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { boot, check, failures } from './harness.ts'
const root = mkdtempSync(join(tmpdir(), 'figment-updates-')), repo = join(root, 'repo'), app = join(root, 'opt/figment'), data = join(root, 'var/lib/figment'), bin = join(root, 'bin'), folder = `${app}-updates`, PORT = 18862
const put = (f: string, text: string) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, text) }
const git = (...a: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const commit = (text: string, how = 'good') => { put(join(repo, 'how'), how); put(join(repo, 'text'), text); git('add', '-A'); git('commit', '-qm', text); return git('rev-parse', 'HEAD') }
const version = () => JSON.parse(readFileSync(join(app, 'version.json'), 'utf8')).commit as string
const have = (c: string, changed = false) => put(join(app, 'version.json'), JSON.stringify({ commit: c, date: '2026-01-01T00:00:00Z', changed }))
const status = () => JSON.parse(readFileSync(join(folder, 'status.json'), 'utf8'))
/** A run of the updater, as systemd starts it. */
const updater = (now = false) => { if (now) put(join(data, 'update-now'), ''); const r = spawnSync(process.execPath, ['--no-warnings', join(import.meta.dirname, '../ops/updater.ts')], { encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}`, HOME: root, FIGMENT_TEST_ROOT: root, FIGMENT_NAME: 'figment', FIGMENT_USER: 'somebody', ANTHROPIC_API_KEY: 'a-secret' } }); return { ...status(), code: r.status, said: r.stdout + r.stderr } }
const settings = (more = '') => put(join(root, 'etc/figment/figment.env'), `FIGMENT_PORT=${PORT}\nFIGMENT_DATA=${data}\nFIGMENT_UPDATES=${repo}\nANTHROPIC_API_KEY=a-secret\n${more}`)
const web = createServer((_, res) => { res.writeHead(403); res.end() })
let s: Awaited<ReturnType<typeof boot>> | undefined
try {
  mkdirSync(repo); git('init', '-qb', 'main'); mkdirSync(data, { recursive: true }); settings()
  put(join(bin, 'systemctl'), `#!/bin/sh\necho "$@" >> ${root}/systemctl.log\n`); chmodSync(join(bin, 'systemctl'), 0o755)
  put(join(app, 'npm/bin/npm-cli.js'), `require('fs').mkdirSync('node_modules', { recursive: true }); if (require('fs').readFileSync('how', 'utf8') === 'nopackages') { console.error('no network'); process.exit(1) }`)
  // Stands for the real installer: it puts the new copy in place, unless the build fails, and may find that it does not answer.
  put(join(repo, 'ops/install.sh'), `set -e; env > ${root}/env.log; how=$(cat how); [ "$how" != nobuild ] || { echo "a token" ; echo "type error" >&2; exit 1; }
rm -rf ${app}.old; cp -r ${app} ${app}.new; mv ${app} ${app}.old; mv ${app}.new ${app}; printf '{"commit":"%s","changed":false}' "$(git rev-parse HEAD)" > ${app}/version.json; [ "$how" != dead ]\n`)
  put(join(repo, '.gitignore'), 'node_modules\n')
  const a = commit('First'); have(a)
  check('without a release branch nothing happens', updater(true).state === 'none')
  git('branch', 'release'); check('the newest release is up to date', updater().state === 'current')
  const b = commit('Second'); check('what is only on main is not a release', updater().state === 'current')
  git('branch', '-f', 'release', b); let u = updater()
  check('a new release is found and not yet installed', u.state === 'newer' && u.available.commit === b && u.available.changes.join() === 'Second' && version() === a, u)
  u = updater(true); check('asked to, it installs it', u.state === 'current' && u.last.ok && u.last.to === b && version() === b && !u.available && !u.working, u)
  check('the request is taken away', !existsSync(join(data, 'update-now')))
  const env = readFileSync(join(root, 'env.log'), 'utf8'); check('the build gets no key, and the account the service runs under', !env.includes('a-secret') && env.includes('FIGMENT_USER=somebody'), env)
  check('only the source is kept', !existsSync(join(folder, 'source/node_modules')) && existsSync(join(folder, 'source/.git')))

  // what does not work
  const c = commit('Third', 'nobuild'); git('branch', '-f', 'release', c); u = updater(true)
  check('a release that does not build leaves the running copy alone', version() === b && !u.last.ok && !u.last.back && /type error/.test(u.last.error) && u.code === 1, u); check('and what the installer printed is not told', !u.last.error.includes('a token'))
  git('branch', '-f', 'release', commit('Third, again', 'nopackages')); u = updater(true); check('neither does one whose packages cannot be fetched', version() === b && /no network/.test(u.last.error), u)
  const d = commit('Fourth', 'dead'); git('branch', '-f', 'release', d); web.listen(PORT, '127.0.0.1')
  // The updater runs beside this program, not inside its wait, so that the stand-in for the service can answer.
  put(join(data, 'update-now'), ''); await new Promise(async done => { const { spawn } = await import('node:child_process'); spawn(process.execPath, ['--no-warnings', join(import.meta.dirname, '../ops/updater.ts')], { stdio: 'ignore', env: { PATH: `${bin}:${process.env.PATH}`, HOME: root, FIGMENT_TEST_ROOT: root } }).on('exit', done) }); u = status()
  check('one that does not answer is taken back', version() === b && u.last.back && /runs again/.test(u.last.error) && u.state === 'newer', u); check('and the service is started again', /restart figment/.test(readFileSync(join(root, 'systemctl.log'), 'utf8')))

  // what is left alone
  const e = commit('Fifth'); git('branch', '-f', 'release', e); have(b, true); check('a copy with changes of its own is never replaced', updater(true).state === 'own' && version() === b)
  have(commit('Sixth, on main only')); check('nor is one that is ahead', updater(true).state === 'own'); have(''); check('nor is one of unknown origin', updater(true).state === 'own'); have(b)
  git('checkout', '-q', '-b', 'other', a); const f = commit('Rewritten'); git('branch', '-f', 'release', f); u = updater(true); check('a release branch that was rewritten is not followed', !!u.error && version() === b, u)
  git('branch', '-f', 'release', e); check('and it goes on once that is put right', updater().state === 'newer')
  put(join(root, 'etc/figment/figment.env'), `FIGMENT_DATA=${data}\nFIGMENT_UPDATES=off\n`); check('turned off, it does not look', updater(true).state === 'off' && version() === b)

  // the service
  const found = { state: 'newer', checkedAt: Date.now(), available: { commit: e, date: '2026-01-02T00:00:00Z', since: Date.now(), changes: ['Fifth'] } }, tell = (more = {}) => put(join(folder, 'status.json'), JSON.stringify({ ...found, ...more }))
  tell({ state: 'current', available: undefined }); s = await boot(18860, undefined, false, { FIGMENT_TEST_UPDATES: folder, FIGMENT_TEST_UPDATES_EVERY: '300' })
  const { api } = s, flag = join(s.dir, 'data/update-now'), wait = (ms: number) => new Promise(r => setTimeout(r, ms)), refused = (p: Promise<any>) => p.then(() => 0, x => x.status as number)
  check('without a newer release there is nothing to install', await refused(api('POST', '/api/updates/install')) === 409)
  await api('POST', '/api/updates/check'); check('the page can ask for a look', existsSync(join(s.dir, 'data/update-check')))
  await api('PUT', '/api/updates', { automatic: false }); tell(); await wait(1000); check('turned to manual, it waits for the captain', !existsSync(flag) && (await api('GET', '/api/updates')).state === 'newer')
  await api('POST', '/api/updates/install'); check('who can go ahead', existsSync(flag)); rmSync(flag)
  const term = await api('POST', '/api/terms', {}); await api('PUT', '/api/updates', { automatic: true }); await wait(1000); check('by itself it waits while a terminal is open', !existsSync(flag) && (await api('GET', '/api/updates')).busy === 1)
  tell({ available: { ...found.available, since: Date.now() - 25 * 3_600_000 } }); await s.until('the update to be asked for', async () => existsSync(flag)); check('but not longer than a day', true)
  tell(); rmSync(flag); await api('DELETE', `/api/terms/${term.id}`); await s.until('the update to be asked for', async () => existsSync(flag)); check('and it goes ahead when nobody is at work', true)
  const bad = { at: Date.now(), to: e, date: '', ok: false, error: 'x', changes: [] }
  tell({ last: { ...bad, back: true, at: 1 } }); rmSync(flag); await wait(1000); check('one that was taken back is not tried again by itself', !existsSync(flag))
  tell({ last: bad }); await wait(700); check('one that did not build is not tried again at once', !existsSync(flag)); tell({ last: { ...bad, at: Date.now() - 25 * 3_600_000 } }); await s.until('another try', async () => existsSync(flag)); check('but a day later', true)
  rmSync(flag); tell({ working: Date.now() }); check('while it installs, nobody can start it twice', await refused(api('POST', '/api/updates/install')) === 409)
} catch (e: any) { check(`the test ran to its end (${e.stack})`, false) } finally { web.close(); await s?.stop(); rmSync(root, { recursive: true, force: true }) }
process.exit(failures ? 1 : 0)
