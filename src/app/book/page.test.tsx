import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import BookPage from './page'

const services = [
  {
    id: 'room',
    name: 'Room Carpet Cleaning',
    slug: 'regular-size-room-100-to-200-sqft',
    category: 'Carpet Cleaning',
    base_price: 60,
    description: null,
    pricing_unit: 'per_room',
  },
  {
    id: 'sofa',
    name: 'Sofa Cleaning',
    category: 'Upholstery Cleaning',
    base_price: 120,
    description: null,
    pricing_unit: 'each',
  },
]

const requests: Array<{ url: string; method: string }> = []

beforeEach(() => {
  requests.length = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      requests.push({ url, method: init?.method || 'GET' })
      if (url === '/api/public/services') return Response.json({ services })
      if (url === '/api/book') {
        return Response.json({
          confirmation_number: 'TEST-BOOKING',
          total: 180,
          discount_applied: 0,
        })
      }
      if (url.startsWith('/api/public/availability?date=')) {
        return Response.json({
          slots: [{ start_time: '09:00', end_time: '11:00', label: '9:00 AM' }],
        })
      }
      if (url.startsWith('/api/public/availability?start_date=')) {
        return Response.json({ days: [] })
      }
      return Response.json({ options: [] })
    }),
  )
})

afterEach(() => vi.unstubAllGlobals())

describe('public booking category cards', () => {
  it('uses approved photos and preserves the existing category display names', async () => {
    render(<BookPage />)
    const carpet = await screen.findByRole('button', {
      name: 'Standard Carpet Cleaning 1 service',
    })
    const upholstery = screen.getByRole('button', {
      name: 'Upholstery Cleaning 1 service',
    })

    expect(within(upholstery).getByRole('presentation')).toHaveAttribute(
      'src',
      expect.stringContaining('upholstery-cleaning'),
    )
    expect(within(carpet).getByRole('presentation')).toHaveAttribute(
      'src',
      expect.stringContaining('residential-regular-bedroom'),
    )
    expect(carpet).toHaveAttribute('aria-expanded', 'true')
    expect(upholstery).toHaveAttribute('aria-expanded', 'true')
  })

  it('toggles categories independently and preserves selected quantities without booking', async () => {
    render(<BookPage />)
    const carpet = await screen.findByRole('button', {
      name: 'Standard Carpet Cleaning 1 service',
    })
    const upholstery = screen.getByRole('button', {
      name: 'Upholstery Cleaning 1 service',
    })
    const carpetSection = carpet.parentElement!
    fireEvent.click(within(carpetSection).getByRole('button', { name: 'Add' }))
    expect(
      within(carpetSection).getByRole('button', { name: 'Add one more' }),
    ).toBeInTheDocument()

    fireEvent.click(carpet)
    expect(carpet).toHaveAttribute('aria-expanded', 'false')
    expect(upholstery).toHaveAttribute('aria-expanded', 'true')
    expect(
      within(carpetSection).queryByRole('button', { name: 'Add one more' }),
    ).not.toBeInTheDocument()

    fireEvent.click(carpet)
    expect(carpet).toHaveAttribute('aria-expanded', 'true')
    expect(within(carpetSection).getByText('1')).toBeInTheDocument()
    expect(
      within(carpetSection).getByRole('button', { name: 'Add one more' }),
    ).toBeInTheDocument()
    expect(requests.some((request) => request.method === 'POST')).toBe(false)
  })
})

describe('YouTube lead source', () => {
  it.each([
    ['?utm_source=youtube', 'youtube'],
    ['', ''],
  ])(
    'shows YouTube with the expected selection for %s',
    async (query, expected) => {
      const originalUrl = window.location.href
      window.history.replaceState(null, '', `/book${query}`)
      try {
        render(<BookPage />)
        const section = (
          await screen.findByRole('button', {
            name: 'Standard Carpet Cleaning 1 service',
          })
        ).parentElement!
        fireEvent.click(within(section).getByRole('button', { name: 'Add' }))
        fireEvent.click(
          within(section).getByRole('button', { name: 'Add one more' }),
        )
        fireEvent.click(
          within(section).getByRole('button', { name: 'Add one more' }),
        )
        fireEvent.click(screen.getByRole('button', { name: /Select Date/ }))
        fireEvent.click(screen.getByRole('button', { name: 'Next month' }))

        const now = new Date()
        const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 10)
        const day = nextMonth.getDay() === 0 ? '11' : '10'
        const date = screen.getByRole('button', { name: day })
        await waitFor(() => expect(date).toBeEnabled())
        fireEvent.click(date)
        fireEvent.click(await screen.findByRole('button', { name: '9:00 AM' }))
        fireEvent.click(screen.getByRole('button', { name: /Continue/ }))

        const youtube = screen.getByRole('option', { name: 'YouTube' })
        expect(youtube.closest('select')).toHaveValue(expected)
        expect(requests.some((request) => request.method === 'POST')).toBe(
          false,
        )
      } finally {
        window.history.replaceState(null, '', originalUrl)
      }
    },
  )
})

it('sends gift card intent from the booking review checkbox', async () => {
  render(<BookPage />)
  const carpet = await screen.findByRole('button', {
    name: 'Standard Carpet Cleaning 1 service',
  })
  const section = carpet.parentElement!
  fireEvent.click(within(section).getByRole('button', { name: 'Add' }))
  fireEvent.click(within(section).getByRole('button', { name: 'Add one more' }))
  fireEvent.click(within(section).getByRole('button', { name: 'Add one more' }))
  fireEvent.click(screen.getByRole('button', { name: /Select Date/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Next month' }))
  const now = new Date()
  const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 10)
  const day = screen.getByRole('button', {
    name: nextMonth.getDay() === 0 ? '11' : '10',
  })
  await waitFor(() => expect(day).toBeEnabled())
  fireEvent.click(day)
  fireEvent.click(await screen.findByRole('button', { name: '9:00 AM' }))
  fireEvent.click(screen.getByRole('button', { name: /Continue/ }))

  for (const [placeholder, value] of [
    ['John', 'Test'],
    ['Smith', 'Customer'],
    ['john@example.com', 'customer@example.test'],
    ['(719) 555-0123', '7195550123'],
    ['Street address *', '123 Test Street'],
    ['City *', 'Monument'],
    ['ZIP *', '80132'],
  ]) {
    fireEvent.change(screen.getByPlaceholderText(placeholder), {
      target: { value },
    })
  }
  fireEvent.click(screen.getByRole('radio', { name: /^No/i }))
  fireEvent.change(
    screen.getByRole('option', { name: 'YouTube' }).closest('select')!,
    {
      target: { value: 'youtube' },
    },
  )
  fireEvent.click(screen.getByRole('button', { name: /Review/ }))
  const checkbox = screen.getByRole('checkbox', {
    name: /Paying with a gift card/,
  })
  expect(checkbox).not.toBeChecked()
  fireEvent.click(checkbox)
  fireEvent.click(screen.getByRole('button', { name: 'Confirm Booking' }))

  await waitFor(() => {
    const request = vi
      .mocked(fetch)
      .mock.calls.find(([url]) => url === '/api/book')
    expect(JSON.parse(String(request?.[1]?.body))).toMatchObject({
      appointment: { expects_gift_card: true },
    })
  })
})
