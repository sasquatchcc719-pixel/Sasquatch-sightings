import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppointmentDetail } from './appointment-detail'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))
vi.mock('@/lib/ops/arrival', () => ({
  geocodeAddress: vi.fn().mockResolvedValue(null),
  distanceMeters: vi.fn(),
  ARRIVAL_THRESHOLD_METERS: 100,
}))

const appointment = {
  id: 'job-1',
  kind: 'service',
  updated_at: '2026-10-16T14:22:03.141+00:00',
  appointment_date: '2026-10-15',
  start_time: '12:00:00',
  end_time: '15:00:00',
  assigned_staff_user_id: 'david',
  status: 'booked',
  payment_status: 'unpaid',
  ops_customers: { full_name: 'Test Customer' },
  ops_appointment_line_items: [],
}
let loaded: typeof appointment & {
  on_my_way_at?: string
  completed_at?: string
}
let canOverride = true
let saved: Record<string, unknown> | null
let saveError: string | null

beforeEach(() => {
  canOverride = true
  loaded = { ...appointment }
  saved = null
  saveError = null
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/recurring-link-options')) {
        return Response.json({ templates: [] })
      }
      if (url === '/api/public/lead-sources') {
        return Response.json({ options: [] })
      }
      if (init?.method === 'PATCH') {
        saved = JSON.parse(String(init.body))
        return saveError
          ? Response.json({ error: saveError }, { status: 409 })
          : Response.json({
              appointment: {
                ...loaded,
                ...saved,
                ...(saved?.job_times ? { status: 'completed' } : {}),
              },
            })
      }
      return Response.json({
        appointment: { ...loaded, ...(saveError ? {} : saved) },
        staff: [
          { id: 'david', display_name: 'David' },
          { id: 'charles', display_name: 'Charles' },
        ],
        can_override_conflict: canOverride,
      })
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('AppointmentDetail scheduling', () => {
  it('loads the assigned technician and saves reassignment with the new date', async () => {
    render(<AppointmentDetail appointmentId="job-1" />)
    const technician = await screen.findByLabelText('Technician')
    expect(technician).toHaveValue('david')
    fireEvent.change(technician, { target: { value: 'charles' } })
    fireEvent.change(screen.getByLabelText('Date'), {
      target: { value: '2026-10-16' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save Job' }))
    await waitFor(() =>
      expect(saved).toMatchObject({
        assigned_staff_user_id: 'charles',
        appointment_date: '2026-10-16',
        allow_conflict: false,
      }),
    )
    expect(await screen.findByText('Job saved.')).toBeInTheDocument()
    expect(technician).toHaveValue('charles')
  })

  it('lets an admin opt into double booking after a conflict without losing edits', async () => {
    saveError = 'Appointment overlaps an active appointment.'
    render(<AppointmentDetail appointmentId="job-1" />)
    fireEvent.change(await screen.findByLabelText('Technician'), {
      target: { value: 'charles' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save Job' }))
    expect(await screen.findByText(saveError)).toBeInTheDocument()
    expect(screen.queryByText('Job saved.')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Technician')).toHaveValue('charles')
    saveError = null
    fireEvent.click(screen.getByLabelText('Allow double booking'))
    fireEvent.click(screen.getByRole('button', { name: 'Save Job' }))
    await waitFor(() =>
      expect(saved).toMatchObject({
        assigned_staff_user_id: 'charles',
        allow_conflict: true,
      }),
    )
    expect(await screen.findByText('Job saved.')).toBeInTheDocument()
    expect(screen.getByLabelText('Allow double booking')).not.toBeChecked()
  })

  it('allows clearing the technician and hides overrides from other roles', async () => {
    canOverride = false
    render(<AppointmentDetail appointmentId="job-1" />)
    fireEvent.change(await screen.findByLabelText('Technician'), {
      target: { value: '' },
    })
    expect(
      screen.queryByLabelText('Allow double booking'),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Close With Actual Times' }),
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save Job' }))
    await waitFor(() =>
      expect(saved).toMatchObject({ assigned_staff_user_id: null }),
    )
  })
})

describe('AppointmentDetail job times', () => {
  it('closes an open job with the manually entered Mountain Time finish', async () => {
    loaded.status = 'on_my_way'
    loaded.on_my_way_at = '2026-10-15T18:05:23.612Z'
    render(<AppointmentDetail appointmentId="job-1" />)
    fireEvent.click(
      await screen.findByRole('button', { name: 'Close With Actual Times' }),
    )
    expect(screen.getByLabelText('On My Way (optional)')).toHaveValue(
      '2026-10-15T12:05',
    )
    expect(screen.getByLabelText('Completed At')).toHaveValue('')
    fireEvent.change(screen.getByLabelText('Completed At'), {
      target: { value: '2026-10-15T13:45' },
    })
    fireEvent.click(
      screen.getByRole('button', { name: 'Save Times and Close' }),
    )
    expect(
      await screen.findByText('Job closed. Times saved in Stats.'),
    ).toBeInTheDocument()
    expect(saved).toEqual({
      job_times: {
        expected_updated_at: '2026-10-16T14:22:03.141+00:00',
        completed_local: '2026-10-15T13:45',
      },
    })
    expect(screen.getByLabelText('Status')).toHaveValue('completed')
  })

  it('edits a completed job and retains the draft when a newer save conflicts', async () => {
    loaded.status = 'completed'
    loaded.completed_at = '2026-10-16T14:22:03.141Z'
    saveError = 'This job changed while you were editing.'
    render(<AppointmentDetail appointmentId="job-1" />)
    fireEvent.click(
      await screen.findByRole('button', { name: 'Edit Job Times' }),
    )
    expect(screen.getByLabelText('Completed At')).toHaveValue(
      '2026-10-16T08:22',
    )
    fireEvent.change(screen.getByLabelText('On My Way (optional)'), {
      target: { value: '2026-10-15T12:15' },
    })
    fireEvent.change(screen.getByLabelText('Completed At'), {
      target: { value: '2026-10-15T13:50' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save Job Times' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(saveError)
    expect(screen.getByLabelText('Completed At')).toHaveValue(
      '2026-10-15T13:50',
    )
    expect(saved).toEqual({
      job_times: {
        expected_updated_at: '2026-10-16T14:22:03.141+00:00',
        on_my_way_local: '2026-10-15T12:15',
        completed_local: '2026-10-15T13:50',
      },
    })
  })
})
