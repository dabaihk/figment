// Tells the makers of Figment about a bug. What is sent is what stands on this page, and nothing goes before the button is pressed.
import { useEffect, useState } from 'react'
import * as L from 'lucide-react'
import { api, attempt, go, toast, troubles, useLocal, visited } from './store.ts'
import { Button, Empty, Field, Head } from './ui.tsx'

const ISSUES = 'https://github.com/dabaihk/figment/issues'
export function BugReport() {
  const [draft, setDraft] = useLocal('bug', { what: '', contact: '' }), [details, setDetails] = useState(''), [state, setState] = useState<'reading' | 'ready' | 'sending'>('reading'), [sent, setSent] = useState(0)
  useEffect(() => {
    void attempt(() => api('POST', '/api/bugs/details', { page: visited.page, browser: navigator.userAgent, screen: `${innerWidth} x ${innerHeight}`, errors: troubles }))
      .then(v => { setDetails(v?.details ?? ''); setState('ready') })
  }, [])
  async function send() {
    setState('sending')
    const r = await attempt(() => api<{ id: number }>('POST', '/api/bugs', { ...draft, details }))
    setState('ready')
    if (r) { setDraft({ what: '', contact: '' }); setSent(r.id) }
  }
  const copy = () => void navigator.clipboard.writeText([draft.what, details].filter(Boolean).join('\n\n')).then(() => toast('Copied'), () => toast('The browser did not allow copying.', true))
  if (sent) return <div className="page"><Empty icon={L.CircleCheck} title={`Report ${sent} has arrived`} action={<Button onClick={() => go('/')}>Done</Button>}>Thank you. It is waiting for review.</Empty></div>
  return <div className="page" style={{ maxWidth: 760 }}><Head title="Report a bug" sub="Goes to the people who make Figment." />
    <form className="form" onSubmit={e => { e.preventDefault(); void send() }}>
      <Field wide label="What went wrong?" hint="What you did, what happened, and what you expected.">{id => <textarea id={id} rows={6} maxLength={5000} required value={draft.what} onChange={e => setDraft({ ...draft, what: e.target.value })} />}</Field>
      <Field wide label="How to reach you (optional)" hint="Only if you would like an answer.">{id => <input id={id} maxLength={200} value={draft.contact} onChange={e => setDraft({ ...draft, contact: e.target.value })} />}</Field>
      <Field wide label="Technical details" hint="Sent with your report. Paths, addresses and keys are taken out, but an error message can still hold a name. Change or delete what you do not want to share.">{id => <textarea id={id} className="mono" rows={14} maxLength={20_000} spellCheck={false} style={{ fontSize: 12.5 }} disabled={state === 'reading'} value={state === 'reading' ? 'Collecting…' : details} onChange={e => setDetails(e.target.value)} />}</Field>
      <p className="muted wide" style={{ fontSize: 13 }}>Your server sends the three fields above to usage.dabai.uk, and nothing else. The service sees your server’s IP during delivery and does not keep it. A report is deleted once it is dealt with, and after 180 days at the latest. You can also <a href={ISSUES} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>open an issue on GitHub</a>, which everybody can read.</p>
      <div className="row wrap wide"><Button kind="main" type="submit" icon={L.Send} busy={state === 'sending'} disabled={state !== 'ready' || !draft.what.trim()}>Send report</Button><Button icon={L.Copy} disabled={state === 'reading'} onClick={copy}>Copy</Button></div>
    </form></div>
}
export const BugSettings = () => <section className="sec"><header><h2>Something not working?</h2></header><div className="card pad row wrap"><span className="grow"><b>Report a bug</b><p className="muted" style={{ fontSize: 13 }}>You see everything that is sent, and can change it first.</p></span><Button icon={L.Bug} onClick={() => go('/bug')}>Report a bug</Button></div></section>
