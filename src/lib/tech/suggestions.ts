export const mitigationDemoPath = '/tech/mitigation-demo'
export const techSuggestionsInboxPath = '/admin/tech-suggestions'

export const techSuggestionSettings = {
  compact_navigation: {
    label: 'Tech Portal navigation',
    enabled: 'Compact tabs',
    disabled: 'Standard tabs',
    defaultValue: false,
  },
  demo_unit_prices: {
    label: 'Demo invoice unit prices',
    enabled: 'Show unit prices',
    disabled: 'Hide unit prices',
    defaultValue: true,
  },
} as const

export type TechSuggestionSetting = keyof typeof techSuggestionSettings
export type TechSuggestionSettings = Record<TechSuggestionSetting, boolean>

export const techSuggestionSettingKeys = Object.keys(
  techSuggestionSettings,
) as TechSuggestionSetting[]

export const defaultTechSuggestionSettings: TechSuggestionSettings = {
  compact_navigation: techSuggestionSettings.compact_navigation.defaultValue,
  demo_unit_prices: techSuggestionSettings.demo_unit_prices.defaultValue,
}

export type TechSuggestion = {
  id: string
  screen: string
  message: string
  setting: TechSuggestionSetting | null
  proposed_value: boolean | null
  status: 'pending' | 'applied' | 'approved' | 'implemented' | 'dismissed'
  created_at: string
  reviewed_at: string | null
  telegram_sent_at: string | null
  codex_state: 'queued' | 'running' | 'ready' | 'blocked' | 'failed' | null
  codex_summary: string | null
  codex_base: string | null
}
