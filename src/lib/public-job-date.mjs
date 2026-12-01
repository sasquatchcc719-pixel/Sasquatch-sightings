/** @param {unknown} relation */
function firstRecord(relation) {
  const value = Array.isArray(relation) ? relation[0] : relation
  return value && typeof value === 'object'
    ? /** @type {Record<string, unknown>} */ (value)
    : null
}

/** @param {unknown} value */
function formatDate(value) {
  if (typeof value !== 'string' || !value) return null
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return null
  return date.toLocaleDateString('en-US', {
    timeZone: 'America/Denver',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

/**
 * Completion is established only by a linked invoice's appointment.
 * A publication date is never evidence of a completion date.
 * @param {unknown} invoice
 * @param {unknown} publishedAt
 */
export function publicJobDate(invoice, publishedAt) {
  const appointment = firstRecord(firstRecord(invoice)?.appointment)
  const completed = formatDate(appointment?.completed_at)
  if (completed) return { label: 'Completed', date: completed }
  return { label: 'Published', date: formatDate(publishedAt) }
}

/**
 * The latest verified public modification, at sitemap day precision.
 * @param {unknown} publishedAt
 * @param {unknown} contentUpdatedAt
 */
export function publicJobLastModified(publishedAt, contentUpdatedAt) {
  const timestamps = [publishedAt, contentUpdatedAt]
    .map((value) => typeof value === 'string' ? Date.parse(value) : NaN)
    .filter(Number.isFinite)
  return timestamps.length
    ? new Date(Math.max(...timestamps)).toISOString().slice(0, 10)
    : undefined
}
