import { createCipheriv } from 'node:crypto'
import { afterEach, expect, test, vi } from 'vitest'
import { listAuthorizedPublishingAccounts, verifyProvider } from './providers'

const testToken = vi.hoisted(() => ({
  ciphertext: '',
}))
vi.mock('@/supabase/server', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: testToken, error: null }),
        }),
      }),
    }),
  }),
}))

function authorizeMeta() {
  const key = Buffer.alloc(32, 7)
  const iv = Buffer.alloc(12, 6)
  const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(
    Buffer.from('meta'),
  )
  const encrypted = Buffer.concat([
    cipher.update('mock-user-token'),
    cipher.final(),
  ])
  testToken.ciphertext = Buffer.concat([
    iv,
    cipher.getAuthTag(),
    encrypted,
  ]).toString('base64url')
  vi.stubEnv('SIGHTINGS_PUBLISHING_TOKEN_KEY', key.toString('base64'))
  vi.stubEnv('SIGHTINGS_PUBLISHING_META_CLIENT_ID', 'mock-client-id')
  vi.stubEnv('SIGHTINGS_PUBLISHING_META_CLIENT_SECRET', 'mock-client-secret')
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

test('discovers and confirms the Facebook Page without requiring anything from Instagram', async () => {
  authorizeMeta()
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input)
    const token = new Headers(init.headers).get('Authorization')
    if (url.pathname.endsWith('/me/accounts')) {
      expect(url.searchParams.get('fields')).toBe('id,name,access_token')
      expect(token).toBe('Bearer mock-user-token')
      return Response.json({
        data: [
          {
            id: '123',
            name: 'Sasquatch Carpet Cleaning',
            access_token: 'mock-page-token',
          },
        ],
      })
    }
    if (url.pathname.endsWith('/123')) {
      expect(url.searchParams.get('fields')).toBe('id,name,access_token')
      expect(token).toBe('Bearer mock-user-token')
      return Response.json({ id: '123', access_token: 'mock-page-token' })
    }
    expect(url.pathname).toMatch(/\/me$/)
    expect(url.searchParams.get('fields')).toBe('id,name')
    expect(token).toBe('Bearer mock-page-token')
    return Response.json({ id: '123', name: 'Sasquatch Carpet Cleaning' })
  })
  const options = await listAuthorizedPublishingAccounts('facebook')
  expect(options).toEqual([
    { accountId: '123', label: 'Sasquatch Carpet Cleaning' },
  ])
  expect(JSON.stringify(options)).not.toContain('mock-page-token')
  await expect(verifyProvider('facebook', '123')).resolves.toMatchObject({
    label: 'Sasquatch Carpet Cleaning',
  })
})

test('discovers the Instagram link with the user token and verifies the exact account with the Page token', async () => {
  authorizeMeta()
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input)
    const token = new Headers(init.headers).get('Authorization')
    if (url.pathname.endsWith('/me/accounts')) {
      expect(url.searchParams.get('fields')).toContain(
        'instagram_business_account{id,username}',
      )
      expect(token).toBe('Bearer mock-user-token')
      return Response.json({
        data: [
          {
            id: '123',
            name: 'Sasquatch Carpet Cleaning',
            access_token: 'mock-page-token',
            instagram_business_account: {
              id: '456',
              username: 'sasquatchcarpetcleaning',
            },
          },
        ],
      })
    }
    expect(url.pathname).toMatch(/\/456$/)
    expect(url.searchParams.get('fields')).toBe('id,username')
    expect(token).toBe('Bearer mock-page-token')
    return Response.json({ id: '456', username: 'sasquatchcarpetcleaning' })
  })
  await expect(listAuthorizedPublishingAccounts('instagram')).resolves.toEqual([
    {
      accountId: '456',
      label: '@sasquatchcarpetcleaning',
      detail: 'Sasquatch Carpet Cleaning',
    },
  ])
  await expect(verifyProvider('instagram', '456')).resolves.toMatchObject({
    label: '@sasquatchcarpetcleaning',
  })
  await expect(verifyProvider('instagram', '987')).rejects.toThrow(
    'did not return this linked Instagram profile',
  )
})

test('verifies a linked profile by the exact saved Facebook Page when the Pages list omits it', async () => {
  authorizeMeta()
  const requests = vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input)
    const token = new Headers(init.headers).get('Authorization')
    if (url.pathname.endsWith('/123')) {
      expect(url.searchParams.get('fields')).toContain(
        'instagram_business_account{id,username}',
      )
      expect(token).toBe('Bearer mock-user-token')
      return Response.json({
        id: '123',
        access_token: 'mock-page-token',
        instagram_business_account: {
          id: '456',
          username: 'sasquatchcarpetcleaning',
        },
      })
    }
    if (url.pathname.endsWith('/me/accounts'))
      return Response.json({ data: [] })
    expect(url.pathname.endsWith('/456')).toBe(true)
    expect(token).toBe('Bearer mock-page-token')
    return Response.json({ id: '456', username: 'sasquatchcarpetcleaning' })
  })
  vi.stubGlobal('fetch', requests)
  await expect(
    verifyProvider('instagram', '456', '123'),
  ).resolves.toMatchObject({ label: '@sasquatchcarpetcleaning' })
  expect(
    requests.mock.calls.some(([url]) =>
      new URL(url).pathname.endsWith('/me/accounts'),
    ),
  ).toBe(false)
  await expect(verifyProvider('instagram', '789', '123')).rejects.toThrow(
    'did not return this linked Instagram profile',
  )
})
