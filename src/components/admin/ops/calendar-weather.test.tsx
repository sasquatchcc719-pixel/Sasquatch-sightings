import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import CalendarWeather from './calendar-weather'
let client: QueryClient
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-04T19:00:00Z'))
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
})
afterEach(() => {
  cleanup()
  client?.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
function show(date = '2026-12-05') {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <CalendarWeather date={date} />
    </QueryClientProvider>,
  )
}
it('shows hourly snow on the day icon and in the opened hourly forecast', async () => {
  const fetch = vi.fn(async (url: string) =>
    Response.json(
      url.includes('?date=')
        ? {
            location: 'Palmer Lake',
            updatedAt: '2026-12-04T18:00Z',
            hours: [
              {
                at: '2026-12-05T09:00:00-07:00',
                temperatureF: 25,
                summary: 'Chance Snow',
                snow: true,
                precipPercent: 60,
                wind: '10 mph N',
              },
              {
                at: '2026-12-05T10:00:00-07:00',
                temperatureF: 33,
                summary: 'Rain Showers',
                snow: false,
                precipPercent: 30,
                wind: '',
              },
            ],
          }
        : {
            location: 'Palmer Lake',
            updatedAt: '2026-12-04T18:00Z',
            days: [
              {
                date: '2026-12-05',
                summary: 'Mostly Sunny',
                snow: false,
                ice: false,
                hourlyPrecipitation: 'snow',
                highF: 30,
                lowF: 18,
                precipPercent: 60,
              },
            ],
          },
    ),
  )
  vi.stubGlobal('fetch', fetch)
  show()
  expect(await screen.findByText('Snow')).toBeVisible()
  expect(
    screen
      .getByRole('button', { name: /Weather for Saturday, Dec 5/ })
      .querySelector('[data-precipitation="snow"]'),
  ).toBeInTheDocument()
  expect(fetch).toHaveBeenCalledTimes(1)
  fireEvent.click(
    screen.getByRole('button', { name: /Weather for Saturday, Dec 5/ }),
  )
  expect(
    await screen.findByRole('dialog', { name: /Hourly weather/ }),
  ).toBeVisible()
  expect(await screen.findByText('25°F')).toBeVisible()
  expect(
    screen
      .getByText('Chance Snow')
      .querySelector('[data-precipitation="snow"]'),
  ).toBeInTheDocument()
  expect(
    screen
      .getByText('Rain Showers')
      .querySelector('[data-precipitation="rain"]'),
  ).toBeInTheDocument()
  expect(screen.getByText(/60% precip/)).toBeVisible()
  expect(screen.getByText(/10 mph N/)).toBeVisible()
  expect(fetch).toHaveBeenCalledWith(
    '/api/admin/ops/calendar-weather?date=2026-12-05',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Close hourly weather' }))
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
  )
})
it.each([
  { summary: 'Rain Showers', ice: false, motion: 'rain' },
  { summary: 'Mostly Sunny', ice: false, motion: null },
  { summary: 'Freezing Rain', ice: true, motion: null },
])(
  'uses the appropriate motion for $summary',
  async ({ summary, ice, motion }) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          location: 'Palmer Lake',
          updatedAt: '2026-12-04T18:00Z',
          days: [
            {
              date: '2026-12-05',
              summary,
              snow: false,
              ice,
              highF: 30,
              lowF: 18,
              precipPercent: 60,
            },
          ],
        }),
      ),
    )
    show()

    await screen.findByText('30°')
    const weather = screen.getByRole('button', {
      name: /Weather for Saturday, Dec 5/,
    })
    expect(
      weather
        .querySelector('[data-precipitation]')
        ?.getAttribute('data-precipitation') ?? null,
    ).toBe(motion)
  },
)

it('does not invent a forecast for dates outside the forecast range', () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  show('2027-01-01')
  expect(screen.getByText('Forecast later')).toBeVisible()
  expect(fetch).not.toHaveBeenCalled()
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
})
