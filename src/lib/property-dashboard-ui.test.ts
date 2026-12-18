// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

it('keeps real zero, marks cached vehicle data stale and clears old alarms after a network failure', async () => {
  const html = readFileSync('public/property-monitor.html', 'utf8')
  document.documentElement.innerHTML = html
  history.replaceState(
    null,
    '',
    '/property-monitor.html#access=' + 'a'.repeat(64),
  )
  const w = window
  let fail = false
  let refresh: (() => Promise<void>) | undefined
  const now = Date.now()
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('fetch', async () => {
    if (fail) throw Error('network unavailable')
    return {
      ok: true,
      json: async () => ({
        server_time: now / 1000,
        current: {
          upload_age_s: 0,
          transport_ok: true,
          weather_uploads: 1,
          weather: { outdoor_temperature_c: 0 },
        },
        history: [],
        vehicles: {
          boxTruck: {
            temperatureF: 0,
            receivedAt: new Date(now).toISOString(),
            fresh: true,
            alarmActive: true,
            alarmLabel: 'Freeze',
            updatedLabel: 'Live',
          },
          van: {
            temperatureF: 45,
            receivedAt: new Date(now - 360000).toISOString(),
            fresh: true,
            alarmActive: true,
            alarmLabel: 'Old alarm',
            updatedLabel: 'Live',
          },
        },
      }),
    }
  })
  vi.stubGlobal('setInterval', (fn: () => Promise<void>, delay: number) => {
    if (delay === 2000) refresh = fn
    return 1
  })
  try {
    w.eval(readFileSync('public/property-monitor/app.js', 'utf8'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(w.document.querySelector('#boxTruckTemp')?.textContent).toBe('0.0°F')
    expect(w.document.querySelector('#boxTruckStatus')?.textContent).toBe(
      'Live',
    )
    expect(w.document.querySelector('#vanStatus')?.textContent).toBe(
      'Last known',
    )
    expect(w.document.querySelector('#vanAlarm')?.textContent).toBe('')
    fail = true
    await refresh?.()
    expect(w.document.querySelector('#boxTruckStatus')?.textContent).toBe(
      'Last known',
    )
    expect(w.document.querySelector('#boxTruckAlarm')?.textContent).toBe('')
    expect(w.document.querySelector('.vehicle-card.is-alarm')).toBeNull()
  } finally {
    vi.unstubAllGlobals()
    sessionStorage.clear()
  }
})
