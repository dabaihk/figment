// Makes the pictures in docs/images from the sample team.
import { mkdirSync } from 'node:fs'
import { seeded } from './seed.ts'
const { chromium } = await import('playwright-core')
const out = `${import.meta.dirname}/../docs/images`; mkdirSync(out, { recursive: true })
const s = await seeded(18870), b = await chromium.launch()
try {
  const cwd = s.work, k = await s.api('POST', '/api/agents', { name: 'Celia', face: 'celia', role: 'Log keeper', duty: 'journal', icon: 'book', color: 4, mode: 'dontAsk', review: 'none', cwd })
  await s.api('POST', '/api/triggers', { name: 'Keep the log', kind: 'cron', spec: { cron: '30 8-23/3 * * *' }, agent_id: k.id, action: { type: 'journal' } })
  await s.api('POST', '/api/journal/write'); await s.until('log', async () => { const b = await s.api('GET', '/api/briefing'); return b.recap && !b.writing })
  const shot = async (name: string, path: string, o: { dark?: boolean; w?: number; h?: number; wait?: string } = {}) => {
    const c = await b.newContext({ viewport: { width: o.w ?? 1360, height: o.h ?? 850 }, deviceScaleFactor: 1.5 })
    await c.addCookies([{ name: 'lonevoyager_local', value: s.cookie, url: s.base }]); if (!o.dark) await c.addInitScript(`localStorage.setItem('lonevoyager:theme', '"light"')`); const p = await c.newPage()
    await p.goto(s.base + path); await p.waitForSelector(o.wait ?? '.page h1'); await p.waitForTimeout(700); await p.screenshot({ path: `${out}/${name}.png` }); await c.close()
  }
  await Promise.all([shot('bridge', '/', { dark: true, h: 1250, wait: '.recap' }), shot('session', `/threads/${s.ids.chat}`, { dark: true, wait: '.ask' }), shot('crew', '/team', { dark: true, h: 860, wait: '.acard img' }), shot('faces', '/team/faces/elena', { dark: true, h: 420, wait: '.mood img' })])
} finally { await b.close(); await s.stop() }
