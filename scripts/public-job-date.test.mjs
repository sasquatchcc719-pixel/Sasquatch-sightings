import { test } from 'node:test'
import assert from 'node:assert/strict'
import { publicJobDate, publicJobLastModified } from '../src/lib/public-job-date.mjs'

test('linked completion wins over later publication', () => {
  assert.deepEqual(publicJobDate({ appointment: { completed_at: '2026-05-20T23:00:00Z' } }, '2026-05-23T15:00:00Z'), { label: 'Completed', date: 'May 20, 2026' })
})

test('nested array-shaped joins and Mountain midnight are handled', () => {
  assert.deepEqual(publicJobDate([{ appointment: [{ completed_at: '2026-12-01T02:00:00Z' }] }], null), { label: 'Completed', date: 'November 30, 2026' })
})

test('unlinked and incomplete appointments never claim completion', () => {
  for (const invoice of [null, [], {}, { appointment: null }, { appointment: { completed_at: 'invalid' } }]) {
    assert.deepEqual(publicJobDate(invoice, '2026-11-18T19:00:00Z'), { label: 'Published', date: 'November 18, 2026' })
  }
})

test('invalid or missing publication dates do not fabricate a date', () => {
  for (const value of [null, '', 'invalid']) {
    assert.deepEqual(publicJobDate(null, value), { label: 'Published', date: null })
  }
})

test('sitemap reports actual public edits instead of original publication dates', () => {
  assert.equal(publicJobLastModified('2026-05-23T15:00:00Z', '2026-12-01T21:56:10.280Z'), '2026-12-01')
})

test('sitemap keeps publication date for untouched jobs and rejects earlier or invalid edits', () => {
  for (const value of [null, 'invalid', '2026-05-01T00:00:00Z']) {
    assert.equal(publicJobLastModified('2026-05-23T15:00:00Z', value), '2026-05-23')
  }
  assert.equal(publicJobLastModified(null, null), undefined)
})
