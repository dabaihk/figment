// The folders that no session may look into or change, whichever program drives it. There is one list, and each driver says
// it in the words of its program, so that the two cannot drift apart.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { config } from './config.ts'

/** `closed`: not even reading. Otherwise reading is fine and only changes are not. A name may end in `*`. */
export type Private = { path: string; folder: boolean; closed: boolean }
const closed = (path: string, folder = true): Private => ({ path, folder, closed: true }), fixed = (path: string): Private => ({ path, folder: true, closed: false })
const system = (path: string) => config.testRoot + path
export const PRIVATE: Private[] = [
  closed(join(homedir(), '.claude/remote')), closed(system('/etc/figment*')), closed(system('/etc/lonevoyager')), closed(system('/var/lib/figment')), closed(system('/var/lib/figment2')), closed(system('/var/lib/lonevoyager')),
  ...[...new Set([join(homedir(), '.claude'), config.claudeDir])].map(d => closed(join(d, '.credentials.json'), false)),
  ...[...new Set([join(homedir(), '.codex'), config.codexHome])].map(d => closed(join(d, 'auth.json'), false)),
  closed(config.dataDir),
  fixed(system('/opt/figment*')), fixed(system('/opt/lonevoyager')), fixed(config.appDir), fixed(config.plugins),
]
/** Rules for the file tools of Claude Code. They guard against mistakes: a session that may run commands is root and can go round them. */
export const claudeRules = () => PRIVATE.flatMap(p => { const at = `/${p.path}${p.folder ? '/**' : ''}`; return [...(p.closed ? [`Read(${at})`] : []), `Edit(${at})`] })
/** What a Codex permission profile has to say. The driver writes it down in a way that its sandbox holds to. */
export const codexRules = (): Record<string, 'deny' | 'read'> => Object.fromEntries(PRIVATE.map(p => [p.path, p.closed ? 'deny' : 'read']))
