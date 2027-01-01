import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { AirReadingsCard, MapAirReadings, type AirReading } from './air-readings-card'

const air = (
  role: AirReading['role'],
  temp_f: number,
  rh_pct: number,
  visit = 'first',
): AirReading => ({
  id: role + visit,
  appointment_id: visit,
  role,
  location: role!,
  equipment_placement_id: null,
  temp_f,
  rh_pct,
  reading_status: 'measured',
  taken_at: '2026-12-30T16:00:00Z',
})
const sample = [
  air('affected', 72, 58),
  air('unaffected', 72, 45),
  air('dehu_outlet', 75, 25),
  air('outside', 40, 59),
]
const props = {
  readings: sample,
  activeVisitId: 'first',
  visitIds: ['first', 'second', 'third'],
  visitLabel: 'Mitigation',
  busy: false,
  onLog: vi.fn(),
  onEdit: vi.fn(),
  onRemove: vi.fn(),
}

it('shows the compact comparisons, with explanations and full labels on demand', async () => {
  const user = userEvent.setup()
  render(<AirReadingsCard {...props} />)
  for (const text of ['35.7 GPP', '+15.4 GPP', '46.4 GPP drier']) {
    expect(screen.getByText(text)).toBeVisible()
  }
  const row = screen.getByText('Grain depression').closest('details')!
  expect(row.open).toBe(false)
  await user.click(screen.getByText('Grain depression'))
  expect(row.open).toBe(true)
  expect(row).toHaveTextContent(/67.8.*32.1/)
  expect(document.body).not.toHaveTextContent(/opening up|above the dry goal/i)
})

it('uses two distinct visits, excludes practice values and never carries a trend into an empty visit', () => {
  const readings = [
    ...sample,
    { ...air('affected', 72, 54), id: 'again' },
    air('affected', 72, 45, 'second'),
    { ...air('affected', 90, 80, 'third'), reading_status: 'test' as const },
  ]
  const view = render(<AirReadingsCard {...props} readings={readings} />)
  expect(screen.queryByText('Drying trend')).toBeNull()
  view.rerender(
    <AirReadingsCard {...props} activeVisitId="second" readings={readings} />,
  )
  expect(screen.getByText(/↓ .* GPP/)).toBeVisible()
  view.rerender(
    <AirReadingsCard {...props} activeVisitId="third" readings={readings} />,
  )
  expect(screen.queryByText(/↓ .* GPP/)).toBeNull()
  expect(screen.queryByText('Grain depression')).toBeNull()
})

it('saves an unavailable location without dummy numbers and retains it on failure', async () => {
  const user = userEvent.setup()
  const onLog = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  render(<AirReadingsCard {...props} readings={[]} onLog={onLog} />)
  await user.selectOptions(screen.getByLabelText('Where'), 'outside')
  await user.selectOptions(screen.getByLabelText('Status'), 'unavailable')
  await user.type(screen.getByLabelText('Label'), 'Deck')
  await user.click(screen.getByRole('button', { name: 'Log' }))
  expect(onLog).toHaveBeenCalledWith({
    role: 'outside',
    location: 'Deck',
    reading_status: 'unavailable',
    temp_f: null,
    rh_pct: null,
  })
  expect(screen.getByLabelText('Label')).toHaveValue('Deck')
  await user.click(screen.getByRole('button', { name: 'Log' }))
  expect(screen.getByLabelText('Label')).toHaveValue('')
  expect(screen.getByLabelText('Status')).toHaveValue('measured')
})

it('can correct a gap in place with a real zero and rejects empty fields', async () => {
  const user = userEvent.setup()
  const onEdit = vi.fn().mockResolvedValue(true)
  render(
    <AirReadingsCard
      {...props}
      onEdit={onEdit}
      readings={[
        {
          ...sample[3],
          reading_status: 'unavailable',
          temp_f: null,
          rh_pct: null,
        },
      ]}
    />,
  )
  const row = document.querySelector('details')!
  await user.click(within(row).getByText('Outside'))
  await user.selectOptions(
    within(row).getByLabelText('Edit status'),
    'measured',
  )
  const save = within(row).getByRole('button', { name: 'Save' })
  expect(save).toBeDisabled()
  await user.type(within(row).getByLabelText('Edit temperature'), '0')
  await user.type(within(row).getByLabelText('Edit humidity'), '45')
  await user.click(save)
  expect(onEdit).toHaveBeenCalledWith('outsidefirst', {
    reading_status: 'measured',
    temp_f: 0,
    rh_pct: 45,
  })
})

it('logs outside air from the map for the selected visit and retains values after a failure', async () => {
  const user = userEvent.setup()
  const onLog = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  render(<MapAirReadings {...props} activeVisitId="second" onLog={onLog} />)
  await user.click(screen.getByRole('button', { name: 'Air readings' }))
  await user.click(screen.getByRole('button', { name: 'Outside' }))
  await user.type(screen.getByLabelText('Temperature'), '37')
  await user.type(screen.getByLabelText('Relative humidity'), '50')
  await user.click(screen.getByRole('button', { name: 'Log' }))
  expect(screen.getByRole('alert')).toHaveTextContent('Your entry is still here.')
  expect(screen.getByLabelText('Temperature')).toHaveValue(37)
  await user.click(screen.getByRole('button', { name: 'Log' }))
  expect(onLog).toHaveBeenLastCalledWith({
    role: 'outside', location: '', reading_status: 'measured', temp_f: 37, rh_pct: 50,
  })
  expect(screen.getByRole('button', { name: 'Air readings' })).toBeVisible()
})

it('edits the selected visit’s existing map air reading in place', async () => {
  const user = userEvent.setup()
  const onEdit = vi.fn().mockResolvedValue(true)
  const onLog = vi.fn()
  render(<MapAirReadings {...props} activeVisitId="second" onEdit={onEdit} onLog={onLog}
    readings={[...sample, air('unaffected', 68, 32, 'second')]} />)
  await user.click(screen.getByRole('button', { name: 'Air readings' }))
  await user.click(screen.getByRole('button', { name: 'Unaffected' }))
  expect(screen.getByLabelText('Edit temperature')).toHaveValue(68)
  expect(screen.getByLabelText('Edit humidity')).toHaveValue(32)
  await user.clear(screen.getByLabelText('Edit humidity'))
  await user.type(screen.getByLabelText('Edit humidity'), '33')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(onEdit).toHaveBeenCalledWith('unaffectedsecond', {
    reading_status: 'measured', temp_f: 68, rh_pct: 33,
  })
  expect(onLog).not.toHaveBeenCalled()
})

it('shows each ambient reading at a glance using the selected visit’s latest logged values', () => {
  const readings = [
    ...sample,
    air('affected', 72, 54, 'second'),
    air('unaffected', 72, 45, 'second'),
    air('outside', 40, 59, 'second'),
    { ...air('outside', 90, 80, 'second'), id: 'outside-test', reading_status: 'test' as const },
    air('affected', 95, 85, 'third'),
  ]
  const view = render(<MapAirReadings {...props} activeVisitId="second" readings={readings} />)
  const summary = screen.getByLabelText('Logged air readings for this visit')
  expect(within(summary).getByText('Affected')).toBeVisible()
  expect(within(summary).getByText(/72°F · 54% RH · .* GPP/)).toBeVisible()
  expect(within(summary).getByText('Unaffected')).toBeVisible()
  expect(within(summary).getByText('72°F · 45% RH · 52.4 GPP')).toBeVisible()
  expect(within(summary).getByText('Outside')).toBeVisible()
  expect(within(summary).getByText('40°F · 59% RH · 21.4 GPP')).toBeVisible()
  expect(within(summary).queryByText(/Dehu|90°F|95°F/)).toBeNull()

  view.rerender(<MapAirReadings {...props} activeVisitId="third" readings={readings} />)
  expect(within(summary).getByText(/95°F · 85% RH/)).toBeVisible()
  expect(within(summary).queryByText('Outside')).toBeNull()
})

it('shows unavailable and test-only statuses without presenting them as measurements', () => {
  const readings: AirReading[] = [
    { ...air('outside', 0, 0), reading_status: 'unavailable', temp_f: null, rh_pct: null },
    { ...air('unaffected', 72, 45), reading_status: 'test' },
  ]
  render(<MapAirReadings {...props} readings={readings} />)
  const summary = screen.getByLabelText('Logged air readings for this visit')
  expect(within(summary).getByText('Unavailable')).toBeVisible()
  expect(within(summary).getByText('Test only')).toBeVisible()
  expect(within(summary).queryByText(/GPP|% RH/)).toBeNull()
})
