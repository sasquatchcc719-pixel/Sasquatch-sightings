import { expect, it } from 'vitest'
import { fuelReview } from './fuel-review'

const fuel = {
  Id: '1',
  TxnDate: '2026-07-09',
  TotalAmt: 63.89,
  AccountRef: { value: '1150040000' },
  Line: [{ AccountBasedExpenseLineDetail: { AccountRef: { value: '123' } } }],
}
const photo = {
  created_at: '2026-07-10T15:00:00Z',
  amount: 63.89,
  category: 'gas',
  note: null,
}
const check = (p = [fuel], r = [photo], ids: string[] = []) =>
  fuelReview(p, r, new Set(ids))
it('distinguishes a sent photo from a linked image', () => {
  expect(check()[0].issue).toMatch(/attach/i)
  expect(check([fuel], [], [])[0].issue).toMatch(/no matching/i)
  expect(check([fuel], [photo], ['1'])).toEqual([])
})
it('flags multiple books entries, even when one has the photo', () => {
  const second = { ...fuel, Id: '2', AccountRef: { value: '136' } }
  expect(
    check([fuel, second], [photo], ['2'])
      .map((x) => x.issue)
      .join(' '),
  ).toMatch(/multiple/i)
  expect(check([fuel], [photo, photo])[0].issue).toMatch(/multiple/i)
})
it('keeps the legacy credit account separate and flags unposted photos', () => {
  expect(
    check([{ ...fuel, AccountRef: { value: '153' } }], [photo], ['1'])[0].issue,
  ).toMatch(/legacy/i)
  expect(check([])[0].issue).toMatch(/check total, date or category/i)
  expect(check([fuel], [{ ...photo, amount: 63.98 }])).toHaveLength(2)
})
it('does not match a debit receipt to a credit purchase or count refunds', () => {
  expect(
    fuelReview(
      [fuel],
      [{ ...photo, note: 'Paid by business debit card' }],
      new Set(['1']),
    )[0].issue,
  ).toMatch(/payment/i)
  expect(fuelReview([{ ...fuel, Credit: true }], [], new Set())).toEqual([])
})
it('keeps the two card queues distinct and accepts earlier receipt labels', () => {
  const debit = { ...fuel, AccountRef: { value: '136' } }
  expect(check([debit], [])[0].source).toContain('8641')
  expect(check([fuel], [])[0].source).toContain('7658')
  expect(
    fuelReview(
      [debit],
      [{ ...photo, note: 'Paid by business credit card 7658 · Van' }],
      new Set(['1']),
    )[0].issue,
  ).toMatch(/payment/)
  for (const note of [
    'Paid by business debit card',
    'Paid by business debit card 8641',
  ]) {
    expect(fuelReview([debit], [{ ...photo, note }], new Set(['1']))).toEqual(
      [],
    )
  }
})
