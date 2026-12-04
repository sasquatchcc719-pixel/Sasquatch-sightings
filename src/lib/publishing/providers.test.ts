import { afterEach, expect, test, vi } from 'vitest'
import { listAuthorizedPublishingAccounts, sendToProvider } from './providers'
import type { Destination } from './shared'

const destination: Destination = {
  revision: 'ba72cfaa-89a0-4c27-b9c3-a1fff79d433a',
  mode: 'api',
  accountId: '123/456',
  accountLabel: 'Mock Business',
  channelLabel: 'Google Business Profile',
  composerUrl: 'https://business.google.com/locations',
}
const photo = {
  id: 'ba72cfaa-89a0-4c27-b9c3-a1fff79d433a',
  title: '',
  mediaKind: 'photo' as const,
  visibility: 'public' as const,
  caption: 'Mock job update',
  link: 'https://example.com/learn',
  media: 'https://preview.example.com/synthetic.jpg',
  destination,
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function googleCredentials(prefix: 'GBP' | 'YOUTUBE') {
  vi.stubEnv(`SIGHTINGS_PUBLISHING_${prefix}_CLIENT_ID`, 'test-id')
  vi.stubEnv(`SIGHTINGS_PUBLISHING_${prefix}_CLIENT_SECRET`, 'test-secret')
  vi.stubEnv(`SIGHTINGS_PUBLISHING_${prefix}_REFRESH_TOKEN`, 'test-refresh')
  vi.stubEnv('SIGHTINGS_PUBLISHING_TOKEN_KEY', '')
}

test('lists authorized Business Profile locations with the owning account ID', async () => {
  googleCredentials('GBP')
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input)
    if (url.hostname === 'oauth2.googleapis.com') {
      expect(init?.method).toBe('POST')
      return Response.json({ access_token: 'mock-token' })
    }
    expect(init?.method).toBeUndefined()
    expect(new Headers(init?.headers).get('Authorization')).toBe(
      'Bearer mock-token',
    )
    if (url.pathname === '/v1/accounts') {
      return Response.json(
        url.searchParams.get('pageToken') === 'second-account'
          ? { accounts: [{ name: 'accounts/123', accountName: 'Mock owner' }] }
          : { accounts: [], nextPageToken: 'second-account' },
      )
    }
    expect(url.pathname).toBe('/v1/accounts/123/locations')
    expect(url.searchParams.get('readMask')).toContain('title')
    return Response.json({
      locations: [{
        name: 'locations/456',
        title: 'Mock Business',
        storefrontAddress: { locality: 'Palmer Lake' },
      }],
    })
  })
  await expect(listAuthorizedPublishingAccounts('google_business')).resolves.toEqual([
    { accountId: '123/456', label: 'Mock Business', detail: 'Palmer Lake · Mock owner' },
  ])
})

test('lists only the channels owned by the authorized YouTube login', async () => {
  googleCredentials('YOUTUBE')
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input)
    if (url.hostname === 'oauth2.googleapis.com')
      return Response.json({ access_token: 'mock-token' })
    expect(url.pathname).toBe('/youtube/v3/channels')
    expect(url.searchParams.get('mine')).toBe('true')
    return Response.json({
      items: [{ id: 'UC-mock', snippet: { title: 'Mock channel', customUrl: '@mock' } }],
    })
  })
  await expect(listAuthorizedPublishingAccounts('youtube')).resolves.toEqual([
    { accountId: 'UC-mock', label: 'Mock channel', detail: '@mock' },
  ])
})

test('reconciles a Google create timeout when the exact source and CTA match, without a second POST', async () => {
  googleCredentials('GBP')
  const stop = new DOMException('Mock timeout', 'TimeoutError')
  let resume = false
  let checkpoint: Parameters<typeof sendToProvider>[2] = {}
  const calls = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input)
    if (url.hostname === 'oauth2.googleapis.com')
      return Response.json({ access_token: 'mock-token' })
    if (url.hostname === 'mybusinessbusinessinformation.googleapis.com')
      return Response.json({ name: 'locations/456', title: 'Mock Business' })
    if (url.pathname.endsWith('/localPosts') && init?.method === 'POST') {
      expect(JSON.parse(String(init.body))).toMatchObject({
        summary: photo.caption,
        callToAction: { actionType: 'LEARN_MORE', url: photo.link },
        media: [{ mediaFormat: 'PHOTO', sourceUrl: photo.media }],
      })
      throw stop
    }
    if (url.pathname.endsWith('/localPosts'))
      return Response.json({
        localPosts: resume
          ? [
              {
                name: 'accounts/123/locations/456/localPosts/789',
                state: 'LIVE',
                summary: photo.caption,
                callToAction: { url: photo.link },
                media: [{ sourceUrl: photo.media }],
              },
            ]
          : [],
      })
    if (url.pathname.endsWith('/localPosts/789'))
      return Response.json({
        state: 'LIVE',
        searchUrl: 'https://local.google.com/place?id=456&use=posts&lpsid=789',
      })
    throw new Error('Unexpected provider request.')
  })
  vi.stubGlobal('fetch', calls)
  const save = async (next: typeof checkpoint) => {
    checkpoint = next
  }
  await expect(
    sendToProvider('google_business', photo, checkpoint, save, false),
  ).rejects.toThrow('Mock timeout')
  resume = true
  await expect(
    sendToProvider('google_business', photo, checkpoint, save, true),
  ).resolves.toMatchObject({
    status: 'live',
    id: '789',
    url: 'https://local.google.com/place?id=456&use=posts&lpsid=789',
  })
  expect(
    calls.mock.calls.filter(
      ([url, init]) => url.endsWith('/localPosts') && init?.method === 'POST',
    ),
  ).toHaveLength(1)
})

test('declares private visibility explicitly on YouTube and records only the confirmed receipt', async () => {
  googleCredentials('YOUTUBE')
  const video = {
    ...photo,
    title: 'Mock finished video',
    mediaKind: 'video' as const,
    visibility: 'private' as const,
    media: 'https://preview.example.com/synthetic.mp4',
    destination: { ...destination, accountId: 'UC-mock' },
  }
  const calls = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input)
    if (url.hostname === 'oauth2.googleapis.com')
      return Response.json({ access_token: 'mock-token' })
    if (url.hostname === 'preview.example.com')
      return new Response('fake', { headers: { 'Content-Length': '4' } })
    if (url.pathname.endsWith('/channels'))
      return Response.json({
        items: [{ id: 'UC-mock', snippet: { title: 'Mock channel' } }],
      })
    if (url.pathname.includes('/upload/')) {
      expect(JSON.parse(String(init?.body)).status.privacyStatus).toBe(
        'private',
      )
      return new Response('', {
        headers: { Location: 'https://www.googleapis.com/mock-session' },
      })
    }
    if (url.pathname === '/mock-session')
      return Response.json({ id: 'mock-video-id' })
    if (url.pathname.endsWith('/videos'))
      return Response.json({
        items: [
          {
            id: 'mock-video-id',
            snippet: { channelId: 'UC-mock' },
            status: { uploadStatus: 'processed', privacyStatus: 'private' },
          },
        ],
      })
    throw new Error('Unexpected provider request.')
  })
  vi.stubGlobal('fetch', calls)
  await expect(
    sendToProvider('youtube', video, {}, vi.fn(), false),
  ).resolves.toEqual({
    status: 'private',
    id: 'mock-video-id',
    url: 'https://youtu.be/mock-video-id',
  })
})
