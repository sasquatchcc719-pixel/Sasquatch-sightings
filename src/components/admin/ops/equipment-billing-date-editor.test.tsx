import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { EquipmentBillingDateEditor } from './equipment-billing-date-editor'

describe('EquipmentBillingDateEditor', () => {
  it('saves an explicit out date and confirms that the bill refreshed', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(true)

    render(
      <EquipmentBillingDateEditor
        id="equipment-dates-dhm"
        code="DHM>"
        units={1}
        placedOn="2026-09-11"
        removedOn={null}
        onSave={onSave}
      />,
    )

    await user.type(screen.getByLabelText('DHM> out date'), '2026-09-14')
    await user.click(screen.getByRole('button', { name: 'Save dates' }))

    expect(onSave).toHaveBeenCalledWith('2026-09-11', '2026-09-14')
    expect(
      screen.getByText('Dates saved. The running bill has been refreshed.'),
    ).toBeInTheDocument()
  })

  it('keeps a running batch open until an out date is saved', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(true)
    render(
      <EquipmentBillingDateEditor
        id="equipment-dates-dry"
        code="DRY"
        units={7}
        placedOn="2026-12-30"
        removedOn={null}
        onSave={onSave}
      />,
    )

    const out = screen.getByLabelText('DRY out date')
    expect(out).toHaveValue('')
    expect(screen.getByText('Still running')).toBeInTheDocument()
    expect(screen.getByText(/all 7 units/)).toBeInTheDocument()
    await user.type(out, '2026-12-31')
    expect(screen.queryByText('Still running')).not.toBeInTheDocument()
    await user.clear(out)
    expect(screen.getByText('Still running')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save dates' })).toBeDisabled()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('blocks an out date before the in date', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(true)

    render(
      <EquipmentBillingDateEditor
        id="equipment-dates-dhm"
        code="DHM>"
        units={1}
        placedOn="2026-09-11"
        removedOn={null}
        onSave={onSave}
      />,
    )

    await user.type(screen.getByLabelText('DHM> out date'), '2026-09-10')

    expect(
      screen.getByText('Out date cannot be before the in date.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save dates' })).toBeDisabled()
  })
})
