// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

it('opens UV history, preserves real zero and gaps, switches long ranges and ignores obsolete requests', async () => {
  document.documentElement.innerHTML = readFileSync(
    'public/property-monitor.html',
    'utf8',
  )
  sessionStorage.setItem('property-display-access', 'a'.repeat(64))
  const dialog = document.querySelector('#uvHistoryDialog') as HTMLDialogElement
  dialog.showModal = () => {
    dialog.setAttribute('open', '')
  }
  dialog.close = () => {
    dialog.removeAttribute('open')
    dialog.dispatchEvent(new Event('close'))
  }
  const wrap = document.querySelector('#uvChartWrap')!
  let chartWidth = 1000
  Object.defineProperty(wrap, 'clientWidth', { get: () => chartWidth })
  Object.defineProperty(wrap, 'clientHeight', { value: 400 })
  const now = Date.now()
  const actual = [
    { observed_at: new Date(now - 3600000).toISOString(), uv_index: 0 },
    { observed_at: new Date(now - 10000).toISOString(), uv_index: 3 },
  ]
  let displayedPoints = actual
  let archiveStart = now - 40 * 86400000
  const requests: string[] = []
  let releaseMonth: (() => void) | undefined
  let deferMonth = false,
    fail = false,
    empty = false
  vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
    requests.push(url)
    expect(options.headers).toEqual({
      Authorization: 'Bearer ' + 'a'.repeat(64),
    })
    const range = new URL(url, 'https://example.test').searchParams.get('range')
    if (range === 'month' && deferMonth)
      await new Promise<void>((resolve) => {
        releaseMonth = resolve
      })
    if (fail) throw new Error('network unavailable')
    return {
      ok: true,
      json: async () => ({
        range,
        sample_period:
          range === 'year' ? 'day' : range === 'all' ? 'month' : 'hour',
        archive_started_at: new Date(archiveStart).toISOString(),
        points: empty ? [] : displayedPoints,
      }),
    }
  })
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0))
  const click = (selector: string) =>
    (document.querySelector(selector) as HTMLButtonElement).click()
  try {
    window.eval(readFileSync('public/property-monitor/uv-history.js', 'utf8'))
    click('#openUvHistory')
    await settled()
    expect(dialog.open).toBe(true)
    expect(requests.at(-1)).toContain('view=uv-history&range=week')
    expect(document.querySelector('#uvHistoryResolution')?.textContent).toBe(
      'Hourly peaks',
    )
    const svg = document.querySelector('#uvHistoryChart')!
    expect(svg.getAttribute('viewBox')).toBe('0 0 1000 400')
    expect(svg.querySelectorAll('rect')).toHaveLength(2)
    expect(svg.querySelector('rect title')?.textContent).toContain('UV 0.0')
    expect(svg.querySelectorAll('path')).toHaveLength(0) // No interpolated line through unrecorded periods.
    svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    expect(document.querySelector('#uvChartTooltip')?.textContent).toContain(
      'UV 0.0',
    )
    svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    expect(document.querySelector('#uvChartTooltip')?.textContent).toContain(
      'UV 3.0',
    )
    click('[data-uv-range="all"]')
    await settled()
    expect(document.querySelector('#uvHistoryResolution')?.textContent).toBe(
      'Monthly peaks',
    )
    expect(document.querySelector('#uvArchiveNote')?.textContent).toContain(
      'Archive began',
    )
    chartWidth = 320
    archiveStart = now - 2 * 86400000
    displayedPoints = [actual[1]]
    click('[data-uv-range="all"]')
    await settled()
    const mobileLabels = [...svg.querySelectorAll('.uv-axis-label')].map(
      (node) => node.textContent,
    )
    expect(mobileLabels).toHaveLength(1)
    expect(new Set(mobileLabels).size).toBe(mobileLabels.length)
    expect(document.querySelector('#uvHistoryStatus')?.textContent).toBe(
      '1 actual peak observation · UV index',
    )
    expect(svg.getAttribute('aria-label')).toContain(
      '1 actual peak observation.',
    )
    expect(svg.querySelectorAll('rect')).toHaveLength(1)
    click('[data-uv-range="week"]')
    await settled()
    expect(svg.querySelectorAll('.uv-axis-label').length).toBeLessThanOrEqual(3)
    displayedPoints = actual
    archiveStart = now - 40 * 86400000
    chartWidth = 1000
    deferMonth = true
    click('[data-uv-range="month"]')
    click('[data-uv-range="year"]')
    await settled()
    releaseMonth?.()
    await settled()
    expect(
      document
        .querySelector('[data-uv-range="year"]')
        ?.getAttribute('aria-pressed'),
    ).toBe('true')
    expect(document.querySelector('#uvHistoryResolution')?.textContent).toBe(
      'Daily peaks',
    )
    expect(svg.querySelectorAll('rect')).toHaveLength(2)
    empty = true
    click('[data-uv-range="week"]')
    await settled()
    expect(svg.querySelectorAll('rect')).toHaveLength(0)
    expect(document.querySelector('#uvHistoryStatus')?.textContent).toContain(
      'No UV observations',
    )
    fail = true
    click('[data-uv-range="all"]')
    await settled()
    expect(svg.querySelectorAll('rect')).toHaveLength(0)
    expect(document.querySelector('#uvHistoryStatus')?.textContent).toContain(
      'unavailable',
    )
    click('#closeUvHistory')
    expect(dialog.open).toBe(false)
    expect(document.activeElement?.id).toBe('openUvHistory')
  } finally {
    vi.unstubAllGlobals()
    sessionStorage.clear()
  }
})
