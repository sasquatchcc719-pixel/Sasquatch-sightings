import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ guard: vi.fn(), load: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireAnyRole: mocks.guard }))
vi.mock('@/lib/ops/calendar-weather', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadCalendarWeather: mocks.load,
}))
import { GET } from './route'
beforeEach(() => {
  vi.resetAllMocks()
  mocks.guard.mockResolvedValue({})
  mocks.load.mockResolvedValue({ updatedAt: '2026-12-04T18:00Z', periods: [] })
})
it('requires staff scheduling access before fetching weather', async () => {
  mocks.guard.mockRejectedValue(Error('no'))
  expect(
    (
      await GET(
        new NextRequest('https://example.test/api/admin/ops/calendar-weather'),
      )
    ).status,
  ).toBe(401)
  expect(mocks.load).not.toHaveBeenCalled()
})
it('validates dates and fetches only the hourly source for a selected date', async () => {
  expect(
    (
      await GET(
        new NextRequest(
          'https://example.test/api/admin/ops/calendar-weather?date=2026-02-30',
        ),
      )
    ).status,
  ).toBe(400)
  const response = await GET(
    new NextRequest(
      'https://example.test/api/admin/ops/calendar-weather?date=2026-12-05',
    ),
  )
  expect(await response.json()).toMatchObject({
    date: '2026-12-05',
    hours: [],
    location: 'Palmer Lake',
  })
  expect(mocks.load).toHaveBeenCalledTimes(1)
  expect(mocks.load).toHaveBeenCalledWith(true)
})

it('returns the daily forecast if the supplemental hourly source is unavailable', async () => {
  mocks.load.mockImplementation((hourly) =>
    hourly
      ? Promise.reject(Error('hourly forecast unavailable'))
      : Promise.resolve({
          updatedAt: '2026-12-04T18:00Z',
          periods: [
            {
              startTime: '2026-12-05T07:00:00-07:00',
              shortForecast: 'Mostly Sunny',
              temperature: 30,
              isDaytime: true,
            },
          ],
        }),
  )
  const response = await GET(
    new NextRequest('https://example.test/api/admin/ops/calendar-weather'),
  )
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({
    days: [{ date: '2026-12-05', summary: 'Mostly Sunny', highF: 30 }],
  })
  expect(mocks.load).toHaveBeenCalledWith(false)
  expect(mocks.load).toHaveBeenCalledWith(true)
})
