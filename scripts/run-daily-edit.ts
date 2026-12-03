import { setTimeout as sleep } from 'node:timers/promises'
import { createAdminClient } from '../src/supabase/server'
import { claimDailyEdit, runDailyEdit } from '../src/lib/daily-edit/worker'

async function main() {
  if (!process.env.OPENAI_API_KEY)
    throw new Error(
      'The daily-edit worker needs the Sightings AI configuration.',
    )
  const db = createAdminClient()
  const watch = process.argv.includes('--watch')
  let stopped = false
  process.on('SIGINT', () => {
    stopped = true
  })
  process.on('SIGTERM', () => {
    stopped = true
  })
  do {
    const row = await claimDailyEdit(db)
    if (row) await runDailyEdit(db, row)
    else if (watch) await sleep(4_000)
  } while (watch && !stopped)
}

main().catch((error: unknown) => {
  console.error(
    '[daily-edit]',
    error instanceof Error ? error.name : 'Could not start worker',
  )
  process.exitCode = 1
})
