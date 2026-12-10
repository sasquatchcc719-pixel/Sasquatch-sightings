import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { StudioWorkspace } from './StudioWorkspace'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

const project = 'e8e2db47-a971-478f-b56e-f178f4005a28'

it('opens the media library, preview and timeline before there are any files or draft', () => {
  render(
    <StudioWorkspace
      project={project}
      files={[]}
      busy={false}
      render={vi.fn()}
    />,
  )
  expect(screen.getByRole('region', { name: 'Media library' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Upload media' })).toBeEnabled()
  expect(
    screen.getByRole('region', { name: 'Source preview' }),
  ).toHaveTextContent('No clip selected')
  expect(
    screen.getByRole('region', { name: 'Edit timeline' }),
  ).toHaveTextContent('Add media to the timeline')
  expect(screen.getByRole('button', { name: 'Render preview' })).toBeDisabled()
})

it('previews private project media, arranges photos and renders the chosen timeline without an automatic draft', () => {
  const renderCut = vi.fn()
  const files = [
    { file: 'rug-before.jpg', name: 'Before', kind: 'photo' as const },
    { file: 'rug-after.jpg', name: 'After', kind: 'photo' as const },
  ]
  render(
    <StudioWorkspace
      project={project}
      files={files}
      busy={false}
      render={renderCut}
    />,
  )
  const library = screen.getByRole('region', { name: 'Media library' })
  const preview = screen.getByRole('region', { name: 'Source preview' })
  const timeline = screen.getByRole('region', { name: 'Edit timeline' })
  expect(within(preview).getByRole('img', { name: 'Before' })).toHaveAttribute(
    'src',
    `/api/admin/marketing/content-studio?project=${project}&file=rug-before.jpg`,
  )
  fireEvent.click(
    within(preview).getByRole('button', { name: 'Add to timeline' }),
  )
  fireEvent.click(within(library).getByRole('button', { name: 'After' }))
  fireEvent.click(
    within(preview).getByRole('button', { name: 'Add to timeline' }),
  )
  fireEvent.click(
    screen.getByRole('button', { name: 'Move selected clip earlier' }),
  )
  fireEvent.keyDown(
    within(timeline).getByRole('button', { name: 'Drag shot end to trim' }),
    { key: 'ArrowLeft', shiftKey: true },
  )
  fireEvent.click(screen.getByRole('button', { name: 'Render preview' }))
  expect(renderCut).toHaveBeenCalledWith([
    { file: 'rug-after.jpg', start: 0, end: 5.8 },
    { file: 'rug-before.jpg', start: 0, end: 6 },
  ])
})
