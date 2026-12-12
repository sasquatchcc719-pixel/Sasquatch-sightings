import { cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import { BoxTruckStatusCard } from './box-truck-status-card'
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})
it.each(['Van', 'Box Truck', null])(
  'shows today’s assigned vehicle read-only: %s',
  async (name) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json(
        name
          ? {
              vehicleName: name,
              vehicleStatus: 'Offline',
              arrival: { status: 'idle' },
            }
          : null,
      ),
    )
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <BoxTruckStatusCard />
      </QueryClientProvider>,
    )
    expect(
      screen.getByRole('heading', { name: 'Today’s vehicle' }),
    ).toBeInTheDocument()
    expect(
      await screen.findByText(name ?? 'No vehicle assigned'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  },
)
