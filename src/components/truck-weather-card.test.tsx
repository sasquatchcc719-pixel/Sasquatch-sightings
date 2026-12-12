import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TruckWeatherCard } from './truck-weather-card'

function forecast(lowF: number | null) {
  return new Response(
    JSON.stringify({
      lowF,
      currentF: 59,
      observedAt: '2026-10-16T22:00:00Z',
      cold: lowF !== null && lowF <= 33,
      forecastUpdatedAt: '2026-10-16T22:00:00Z',
    }),
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('dashboard truck weather', () => {
  it.each([false, true])(
    'shows both readings and highlights a cold forecast (compact=%s)',
    async (compact) => {
      const fetchMock = vi.fn().mockResolvedValue(forecast(33))
      vi.stubGlobal('fetch', fetchMock)
      render(
        <TruckWeatherCard
          compact={compact}
          temperature={<span>Box Truck</span>}
        />,
      )
      expect(await screen.findByText('33°F')).toHaveClass('text-amber-200')
      expect(screen.getByText('59°F')).toBeVisible()
      expect(screen.getByText('Box Truck')).toBeVisible()
      expect(screen.getByText(/Observed 4:00 PM MT/)).toBeVisible()
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/tech/truck-weather',
        expect.objectContaining({ cache: 'no-store' }),
      )
    },
  )

  it('opens and closes the compact weather details while leaving readings in view', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(forecast(33)))
    render(<TruckWeatherCard compact temperature={<span>Box Truck</span>} />)
    expect(await screen.findByText('33°F')).toBeVisible()
    const details = screen.getByRole('button', { name: 'Weather details' })
    const panel = document.getElementById(
      details.getAttribute('aria-controls')!,
    )
    expect(screen.getByText('Box Truck')).toBeVisible()
    expect(details).toHaveAttribute('aria-expanded', 'false')
    expect(details).toHaveAttribute('aria-controls', panel?.id)
    expect(panel).toHaveClass('hidden', 'sm:block')
    fireEvent.click(details)
    expect(details).toHaveAttribute('aria-expanded', 'true')
    expect(panel).not.toHaveClass('hidden')
    fireEvent.click(details)
    expect(panel).toHaveClass('hidden', 'sm:block')
    expect(screen.getByText('33°F')).toBeVisible()
  })

  it('shows the forecast without a cold highlight above 33°F', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(forecast(34)))
    render(<TruckWeatherCard />)
    expect(await screen.findByText('34°F')).not.toHaveClass('text-amber-200')
  })

  it.each(['network', 'http', 'missing'])(
    'shows that the forecast is unavailable and allows refreshing: %s',
    async (failure) => {
      const fetchMock =
        failure === 'network'
          ? vi.fn().mockRejectedValue(new Error('offline'))
          : vi
              .fn()
              .mockResolvedValue(
                failure === 'http'
                  ? new Response('{}', { status: 503 })
                  : forecast(null),
              )
      vi.stubGlobal('fetch', fetchMock)
      render(<TruckWeatherCard />)
      expect(await screen.findByText(/Forecast unavailable/)).toBeVisible()
      expect(
        screen.getByRole('button', { name: 'Refresh Palmer Lake weather' }),
      ).toBeEnabled()
    },
  )

  it('refreshes automatically during the day and stops polling on unmount', async () => {
    vi.useFakeTimers()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(forecast(40))
      .mockImplementation(async () => forecast(32))
    vi.stubGlobal('fetch', fetchMock)
    let unmount!: () => void
    await act(async () => {
      unmount = render(<TruckWeatherCard />).unmount
    })
    expect(screen.getByText('40°F')).toBeInTheDocument()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15 * 60_000)
    })
    expect(screen.getByText('32°F')).toHaveClass('text-amber-200')
    unmount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15 * 60_000)
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('refreshes when the dashboard returns to the foreground', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(forecast(40))
      .mockImplementation(async () => forecast(33))
    vi.stubGlobal('fetch', fetchMock)
    render(<TruckWeatherCard />)
    await screen.findByText('40°F')
    fireEvent(document, new Event('visibilitychange'))
    expect(await screen.findByText('33°F')).toBeInTheDocument()
  })

  it('supports retry and clears a previous forecast when refresh fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(forecast(40))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(forecast(33))
    vi.stubGlobal('fetch', fetchMock)
    render(<TruckWeatherCard />)
    await screen.findByText('40°F')
    fireEvent.click(
      screen.getByRole('button', { name: 'Refresh Palmer Lake weather' }),
    )
    await screen.findByText(/Forecast unavailable/)
    expect(screen.queryByText('40°F')).not.toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', { name: 'Refresh Palmer Lake weather' }),
    )
    expect(await screen.findByText('33°F')).toBeInTheDocument()
  })
})
