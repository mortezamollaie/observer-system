/**
 * Generates the dark theme from the light stylesheets at build time.
 *
 * Every rule that sets a color gets a sibling rule scoped to
 * html[data-theme="dark"] whose colors are mapped onto the dark palette below.
 * Neutrals are remapped by lightness (light surfaces become dark ones, dark
 * text becomes light), and chromatic colors are grouped into four families:
 * turquoise accent (blue, cyan, purple), turquoise success (green), yellow
 * warning (orange, amber, yellow) and red danger (red, pink). Hand-written
 * overrides in src/styles/parts/dark-mode.css are left untouched because their
 * selectors already contain the theme attribute.
 */

export const DARK_THEME_SELECTOR = 'html[data-theme="dark"]'

const INK = [10, 14, 19]
const WHITE_TEXT = [244, 247, 251]

const NEUTRAL_TEXT = [
  [0.3, [244, 247, 251]],
  [0.42, [225, 231, 238]],
  [0.52, [200, 209, 220]],
  [0.62, [170, 182, 196]],
  [0.72, [142, 155, 171]],
  [0.82, [111, 124, 140]],
  [0.9, [86, 99, 115]],
]

const NEUTRAL_BACKGROUND = [
  [0.55, [138, 152, 170]],
  [0.74, [85, 99, 117]],
  [0.84, [53, 65, 82]],
  [0.9, [39, 50, 65]],
  [0.935, [31, 41, 53]],
  [0.965, [25, 33, 44]],
  [0.995, [10, 14, 19]],
  [Infinity, [19, 26, 35]],
]

const NEUTRAL_BORDER = [
  [0.6, [195, 205, 216]],
  [0.76, [79, 93, 112]],
  [0.86, [55, 68, 86]],
  [0.93, [40, 51, 66]],
  [Infinity, [30, 39, 51]],
]

const FAMILIES = {
  accent: { text: [103, 232, 249], solid: [34, 211, 238], onSolid: [3, 20, 26] },
  success: { text: [94, 234, 212], solid: [45, 212, 191], onSolid: [3, 32, 28] },
  warning: { text: [253, 224, 71], solid: [250, 204, 21], onSolid: [31, 23, 0] },
  danger: { text: [255, 128, 142], solid: [244, 63, 94], onSolid: [255, 255, 255] },
}

// Surfaces that stay dark in both themes: terminals, logs, code and diff views.
const DARK_SURFACE_SELECTOR = /terminal|console|output|xterm|\bpre\b|code|diff|preview-window|auth-preview/i

const COLOR_PATTERN = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|\b(?:white|black)\b/g

function parseColor(token) {
  const value = token.toLowerCase()
  if (value === 'white') return [255, 255, 255, 1]
  if (value === 'black') return [0, 0, 0, 1]
  if (value.startsWith('#')) {
    let hex = value.slice(1)
    if (![3, 4, 6, 8].includes(hex.length)) return null
    if (hex.length <= 4) hex = [...hex].map((character) => character + character).join('')
    const channels = hex.match(/../g).map((pair) => parseInt(pair, 16))
    return [channels[0], channels[1], channels[2], channels.length === 4 ? channels[3] / 255 : 1]
  }
  const parts = value.replace(/rgba?\(|\)/g, '').split(/[\s,/]+/).filter(Boolean)
  if (parts.length < 3) return null
  const channel = (part) => (part.endsWith('%') ? (parseFloat(part) / 100) * 255 : parseFloat(part))
  const alpha = parts[3] === undefined ? 1 : parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3])
  const color = [channel(parts[0]), channel(parts[1]), channel(parts[2]), alpha]
  return color.some(Number.isNaN) ? null : color
}

function toLinear(channel) {
  const value = channel / 255
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

function oklch([red, green, blue]) {
  const r = toLinear(red)
  const g = toLinear(green)
  const b = toLinear(blue)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const bAxis = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  const hue = (Math.atan2(bAxis, a) * 180) / Math.PI
  return { lightness, chroma: Math.hypot(a, bAxis), hue: hue < 0 ? hue + 360 : hue }
}

function luminance([red, green, blue]) {
  return 0.2126 * toLinear(red) + 0.7152 * toLinear(green) + 0.0722 * toLinear(blue)
}

function contrast(first, second) {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a)
  return (light + 0.05) / (dark + 0.05)
}

function familyFor(hue) {
  if (hue < 40 || hue >= 330) return 'danger'
  if (hue < 115) return 'warning'
  if (hue < 175) return 'success'
  return 'accent'
}

function pick(scale, lightness) {
  return scale.find(([limit]) => lightness < limit)?.[1]
}

function format([red, green, blue], alpha = 1) {
  const channels = [red, green, blue].map((channel) => Math.round(Math.min(255, Math.max(0, channel))))
  if (alpha >= 1) return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
  return `rgb(${channels.join(' ')} / ${Math.round(Math.min(1, Math.max(0, alpha)) * 1000) / 1000})`
}

/** Map one light-theme color to its dark-theme counterpart for a CSS role. */
export function mapColor(color, role, { darkSurface = false } = {}) {
  const [red, green, blue, alpha] = color
  const { lightness, chroma, hue } = oklch([red, green, blue])
  const neutral = chroma < 0.035

  if (neutral) {
    const isDark = lightness < 0.5
    if (role === 'shadow') {
      return isDark ? { rgb: [0, 0, 0], alpha: Math.min(alpha * 2.2, 0.7) } : { rgb: [255, 255, 255], alpha: alpha * 0.25 }
    }
    if (alpha < 1) {
      if (role === 'text') return { rgb: WHITE_TEXT, alpha: Math.max(alpha, 0.5) }
      if (isDark) {
        return alpha >= 0.3
          ? { rgb: [0, 0, 0], alpha: Math.min(alpha * 1.4, 0.78) }
          : { rgb: [255, 255, 255], alpha: Math.max(alpha * (role === 'border' ? 1.2 : 0.9), 0.04) }
      }
      return alpha > 0.5 && role === 'bg' ? { rgb: NEUTRAL_BACKGROUND.at(-1)[1], alpha } : { rgb: [255, 255, 255], alpha: alpha * 0.8 }
    }
    if (role === 'text') {
      if (darkSurface && lightness >= 0.6) return { rgb: [red, green, blue], alpha: 1 }
      if (lightness >= 0.9) return { rgb: [255, 255, 255], alpha: 1, lightText: true }
      return { rgb: pick(NEUTRAL_TEXT, lightness), alpha: 1 }
    }
    if (role === 'border') {
      if (darkSurface && lightness < 0.4) return { rgb: [37, 47, 60], alpha: 1 }
      return { rgb: pick(NEUTRAL_BORDER, lightness), alpha: 1 }
    }
    if (lightness < 0.4) {
      return darkSurface ? { rgb: [6, 9, 13], alpha: 1 } : { rgb: [238, 243, 248], alpha: 1, solid: true }
    }
    return { rgb: pick(NEUTRAL_BACKGROUND, lightness), alpha: 1 }
  }

  const family = FAMILIES[familyFor(hue)]
  if (role === 'text') return { rgb: family.text, alpha: Math.max(alpha, 0.6) }
  if (role === 'shadow') return { rgb: family.solid, alpha: Math.min(Math.max(alpha * 1.3, 0.08), 0.45) }
  if (role === 'border') {
    if (alpha < 1) return { rgb: family.solid, alpha: Math.min(Math.max(alpha * 1.5, 0.2), 0.6) }
    return lightness >= 0.8 ? { rgb: family.solid, alpha: 0.4 } : { rgb: family.solid, alpha: 1 }
  }
  if (alpha < 1) return { rgb: family.solid, alpha: Math.min(Math.max(alpha * 1.5, 0.1), 0.45) }
  if (lightness >= 0.9) return { rgb: family.solid, alpha: 0.13 }
  if (lightness >= 0.75) return { rgb: family.solid, alpha: 0.24 }
  return { rgb: family.solid, alpha: 1, solid: true, onSolid: family.onSolid }
}

function roleFor(property) {
  const name = property.toLowerCase()
  if (name.startsWith('--')) {
    if (/shadow/.test(name)) return 'shadow'
    if (/line|border|divider|rule|ring/.test(name)) return 'border'
    if (/bg|background|surface|canvas|sidebar|fill|panel|track|tint|soft|wash/.test(name)) return 'bg'
    return 'text'
  }
  if (name.startsWith('background') || name === 'scrollbar-color') return 'bg'
  if (name.startsWith('border') || name === 'column-rule' || name === 'column-rule-color') return 'border'
  if (name === 'box-shadow' || name === 'text-shadow') return 'shadow'
  if (['color', 'fill', 'stroke', 'caret-color', 'accent-color', 'outline', 'outline-color', 'text-decoration', 'text-decoration-color', 'stop-color', '-webkit-text-fill-color'].includes(name)) return 'text'
  return null
}

function mapValue(value, role, options, results) {
  return value.replace(COLOR_PATTERN, (token) => {
    const color = parseColor(token)
    if (!color) return token
    const mapped = mapColor(color, role, options)
    results.push(mapped)
    return format(mapped.rgb, mapped.alpha)
  })
}

function prefix(selector) {
  const trimmed = selector.trim()
  if (/^(:root|html)\b/.test(trimmed)) return trimmed.replace(/^(:root|html)/, DARK_THEME_SELECTOR)
  return `${DARK_THEME_SELECTOR} ${trimmed}`
}

function insideKeyframes(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === 'atrule' && /keyframes$/i.test(parent.name)) return true
  }
  return false
}

export default function darkTheme() {
  return {
    postcssPlugin: 'observer-dark-theme',
    Once(root) {
      root.walkRules((rule) => {
        if (insideKeyframes(rule) || rule.selector.includes('data-theme') || rule.selector.includes('.app-shell-dark')) return
        const darkSurface = DARK_SURFACE_SELECTOR.test(rule.selector)
        const declarations = []
        let textDeclaration = null
        let background = null

        rule.each((node) => {
          if (node.type !== 'decl') return
          const role = roleFor(node.prop)
          if (!role || /mask/i.test(node.prop)) return
          const results = []
          const value = mapValue(node.value, role, { darkSurface }, results)
          const declaration = node.clone({ value })
          declarations.push(declaration)
          if (node.prop === 'color') textDeclaration = { declaration, result: results[0] }
          if ((node.prop === 'background' || node.prop === 'background-color') && results.length === 1 && results[0].alpha >= 1) {
            background = results[0]
          }
        })
        // Rules that only repeat values such as transparent or none are copied
        // too, so the generated rules keep the cascade order of the originals.
        if (!declarations.length) return

        // Keep text readable on surfaces whose lightness flipped, such as white
        // labels on buttons that became light or vivid in the dark theme.
        if (textDeclaration?.result && background) {
          const text = textDeclaration.result
          if (text.alpha >= 1 && contrast(text.rgb, background.rgb) < 4.5) {
            const replacement = background.onSolid
              || (contrast(INK, background.rgb) >= contrast(WHITE_TEXT, background.rgb) ? INK : WHITE_TEXT)
            textDeclaration.declaration.value = textDeclaration.declaration.value.replace(format(text.rgb), format(replacement))
          }
        }

        const clone = rule.clone({ selectors: rule.selectors.map(prefix) })
        clone.removeAll()
        clone.append(declarations)
        rule.after(clone)
      })
    },
  }
}

darkTheme.postcss = true
