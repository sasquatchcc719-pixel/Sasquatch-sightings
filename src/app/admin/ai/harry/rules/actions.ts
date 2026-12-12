'use server'

import { revalidatePath } from 'next/cache'
import { getUserWithRole } from '@/lib/auth'
import { harryRulesPath, parseHarryRulesImport } from '@/lib/harry/rules'
import { saveHarryRuleLibrary } from '@/lib/harry/rules-store'
import { createAdminClient } from '@/supabase/server'

export async function importHarryRules(
  _previous: { message: string; error?: boolean },
  form: FormData,
) {
  const { user, role } = await getUserWithRole()
  if (!user || role !== 'owner')
    return { message: 'Owner access is required.', error: true }

  let rules
  try {
    rules = parseHarryRulesImport(String(form.get('rules') ?? ''))
    if (!rules.length)
      return { message: 'Paste at least one rule.', error: true }
  } catch {
    return {
      message:
        'Paste the complete rule list, one rule per line, or a valid JSON list.',
      error: true,
    }
  }

  try {
    const saved = await saveHarryRuleLibrary(
      createAdminClient(),
      user.id,
      new Date().toISOString(),
      rules,
    )
    if (!saved)
      return {
        message: 'A newer rule list has already been saved.',
        error: true,
      }
    revalidatePath(harryRulesPath)
    return {
      message: `${rules.length} ${rules.length === 1 ? 'rule' : 'rules'} imported.`,
    }
  } catch {
    return {
      message: 'Sightings couldn’t save the rule list. Try again.',
      error: true,
    }
  }
}
