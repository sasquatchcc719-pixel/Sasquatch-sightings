const nonWork = /^(?:gratuity|tip(?:s)?\b|discount\b|custom amount\b|card fee\b|(?:credit card|payment|processing|service|travel|fuel) fee\b|mileage\b|travel\b|tax\b|sales tax\b|minimum charge\b|minimum service charge\b|surcharge\b|emergency service call\b)/i

/**
 * Use saved, non-excluded invoice quantities and catalog names only. Never
 * copy prices, customer-specific line descriptions, or unsaved form edits.
 * @param {{service_catalog_item_id?: string | null, quantity: number | string, excluded_at?: string | null}[]} lines
 * @param {{id: string, name: string, category?: string | null, pricing_unit?: string | null}[]} catalog
 */
export function invoiceJobEvidence(lines, catalog) {
  const work = []
  for (const line of lines) {
    if (line.excluded_at || !line.service_catalog_item_id) continue
    const service = catalog.find((item) => item.id === line.service_catalog_item_id)
    const quantity = Number(line.quantity)
    const name = service?.name.trim()
    if (!name || nonWork.test(name) || !Number.isFinite(quantity) || quantity <= 0) continue
    const unit = service.pricing_unit?.trim()
    work.push({
      category: service.category?.trim(),
      detail: `${name}: recorded invoice quantity ${quantity}${unit ? ` (catalog billing unit: ${unit})` : ''}`,
    })
  }
  return {
    serviceType: work[0]?.category || 'Professional cleaning',
    rooms: work.map((item) => item.detail).join('; '),
  }
}
