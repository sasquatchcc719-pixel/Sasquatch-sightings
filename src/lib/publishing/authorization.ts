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

type MetaPage = {
  id?: string
  name?: string
  access_token?: string
  instagram_business_account?: { id?: string; username?: string }
}

export class MetaPublishingAccessError extends Error {}

function metaPageFields(instagram: boolean) {
  return instagram
    ? 'id,name,access_token,instagram_business_account{id,username}'
    : 'id,name,access_token'
}

function readMeta(url: URL, token: string) {
  return fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  })
}

async function metaPages(token: string, instagram: boolean) {
  const url = new URL(`https://graph.facebook.com/${metaVersion}/me/accounts`)
  url.searchParams.set('fields', metaPageFields(instagram))
  url.searchParams.set('limit', '100')
  const pages: MetaPage[] = []
  const cursors = new Set<string>()
  for (;;) {
    const response = await readMeta(url, token)
    const result = (await response.json().catch(() => ({}))) as {
      data?: MetaPage[]
      error?: { code?: number; error_subcode?: number }
      paging?: { next?: string; cursors?: { after?: string } }
    }
    if (!response.ok) {
      const code = Number.isInteger(result.error?.code)
        ? result.error?.code
        : response.status
      const subcode = Number.isInteger(result.error?.error_subcode)
        ? `/${result.error?.error_subcode}`
        : ''
      throw new MetaPublishingAccessError(
        `Meta could not look up ${instagram ? 'linked Instagram accounts' : 'Facebook Pages'} (code ${code}${subcode}).`,
      )
    }
    pages.push(...(result.data ?? []))
    const after = result.paging?.cursors?.after
    if (!result.paging?.next || !after || cursors.has(after)) return pages
    cursors.add(after)
    url.searchParams.set('after', after)
  }
}

export async function listMetaPublishingAccounts(instagram: boolean) {
  const token = await credential('meta')
  if (!token) return []
  const pages = await metaPages(token, instagram)
  return pages.flatMap((page) => {
    if (!page.access_token) return []
    const accountId = instagram ? page.instagram_business_account?.id : page.id
    const label = instagram
      ? page.instagram_business_account?.username
      : page.name
    return accountId && label
      ? [
          {
            accountId,
            label: instagram ? '@' + label : label,
            detail: instagram ? page.name : undefined,
          },
        ]
      : []
  })
}

export async function metaPageToken(
  account: string,
  instagram: boolean,
  facebookPageId?: string,
) {
  const token = await credential('meta')
  if (!token) return null
  const matches = (page: MetaPage) =>
    (instagram ? page.instagram_business_account?.id : page.id) === account
  // The user’s Pages collection can omit a Page they can access directly.
  const pageId = instagram ? facebookPageId : account
  if (pageId && /^\d+$/.test(pageId)) {
    const url = new URL(`https://graph.facebook.com/${metaVersion}/${pageId}`)
    url.searchParams.set('fields', metaPageFields(instagram))
    const response = await readMeta(url, token)
    if (response.ok) {
      const page = (await response.json()) as MetaPage
      if (page.id === pageId && matches(page) && page.access_token)
        return page.access_token
    }
  }
  const pages = await metaPages(token, instagram)
  const match = pages.find(matches)
  if (!match?.access_token) {
    throw new MetaPublishingAccessError(
      instagram
        ? 'The connected Meta account did not return this linked Instagram profile with Page access.'
        : 'The connected Meta account did not return this Facebook Page with publishing access.',
    )
  }
  return match.access_token
}
