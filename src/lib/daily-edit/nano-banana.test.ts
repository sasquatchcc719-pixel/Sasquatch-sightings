import { afterEach, expect, it, vi } from 'vitest'
import { generateNanoBananaCover } from './nano-banana'

afterEach(() => vi.unstubAllGlobals())

const request = {
  key: 'test-key',
  frame: Buffer.from('approved reference still'),
  headline: 'Tile | Deep Clean',
  brief: 'Get tight on the blue cleaning head.',
  format: 'short' as const,
}

it('sends an exact narrow brief and one still to the stateless image endpoint', async () => {
  const image = Buffer.from('image data')
  const fetch = vi.fn().mockResolvedValue(
    Response.json({
      status: 'completed',
      steps: [
        {
          type: 'model_output',
          content: [
            { type: 'text', text: 'Artwork' },
            {
              type: 'image',
              mime_type: 'image/png',
              data: image.toString('base64'),
            },
          ],
        },
      ],
    }),
  )
  vi.stubGlobal('fetch', fetch)
  expect(await generateNanoBananaCover(request)).toEqual(image)
  expect(fetch).toHaveBeenCalledOnce()
  const [url, init] = fetch.mock.calls[0]
  expect(url).toBe(
    'https://generativelanguage.googleapis.com/v1beta/interactions',
  )
  expect(init.headers['x-goog-api-key']).toBe('test-key')
  const body = JSON.parse(init.body)
  expect(body).toMatchObject({
    store: false,
    model: 'gemini-nano-banana-2.1',
    input: [
      {
        type: 'image',
        mime_type: 'image/jpeg',
        data: request.frame.toString('base64'),
      },
      { type: 'text', text: expect.stringContaining(request.brief) },
    ],
    response_format: { type: 'image', aspect_ratio: '9:16', image_size: '1K' },
  })
  expect(body.input[1].text).toContain(JSON.stringify('TILE\nDEEP CLEAN'))
})

it('fails without resubmitting on a provider error or missing image', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(Response.json({ status: 'completed', steps: [] }))
  vi.stubGlobal('fetch', fetch)
  await expect(generateNanoBananaCover(request)).rejects.toThrow('429')
  expect(fetch).toHaveBeenCalledOnce()
  await expect(generateNanoBananaCover(request)).rejects.toThrow(
    'did not return an image',
  )
  expect(fetch).toHaveBeenCalledTimes(2)
})
