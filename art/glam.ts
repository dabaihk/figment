// The second hand on board: soft, painted portraits. Hair is made of locks, each a bundle of strands between two curves.
type Pt = number[]
const n = (v: number) => Number(v.toFixed(1))
const line = (d: string, c: string, w = 1.4, o = 1) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${o < 1 ? ` opacity="${o}"` : ''}/>`
type Tone = { base: string; dark: string; light: string; shine: string; ink: string }
const at = (p: Pt, t: number) => {
  const segs = (p.length - 2) / 6, i = Math.min(segs - 1, Math.floor(t * segs)), u = t * segs - i, q = p.slice(i * 6, i * 6 + 8), v = 1 - u
  return [0, 1].map(k => v * v * v * q[k] + 3 * v * v * u * q[2 + k] + 3 * v * u * u * q[4 + k] + u * u * u * q[6 + k])
}
const smooth = (p: Pt[], start = 'M') => `${start}${n(p[0][0])} ${n(p[0][1])}` + p.slice(1, -1).map((q, i) => `Q${n(q[0])} ${n(q[1])} ${n((q[0] + p[i + 2][0]) / 2)} ${n((q[1] + p[i + 2][1]) / 2)}`).join('') + `L${n(p.at(-1)![0])} ${n(p.at(-1)![1])}`
type Fall = { tresses?: number; wave?: number; turns?: number; taper?: number; reach?: number; fill?: string }
/** Hair between two curves that run from root to tip: overlapping tresses that wave and taper to a point. */
function lock(a: Pt, b: Pt, t: Tone, { tresses = 5, wave = 4, turns = 1.6, taper = 0.62, reach = 12, fill = 'url(#hair)' }: Fall = {}) {
  const steps = 11
  const strand = (u: number, i: number, side: number) => Array.from({ length: steps + 1 }, (_, k) => {
    const v = k / steps, p = at(a, v), q = at(b, v), dx = q[0] - p[0], dy = q[1] - p[1]
    const thin = v < taper ? 1 : 1 - ((v - taper) / (1 - taper)) ** 1.7, end = Math.max(0, v - 0.75) * 4 * reach * [0.3, 1, 0.55, 0.85, 0.1, 0.7][i % 6]
    const e = at(a, 1), f = at(a, 0.9), l = Math.hypot(e[0] - f[0], e[1] - f[1]) || 1, w = Math.hypot(dx, dy) || 1
    const sway = Math.sin(v * turns * Math.PI * 2 + i * 0.35) * wave * Math.min(1, v * 1.6), c = u + side * thin * 0.66 / tresses
    return [p[0] + dx * c + dx / w * sway + (e[0] - f[0]) / l * end, p[1] + dy * c + dy / w * sway * 0.4 + (e[1] - f[1]) / l * end]
  })
  const each = Array.from({ length: tresses }, (_, i) => i).sort((x, y) => (x % 2) - (y % 2)), mid = (i: number) => (i + 0.5) / tresses
  const shape = (i: number) => `${smooth(strand(mid(i), i, -1))}${smooth(strand(mid(i), i, 1).reverse(), 'L')}Z`
  return `<path d="${each.map(shape).join('')}" fill="${t.dark}" stroke="${t.ink}" stroke-width="2.6" stroke-linejoin="round"/>`
    + each.map(i => `<path d="${shape(i)}" fill="${fill}" stroke="${t.dark}" stroke-width=".7" stroke-opacity=".7"/>` + [[-0.55, t.dark, 1, 0.45], [-0.15, t.light, 1.7, 0.6], [0.2, t.shine, 0.9, 0.5], [0.6, t.dark, 0.8, 0.4]].map(([o, c, w, op]) => line(smooth(strand(mid(i), i, o as number)), c as string, w as number, op as number)).join('')).join('')
}
const wisp = (d: string, t: Tone, w = 1.2) => line(d, t.base, w, 0.9)

type Look = { tilt: number; dy: number; gaze: [number, number]; open: number; low: number; brow: [number, number, number, number]; mouth: string; extra?: string; blush?: number }
const LOOKS: Record<string, Look> = {
  calm: { tilt: -4, dy: 0, gaze: [1.5, 0.3], open: 0.93, low: 0.06, brow: [0, 0, -1.5, 0], mouth: 'smile' },
  working: { tilt: 5, dy: 3, gaze: [-1.5, 4], open: 0.72, low: 0.05, brow: [3.5, -5, 3, -6], mouth: 'focus', extra: 'focus' },
  bored: { tilt: 11, dy: 5, gaze: [5, -3], open: 0.52, low: 0, brow: [-1, 1, 1.5, 0], mouth: 'pout', extra: 'dots' },
  confused: { tilt: -10, dy: 0, gaze: [4.5, -3.5], open: 1.08, low: 0, brow: [2.5, -4, -6.5, 4], mouth: 'skew', extra: 'question' },
  happy: { tilt: -6, dy: -2, gaze: [0, -0.5], open: 0.92, low: 0.4, brow: [-4, 2, -4.5, 2], mouth: 'laugh', extra: 'spark', blush: 1.6 },
  worried: { tilt: 5, dy: 2, gaze: [-3, 0.5], open: 1.1, low: 0, brow: [-2.5, 8, -2.5, 8], mouth: 'parted', extra: 'drop' },
  asleep: { tilt: 13, dy: 7, gaze: [0, 0], open: 0, low: 0, brow: [0, 1, 0, 1], mouth: 'dream', extra: 'zzz' },
}
type Lady = { id: string; name: string; trait: string; skin: [string, string, string]; blush: string; lip: [string, string]; iris: [string, string]; shadow: string; ink: string; hair: Tone; brow: string; back: string; front: string; clothes: string; over?: string }
const HEAD = 'M81 97C81.5 119 85 133 93 146C101 157 111 167 120 167.5C129 167 139 157 147 146C156 133 158.5 119 159 97C159 66 142 50 120 50C98 50 81 66 81 97Z'

function eye(p: Lady, m: Look, s: number) {
  const c = 120 + s * 19.8, y = 110, rx = 13.4, i = c - s * rx, o = c + s * (rx + 0.6)
  if (m.open < 0.1) return `<path d="M${n(i)} ${y - 5}Q${n(c)} ${y - 13} ${n(o + s * 3)} ${y - 7}L${n(o)} ${y}Q${n(c)} ${y + 8} ${n(i)} ${y + 1}Z" fill="${p.shadow}" opacity=".16"/><path d="M${n(i)} ${y + 1}Q${n(c)} ${y + 9.5} ${n(o)} ${y - 0.5}L${n(o + s * 4.5)} ${y - 2.5}Q${n(c + s * 4)} ${y + 12.5} ${n(i)} ${y + 1}Z" fill="${p.ink}"/>` + line(`M${n(c + s * 2)} ${y + 8}l${s * 2} 5M${n(c + s * 7)} ${y + 6.5}l${s * 3.5} 4.500M${n(c + s * 11)} ${y + 3.5}l${s * 5} 3`, p.ink, 1.5)
  const up = y - 11.5 * m.open, dn = y + 9.2 * (1 - m.low), id = `y${s < 0 ? 'l' : 'r'}`, gx = c + m.gaze[0], gy = y - 1 + m.gaze[1]
  const top = `C${n(i + s * 4)} ${n(up + 1.5)} ${n(c + s * 5)} ${n(up - 2.5)} ${n(o)} ${n(y - 3)}`, white = `M${n(i)} ${y + 2.5}${top}C${n(c + s * 9)} ${n(dn - 1)} ${n(c - s * 6)} ${n(dn + 2)} ${n(i)} ${y + 2.5}Z`
  return `<path d="M${n(i - s * 1)} ${y}C${n(i + s * 3)} ${n(up - 6)} ${n(c + s * 6)} ${n(up - 10)} ${n(o + s * 7)} ${n(y - 9)}L${n(o)} ${y - 2}Z" fill="${p.shadow}" opacity=".42"/>
<clipPath id="${id}"><path d="${white}"/></clipPath><path d="${white}" fill="#fffaf5"/><g clip-path="url(#${id})"><circle cx="${n(gx)}" cy="${n(gy)}" r="8" fill="url(#iris)"/><circle cx="${n(gx)}" cy="${n(gy)}" r="8" fill="none" stroke="${p.ink}" stroke-width="1.1" opacity=".75"/><circle cx="${n(gx)}" cy="${n(gy)}" r="3.7" fill="#140f12"/><path d="${white}" fill="none" stroke="${p.ink}" stroke-width="6" opacity=".16" transform="translate(0 1)"/><ellipse cx="${n(gx + 2.7)}" cy="${n(gy - 3)}" rx="2.3" ry="2.6" fill="#fff"/><circle cx="${n(gx - 2.8)}" cy="${n(gy + 3)}" r="1.2" fill="#fff" opacity=".8"/></g>
<path d="M${n(i - s * 1.5)} ${y + 3.5}${top}L${n(o + s * 6.5)} ${n(y - 9)}C${n(c + s * 7)} ${n(up - 5)} ${n(i + s * 4)} ${n(up - 2)} ${n(i - s * 1.5)} ${y + 3.5}Z" fill="${p.ink}"/>`
    + line(`M${n(o - s * 1)} ${n(y - 6)}l${s * 8} -4.500M${n(o - s * 4)} ${n(up + 2.5)}l${s * 6.5} -6.500M${n(o - s * 8.5)} ${n(up)}l${s * 4} -6.5`, p.ink, 1.5) + line(`M${n(c - s * 5)} ${n(dn - 0.2)}Q${n(c + s * 5)} ${n(dn - 0.4)} ${n(o - s * 1)} ${y - 1}`, p.ink, 1, 0.6) + line(`M${n(i + s * 3)} ${n(y - 12)}Q${n(c + s * 3)} ${n(y - 19)} ${n(o + s * 1)} ${n(y - 11)}`, p.skin[2], 1.2, 0.75)
}
const brows = (p: Lady, m: Look) => [-1, 1].map((s, k) => { const [dy, sl] = k ? [m.brow[2], m.brow[3]] : [m.brow[0], m.brow[1]], y = 89 + dy, a = 120 + s * 9, z = 120 + s * 38; return `<path d="M${a} ${n(y + 2 - sl * 0.6)}Q${120 + s * 24} ${n(y - 6.5)} ${z} ${n(y + 2.5 + sl * 0.45)}Q${120 + s * 25} ${n(y - 2.2)} ${n(a + s * 0.5)} ${n(y + 5.8 - sl * 0.6)}Z" fill="${p.brow}" stroke="${p.brow}" stroke-width=".6" stroke-linejoin="round" opacity=".92"/>` }).join('')
function lips(p: Lady, m: Look) {
  const y = 146, seam = p.ink, L = (w: number, c: number, up: number, low: number, skew = 0, part = 0) => {
    const l = 120 - w, r = 120 + w, yl = y - c + skew, yr = y - c - skew, my = y + 0.8
    return `<path d="M${l} ${n(yl)}C${n(120 - w * 0.6)} ${n(y - up * 0.75)} ${115.5} ${n(y - up - 0.6)} 120 ${n(y - up + 1.3)}C${124.5} ${n(y - up - 0.6)} ${n(120 + w * 0.6)} ${n(y - up * 0.75)} ${r} ${n(yr)}Q120 ${n(my - part * 0.4 + 2.2 + c * 0.5)} ${l} ${n(yl)}Z" fill="${p.lip[1]}"/><path d="M${l} ${n(yl)}Q120 ${n(my + part + 2.2 + c * 0.5)} ${r} ${n(yr)}C${n(120 + w * 0.62)} ${n(y + low + part)} ${n(120 - w * 0.62)} ${n(y + low + part)} ${l} ${n(yl)}Z" fill="${p.lip[0]}"/>${part ? `<path d="M${l + 3} ${n(yl + 0.3)}Q120 ${n(my - part * 0.4 + 2.2 + c * 0.5)} ${r - 3} ${n(yr + 0.3)}Q120 ${n(my + part + 2.4 + c * 0.5)} ${l + 3} ${n(yl + 0.3)}Z" fill="#4a181f"/>` : ''}${part ? '' : line(`M${l - 1} ${n(yl - 0.4)}Q120 ${n(my + 2.2 + c * 0.5)} ${r + 1} ${n(yr - 0.4)}`, seam, 1.5)}${line(`M${116} ${n(y + low * 0.62 + part)}q5 1.5 9 -.4`, '#fff', 1.8, 0.55)}`
  }
  switch (m.mouth) {
    case 'smile': return L(15.5, 3.4, 5, 8.6) + line('M102 143q-1.5 1.5 -1 3.500M138 143q1.5 1.5 1 3.5', p.skin[2], 1.3, 0.8)
    case 'focus': return L(11, 0, 4.6, 7.4)
    case 'pout': return L(11.5, -1.6, 5.6, 9.2, 0.5)
    case 'skew': return L(11.5, 0.3, 4.8, 7.6, 1.9)
    case 'parted': return L(11, -1.4, 5, 8, 0, 3.4)
    case 'dream': return L(12, 1.8, 4.6, 7.6)
    default: return `<clipPath id="mo"><path d="M107.5 142.5Q120 147 132.5 142.5Q130 154 120 154.5Q110 154 107.5 142.5Z"/></clipPath><path d="M104.5 141.5Q113 138.5 117 139.6Q120 141 123 139.6Q127 138.5 135.5 141.5Q132 158.5 120 159Q108 158.5 104.5 141.5Z" fill="${p.lip[0]}"/><path d="M107.5 142.5Q120 147 132.5 142.5Q130 154 120 154.5Q110 154 107.5 142.5Z" fill="#5a1f28"/><g clip-path="url(#mo)"><path d="M104 139H136V147.5Q120 153 104 147.5Z" fill="#fffaf5"/></g>` + line('M103.5 140.5q.8 .8 2 1.2M136.5 140.5q-.8 .8 -2 1.2', seam, 1.4) + line('M115.5 157q4.5 1 9 0', '#fff', 1.4, 0.5) + line('M101 137.5q-2 3 -1 7M139 137.5q2 3 1 7', p.skin[2], 1.1, 0.6)
  }
}
function extra(kind = '', i = '#33262c') {
  const g = '#f4b942'
  return ({
    focus: `<g fill="none" stroke="${g}" stroke-width="3" stroke-linecap="round"><path d="M30 70l-9 -5M27 86l-10 0M36 56l-5 -8"/></g>`,
    dots: `<g fill="#fff" stroke="${i}" stroke-width="1.6"><circle cx="190" cy="52" r="5"/><circle cx="205" cy="45" r="5"/><circle cx="220" cy="38" r="5"/></g>`,
    question: `<g fill="none" stroke-linecap="round"><path d="M197 44c-2 -15 21 -18 21 -4c0 9 -10 9 -10 18" stroke="${i}" stroke-width="8.2"/><path d="M197 44c-2 -15 21 -18 21 -4c0 9 -10 9 -10 18" stroke="${g}" stroke-width="4.6"/><circle cx="208" cy="70" r="4.4" fill="${g}" stroke="${i}" stroke-width="1.8"/></g>`,
    spark: `<g fill="${g}" stroke="${i}" stroke-width="1.3" stroke-linejoin="round"><path d="M28 52l3.5 9.500l9.5 3.500l-9.5 3.500l-3.5 9.500l-3.5 -9.500l-9.5 -3.500l9.5 -3.500Z"/><path d="M213 40l2.7 7l7 2.700l-7 2.700l-2.7 7l-2.7 -7l-7 -2.700l7 -2.700Z"/><path d="M224 82l1.7 4.500l4.5 1.700l-4.5 1.700l-1.7 4.500l-1.7 -4.500l-4.5 -1.700l4.5 -1.700Z"/></g>`,
    drop: `<path d="M206 58q10 14 1.5 19.500q-11 .8 -8.5 -9Z" fill="#b9e2f5" stroke="${i}" stroke-width="1.5"/>`,
    zzz: `<path d="M193 62h12l-12 13h12M209 41h9l-9 10h9M221 25h6l-6 7h6" fill="none" stroke="${i}" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/><path d="M193 62h12l-12 13h12M209 41h9l-9 10h9M221 25h6l-6 7h6" fill="none" stroke="#d7e0f2" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`,
  } as Record<string, string>)[kind] ?? ''
}
function draw(p: Lady, m: Look) {
  const [skin, glow, shade] = p.skin
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="16 12 216 216"><defs>
<linearGradient id="skin" x1=".15" y1="0" x2=".8" y2="1"><stop stop-color="${skin}"/><stop offset=".45" stop-color="${glow}"/><stop offset="1" stop-color="${skin}"/></linearGradient>
<linearGradient id="hair" x1=".1" y1="0" x2=".7" y2="1"><stop stop-color="${p.hair.light}"/><stop offset=".3" stop-color="${p.hair.base}"/><stop offset="1" stop-color="${p.hair.dark}"/></linearGradient>
<linearGradient id="deep" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${p.hair.dark}"/><stop offset="1" stop-color="${p.hair.base}"/></linearGradient>
<radialGradient id="iris" cx=".5" cy=".72" r=".75"><stop stop-color="${p.iris[0]}"/><stop offset=".85" stop-color="${p.iris[1]}"/></radialGradient>
<radialGradient id="rose"><stop stop-color="${p.blush}" stop-opacity="${n(0.34 * (m.blush ?? 1)) > 0.8 ? 0.8 : n(0.34 * (m.blush ?? 1))}"/><stop offset="1" stop-color="${p.blush}" stop-opacity="0"/></radialGradient></defs>
<g transform="translate(0 ${m.dy}) rotate(${m.tilt} 120 185)">${p.back}</g>
<path d="M107 150C108 176 106 190 92 198C104 216 138 216 150 198C134 190 132 176 133 150Z" fill="url(#skin)" stroke="${p.ink}" stroke-width="1.5"/><path d="M107.5 160Q120 184 132.5 160C132 172 133 180 135 186Q118 190 107 172Z" fill="${shade}" opacity=".6"/>
${p.clothes}
<g transform="translate(0 ${m.dy}) rotate(${m.tilt} 120 185)"><path d="${HEAD}" fill="url(#skin)" stroke="${p.ink}" stroke-width="1.7"/><clipPath id="f"><path d="${HEAD}"/></clipPath>
<g clip-path="url(#f)"><path d="M78 50H165V72C150 58 100 58 92 84C86 106 90 134 108 162L70 170Z" fill="${shade}" opacity=".34"/><path d="M104 166Q120 172 138 160L130 178H104Z" fill="${shade}" opacity=".3"/><ellipse cx="95" cy="130" rx="15" ry="11" fill="url(#rose)"/><ellipse cx="146" cy="130" rx="15" ry="11" fill="url(#rose)"/><ellipse cx="120" cy="128" rx="9" ry="6" fill="url(#rose)" opacity=".6"/></g>
${[-1, 1].map(s => `<g transform="translate(${n(-(120 + s * 20) * 0.13)} -14.3) scale(1.13)">${eye(p, m, s)}</g>`).join('')}${line('M114 131.500q1.5 1.8 3.5 .7M126.5 131.500q-1.5 1.8 -3.5 .7', p.ink, 1.5, 0.8)}${line('M117.5 133q2.5 1.2 5 0', shade, 1.4)}${line('M121.5 113q1 8 .5 12', '#fff', 2, 0.22)}<ellipse cx="121" cy="127.5" rx="1.9" ry="1.5" fill="#fff" opacity=".6"/>${lips(p, m)}${brows(p, m)}${p.over ?? ''}${p.front}</g>${extra(m.extra)}</svg>\n`
}

// ---------------------------------------------------------------- the ladies
const coat = (main: string, lapel: string, dark: string, ink: string, inner = '') => `${inner}<path d="M38 246C42 218 66 208 95 197L119 232L147 197C176 208 198 218 202 246Z" fill="${main}" stroke="${ink}" stroke-width="1.7" stroke-linejoin="round"/><path d="M38 246C42 220 58 212 76 205L66 246Z" fill="${dark}" opacity=".55"/><path d="M95 197L82 207L92 219L87 225L117 246L119 232Z" fill="${lapel}" stroke="${ink}" stroke-width="1.6" stroke-linejoin="round"/><path d="M147 197L160 207L149 219L154 225L122 246L119 232Z" fill="${lapel}" stroke="${ink}" stroke-width="1.6" stroke-linejoin="round"/>` + line('M58 226l-8 18M66 222l-6 22M182 224l8 18', dark, 1.1, 0.7)
const neckline = (c: string, ink: string) => `<path d="M95 197Q120 226 147 197L150 246H92Z" fill="${c}" stroke="${ink}" stroke-width="1.5"/>`
const stud = (c: string, y = 134) => [79.5, 160.5].map(x => `<circle cx="${x}" cy="${y}" r="3" fill="${c}" stroke="#33262c" stroke-width="1"/>`).join('')
const red: Tone = { base: '#a8431f', dark: '#5f1f14', light: '#d9733a', shine: '#ffc489', ink: '#451a12' }
const elena: Lady = {
  id: 'elena', name: 'Elena', trait: 'Calm under fire. Decides, then backs you up.', skin: ['#f3c3a0', '#ffe3cc', '#c97d5f'], blush: '#ee6a5a', lip: ['#d2524f', '#ad3a3f'], iris: ['#7fd6cb', '#1f6f73'], shadow: '#a4573f', ink: '#451a18', hair: red, brow: '#7a2e18',
  back: lock([110, 40, 52, 34, 58, 104, 50, 140, 44, 168, 60, 190, 40, 226], [130, 40, 112, 80, 100, 120, 92, 150, 90, 176, 96, 200, 74, 236], red, { tresses: 6, wave: 6, turns: 1.7, reach: 14, fill: 'url(#deep)' }) + lock([128, 40, 134, 90, 146, 120, 150, 150, 152, 180, 140, 204, 160, 238], [128, 38, 190, 34, 184, 104, 190, 138, 197, 166, 184, 192, 204, 222], red, { tresses: 6, wave: 6, turns: 1.7, reach: 14, fill: 'url(#deep)' }),
  front: lock([137, 47, 96, 28, 64, 56, 70, 96, 73, 122, 60, 140, 66, 170], [141, 60, 122, 76, 96, 82, 85, 108, 80, 130, 78, 146, 82, 164], red, { tresses: 4, wave: 4.5, turns: 1.5 }) + lock([134, 46, 168, 34, 184, 66, 172, 104, 166, 128, 182, 146, 172, 176], [137, 58, 148, 64, 160, 84, 160, 108, 154, 134, 166, 150, 157, 170], red, { tresses: 4, wave: 4.5, turns: 1.5 }) + wisp('M70 168c4 12 -4 18 2 26M172 174c-3 10 5 16 0 24', red),
  clothes: coat('#22365f', '#304a80', '#121f3c', '#1a1b2c', neckline('#fff4e6', '#451a18')) + '<circle cx="78" cy="228" r="3.6" fill="#f4b942" stroke="#33262c"/><path d="M168 226l3 5 5 1 -4 4 1 5 -5 -3 -5 3 1 -5 -4 -4 5 -1Z" fill="#f4b942" stroke="#33262c" stroke-width=".9"/>',
}
const curl: Tone = { base: '#3b2026', dark: '#1d1014', light: '#7a4640', shine: '#c98a63', ink: '#1b0e12' }
const coil = (x: number, y: number, r: number, s = 1) => line(`M${x} ${y}c${n(-s * r * 1.2)} ${n(-r)} ${n(s * r * 0.4)} ${n(-r * 2)} ${n(s * r * 1.1)} ${n(-r * 0.7)}c${n(s * r * 0.4)} ${n(r)} ${n(-s * r * 0.8)} ${n(r * 1.1)} ${n(-s * r * 0.6)} ${n(r * 0.1)}`, curl.light, 2, 0.85) + line(`M${x + 2} ${y + 2}c${n(-s * r)} ${n(-r)} ${n(s * r * 0.4)} ${n(-r * 1.7)} ${n(s * r)} ${n(-r * 0.6)}`, curl.shine, 0.9, 0.6)
const juno: Lady = {
  id: 'juno', name: 'Juno', trait: 'Radiant and quick. Fixes it before you ask.', skin: ['#93573d', '#c08060', '#5c2e25'], blush: '#d8523f', lip: ['#b8433f', '#7f2a30'], iris: ['#e0a54a', '#6d3f16'], shadow: '#c98a2e', ink: '#1f0f12', hair: curl, brow: '#22131a',
  back: `<path d="M118 22C98 8 78 16 74 30C56 28 44 44 50 58C34 64 30 84 42 94C28 106 32 126 46 130C40 146 52 162 68 158C74 172 94 172 100 160L142 160C150 174 170 170 174 156C190 160 202 144 194 130C210 122 210 104 198 94C210 82 204 62 190 58C194 42 182 28 166 30C160 14 134 10 118 22Z" fill="url(#deep)" stroke="${curl.ink}" stroke-width="1.7"/>` + [[56, 78, 8, 1], [48, 112, 8, 1], [60, 142, 8, 1], [182, 80, 8, -1], [192, 114, 8, -1], [178, 144, 8, -1], [84, 38, 8, 1], [156, 38, 8, -1], [68, 58, 7, -1], [172, 58, 7, 1]].map(a => coil(...a as [number, number, number, number])).join(''),
  front: `<path d="M82 104C70 92 70 74 82 66C78 50 96 40 108 46C116 34 138 36 142 46C158 42 170 58 162 70C172 80 168 96 158 106C160 92 154 84 144 80C134 84 124 76 120 68C112 80 100 82 92 82C86 88 84 96 82 104Z" fill="url(#hair)" stroke="${curl.ink}" stroke-width="1.6"/>` + [[90, 76, 7, 1], [106, 62, 7, 1], [126, 58, 7, -1], [146, 66, 7, -1], [156, 86, 6, -1], [80, 92, 5, 1]].map(a => coil(...a as [number, number, number, number])).join('') + wisp('M74 30c-6 -8 -2 -16 6 -16M168 30c8 -6 8 -14 0 -18M34 92c-10 0 -12 10 -6 14M206 92c8 2 10 10 4 14', curl),
  clothes: coat('#d3672c', '#ec8a48', '#8c3a16', '#2b1512', neckline('#2a2430', '#1f0f12')),
  over: [79, 161].map(x => `<circle cx="${x}" cy="143" r="8.5" fill="none" stroke="#33262c" stroke-width="3.6"/><circle cx="${x}" cy="143" r="8.5" fill="none" stroke="#f4b942" stroke-width="2.2"/>`).join(''),
}
const jet: Tone = { base: '#23233a', dark: '#10101c', light: '#454a78', shine: '#8d9ad6', ink: '#0f0e18' }
const mei: Lady = {
  id: 'mei', name: 'Mei', trait: 'Curious to the bone. Asks one more question.', skin: ['#f8d3b2', '#ffeedd', '#d49272'], blush: '#f2766c', lip: ['#d43f4c', '#a92b3b'], iris: ['#a8764a', '#3d2417'], shadow: '#c96a5a', ink: '#1d1620', hair: jet, brow: '#262335',
  back: lock([116, 38, 60, 32, 54, 90, 58, 124, 60, 146, 56, 158, 62, 178], [122, 40, 118, 100, 110, 130, 108, 150, 106, 162, 104, 170, 102, 180], jet, { tresses: 7, wave: 0, taper: 0.9, reach: 3, fill: 'url(#deep)' }) + lock([118, 40, 122, 100, 130, 130, 134, 150, 136, 162, 138, 170, 140, 180], [124, 38, 180, 32, 186, 90, 182, 124, 180, 146, 186, 158, 178, 178], jet, { tresses: 7, wave: 0, taper: 0.9, reach: 3, fill: 'url(#deep)' }),
  front: lock([116, 41, 80, 42, 68, 76, 72, 104, 74, 128, 68, 148, 76, 172], [118, 46, 96, 58, 85, 80, 83, 104, 82, 128, 84, 150, 91, 168], jet, { tresses: 5, wave: 0, taper: 0.86, reach: 3 }) + lock([124, 41, 160, 42, 172, 76, 168, 104, 166, 128, 172, 148, 164, 172], [122, 46, 144, 58, 155, 80, 157, 104, 158, 128, 156, 150, 149, 168], jet, { tresses: 5, wave: 0, taper: 0.86, reach: 3 }) + lock([112, 41, 92, 48, 84, 64, 83, 90], [122, 42, 118, 58, 112, 74, 108, 86], jet, { tresses: 5, wave: 0, taper: 0.86, reach: 3 }) + lock([120, 41, 118, 58, 112, 74, 107, 87], [130, 42, 134, 58, 136, 74, 136, 87], jet, { tresses: 5, wave: 0, taper: 0.86, reach: 3 }) + lock([128, 41, 132, 58, 135, 74, 135, 86], [132, 41, 150, 48, 157, 64, 157, 90], jet, { tresses: 5, wave: 0, taper: 0.86, reach: 3 }) + `<g stroke="#33262c" stroke-width="1"><path d="M160 66l5 -9 6 7 9 -2 -4 9 6 7 -9 1 -3 9 -6 -7 -9 1 4 -8Z" fill="#e8505b"/><circle cx="168" cy="71" r="3" fill="#ffd27a"/></g>`,
  clothes: coat('#f3f6f6', '#ffffff', '#a8bcc0', '#2a2833', neckline('#138a80', '#1d1620')), over: stud('#7fe0d2'),
}
const ash: Tone = { base: '#e6c67f', dark: '#a87a3c', light: '#fff0bf', shine: '#ffffff', ink: '#6d4a22' }
const freya: Lady = {
  id: 'freya', name: 'Freya', trait: 'Bold, bright, never misses a signal.', skin: ['#f7cbb0', '#ffe9da', '#d08a72'], blush: '#f0706c', lip: ['#e0686c', '#b9464f'], iris: ['#a6dcff', '#2f6db0'], shadow: '#b77a8c', ink: '#5a3026', hair: ash, brow: '#a5783c',
  back: lock([110, 34, 46, 30, 44, 88, 42, 116, 40, 140, 52, 156, 38, 178], [124, 38, 104, 80, 98, 120, 92, 142, 88, 160, 92, 172, 78, 186], ash, { tresses: 6, wave: 6, turns: 1.9, reach: 13, fill: 'url(#deep)' }) + lock([122, 38, 138, 84, 146, 120, 150, 142, 154, 160, 148, 172, 162, 186], [128, 34, 196, 28, 196, 88, 198, 116, 200, 140, 188, 156, 202, 176], ash, { tresses: 6, wave: 6, turns: 1.9, reach: 13, fill: 'url(#deep)' }),
  front: lock([96, 50, 128, 10, 186, 34, 178, 84, 174, 108, 190, 122, 180, 150], [92, 72, 124, 58, 150, 66, 158, 96, 156, 116, 168, 130, 160, 146], ash, { tresses: 5, wave: 4, turns: 1.4, reach: 9 }) + lock([98, 48, 66, 42, 56, 76, 66, 102, 70, 122, 54, 134, 62, 156], [96, 58, 86, 64, 81, 82, 83, 104, 82, 124, 72, 138, 76, 152], ash, { tresses: 5, wave: 4, turns: 1.4, reach: 9 }) + lock([94, 54, 108, 22, 150, 24, 164, 56], [93, 62, 116, 42, 144, 46, 160, 72], ash, { tresses: 5, wave: 4, turns: 1.4, reach: 9 }) + wisp('M182 148c8 8 2 16 10 20M60 154c-8 6 -2 14 -10 18', ash, 1.4),
  clothes: `<path d="M42 246C46 216 72 208 100 200H140C168 208 194 216 198 246Z" fill="#7d2338" stroke="#3a1420" stroke-width="1.7"/><path d="M99 180Q120 192 141 180L151 205Q120 222 89 205Z" fill="#9c3049" stroke="#3a1420" stroke-width="1.6"/><path d="M42 246C46 220 60 212 78 206L70 246Z" fill="#4d1222" opacity=".6"/>` + line('M100 198Q120 210 141 198', '#4d1222', 1.3, 0.8) + line('M60 226l-6 18M182 224l7 20M150 214q14 6 18 28', '#4d1222', 1.1, 0.7) + '<path d="M150 218l4 -4 4 4 -4 9Z" fill="#a6dcff" stroke="#33262c" stroke-width="1"/>', over: stud('#fff6e0', 136),
}
const sable: Tone = { base: '#4a2a22', dark: '#20110f', light: '#83503a', shine: '#d79a6a', ink: '#1f100e' }
const noor: Lady = {
  id: 'noor', name: 'Noor', trait: 'Quiet, exact, remembers everything.', skin: ['#d99a72', '#f3c39d', '#9a5a41'], blush: '#dc5f4e', lip: ['#b64750', '#87303c'], iris: ['#9fdc84', '#2f6b3c'], shadow: '#7b3b52', ink: '#2a1313', hair: sable, brow: '#2f1a16',
  back: lock([118, 36, 58, 26, 46, 86, 50, 126, 54, 160, 36, 190, 44, 240], [122, 38, 114, 90, 102, 130, 96, 160, 92, 190, 102, 214, 88, 246], sable, { tresses: 6, wave: 5, turns: 1.4, reach: 12, fill: 'url(#deep)' }) + lock([118, 38, 126, 90, 138, 130, 144, 160, 148, 190, 138, 214, 152, 246], [122, 36, 182, 26, 194, 86, 190, 126, 186, 160, 204, 190, 196, 240], sable, { tresses: 6, wave: 5, turns: 1.4, reach: 12, fill: 'url(#deep)' }),
  front: lock([119, 40, 76, 34, 62, 78, 70, 112, 76, 142, 56, 168, 68, 206], [120, 54, 106, 72, 90, 84, 84, 114, 82, 146, 74, 172, 86, 200], sable, { tresses: 5, wave: 4, turns: 1.3 }) + lock([121, 40, 164, 34, 178, 78, 170, 112, 164, 142, 184, 168, 172, 206], [120, 54, 134, 72, 150, 84, 157, 114, 158, 146, 166, 172, 154, 200], sable, { tresses: 5, wave: 4, turns: 1.3 }) + wisp('M66 204c-4 10 4 16 -2 24M174 204c4 10 -4 16 2 24', sable),
  clothes: coat('#1f6b52', '#2c8a6a', '#0e3c2d', '#14201d', neckline('#f7ead6', '#2a1313')) + line('M104 201Q120 224 137 201', '#f4b942', 1.6) + '<path d="M120 214l3.5 4.5 -3.5 5.5 -3.5 -5.500Z" fill="#9fdc84" stroke="#33262c" stroke-width=".9"/>',
  over: '<circle cx="139" cy="143" r="1.3" fill="#3a1a16"/>' + stud('#f4b942', 135),
}
const raven: Tone = { base: '#2a1c2e', dark: '#120b16', light: '#5f3a63', shine: '#b98ac0', ink: '#120a14' }
const vera: Lady = {
  id: 'vera', name: 'Vera', trait: 'Sharp eyes. Finds the crack before it breaks.', skin: ['#eebb98', '#ffdcc2', '#b8785c'], blush: '#e0605a', lip: ['#c0283c', '#8c1a30'], iris: ['#c7a6ff', '#5b3f9c'], shadow: '#6a3f6e', ink: '#24121f', hair: raven, brow: '#241826',
  back: lock([112, 36, 48, 30, 48, 92, 52, 124, 56, 148, 40, 164, 46, 196], [126, 38, 108, 84, 100, 124, 94, 150, 92, 168, 94, 186, 82, 206], raven, { tresses: 6, wave: 7, turns: 2.1, reach: 10, fill: 'url(#deep)' }) + lock([122, 38, 134, 84, 142, 124, 148, 150, 150, 168, 148, 186, 160, 206], [126, 34, 194, 28, 192, 92, 188, 124, 184, 148, 200, 164, 194, 196], raven, { tresses: 6, wave: 7, turns: 2.1, reach: 10, fill: 'url(#deep)' }),
  front: lock([98, 44, 62, 40, 60, 78, 68, 106, 74, 128, 58, 146, 66, 176], [102, 56, 90, 66, 84, 84, 83, 108, 82, 130, 76, 150, 84, 168], raven, { tresses: 4, wave: 5, turns: 1.7 }) + lock([96, 46, 126, 18, 184, 32, 176, 96, 172, 122, 188, 142, 176, 178], [98, 60, 122, 62, 152, 70, 160, 104, 158, 130, 166, 150, 156, 172], raven, { tresses: 6, wave: 5, turns: 1.7 }),
  clothes: coat('#3b3f52', '#555b74', '#1f2230', '#171420', neckline('#b3223a', '#24121f')) + '<path d="M66 224l7 -4 7 4v6q-2 6 -7 8q-5 -2 -7 -8Z" fill="#c7a6ff" stroke="#33262c"/>', over: stud('#e8dcff', 135),
}
export const ladies = [elena, juno, mei, freya, noor, vera]
export const portraits = (p: Lady) => Object.fromEntries(Object.entries(LOOKS).map(([k, m]) => [k, draw(p, m)]))
