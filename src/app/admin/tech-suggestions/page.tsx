import Link from 'next/link'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { createAdminClient } from '@/supabase/server'
import { DAVID_CANVASS_USER_ID } from '@/lib/gps/canvassAutoStop'
import { getTechSuggestionAccess } from '@/lib/tech/suggestions-server'
import {
  mitigationDemoPath,
  techSuggestionSettings,
  techSuggestionsInboxPath,
  type TechSuggestion,
} from '@/lib/tech/suggestions'
import { TechSuggestionReview } from './review-form'
import { CodexProgressRefresh } from './codex-progress-refresh'

const statuses: Record<TechSuggestion['status'], string> = {
  pending: 'Needs review',
  applied: 'Setting applied',
  approved: 'Approved for implementation',
  implemented: 'Implemented',
  dismissed: 'Dismissed',
}
const codexStatuses: Record<
  NonNullable<TechSuggestion['codex_state']>,
  string
> = {
  queued: 'Waiting for Codex',
  running: 'Codex is working',
  ready: 'Patch ready for review',
  blocked: 'Codex needs input',
  failed: 'Codex run failed',
}

const date = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'America/Denver',
})
const pageSize = 25
const suggestionColumns =
  'id, screen, message, setting, proposed_value, status, created_at, reviewed_at, telegram_sent_at, codex_state, codex_summary, codex_base'

export const metadata = { title: 'Tech Suggestions | Sasquatch Sightings' }

export default async function TechSuggestionsPage({
  searchParams,
}: {
  searchParams: Promise<{ suggestion?: string; page?: string }>
}) {
  const { canReview } = await getTechSuggestionAccess()
  if (!canReview) notFound()

  const params = await searchParams
  const target = z.uuid().safeParse(params.suggestion)
  const resultPage = z.coerce
    .number()
    .int()
    .min(1)
    .max(10000)
    .safeParse(params.page ?? 1)
  const page = resultPage.success ? resultPage.data : 1
  const offset = (page - 1) * pageSize

  const db = createAdminClient()
  const query = db
    .from('tech_suggestions')
    .select(suggestionColumns)
    .eq('submitter_user_id', DAVID_CANVASS_USER_ID)
  const { data, error } = await (target.success
    ? query.eq('id', target.data)
    : query
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(offset, offset + pageSize))
  const rows = ((data ?? []) as TechSuggestion[]).slice(0, pageSize)
  const activeWork = rows.some(
    ({ codex_state }) => codex_state === 'queued' || codex_state === 'running',
  )

  return (
    <section className="mx-auto max-w-3xl space-y-5 rounded-2xl border border-white/10 bg-slate-950/85 p-4 text-slate-100 sm:p-6">
      {activeWork && <CodexProgressRefresh />}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Tech suggestions</h1>
          <p className="mt-1 text-sm text-slate-300">
            Feedback from David Gonzalez
          </p>
        </div>
        <Link
          href={mitigationDemoPath}
          className="rounded-lg border border-white/20 px-3 py-2 text-sm underline-offset-4 hover:underline"
        >
          Open mitigation demo
        </Link>
      </div>
      {target.success && (
        <Link
          href={techSuggestionsInboxPath}
          className="text-sm underline underline-offset-4"
        >
          All suggestions
        </Link>
      )}
      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-400/40 p-4 text-sm"
        >
          Could not load suggestions. Refresh to try again.
        </p>
      ) : (
        <>
          {rows.length === 0 && (
            <p className="rounded-lg border border-white/10 p-4 text-sm text-slate-300">
              {target.success
                ? 'This suggestion could not be found.'
                : 'No suggestions here yet.'}
            </p>
          )}
          {rows.map((suggestion) => {
            const setting =
              suggestion.setting && techSuggestionSettings[suggestion.setting]
            return (
              <article
                key={suggestion.id}
                className="space-y-2 rounded-xl border border-white/10 bg-slate-900 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-semibold">
                    {setting ? setting.label : 'Software feedback'}
                  </h2>
                  <p className="text-sm font-medium">
                    {suggestion.status === 'approved' && suggestion.codex_state
                      ? codexStatuses[suggestion.codex_state]
                      : statuses[suggestion.status]}
                  </p>
                </div>
                {setting && (
                  <p className="text-sm">
                    Proposed setting&nbsp;·&nbsp;
                    {suggestion.proposed_value
                      ? setting.enabled
                      : setting.disabled}
                  </p>
                )}
                <p className="text-xs break-all text-slate-300">
                  {date.format(new Date(suggestion.created_at))} ·{' '}
                  {suggestion.screen}
                </p>
                <p className="text-sm break-words whitespace-pre-wrap">
                  {suggestion.message}
                </p>
                {suggestion.codex_state === 'queued' && (
                  <p className="text-sm text-slate-300">
                    The signed-in Mac picks this up automatically while it is
                    awake.
                  </p>
                )}
                {suggestion.codex_summary && (
                  <p className="text-sm break-words whitespace-pre-wrap">
                    {suggestion.codex_summary}
                  </p>
                )}
                {suggestion.codex_state === 'ready' && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <a
                      href={`/api/admin/tech-suggestions/${suggestion.id}/patch`}
                      className="font-medium underline underline-offset-4"
                    >
                      Download private patch
                    </a>
                    <span className="text-slate-300">
                      Base commit {suggestion.codex_base?.slice(0, 8)}
                    </span>
                  </div>
                )}
                {!suggestion.telegram_sent_at && (
                  <p className="text-xs text-slate-300">
                    Telegram delivery is unconfirmed.
                  </p>
                )}
                <TechSuggestionReview suggestion={suggestion} />
              </article>
            )
          })}
          {!target.success && (page > 1 || (data?.length ?? 0) > pageSize) && (
            <nav aria-label="Suggestion pages" className="flex gap-4 text-sm">
              {page > 1 && (
                <Link className="underline" href={`?page=${page - 1}`}>
                  Newer
                </Link>
              )}
              {(data?.length ?? 0) > pageSize && (
                <Link className="underline" href={`?page=${page + 1}`}>
                  Older
                </Link>
              )}
            </nav>
          )}
        </>
      )}
    </section>
  )
}
