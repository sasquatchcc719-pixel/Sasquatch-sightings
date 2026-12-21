import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { statement, offset, type Statement } from '../src/lib/accounting/review'
import { connection, statements } from '../src/lib/accounting/books'

// A prior December may be re-parsed without the previous year's CSV.
// Keep the existing enriched labels if the original PDF and all amounts agree.
function evidence(s: Statement) {
  return JSON.stringify({
    ...s,
    lines: s.lines.map(({ date, cents, page }) => ({ date, cents, page })),
  })
}
async function main() {
  const docs = z
    .array(statement)
    .min(1)
    .max(50)
    .parse(JSON.parse(readFileSync(process.argv[2], 'utf8')))
  const ctx = await connection()
  const fresh: Statement[] = []
  for (const acct of new Set(docs.map((s) => s.account))) {
    const existing = await statements(
      ctx.db,
      ctx.company,
      acct,
      '2020-01-01',
      '2099-12-31',
    )
    const cycles = [...existing]
    for (const doc of docs.filter((s) => s.account === acct)) {
      const saved = cycles.find((d) => d.ends === doc.ends)
      if (saved) {
        if (
          saved.source_hash !== doc.source_hash ||
          evidence(saved) !== evidence(doc)
        )
          throw new Error('Changed evidence for ' + acct + ' ' + doc.ends)
        continue
      }
      cycles.push(doc)
      fresh.push(doc)
    }
    cycles.sort((a, b) => a.ends.localeCompare(b.ends))
    for (const [i, cycle] of cycles.entries()) {
      if (i === 0) continue
      const prev = cycles[i - 1]
      if (
        offset(prev.ends, 1) !== cycle.starts ||
        prev.closing_cents !== cycle.opening_cents
      )
        throw new Error(
          'Period gap, overlap or balance mismatch for ' +
            acct +
            ' ' +
            cycle.ends,
        )
    }
  }
  if (fresh.length && process.argv[3] === '--apply') {
    const { error, data } = await ctx.db
      .from('accounting_statements')
      .insert(fresh.map((s) => ({ ...s, company: ctx.company })))
      .select('source_hash')
    if (
      error ||
      !data ||
      fresh.some((s) => !data.some((e) => e.source_hash === s.source_hash))
    )
      throw new Error('Import needs verification')
  }
  console.log({
    validated: docs.length,
    alreadyPresent: docs.length - fresh.length,
    newStatements: fresh.length,
    apply: process.argv[3] === '--apply',
  })
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
