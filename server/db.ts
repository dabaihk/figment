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
create table if not exists recaps(day text primary key, body text not null, agent_id text, updated_at integer not null);
create table if not exists settings(key text primary key, value text not null);
`)

// Columns that came later, for databases made before them.
for (const [table, column, type] of [['agents', 'duty', "text not null default ''"], ['agents', 'face', "text not null default ''"], ['threads', 'parent_id', 'text'], ['threads', 'parent_at', 'text'], ['threads', 'branch', "text not null default ''"], ['threads', 'merged_at', 'integer']])
  if (!db.prepare('select 1 from pragma_table_info(?) where name=?').get(table, column)) db.exec(`alter table ${table} add column ${column} ${type}`)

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
export const setting = <T>(key: string, fallback: T): T => {
  const r = one<{ value: string }>('select value from settings where key=?', key)
  return r ? JSON.parse(r.value) : fallback
}
export const setSetting = (key: string, value: unknown) =>
  run('insert into settings(key,value) values(?,?) on conflict(key) do update set value=excluded.value', key, JSON.stringify(value))
