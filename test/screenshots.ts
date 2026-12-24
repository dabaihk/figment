// Makes the pictures in docs/images from the sample team.
import { mkdirSync } from 'node:fs'
import { seeded } from './seed.ts'
const { chromium } = await import('playwright-core')
const out = `${import.meta.dirname}/../docs/images`; mkdirSync(out, { recursive: true })
const s = await seeded(18870), b = await chromium.launch()
try {
  const shot = async (name: string, path: string, o: { dark?: boolean; w?: number; h?: number; wait?: string } = {}) => {
    const c = await b.newContext({ viewport: { width: o.w ?? 1360, height: o.h ?? 850 }, deviceScaleFactor: 1.5 })
    await c.addCookies([{ name: 'lonevoyager_local', value: s.cookie, url: s.base }]); if (!o.dark) await c.addInitScript(`localStorage.setItem('lonevoyager:theme', '"light"')`); const p = await c.newPage()
    await p.goto(s.base + path); await p.waitForSelector(o.wait ?? '.page h1'); await p.waitForTimeout(700); await p.screenshot({ path: `${out}/${name}.png` }); await c.close()
  }
  await Promise.all([shot('bridge', '/', { dark: true, h: 1120, wait: '.qi' }), shot('session', `/threads/${s.ids.chat}`, { dark: true, wait: '.ask' }), shot('crew', '/team', { dark: true, h: 800, wait: '.acard' })])
} finally { await b.close(); await s.stop() }
