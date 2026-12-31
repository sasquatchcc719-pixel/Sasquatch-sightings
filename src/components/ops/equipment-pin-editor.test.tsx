// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { EquipmentPinEditor } from './equipment-pin-editor'

function editor(code = 'DRY') {
  const onUnassign = vi.fn().mockResolvedValue(true)
  const onPull = vi.fn().mockResolvedValue(true)
  const onClose = vi.fn()
  render(
    <EquipmentPinEditor
      equipment={{
        id: 'unit',
        catalog_code: code,
        placed_at: '2026-12-28T12:00:00Z',
        removed_at: null,
      }}
      label={code}
      visitLabel="Dec 30"
      readings={[]}
      roomAirGpp={null}
      busy={false}
      onLogOutlet={vi.fn()}
      onUnassign={onUnassign}
      onPull={onPull}
      onClose={onClose}
    />,
  )
  return { onUnassign, onPull, onClose }
}

const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }))

describe('equipment pin actions', () => {
  it.each(['DRY', 'DHM>>', 'AS'])(
    'returns %s to the tray without pulling it',
    async (code) => {
      const { onUnassign, onPull, onClose } = editor(code)
      click('Unassign')
      await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
      expect(onUnassign).toHaveBeenCalledOnce()
      expect(onPull).not.toHaveBeenCalled()
    },
  )

  it('only ends the rental after confirming the visit date', async () => {
    const { onUnassign, onPull, onClose } = editor()
    click('Pull equipment')
    expect(screen.getByText(/Dec 30/)).toBeTruthy()
    click('Cancel')
    expect(onPull).not.toHaveBeenCalled()
    click('Pull equipment')
    click('Confirm pull')
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(onPull).toHaveBeenCalledOnce()
    expect(onUnassign).not.toHaveBeenCalled()
  })

  it('keeps the editor open after a failed return', async () => {
    const { onUnassign, onPull, onClose } = editor()
    onUnassign.mockResolvedValueOnce(false)
    click('Unassign')
    expect((await screen.findByRole('alert')).textContent).toMatch(/Try again/)
    expect(onClose).not.toHaveBeenCalled()
    expect(onPull).not.toHaveBeenCalled()
  })
})
