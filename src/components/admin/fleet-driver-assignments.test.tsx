import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import FleetDriverAssignments from './fleet-driver-assignments'
import type { FleetTracker } from '@/lib/fleet-tracking'
let client: QueryClient
const data = {
  assignments: [
    {
      tracker_id: 'van',
      staff_user_id: 'charles',
      base_label: 'Home',
      enabled_at: '2026-12-04T19:00Z',
    },
    {
      tracker_id: 'truck',
      staff_user_id: 'david',
      base_label: 'Home',
      enabled_at: '2026-12-04T19:00Z',
    },
  ],
  staff: [
    { id: 'charles', display_name: 'Charles' },
    { id: 'david', display_name: 'David' },
  ],
}
function show(ok = true, compact = false) {
  const fetch = vi.fn(async (_url: string, options?: RequestInit) =>
    options?.method === 'PATCH'
      ? { ok, json: async () => (ok ? { ok: true } : { error: 'Save failed' }) }
      : { ok: true, json: async () => data },
  )
  vi.stubGlobal('fetch', fetch)
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <FleetDriverAssignments
        compact={compact}
        trackers={
          [
            { id: 'van', name: 'Van', enabled: true },
            { id: 'truck', name: 'Truck', enabled: true },
          ] as FleetTracker[]
        }
      />
    </QueryClientProvider>,
  )
  return fetch
}
afterEach(() => {
  cleanup()
  client?.clear()
  vi.unstubAllGlobals()
})
it('shows the current driver, explains moving an existing driver, and saves only after clicking', async () => {
  const fetch = show()
  const select = await screen.findByLabelText('Technician for Van')
  expect(select).toHaveValue('charles')
  fireEvent.change(select, { target: { value: 'david' } })
  expect(screen.getByText(/Saving moves this technician/)).toBeVisible()
  expect(fetch.mock.calls.some(([, o]) => o?.method === 'PATCH')).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Save driver for Van' }))
  expect(await screen.findByText('Driver saved.')).toBeVisible()
  expect(fetch).toHaveBeenCalledWith(
    '/api/admin/fleet/drivers',
    expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ trackerId: 'van', staffUserId: 'david' }),
    }),
  )
})
it('keeps a server failure beside the selector and offers retry', async () => {
  show(false)
  fireEvent.change(await screen.findByLabelText('Technician for Van'), {
    target: { value: 'david' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save driver for Van' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Save failed')
  expect(
    screen.getByRole('button', { name: 'Save driver for Van' }),
  ).toBeEnabled()
  expect(screen.queryByText('Driver saved.')).not.toBeInTheDocument()
})
it('offers the compact calendar control and can take a vehicle out of use', async () => {
  const fetch = show(true, true)
  expect(screen.getByRole('heading', { name: 'Vehicles now' })).toBeVisible()
  fireEvent.change(await screen.findByLabelText('Technician for Van'), {
    target: { value: '' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save driver for Van' }))
  expect(await screen.findByText('Driver saved.')).toBeVisible()
  expect(fetch).toHaveBeenCalledWith(
    '/api/admin/fleet/drivers',
    expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ trackerId: 'van', staffUserId: null }),
    }),
  )
})
