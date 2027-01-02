import { cache } from 'react'
import { getUserWithRole } from '@/lib/auth'
import { DAVID_CANVASS_USER_ID } from '@/lib/gps/canvassAutoStop'
import { createAdminClient } from '@/supabase/server'
import {
  defaultTechSuggestionSettings,
  techSuggestionSettingKeys,
} from './suggestions'

export const getTechSuggestionAccess = cache(async () => {
  const { user, role, staff } = await getUserWithRole()
  return {
    user,
    role,
    canSuggest:
      user?.id === DAVID_CANVASS_USER_ID &&
      role === 'tech' &&
      !!staff?.is_active,
    canReview: !!user && role === 'owner' && !!staff?.is_active,
  }
})

export async function readTechSuggestionSettings() {
  const db = createAdminClient()
  const settings = { ...defaultTechSuggestionSettings }
  await Promise.all(
    techSuggestionSettingKeys.map(async (setting) => {
      const { data, error } = await db
        .from('tech_suggestions')
        .select('proposed_value')
        .eq('submitter_user_id', DAVID_CANVASS_USER_ID)
        .eq('setting', setting)
        .eq('status', 'applied')
        .order('reviewed_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (error) throw error
      if (typeof data?.proposed_value === 'boolean') {
        settings[setting] = data.proposed_value
      }
    }),
  )
  return settings
}
