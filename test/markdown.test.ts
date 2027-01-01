// Browser checks for the renderer shared by tasks, messages and files.
import { writeFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { boot, check, failures } from './harness.ts'

// The server deliberately blocks /private, including the macOS temp directory.
if (process.platform === 'darwin') process.env.TMPDIR = import.meta.dirname
const browser = await chromium.launch(), s = await boot(18882)
try {
  await s.api('PUT', '/api/captain', { name: 'Robin' })
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } })
  p.setDefaultTimeout(6000)
  await p.context().addCookies([{ name: 'figment_local', value: s.cookie, url: s.base }])
  const reads: string[] = []
  p.on('request', r => { if (/api\/file\?|example\.org/.test(r.url())) reads.push(r.url()) })
  p.on('pageerror', error => check('no Markdown errors', false, error.message))
  const notes = '## **Build** steps\n\n[Next](#build-steps-1) [^note]\n\n## Build steps\n\n[^note]: Detail.'
  const brief = [notes, '> - [x] ~~Done~~\n>   - Nested', '| Name | Amount |\n| --- | ---: |\n| ' + 'wide'.repeat(40) + ' | 15 |',
    '```js\nconst answer = 42\n```', 'dev@example.org [guide](My%20guide.markdown#setup)',
    '![Diagram](test.svg) ![Remote](https://example.org/img) [![Badge](test.svg)](https://example.org/)',
    '[bad](javascript:alert%281%29) ![bad](data:text/html,html) <img src="https://example.org/img">'
  ].join('\n\n')
  writeFileSync(s.work + '/test.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="24"><rect width="48" height="24"/></svg>')
  writeFileSync(s.work + '/My guide.markdown', 'intro\n\n'.repeat(32) + '# Setup\n\n[Source](readme.md#L2) [Line](readme.md:2)')
  const task = await s.api('POST', '/api/tasks', { title: 'Review Markdown', brief, acceptance: notes })
  await p.goto(s.base + '/tasks/' + task.id)
  const body = p.locator('.md').first()
  await body.locator('.footnotes').waitFor()
  check('nested tasks, strike-through and highlighted code render', await body.locator('blockquote li input:checked:disabled, blockquote del, blockquote ul ul, pre code .hljs-keyword').count() === 4)
  check('wide tables scroll inside the phone layout and keep alignment', await body.locator('.tw').evaluate(t => t.scrollWidth > t.clientWidth && getComputedStyle(t.querySelector('td:last-child')!).textAlign === 'right' && t.closest('main')!.scrollWidth <= innerWidth))
  const anchors = p.locator('.md a[href^="#"]')
  check('all headings, footnotes and return links stay inside their own document', await anchors.count() === 6 && await anchors.evaluateAll(links => links.every(link => {
    const target = document.getElementById(decodeURIComponent(link.getAttribute('href')!.slice(1)))
    return target && target.closest('.md') === link.closest('.md') && (link.textContent !== 'Next' || target === link.closest('.md')!.querySelectorAll('h2')[1])
  })))
  const url = p.url()
  await body.getByRole('link', { name: 'Next' }).click()
  check('heading links move focus without changing the app route', p.url() === url && await body.locator('h2').nth(1).evaluate(el => el === document.activeElement))
  await body.locator('[data-footnote-ref]').click()
  await body.locator('[data-footnote-backref]').click()
  check('footnote round trips leave the app route intact', p.url() === url && await body.locator('[data-footnote-ref]').evaluate(el => el === document.activeElement))
  check('email and linked badges work without nested links', await body.locator('a[href="mailto:dev@example.org"], a[href="https://example.org/"][rel~=noreferrer]').count() === 2 && !(await body.locator('a a, a button').count()))
  check('images need a click and unsafe schemes and raw HTML are inert', !reads.length && !await body.locator('img, a[href^="javascript:"], a[href^="data:"]').count() && await body.locator('a[href="https://example.org/img"][rel~=noreferrer]').count() === 1, reads)
  await body.getByRole('button', { name: /Show image/ }).click()
  await body.locator('img').waitFor()
  check('local images use the file viewer', reads.length === 1 && await body.locator('img').evaluate(el => el instanceof HTMLImageElement && el.src.startsWith('data:image/') && el.alt === 'Diagram'), reads)
  await body.getByRole('link', { name: 'guide' }).click()
  await p.locator('.editor .md h1').waitFor()
  check('relative links open Markdown files at their heading', await p.locator('.editor .md h1').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight))
  const lines = await p.locator('.editor .md a').evaluateAll(links => links.map(l => l.getAttribute('href')))
  check('links to source lines accept both common forms', lines.length === 2 && lines.every(link => link === '/files?path=' + encodeURIComponent(s.work + '/readme.md') + '&line=2'), lines)
  await p.getByRole('link', { name: 'Source' }).click()
  await p.locator('.cm-content').waitFor()
  check('a line link opens the source editor', await p.getByRole('button', { name: 'Read' }).isVisible())
} finally { await browser.close(); await s.stop() }
process.exit(failures ? 1 : 0)
