// Invitations stay in this dialog's lifetime. Only the device list uses the shared read cache.
import { useEffect, useState } from 'react'
import * as L from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { api, toast, useApi } from './store.ts'
import { Button, Dialog } from './ui.tsx'

type Phone = { id: string; name: string; created: number; expires: number }
type Mobile = { origin: string; devices: Phone[] }
type Invite = { qr: string; expires: number }
const date = (ms: number) => new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })

function Pairing({ invite, onClose, renew, busy }: { invite: Invite; onClose: () => void; renew: () => void; busy: boolean }) {
  const [now, setNow] = useState(Date.now), [copy, setCopy] = useState<'copied' | 'failed'>(), left = Math.max(0, Math.ceil((invite.expires - now) / 1000))
  useEffect(() => {
    if (!left) return
    const tick = () => setNow(Date.now()), timer = setTimeout(tick, Math.min(1000, invite.expires - now))
    document.addEventListener('visibilitychange', tick)
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', tick) }
  }, [invite.expires, now, left])
  const copyInvite = async () => {
    if (Date.now() >= invite.expires) return setNow(Date.now())
    try { await navigator.clipboard.writeText(invite.qr); setCopy('copied') }
    catch { setCopy('failed') }
  }
  return <Dialog title="Pair a phone" onClose={onClose}>
    {left ? <div className="pair-phone">
      <p>Open Figment on your iPhone and scan this code to add the server.</p>
      <QRCodeSVG aria-label="Pairing QR code" value={invite.qr} size={264} level="M" marginSize={4} />
      <span className="chip" role="timer"><L.Timer size={14} />Expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>
      <p className="muted"><b>This one-time invitation grants full access to this server.</b> Keep it private. If you copy it, your clipboard may sync to other devices.</p>
      <Button icon={copy === 'copied' ? L.Check : L.Copy} onClick={copyInvite}>Copy invitation</Button>
      {copy && <span role="status">{copy === 'copied' ? 'Invitation copied' : 'Could not copy. Scan the code instead.'}</span>}
    </div> : <div className="pair-phone"><L.TimerOff size={28} /><p role="status">This code has expired.</p><Button kind="main" icon={L.QrCode} busy={busy} onClick={renew}>Get a new code</Button></div>}
  </Dialog>
}

function Enabled({ origin, devices, reload }: Mobile & { reload: () => void }) {
  const [invite, setInvite] = useState<(Invite & { known: Set<string> })>(), [busy, setBusy] = useState(false), [error, setError] = useState(false)
  const pair = async () => {
    setBusy(true); setError(false)
    try {
      const r = await api<Invite>('POST', '/api/mobile/invite', {})
      if (!r.qr || !Number.isFinite(r.expires)) throw new Error()
      setInvite({ ...r, known: new Set(devices.map(d => d.id)) })
    } catch { setInvite(undefined); setError(true) }
    finally { setBusy(false) }
  }
  useEffect(() => {
    if (invite && devices.some(d => !invite.known.has(d.id))) { setInvite(undefined); toast('A new phone has paired') }
  }, [devices, invite])
  return <>
    <div className="pad row wrap">
      <div className="grow"><b>{origin}</b><p className="muted">{devices.length ? 'Manage access to all projects on this server.' : 'No phones paired yet. Scan a code in Figment for iPhone to connect.'}</p></div>
      <Button kind="main" icon={L.QrCode} busy={busy} onClick={pair}>Pair a phone</Button>
      {error && <p role="alert">Could not create an invitation. Check the connection and try again.</p>}
    </div>
    {invite && <Pairing key={invite.expires} invite={invite} busy={busy} renew={pair} onClose={() => { setInvite(undefined); reload() }} />}
  </>
}

function Device({ phone, reload }: { phone: Phone; reload: () => void }) {
  const [ask, setAsk] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(false)
  const revoke = async () => {
    setBusy(true); setError(false)
    try {
      await api('DELETE', `/api/mobile/devices/${encodeURIComponent(phone.id)}`)
      toast('Phone access revoked'); setAsk(false); reload()
    } catch { setError(true) }
    finally { setBusy(false) }
  }
  return <div className="pad row wrap">
    <L.Smartphone className="muted" size={20} />
    <div className="grow" id={`phone-${phone.id}`}><b><bdi>{phone.name}</bdi></b>
      <p className="muted row wrap"><span>Paired {date(phone.created)}</span><span>{phone.expires <= Date.now() ? 'Expired' : 'Expires'} {date(phone.expires)}</span></p>
    </div>
    <Button kind="bad" aria-describedby={`phone-${phone.id}`} onClick={() => { setError(false); setAsk(true) }}>Revoke</Button>
    {ask && <Dialog title="Revoke access?" onClose={() => !busy && setAsk(false)}>
      <p style={{ overflowWrap: 'anywhere' }}><b><bdi>{phone.name}</bdi></b> (paired {date(phone.created)}) will lose access to all projects on this server. To reconnect, you’ll need to pair it again.</p>
      {error && <p role="alert" style={{ color: 'var(--bad)' }}>Could not revoke access. Check the connection and try again.</p>}
      <footer><Button onClick={() => setAsk(false)} disabled={busy}>Cancel</Button><Button kind="bad" busy={busy} onClick={revoke}>Revoke access</Button></footer>
    </Dialog>}
  </div>
}

export function Phones() {
  const { data, error, errorStatus, reload } = useApi<Mobile>('/api/mobile', ['mobile'])
  if (errorStatus === 403) return null
  return <section className="sec" id="phones"><header><h2>Phones</h2></header><div className="card">
    {error ? <div className="pad row wrap"><p role="alert" className="grow">Could not load paired phones.</p><Button onClick={reload}>Try again</Button></div>
      : !data ? <p className="pad muted" role="status">Loading phones…</p> : <>
        {data.origin ? <Enabled key={data.origin} {...data} reload={reload} /> : <div className="pad">
          <b>Phone pairing is off</b>
          <p className="muted">Use a dedicated HTTPS host for phones. Set <code>FIGMENT_MOBILE_ORIGIN=https://mobile.example.com</code> in the server environment with your own hostname and no path. Forward requests through the tunnel with the original <code>Host</code> header, then restart Figment.</p>
        </div>}
        {data.devices.map(phone => <Device key={phone.id} phone={phone} reload={reload} />)}
      </>}
  </div></section>
}
