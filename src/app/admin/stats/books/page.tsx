import Link from 'next/link'
import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import { getUserWithRole } from '@/lib/auth'
import { connection, loadMonth, period } from '@/lib/accounting/books'
import { accounts } from '@/lib/accounting/review'

type Query = Promise<Record<string, string | string[] | undefined>>
const usd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
})
function dollars(n: number | null) {
  return n === null ? '—' : usd.format(n / 100)
}
const labels: Record<string, string> = {
  paired_transfer: 'Both statements agree',
  transfer_review: 'Check transfer',
  same_day: 'Same day',
  date_shift: 'Date differs',
  possible_duplicate_income: 'Possible duplicate income',
  check_sales_review: 'Check posted to Sales',
  ambiguous: 'Review candidates',
  unmatched: 'No match',
  unmapped: 'No register',
}

async function Books({ query }: { query: Query }) {
  const { role, staff } = await getUserWithRole()
  if (role !== 'owner' || !staff?.is_active) notFound()
  const q = await query
  const ctx = await connection()
  const { data, error } = await ctx.db
    .from('accounting_statements')
    .select('account,ends')
    .eq('company', ctx.company)
    .order('ends', { ascending: false })
  if (error || !data?.length)
    return (
      <p role="status">Statement list unavailable. No period was closed.</p>
    )
  const chosen = period.safeParse({
    account: q.account ?? 'checking',
    month:
      q.month ??
      data
        .find((s) => s.account === (q.account ?? 'checking'))
        ?.ends.slice(0, 7),
  })
  if (!chosen.success) notFound()
  const { account, month } = chosen.data
  const months = [...new Set(data.map((s) => s.ends.slice(0, 7)))]
  if (!months.includes(month)) notFound()
  const m = await loadMonth(ctx, chosen.data).catch(() => null)
  const selected = q.view === 'all'
  const base = '/admin/stats/books?account=' + account + '&month=' + month
  return (
    <div className="mx-auto max-w-6xl space-y-5 px-3 py-7 text-sm text-slate-100">
      <Link prefetch={false} href="/admin/stats" className="text-teal-300">
        ← Statistics
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">
            Statement review
          </h1>
          <p className="mt-1 text-slate-300">
            U.S. Bank · QuickBooks Online · USD
          </p>
        </div>
        <form
          className="flex flex-wrap items-end gap-3"
          action="/admin/stats/books"
        >
          <label>
            Account
            <select
              name="account"
              defaultValue={account}
              className="mt-1 block rounded-lg border border-slate-600 bg-slate-900 p-2"
            >
              {Object.entries(accounts).map(([id, a]) => (
                <option key={id} value={id}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Closing month
            <select
              name="month"
              defaultValue={month}
              className="mt-1 block rounded-lg border border-slate-600 bg-slate-900 p-2"
            >
              {months.map((mo) => (
                <option key={mo}>{mo}</option>
              ))}
            </select>
          </label>
          <button className="rounded-lg bg-teal-300 px-4 py-2 font-semibold text-slate-950">
            Review
          </button>
        </form>
      </div>
      {!m ? (
        <p role="alert">
          QuickBooks could not verify this register. Try again before using the
          figures.
        </p>
      ) : !m.stmt ? (
        <p
          role="status"
          className="rounded-xl border border-amber-400/40 bg-amber-900/30 p-5"
        >
          No statement on file for {accounts[account].label} closing in {month}.
          This period is open.
        </p>
      ) : (
        <>
          <section className="rounded-xl border border-slate-700 bg-slate-950/90 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">
                {m.summary.start} through {m.summary.end}
              </h2>
              <span className="rounded-full bg-amber-400/15 px-3 py-1 text-amber-200">
                Open for review
              </span>
            </div>
            <div className="mt-5 grid grid-cols-2 gap-5 tabular-nums md:grid-cols-4">
              {(
                [
                  ['Bank closing', m.summary.statement_closing],
                  ['Books closing', m.summary.book_closing],
                  ['Books minus bank', m.summary.closing_gap],
                  ['Opening difference', m.summary.opening_gap],
                ] as const
              ).map(([label, n]) => (
                <div key={label}>
                  <div className="text-slate-300">{label}</div>
                  <strong className="mt-1 block text-xl">{dollars(n)}</strong>
                </div>
              ))}
            </div>
            <p className="mt-4 text-slate-300">
              {m.summary.proposed} proposed matches across {m.rows.length}{' '}
              statement lines.{' '}
              {m.summary.paired_transfers ? (
                <>
                  {m.summary.paired_transfers} transfers agree across both bank
                  statements.{' '}
                </>
              ) : null}
              {m.exceptions.length} bank lines and {m.outstanding.length} book
              entries need review.{' '}
              {m.summary.continuity === 'agrees'
                ? 'Prior statement balance agrees.'
                : 'Check the prior statement balance.'}
            </p>
            {m.summary.check_sales_reviews ? (
              <p
                role="alert"
                className="mt-3 rounded-lg bg-amber-400/10 p-3 text-amber-200"
              >
                Review mobile checks posted to Sales (
                {m.summary.check_sales_reviews}). Verify the check number and
                invoice before matching. If a payment already exists, adding the
                deposit to Sales counts it twice.
              </p>
            ) : null}
            <p className="mt-1 text-slate-400">
              Suggestions use signed amounts and dates within seven days. Check
              grouped deposits and timing across statement dates.{' '}
              {account === 'card' ? 'Card debt is shown as negative. ' : ''}Cash
              invoice syncing stays off.
            </p>
          </section>
          <section className="rounded-xl border border-slate-700 bg-slate-950/90 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">
                {selected ? 'All statement lines' : 'Bank lines to review'}
              </h2>
              <Link
                prefetch={false}
                className="text-teal-300 underline"
                href={base + (selected ? '' : '&view=all')}
              >
                {selected ? 'Show exceptions' : 'Show all lines'}
              </Link>
            </div>
            {(selected ? m.rows : m.exceptions).map((r) => (
              <div
                key={r.line}
                className="mt-3 grid gap-2 border-t border-slate-800 pt-3 md:grid-cols-[8rem_1fr_8rem_1fr]"
              >
                <span className="text-slate-300">
                  {r.date}
                  <br />#{r.line} · PDF p. {r.page}
                </span>
                <span className="break-words">{r.name}</span>
                <span className="font-semibold tabular-nums">
                  {dollars(r.cents)}
                </span>
                <details>
                  <summary className="cursor-pointer text-teal-200">
                    {labels[r.status]} · {r.candidate_count}
                  </summary>
                  {r.candidates.map((b, i) => (
                    <p key={i} className="mt-2 text-slate-300">
                      {b.date} · {b.kind} #{b.id} · {b.name} · {b.category}
                    </p>
                  ))}
                  {r.candidate_count > r.candidates.length && (
                    <p>First ten shown</p>
                  )}
                </details>
              </div>
            ))}
            {!selected && !m.exceptions.length && (
              <p className="mt-3">
                All statement lines have a candidate. Check the opening and
                closing differences before closing this period.
              </p>
            )}
          </section>
          <section className="rounded-xl border border-slate-700 bg-slate-950/90 p-4">
            <h2 className="text-lg font-semibold">Book entries to review</h2>
            {m.outstanding.map((b, i) => (
              <div
                key={i}
                className="mt-3 grid gap-2 border-t border-slate-800 pt-3 md:grid-cols-[8rem_1fr_8rem_1fr]"
              >
                <span>{b.date}</span>
                <span>
                  {b.kind} #{b.id} · {b.name}
                </span>
                <span className="font-semibold tabular-nums">
                  {dollars(b.cents)}
                </span>
                <span className="text-slate-300">{b.category}</span>
              </div>
            ))}
            {!m.outstanding.length && (
              <p className="mt-3">No unpaired book entries in this period.</p>
            )}
          </section>
        </>
      )}
    </div>
  )
}

export default function Page({ searchParams }: { searchParams: Query }) {
  return (
    <Suspense fallback={<p role="status">Checking statement balances…</p>}>
      <Books query={searchParams} />
    </Suspense>
  )
}
