import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { DailyEditView } from '@/lib/daily-edit/shared'
import { DailyEditPanel } from './daily-edit-panel'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

const project = 'e8e2db47-a971-478f-b56e-f178f4005a28'
const draft: DailyEditView = {
  revision: '2277fb60-3bc0-48f6-b86d-0243bea1a6e8',
  status: 'review',
  retryable: false,
  message: null,
  posts: {},
  plan: {
    decision: 'video',
    layout: 'framed',
    frames: [],
    dissolves: [],
    timedText: [],
    clipEffects: [],
    cutaway: null,
    shots: [
      { clip: 1, start: 0, end: 5, sourceDuration: 6 },
      { clip: 2, start: 0, end: 5, sourceDuration: 6 },
    ],
    duration: 10,
    cuts: [5],
    musicMuted: true,
    musicTrack: null,
    musicStart: 0,
    manual: true,
    hook: '',
    takeaway: '',
    caption: '',
  },
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('keeps media and timeline available while adjusting effects and transitions on a saved cut', async () => {
  const fetchDraft = vi.fn(
    async (url: string, _options?: { method?: string; body?: string }) => ({
      ok: true,
      json: async () =>
        url.includes('&library=1') ? { music: [], cutaways: [] } : { draft },
    }),
  )
  vi.stubGlobal('fetch', fetchDraft)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  render(
    <DailyEditPanel
      selection={{ project }}
      eligible={1}
      canApprove
      studioFiles={[{ file: 'rug-before.jpg', name: 'Before', kind: 'photo' }]}
    />,
  )
  expect(await screen.findByLabelText('Private content draft')).toBeVisible()
  const tools = screen.getByRole('navigation', { name: 'Video editing tools' })
  const media = screen.getByRole('region', { name: 'Media library' })
  const timeline = screen.getByRole('region', { name: 'Edit timeline' })

  fireEvent.click(within(tools).getByRole('button', { name: 'Effects' }))
  const effects = within(
    screen.getByRole('region', { name: 'Editing controls' }),
  )
  const zoom = effects.getByRole('checkbox', { name: 'Detail zoom' })
  fireEvent.click(zoom)
  expect(zoom).toBeChecked()
  fireEvent.click(
    within(timeline).getByRole('button', { name: 'Select shot 2' }),
  )
  expect(zoom).toBeVisible()
  expect(zoom).not.toBeChecked()

  fireEvent.click(within(tools).getByRole('button', { name: 'Transitions' }))
  const transition = effects.getByRole('combobox', { name: /Transition at 5/ })
  fireEvent.change(transition, { target: { value: 'dissolve' } })
  expect(transition).toHaveValue('dissolve')
  expect(media).toBeVisible()
  expect(timeline).toBeVisible()
  const renderButton = screen.getByRole('button', {
    name: 'Render preview',
  })
  expect(renderButton).toBeEnabled()
  expect(renderButton.closest('form')?.checkValidity()).toBe(true)
  await act(async () => {
    fireEvent.click(renderButton)
  })
  const submission = fetchDraft.mock.calls.find(
    ([, options]) => options?.method === 'POST',
  )
  expect(JSON.parse(submission?.[1]?.body ?? '{}')).toMatchObject({
    action: 'rerender',
    clipEffects: [{ clip: 1, zoom: true, shadows: false }],
    timelineDissolves: [5],
  })
})
