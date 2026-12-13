import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { VideoIdeaResults } from './video-idea-results'

it('renders the selected day’s idea and direct source alongside a search gap', () => {
  const day = '2026-12-13'
  render(
    <VideoIdeaResults
      day={day}
      loading={false}
      loadFailed={false}
      report={{
        day,
        routineId: 'ideas',
        scheduledFor: '2026-12-13T08:30:00-07:00',
        coverageNote: 'Recent public video posts were unavailable.',
        ideas: [
          {
            hook: 'Winter boot tray test',
            visual: 'Compare two entryways after a snow day.',
            why: 'Seasonal and easy to demonstrate.',
            sources: [
              {
                title: 'Winter entryway care',
                url: 'https://example.org/entryway',
              },
            ],
          },
        ],
      }}
    />,
  )
  expect(
    screen.getByRole('heading', { name: 'Ideas for Sunday, Dec 13' }),
  ).toBeVisible()
  expect(
    screen.getByRole('heading', { name: 'Winter boot tray test' }),
  ).toBeVisible()
  expect(
    screen.getByRole('link', { name: 'Winter entryway care' }),
  ).toHaveAttribute('href', 'https://example.org/entryway')
  expect(
    screen.getByText('Recent public video posts were unavailable.'),
  ).toBeVisible()
})
