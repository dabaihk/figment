import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { chmodSync, existsSync } from 'node:fs'
import { config } from './config.ts'

const before = join(config.dataDir, 'lonevoyager.db'), file = existsSync(before) ? before : join(config.dataDir, 'figment.db')
const db = new DatabaseSync(file)
chmodSync(file, 0o600)
db.exec(`
pragma journal_mode = wal;
pragma foreign_keys = on;
create table if not exists mobile_devices(
  id text primary key, name text not null, origin text not null, token_sha text unique not null, created integer not null, expires integer not null);
create table if not exists agents(
  id text primary key, name text not null, role text not null default '', goal text not null default '',
  instructions text not null default '', icon text not null default 'bot', color integer not null default 0,
  cwd text not null, model text not null default '', effort text not null default '', mode text not null default 'acceptEdits',
  reports_to text, review text not null default 'human', surface text not null default 'decisions', max_parallel integer not null default 1,
  run_budget real not null default 0, day_budget real not null default 0, timeout_min integer not null default 60,
  context text not null default 'fresh', thread_id text, worktree integer not null default 0,
  allow text not null default '[]', enabled integer not null default 1, archived integer not null default 0,
  created_at integer not null, updated_at integer not null);
create table if not exists tasks(
  id integer primary key autoincrement, title text not null, brief text not null default '', acceptance text not null default '',
  kind text not null default 'task', status text not null default 'inbox', priority integer not null default 2,
  agent_id text, cwd text, parent_id integer, depends text not null default '[]', labels text not null default '[]',
  created_by text not null default 'you', trigger_id text, depth integer not null default 0,
  loop_max integer not null default 0, loop_delay integer not null default 0, loop_until text not null default '',
  iteration integer not null default 0, reviews integer not null default 0, not_before integer not null default 0,
  subject_id integer, worktree text, unread integer not null default 0, attention_at integer not null default 0, position real not null default 0, created_at integer not null, updated_at integer not null, done_at integer);
create table if not exists runs(
  id integer primary key autoincrement, task_id integer not null, agent_id text not null, thread_id text,
  reason text not null default '', status text not null default 'running', started_at integer not null, ended_at integer,
  cost real not null default 0, turns integer not null default 0, tokens_in integer not null default 0,
  tokens_out integer not null default 0, outcome text, summary text not null default '', error text not null default '',
  verdict text, score integer, rating integer, note text not null default '', reviewed_by text, reviewed_at integer);
create table if not exists reports(
  id integer primary key autoincrement, run_id integer, task_id integer, agent_id text, title text not null,
  kind text not null default 'report', body text not null, metrics text not null default '[]', created_at integer not null, read_at integer);
create table if not exists triggers(
  id text primary key, name text not null, kind text not null, spec text not null default '{}', filter text not null default '{}',
  action text not null default '{}', agent_id text, enabled integer not null default 1, secret text not null,
  max_per_hour integer not null default 12, last_at integer, next_at integer, fires integer not null default 0,
  last_error text not null default '', created_at integer not null);
create table if not exists events(
  id integer primary key autoincrement, at integer not null, type text not null, source text not null default '',
  title text not null default '', payload text not null default '{}');
create index if not exists events_type on events(type, id);
create table if not exists threads(
  id text primary key, title text, cwd text not null, model text not null default '', effort text not null default '',
  mode text not null default 'default', pinned integer not null default 0, archived integer not null default 0,
  agent_id text, task_id integer, mine integer not null default 0, unread integer not null default 0, cost real not null default 0,
  created_at integer not null, active_at integer not null);
create table if not exists queue(
  id integer primary key autoincrement, thread_id text not null, text text not null, images text not null default '[]',
  human integer not null default 0, chain integer not null default -1, position real not null, created_at integer not null);
create table if not exists comments(
  id integer primary key autoincrement, task_id integer not null, author text not null, body text not null, created_at integer not null);
create table if not exists metrics(
  id integer primary key autoincrement, agent_id text not null, task_id integer, name text not null, value real not null,
  unit text not null default '', at integer not null);
create table if not exists waits(
  id integer primary key autoincrement, key text not null, kind text not null, agent_id text, task_id integer, started_at integer not null, ended_at integer);
create index if not exists waits_open on waits(key, ended_at);
create table if not exists snoozes(key text primary key, until integer not null);
create table if not exists journal(
  id integer primary key autoincrement, at integer not null, day text not null, text text not null, agent_id text, created_at integer not null);
create index if not exists journal_day on journal(day, at);
create table if not exists recaps(project text not null default 'main', day text not null, body text not null, agent_id text, updated_at integer not null, primary key(project, day));
create table if not exists projects(id text primary key, name text not null, folder text not null, archived integer not null default 0, created_at integer not null);
create table if not exists channels(
  id integer primary key autoincrement, project text not null, kind text not null default 'channel', name text not null, topic text not null default '',
  members text not null default '[]', seen_id integer not null default 0, archived integer not null default 0, created_by text not null default 'you', created_at integer not null);
create table if not exists messages(
  id integer primary key autoincrement, project text not null, channel_id integer not null, author_id text, author text not null, body text not null,
  reply_to integer, task_id integer, flow_id integer, depth integer not null default 0, created_at integer not null);
create index if not exists messages_channel on messages(channel_id, id);
create table if not exists deliveries(message_id integer not null, reader text not null, capped integer not null default 0, read_at integer, primary key(message_id, reader));
create index if not exists deliveries_open on deliveries(reader, read_at);
create table if not exists workflows(
  id text primary key, project text not null, name text not null, about text not null default '', graph text not null, crew_may_start integer not null default 0,
  max_rounds integer not null default 3, budget real not null default 0, created_at integer not null, updated_at integer not null);
create table if not exists flows(
  id integer primary key autoincrement, workflow_id text not null, project text not null, name text not null, graph text not null, input text not null default '{}', edges text not null default '{}',
  status text not null default 'running', started_by text not null default 'you', depth integer not null default 0, max_rounds integer not null, budget real not null default 0,
  result text not null default '', error text not null default '', unread integer not null default 0, created_at integer not null, ended_at integer);
create table if not exists steps(
  id integer primary key autoincrement, flow_id integer not null, node text not null, status text not null default 'running', stale integer not null default 0, input text not null default '',
  port text, output text not null default '', task_id integer, child_id integer, due_at integer, started_at integer not null, ended_at integer);
create index if not exists steps_flow on steps(flow_id, node);
create table if not exists plugins(
  id text primary key, name text not null, kind text not null, source text not null default '', ref text not null default '', revision text not null default '', folder text not null,
  about text not null default '', license text not null default '', trusted integer not null default 0, contents text not null default '{}', created_at integer not null, updated_at integer not null);
create table if not exists grants(project text not null, plugin text not null, skill text not null, agent_id text not null default '', primary key(project, plugin, skill, agent_id));
create table if not exists proposals(
  id integer primary key autoincrement, project text not null, thread_id text not null, task_id integer, agent_id text, author text not null, title text not null, why text not null default '',
  setup text not null, changes text, status text not null default 'open', note text not null default '', created_at integer not null, decided_at integer);
create table if not exists loops(
  id integer primary key autoincrement, project text not null, who text not null, circle text not null, title text not null, why text not null, held text not null, lead_task integer,
  status text not null default 'open', decided_by text not null default '', note text not null default '', created_at integer not null, decided_at integer);
create index if not exists loops_open on loops(status, who);
create table if not exists memories(id integer primary key autoincrement, agent_id text not null, text text not null, author text not null, task_id integer, created_at integer not null);
create index if not exists memories_agent on memories(agent_id);
create table if not exists usage(
  id integer primary key autoincrement, at integer not null, thread_id text not null, run_id integer, agent_id text, backend text not null, model text not null default '',
  tokens_in integer not null default 0, cached integer not null default 0, tokens_out integer not null default 0, cost real not null default 0, kind text not null, guessed integer not null default 0);
create index if not exists usage_at on usage(at);
create index if not exists usage_run on usage(run_id);
create table if not exists backends(
  id text primary key, name text not null, program text not null, sign_in text not null, enabled integer not null default 0,
  month_cap real not null default 0, fallback text not null default '', broken text not null default '');
create table if not exists settings(key text primary key, value text not null);
`)

// Columns that came later, for databases made before them.
for (const [table, column, type] of [['agents', 'duty', "text not null default ''"], ['agents', 'face', "text not null default ''"], ['threads', 'parent_id', 'text'], ['threads', 'parent_at', 'text'], ['threads', 'branch', "text not null default ''"], ['threads', 'merged_at', 'integer'], ['threads', 'needs', "text not null default ''"], ['threads', 'needs_at', 'integer not null default 0'], ['threads', 'backend', "text not null default 'claude'"], ['threads', 'native_id', "text not null default ''"],
  ['tasks', 'step_id', 'integer'], ['tasks', 'choices', "text not null default '[]'"], ['tasks', 'review', "text not null default ''"], ['tasks', 'cap', 'text'], ['tasks', 'session', "text not null default ''"], ['memories', 'scope', "text not null default ''"], ['tasks', 'resume', 'text'], ['runs', 'choice', 'text'], ['agents', 'backend', "text not null default ''"], ['runs', 'backend', "text not null default 'claude'"], ['threads', 'pays', "text not null default ''"], ['tasks', 'cause', "text not null default ''"], ['flows', 'cause', "text not null default ''"], ['flows', 'trigger_id', 'text']])
  if (!db.prepare('select 1 from pragma_table_info(?) where name=?').get(table, column)) db.exec(`alter table ${table} add column ${column} ${type}`)

// What was there before projects belongs to the first one. A session without a project goes by its folder.
for (const table of ['agents', 'tasks', 'reports', 'triggers', 'events', 'waits', 'journal', 'threads'])
  if (!db.prepare('select 1 from pragma_table_info(?) where name=?').get(table, 'project')) {
    db.exec(`alter table ${table} add column project text not null default '${table === 'threads' ? '' : 'main'}'`)
    if (table === 'threads') db.exec(`update threads set project='main' where agent_id is not null`)
  }
if (!db.prepare('select 1 from pragma_table_info(?) where name=?').get('recaps', 'project')) db.exec(`begin; alter table recaps rename to recaps_before;
  create table recaps(project text not null default 'main', day text not null, body text not null, agent_id text, updated_at integer not null, primary key(project, day));
  insert into recaps(day, body, agent_id, updated_at) select day, body, agent_id, updated_at from recaps_before; drop table recaps_before; commit`)

type Row = Record<string, any>
const cache = new Map<string, ReturnType<typeof db.prepare>>()
const prep = (sql: string) => {
  let s = cache.get(sql)
  if (!s) cache.set(sql, (s = db.prepare(sql)))
  return s
}
export const all = <T = Row>(sql: string, ...a: any[]) => prep(sql).all(...a).map(r => ({ ...(r as any) })) as T[]
export const one = <T = Row>(sql: string, ...a: any[]) => {
  const r = prep(sql).get(...a)
  return r ? ({ ...(r as any) } as T) : undefined
}
export const run = (sql: string, ...a: any[]) => prep(sql).run(...a)

const columns = new Map<string, Set<string>>()
const cols = (table: string) => {
  let c = columns.get(table)
  if (!c) columns.set(table, (c = new Set(db.prepare(`select name from pragma_table_info(?)`).all(table).map((r: any) => r.name))))
  return c
}
const cell = (v: any) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v !== null && typeof v === 'object' ? JSON.stringify(v) : v)

export function insert(table: string, row: Row) {
  const keys = Object.keys(row).filter(k => cols(table).has(k))
  return Number(run(`insert into ${table}(${keys.join(',')}) values(${keys.map(() => '?').join(',')})`, ...keys.map(k => cell(row[k]))).lastInsertRowid)
}
export function update(table: string, key: string, id: any, row: Row) {
  const keys = Object.keys(row).filter(k => k !== key && cols(table).has(k))
  if (keys.length) run(`update ${table} set ${keys.map(k => `${k}=?`).join(',')} where ${key}=?`, ...keys.map(k => cell(row[k])), id)
}
/** Everything `f` writes, or nothing of it: if it throws, or if it was only to be tried. `f` must not wait for anything. */
export function transaction<T>(f: () => T, keep: boolean): T {
  db.exec('begin immediate')
  try { const v = f(); db.exec(keep ? 'commit' : 'rollback'); return v } catch (e) { if (db.isTransaction) db.exec('rollback'); throw e }
}
export const setting = <T>(key: string, fallback: T): T => {
  const r = one<{ value: string }>('select value from settings where key=?', key)
  return r ? JSON.parse(r.value) : fallback
}
export const setSetting = (key: string, value: unknown) =>
  run('insert into settings(key,value) values(?,?) on conflict(key) do update set value=excluded.value', key, JSON.stringify(value))
