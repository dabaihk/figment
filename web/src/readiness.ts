// An enabled login may still be signed out. The server resolves spending limits and fallback.
type Way = { id: string; program: string; enabled: boolean; fallback: string; stop: { why: string } | null }
type Accounts = { account: { signedIn: boolean }; codex: { account: string } | null }

export function readiness<T extends Way>(s: Accounts, ways: T[], want: string) {
  function ready(w: Way) {
    if (!w.enabled || w.stop || (w.program === 'codex' && !s.codex)) return false
    if (w.id === 'codex') return s.codex?.account === 'in'
    if (w.id === 'claude') return !!s.account?.signedIn
    return true // Missing keys have a server stop.
  }
  const selected = ways.find(w => w.id === want)
  const fallback = selected?.stop && ways.find(w => w.id === selected.fallback && w.program === selected.program && ready(w))
  const checking = s.codex?.account === 'unknown' && ways.some(w => w.id === 'codex' && w.enabled && !w.stop)
  return { available: ways.filter(ready), selected, fallback, checking }
}
