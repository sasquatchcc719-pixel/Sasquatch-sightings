import { createHash, webcrypto } from 'node:crypto'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { publishingApi } from '@/lib/publishing/shared'
import { PublishingQueue } from './publishing-queue'

const uploadToSignedUrl = vi.hoisted(() => vi.fn())
vi.mock('@/supabase/client', () => ({
  createClient: () => ({ storage: { from: () => ({ uploadToSignedUrl }) } }),
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

afterEach(() => vi.unstubAllGlobals())

it('shows a named private upload below the form and lets the owner rename an existing upload', async () => {
  const legacy = {
    key: 'existing-key',
    date: '2026-12-12',
    title: 'hf legacy filename',
  }
  const uploaded = {
    key: 'new-key',
    date: '2026-12-12',
    title: 'Sasquatch Hits Like',
  }
  const videos = [legacy]
  uploadToSignedUrl.mockImplementation(async () => {
    videos.unshift(uploaded)
    return { error: null }
  })
  const fetch = vi.fn(async (_url: string, options?: RequestInit) => {
    if (!options?.body)
      return Response.json({
        channels: [
          {
            channel: 'google_business',
            label: 'Google Business Profile',
            mode: 'manual',
            directMedia: ['photo'],
            credentialsReady: false,
          },
        ],
        drafts: [],
        finishedVideos: videos,
      })
    const body = JSON.parse(String(options.body))
    if (body.action === 'upload-video')
      return Response.json({
        key: uploaded.key,
        path: uploaded.key,
        token: 'test-token',
      })
    if (body.action === 'verify-video')
      return Response.json({ video: uploaded })
    const renamed = { ...legacy, title: body.title }
    videos[1] = renamed
    return Response.json({ video: renamed })
  })
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('crypto', webcrypto)
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={client}>
      <PublishingQueue owner test={false} />
    </QueryClientProvider>,
  )
  const existing = await screen.findByRole('link', { name: legacy.title })
  const previousLink = existing.getAttribute('href')
  await user.click(screen.getByText('Upload finished video'))
  const uploadForm = screen
    .getByText('Upload finished video')
    .closest('details')!
  const bytes = new TextEncoder().encode('test video')
  const file = new File(['test video'], 'hf generated filename.mp4', {
    type: 'video/mp4',
  })
  Object.defineProperty(file, 'arrayBuffer', {
    value: async () => bytes.buffer,
  })
  await user.upload(
    within(uploadForm).getByLabelText('Finished MP4, up to 150 MB'),
    file,
  )
  const name = within(uploadForm).getByRole('textbox', { name: 'Video name' })
  expect(name).toHaveValue('hf generated filename')
  await user.clear(name)
  await user.type(name, uploaded.title)
  const uploadButton = within(uploadForm).getByRole('button', {
    name: 'Upload privately',
  })
  expect(uploadButton).toBeEnabled()
  // jsdom does not count the simulated FileList for native form validation.
  fireEvent.submit(uploadButton.closest('form')!)
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      publishingApi,
      expect.objectContaining({
        body: JSON.stringify({
          action: 'upload-video',
          title: uploaded.title,
          bytes: file.size,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        }),
      }),
    ),
  )
  await waitFor(() => expect(uploadToSignedUrl).toHaveBeenCalled(), {
    timeout: 500,
  })
  expect(
    await screen.findByRole('link', { name: uploaded.title }),
  ).toBeInTheDocument()
  await user.click(
    screen.getByRole('button', { name: `Rename ${legacy.title}` }),
  )
  const rename = within(existing.closest('li')!).getByRole('textbox', {
    name: 'Video name',
  })
  await user.clear(rename)
  await user.type(rename, 'Billboard test')
  await user.click(screen.getByRole('button', { name: 'Save name' }))

  expect(
    await screen.findByRole('link', { name: 'Billboard test' }),
  ).toHaveAttribute('href', previousLink)
  expect(fetch).toHaveBeenCalledWith(
    publishingApi,
    expect.objectContaining({
      body: JSON.stringify({
        action: 'rename-video',
        key: legacy.key,
        title: 'Billboard test',
      }),
    }),
  )
})
