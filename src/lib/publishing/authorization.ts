import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { createAdminClient } from '@/supabase/server'

export const oauthProviders = ['google_business', 'youtube', 'meta'] as const
export type OAuthProvider = (typeof oauthProviders)[number]
export const oauthPath = '/api/admin/ops/publishing/connect'
const baseUrl = 'https://sightings.sasquatchcarpet.com'
const store = 'content_publishing_authorizations'
const metaVersion = 'v25.0'

const requests = {
  google_business: {
    prefix: 'GBP',
    scopes: 'https://www.googleapis.com/auth/business.manage',
  },
  youtube: {
    prefix: 'YOUTUBE',
    scopes:
      'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly',
  },
  meta: {
    prefix: 'META',
    scopes:
      'pages_show_list,pages_read_engagement,pages_manage_posts,instagram_basic,instagram_content_publish',
  },
} satisfies Record<OAuthProvider, { prefix: string; scopes: string }>

function key() {
  const value = Buffer.from(
    process.env.SIGHTINGS_PUBLISHING_TOKEN_KEY ?? '',
    'base64',
  )
  return value.length === 32 ? value : null
}

function settings(provider: OAuthProvider) {
  const { prefix, scopes } = requests[provider]
  const clientId = process.env[`SIGHTINGS_PUBLISHING_${prefix}_CLIENT_ID`]
  const clientSecret =
    process.env[`SIGHTINGS_PUBLISHING_${prefix}_CLIENT_SECRET`]
  return clientId && clientSecret && key()
    ? { clientId, clientSecret, scopes }
    : null
}

export function canAuthorize(provider: OAuthProvider) {
  return Boolean(settings(provider))
}

function redirectUri(provider: OAuthProvider) {
  return `${baseUrl}${oauthPath}/${provider}/callback`
}

export function providerConsentUrl(provider: OAuthProvider, state: string) {
  const config = settings(provider)
  if (!config) throw new Error('Provision the provider app before connecting.')
  const isMeta = provider === 'meta'
  const url = new URL(
    isMeta
      ? `https://www.facebook.com/${metaVersion}/dialog/oauth`
      : 'https://accounts.google.com/o/oauth2/v2/auth',
  )
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: redirectUri(provider),
    response_type: 'code',
    scope: config.scopes,
    state,
    ...(isMeta ? {} : { access_type: 'offline', prompt: 'consent' }),
  }).toString()
  return url.toString()
}

async function tokenRequest(url: string, body: Record<string, string>) {
  const response = await fetch(url, {
    method: 'POST',
    body: new URLSearchParams(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error('The provider authorization failed.')
  return (await response.json()) as {
    access_token?: string
    refresh_token?: string
  }
}

function encrypt(value: string, provider: OAuthProvider) {
  const secret = key()
  if (!secret) throw new Error('Configure the token encryption key.')
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', secret, iv).setAAD(
    Buffer.from(provider),
  )
  const encrypted = Buffer.concat([
    cipher.update(value, 'utf8'),
    cipher.final(),
  ])
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString(
    'base64url',
  )
}

async function credential(provider: OAuthProvider) {
  const secret = key()
  if (!secret) return null
  const { data, error } = await createAdminClient()
    .from(store)
    .select('ciphertext')
    .eq('provider', provider)
    .maybeSingle()
  if (error) throw new Error('Could not read publishing authorization.')
  if (!data) return null
  const encrypted = Buffer.from(data.ciphertext, 'base64url')
  const decipher = createDecipheriv(
    'aes-256-gcm',
    secret,
    encrypted.subarray(0, 12),
  )
    .setAAD(Buffer.from(provider))
    .setAuthTag(encrypted.subarray(12, 28))
  return Buffer.concat([
    decipher.update(encrypted.subarray(28)),
    decipher.final(),
  ]).toString('utf8')
}

export async function availableAuthorizations(
  db: ReturnType<typeof createAdminClient>,
) {
  const { data, error } = await db.from(store).select('provider')
  if (error) throw new Error('Could not read publishing authorization status.')
  return new Set(data.map(({ provider }) => provider))
}

export async function acceptProviderAuthorization(
  provider: OAuthProvider,
  code: string,
  owner: string,
) {
  const config = settings(provider)
  if (!config) throw new Error('Provision the provider app before connecting.')
  const inputs = {
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code,
    redirect_uri: redirectUri(provider),
  }
  const metaTokenUrl = `https://graph.facebook.com/${metaVersion}/oauth/access_token`
  const result = await tokenRequest(
    provider === 'meta' ? metaTokenUrl : 'https://oauth2.googleapis.com/token',
    { ...inputs, grant_type: 'authorization_code' },
  )
  const token =
    provider === 'meta' && result.access_token
      ? (
          await tokenRequest(metaTokenUrl, {
            client_id: config.clientId,
            client_secret: config.clientSecret,
            grant_type: 'fb_exchange_token',
            fb_exchange_token: result.access_token,
          })
        ).access_token
      : result.refresh_token
  if (!token)
    throw new Error('The provider did not authorize future publishing.')
  const { error } = await createAdminClient()
    .from(store)
    .upsert({
      provider,
      ciphertext: encrypt(token, provider),
      updated_by: owner,
      updated_at: new Date().toISOString(),
    })
  if (error) throw new Error('Could not save publishing authorization.')
}

export async function googleRefreshToken(
  provider: 'google_business' | 'youtube',
) {
  return credential(provider)
}

export async function metaPageToken(account: string, instagram: boolean) {
  const token = await credential('meta')
  if (!token) return null
  const response = await fetch(
    `https://graph.facebook.com/${metaVersion}/me/accounts?fields=id,access_token,instagram_business_account&limit=100`,
    {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
    },
  )
  if (!response.ok)
    throw new Error('Meta did not confirm access to the business Page.')
  const list = (await response.json()) as {
    data?: {
      id: string
      access_token: string
      instagram_business_account?: { id: string }
    }[]
  }
  const match = list.data?.find(
    (page) =>
      (instagram ? page.instagram_business_account?.id : page.id) === account,
  )
  if (!match?.access_token)
    throw new Error(
      'Meta did not return the selected business Page or its linked Instagram account.',
    )
  return match.access_token
}
