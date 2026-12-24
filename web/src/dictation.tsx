// Speaking instead of typing. The browser's own speech recognition does the listening; the words land where the cursor is.
import { useEffect, useRef, useState } from 'react'
import * as L from 'lucide-react'
import { toast, useLocal } from './store.ts'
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
export function useDictation(onWords: (words: string) => void) {
  const [on, setOn] = useState(false), [heard, setHeard] = useState(''), [lang, setLang] = useLocal('speech', LANGUAGES.some(l => l[0] === navigator.language) ? navigator.language : 'en-US')
  const rec = useRef<any>(undefined), want = useRef(false), words = useRef(onWords), pending = useRef('')
  words.current = onWords
  const hear = (t: string) => { pending.current = t; setHeard(t) }
  const drop = () => { want.current = false; const r = rec.current; rec.current = undefined; if (r) { r.onresult = r.onend = r.onerror = null; r.abort() } hear(''); setOn(false) }
  const begin = (language: string) => {
    if (!Engine) return toast('This browser cannot take dictation. Chrome, Edge and Safari can.', true)
    const r = (rec.current = new Engine()); let born = Date.now(), quick = 0
    r.lang = language; r.continuous = true; r.interimResults = true; want.current = true
    r.onresult = (e: any) => { let live = ''; for (let i = e.resultIndex; i < e.results.length; i++) { const t = e.results[i][0].transcript; if (e.results[i].isFinal) words.current(t); else live += t } hear(live) }
    r.onerror = (e: any) => { if (PROBLEM[e.error]) { want.current = false; toast(PROBLEM[e.error], true) } }
    // Browsers stop listening after a silence. Go on until the person stops, unless it keeps failing at once.
    r.onend = () => { quick = Date.now() - born < 800 ? quick + 1 : 0; if (want.current && quick < 4) { born = Date.now(); try { r.start(); return } catch { /* it is over */ } } if (rec.current === r) { rec.current = undefined; hear(''); setOn(false) } }
    try { r.start(); setOn(true) } catch { drop() }
  }
  useEffect(() => drop, [])
  return {
    on, heard, lang,
    toggle: () => { if (on) { want.current = false; rec.current?.stop() } else begin(lang) },
    speak: (l: string) => { setLang(l); if (on) { drop(); begin(l) } },
    /** Stops at once and hands over what was heard but not yet settled, for sending while still speaking. */
    finish: () => { const t = pending.current; drop(); return t },
  }
}
type Dictation = ReturnType<typeof useDictation>
export const Mic = ({ d }: { d: Dictation }) => <Button small kind="quiet" icon={d.on ? L.MicOff : L.Mic} className={d.on ? 'mic on' : 'mic'} aria-pressed={d.on} title={d.on ? 'Stop dictation' : 'Dictate. The browser turns speech into text, and may use its maker\'s service for that.'} onClick={d.toggle} />
export const Hearing = ({ d }: { d: Dictation }) => d.on ? <div className="hearing" aria-live="polite"><i /><span className="grow">{d.heard || 'Listening'}</span><Select title="Language you speak" value={d.lang} onChange={d.speak} options={LANGUAGES} /></div> : null
