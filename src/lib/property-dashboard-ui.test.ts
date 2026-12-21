// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

it('keeps real zero, marks cached vehicle data stale and clears old alarms after a network failure', async () => {
  const html = readFileSync('public/property-monitor.html', 'utf8')
  document.documentElement.innerHTML = html
  const styles = document.createElement('style')
  styles.textContent = readFileSync('public/property-monitor/style.css', 'utf8')
  document.head.append(styles)
  history.replaceState(
    null,
    '',
    '/property-monitor.html#access=' + 'a'.repeat(64),
  )
  const w = window
  let chartWidth = 1100
  const chartWrap = document.querySelector('#chartWrap')!
  Object.defineProperty(chartWrap, 'clientWidth', { get: () => chartWidth })
  Object.defineProperty(chartWrap, 'clientHeight', { value: 180 })
  let batteryPower: number | undefined = undefined
  let finishBatteryPreview: (() => void) | undefined
  const originalTimeout = globalThis.setTimeout
  vi.stubGlobal('setTimeout', (fn: () => void, delay: number) => {
    if (delay === 12000) {
      finishBatteryPreview = fn
      return 0
    }
    return originalTimeout(fn, delay)
  })
  let bank: Record<string, unknown> | null = null
  let inverterStale = false
  let weatherStale = false
  let fail = false
  let refresh: (() => Promise<void>) | undefined
  const now = Date.now()
  const requests: string[] = []
  let deferUv = false,
    finishUv: (() => void) | undefined
  let deferredHours = 0
  let finishRequest: (() => void) | undefined
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('fetch', async (url: string) => {
    requests.push(url)
    if (fail) throw Error('network unavailable')
    const params = new URL(url, 'https://example.com').searchParams
    const view = params.get('view')
    if (view === 'uv-history') {
      if (deferUv)
        await new Promise<void>((resolve) => {
          finishUv = resolve
        })
      return {
        ok: true,
        json: async () => ({
          range: params.get('range'),
          sample_period: params.get('range') === 'year' ? 'day' : 'hour',
          points: [
            {
              observed_at: new Date(now - 4 * 3600000).toISOString(),
              uv_index: 3,
            },
            { observed_at: new Date(now - 60000).toISOString(), uv_index: 0 },
          ],
        }),
      }
    }
    if (view === 'battery-history')
      return {
        ok: true,
        json: async () => ({
          hours: Number(params.get('hours')),
          sample_minutes: 1,
          points: [
            {
              observed_at: new Date(now - 600000).toISOString(),
              soc_pct: 48,
              current_a: -2.6,
              voltage_v: 52.4,
              temperature_c: 22,
            },
            {
              observed_at: new Date(now - 60000).toISOString(),
              soc_pct: 0,
              current_a: 3.5,
              voltage_v: 52.5,
              temperature_c: 23,
            },
          ],
        }),
      }
    const hours = Number(params.get('hours') || 24)
    if (hours === deferredHours)
      await new Promise<void>((resolve) => {
        finishRequest = resolve
      })
    return {
      ok: true,
      json: async () => ({
        server_time: now / 1000,
        current: {
          upload_age_s: weatherStale ? 300 : 0,
          transport_ok: true,
          weather_uploads: 1,
          weather: { outdoor_temperature_c: 0 },
        },
        battery_bank: bank,
        inverter: {
          observedAt: new Date(now - (inverterStale ? 61000 : 0)).toISOString(),
          fresh: !inverterStale,
          battery_voltage_v: 52.6,
          inverter_soc_pct: 100,
          battery_power_w: batteryPower,
          inverter_temperature_c: 31.4,
          dc_dc_temperature_c: 32.6,
          soc_verified: false,
        },
        history: url.includes('history=0')
          ? []
          : [
              { at: (now - 3600000) / 1000, outdoor_temperature_c: 0 },
              { at: (now - 10000) / 1000, outdoor_temperature_c: 1 },
            ],
        history_hours: hours,
        chart_history:
          hours > 24
            ? [
                {
                  at: (now - (hours === 168 ? 5 : 20) * 86400_000) / 1000,
                  outdoor_temperature_c: -5,
                },
                { at: (now - 2 * 86400_000) / 1000, outdoor_temperature_c: 5 },
                { at: (now - 10000) / 1000, outdoor_temperature_c: 1 },
              ]
            : [],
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
    const chart = w.document.querySelector('#historyChart')!
    expect(chart.getAttribute('viewBox')).toBe('0 0 1100 180')
    const plottedLine =
      chart.querySelector('path[fill="none"]')?.getAttribute('d') || ''
    expect(Number(plottedLine.match(/L([\d.]+)/)?.[1])).toBeGreaterThan(1050)
    chartWidth = 1500
    w.dispatchEvent(new Event('resize'))
    await new Promise((resolve) => setTimeout(resolve, 125))
    expect(chart.getAttribute('viewBox')).toBe('0 0 1500 180')

    // Frequent current-value polls omit history; keep the loaded graph.
    await refresh?.()
    expect(chart.getAttribute('aria-label')).toContain(
      'Temperature history: 2 actual observations',
    )
    expect(
      chart.querySelector('path[fill="none"]')?.getAttribute('d'),
    ).toContain('L')

    const clickRange = (hours: number) =>
      (
        document.querySelector(`[data-range="${hours}"]`) as HTMLButtonElement
      ).click()
    const settled = () => new Promise((resolve) => setTimeout(resolve, 0))
    clickRange(168)
    await settled()
    expect(requests.at(-1)).toContain('history=1&hours=168')
    expect(chart.getAttribute('aria-label')).toContain('3 samples')
    expect(document.querySelector('#historyResolution')?.textContent).toBe(
      '15-minute samples',
    )
    expect(document.querySelector('#historyNote')?.textContent).toContain(
      new Date(now - 5 * 86400_000).toLocaleDateString([], {
        month: 'short',
        day: 'numeric',
      }),
    )
    expect(document.querySelector('#lowTemp')?.textContent).toBe('32°')
    clickRange(720)
    await settled()
    expect(requests.at(-1)).toContain('history=1&hours=720')
    expect(document.querySelector('#historyResolution')?.textContent).toBe(
      'Hourly samples',
    )
    const monthNote = document.querySelector('#historyNote')?.textContent
    expect(monthNote).toContain(
      new Date(now - 20 * 86400_000).toLocaleDateString([], {
        month: 'short',
        day: 'numeric',
      }),
    )

    // A delayed Week response must not overwrite the selected Month chart.
    deferredHours = 168
    clickRange(168)
    expect(document.querySelector('#chartEmpty')?.textContent).toContain(
      'Loading history',
    )
    clickRange(720)
    finishRequest?.()
    await settled()
    expect(
      document
        .querySelector('[data-range="720"]')
        ?.getAttribute('aria-pressed'),
    ).toBe('true')
    expect(document.querySelector('#historyNote')?.textContent).toBe(monthNote)
    deferredHours = 0
    await refresh?.()
    expect(requests.at(-1)).toContain('history=1&hours=720')

    weatherStale = true
    await refresh?.()
    expect(document.querySelector('#inverterStatus')).toBeNull()
    expect(document.querySelector('#inverterTemp')).toBeNull()
    expect(document.querySelector('#dcDcTemp')).toBeNull()
    // The inverter reported 100% while the four battery displays read 46/46/49/60.
    expect(document.querySelector('#batteryPercent')).toBeNull()
    expect(document.querySelector('#batteryGraphicPercent')?.textContent).toBe(
      '—',
    )
    expect(
      document.querySelector('#batteryLevelClip')?.getAttribute('width'),
    ).toBe('0')
    expect(document.querySelector('#inverterVoltage')?.textContent).toBe('—')
    expect(document.querySelector('#inverterEstimate')).toBeNull()
    expect(document.querySelector('#batteryFlowLabel')?.textContent).toBe(
      'Waiting for BMS readings',
    )
    // Disconnected Growatt observations cannot fill or animate the BMS card.
    for (const power of [175, -125, 0]) {
      batteryPower = power
      await refresh?.()
      expect(
        (document.querySelector('#batteryReadout') as HTMLElement).dataset.flow,
      ).toBe('idle')
      expect(document.querySelector('#batteryFlowLabel')?.textContent).toBe(
        'Waiting for BMS readings',
      )
    }
    batteryPower = -125
    await refresh?.()
    ;(
      document.querySelector(
        '[data-battery-preview="charging"]',
      ) as HTMLButtonElement
    ).click()
    expect(document.querySelector('#batteryFlowLabel')?.textContent).toContain(
      'preview only',
    )
    ;(
      document.querySelector(
        '[data-battery-preview="live"]',
      ) as HTMLButtonElement
    ).click()
    expect(document.querySelector('#batteryFlowLabel')?.textContent).toBe(
      'Waiting for BMS readings',
    )
    ;(
      document.querySelector(
        '[data-battery-preview="discharging"]',
      ) as HTMLButtonElement
    ).click()
    expect(
      (document.querySelector('#batteryReadout') as HTMLElement).dataset.flow,
    ).toBe('discharging')
    await refresh?.()
    expect(document.querySelector('#batteryFlowLabel')?.textContent).toContain(
      'preview only',
    )
    finishBatteryPreview?.()
    expect(
      (document.querySelector('#batteryReadout') as HTMLElement).dataset.flow,
    ).toBe('idle')
    expect(document.querySelector('#batteryFlowLabel')?.textContent).toBe(
      'Waiting for BMS readings',
    )
    inverterStale = true
    weatherStale = false
    await refresh?.()
    expect(document.querySelector('#inverterStatus')).toBeNull()
    expect(
      document.querySelector('#batteryReadout')?.classList.contains('is-stale'),
    ).toBe(true)
    expect(
      (document.querySelector('#batteryReadout') as HTMLElement).dataset.flow,
    ).toBe('idle')
    expect(document.querySelector('#batteryFlowLabel')?.textContent).toBe(
      'Waiting for BMS readings',
    )
    inverterStale = false
    fail = true
    await refresh?.()
    expect(document.querySelector('#inverterStatus')).toBeNull()
    expect(w.document.querySelector('#boxTruckStatus')?.textContent).toBe(
      'Last known',
    )
    expect(w.document.querySelector('#boxTruckAlarm')?.textContent).toBe('')
    expect(w.document.querySelector('.vehicle-card.is-alarm')).toBeNull()
    fail = false
    weatherStale = true
    inverterStale = true
    bank = {
      observedAt: new Date(now).toISOString(),
      fresh: true,
      source_kind: 'ess_host_bank_bms',
      individual_packs: false,
      soc_pct: 48,
      voltage_v: 52.45,
      temperature_c: 22,
      current_a: -2.6,
      remaining_ah: 194.6,
      full_ah: 400,
    }
    await refresh?.()
    expect(
      document.querySelector('.equipment-card')?.textContent?.match(/48\s*%/g),
    ).toHaveLength(1)
    expect(
      getComputedStyle(document.querySelector('.battery-cell')!).visibility,
    ).not.toBe('hidden')
    expect(document.querySelector('#bankStatus')?.textContent).toBe('Live')
    expect(document.querySelector('#batteryGraphicPercent')?.textContent).toBe(
      '48%',
    )
    expect(
      Number(
        document.querySelector('#batteryLevelClip')?.getAttribute('width'),
      ),
    ).toBeCloseTo(189.12)
    expect(
      (document.querySelector('#batteryReadout') as HTMLElement).dataset.flow,
    ).toBe('discharging')
    expect(document.querySelector('#batteryFlowLabel')?.textContent).toBe(
      'Discharging · 2.60 A · BMS',
    )
    expect(document.querySelector('#bankTemp')?.textContent).toBe('71.6°F')
    bank = { ...bank, current_a: 3.25 }
    await refresh?.()
    expect(
      (document.querySelector('#batteryReadout') as HTMLElement).dataset.flow,
    ).toBe('charging')
    expect(document.querySelector('#batteryFlowLabel')?.textContent).toBe(
      'Charging · 3.25 A · BMS',
    )
    bank = { ...bank, current_a: 0.04 }
    await refresh?.()
    expect(
      (document.querySelector('#batteryReadout') as HTMLElement).dataset.flow,
    ).toBe('idle')

    bank = { ...bank, soc_pct: 0, remaining_ah: 0 }
    await refresh?.()
    expect(document.querySelector('#batteryGraphicPercent')?.textContent).toBe(
      '0%',
    )
    bank = {
      ...bank,
      current_a: -2.6,
      soc_pct: 48,
      observedAt: new Date(now - 61000).toISOString(),
    }
    await refresh?.()
    expect(
      (document.querySelector('#batteryReadout') as HTMLElement).dataset.flow,
    ).toBe('idle')
    expect(document.querySelector('#batteryGraphicPercent')?.textContent).toBe(
      '—',
    )
    expect(document.querySelector('#bankStatus')?.textContent).toBe(
      'Last known',
    )
    expect(
      document.querySelector('#batteryLevelClip')?.getAttribute('width'),
    ).toBe('0')
    // Shared history uses existing UV peaks and the independent BMS archive.
    const click = (selector: string) =>
      (document.querySelector(selector) as HTMLButtonElement).click()
    click('[data-chart="uv"]')
    await settled()
    expect(requests.at(-1)).toContain('view=uv-history&range=month')
    expect(document.querySelector('#historyYear')?.hasAttribute('hidden')).toBe(
      false,
    )
    expect(
      document.querySelector('#historyChart')?.getAttribute('aria-label'),
    ).toContain('UV index history: 2')
    expect(
      document.querySelectorAll('#historyChart .archive-point'),
    ).toHaveLength(2)
    expect(document.querySelector('#historyResolution')?.textContent).toBe(
      'Hourly peaks',
    )
    ;(document.querySelector('#historyChart') as SVGElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight' }),
    )
    expect(document.querySelector('#chartTooltip')?.textContent).toContain(
      '0.0 UV index',
    )
    deferUv = true
    click('[data-range="8760"]')
    click('[data-chart="battery"]')
    await settled()
    finishUv?.()
    await settled()
    deferUv = false
    expect(
      document
        .querySelector('[data-chart="battery"]')
        ?.getAttribute('aria-pressed'),
    ).toBe('true')
    expect(
      document.querySelector('#historyChart')?.getAttribute('aria-label'),
    ).toContain('Battery percentage history: 2')
    expect(
      document.querySelector('#batteryHistoryMetric')?.hasAttribute('hidden'),
    ).toBe(false)
    expect(
      requests.some((url) => url.includes('view=battery-history&hours=8760')),
    ).toBe(true)
    click('[data-range="24"]')
    await settled()
    const metric = document.querySelector(
      '#batteryHistoryMetric',
    ) as HTMLSelectElement
    metric.value = 'current_a'
    metric.dispatchEvent(new Event('change'))
    expect(document.querySelector('#chartUnit')?.textContent).toContain(
      '+ charging / − discharging',
    )
    expect(
      document.querySelector('#historyChart')?.getAttribute('aria-label'),
    ).toContain('Battery current history: 2')
    expect(document.querySelector('#historyChart')?.textContent).toContain('-')
    const path = document
      .querySelector('#historyChart path[stroke]')
      ?.getAttribute('d')
    expect(path?.match(/M/g)).toHaveLength(2) // A nine-minute outage is never joined by a made-up line.
    metric.value = 'soc_pct'
    metric.dispatchEvent(new Event('change'))
    expect(
      document.querySelector('#historyChart')?.getAttribute('aria-label'),
    ).toContain('latest 0 %')
    metric.value = 'temperature_c'
    metric.dispatchEvent(new Event('change'))
    expect(
      document.querySelector('#historyChart')?.getAttribute('aria-label'),
    ).toContain('BMS temperature history')
    fail = true
    click('[data-range="720"]')
    await settled()
    expect(document.querySelector('#chartEmpty')?.textContent).toContain(
      'History unavailable',
    )
    expect(
      document.querySelectorAll('#historyChart .archive-point'),
    ).toHaveLength(0)
    fail = false
    click('[data-range="8760"]')
    await settled()
    click('[data-chart="temperature"]')
    await settled()
    expect(document.querySelector('#historyYear')?.hasAttribute('hidden')).toBe(
      true,
    )
    expect(
      document.querySelector('#batteryHistoryMetric')?.hasAttribute('hidden'),
    ).toBe(true)
    expect(
      document
        .querySelector('[data-range="720"]')
        ?.getAttribute('aria-pressed'),
    ).toBe('true')
    expect(requests.at(-1)).toMatch(/view=dashboard&history=[01]&hours=720/)
    expect(
      document.querySelector('#historyChart')?.getAttribute('aria-label'),
    ).toContain('Temperature history')
  } finally {
    vi.unstubAllGlobals()
    sessionStorage.clear()
  }
})
