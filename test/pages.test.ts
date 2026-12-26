// Opens every page in a browser. Fails on a script error, a failed request, or a page wider than the screen.
import { mkdirSync } from 'node:fs'
import { check, failures } from './harness.ts'
import { seeded } from './seed.ts'
const { chromium } = await import('playwright-core')
const out = process.env.SHOTS; if (out) mkdirSync(out, { recursive: true })
const s = await seeded(18840), { ids } = s
const browser = await chromium.launch()
const pages: [string, string][] = [['home', '/'], ['sessions', '/threads'], ['thread', `/threads/${ids.chat}`], ['plan', `/threads/${ids.plan}`], ['board', '/board'], ['task', `/tasks/${ids.task}`], ['task-new', '/board/new'], ['team', '/team'], ['setup', '/setup'], ['agent', `/team/${ids.agent}`], ['agent-sessions', `/team/${ids.agent}?tab=sessions`], ['agent-memory', `/team/${ids.agent}?tab=memory`], ['agent-results', `/team/${ids.agent}?tab=results`], ['agent-permissions', `/team/${ids.agent}?tab=permissions`], ['agent-new', '/team/new?role=Operations'], ['roles', '/team/new'], ['faces', '/team/faces'], ['face', '/team/faces/lila'], ['face-edit', '/team/faces/lila/edit'], ['nowhere', '/nowhere'], ['settings2', '/settings'], ['face-new', '/team/faces/new'], ['agent-edit', `/team/${ids.agent}/edit`], ['triggers', '/triggers'], ['trigger', `/triggers/${ids.hook}`], ['journal', '/journal'], ['reports', '/reports'], ['report', '/reports/1'], ['scores', '/performance'], ['files', `/files?path=${s.work}/readme.md`], ['settings', '/settings'], ['projects', '/projects'], ['project-new', '/projects/new'], ['project', '/projects/main']]
try {
  await Promise.all([['light', 1440, 900], ['dark', 1440, 900], ['phone', 390, 844]].map(async ([name, width, height]: any) => {
    const c = await browser.newContext({ viewport: { width, height }, hasTouch: name === 'phone' })
    await c.addCookies([{ name: 'figment_local', value: s.cookie, url: s.base }])
    if (name === 'light') await c.addInitScript(`localStorage.setItem('figment:theme', '"light"')`)
    const p = await c.newPage(), bad: string[] = []
    p.on('pageerror', (e: any) => bad.push(e.message)); p.on('console', (m: any) => { if (m.type() === 'error') bad.push(m.text()) }); p.on('response', (r: any) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`) })
    for (const [k, path] of pages) {
      await p.goto(s.base + path); await p.waitForSelector('.page h1, .page > .empty, .thread h1, .talk, .editor, .ask, .clear, .queue2, .page .head', { timeout: 8000 }).catch(() => bad.push(`${k} stayed empty`)); await p.waitForTimeout(450)
      const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth + Math.max(0, (document.querySelector('main')?.scrollWidth ?? 0) - (document.querySelector('main')?.clientWidth ?? 0)))
      if (over > 1) bad.push(`${k} is ${over}px too wide`)
      if (out && k === 'home' && name !== 'phone') { await p.setViewportSize({ width, height: 1500 }); await p.waitForTimeout(250) } else if (name !== 'phone') await p.setViewportSize({ width, height })
      if (out) await p.screenshot({ path: `${out}/${name}-${k}.png` })
    }
    check(`${name}: ${pages.length} pages open cleanly`, !bad.length, bad.slice(0, 8)); await c.close()
  }))
} catch (e: any) { check(`the test ran to its end (${e.message})`, false) } finally { await browser.close(); await s.stop() }
process.exit(failures ? 1 : 0)
