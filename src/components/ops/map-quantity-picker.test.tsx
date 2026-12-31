import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { LineCandidateRow } from './line-candidate-row'
import { MapQuantityPicker, SavedQuantity } from './map-quantity-picker'
import { measuredRooms } from '@/lib/ops/restoration-map-quantity'

const areas = [
  {
    id: 'bed',
    name: 'Bedroom',
    floor_sqft: 187.7,
    plan_perimeter_ft: 54.76,
    geometry: null,
  },
  {
    id: 'bath',
    name: 'Bathroom',
    floor_sqft: 80,
    plan_perimeter_ft: 36.25,
    geometry: null,
  },
]
const rooms = measuredRooms(areas, 'SF')
it.each(['TRID', 'TRIDA'])(
  'requires actual casing length for %s instead of defaulting to room perimeter',
  async (code) => {
    const user = userEvent.setup()
    const onAdd = vi.fn()
    render(
      <LineCandidateRow
        code={code}
        unit="LF"
        label="Trim - Detach"
        unitPrice={1.12}
        rooms={measuredRooms(areas, 'LF')}
        defaultQuantity={null}
        onAdd={onAdd}
      />,
    )
    expect(screen.getByRole('spinbutton')).toHaveValue(null)
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled()
    await user.type(screen.getByRole('spinbutton'), '14')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(onAdd).toHaveBeenCalledWith(14, undefined, null)
  },
)

const base = {
  code: 'PAD',
  label: 'Remove pad',
  unitPrice: 1.25,
  unit: 'SF',
  rooms,
  defaultQuantity: null,
}

it('links the chosen rooms and treats even a matching typed quantity as manual', async () => {
  const user = userEvent.setup()
  const onAdd = vi.fn(),
    onDraft = vi.fn()
  const view = render(
    <LineCandidateRow {...base} onAdd={onAdd} onDraft={onDraft} />,
  )
  await user.click(screen.getByRole('button', { name: /Rooms for/ }))
  await user.click(screen.getByRole('checkbox', { name: /Bathroom/ }))
  expect(onDraft).toHaveBeenLastCalledWith(187.7, ['bed'])
  await user.click(screen.getByRole('button', { name: 'Add' }))
  expect(onAdd).toHaveBeenCalledWith(187.7, undefined, ['bed'])
  view.rerender(
    <LineCandidateRow
      {...base}
      rooms={[{ ...rooms[0], quantity: 193 }, rooms[1]]}
      onAdd={onAdd}
      onDraft={onDraft}
    />,
  )
  const input = screen.getByRole('spinbutton')
  expect(input).toHaveValue(193)
  await user.clear(input)
  await user.type(input, '193')
  await user.click(screen.getByRole('button', { name: 'Add' }))
  expect(onAdd).toHaveBeenLastCalledWith(193, undefined, null)
  expect(onDraft).toHaveBeenLastCalledWith(193, null)
})

it('keeps spoken values fixed and supports reconnecting multiple rooms', async () => {
  const user = userEvent.setup(),
    onAdd = vi.fn(),
    onChange = vi.fn()
  const view = render(
    <LineCandidateRow {...base} defaultQuantity={45} onAdd={onAdd} />,
  )
  await user.click(screen.getByRole('button', { name: 'Add' }))
  expect(onAdd).toHaveBeenCalledWith(45, undefined, null)
  view.rerender(
    <MapQuantityPicker
      saved
      rooms={measuredRooms(areas, 'LF')}
      ids={null}
      unit="LF"
      label="Baseboard"
      onChange={onChange}
    />,
  )
  await user.click(screen.getByRole('button', { name: /Rooms for/ }))
  for (const box of screen.getAllByRole('checkbox')) await user.click(box)
  expect(onChange).not.toHaveBeenCalled()
  await user.click(screen.getByText('Use 91.01 LF'))
  expect(onChange).toHaveBeenCalledWith(['bed', 'bath'])
})

it('uses rectangular dimensions for older rooms and skips unmeasured rooms', () => {
  const old = {
    ...areas[0],
    floor_sqft: null,
    plan_perimeter_ft: null,
    geometry: { length_ft: 10, width_ft: 9 },
  }
  expect(measuredRooms([old], 'SF')[0].quantity).toBe(90)
  expect(measuredRooms([old], 'LF')[0].quantity).toBe(38)
  expect(measuredRooms([{ ...old, geometry: null }], 'SF')).toEqual([])
  expect(measuredRooms([old], 'EA')).toEqual([])
})

it('only detaches on deliberate entry, including when retyping the same quantity', async () => {
  const user = userEvent.setup()
  const save = vi.fn().mockResolvedValue(true)
  const { rerender } = render(
    <SavedQuantity label="Pad" quantity={88} onSave={save} />,
  )
  const input = screen.getByRole('spinbutton')
  await user.click(input)
  await user.tab()
  expect(save).not.toHaveBeenCalled()
  rerender(<SavedQuantity label="Pad" quantity={85} onSave={save} />)
  expect(input).toHaveValue(85)
  await user.clear(input)
  await user.type(input, '85')
  await user.tab()
  expect(save).toHaveBeenCalledWith(85)
})

it('previews planned fan charges but sends only physical units to Work and leaves quotes separate', async () => {
  const user = userEvent.setup()
  const onAdd = vi.fn()
  const fan = { code: 'DRY', label: 'Air mover', unit: 'EA', unitPrice: 24.50, defaultQuantity: 7, onAdd }
  const view = render(<LineCandidateRow {...fan} />)
  expect(screen.getByText(/Off map tray/)).toBeVisible()
  expect(screen.getByText(/514.50/)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Add' }))
  expect(onAdd).toHaveBeenCalledWith(7, undefined, null)
  const input = screen.getByRole('spinbutton')
  await user.clear(input)
  await user.type(input, '1.5')
  expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled()
  view.rerender(<LineCandidateRow key="quote" {...fan} daily defaultDays={2} />)
  expect(screen.queryByText(/Off map tray/)).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Add' }))
  expect(onAdd).toHaveBeenLastCalledWith(14, { units: 7, days: 2 }, null)
})
