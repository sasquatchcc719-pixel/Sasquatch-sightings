import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MusicLibraryDropdown } from './daily-edit-music-library'

const endpoint = '/api/admin/ops/daily-edit?project=example'

afterEach(() => vi.unstubAllGlobals())

it('opens playable track previews without navigating and dismisses them from the editor', async () => {
  const get = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      tracks: [
        {
          id: 'little-bells',
          title: 'Little Bells',
          description: 'Holiday instrumental',
          months: [12],
        },
      ],
    }),
  })
  vi.stubGlobal('fetch', get)
  render(<MusicLibraryDropdown endpoint={endpoint} />)
  const button = screen.getByRole('button', { name: 'Music library' })
  expect(button).toHaveAttribute('aria-expanded', 'false')
  expect(get).not.toHaveBeenCalled()

  fireEvent.click(button)
  const dropdown = screen.getByRole('region', { name: 'Music previews' })
  const preview = await within(dropdown).findByLabelText('Play Little Bells')
  expect(button).toHaveAttribute('aria-expanded', 'true')
  expect(get).toHaveBeenCalledWith(
    `${endpoint}&music-library=1`,
    expect.anything(),
  )
  expect(preview).toHaveAttribute(
    'src',
    '/api/admin/ops/daily-edit/music/little-bells?trim=1',
  )
  expect(preview).toHaveAttribute('controls')
  expect(within(dropdown).getByText('December only')).toBeVisible()

  fireEvent.keyDown(preview, { key: 'Escape' })
  expect(
    screen.queryByRole('region', { name: 'Music previews' }),
  ).not.toBeInTheDocument()
  expect(button).toHaveFocus()
  fireEvent.click(button)
  expect(screen.getByLabelText('Play Little Bells')).toBeVisible()
  expect(get).toHaveBeenCalledTimes(1)
})
