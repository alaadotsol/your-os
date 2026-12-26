export type ThemeId =
  | 'carbon'
  | 'serika-dark'
  | 'nord'
  | 'everforest'
  | 'gruvbox'
  | 'tokyo-night'
  | 'paper'
  | 'latte'

export interface ThemeTokens {
  '--bg': string
  '--bg-elevated': string
  '--bg-sidebar': string
  '--bg-card': string
  '--bg-subtle': string
  '--bg-muted': string
  '--bg-input': string
  '--bg-table-head': string
  '--bg-table-hover': string
  '--bg-hover': string
  '--bg-pill-active': string
  '--border': string
  '--border-row': string
  '--border-strong': string
  '--glass-header-bg': string
  '--glass-filter-bg': string
  '--glass-tooltip-bg': string
  '--glass-palette-bg': string
  '--text': string
  '--text-muted': string
  '--accent': string
  '--accent-fg': string
  '--accent-brand': string
  '--accent-brand-strong': string
  '--accent-brand-fg': string
  '--accent-text': string
  '--accent-soft': string
  '--accent-soft-strong': string
  '--accent-border': string
  '--positive': string
  '--positive-soft': string
  '--positive-border': string
  '--negative': string
  '--negative-soft': string
  '--negative-border': string
  '--warning': string
  '--warning-soft': string
  '--warning-border': string
  '--warning-fg': string
  '--info': string
  '--scrollbar-thumb': string
  '--scrollbar-thumb-hover': string
  '--chart-grid': string
  '--chart-axis': string
  '--chart-cursor': string
}

export interface ThemeDefinition {
  id: ThemeId
  name: string
  subtitle: string
  mode: 'dark' | 'light'
  isDefault?: boolean
  metaThemeColor: string
  /** 3-dot swatch preview: [canvas, brand accent, foreground text] */
  swatches: [string, string, string]
  tokens: ThemeTokens
}

export const DEFAULT_THEME_ID: ThemeId = 'carbon'
export const THEME_STORAGE_KEY = 'youros_theme'

export const THEMES: ThemeDefinition[] = [
  {
    id: 'carbon',
    name: 'Carbon Violet',
    subtitle: 'Carbon Dark & Violet',
    mode: 'dark',
    isDefault: true,
    metaThemeColor: '#0F0F11',
    swatches: ['#0f0f11', '#a855f7', '#f4f4f5'],
    tokens: {
      '--bg': '#0f0f11',
      '--bg-elevated': '#1c1c22',
      '--bg-sidebar': '#141417',
      '--bg-card': '#18181c',
      '--bg-subtle': '#151519',
      '--bg-muted': '#202027',
      '--bg-input': '#141419',
      '--bg-table-head': '#1c1c22',
      '--bg-table-hover': 'rgba(255, 255, 255, 0.032)',
      '--bg-hover': '#282830',
      '--bg-pill-active': 'rgba(255, 255, 255, 0.08)',
      '--border': 'rgba(255, 255, 255, 0.085)',
      '--border-row': 'rgba(255, 255, 255, 0.055)',
      '--border-strong': 'rgba(255, 255, 255, 0.16)',
      '--glass-header-bg': '#0f0f11',
      '--glass-filter-bg': '#141417',
      '--glass-tooltip-bg': '#1c1c22',
      '--glass-palette-bg': '#18181c',
      '--text': '#f4f4f5',
      '--text-muted': '#a1a1b0',
      '--accent': '#f4f4f5',
      '--accent-fg': '#0f0f11',
      '--accent-brand': '#a855f7',
      '--accent-brand-strong': '#9333ea',
      '--accent-brand-fg': '#0f0f11',
      '--accent-text': '#c894ff',
      '--accent-soft': 'rgba(168, 85, 247, 0.14)',
      '--accent-soft-strong': 'rgba(168, 85, 247, 0.22)',
      '--accent-border': 'rgba(168, 85, 247, 0.38)',
      '--positive': '#34d378',
      '--positive-soft': 'rgba(34, 197, 94, 0.14)',
      '--positive-border': 'rgba(34, 197, 94, 0.32)',
      '--negative': '#fb7185',
      '--negative-soft': 'rgba(244, 63, 94, 0.14)',
      '--negative-border': 'rgba(244, 63, 94, 0.32)',
      '--warning': '#f5a623',
      '--warning-soft': 'rgba(245, 158, 11, 0.14)',
      '--warning-border': 'rgba(245, 158, 11, 0.36)',
      '--warning-fg': '#0f0f11',
      '--info': '#c894ff',
      '--scrollbar-thumb': 'rgba(152, 152, 166, 0.26)',
      '--scrollbar-thumb-hover': 'rgba(168, 85, 247, 0.5)',
      '--chart-grid': 'rgba(255, 255, 255, 0.07)',
      '--chart-axis': '#9b9baa',
      '--chart-cursor': 'rgba(255, 255, 255, 0.055)',
    },
  },
  {
    id: 'serika-dark',
    name: 'Serika Dark',
    subtitle: 'Charcoal & Gold',
    mode: 'dark',
    metaThemeColor: '#232528',
    swatches: ['#323437', '#e2b714', '#e8e6df'],
    tokens: {
      '--bg': '#232528',
      '--bg-elevated': '#323439',
      '--bg-sidebar': '#25272b',
      '--bg-card': '#2c2e32',
      '--bg-subtle': '#27292d',
      '--bg-muted': '#36393e',
      '--bg-input': '#26282c',
      '--bg-table-head': '#34363b',
      '--bg-table-hover': 'rgba(232, 230, 223, 0.04)',
      '--bg-hover': '#3d4045',
      '--bg-pill-active': 'rgba(226, 183, 20, 0.12)',
      '--border': 'rgba(232, 230, 223, 0.10)',
      '--border-row': 'rgba(232, 230, 223, 0.065)',
      '--border-strong': 'rgba(232, 230, 223, 0.18)',
      '--glass-header-bg': '#232528',
      '--glass-filter-bg': '#282a2e',
      '--glass-tooltip-bg': '#323439',
      '--glass-palette-bg': '#2c2e32',
      '--text': '#eceae2',
      '--text-muted': '#b5b8bf',
      '--accent': '#eceae2',
      '--accent-fg': '#232528',
      '--accent-brand': '#e2b714',
      '--accent-brand-strong': '#c49b08',
      '--accent-brand-fg': '#1b1d20',
      '--accent-text': '#f3cf47',
      '--accent-soft': 'rgba(226, 183, 20, 0.14)',
      '--accent-soft-strong': 'rgba(226, 183, 20, 0.22)',
      '--accent-border': 'rgba(226, 183, 20, 0.42)',
      '--positive': '#6ee7a0',
      '--positive-soft': 'rgba(74, 222, 128, 0.13)',
      '--positive-border': 'rgba(74, 222, 128, 0.34)',
      '--negative': '#ff8b94',
      '--negative-soft': 'rgba(248, 113, 113, 0.15)',
      '--negative-border': 'rgba(248, 113, 113, 0.36)',
      '--warning': '#f7c948',
      '--warning-soft': 'rgba(247, 201, 72, 0.14)',
      '--warning-border': 'rgba(247, 201, 72, 0.38)',
      '--warning-fg': '#1b1d20',
      '--info': '#f3cf47',
      '--scrollbar-thumb': 'rgba(181, 184, 191, 0.26)',
      '--scrollbar-thumb-hover': 'rgba(226, 183, 20, 0.55)',
      '--chart-grid': 'rgba(232, 230, 223, 0.08)',
      '--chart-axis': '#b5b8bf',
      '--chart-cursor': 'rgba(232, 230, 223, 0.06)',
    },
  },
  {
    id: 'nord',
    name: 'Nord',
    subtitle: 'Arctic Polar Night & Frost',
    mode: 'dark',
    metaThemeColor: '#242933',
    swatches: ['#2e3440', '#88c0d0', '#eceff4'],
    tokens: {
      '--bg': '#20252f',
      '--bg-elevated': '#2e3543',
      '--bg-sidebar': '#242933',
      '--bg-card': '#2b313d',
      '--bg-subtle': '#252b36',
      '--bg-muted': '#343b49',
      '--bg-input': '#242a35',
      '--bg-table-head': '#323947',
      '--bg-table-hover': 'rgba(236, 239, 244, 0.04)',
      '--bg-hover': '#3d4556',
      '--bg-pill-active': 'rgba(136, 192, 208, 0.14)',
      '--border': 'rgba(216, 222, 233, 0.10)',
      '--border-row': 'rgba(216, 222, 233, 0.065)',
      '--border-strong': 'rgba(216, 222, 233, 0.19)',
      '--glass-header-bg': '#20252f',
      '--glass-filter-bg': '#252b36',
      '--glass-tooltip-bg': '#2e3543',
      '--glass-palette-bg': '#2b313d',
      '--text': '#eceff4',
      '--text-muted': '#aeb8c9',
      '--accent': '#eceff4',
      '--accent-fg': '#20252f',
      '--accent-brand': '#88c0d0',
      '--accent-brand-strong': '#6ba8bc',
      '--accent-brand-fg': '#1b2029',
      '--accent-text': '#9fd5e4',
      '--accent-soft': 'rgba(136, 192, 208, 0.14)',
      '--accent-soft-strong': 'rgba(136, 192, 208, 0.22)',
      '--accent-border': 'rgba(136, 192, 208, 0.42)',
      '--positive': '#a3d49c',
      '--positive-soft': 'rgba(163, 190, 140, 0.15)',
      '--positive-border': 'rgba(163, 190, 140, 0.36)',
      '--negative': '#f89ba5',
      '--negative-soft': 'rgba(244, 144, 155, 0.15)',
      '--negative-border': 'rgba(244, 144, 155, 0.36)',
      '--warning': '#ebcb8b',
      '--warning-soft': 'rgba(235, 203, 139, 0.15)',
      '--warning-border': 'rgba(235, 203, 139, 0.38)',
      '--warning-fg': '#1b2029',
      '--info': '#9fd5e4',
      '--scrollbar-thumb': 'rgba(174, 184, 201, 0.28)',
      '--scrollbar-thumb-hover': 'rgba(136, 192, 208, 0.55)',
      '--chart-grid': 'rgba(216, 222, 233, 0.08)',
      '--chart-axis': '#aeb8c9',
      '--chart-cursor': 'rgba(216, 222, 233, 0.06)',
    },
  },
  {
    id: 'everforest',
    name: 'Everforest',
    subtitle: 'Deep Pine & Mint',
    mode: 'dark',
    metaThemeColor: '#1B221F',
    swatches: ['#1b221f', '#7bd8a8', '#e6eee8'],
    tokens: {
      '--bg': '#181f1c',
      '--bg-elevated': '#26312b',
      '--bg-sidebar': '#1b231f',
      '--bg-card': '#222c27',
      '--bg-subtle': '#1d2621',
      '--bg-muted': '#2a3630',
      '--bg-input': '#1d2521',
      '--bg-table-head': '#29352f',
      '--bg-table-hover': 'rgba(230, 238, 232, 0.038)',
      '--bg-hover': '#33423b',
      '--bg-pill-active': 'rgba(123, 216, 168, 0.13)',
      '--border': 'rgba(220, 236, 226, 0.10)',
      '--border-row': 'rgba(220, 236, 226, 0.06)',
      '--border-strong': 'rgba(220, 236, 226, 0.18)',
      '--glass-header-bg': '#181f1c',
      '--glass-filter-bg': '#1d2621',
      '--glass-tooltip-bg': '#26312b',
      '--glass-palette-bg': '#222c27',
      '--text': '#e8f0ea',
      '--text-muted': '#a7b8ae',
      '--accent': '#e8f0ea',
      '--accent-fg': '#181f1c',
      '--accent-brand': '#7bd8a8',
      '--accent-brand-strong': '#56bd89',
      '--accent-brand-fg': '#121a16',
      '--accent-text': '#8fe3b7',
      '--accent-soft': 'rgba(123, 216, 168, 0.14)',
      '--accent-soft-strong': 'rgba(123, 216, 168, 0.22)',
      '--accent-border': 'rgba(123, 216, 168, 0.40)',
      '--positive': '#8fe3b7',
      '--positive-soft': 'rgba(123, 216, 168, 0.14)',
      '--positive-border': 'rgba(123, 216, 168, 0.36)',
      '--negative': '#f28b8c',
      '--negative-soft': 'rgba(242, 139, 140, 0.15)',
      '--negative-border': 'rgba(242, 139, 140, 0.36)',
      '--warning': '#e6c37a',
      '--warning-soft': 'rgba(230, 195, 122, 0.15)',
      '--warning-border': 'rgba(230, 195, 122, 0.38)',
      '--warning-fg': '#121a16',
      '--info': '#83c5be',
      '--scrollbar-thumb': 'rgba(167, 184, 174, 0.28)',
      '--scrollbar-thumb-hover': 'rgba(123, 216, 168, 0.52)',
      '--chart-grid': 'rgba(220, 236, 226, 0.075)',
      '--chart-axis': '#a7b8ae',
      '--chart-cursor': 'rgba(220, 236, 226, 0.055)',
    },
  },
  {
    id: 'gruvbox',
    name: 'Gruvbox Dark',
    subtitle: 'Warm Dark & Orange',
    mode: 'dark',
    metaThemeColor: '#1D2021',
    swatches: ['#282828', '#fe8019', '#ebdbb2'],
    tokens: {
      '--bg': '#1d2021',
      '--bg-elevated': '#2e2c2a',
      '--bg-sidebar': '#222222',
      '--bg-card': '#2a2827',
      '--bg-subtle': '#242322',
      '--bg-muted': '#36322f',
      '--bg-input': '#232221',
      '--bg-table-head': '#32302f',
      '--bg-table-hover': 'rgba(235, 219, 178, 0.04)',
      '--bg-hover': '#3c3836',
      '--bg-pill-active': 'rgba(254, 128, 25, 0.14)',
      '--border': 'rgba(235, 219, 178, 0.10)',
      '--border-row': 'rgba(235, 219, 178, 0.065)',
      '--border-strong': 'rgba(235, 219, 178, 0.19)',
      '--glass-header-bg': '#1d2021',
      '--glass-filter-bg': '#242322',
      '--glass-tooltip-bg': '#2e2c2a',
      '--glass-palette-bg': '#2a2827',
      '--text': '#f2e5bc',
      '--text-muted': '#bdae93',
      '--accent': '#f2e5bc',
      '--accent-fg': '#1d2021',
      '--accent-brand': '#fe8019',
      '--accent-brand-strong': '#d65d0e',
      '--accent-brand-fg': '#1d2021',
      '--accent-text': '#ff9e4a',
      '--accent-soft': 'rgba(254, 128, 25, 0.15)',
      '--accent-soft-strong': 'rgba(254, 128, 25, 0.24)',
      '--accent-border': 'rgba(254, 128, 25, 0.42)',
      '--positive': '#b8bb26',
      '--positive-soft': 'rgba(184, 187, 38, 0.14)',
      '--positive-border': 'rgba(184, 187, 38, 0.36)',
      '--negative': '#fb7368',
      '--negative-soft': 'rgba(251, 73, 52, 0.16)',
      '--negative-border': 'rgba(251, 73, 52, 0.38)',
      '--warning': '#fabd2f',
      '--warning-soft': 'rgba(250, 189, 47, 0.15)',
      '--warning-border': 'rgba(250, 189, 47, 0.38)',
      '--warning-fg': '#1d2021',
      '--info': '#8ec07c',
      '--scrollbar-thumb': 'rgba(189, 174, 147, 0.28)',
      '--scrollbar-thumb-hover': 'rgba(254, 128, 25, 0.55)',
      '--chart-grid': 'rgba(235, 219, 178, 0.08)',
      '--chart-axis': '#bdae93',
      '--chart-cursor': 'rgba(235, 219, 178, 0.06)',
    },
  },
  {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    subtitle: 'Midnight Indigo & Storm Blue',
    mode: 'dark',
    metaThemeColor: '#16161E',
    swatches: ['#1a1b26', '#7aa2f7', '#c8d3f5'],
    tokens: {
      '--bg': '#16161e',
      '--bg-elevated': '#232638',
      '--bg-sidebar': '#191b27',
      '--bg-card': '#1e202e',
      '--bg-subtle': '#1a1c28',
      '--bg-muted': '#282c3f',
      '--bg-input': '#191b26',
      '--bg-table-head': '#24273a',
      '--bg-table-hover': 'rgba(200, 211, 245, 0.04)',
      '--bg-hover': '#2f344d',
      '--bg-pill-active': 'rgba(122, 162, 247, 0.14)',
      '--border': 'rgba(192, 202, 245, 0.10)',
      '--border-row': 'rgba(192, 202, 245, 0.065)',
      '--border-strong': 'rgba(192, 202, 245, 0.19)',
      '--glass-header-bg': '#16161e',
      '--glass-filter-bg': '#1a1c28',
      '--glass-tooltip-bg': '#232638',
      '--glass-palette-bg': '#1e202e',
      '--text': '#e2e8ff',
      '--text-muted': '#9ea8cc',
      '--accent': '#e2e8ff',
      '--accent-fg': '#16161e',
      '--accent-brand': '#7aa2f7',
      '--accent-brand-strong': '#5b82e0',
      '--accent-brand-fg': '#121420',
      '--accent-text': '#96b7ff',
      '--accent-soft': 'rgba(122, 162, 247, 0.15)',
      '--accent-soft-strong': 'rgba(122, 162, 247, 0.24)',
      '--accent-border': 'rgba(122, 162, 247, 0.42)',
      '--positive': '#73daca',
      '--positive-soft': 'rgba(115, 218, 202, 0.14)',
      '--positive-border': 'rgba(115, 218, 202, 0.36)',
      '--negative': '#f7768e',
      '--negative-soft': 'rgba(247, 118, 142, 0.15)',
      '--negative-border': 'rgba(247, 118, 142, 0.36)',
      '--warning': '#e0af68',
      '--warning-soft': 'rgba(224, 175, 104, 0.15)',
      '--warning-border': 'rgba(224, 175, 104, 0.38)',
      '--warning-fg': '#121420',
      '--info': '#bb9af7',
      '--scrollbar-thumb': 'rgba(158, 168, 204, 0.28)',
      '--scrollbar-thumb-hover': 'rgba(122, 162, 247, 0.55)',
      '--chart-grid': 'rgba(192, 202, 245, 0.08)',
      '--chart-axis': '#9ea8cc',
      '--chart-cursor': 'rgba(192, 202, 245, 0.06)',
    },
  },
  {
    id: 'paper',
    name: 'Paper Light',
    subtitle: 'Warm Paper & Deep Violet',
    mode: 'light',
    metaThemeColor: '#F6F6F4',
    swatches: ['#f6f6f4', '#7e22ce', '#111113'],
    tokens: {
      '--bg': '#f6f6f4',
      '--bg-elevated': '#ffffff',
      '--bg-sidebar': '#f0f0ec',
      '--bg-card': '#ffffff',
      '--bg-subtle': '#f5f5f2',
      '--bg-muted': '#eeeeea',
      '--bg-input': '#ffffff',
      '--bg-table-head': '#efefe9',
      '--bg-table-hover': 'rgba(17, 17, 19, 0.035)',
      '--bg-hover': '#e7e7e2',
      '--bg-pill-active': 'rgba(17, 17, 19, 0.075)',
      '--border': 'rgba(17, 17, 19, 0.11)',
      '--border-row': 'rgba(17, 17, 19, 0.07)',
      '--border-strong': 'rgba(17, 17, 19, 0.20)',
      '--glass-header-bg': '#f6f6f4',
      '--glass-filter-bg': '#fafaf8',
      '--glass-tooltip-bg': '#ffffff',
      '--glass-palette-bg': '#ffffff',
      '--text': '#111113',
      '--text-muted': '#52525c',
      '--accent': '#111113',
      '--accent-fg': '#ffffff',
      '--accent-brand': '#7e22ce',
      '--accent-brand-strong': '#6b21a8',
      '--accent-brand-fg': '#ffffff',
      '--accent-text': '#701ab8',
      '--accent-soft': 'rgba(126, 34, 206, 0.10)',
      '--accent-soft-strong': 'rgba(126, 34, 206, 0.16)',
      '--accent-border': 'rgba(126, 34, 206, 0.34)',
      '--positive': '#15733a',
      '--positive-soft': 'rgba(21, 115, 58, 0.10)',
      '--positive-border': 'rgba(21, 115, 58, 0.30)',
      '--negative': '#be123c',
      '--negative-soft': 'rgba(190, 18, 60, 0.10)',
      '--negative-border': 'rgba(190, 18, 60, 0.30)',
      '--warning': '#9a4e05',
      '--warning-soft': 'rgba(154, 78, 5, 0.11)',
      '--warning-border': 'rgba(154, 78, 5, 0.34)',
      '--warning-fg': '#ffffff',
      '--info': '#701ab8',
      '--scrollbar-thumb': 'rgba(82, 82, 92, 0.25)',
      '--scrollbar-thumb-hover': 'rgba(126, 34, 206, 0.45)',
      '--chart-grid': 'rgba(17, 17, 19, 0.09)',
      '--chart-axis': '#52525c',
      '--chart-cursor': 'rgba(17, 17, 19, 0.055)',
    },
  },
  {
    id: 'latte',
    name: 'Latte Light',
    subtitle: 'Cool Cream & Ocean Teal',
    mode: 'light',
    metaThemeColor: '#EFF1F5',
    swatches: ['#eff1f5', '#0f766e', '#1e2433'],
    tokens: {
      '--bg': '#eff1f5',
      '--bg-elevated': '#ffffff',
      '--bg-sidebar': '#e6e9ef',
      '--bg-card': '#ffffff',
      '--bg-subtle': '#f2f4f8',
      '--bg-muted': '#e6e9ef',
      '--bg-input': '#ffffff',
      '--bg-table-head': '#e6e9ef',
      '--bg-table-hover': 'rgba(30, 36, 51, 0.038)',
      '--bg-hover': '#dce0e8',
      '--bg-pill-active': 'rgba(15, 118, 110, 0.11)',
      '--border': 'rgba(30, 36, 51, 0.11)',
      '--border-row': 'rgba(30, 36, 51, 0.07)',
      '--border-strong': 'rgba(30, 36, 51, 0.21)',
      '--glass-header-bg': '#eff1f5',
      '--glass-filter-bg': '#f7f8fb',
      '--glass-tooltip-bg': '#ffffff',
      '--glass-palette-bg': '#ffffff',
      '--text': '#1e2433',
      '--text-muted': '#4c5468',
      '--accent': '#1e2433',
      '--accent-fg': '#ffffff',
      '--accent-brand': '#0f766e',
      '--accent-brand-strong': '#115e59',
      '--accent-brand-fg': '#ffffff',
      '--accent-text': '#0d6861',
      '--accent-soft': 'rgba(15, 118, 110, 0.10)',
      '--accent-soft-strong': 'rgba(15, 118, 110, 0.17)',
      '--accent-border': 'rgba(15, 118, 110, 0.35)',
      '--positive': '#167242',
      '--positive-soft': 'rgba(22, 114, 66, 0.10)',
      '--positive-border': 'rgba(22, 114, 66, 0.30)',
      '--negative': '#be123c',
      '--negative-soft': 'rgba(190, 18, 60, 0.10)',
      '--negative-border': 'rgba(190, 18, 60, 0.30)',
      '--warning': '#9a4e05',
      '--warning-soft': 'rgba(154, 78, 5, 0.11)',
      '--warning-border': 'rgba(154, 78, 5, 0.34)',
      '--warning-fg': '#ffffff',
      '--info': '#0d6861',
      '--scrollbar-thumb': 'rgba(76, 84, 104, 0.25)',
      '--scrollbar-thumb-hover': 'rgba(15, 118, 110, 0.48)',
      '--chart-grid': 'rgba(30, 36, 51, 0.09)',
      '--chart-axis': '#4c5468',
      '--chart-cursor': 'rgba(30, 36, 51, 0.055)',
    },
  },
]

const THEME_MAP = new Map<ThemeId, ThemeDefinition>(THEMES.map((t) => [t.id, t]))

export function isValidThemeId(val: unknown): val is ThemeId {
  return typeof val === 'string' && THEME_MAP.has(val as ThemeId)
}

export function getTheme(id: ThemeId): ThemeDefinition {
  return THEME_MAP.get(id) ?? THEMES[0]
}

export function readStoredThemeId(): ThemeId {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (isValidThemeId(raw)) return raw
  } catch {
    // Ignore storage access errors in restricted contexts
  }
  return DEFAULT_THEME_ID
}

export function writeStoredThemeId(id: ThemeId): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, id)
  } catch {
    // Ignore storage access errors
  }
}

let lastAppliedThemeId: ThemeId | null = null

export function applyTheme(id: ThemeId, opts?: { persistLocal?: boolean }): ThemeDefinition {
  const theme = getTheme(id)
  if (typeof document !== 'undefined') {
    const root = document.documentElement
    if (lastAppliedThemeId === theme.id && root.dataset.theme === theme.id) {
      if (opts?.persistLocal) {
        writeStoredThemeId(theme.id)
      }
      return theme
    }

    root.dataset.theme = theme.id
    root.style.colorScheme = theme.mode
    root.classList.toggle('dark', theme.mode === 'dark')
    root.classList.toggle('light', theme.mode === 'light')
    for (const [k, v] of Object.entries(theme.tokens)) {
      root.style.setProperty(k, v)
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]')
    if (metaTheme) {
      metaTheme.setAttribute('content', theme.metaThemeColor)
    }
    lastAppliedThemeId = theme.id
  }
  if (opts?.persistLocal) {
    writeStoredThemeId(theme.id)
  }
  return theme
}
