// Draws the crew that comes with the ship: nine people, seven moods each. Run: node art/crew.ts
// A person is a set of shapes, a mood is a set of numbers for eyes, brows, mouth and tilt. The output is plain SVG.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ladies, portraits } from './glam.ts'

const out = join(import.meta.dirname, '../web/public/avatars')
type Mood = { tilt: number; dy: number; gaze: [number, number]; open: number; low: number; brow: [number, number, number, number]; mouth: string; blush?: number; extra?: string }
// brow: height and slope of the left one, then of the right one. A positive slope lifts the inner end.
export const MOODS: Record<string, Mood> = {
  calm: { tilt: -2, dy: 0, gaze: [1.5, 0], open: 0.88, low: 0, brow: [0, 0, -2, -3], mouth: 'smile' },
  working: { tilt: 4, dy: 3, gaze: [-1, 6], open: 0.66, low: 0.1, brow: [6, -9, 5, -11], mouth: 'tongue', extra: 'sweat' },
  bored: { tilt: 9, dy: 7, gaze: [6, -4], open: 0.42, low: 0, brow: [-2, 3, 1, 1], mouth: 'flat', extra: 'fist' },
  confused: { tilt: -8, dy: 0, gaze: [5, -5], open: 1.08, low: 0, brow: [4, -5, -11, 8], mouth: 'skew', extra: 'question' },
  happy: { tilt: -4, dy: -3, gaze: [0, -1], open: 0.95, low: 0.34, brow: [-8, 3, -9, 3], mouth: 'laugh', blush: 1.7, extra: 'spark' },
  worried: { tilt: 3, dy: 3, gaze: [-4, 1], open: 1.12, low: 0, brow: [-5, 13, -5, 13], mouth: 'wobble', extra: 'drop' },
  asleep: { tilt: 11, dy: 9, gaze: [0, 0], open: 0, low: 0, brow: [1, 2, 1, 2], mouth: 'sleep', extra: 'zzz' },
}
type Person = {
  id: string; name: string; trait: string; color: number; ink: string; skin: string; shade: string; blush: string; lip: string; iris: string; hair: string; hairDark: string; hairLight: string
  w: number; cheek: number; jaw: number; chin: number; eye: { x: number; y: number; rx: number; ry: number }; brow: { w: number; h: number; color?: string }; nose: string; noseShade: string; mouthY: number; ears: number; neck: number; lashes?: boolean; lidColor?: string
  back?: string; front: string; clothes: string; over?: string; under?: string
}
const n = (v: number) => Number(v.toFixed(1))
/** A shape with an ink line, and a second, looser line beside it like a sketch that was not rubbed out. */
const ink = (d: string, fill: string, line: string, w = 2.4, loose = 0.4) => `<path d="${d}" fill="${fill}" stroke="${line}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>${loose ? `<path d="${d}" fill="none" stroke="${line}" stroke-width=".7" opacity="${loose}" transform="translate(1.9 -1.6) rotate(.8 120 120)"/>` : ''}`
const line = (d: string, c: string, w = 1.4, o = 1) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${o < 1 ? ` opacity="${o}"` : ''}/>`
const blob = (d: string, c: string, o = 1) => `<path d="${d}" fill="${c}"${o < 1 ? ` opacity="${o}"` : ''}/>`

const head = (p: Person) => { const c = 120, { w, cheek: k, jaw: j, chin: h } = p; return `M${c - w} 92C${c - w - 2} 112 ${c - k - 1} 124 ${c - k} 137L${c - j - 3} ${h - 11}Q${c - j + 3} ${h} ${c - 4} ${h + 1}Q${c + j - 2} ${h} ${c + j + 4} ${h - 12}L${c + k + 1} 136C${c + k + 2} 123 ${c + w + 2} 111 ${c + w} 91C${c + w - 3} 63 ${c + 24} 48 ${c} 48C${c - 26} 48 ${c - w + 2} 65 ${c - w} 92Z` }
function eyes(p: Person, m: Mood) {
  const { x, y, rx, ry } = p.eye
  return [-1, 1].map(s => {
    const cx = 120 + s * x + 1, h = ry * Math.min(1.12, m.open), id = `e${s < 0 ? 'l' : 'r'}`
    if (m.open < 0.08) return line(`M${n(cx - rx)} ${y + 2}Q${cx} ${n(y + ry * 0.75)} ${n(cx + rx)} ${y + 1}`, p.ink, 3) + (p.lashes ? line(`M${n(cx + s * rx)} ${y + 1}l${s * 5} 3M${n(cx + s * rx * 0.7)} ${y + 5}l${s * 3.5} 4.5`, p.ink, 1.7) : '')
    const top = y - h, bottom = y + ry * (1 - m.low), shape = `M${n(cx - rx)} ${n(y + 1)}C${n(cx - rx * 0.8)} ${n(top)} ${n(cx - rx * 0.2)} ${n(top - 1.5)} ${n(cx + rx * 0.2)} ${n(top - 1)}C${n(cx + rx * 0.75)} ${n(top)} ${n(cx + rx)} ${n(y - 4)} ${n(cx + rx)} ${n(y)}C${n(cx + rx * 0.8)} ${n(bottom)} ${n(cx - rx * 0.7)} ${n(bottom + 1)} ${n(cx - rx)} ${n(y + 1)}Z`
    const gx = cx + m.gaze[0], gy = y + m.gaze[1], lid = `M${n(cx - rx - 1)} ${n(y + 1)}C${n(cx - rx * 0.8)} ${n(top)} ${n(cx - rx * 0.2)} ${n(top - 1.5)} ${n(cx + rx * 0.2)} ${n(top - 1)}C${n(cx + rx * 0.75)} ${n(top)} ${n(cx + rx)} ${n(y - 4)} ${n(cx + rx + 1)} ${n(y)}`
    return `<clipPath id="${id}"><path d="${shape}"/></clipPath>` + blob(`M${n(cx - rx - 4)} ${y + 4}C${n(cx - rx)} ${n(y - ry - 8)} ${n(cx + rx)} ${n(y - ry - 8)} ${n(cx + rx + 4)} ${y + 3}C${n(cx + rx)} ${n(y + ry + 6)} ${n(cx - rx)} ${n(y + ry + 6)} ${n(cx - rx - 4)} ${y + 4}Z`, p.shade, 0.32)
      + `<path d="${shape}" fill="#fffdf6"/><g clip-path="url(#${id})"><circle cx="${n(gx)}" cy="${n(gy)}" r="6.6" fill="${p.iris}"/><circle cx="${n(gx)}" cy="${n(gy)}" r="6.6" fill="none" stroke="${p.ink}" stroke-width="1.3" opacity=".7"/><circle cx="${n(gx)}" cy="${n(gy)}" r="3.4" fill="#1b1416"/><circle cx="${n(gx + 2.3)}" cy="${n(gy - 2.5)}" r="1.7" fill="#fff"/><path d="${shape}" fill="none" stroke="${p.ink}" stroke-width="5" opacity=".13" transform="translate(0 1.5)"/></g>`
      + line(lid, p.ink, 2.9) + line(`M${n(cx - rx * 0.6)} ${n(bottom - 0.3)}Q${cx} ${n(bottom + 1.6)} ${n(cx + rx * 0.7)} ${n(bottom - 2)}`, p.ink, 1, 0.65) + (m.open < 0.75 || p.eye.ry > 11 ? line(`M${n(cx - rx * 0.7)} ${n(y - ry - 1)}Q${cx} ${n(y - ry - 6)} ${n(cx + rx * 0.8)} ${n(y - ry - 1)}`, p.ink, 1, 0.5) : '')
      + (p.lashes ? line(`M${n(cx + s * rx)} ${n(y - 1)}l${s * 5.5} -4M${n(cx + s * rx * 0.86)} ${n(y - h * 0.55)}l${s * 5} -4.5`, p.ink, 2) : '')
  }).join('')
}
function brows(p: Person, m: Mood) {
  const { x, y, ry } = p.eye, { w, h } = p.brow, c = p.brow.color ?? p.hairDark
  return [-1, 1].map((s, i) => { const [dy, sl] = i ? [m.brow[2], m.brow[3]] : [m.brow[0], m.brow[1]], cy = y - ry - 9 + dy, a = 120 + s * (x - w * 0.62), b = 120 + s * (x + w * 0.62), ia = cy - sl * 0.55, ob = cy + sl * 0.5 + 2; return ink(`M${n(a)} ${n(ia - h / 2)}Q${n(120 + s * x)} ${n(cy - h - 2.5)} ${n(b)} ${n(ob)}Q${n(120 + s * x)} ${n(cy + h * 0.25)} ${n(a + s)} ${n(ia + h / 2 + 0.5)}Z`, c, c, 1.1, 0.25) }).join('')
}
function mouth(p: Person, m: Mood) {
  const y = p.mouthY, i = p.ink, teeth = '#fffaf0', dark = '#5b1f22', tongue = '#d9676a'
  switch (m.mouth) {
    case 'smile': return line(`M100 ${y - 2}Q118 ${y + 9} 141 ${y - 5}`, i, 2.6) + line(`M97.5 ${y - 4}q2 1 3.5 3.500M143.5 ${y - 7.5}q-2.5 .5 -3.5 3.5`, i, 1.7) + line(`M113 ${y + 9}Q120 ${y + 11.5} 127 ${y + 8}`, p.lip, 2, 0.7)
    case 'tongue': return line(`M106 ${y + 2}Q120 ${y - 2} 136 ${y + 1}`, i, 2.6) + `<path d="M124 ${y - .5}q9 -1 9.5 .5q.8 9 -4 9.500q-5 0 -5.5 -10Z" fill="${tongue}" stroke="${i}" stroke-width="1.6"/>` + line(`M128.5 ${y + 1.5}v3.5`, '#a9484c', 1.1)
    case 'flat': return line(`M103 ${y + 3}Q116 ${y + .5} 137 ${y + 4}`, i, 2.6) + line(`M139 ${y + 2}q1.5 3 .3 5`, i, 1.4, 0.8) + line(`M112 ${y + 9}h14`, p.lip, 1.8, 0.6)
    case 'skew': return line(`M104 ${y + 5}Q113 ${y - 3} 121 ${y + 1}T139 ${y - 4}`, i, 2.6) + line(`M141.5 ${y - 7}q1.5 2.5 -.5 5`, i, 1.5, 0.8)
    case 'laugh': return `<clipPath id="mo"><path d="M95 ${y - 7}Q119 ${y + 1} 146 ${y - 9}Q144 ${y + 20} 121 ${y + 21}Q99 ${y + 20} 95 ${y - 7}Z"/></clipPath><path d="M95 ${y - 7}Q119 ${y + 1} 146 ${y - 9}Q144 ${y + 20} 121 ${y + 21}Q99 ${y + 20} 95 ${y - 7}Z" fill="${dark}"/><g clip-path="url(#mo)"><path d="M92 ${y - 12}H150V${y - 1}Q121 ${y + 9} 92 ${y + 1}Z" fill="${teeth}"/><ellipse cx="122" cy="${y + 19}" rx="15" ry="9" fill="${tongue}"/></g>` + line(`M95 ${y - 7}Q119 ${y + 1} 146 ${y - 9}Q144 ${y + 20} 121 ${y + 21}Q99 ${y + 20} 95 ${y - 7}Z`, i, 2.5) + line(`M91.5 ${y - 9}q2 .3 4 2.500M149.5 ${y - 11}q-2.5 .3 -4 2.5`, i, 1.7)
    case 'wobble': return line(`M102 ${y + 7}q5 -6.5 10 -3t10 -1t9 0t7 4.5`, i, 2.6) + line(`M113 ${y + 11}q7 -2.5 13 0`, p.lip, 1.8, 0.7)
    default: return `<ellipse cx="124" cy="${y + 3}" rx="5" ry="4" fill="${dark}" stroke="${i}" stroke-width="2"/>`
  }
}
function extra(p: Person, kind?: string) {
  const i = p.ink
  if (kind === 'sweat') return `<g fill="#a9d8ef" stroke="${i}" stroke-width="1.3"><path d="M190 74q7.5 10 1 14.500q-8 .5 -6.5 -6.500Z"/><path d="M203 96q5 7 .5 10q-5.5 0 -4.5 -4.500Z"/></g>` + line('M44 70l-9 -6M40 84l-11 -1M46 57l-5 -8', i, 2, 0.7)
  if (kind === 'question') return `<g fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M194 45c-2 -15 21 -18 21 -4c0 9 -10 9 -10 18" stroke="${i}" stroke-width="8.5"/><path d="M194 45c-2 -15 21 -18 21 -4c0 9 -10 9 -10 18" stroke="#f4b942" stroke-width="4.5"/><circle cx="205" cy="71.5" r="4.6" fill="#f4b942" stroke="${i}" stroke-width="2"/></g>`
  if (kind === 'spark') return `<g fill="#f4b942" stroke="${i}" stroke-width="1.4" stroke-linejoin="round"><path d="M38 60l3.5 9.500l9.5 3.500l-9.5 3.500l-3.5 9.500l-3.5 -9.500l-9.5 -3.500l9.5 -3.500Z"/><path d="M207 46l2.7 7l7 2.700l-7 2.700l-2.7 7l-2.7 -7l-7 -2.700l7 -2.700Z"/><path d="M216 88l1.7 4.500l4.5 1.700l-4.5 1.700l-1.7 4.500l-1.7 -4.500l-4.5 -1.700l4.5 -1.700Z"/></g>`
  if (kind === 'drop') return `<path d="M183 66q10 14 1.5 19.500q-11 .8 -8.5 -9Z" fill="#a9d8ef" stroke="${i}" stroke-width="1.5"/>` + line('M50 60q-5 -4 -3 -10M60 48q-3 -5 0 -9', i, 2, 0.6)
  if (kind === 'zzz') return `<g fill="none" stroke="${i}" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"><path id="z" d="M184 66h12l-12 13h12M202 44h9l-9 10h9M215 27h6l-6 7h6"/></g><path d="M184 66h12l-12 13h12M202 44h9l-9 10h9M215 27h6l-6 7h6" fill="none" stroke="#cfd9ee" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`
  return ''
}
/** The hand that holds up a bored head. It stands on the table, so it does not tilt with it. */
const fist = (p: Person, sleeve: string) => ink('M44 244C46 222 52 204 62 190L88 200C84 214 82 230 84 244Z', sleeve, p.ink, 2.4) + ink('M60 190C55 180 57 168 66 164C74 159 86 161 91 168C97 176 95 194 88 200C78 203 66 200 60 190Z', p.skin, p.ink, 2.4) + line('M70 165q-3 8 1 14M79 163q-2 8 1 14M88 167q-3 7 0 12', p.ink, 1.5, 0.8)

export function draw(p: Person, m: Mood, sleeve: string): string {
  const c = 120, ear = (s: number) => { const x = c + s * (p.w - 2), e = p.ears; return ink(`M${n(x)} 98C${n(x + s * e * 0.9)} 86 ${n(x + s * e * 1.35)} 98 ${n(x + s * e * 1.15)} 111C${n(x + s * e)} 123 ${n(x + s * e * 0.3)} 129 ${n(x - s * 3)} 124Z`, p.skin, p.ink) + blob(`M${n(x + s * 3)} 104C${n(x + s * e * 0.7)} 96 ${n(x + s * e * 0.95)} 104 ${n(x + s * e * 0.75)} 112C${n(x + s * e * 0.5)} 118 ${n(x + s * 4)} 118 ${n(x + s * 3)} 104Z`, p.blush, 0.55) + line(`M${n(x + s * 4)} 102q${n(s * e * 0.55)} -3 ${n(s * e * 0.55)} 7`, p.ink, 1.2, 0.7) }
  const face = `<g transform="translate(0 ${m.dy}) rotate(${m.tilt} 120 178)">${p.back ?? ''}${ear(-1)}${ear(1)}${ink(head(p), p.skin, p.ink, 2.7)}
<clipPath id="h"><path d="${head(p)}"/></clipPath><g clip-path="url(#h)">${blob(`M60 40H112C96 62 90 92 95 124C98 148 108 166 118 ${p.chin + 6}L60 200Z`, p.shade, 0.3)}${blob(`M70 58H172V74C150 64 100 64 78 92Z`, p.shade, 0.38)}<g fill="${p.blush}" opacity="${n(0.42 * (m.blush ?? 1))}"><ellipse cx="${c - p.eye.x - 3}" cy="${p.eye.y + p.eye.ry + 11}" rx="12" ry="7.5"/><ellipse cx="${c + p.eye.x + 5}" cy="${p.eye.y + p.eye.ry + 10}" rx="11.5" ry="7"/></g>${line(`M${c - p.eye.x - 11} ${p.eye.y + p.eye.ry + 13}l8 -5M${c - p.eye.x - 5} ${p.eye.y + p.eye.ry + 15}l8 -5M${c + p.eye.x - 2} ${p.eye.y + p.eye.ry + 13}l8 -5M${c + p.eye.x + 4} ${p.eye.y + p.eye.ry + 14}l8 -5`, p.ink, 0.9, 0.3)}${line(`M${c - p.w + 5} 128l9 14M${c - p.w + 5} 120l12 20M${c - p.w + 7} 138l8 13`, p.ink, 0.8, 0.28)}</g>
${p.under ?? ''}${eyes(p, m)}${blob(p.noseShade, p.blush, 0.6)}${line(p.nose, p.ink, 2.3)}${mouth(p, m)}${brows(p, m)}${p.over ?? ''}${p.front}</g>`
  const nk = p.neck
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="16 12 216 216">
${ink(`M${c - nk} 150L${c - nk - 2} 208Q${c} 224 ${c + nk + 2} 208L${c + nk} 150Z`, p.skin, p.ink)}${blob(`M${c - nk} 160Q${c} 206 ${c + nk} 166V184Q${c} 214 ${c - nk - 1} 192Z`, p.shade, 0.55)}
${p.clothes}${face}${m.extra === 'fist' ? fist(p, sleeve) : extra(p, m.extra)}</svg>\n`
}

// ---------------------------------------------------------------- the others
const B = { ink: '#3a2018', hair: '#8f8a86', dark: '#5f5a58', light: '#d8d3cc' }
const bruno: Person = {
  id: 'bruno', name: 'Bruno', trait: 'Gruff, patient, fixes it properly.', color: 1, ink: B.ink, skin: '#eab08d', shade: '#b9694e', blush: '#e0674d', lip: '#9c4a42', iris: '#4f7f9c', hair: B.hair, hairDark: B.dark, hairLight: B.light,
  w: 47, cheek: 48, jaw: 31, chin: 182, eye: { x: 21, y: 105, rx: 11.5, ry: 10.5 }, brow: { w: 27, h: 10 }, nose: 'M112 110q-13 14 -12 21q3 8 19 7.500q17 1 20 -7.500q1 -7 -11 -20', noseShade: 'M101 130q4 -11 19 -11q15 1 19 11q-4 9 -19 9q-16 -1 -19 -9Z', mouthY: 157, ears: 14, neck: 25,
  front: ink('M73 92C64 70 78 48 98 47C110 37 142 38 150 48C168 50 177 72 167 93C164 80 158 74 150 72C140 77 98 78 88 72C80 75 76 82 73 92Z', B.hair, B.ink, 2.5) + line('M90 58q24 -10 58 -2M84 66q8 -7 18 -8M150 60q9 5 11 14', B.light, 2.2) + ink('M70 70C92 58 148 58 171 70L170 80C146 70 94 70 71 80Z', '#4b3a35', B.ink, 2) + ink('M78 60a19 15 0 1 0 38 0a19 15 0 1 0 -38 0Z', '#c98b3c', B.ink) + ink('M124 60a19 15 0 1 0 38 0a19 15 0 1 0 -38 0Z', '#c98b3c', B.ink) + '<ellipse cx="97" cy="60" rx="13" ry="9.5" fill="#8fc6cf" stroke="#3a2018" stroke-width="1.7"/><ellipse cx="143" cy="60" rx="13" ry="9.5" fill="#8fc6cf" stroke="#3a2018" stroke-width="1.7"/>' + line('M90 57l6 -4M136 57l6 -4M91 63l10 -7M137 63l10 -7', '#f2ffff', 2),
  under: ink('M72 122C66 146 70 172 86 187C96 200 144 201 156 187C171 172 175 146 168 121C164 134 158 141 150 142C140 136 128 139 120 142C110 138 99 136 90 142C82 140 76 134 72 122Z', B.hair, B.ink, 2.5, 0.5) + blob('M72 126C68 150 74 172 88 187C96 194 104 196 112 196C92 180 82 156 84 140Z', B.dark, 0.5) + line('M84 158q4 14 12 24M100 176q3 9 9 15M132 178q-1 8 -5 15M152 160q-3 14 -10 22M160 142q1 10 -3 19M118 180v13', B.light, 1.8, 0.9) + blob('M97 150Q120 142 145 149Q148 180 121 181Q95 180 97 150Z', '#d99a7a'),
  over: ink('M119 141C108 138 94 143 87 154C98 155 110 154 119 149C129 154 142 154 153 152C146 142 131 137 119 141Z', B.hair, B.ink, 2.2) + line('M96 151q9 -7 18 -6M126 145q10 0 18 6', B.light, 1.7),
  clothes: ink('M24 244C28 214 56 204 92 194L148 194C186 204 214 214 218 244Z', '#d7cdb9', B.ink, 2.6) + ink('M88 194L120 214L154 194L160 204L122 230L80 205Z', '#eee6d5', B.ink) + ink('M62 206L82 200L92 244H60Z', '#d2622a', B.ink) + ink('M180 206L160 200L150 244H184Z', '#d2622a', B.ink) + ink('M84 232H158V246H84Z', '#e07a38', B.ink) + '<circle cx="78" cy="230" r="4.5" fill="#c9ccd2" stroke="#3a2018" stroke-width="1.6"/><circle cx="165" cy="230" r="4.5" fill="#c9ccd2" stroke="#3a2018" stroke-width="1.6"/>' + line('M36 226l-6 16M46 220l-8 22M204 222l7 20', '#8d8069', 1.1, 0.7),
}
const O = { ink: '#38211f', hair: '#e9e4da', dark: '#b5aca0', light: '#ffffff' }
const otto: Person = {
  id: 'otto', name: 'Otto', trait: 'Has seen every failure once. Misses nothing.', color: 6, ink: O.ink, skin: '#f0bf9f', shade: '#bf7a62', blush: '#e2695a', lip: '#a55750', iris: '#6a8f5c', hair: O.hair, hairDark: O.dark, hairLight: O.light,
  w: 36, cheek: 33, jaw: 17, chin: 188, eye: { x: 18, y: 104, rx: 11, ry: 11.5 }, brow: { w: 24, h: 11, color: '#d9d2c6' }, nose: 'M115 108C108 126 101 138 101 144C104 152 116 151 121 149C128 151 133 148 133 144', noseShade: 'M101 144q3 -13 14 -17q13 4 18 16q-14 12 -32 1Z', mouthY: 164, ears: 18, neck: 12,
  back: ink('M84 104C66 112 48 104 52 90C40 82 48 66 62 70C64 58 78 58 86 68ZM156 104C174 112 192 104 188 90C200 82 192 66 178 70C176 58 162 58 154 68Z', O.hair, O.ink, 2.4, 0.5) + line('M58 90q8 6 18 2M60 78q8 -3 16 3M182 90q-8 6 -18 2M180 78q-8 -3 -16 3', O.dark, 2) + line('M50 78q-9 -4 -10 -12M190 78q9 -5 9 -13M52 98q-9 2 -12 9M188 98q9 2 12 9', O.ink, 1.3, 0.7),
  front: line('M104 56q3 -20 15 -17M116 50q2 -19 17 -14M128 53q6 -13 17 -7', O.ink, 3.8) + line('M104 56q3 -20 15 -17M116 50q2 -19 17 -14M128 53q6 -13 17 -7', O.hair, 1.9) + line('M104 71q15 -5 31 0M100 79q19 -5 39 0', O.ink, 1.2, 0.5) + line('M138 58q8 5 10 13', '#fff6ea', 3, 0.8),
  under: line('M97 148q-7 5 -8 13M142 147q8 5 9 13M95 119q4 5 11 5M131 124q8 0 12 -5', O.ink, 1.3, 0.6),
  clothes: ink('M46 244C50 216 74 208 102 202H138C168 208 190 216 194 244Z', '#6b4aa0', O.ink, 2.6) + ink('M101 194Q120 206 140 194L145 214Q120 230 96 214Z', '#8562bd', O.ink) + line('M104 202l-2 14M112 206l-1 15M120 207v16M128 206l1 15M136 202l3 14', '#4a2f78', 1.6, 0.8) + blob('M46 244C50 220 64 214 84 207L76 244Z', '#432a6d', 0.6) + line('M66 226q14 -4 22 6M160 226q14 0 20 10M60 234l-3 8M178 224l6 16', '#432a6d', 1.3, 0.7),
}
const S = { ink: '#3b1f17', hair: '#a4502a', dark: '#6d2f1a', light: '#e39a5c' }
const pip: Person = {
  id: 'pip', name: 'Pip', trait: 'Cheerful, quick, writes everything down.', color: 3, ink: S.ink, skin: '#f7cda9', shade: '#d28a62', blush: '#f07f5f', lip: '#b4564c', iris: '#3f8f8a', hair: S.hair, hairDark: S.dark, hairLight: S.light,
  w: 43, cheek: 41, jaw: 18, chin: 174, eye: { x: 20.5, y: 109, rx: 13.5, ry: 14 }, brow: { w: 20, h: 6 }, nose: 'M117 122q-7 4 -5 9q5 4 13 .5q3 -5 -2 -9', noseShade: 'M110 130q3 -10 10 -10q8 1 8 10q-8 6 -18 0Z', mouthY: 149, ears: 16, neck: 13,
  under: `<g fill="${S.hair}" opacity=".6"><circle cx="99" cy="131" r="1.4"/><circle cx="93" cy="134" r="1.3"/><circle cx="104" cy="136" r="1.2"/><circle cx="142" cy="130" r="1.4"/><circle cx="148" cy="134" r="1.3"/><circle cx="137" cy="135" r="1.2"/></g>`,
  back: ink('M80 100C68 96 66 82 74 76L166 74C176 82 172 98 160 100Z', S.dark, S.ink, 2.2, 0),
  front: ink('M76 98C64 86 62 72 72 64C58 58 64 42 80 46C78 28 100 22 110 34C118 14 148 14 152 32C168 26 182 40 172 54C186 60 180 80 168 82C168 90 166 95 164 98C160 90 158 84 152 82C142 90 130 84 128 76C122 88 106 90 100 82C90 82 80 88 76 98Z', S.hair, S.ink, 2.6, 0.55) + blob('M78 92C70 80 70 72 80 66C90 74 96 78 100 82C90 82 82 86 78 92ZM128 76C130 66 144 62 156 66C152 74 152 80 152 82C142 88 131 84 128 76Z', S.dark, 0.5) + line('M80 60c4 -12 18 -10 18 0c-1 7 -10 5 -8 0M112 48c2 -16 24 -18 24 -3c-1 9 -12 8 -11 1M150 46c10 -6 18 4 11 11M96 40q6 -6 12 -2M118 30q10 -10 24 -4M160 66q8 0 9 7', S.light, 2.8) + line('M74 46q-8 -6 -6 -15M110 32q-6 -10 0 -18M152 30q6 -9 15 -9M176 54q9 -1 13 -8M64 66q-9 0 -13 7', S.ink, 1.3, 0.75) + ink('M160 104L196 82L199 87L163 109Z', '#f0b429', S.ink, 1.8, 0) + ink('M196 82L205 79L199 87Z', '#f3d6b3', S.ink, 1.5, 0) + ink('M160 104L163 109L156 111L154 107Z', '#e2737a', S.ink, 1.5, 0),
  clothes: ink('M48 244C52 218 74 208 102 200H138C168 208 188 218 192 244Z', '#2f7d5d', S.ink, 2.6) + ink('M102 188Q120 200 139 188L143 208Q120 222 98 208Z', '#3f9b75', S.ink) + line('M102 200Q120 212 141 200', '#1e5a41', 1.6, 0.8) + ink('M78 205L92 202L88 244H66Z', '#8a5a34', S.ink, 2.1) + blob('M48 244C52 222 62 214 76 209L66 244Z', '#1c5a40', 0.5) + line('M160 220l12 22M168 216l10 24M58 226l-5 15', '#1c5a40', 1.2, 0.7),
}
const sleeves: Record<string, string> = { bruno: '#d7cdb9', otto: '#6b4aa0', pip: '#2f7d5d' }
const people = [bruno, otto, pip]
const save = (who: { id: string; name: string; trait: string }, pictures: Record<string, string>) => { mkdirSync(join(out, who.id), { recursive: true }); for (const [k, svg] of Object.entries(pictures)) writeFileSync(join(out, who.id, `${k}.svg`), svg) }
rmSync(out, { recursive: true, force: true })
for (const p of ladies) save(p, portraits(p))
for (const p of people) save(p, Object.fromEntries(Object.entries(MOODS).map(([k, m]) => [k, draw(p, m, sleeves[p.id]).replace(/(\d+\.\d)00\b/g, '$1')])))
writeFileSync(join(out, 'faces.json'), JSON.stringify([...ladies, ...people].map(({ id, name, trait }) => ({ id, name, trait })), null, 2) + '\n')
