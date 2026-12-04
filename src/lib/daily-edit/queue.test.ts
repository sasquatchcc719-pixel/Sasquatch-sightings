import { beforeEach, describe, expect, it, vi } from 'vitest'
import { startDailyEdit } from './queue'
import type { EditDb } from './store'

const mocks = vi.hoisted(() => ({
  dailyEditInputs: vi.fn(),
  getDailyEdit: vi.fn(),
  insert: vi.fn(),
}))

vi.mock('./store', () => ({
  DAILY_EDITS_TABLE: 'ops_daily_edits',
  dailyEditInputs: mocks.dailyEditInputs,
  dailyEditView: async (_db: unknown, row: unknown) => row,
  getDailyEdit: mocks.getDailyEdit,
}))

const db = { from: () => ({ insert: mocks.insert }) } as unknown as EditDb
const date = '2026-12-03'
const request = () => startDailyEdit(db, date, 'owner')

beforeEach(() => {
  vi.resetAllMocks()
  mocks.getDailyEdit.mockResolvedValue(null)
  mocks.dailyEditInputs.mockResolvedValue([{ sources: [{ kind: 'video' }] }])
  mocks.insert.mockResolvedValue({ error: null })
})

describe('starting a private Daily Edit', () => {
  it('creates a queued revision after finding a cleared clip', async () => {
    const result = await request()
    expect(mocks.dailyEditInputs).toHaveBeenCalledWith(db, date)
    expect(result).toEqual({
      status: 'queued',
      revision: expect.any(String),
      message: null,
    })
    expect(mocks.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        service_date: date,
        requested_by: 'owner',
        revision: result.revision,
        status: 'queued',
        artifact: null,
        approved_at: null,
        sources: [],
      }),
    )
  })

  it('leaves the day alone when cleared captures contain only photos', async () => {
    mocks.dailyEditInputs.mockResolvedValue([{ sources: [{ kind: 'photo' }] }])
    expect(await request()).toMatchObject({
      status: 'no_cleared_clips',
      revision: null,
    })
    expect(mocks.insert).not.toHaveBeenCalled()
  })

  it('returns an existing revision and reuses the winner of a concurrent insert', async () => {
    const existing = { status: 'review', revision: 'existing', message: null }
    mocks.getDailyEdit.mockResolvedValue(existing)
    expect(await request()).toEqual(existing)
    expect(mocks.insert).not.toHaveBeenCalled()

    mocks.getDailyEdit.mockResolvedValueOnce(null)
    mocks.insert.mockResolvedValue({ error: { code: '23505' } })
    expect(await request()).toEqual(existing)
    expect(mocks.insert).toHaveBeenCalledTimes(1)
  })
})
