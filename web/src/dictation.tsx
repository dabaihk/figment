// Speaking instead of typing. The browser's own speech recognition does the listening; the words land where the cursor is.
// When the person stops, Claude puts right what was misheard (server/dictation.ts), and one click takes that back.
import { useEffect, useRef, useState } from 'react'
import * as L from 'lucide-react'
import { api, toast, useLocal } from './store.ts'
import { Button, Select } from './ui.tsx'

const Engine: any = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition
const LANGUAGES: [string, string][] = [['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['zh-CN', '普通话'], ['zh-HK', '粵語'], ['zh-TW', '國語 (台灣)'], ['ja-JP', '日本語'], ['ko-KR', '한국어'], ['de-DE', 'Deutsch'], ['es-ES', 'Español'], ['fr-FR', 'Français'], ['pt-BR', 'Português'], ['nl-NL', 'Nederlands']]
const PROBLEM: Record<string, string> = {
  'not-allowed': 'The microphone is blocked for this site. Allow it in the browser and try again.', 'service-not-allowed': 'This browser does not allow speech recognition here.',
  'audio-capture': 'No microphone was found.', network: 'The speech service of this browser cannot be reached.', 'language-not-supported': 'This browser cannot listen in that language.',
}
/** Puts spoken words into a text, with a space where the script uses spaces. */
export function join(before: string, said: string) {
  said = said.trim()
  return !said ? before : before && !/\s$/.test(before) && !/^[\u3000-\u9fff\uff00-\uffef]/.test(said) ? `${before} ${said}` : before + said
}
/** Replaces the last place where `from` stands. Nothing, if the person has changed it since. */
export function swap(text: string, from: string, to: string) { const at = from ? text.lastIndexOf(from) : -1; return at < 0 ? undefined : text.slice(0, at) + to + text.slice(at + from.length) }
type Field = { get: () => string; set: (text: string) => void; cwd?: string }
export function useDictation(onWords: (words: string) => void, field: Field) {
  const [on, setOn] = useState(false), [heard, setHeard] = useState(''), [lang, setLang] = useLocal('speech', LANGUAGES.some(l => l[0] === navigator.language) ? navigator.language : 'en-US')
  const rec = useRef<any>(undefined), want = useRef(false), words = useRef(onWords), pending = useRef('')
  const [fix, setFix] = useState<'busy' | { from: string; to: string }>(), said = useRef(''), round = useRef(0), box = useRef(field)
  words.current = onWords; box.current = field
  const settle = (t: string) => { words.current(t); said.current = join(said.current, t) }
  /** Forgets the last correction, and one that is still on its way. */
  const forget = () => { round.current++; said.current = ''; setFix(undefined) }
  const correct = async () => {
    const from = said.current.trim(), mine = ++round.current; said.current = ''
    if (!from || swap(box.current.get(), from, '') === undefined) return
    setFix('busy')
    try {
      const { text: to } = await api<{ text: string }>('POST', '/api/dictation', { text: from, cwd: box.current.cwd })
      if (mine !== round.current) return
      const next = to && to !== from ? swap(box.current.get(), from, to) : undefined
      if (next === undefined) return setFix(undefined)
      box.current.set(next); setFix({ from, to })
    } catch (e: any) { if (mine === round.current) { setFix(undefined); toast(e.message, true) } }
  }
  const hear = (t: string) => { pending.current = t; setHeard(t) }
  const drop = () => { want.current = false; const r = rec.current; rec.current = undefined; if (r) { r.onresult = r.onend = r.onerror = null; r.abort() } hear(''); setOn(false) }
  const begin = (language: string) => {
    if (!Engine) return toast('This browser cannot take dictation. Chrome, Edge and Safari can.', true)
    const r = (rec.current = new Engine()); let born = Date.now(), quick = 0
    r.lang = language; r.continuous = true; r.interimResults = true; want.current = true
    r.onresult = (e: any) => { let live = ''; for (let i = e.resultIndex; i < e.results.length; i++) { const t = e.results[i][0].transcript; if (e.results[i].isFinal) settle(t); else live += t } hear(live) }
    r.onerror = (e: any) => { if (PROBLEM[e.error]) { want.current = false; toast(PROBLEM[e.error], true) } }
    // Browsers stop listening after a silence. Go on until the person stops, unless it keeps failing at once.
    r.onend = () => { quick = Date.now() - born < 800 ? quick + 1 : 0; if (want.current && quick < 4) { born = Date.now(); try { r.start(); return } catch { /* it is over */ } } if (rec.current === r) { rec.current = undefined; hear(''); setOn(false); void correct() } }
    try { r.start(); setOn(true) } catch { drop() }
  }
  useEffect(() => () => { round.current++; drop() }, [])
  return {
    on, heard, lang, fix,
    undo: () => { if (fix && fix !== 'busy') { const t = swap(box.current.get(), fix.to, fix.from); if (t !== undefined) box.current.set(t) } setFix(undefined) },
    toggle: () => { if (on) { want.current = false; rec.current?.stop() } else { forget(); begin(lang) } },
    speak: (l: string) => { setLang(l); if (on) { drop(); begin(l) } },
    /** Stops at once and hands over what was heard but not yet settled, for sending while still speaking. */
    finish: () => { const t = pending.current; drop(); forget(); return t },
  }
}
type Dictation = ReturnType<typeof useDictation>
export const Mic = ({ d }: { d: Dictation }) => <Button small kind="quiet" icon={d.on ? L.MicOff : L.Mic} className={d.on ? 'mic on' : 'mic'} aria-pressed={d.on} title={d.on ? 'Stop dictation' : 'Dictate. The browser turns speech into text, and may use its maker\'s service for that. Claude then corrects misheard names and terms.'} onClick={d.toggle} />
export const Hearing = ({ d }: { d: Dictation }) => d.on ? <div className="hearing" aria-live="polite"><i /><span className="grow">{d.heard || 'Listening'}</span><Select title="Language you speak" value={d.lang} onChange={d.speak} options={LANGUAGES} /></div>
  : d.fix === 'busy' ? <div className="hearing fixing" aria-live="polite"><L.LoaderCircle size={14} className="spin" /><span className="grow">Checking the wording</span></div>
  : d.fix ? <div className="hearing fixed" aria-live="polite"><L.SpellCheck size={14} /><span className="grow">Claude corrected misheard words</span><Button small kind="quiet" icon={L.Undo2} title="Go back to the words as they were heard" onClick={d.undo}>Undo</Button></div> : null
