export function isRestorationDiscountAmount(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value < 10_000_000_000 &&
    Number(value.toFixed(2)) === value
  )
}

export function restorationDiscounts(
  subtotal: number,
  deductibleCredit: number,
  discountAmount: number,
) {
  const grossCents = Math.max(0, Math.round(subtotal * 100))
  const deductibleCents = Math.min(
    grossCents,
    Math.max(0, Math.round(deductibleCredit * 100)),
  )
  const discountCents = Math.min(
    grossCents - deductibleCents,
    Math.max(0, Math.round(discountAmount * 100)),
  )
  return {
    deductible: deductibleCents / 100,
    manual: discountCents / 100,
    total: (deductibleCents + discountCents) / 100,
    netCents: grossCents - deductibleCents - discountCents,
  }
}

export function invoiceRestorationDiscounts(
  invoice: {
    discount_amount: number | null
    discount_metadata?: { restoration?: { deductible?: number } } | null
  },
  legacyDeductibleCredit: number | null,
) {
  const discount = Math.max(0, Number(invoice.discount_amount ?? 0))
  const deductible = Math.min(
    discount,
    Math.max(
      0,
      Number(
        invoice.discount_metadata?.restoration?.deductible ??
          legacyDeductibleCredit ??
          0,
      ),
    ),
  )
  return { deductible, manual: Math.round((discount - deductible) * 100) / 100 }
}
