import { afterEach, expect, it, vi } from 'vitest'
import {
  calendarForecast,
  calendarHourly,
  loadCalendarWeather,
  weatherDate,
  type WeatherPeriod,
} from './calendar-weather'
const period = (more: Partial<WeatherPeriod> = {}): WeatherPeriod => ({
  startTime: '2026-12-05T06:00:00-07:00',
  temperature: 30,
  temperatureUnit: 'F',
  isDaytime: true,
  shortForecast: 'Mostly Sunny',
  ...more,
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
it('flags snow in the same date’s night period and keeps missing precip chance unknown', () => {
  const days = calendarForecast([
    period(),
    period({
      startTime: '2026-12-05T18:00:00-07:00',
      temperature: 18,
      isDaytime: false,
      shortForecast: 'Chance Snow',
      probabilityOfPrecipitation: { value: 50 },
    }),
  ])
  expect(days).toEqual([
    {
      date: '2026-12-05',
      highF: 30,
      lowF: 18,
      summary: 'Chance Snow',
      snow: true,
      ice: false,
      precipPercent: 50,
    },
  ])
  expect(calendarForecast([period()])[0]).toMatchObject({
    snow: false,
    precipPercent: null,
  })
})
it('adds early-hour snow to a sunny day without changing its daily summary', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-12T23:00:00-07:00'))
  const saturday = period({
    startTime: '2026-12-12T07:00:00-07:00',
  })
  const sunday = period({
    startTime: '2026-12-13T07:00:00-07:00',
    temperature: 26,
  })
  const monday = period({
    startTime: '2026-12-14T07:00:00-07:00',
  })
  const days = calendarForecast(
    [saturday, sunday, monday],
    [
      period({
        startTime: '2026-12-13T05:00:00Z',
        shortForecast: 'Snow',
      }),
      period({
        startTime: '2026-12-13T07:00:00Z',
        shortForecast: 'Slight Chance Snow Showers',
      }),
      period({
        startTime: '2026-12-13T12:00:00Z',
        shortForecast: 'Partly Sunny',
      }),
      period({
        startTime: '2026-12-14T08:00:00Z',
        shortForecast: 'Rain Showers',
      }),
    ],
  )

  expect(days[0]).not.toHaveProperty('hourlyPrecipitation')
  expect(days[1]).toMatchObject({
    date: '2026-12-13',
    summary: 'Mostly Sunny',
    highF: 26,
    hourlyPrecipitation: 'snow',
  })
  expect(days[2]).toMatchObject({
    date: '2026-12-14',
    hourlyPrecipitation: 'rain',
  })
})
it('groups hourly periods by Mountain Time, including UTC midnight, without inferring snow from cold air', () => {
  expect(weatherDate('2026-12-05T02:00:00Z')).toBe('2026-12-04')
  const hours = calendarHourly(
    [
      period({
        startTime: '2026-12-05T02:00:00Z',
        shortForecast: 'Clear',
        temperature: -5,
      }),
      period({ startTime: '2026-12-05T08:00:00Z' }),
    ],
    '2026-12-04',
  )
  expect(hours).toHaveLength(1)
  expect(hours[0]).toMatchObject({ temperatureF: -5, snow: false })
})
it('highlights icy mixes and converts Celsius without inventing missing daytime highs', () => {
  expect(
    calendarForecast([
      period({
        isDaytime: false,
        temperature: 0,
        temperatureUnit: 'C',
        shortForecast: 'Freezing Rain',
      }),
    ])[0],
  ).toMatchObject({ highF: null, lowF: 32, snow: false, ice: true })
})
it('follows only the official forecast endpoint and rejects stale forecasts', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-04T19:00:00Z'))
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        properties: {
          forecast: 'https://api.weather.gov/gridpoints/PUB/1,2/forecast',
        },
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        properties: { updateTime: '2026-12-04T18:00:00Z', periods: [period()] },
      }),
    )
  vi.stubGlobal('fetch', fetch)
  expect((await loadCalendarWeather()).periods).toHaveLength(1)
  expect(fetch).toHaveBeenLastCalledWith(
    'https://api.weather.gov/gridpoints/PUB/1,2/forecast?units=us',
    expect.anything(),
  )
  fetch.mockResolvedValueOnce(
    Response.json({ properties: { forecast: 'https://evil.test/forecast' } }),
  )
  await expect(loadCalendarWeather()).rejects.toThrow(
    'Unexpected forecast source',
  )
  fetch
    .mockResolvedValueOnce(
      Response.json({
        properties: {
          forecast: 'https://api.weather.gov/gridpoints/PUB/1,2/forecast',
        },
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        properties: { updateTime: '2026-12-02T18:00:00Z', periods: [] },
      }),
    )
  await expect(loadCalendarWeather()).rejects.toThrow('stale')
})
