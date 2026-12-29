import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render as testingLibraryRender,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OperationsSchedule } from './operations-schedule'

const params = new URLSearchParams('date=2026-09-12')
const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }
vi.mock('next/navigation', () => ({
  useSearchParams: () => params,
  useRouter: () => router,
}))

function render(ui: ReactElement) {
  return testingLibraryRender(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false } },
        })
      }
    >
      {ui}
    </QueryClientProvider>,
  )
}

const saturdayJob = {
  id: 'saturday-job',
  appointment_date: '2026-09-12',
  start_time: '10:00:00',
  end_time: '11:00:00',
  status: 'booked',
  quoted_total: 100,
  kind: 'restoration',
  restoration_project_id: 'restoration-project',
  visit_type: 'monitor',
  ops_customers: { full_name: 'Saturday Customer', business_name: null },
  ops_service_addresses: null,
  ops_appointment_line_items: [],
  ops_invoices: null,
}

function mockSchedule(
  staffCount: number,
  appointments: unknown[] = [saturdayJob],
) {
  const staff = Array.from({ length: staffCount }, (_, i) => ({
    id: `staff-${i}`,
    user_id: `staff-${i}`,
    display_name: `Tech ${i + 1}`,
    default_open: true,
    is_active: true,
    role: 'technician',
    scheduling_priority: i,
  }))
  const fetchMock = vi.fn().mockImplementation(async (url: string) => ({
    ok: true,
    json: async () =>
      url.startsWith('/api/admin/ops/schedule?')
        ? {
            appointments,
            events: [],
            staff,
            currentUserRole: 'owner',
          }
        : url.startsWith('/api/admin/fleet/drivers?')
          ? { vehicles: [], staff: [], defaults: [], plans: [] }
          : url === '/api/admin/ops/calendar-weather'
            ? { days: [] }
            : { trackers: [] },
  }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function setPhoneViewport() {
  vi.mocked(window.matchMedia).mockReturnValue({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  } as unknown as MediaQueryList)
}

beforeEach(() => {
  vi.clearAllMocks()
  params.set('date', '2026-09-12')
  params.delete('view')
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  )
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
    configurable: true,
    value: vi.fn(),
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('responsive calendar defaults', () => {
  it.each([null, 'day', 'month'])(
    'keeps desktop weekly after date selection (requested view: %s)',
    async (requested) => {
      vi.stubGlobal('innerWidth', 700)
      if (requested) params.set('view', requested)
      const fetch = mockSchedule(1, [])
      render(<OperationsSchedule />)
      const picker = screen.getByRole('group', { name: 'Calendar view' })
      expect(
        within(picker).getByRole('button', { name: /^week$/i }),
      ).toHaveAttribute('aria-pressed', 'true')
      expect(
        within(picker).queryByRole('button', { name: /^day$/i }),
      ).not.toBeInTheDocument()
      expect(
        within(picker).queryByRole('button', { name: /^month$/i }),
      ).not.toBeInTheDocument()
      await screen.findByRole('group', { name: 'Staff filter' })
      fireEvent.click(
        within(screen.getByRole('group', { name: 'Calendar dates' })).getByRole(
          'button',
          { name: /^Sun 13$/i },
        ),
      )
      await waitFor(() =>
        expect(fetch).toHaveBeenCalledWith(
          '/api/admin/ops/schedule?start_date=2026-09-13&end_date=2026-09-19',
          { cache: 'no-store' },
        ),
      )
      expect(
        within(picker).getByRole('button', { name: /^week$/i }),
      ).toHaveAttribute('aria-pressed', 'true')
      expect(
        screen.getByRole('button', { name: 'Open Sunday' }),
      ).toBeInTheDocument()
    },
  )

  it('keeps weekly view in a desktop window narrower than a phone breakpoint', async () => {
    vi.stubGlobal('innerWidth', 550)
    vi.mocked(window.matchMedia).mockImplementation(
      (query) =>
        ({
          matches:
            query.includes('max-width') && !query.includes('pointer: coarse'),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList,
    )
    mockSchedule(1, [])
    render(<OperationsSchedule />)
    await screen.findByRole('group', { name: 'Staff filter' })

    expect(screen.getByRole('button', { name: /^week$/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(
      screen.queryByRole('button', { name: /^day$/i }),
    ).not.toBeInTheDocument()
  })

  it('returns to weekly when the viewport changes from phone to desktop', async () => {
    const addEventListener = vi.fn()
    vi.mocked(window.matchMedia).mockReturnValue({
      matches: true,
      addEventListener,
      removeEventListener: vi.fn(),
    } as unknown as MediaQueryList)
    mockSchedule(1, [])
    render(<OperationsSchedule />)
    await screen.findByRole('group', { name: 'Staff filter' })
    expect(screen.getByRole('button', { name: /^day$/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    const onChange = addEventListener.mock.calls[0][1]
    act(() => onChange({ matches: false }))
    expect(screen.getByRole('button', { name: /^week$/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(
      screen.queryByRole('button', { name: /^day$/i }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Open Sunday' }),
    ).toBeInTheDocument()
  })

  it('defaults phones to daily and keeps daily after date selection', async () => {
    setPhoneViewport()
    const fetch = mockSchedule(1, [])
    render(<OperationsSchedule />)
    const picker = screen.getByRole('group', { name: 'Calendar view' })
    expect(
      within(picker).getByRole('button', { name: /^day$/i }),
    ).toHaveAttribute('aria-pressed', 'true')
    await screen.findByRole('group', { name: 'Staff filter' })
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Calendar dates' })).getByRole(
        'button',
        { name: /^Sun 13$/i },
      ),
    )
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/admin/ops/schedule?start_date=2026-09-13&end_date=2026-09-19',
        { cache: 'no-store' },
      ),
    )
    expect(
      within(picker).getByRole('button', { name: /^day$/i }),
    ).toHaveAttribute('aria-pressed', 'true')
    expect(
      screen.getByRole('button', { name: 'Create on 2026-09-13 at 09:00' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Open Sunday' }),
    ).not.toBeInTheDocument()
  })
})

it('colors upcoming service cards independently by lead source and booking channel', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-09-08T09:30:00'))
  const service = {
    ...saturdayJob,
    kind: 'service',
    restoration_project_id: null,
    appointment_date: '2026-09-08',
    end_time: '12:00:00',
  }
  mockSchedule(1, [
    {
      ...service,
      id: 'repeat-web',
      lead_source_key: 'repeat_customer',
      booking_channel: 'website',
      source: 'internal',
      recurring_template_id: 'recurring-plan',
      ops_appointment_line_items: [
        {
          id: 'repeat-line',
          name_snapshot: 'Carpet clean',
          notes: 'Use the loading entrance.',
        },
      ],
      ops_customers: { full_name: 'Repeat Web', business_name: null },
    },
    {
      ...service,
      id: 'repeat-staff',
      lead_source: 'Repeat Customer',
      booking_channel: 'Office Dispatcher',
      source: 'internal',
      ops_customers: { full_name: 'Repeat Staff', business_name: null },
    },
    {
      ...service,
      id: 'referral-web',
      lead_source: 'Word of mouth / referral',
      lead_source_detail: 'David Gonzalez',
      source: 'website',
      ops_customers: { full_name: 'Referral Web', business_name: null },
    },
    {
      ...service,
      id: 'other-web',
      lead_source_key: 'other',
      lead_source_detail: 'Saw your flyer at the hardware store',
      booking_channel: 'website',
      ops_customers: { full_name: 'Other Web', business_name: null },
    },
  ])
  render(<OperationsSchedule />)

  const repeatWeb = await screen.findByRole('link', { name: 'Open Repeat Web' })
  const repeatStaff = screen.getByRole('link', { name: 'Open Repeat Staff' })
  const referralWeb = screen.getByRole('link', { name: 'Open Referral Web' })
  const otherWeb = screen.getByRole('link', { name: 'Open Other Web' })
  const repeatWebFrame = repeatWeb.closest(
    '[data-appointment-block]',
  ) as HTMLElement
  const repeatStaffFrame = repeatStaff.closest(
    '[data-appointment-block]',
  ) as HTMLElement
  const referralWebFrame = referralWeb.closest(
    '[data-appointment-block]',
  ) as HTMLElement

  expect(repeatWebFrame.style.borderColor).toBe(
    repeatStaffFrame.style.borderColor,
  )
  expect(repeatWebFrame.style.borderColor).not.toBe(
    referralWebFrame.style.borderColor,
  )
  expect(repeatWebFrame.style.backgroundColor).toBe(
    repeatStaffFrame.style.backgroundColor,
  )
  expect(repeatWebFrame.style.backgroundColor).not.toBe(
    referralWebFrame.style.backgroundColor,
  )
  expect(otherWeb.closest('[data-appointment-block]')).toHaveStyle({
    backgroundColor: '#f8e5fa',
    borderColor: '#a34fb3',
  })
  const websiteLabel = within(repeatWeb).getByText('Booked: Website')
  expect(websiteLabel).toHaveStyle({ backgroundColor: '#cfe4ff' })
  expect(within(otherWeb).getByText('Booked: Website')).toHaveStyle({
    backgroundColor: '#cfe4ff',
  })
  expect(
    within(repeatStaff).getByText('Booked: Office Dispatcher'),
  ).toHaveStyle({ backgroundColor: '#fff4df' })

  const repeatTop = screen.getByTitle('Drag Repeat Web to move start time')
  expect(repeatTop).toHaveStyle({ backgroundColor: '#c9ebdf' })
  expect(screen.getByTitle('Drag Referral Web to move start time')).toHaveStyle(
    {
      backgroundColor: '#fce1be',
    },
  )
  expect(within(repeatWeb).getByText('Lead: Repeat customer')).toBeVisible()
  expect(within(referralWeb).getByText('Referred by David Gonzalez')).toBeVisible()
  expect(
    within(otherWeb).getByText('Lead: Saw your flyer at the hardware store'),
  ).toBeVisible()
  expect(websiteLabel).toBeVisible()
  expect(within(repeatWeb).getByText('Use the loading entrance.')).toBeVisible()
})

it('removes a cancelled job from the working grid and all calendar totals', async () => {
  setPhoneViewport()
  params.set('date', '2027-01-08')
  params.set('view', 'day')
  const service = {
    ...saturdayJob,
    kind: 'service',
    restoration_project_id: null,
    appointment_date: '2027-01-08',
    assigned_staff_user_id: 'staff-0',
  }
  const cancelled = {
    ...service,
    id: 'cancelled-job',
    start_time: '09:00:00',
    end_time: '11:00:00',
    quoted_total: 205,
    ops_customers: { full_name: 'Cancelled Customer' },
    status: 'booked',
  }
  const booked = {
    ...service,
    id: 'booked-job',
    start_time: '11:00:00',
    end_time: '14:00:00',
    quoted_total: 516,
    ops_customers: { full_name: 'Booked Customer' },
  }
  const fetchMock = mockSchedule(1, [cancelled, booked])
  const original = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation(async (url: string, options?: RequestInit) => {
    if (
      url === '/api/admin/ops/appointments/cancelled-job' &&
      options?.method === 'PATCH'
    ) {
      cancelled.status = JSON.parse(String(options.body)).status
      return { ok: true, json: async () => ({ appointment: cancelled }) }
    }
    return original(url, options)
  })
  const { container } = render(<OperationsSchedule />)
  await screen.findByText('Booked Customer')
  const total = (label: string, amount = '$516.00') =>
    within(screen.getByText(label).parentElement!).getByText(amount)
  expect(total('Team Day', '$721.00')).toBeVisible()
  fireEvent.click(
    within(
      container.querySelector<HTMLElement>(
        '[data-appointment-id="cancelled-job"]',
      )!,
    ).getByRole('button', { name: 'Cancel' }),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Cancel quietly' }))
  await waitFor(() => expect(total('Team Day')).toBeVisible())
  expect(total('My Day')).toBeVisible()
  expect(total('Team Week')).toBeVisible()
  expect(
    container.querySelector('[data-appointment-id="cancelled-job"]'),
  ).not.toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: 'Create on 2027-01-08 at 09:00' }),
  ).toBeVisible()
  const history = screen.getByText('Cancelled jobs (1)')
  expect(history.closest('details')).not.toHaveAttribute('open')
  fireEvent.click(history)
  expect(
    within(history.closest('details')!).getByText('Cancelled Customer'),
  ).toBeVisible()
  const restore = within(history.closest('details')!).getByRole('button', {
    name: 'Restore',
  })
  expect(restore).toBeVisible()
  fireEvent.click(restore)
  fireEvent.click(screen.getByRole('button', { name: 'Restore job' }))
  await waitFor(() => expect(total('Team Day', '$721.00')).toBeVisible())
  expect(
    container.querySelector('[data-appointment-id="cancelled-job"]'),
  ).toBeInTheDocument()
  expect(screen.queryByText('Cancelled jobs (1)')).not.toBeInTheDocument()
})

it('uses the status colors for completed and earlier jobs', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-09-08T11:00:00'))
  const service = {
    ...saturdayJob,
    kind: 'service',
    restoration_project_id: null,
    appointment_date: '2026-09-09',
    lead_source_key: 'google_search',
    booking_channel: 'website',
  }
  mockSchedule(1, [
    { ...service, id: 'completed', status: 'completed' },
    { ...service, id: 'cancelled', status: 'cancelled' },
    { ...service, id: 'past-open', appointment_date: '2026-09-07' },
    { ...service, id: 'earlier-today', appointment_date: '2026-09-08' },
    { ...service, id: 'future-open' },
  ])
  const { container } = render(<OperationsSchedule />)

  await screen.findByText('Completed')
  const card = (id: string) =>
    container.querySelector<HTMLElement>(`[data-appointment-id="${id}"]`)!
  expect(card('completed')).toHaveClass('bg-slate-200/95', 'border-slate-400')
  expect(card('cancelled')).not.toBeInTheDocument()
  for (const id of ['completed', 'past-open', 'earlier-today']) {
    expect(card(id).style.backgroundColor).toBe('')
    expect(
      card(id).querySelector<HTMLElement>('[draggable="true"]')?.style
        .backgroundColor,
    ).toBe('')
  }
  expect(card('future-open')).toHaveStyle({ backgroundColor: '#dfefff' })
  expect(screen.getByText('Cancelled jobs (1)')).toBeVisible()
})

describe('schedule slot actions', () => {
  it('keeps the toolbar tiny and places dated vehicle selectors beside technicians', async () => {
    const fetch = mockSchedule(2)
    const original = fetch.getMockImplementation()!
    fetch.mockImplementation(async (url: string) => {
      if (url === '/api/admin/fleet/trackers')
        return {
          ok: true,
          json: async () => ({
            trackers: [{ id: 'van', name: 'Van', enabled: true }],
          }),
        }
      if (url.startsWith('/api/admin/fleet/drivers?'))
        return {
          ok: true,
          json: async () => ({
            vehicles: [
              { id: 'van', name: 'Van' },
              { id: 'truck', name: 'Box Truck' },
            ],
            plans: [],
            defaults: [
              {
                tracker_id: 'van',
                staff_user_id: 'staff-0',
                base_label: 'Home',
                enabled_at: 'now',
              },
            ],
            staff: [
              { id: 'staff-0', display_name: 'David' },
              { id: 'staff-1', display_name: 'Charles' },
            ],
          }),
        }
      return original(url)
    })
    render(<OperationsSchedule />)
    const selectors = await screen.findAllByLabelText(/^Vehicle for Tech 1 on/)
    await waitFor(() => expect(selectors[0]).toHaveValue('van'))
    expect(
      screen.queryByRole('heading', { name: 'Vehicles now' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Save driver for Van' }),
    ).not.toBeInTheDocument()
    expect(
      screen.getAllByRole('button', { name: /^Vehicle plan for/ }).length,
    ).toBeGreaterThan(0)
  })
  it.each([
    { y: 220, top: '232px', transform: '' },
    { y: 650, top: '638px', transform: 'translateY(-100%)' },
  ])('opens next to a single tap at y=$y', async ({ y, top, transform }) => {
    setPhoneViewport()
    vi.stubGlobal('innerWidth', 390)
    vi.stubGlobal('innerHeight', 844)
    params.set('view', 'day')
    mockSchedule(1)
    const { container } = render(<OperationsSchedule />)

    await screen.findByRole('link', { name: /Saturday Customer/ })
    const slot = screen.getByRole('button', {
      name: 'Create on 2026-09-12 at 15:00',
    })
    fireEvent.click(slot, { clientX: 350, clientY: y })

    const menu = screen.getByRole('group', { name: 'Schedule actions' })
    expect(menu.parentElement).toBe(document.body)
    expect(container).not.toContainElement(menu)
    expect(menu).toHaveStyle({ left: '118px', top })
    expect(menu.style.transform).toBe(transform)
    expect(within(menu).getByRole('button', { name: /New job/ })).toBeVisible()
    fireEvent.click(within(menu).getByRole('button', { name: /Block time/ }))

    expect(menu).not.toBeInTheDocument()
    expect(container.querySelector('#block-start-date')).toHaveValue(
      '2026-09-12',
    )
    expect(container.querySelector('#block-start-time')).toHaveValue('15:00')
    expect(container.querySelector('#block-end-time')).toHaveValue('16:00')
  })
})

describe('schedule staff selection', () => {
  it.each([false, true])(
    'shows staff filters and hourly history across calendar views (phone=%s)',
    async (phone) => {
      vi.mocked(window.matchMedia).mockReturnValue({
        matches: phone,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      } as unknown as MediaQueryList)
      params.set('date', '2026-09-09')
      vi.stubGlobal(
        'ResizeObserver',
        class {
          observe() {}
          disconnect() {}
        },
      )
      const jobs = [
        {
          id: 'davids-job',
          staff: 'auth-david',
          name: 'David Job',
          amount: 250,
        },
        {
          id: 'charles-job',
          staff: 'staff-1',
          name: 'Charles Job',
          amount: 350,
        },
        {
          id: 'unassigned-job',
          staff: null,
          name: 'Unassigned Job',
          amount: 75,
        },
      ].map(({ id, staff, name, amount }) => ({
        ...saturdayJob,
        id,
        kind: 'service',
        appointment_date: '2026-09-09',
        assigned_staff_user_id: staff,
        quoted_total: amount,
        ops_customers: { full_name: name, business_name: null },
      }))
      const fetchMock = mockSchedule(2, jobs)
      const original = fetchMock.getMockImplementation()!
      fetchMock.mockImplementation(async (url: string) => {
        if (url === '/api/admin/stats/schedule-efficiency') {
          return {
            ok: true,
            json: async () => ({
              weeks: [
                {
                  startDate: '2026-09-06',
                  revenue: 250,
                  paidHours: 2,
                  laborCost: 62,
                  profitPerHour: 94,
                  provisional: false,
                },
              ],
            }),
          }
        }
        const response = await original(url)
        if (!url.startsWith('/api/admin/ops/schedule?')) return response
        const data = await response.json()
        return {
          ok: true,
          json: async () => ({
            ...data,
            staff: data.staff.map((staff: object, index: number) => ({
              ...staff,
              display_name: index === 0 ? 'David Gonzalez' : 'Charles',
              user_id: index === 0 ? 'auth-david' : 'auth-charles',
            })),
          }),
        }
      })
      const { container } = render(<OperationsSchedule />)
      const picker = await screen.findByRole('group', { name: 'Staff filter' })
      const david = within(picker).getByRole('button', {
        name: 'David Gonzalez',
      })
      const charles = within(picker).getByRole('button', { name: 'Charles' })
      const all = within(picker).getByRole('button', { name: 'All' })
      const dayLanes = () =>
        [...container.querySelectorAll('[data-date-column="2026-09-09"]')].map(
          (lane) => lane.getAttribute('data-staff-lane'),
        )

      expect(david).toHaveAttribute('aria-pressed', 'true')
      expect(dayLanes()).toEqual(['staff-0'])
      expect(screen.getByText('David Job')).toBeVisible()
      expect(screen.queryByText('Charles Job')).not.toBeInTheDocument()
      expect(screen.queryByText('Unassigned Job')).not.toBeInTheDocument()
      expect(await screen.findByText('$94.00/hr')).toBeVisible()
      expect(
        screen.getByText('This week · After labor / paid hour'),
      ).toBeVisible()
      const viewPicker = screen.getByRole('group', { name: 'Calendar view' })
      const dayView = within(viewPicker).queryByRole('button', {
        name: /^day$/i,
      })
      const weekView = within(viewPicker).getByRole('button', {
        name: /^week$/i,
      })
      expect(phone ? dayView : weekView).toHaveAttribute('aria-pressed', 'true')
      if (!phone) {
        expect(dayView).not.toBeInTheDocument()
        expect(
          within(viewPicker).queryByRole('button', { name: /^month$/i }),
        ).not.toBeInTheDocument()
      }
      if (!phone) expect(screen.getByText('David · Week Total')).toBeVisible()
      const efficiency = screen.getByRole('button', {
        name: /David’s hourly efficiency/,
      })
      fireEvent.click(efficiency)
      expect(efficiency).toHaveAttribute('aria-expanded', 'true')
      expect(
        screen.getByRole('region', {
          name: 'David’s hourly efficiency history',
        }),
      ).toHaveTextContent('Last 12 weeks')
      fireEvent.click(efficiency)
      expect(efficiency).toHaveAttribute('aria-expanded', 'false')

      fireEvent.click(weekView)
      expect(screen.getByText('David · Week Total')).toBeVisible()
      fireEvent.click(all)
      expect(dayLanes()).toEqual(['staff-0', 'staff-1'])
      expect(screen.getByText('Charles Job')).toBeVisible()
      expect(screen.getByText('Unassigned Job')).toBeVisible()

      fireEvent.click(charles)
      expect(dayLanes()).toEqual(['staff-1'])
      expect(screen.getByText('Charles Job')).toBeVisible()
      expect(screen.queryByText('David Job')).not.toBeInTheDocument()
      expect(screen.queryByText('Unassigned Job')).not.toBeInTheDocument()

      if (phone) {
        fireEvent.click(screen.getByRole('button', { name: /^Day$/i }))
        expect(dayLanes()).toEqual(['staff-1'])
        fireEvent.click(screen.getByRole('button', { name: /^Month$/i }))
        expect(charles).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(
          screen.getByRole('button', {
            name: 'Open Wednesday, September 9, 2026 · 1 scheduled',
          }),
        )
        expect(dayView).toHaveAttribute('aria-pressed', 'true')
        expect(dayLanes()).toEqual(['staff-1'])
      }
      expect(screen.getByRole('link', { name: /Charles Job/ })).toBeVisible()
      expect(
        screen.queryByRole('link', { name: /David Job/ }),
      ).not.toBeInTheDocument()
    },
  )
})

describe('early schedule hours', () => {
  it('starts at 9 AM by default and reveals 7 AM when toggled', async () => {
    mockSchedule(1)
    render(<OperationsSchedule />)

    await screen.findByRole('link', { name: /Saturday Customer/ })
    const earlyHoursToggle = screen.getByRole('switch', {
      name: 'Show schedule from 7 AM',
    })

    expect(
      within(
        screen.getByRole('group', { name: 'Calendar time controls' }),
      ).getByRole('switch', { name: 'Show schedule from 7 AM' }),
    ).toBe(earlyHoursToggle)
    const primaryActions = screen.getByTestId('schedule-primary-actions')
    expect(within(primaryActions).queryByRole('switch')).not.toBeInTheDocument()
    expect(
      within(primaryActions).getByRole('group', { name: 'Staff filter' }),
    ).toBeInTheDocument()
    expect(earlyHoursToggle).toHaveAttribute('aria-checked', 'false')
    expect(
      screen.queryByRole('button', { name: /at 07:00$/ }),
    ).not.toBeInTheDocument()

    fireEvent.click(earlyHoursToggle)

    expect(earlyHoursToggle).toHaveAttribute('aria-checked', 'true')
    expect(
      screen.getAllByRole('button', { name: /at 07:00$/ }).length,
    ).toBeGreaterThan(0)
  })

  it.each([false, true])(
    'automatically reveals an 8 AM job with its real time (mobile: %s)',
    async (mobile) => {
      vi.mocked(window.matchMedia).mockReturnValue({
        matches: mobile,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      } as unknown as MediaQueryList)
      params.set('view', 'day')
      mockSchedule(1, [{ ...saturdayJob, start_time: '08:00:00' }])
      const { container } = render(<OperationsSchedule />)

      await screen.findByRole('link', { name: /Saturday Customer/ })
      if (!mobile)
        fireEvent.click(screen.getByRole('button', { name: 'Open Saturday' }))
      expect(screen.getByText('08:00 - 11:00')).toBeVisible()
      expect(
        screen.getByRole('switch', { name: 'Show schedule from 7 AM' }),
      ).toHaveAttribute('aria-checked', 'true')
      expect(
        screen.getAllByRole('button', { name: /at 07:00$/ })[0],
      ).toBeVisible()
      fireEvent.click(
        screen.getByRole('switch', { name: 'Show schedule from 7 AM' }),
      )
      expect(
        screen.getAllByRole('button', { name: /at 07:00$/ })[0],
      ).toBeVisible()
      expect(
        container.querySelector('[data-appointment-id="saturday-job"]'),
      ).toHaveStyle({ top: '90px' })
    },
  )

  it('returns to 9 AM on a normal day and restores early hours when navigating back', async () => {
    setPhoneViewport()
    params.set('view', 'day')
    mockSchedule(1, [{ ...saturdayJob, start_time: '08:00:00' }])
    render(<OperationsSchedule />)
    await screen.findByText('08:00 - 11:00')

    fireEvent.click(
      screen.getByText('13', { selector: 'span' }).closest('button')!,
    )
    expect(
      screen.queryByRole('button', { name: /at 07:00$/ }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('switch', { name: 'Show schedule from 7 AM' }),
    ).toHaveAttribute('aria-checked', 'false')

    fireEvent.click(
      screen.getByText('12', { selector: 'span' }).closest('button')!,
    )
    await screen.findByText('08:00 - 11:00')
    expect(
      screen.getByRole('button', { name: /at 07:00$/ }),
    ).toBeInTheDocument()
  })

  it.each([
    { status: 'cancelled' },
    { is_subcontracted: true },
    { parked_at: '2026-09-11T12:00:00Z' },
    { appointment_date: '2026-09-11' },
  ])(
    'keeps 9 AM when an early job is outside the active schedule: %j',
    async (override) => {
      setPhoneViewport()
      params.set('view', 'day')
      const fetchMock = mockSchedule(1, [
        { ...saturdayJob, start_time: '08:00:00', ...override },
      ])
      render(<OperationsSchedule />)
      await waitFor(() => expect(fetchMock).toHaveBeenCalled())
      await screen.findByRole('button', {
        name: 'Create on 2026-09-12 at 09:00',
      })
      expect(
        screen.getByRole('switch', { name: 'Show schedule from 7 AM' }),
      ).toHaveAttribute('aria-checked', 'false')
    },
  )

  it('expands the week for an early job on another technician’s calendar', async () => {
    mockSchedule(2, [
      {
        ...saturdayJob,
        appointment_date: '2026-09-10',
        start_time: '08:00:00',
        assigned_staff_user_id: 'staff-1',
      },
    ])
    render(<OperationsSchedule />)
    expect(await screen.findByText('08:00 - 11:00')).toBeVisible()
    expect(
      screen.getAllByRole('button', { name: /at 07:00$/ }).length,
    ).toBeGreaterThan(0)
  })

  it('reveals jobs even earlier than 7 AM without changing their displayed time', async () => {
    setPhoneViewport()
    params.set('view', 'day')
    mockSchedule(1, [{ ...saturdayJob, start_time: '06:30:00' }])
    render(<OperationsSchedule />)
    expect(await screen.findByText('06:30 - 11:00')).toBeVisible()
    expect(
      screen.getByRole('button', { name: /at 06:00$/ }),
    ).toBeInTheDocument()
  })
})

describe('collapsible weekend schedule', () => {
  it.each([0, 1, 2])(
    'opens and collapses weekends independently with %i staff',
    async (staffCount) => {
      mockSchedule(staffCount)
      const { container } = render(<OperationsSchedule />)
      await screen.findByTitle('1 on Saturday — click to open the day')
      const grid = container.querySelector(
        '[style*="grid-template-columns"]',
      ) as HTMLElement
      const expandedDay = 'minmax(0, 1fr)'
      const collapsedDay = 'clamp(36px, 5%, 56px)'
      const weekdays = `repeat(5, ${expandedDay})`
      const collapsedWeek = `72px ${collapsedDay} ${weekdays} ${collapsedDay}`
      expect(grid.style.minWidth).toBe('')
      expect(grid.style.gridTemplateColumns).toBe(collapsedWeek)
      expect(
        screen.getByRole('button', { name: 'Open Sunday' }),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Open Saturday' }),
      ).toHaveAttribute('aria-expanded', 'false')
      expect(
        screen.getByRole('link', { name: /Saturday Customer/ }),
      ).toHaveAttribute(
        'href',
        '/admin/operations/restoration/restoration-project?visit=saturday-job',
      )

      fireEvent.click(screen.getByRole('button', { name: 'Open Saturday' }))
      expect(grid.style.gridTemplateColumns).toBe(
        `72px ${collapsedDay} ${weekdays} ${expandedDay}`,
      )
      expect(
        screen.getByRole('button', { name: 'Collapse Saturday' }),
      ).toHaveAttribute('aria-expanded', 'true')
      expect(
        screen.getByRole('button', { name: 'Open Sunday' }),
      ).toBeInTheDocument()
      expect(
        container.querySelectorAll('[data-date-column="2026-09-12"]').length,
      ).toBe(Math.max(staffCount, 1))

      fireEvent.click(screen.getByRole('button', { name: 'Open Sunday' }))
      expect(grid.style.gridTemplateColumns).toBe(
        `72px ${expandedDay} ${weekdays} ${expandedDay}`,
      )
      fireEvent.click(screen.getByRole('button', { name: 'Collapse Saturday' }))
      expect(grid.style.gridTemplateColumns).toBe(
        `72px ${expandedDay} ${weekdays} ${collapsedDay}`,
      )
      expect(
        screen.getByRole('button', { name: 'Collapse Sunday' }),
      ).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Collapse Sunday' }))
      expect(grid.style.gridTemplateColumns).toBe(collapsedWeek)
      fireEvent.click(
        screen.getByTitle('1 on Saturday — click to open the day'),
      )
      expect(
        screen.getByRole('button', { name: 'Collapse Saturday' }),
      ).toBeInTheDocument()
    },
  )

  it.each([0, 2])(
    'keeps Saturday fully usable in day view with %i staff',
    async (staffCount) => {
      setPhoneViewport()
      params.set('view', 'week')
      mockSchedule(staffCount)
      const { container } = render(<OperationsSchedule />)
      await screen.findByTitle('1 on Saturday — click to open the day')
      fireEvent.click(screen.getByRole('button', { name: /^day$/i }))
      await waitFor(() =>
        expect(
          screen.queryByRole('button', { name: 'Open Saturday' }),
        ).not.toBeInTheDocument(),
      )
      expect(
        screen.queryByRole('button', { name: 'Collapse Saturday' }),
      ).not.toBeInTheDocument()
      expect(
        screen.queryByTitle('1 on Saturday — click to open the day'),
      ).not.toBeInTheDocument()
      expect(
        container.querySelectorAll('[data-date-column="2026-09-12"]').length,
      ).toBe(Math.max(staffCount, 1))
    },
  )

  it('keeps the collapsed Saturday column as a scheduling drop target', async () => {
    const fetchMock = mockSchedule(2)
    render(<OperationsSchedule />)
    const sliver = await screen.findByTitle(
      '1 on Saturday — click to open the day',
    )
    const drop = createEvent.drop(sliver, {
      dataTransfer: {
        getData: (key: string) =>
          key === 'appointmentId' ? saturdayJob.id : '',
      },
    })
    Object.defineProperties(drop, {
      clientY: { value: 84 },
      clientX: { value: 100 },
    })
    fireEvent(sliver, drop)
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/admin/ops/appointments/saturday-job',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({
            appointment_date: '2026-09-12',
            start_time: '10:00:00',
            assigned_staff_user_id: null,
          }),
        }),
      ),
    )
  })

  it('labels warranty returns without relabeling an ordinary unpaid $0 job', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    )
    mockSchedule(2, [
      {
        ...saturdayJob,
        id: 'warranty-job',
        kind: 'service',
        restoration_project_id: null,
        start_time: '10:00:00',
        end_time: '11:00:00',
        status: 'completed',
        assigned_staff_user_id: 'staff-0',
        lead_source: 'Repeat Customer',
        booking_channel: 'admin',
        service_concern_id: null,
        ops_service_addresses: {
          street_1: '123 Warranty Way',
          city: 'Palmer Lake',
          state: 'CO',
          zip_code: '80133',
        },
        ops_customers: {
          full_name: 'Warranty Customer',
          business_name: null,
        },
        ops_appointment_line_items: [
          {
            id: 'warranty-line',
            name_snapshot: 'Warranty Re-Clean',
            service_catalog_items: { slug: 'warranty-re-clean' },
          },
        ],
        ops_invoices: {
          id: 'warranty-invoice',
          status: 'ready',
          payment_status: 'waived',
          payment_method: null,
          total: 0,
        },
      },
      {
        ...saturdayJob,
        id: 'ordinary-job',
        start_time: '11:00:00',
        end_time: '13:00:00',
        status: 'completed',
        quoted_total: 0,
        lead_source: 'Google',
        booking_channel: 'admin',
        service_concern_id: null,
        ops_customers: {
          full_name: 'Ordinary Customer',
          business_name: null,
        },
        ops_service_addresses: {
          street_1: '456 Main Street',
          city: 'Monument',
          state: 'CO',
          zip_code: '80132',
        },
        ops_appointment_line_items: [
          {
            id: 'ordinary-line',
            name_snapshot: 'Carpet Cleaning',
            service_catalog_items: null,
          },
        ],
        ops_invoices: {
          id: 'ordinary-invoice',
          status: 'ready',
          payment_status: 'unpaid',
          payment_method: null,
          total: 0,
        },
      },
    ])

    const { container } = render(<OperationsSchedule />)

    expect(await screen.findByText('#Warranty clean')).toBeInTheDocument()
    expect(screen.getByText('Unpaid')).toBeInTheDocument()

    const warrantyCard = container.querySelector(
      '[data-warranty-appointment="true"]',
    )
    expect(warrantyCard).toBeInstanceOf(HTMLElement)
    if (!(warrantyCard instanceof HTMLElement)) return

    expect(warrantyCard.style.height).toBe('76px')
    expect(within(warrantyCard).getByText('Warranty Customer')).toBeVisible()
    expect(within(warrantyCard).getByText('#Warranty clean')).toHaveClass(
      'bg-rose-100',
      'text-rose-800',
    )
    expect(within(warrantyCard).getByText('Palmer Lake')).toBeVisible()
    expect(within(warrantyCard).queryByText(/Lead:/)).not.toBeInTheDocument()
    expect(within(warrantyCard).queryByText(/Booked:/)).not.toBeInTheDocument()
    expect(within(warrantyCard).queryByText('$0.00')).not.toBeInTheDocument()
    expect(
      within(warrantyCard).getByRole('link', {
        name: 'Open Warranty Customer warranty clean',
      }),
    ).toHaveAttribute('href', '/admin/operations/invoices/warranty-invoice')
    expect(
      within(warrantyCard).getByRole('button', {
        name: 'Move job to Tech 2',
      }),
    ).toBeVisible()
    expect(
      within(warrantyCard).getByTitle(
        'Drag Warranty Customer to move start time',
      ),
    ).toBeVisible()

    const ordinaryCard = container.querySelector(
      '[data-appointment-id="ordinary-job"]',
    )
    expect(ordinaryCard).toBeInstanceOf(HTMLElement)
    if (!(ordinaryCard instanceof HTMLElement)) return

    expect(ordinaryCard.style.height).toBe('160px')
    expect(within(ordinaryCard).getByText('11:00 - 13:00')).toBeVisible()
    expect(
      within(ordinaryCard).getByText('456 Main Street, Monument'),
    ).toBeVisible()
    expect(within(ordinaryCard).getByText('Carpet Cleaning')).toBeVisible()
    expect(within(ordinaryCard).getByText('Lead: Google')).toBeVisible()
    expect(within(ordinaryCard).getByText('Booked: Admin')).toBeVisible()
  })

  it('shows invoice workflow labels instead of payment status for commercial work', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    )
    mockSchedule(1, [
      {
        ...saturdayJob,
        id: 'saltgrass-job',
        kind: 'service',
        restoration_project_id: null,
        visit_type: null,
        status: 'completed',
        assigned_staff_user_id: 'staff-0',
        ops_customers: {
          full_name: 'Saltgrass Billing',
          business_name: 'Saltgrass Colorado Springs',
          is_commercial: true,
          billing_mode: 'immediate',
        },
        ops_invoices: {
          id: 'saltgrass-invoice',
          status: 'ready',
          payment_status: 'unpaid',
          payment_method: null,
          total: 1049.94,
          quickbooks_invoice_id: '7229',
          ops_invoice_email_deliveries: {
            status: 'sent',
            sent_at: '2026-09-13T01:00:00Z',
          },
        },
      },
      {
        ...saturdayJob,
        id: 'recovery-village-job',
        kind: 'service',
        restoration_project_id: null,
        visit_type: null,
        start_time: '11:00:00',
        end_time: '12:00:00',
        status: 'completed',
        assigned_staff_user_id: 'staff-0',
        ops_customers: {
          full_name: 'Recovery Village Billing',
          business_name: 'Recovery Village',
          is_commercial: true,
          billing_mode: 'monthly_consolidated',
        },
        ops_invoices: null,
      },
    ])

    render(<OperationsSchedule />)

    expect(await screen.findByText('Invoice sent')).toBeInTheDocument()
    expect(screen.getByText('Monthly billing')).toBeInTheDocument()
    expect(screen.queryByText('Unpaid')).not.toBeInTheDocument()
  })
})

describe('commercial estimate scheduling', () => {
  it('offers a dedicated top action and prefilled calendar-cell action', async () => {
    setPhoneViewport()
    params.set('view', 'week')
    mockSchedule(1, [])
    render(<OperationsSchedule />)

    const topAction = await screen.findByRole('link', {
      name: /Commercial Estimate/i,
    })
    expect(topAction).toHaveAttribute('href', '/admin/operations/estimates/new')

    const primaryActions = screen.getByTestId('schedule-primary-actions')
    expect(primaryActions).toHaveClass('grid', 'grid-cols-2', 'w-full')
    expect(
      within(primaryActions).getByRole('link', { name: /Book Job/i }),
    ).toHaveClass('h-11', 'w-full')
    expect(
      within(primaryActions).getByRole('link', {
        name: /Commercial Estimate/i,
      }),
    ).toHaveClass('w-full')
    expect(
      within(primaryActions).getByRole('link', { name: /Water Loss/i }),
    ).toHaveClass('w-full')

    fireEvent.click(screen.getByRole('button', { name: /^day$/i }))
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Create on 2026-09-12 at 10:00',
      }),
    )
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Commercial estimate at this time',
      }),
    )

    expect(router.push).toHaveBeenCalledWith(
      '/admin/operations/estimates/new?date=2026-09-12&time=10%3A00&staff=staff-0',
    )
  })

  it('renders an amber commercial walkthrough card with business, contact, address, technician, and detail link', async () => {
    setPhoneViewport()
    params.set('view', 'week')
    mockSchedule(1, [
      {
        ...saturdayJob,
        id: 'commercial-estimate',
        kind: 'estimate',
        restoration_project_id: null,
        visit_type: null,
        estimate_status: 'draft',
        quoted_total: 0,
        assigned_staff_user_id: 'staff-0',
        ops_customers: {
          full_name: 'Riley Park',
          business_name: 'High Plains Dental',
          phone: '+17195550123',
        },
        ops_service_addresses: {
          street_1: '200 Commerce Dr',
          city: 'Monument',
          state: 'CO',
          zip_code: '80132',
        },
      },
    ])
    render(<OperationsSchedule />)

    await screen.findByTitle('1 on Saturday — click to open the day')
    fireEvent.click(screen.getByRole('button', { name: /^day$/i }))

    const cardLink = await screen.findByRole('link', {
      name: /High Plains Dental/i,
    })
    expect(cardLink).toHaveAttribute(
      'href',
      '/admin/operations/estimates/commercial-estimate',
    )
    expect(cardLink).toHaveTextContent('Commercial walkthrough')
    expect(cardLink).toHaveTextContent('Contact: Riley Park')
    expect(cardLink).toHaveTextContent('200 Commerce Dr, Monument')
    expect(cardLink).toHaveTextContent('Tech: Tech 1')
    expect(cardLink).toHaveTextContent('Draft')
  })
})

describe('unscheduled job details', () => {
  it('expands Heather’s parked job with calendar-consistent services, pricing, and source provenance', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async (url: string, options?: RequestInit) => {
        if (url === '/api/admin/ops/restoration/projects') {
          return { ok: true, json: async () => ({ projects: [] }) }
        }
        if (url === '/api/admin/ops/schedule/parked') {
          return {
            ok: true,
            json: async () => ({
              appointments: [
                {
                  id: 'b0acf440-9c1d-4cb4-a850-dc2ac0e53036',
                  duration_minutes: 120,
                  quoted_total: 240,
                  internal_notes: null,
                  lead_source: 'Repeat Customer',
                  lead_source_key: 'repeat_customer',
                  lead_source_detail: null,
                  original_lead_source: null,
                  booking_channel: 'website',
                  source: 'admin',
                  ops_customers: {
                    full_name: 'Heather Branam',
                    business_name: null,
                    phone: '+13344305671',
                    email: 'houltonbranam@gmail.com',
                  },
                  ops_service_addresses: {
                    street_1: '3830 Range View',
                    street_2: null,
                    city: 'Monument',
                    state: 'CO',
                    zip_code: '80132',
                  },
                  ops_appointment_line_items: [
                    {
                      id: 'room-line',
                      name_snapshot: 'Sasquatch Size Room (200 to 400 Sqft)',
                      quantity: 2,
                      unit_price: 90,
                      line_total: 180,
                      duration_minutes: 60,
                      notes: null,
                    },
                    {
                      id: 'urine-line',
                      name_snapshot: 'Urine Eliminator Treatment',
                      quantity: 2,
                      unit_price: 30,
                      line_total: 60,
                      duration_minutes: 60,
                      notes: null,
                    },
                  ],
                  ops_invoices: {
                    id: '6a37b714-245c-45a4-9e1d-fd0c92100863',
                    invoice_number: 18983,
                    status: 'draft',
                    payment_status: 'unpaid',
                    subtotal: 240,
                    discount_amount: 0,
                    percentage_discount_amount: 0,
                    minimum_charge_adjustment: 0,
                    total: 240,
                  },
                  converted_from_estimate_id: null,
                },
              ],
            }),
          }
        }
        if (url.startsWith('/api/admin/ops/schedule?')) {
          return {
            ok: true,
            json: async () => ({
              appointments: [],
              events: [],
              staff: [],
              currentUserRole: 'owner',
            }),
          }
        }
        return { ok: true, json: async () => ({ templates: [] }) }
      })
    vi.stubGlobal('fetch', fetchMock)

    render(<OperationsSchedule />)

    const tray = await screen.findByRole('button', { name: 'Unscheduled · 1' })
    expect(tray).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: 'Details' })).toBeNull()
    fireEvent.click(tray)
    expect(tray).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Heather Branam')).toBeVisible()
    expect(screen.getByText(/needs a date · 2 hr/)).toBeVisible()
    expect(
      screen.queryByText('Sasquatch Size Room (200 to 400 Sqft)'),
    ).not.toBeInTheDocument()

    const detailsButton = screen.getByRole('button', { name: 'Details' })
    fireEvent.click(detailsButton)

    const panel = screen.getByRole('region', {
      name: 'Details for Heather Branam',
    })
    expect(detailsButton).toHaveAttribute('aria-expanded', 'true')
    expect(within(panel).getByText(/2 × Sasquatch Size Room/)).toBeVisible()
    expect(within(panel).getByText('$90.00 each · 1 hr')).toBeVisible()
    expect(within(panel).getByText('$180.00')).toBeVisible()
    expect(
      within(panel).getByText(/2 × Urine Eliminator Treatment/),
    ).toBeVisible()
    expect(within(panel).getByText('$30.00 each · 1 hr')).toBeVisible()
    expect(within(panel).getByText('$60.00')).toBeVisible()
    expect(within(panel).getByText('No discount')).toBeVisible()
    expect(within(panel).getByText('No adjustment')).toBeVisible()
    expect(within(panel).getByText('Repeat Customer · Website')).toBeVisible()
    expect(within(panel).getByText('Unknown — not recorded')).toBeVisible()
    expect(
      within(panel).getByRole('link', { name: 'Invoice #18983 · draft' }),
    ).toHaveAttribute(
      'href',
      '/admin/operations/invoices/6a37b714-245c-45a4-9e1d-fd0c92100863',
    )
    expect(
      within(panel).getByRole('link', { name: 'Open full job' }),
    ).toHaveAttribute(
      'href',
      '/admin/operations/appointments/b0acf440-9c1d-4cb4-a850-dc2ac0e53036',
    )
    expect(
      fetchMock.mock.calls.every(
        (call) => !call[1]?.method || call[1].method === 'GET',
      ),
    ).toBe(true)

    fireEvent.click(detailsButton)
    expect(
      screen.queryByRole('region', { name: 'Details for Heather Branam' }),
    ).not.toBeInTheDocument()
  })
})

describe('unscheduled job deletion', () => {
  it('deletes a parked job without a confirmation or customer notification', async () => {
    const confirmMock = vi.fn()
    vi.stubGlobal('confirm', confirmMock)
    const fetchMock = vi
      .fn()
      .mockImplementation(async (url: string, options?: RequestInit) => {
        if (
          url ===
            '/api/admin/ops/appointments/parked-job?notify_customer=false' &&
          options?.method === 'DELETE'
        ) {
          return { ok: true, json: async () => ({ success: true }) }
        }
        if (url === '/api/admin/ops/restoration/projects') {
          return { ok: true, json: async () => ({ projects: [] }) }
        }
        if (url === '/api/admin/ops/schedule/parked') {
          return {
            ok: true,
            json: async () => ({
              appointments: [
                {
                  id: 'parked-job',
                  duration_minutes: 60,
                  ops_customers: {
                    full_name: 'Judy Brown',
                    business_name: null,
                  },
                  ops_service_addresses: {
                    street_1: '7711 Barkway Ct',
                    city: 'Lone Tree',
                  },
                },
              ],
            }),
          }
        }
        if (url.startsWith('/api/admin/ops/schedule?')) {
          return {
            ok: true,
            json: async () => ({
              appointments: [],
              events: [],
              staff: [],
              currentUserRole: 'owner',
            }),
          }
        }
        return { ok: true, json: async () => ({ templates: [] }) }
      })
    vi.stubGlobal('fetch', fetchMock)

    render(<OperationsSchedule />)

    fireEvent.click(
      await screen.findByRole('button', { name: 'Unscheduled · 1' }),
    )
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Delete Judy Brown from unscheduled jobs',
      }),
    )

    await waitFor(() =>
      expect(screen.queryByText('Judy Brown')).not.toBeInTheDocument(),
    )
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/ops/appointments/parked-job?notify_customer=false',
      { method: 'DELETE' },
    )
    expect(confirmMock).not.toHaveBeenCalled()
  })
})

describe('unscheduled customer contact', () => {
  function setup(
    contact = {
      phone: '+1 (555) 555-0100',
      email: 'judy@example.test',
      blocked: false,
      emailOptOut: false,
    },
  ) {
    const fetchMock = mockSchedule(1, [])
    const original = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/admin/ops/restoration/projects')
        return { ok: true, json: async () => ({ projects: [] }) }
      if (url === '/api/admin/ops/schedule/parked')
        return {
          ok: true,
          json: async () => ({
            appointments: [
              {
                id: 'parked-job',
                duration_minutes: 120,
                contact,
                ops_customers: { full_name: 'Judy Brown', business_name: null },
                ops_service_addresses: {
                  street_1: '7711 Barkway Ct',
                  city: 'Lone Tree',
                },
              },
            ],
          }),
        }
      return original(url)
    })
    render(<OperationsSchedule />)
    return fetchMock
  }
  it('opens contact choices without arming a booking, then explicitly places the existing job', async () => {
    const fetchMock = setup()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Unscheduled · 1' }),
    )
    fireEvent.click(
      screen.getByRole('button', { name: /Judy Brown.*needs a date/ }),
    )
    const panel = screen.getByRole('region', { name: 'Contact Judy Brown' })
    expect(
      within(panel).getByRole('link', { name: 'Call Judy Brown' }),
    ).toHaveAttribute('href', 'tel:+15555550100')
    expect(
      within(panel).getByRole('link', { name: 'Text Judy Brown' }),
    ).toHaveAttribute('href', '/admin/conversations?phone=%2B15555550100')
    expect(
      within(panel).getByRole('link', { name: 'Email Judy Brown' }),
    ).toHaveAttribute('href', 'mailto:judy@example.test')
    expect(screen.queryByText(/Placing:/)).not.toBeInTheDocument()
    expect(
      fetchMock.mock.calls.every(
        (call) => !call[1]?.method || call[1].method === 'GET',
      ),
    ).toBe(true)
    fireEvent.click(
      within(panel).getByRole('button', { name: 'Place on calendar' }),
    )
    expect(screen.getByText(/Placing: Judy Brown/)).toBeVisible()
    const tray = screen.getByRole('button', { name: 'Unscheduled · 1' })
    fireEvent.click(tray)
    expect(tray).toHaveAttribute('aria-expanded', 'false')
    expect(
      screen.getByText(/Placing: Judy Brown.*tap a calendar slot/),
    ).toBeVisible()
    expect(
      screen.queryByRole('region', { name: 'Contact Judy Brown' }),
    ).not.toBeInTheDocument()
  })
  it('hides contact actions for a blacklisted customer without removing scheduling controls', async () => {
    setup({
      phone: '+15555550100',
      email: 'judy@example.test',
      blocked: true,
      emailOptOut: false,
    })
    fireEvent.click(
      await screen.findByRole('button', { name: 'Unscheduled · 1' }),
    )
    fireEvent.click(
      screen.getByRole('button', { name: /Judy Brown.*needs a date/ }),
    )
    const panel = screen.getByRole('region', { name: 'Contact Judy Brown' })
    expect(within(panel).queryByRole('link')).not.toBeInTheDocument()
    expect(within(panel).getByText(/customer is blacklisted/)).toBeVisible()
    expect(
      within(panel).getByRole('button', { name: 'Place on calendar' }),
    ).toBeEnabled()
  })
  it('respects email suppression while keeping the phone actions available', async () => {
    setup({
      phone: '+15555550100',
      email: 'judy@example.test',
      blocked: false,
      emailOptOut: true,
    })
    fireEvent.click(
      await screen.findByRole('button', { name: 'Unscheduled · 1' }),
    )
    fireEvent.click(
      screen.getByRole('button', { name: /Judy Brown.*needs a date/ }),
    )
    const panel = screen.getByRole('region', { name: 'Contact Judy Brown' })
    expect(
      within(panel).queryByRole('link', { name: 'Email Judy Brown' }),
    ).not.toBeInTheDocument()
    expect(
      within(panel).getByRole('link', { name: 'Call Judy Brown' }),
    ).toBeVisible()
    fireEvent.click(
      within(panel).getByRole('button', { name: 'Close contact' }),
    )
    expect(
      screen.queryByRole('region', { name: 'Contact Judy Brown' }),
    ).not.toBeInTheDocument()
  })
})
