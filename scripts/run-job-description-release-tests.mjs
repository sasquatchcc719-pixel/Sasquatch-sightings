import { accessSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const tests = [
  'src/lib/job-description.test.ts',
  'src/lib/job-field-note.test.ts',
  'src/components/admin/job-field-notes.test.tsx',
  'src/app/api/admin/job-field-notes/transcribe/route.test.ts',
  'src/app/api/admin/ops/invoices/[id]/publish/route.test.ts',
  'src/lib/seo/briefing.test.ts',
  'src/app/api/admin/marketing/seo/briefing/route.test.ts',
]
for (const path of tests) accessSync(path)
const env = { CI: '1', NODE_ENV: 'test', TZ: 'America/Denver' }
for (const key of ['PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'SystemRoot']) {
  if (process.env[key]) env[key] = process.env[key]
}
execFileSync(process.execPath, ['--test', 'scripts/public-job-date.test.mjs', 'scripts/public-job-image.test.mjs', 'scripts/invoice-job-evidence.test.mjs', 'scripts/local-reporting.test.mjs'], { env, stdio: 'inherit' })
execFileSync(
  process.execPath,
  ['node_modules/vitest/vitest.mjs', 'run', '--maxWorkers=2', '--minWorkers=1', ...tests],
  { env, stdio: 'inherit' },
)
