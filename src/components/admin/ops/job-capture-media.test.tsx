import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { JobCaptureMediaCard } from './job-capture-media'

it('submits a large MOV and identifies each rejected file in the same selection', async () => {
  const tickets: unknown[] = []
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (_, init) => {
      if (init?.method === 'POST') {
        tickets.push(JSON.parse(String(init.body)))
        return Response.json({ alreadyUploaded: true })
      }
      return Response.json({ media: [] })
    })
  try {
    const { container } = render(
      <JobCaptureMediaCard appointmentId="test-job" />,
    )
    fireEvent.change(container.querySelector('input[type=file]')!, {
      target: {
        files: [
          { name: 'pass.MOV', type: '', size: 300_000_000 },
          { name: 'long.mp4', type: 'video/mp4', size: 1_200_000_000 },
          { name: 'other.avi', type: 'video/avi', size: 100 },
          { name: 'still.jpg', type: 'image/jpeg', size: 55_000_000 },
        ],
      },
    })
    const warning = await screen.findByRole('alert')
    expect(warning).toHaveTextContent(/long.mp4 is 1200 MB.*1 GB/)
    expect(warning).toHaveTextContent('other.avi: Unsupported format')
    expect(warning).toHaveTextContent(/still.jpg is 55 MB.*50 MB/)
    expect(tickets).toEqual([
      expect.objectContaining({ fileName: 'pass.MOV', bytes: 300_000_000 }),
    ])
  } finally {
    fetch.mockRestore()
  }
})
