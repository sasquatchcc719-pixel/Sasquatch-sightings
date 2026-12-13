export type WeatherPeriod = {
  startTime: string
  endTime?: string
  isDaytime?: boolean
  temperature: number
  temperatureUnit?: string
  shortForecast: string
  probabilityOfPrecipitation?: { value: number | null }
  windSpeed?: string
  windDirection?: string
}
const precipitationTypes = ['snow', 'ice', 'rain'] as const
export type CalendarPrecipitation = (typeof precipitationTypes)[number]
export type CalendarDayWeather = {
  date: string
  highF: number | null
  lowF: number | null
  summary: string
  snow: boolean
  ice: boolean
  hourlyPrecipitation?: CalendarPrecipitation
  precipPercent: number | null
}
export type CalendarHourWeather = {
  at: string
  temperatureF: number
  summary: string
  snow: boolean
  precipPercent: number | null
  wind: string
}
export const CALENDAR_WEATHER_LOCATION = 'Palmer Lake'
const mountainDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Denver',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
export function weatherDate(iso: string) {
  return mountainDate.format(new Date(iso))
}
function valid(p: WeatherPeriod) {
  return (
    Number.isFinite(Date.parse(p.startTime)) &&
    Number.isFinite(p.temperature) &&
    typeof p.shortForecast === 'string'
  )
}
function temperature(p: WeatherPeriod) {
  return Math.round(
    p.temperatureUnit === 'C' ? (p.temperature * 9) / 5 + 32 : p.temperature,
  )
}
function precipitation(p: WeatherPeriod) {
  const value = p.probabilityOfPrecipitation?.value
  return typeof value === 'number' && value >= 0 && value <= 100 ? value : null
}
function snow(summary: string) {
  return /snow|flurr|blizzard/i.test(summary)
}
function ice(summary: string) {
  return /sleet|freezing rain|ice pellets|wintry/i.test(summary)
}
export function calendarPrecipitation(
  summary: string,
): CalendarPrecipitation | undefined {
  if (snow(summary)) return 'snow'
  if (ice(summary)) return 'ice'
  if (/rain|shower|thunder|drizzle/i.test(summary)) return 'rain'
}

export function calendarForecast(
  periods: WeatherPeriod[],
  hourlyPeriods: WeatherPeriod[] = [],
): CalendarDayWeather[] {
  const now = Date.now()
  const hourlyByDate = new Map<string, Set<CalendarPrecipitation>>()
  for (const period of hourlyPeriods) {
    if (!valid(period)) continue
    const kind = calendarPrecipitation(period.shortForecast)
    const end = period.endTime
      ? Date.parse(period.endTime)
      : Date.parse(period.startTime) + 60 * 60_000
    if (!kind || end <= now) continue
    const day = weatherDate(period.startTime)
    const kinds = hourlyByDate.get(day) ?? new Set<CalendarPrecipitation>()
    kinds.add(kind)
    hourlyByDate.set(day, kinds)
  }
  const days = new Map<string, WeatherPeriod[]>()
  for (const period of periods) {
    if (!valid(period)) continue
    const key = weatherDate(period.startTime)
    days.set(key, [...(days.get(key) ?? []), period])
  }
  return [...days]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, entries]) => {
      const day = entries.find((p) => p.isDaytime)
      const night = entries.find((p) => !p.isDaytime)
      const snowy = entries.find((p) => snow(p.shortForecast))
      const icy = entries.find((p) => ice(p.shortForecast))
      const summary = (snowy ?? icy ?? day ?? entries[0]).shortForecast
      const dailyPrecipitation = calendarPrecipitation(summary)
      const hourlyKinds = hourlyByDate.get(date)
      const precipitationForDay = precipitationTypes.find(
        (kind) => kind === dailyPrecipitation || hourlyKinds?.has(kind),
      )
      const pops = entries
        .map(precipitation)
        .filter((p): p is number => p !== null)
      return {
        date,
        highF: day ? temperature(day) : null,
        lowF: night ? temperature(night) : null,
        summary,
        snow: !!snowy,
        ice: !!icy,
        ...(precipitationForDay && precipitationForDay !== dailyPrecipitation
          ? { hourlyPrecipitation: precipitationForDay }
          : {}),
        precipPercent: pops.length ? Math.max(...pops) : null,
      }
    })
}
export function calendarHourly(
  periods: WeatherPeriod[],
  date: string,
): CalendarHourWeather[] {
  return periods
    .filter((p) => valid(p) && weatherDate(p.startTime) === date)
    .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime))
    .map((p) => ({
      at: p.startTime,
      temperatureF: temperature(p),
      summary: p.shortForecast,
      snow: snow(p.shortForecast) || ice(p.shortForecast),
      precipPercent: precipitation(p),
      wind: [p.windSpeed, p.windDirection].filter(Boolean).join(' '),
    }))
}

export async function loadCalendarWeather(hourly = false) {
  async function getJson(url: string) {
    const response = await fetch(url, {
      headers: {
        'User-Agent':
          'SasquatchSightings-Calendar (https://sightings.sasquatchcarpet.com)',
        Accept: 'application/geo+json',
      },
      next: { revalidate: 900 },
      signal: AbortSignal.timeout(6000),
    })
    if (!response.ok) throw new Error('Forecast unavailable')
    return response.json()
  }
  const point = await getJson(
    'https://api.weather.gov/points/39.1214,-104.9119',
  )
  const link = hourly
    ? point.properties?.forecastHourly
    : point.properties?.forecast
  const url = new URL(link)
  if (
    url.origin !== 'https://api.weather.gov' ||
    !/^\/gridpoints\/[A-Z]+\/\d+,\d+\/forecast(?:\/hourly)?$/.test(url.pathname)
  )
    throw new Error('Unexpected forecast source')
  url.searchParams.set('units', 'us')
  const forecast = await getJson(url.toString())
  const updatedAt = forecast.properties?.updateTime
  const age = Date.now() - Date.parse(updatedAt)
  if (
    !Number.isFinite(age) ||
    age > 12 * 60 * 60_000 ||
    age < -60 * 60_000 ||
    !Array.isArray(forecast.properties?.periods)
  )
    throw new Error('Forecast is stale')
  return {
    updatedAt: updatedAt as string,
    periods: forecast.properties.periods as WeatherPeriod[],
  }
}
