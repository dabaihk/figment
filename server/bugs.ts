// Bug reports. Nothing goes out by itself: the page shows the whole report, the person may change it, and only what they then send leaves.
import { readFileSync } from 'node:fs'
import { freemem, hostname, totalmem } from 'node:os'
import { join } from 'node:path'
import { config } from './config.ts'
import { one } from './db.ts'
import { codexVersion } from './drivers/codex.ts'
import { liveRuns } from './team.ts'
import { liveThreads, Problem } from './threads.ts'
import { version } from './updates.ts'

const KEEP = 10, clip = (v: unknown, max: number) => String(v ?? '').slice(0, max)
/** What went wrong in this process since it started. Kept in memory only. */
const errors: { at: number; where: string; text: string }[] = []
export function noteError(where: string, e: unknown) {
  const text = e instanceof Error ? (e.stack ?? e.message).split('\n').slice(0, 5).join('\n') : String(e)
  errors.push({ at: Date.now(), where, text: clip(text, 1500) }); errors.splice(0, errors.length - KEEP)
}

/** Takes out what tells whose server this is or what is on it. It cannot know every name, so the person still looks at the result. */
export function scrub(text: string) {
  let t = text.replaceAll(`file://${config.appDir}/`, 'figment/').replaceAll(`${config.appDir}/`, 'figment/')
  t = t.replace(/https?:\/\/[^\s/"')]+\/(assets\/[\w.-]+)/g, '$1').replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"')]+/gi, '<address>')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>')
    .replace(/(["'`])~?\/[^"'`\n]*\1/g, '$1<path>$1').replace(/(?<![\w/>])~?(?:\/[^\s/"'`:,()<>]+){2,}\/?/g, '<path>')
    .replace(/\b(?:sk-|gh[a-z]_|github_pat_|xox[a-z]-)[\w-]+/g, '<key>').replace(/\b(?=[\w-]*\d)[\w-]{32,}/g, '<id>')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, '<ip>')
  for (const h of [config.hostname, hostname()]) if (h.length > 3) t = t.replaceAll(h, '<host>')
  return t
}

const sdk = () => { try { return JSON.parse(readFileSync(join(config.appDir, 'node_modules/@anthropic-ai/claude-agent-sdk/package.json'), 'utf8')).version } catch { return 'unknown' } }
const time = (at: unknown) => { const d = new Date(Number(at)); return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 19) + 'Z' }
const listed = (rows: string[]) => rows.length ? rows.map(r => `- ${r.replace(/\n/g, '\n  ')}`).join('\n') : '- none'

/** The context of a report, as text. `route` turns an address into its pattern, without the names and numbers in it. */
export function details(b: any, route: (method: string, path: string) => string) {
  const gb = (n: number) => (n / 1e9).toFixed(1), seen: any[] = Array.isArray(b?.errors) ? b.errors.slice(-KEEP) : []
  const failed = one(`select count(*) as n from runs where status='failed' and ended_at>?`, Date.now() - 86_400_000)!.n
  return [
    `Figment: ${version ? `${version.commit.slice(0, 7)} of ${version.date.slice(0, 10)}${version.changed ? ', with changes of its own' : ''}` : 'run from its source, version unknown'}`,
    `Server: ${process.platform} ${process.arch}, Node ${process.version}, up ${(process.uptime() / 3600).toFixed(1)} h, ${gb(freemem())} of ${gb(totalmem())} GB memory free`,
    `Programs: Claude Agent SDK ${sdk()}, Codex ${codexVersion() ?? 'not used since the start'}`,
    `Work: ${liveThreads().length} sessions open, ${liveRuns().length} of the crew at work, ${failed} runs failed in the last 24 hours`,
    `Browser: ${clip(b?.browser, 300)}, ${clip(b?.screen, 40)}`,
    `Page: ${clip(b?.page, 100)}`,
    '', 'Errors on the page:',
    listed(seen.map(e => [time(e?.at), e?.method && route(String(e.method), clip(e.path, 500)), scrub(clip(e?.text, 1000))].filter(Boolean).join(' '))),
    '', 'Errors on the server:',
    listed(errors.map(e => `${time(e.at)} ${e.where}: ${scrub(e.text)}`)),
  ].join('\n')
}

export async function report(b: any) {
  const body = { what: clip(b?.what, 5000).trim(), contact: clip(b?.contact, 200).trim(), details: clip(b?.details, 20_000).trim() }
  if (!body.what) throw new Problem('Say what went wrong.')
  let r: Response
  try { r = await fetch(config.bugs, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }
  catch { throw new Problem('The report could not be delivered. Your text is still here: try again later, or copy it.', 502) }
  const v: any = await r.json().catch(() => undefined)
  if (r.status === 429) throw new Problem('Too many reports came in today. Your text is still here: try again tomorrow, or copy it.', 502)
  if (r.status !== 201 || !Number.isInteger(v?.id)) throw new Problem(`The report was not accepted (${r.status}). Your text is still here: try again later, or copy it.`, 502)
  return { id: v.id as number }
}
