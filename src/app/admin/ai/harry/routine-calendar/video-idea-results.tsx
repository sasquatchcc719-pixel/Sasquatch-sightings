import { ArrowUpRight } from 'lucide-react'
import type { HarryVideoIdeaReport } from '@/lib/harry/video-idea-report'
import styles from './calendar.module.css'

const dayFormat = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})

export function VideoIdeaResults({
  day,
  report,
  loading,
  loadFailed,
}: {
  day: string
  report?: HarryVideoIdeaReport
  loading: boolean
  loadFailed: boolean
}) {
  return (
    <section className={styles.ideaResults}>
      <h3>Ideas for {dayFormat.format(new Date(`${day}T12:00:00Z`))}</h3>
      {loading ? (
        <p>Loading Harry’s shortlist…</p>
      ) : loadFailed ? (
        <p>The shortlist is temporarily unavailable.</p>
      ) : report ? (
        <>
          {report.ideas.length ? (
            <ol className={styles.ideaList}>
              {report.ideas.map(({ hook, visual, why, sources }, index) => (
                <li key={index}>
                  <h4>{hook}</h4>
                  <p>{visual}</p>
                  <p>{why}</p>
                  <ul
                    className={styles.ideaSources}
                    aria-label={`Sources for ${hook}`}
                  >
                    {sources.map(({ url, title }, sourceIndex) => (
                      <li key={sourceIndex}>
                        <a href={url} target="_blank" rel="noreferrer">
                          {title} <ArrowUpRight size={13} aria-hidden="true" />
                        </a>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          ) : (
            <p>Harry saved a report with no shortlisted ideas.</p>
          )}
          {report.coverageNote && (
            <p className={styles.searchNote}>{report.coverageNote}</p>
          )}
        </>
      ) : (
        <p>No shortlist has synced for this day yet.</p>
      )}
    </section>
  )
}
