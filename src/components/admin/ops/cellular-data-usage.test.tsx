import { cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import { CellularDataUsage } from './cellular-data-usage'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('shows only a compact usage bar and percentage', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(
      JSON.stringify({
        vehicles: [{ trackerId: 'van', percentUsed: 10.003, status: 'active' }],
      }),
    ),
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  render(
    <QueryClientProvider client={client}>
      <CellularDataUsage trackerId="van" />
    </QueryClientProvider>,
  )

  expect(await screen.findByText('10.0%')).toBeInTheDocument()
  expect(screen.queryByText(/MB/)).not.toBeInTheDocument()
  expect(screen.getByRole('progressbar')).toHaveAttribute(
    'aria-valuenow',
    '10.003',
  )
})
