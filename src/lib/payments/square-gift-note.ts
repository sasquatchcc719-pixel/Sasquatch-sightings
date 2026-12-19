export function squareGiftCardInvoiceNote(invoiceNumber: number): string {
  return `Sightings Gift Card Invoice #${invoiceNumber}`
}

export function invoiceNumberFromSquareGiftNote(note: unknown): number | null {
  if (typeof note !== 'string') return null
  const match = note.trim().match(/^Sightings Gift Card Invoice #(\d+)$/i)
  const number = Number(match?.[1])
  return Number.isSafeInteger(number) && number > 0 ? number : null
}
