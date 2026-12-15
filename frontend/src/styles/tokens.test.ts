import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8')

function block(selector: string): Record<string, string> {
  const start = css.indexOf(selector + ' {')
  const body = css.slice(start, css.indexOf('}', start))
  const out: Record<string, string> = {}
  for (const m of body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)) out[m[1]!] = m[2]!
  return out
}

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function ratio(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

// [foreground, background, minimum ratio]. 4.5 = AA text, 3 = AA UI component / large text.
const pairs: [string, string, number][] = [
  ['text', 'bg', 4.5], ['text', 'surface', 4.5], ['text-muted', 'bg', 4.5], ['text-muted', 'surface', 4.5],
  ['text-muted', 'surface-sunken', 4.5],
  ['primary-fg', 'primary', 4.5], ['primary-fg', 'primary-hover', 4.5], ['primary', 'surface', 4.5], ['primary', 'primary-soft', 4.5],
  ['secondary', 'surface', 4.5], ['accent', 'surface', 4.5], ['accent', 'accent-soft', 4.5],
  ['success', 'surface', 4.5], ['success', 'success-soft', 4.5],
  ['warning', 'surface', 4.5], ['warning', 'warning-soft', 4.5],
  ['danger', 'surface', 4.5], ['danger', 'danger-soft', 4.5],
  ['info', 'surface', 4.5], ['info', 'info-soft', 4.5],
  ['border-control', 'surface', 3], ['border-control', 'bg', 3], ['focus', 'surface', 3], ['focus', 'bg', 3],
]

describe.each([
  ['light', ':root'],
  ['dark', ":root[data-theme='dark']"],
])('%s theme contrast', (_name, selector) => {
  const t = block(selector)
  it.each(pairs)('%s on %s ≥ %s:1', (fg, bg, min) => {
    expect(t[fg], `missing --${fg}`).toBeDefined()
    expect(t[bg], `missing --${bg}`).toBeDefined()
    expect(ratio(t[fg]!, t[bg]!)).toBeGreaterThanOrEqual(min)
  })
})

it('system-dark media block mirrors the explicit dark theme', () => {
  const media = css.slice(css.indexOf('@media (prefers-color-scheme: dark)'))
  const explicit = block(":root[data-theme='dark']")
  for (const [k, v] of Object.entries(explicit)) {
    if (k.startsWith('shadow')) continue
    expect(media.toLowerCase()).toContain(`--${k}: ${v}`)
  }
})
