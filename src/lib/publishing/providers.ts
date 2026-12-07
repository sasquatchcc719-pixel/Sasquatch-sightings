import { createHash } from 'node:crypto'
import {
  canAuthorize,
  googleRefreshToken,
  listMetaPublishingAccounts,
  metaPageToken,
} from './authorization'
import {
  channelCatalog,
  type AccountLookupChannel,
  type AuthorizedPublishingAccount,
  type Channel,
  type Destination,
  type DraftView,
} from './shared'

type Checkpoint = {
  mediaFingerprint?: string
  step?: string
  id?: string
  total?: number
  session?: string
}
type PublishPayload = Pick<
  DraftView,
  'id' | 'title' | 'caption' | 'link' | 'mediaKind' | 'visibility'
> & {
  destination: Destination
  media: string
}
export type ProviderOutcome = {
  status: 'processing' | 'live' | 'private' | 'failed' | 'uncertain'
  id?: string
  url?: string
  message?: string
}
type Wire = Record<string, unknown>
const env = process.env
const googleHost = 'https://mybusiness.googleapis.com/v4'
const graphHost = 'https://graph.facebook.com/v25.0'
const youtubeHost = 'https://www.googleapis.com/youtube/v3'
const value = (object: Wire, key: string) =>
  typeof object[key] === 'string' ? (object[key] as string) : undefined
const object = (raw: unknown): Wire =>
  typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? (raw as Wire)
    : {}
const items = (raw: unknown): Wire[] =>
  Array.isArray(raw) ? raw.map(object) : []
const pending: ProviderOutcome = {
  status: 'processing',
  message: 'Waiting for the platform to confirm this post.',
}
export const unknownReceipt: ProviderOutcome = {
  status: 'uncertain',
  message:
    'Delivery is unconfirmed. Check the destination before trying again.',
}

class ProviderError extends Error {
  constructor(readonly status: number) {
    super('Provider request failed.')
  }
}

async function providerFetch(
  url: string,
  init: RequestInit = {},
  timeout = 25_000,
) {
  const response = await fetch(url, {
    ...init,
    cache: 'no-store',
    signal: AbortSignal.timeout(timeout),
  })
  if (!response.ok && response.status !== 308)
    throw new ProviderError(response.status)
  return response
}

async function read(url: string, token: string): Promise<Wire> {
  const response = await providerFetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  })
  return object(await response.json())
}

async function post(
  url: string,
  token: string,
  body: Record<string, unknown>,
): Promise<Wire> {
  const response = await providerFetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  return object(await response.json())
}

function secret(name: string) {
  const result = env[`SIGHTINGS_PUBLISHING_${name}`]
  if (!result)
    throw new Error('This platform’s publishing credentials are missing.')
  return result
}

export function providerConfigured(channel: Channel) {
  if (channel === 'facebook' || channel === 'instagram')
    return (
      Boolean(env.SIGHTINGS_PUBLISHING_META_PAGE_TOKEN) || canAuthorize('meta')
    )
  if (channel === 'google_business' || channel === 'youtube') {
    const prefix = channel === 'youtube' ? 'YOUTUBE' : 'GBP'
    return (
      canAuthorize(channel) ||
      Boolean(
        env[`SIGHTINGS_PUBLISHING_${prefix}_CLIENT_ID`] &&
        env[`SIGHTINGS_PUBLISHING_${prefix}_CLIENT_SECRET`] &&
        env[`SIGHTINGS_PUBLISHING_${prefix}_REFRESH_TOKEN`],
      )
    )
  }
  return false
}

export function hasProvisionedToken(channel: Channel) {
  if (channel === 'facebook' || channel === 'instagram')
    return Boolean(env.SIGHTINGS_PUBLISHING_META_PAGE_TOKEN)
  if (channel === 'google_business' || channel === 'youtube') {
    const prefix = channel === 'youtube' ? 'YOUTUBE' : 'GBP'
    return Boolean(
      env[`SIGHTINGS_PUBLISHING_${prefix}_CLIENT_ID`] &&
      env[`SIGHTINGS_PUBLISHING_${prefix}_CLIENT_SECRET`] &&
      env[`SIGHTINGS_PUBLISHING_${prefix}_REFRESH_TOKEN`],
    )
  }
  return false
}

async function tokenFor(
  channel: Channel,
  account: string,
  facebookPageId?: string,
) {
  if (channel === 'facebook' || channel === 'instagram')
    return (
      (await metaPageToken(account, channel === 'instagram', facebookPageId)) ??
      secret('META_PAGE_TOKEN')
    )
  if (channel !== 'google_business' && channel !== 'youtube')
    throw new Error('Manual channel.')
  return googlePublishingToken(channel)
}

async function googlePublishingToken(channel: 'google_business' | 'youtube') {
  const prefix = channel === 'youtube' ? 'YOUTUBE' : 'GBP'
  const refreshToken =
    (await googleRefreshToken(channel)) ?? secret(`${prefix}_REFRESH_TOKEN`)
  const response = await providerFetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: secret(`${prefix}_CLIENT_ID`),
      client_secret: secret(`${prefix}_CLIENT_SECRET`),
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  })
  const access = value(object(await response.json()), 'access_token')
  if (!access) throw new Error('The platform did not issue an access token.')
  return access
}

async function listGooglePages(
  endpoint: string,
  parameters: Record<string, string>,
  collection: string,
  token: string,
) {
  const url = new URL(endpoint)
  url.search = new URLSearchParams(parameters).toString()
  const rows: Wire[] = []
  const seen = new Set<string>()
  for (;;) {
    const page = await read(url.toString(), token)
    rows.push(...items(page[collection]))
    const next = value(page, 'nextPageToken')
    if (!next) return rows
    if (seen.has(next))
      throw new Error('The provider repeated an account page.')
    seen.add(next)
    url.searchParams.set('pageToken', next)
  }
}

async function authorizedYouTubeChannels(token: string) {
  return listGooglePages(
    `${youtubeHost}/channels`,
    { part: 'snippet', mine: 'true', maxResults: '50' },
    'items',
    token,
  )
}

export async function listAuthorizedPublishingAccounts(
  channel: AccountLookupChannel,
): Promise<AuthorizedPublishingAccount[]> {
  if (channel === 'facebook' || channel === 'instagram') {
    return listMetaPublishingAccounts(channel === 'instagram')
  }
  const token = await googlePublishingToken(channel)
  if (channel === 'youtube') {
    return (await authorizedYouTubeChannels(token)).flatMap((channel) => {
      const accountId = value(channel, 'id')
      const snippet = object(channel.snippet)
      const label = value(snippet, 'title')
      return accountId && label
        ? [{ accountId, label, detail: value(snippet, 'customUrl') }]
        : []
    })
  }

  const accounts = await listGooglePages(
    'https://mybusinessaccountmanagement.googleapis.com/v1/accounts',
    { pageSize: '20' },
    'accounts',
    token,
  )
  const destinations = new Map<string, AuthorizedPublishingAccount>()
  for (const account of accounts) {
    const name = value(account, 'name')
    const accountId = name?.match(/^accounts\/(\d+)$/)?.[1]
    if (!name || !accountId) continue
    const locations = await listGooglePages(
      `https://mybusinessbusinessinformation.googleapis.com/v1/${name}/locations`,
      { pageSize: '100', readMask: 'name,title,storefrontAddress,storeCode' },
      'locations',
      token,
    )
    for (const location of locations) {
      const locationId = value(location, 'name')?.match(
        /^locations\/(\d+)$/,
      )?.[1]
      const label = value(location, 'title')
      if (!locationId || !label) continue
      const id = `${accountId}/${locationId}`
      const detail = [
        value(object(location.storefrontAddress), 'locality'),
        value(location, 'storeCode'),
        value(account, 'accountName'),
      ]
        .filter(Boolean)
        .join(' · ')
      destinations.set(id, { accountId: id, label, detail })
    }
  }
  return [...destinations.values()]
}

function googlePosts(account: string) {
  if (!/^\d+\/\d+$/.test(account))
    throw new Error(
      'Use the Google account ID and location ID, separated by a slash.',
    )
  const [owner, location] = account.split('/')
  return `${googleHost}/accounts/${owner}/locations/${location}/localPosts`
}

function numericAccount(account: string) {
  if (!/^\d+$/.test(account))
    throw new Error('Use the exact numeric Meta account ID.')
  return account
}

export async function verifyProvider(
  channel: Channel,
  account: string,
  facebookPageId?: string,
) {
  if (!providerConfigured(channel))
    throw new Error(
      'Configure the platform authorization on the server before verifying the account.',
    )
  const token = await tokenFor(channel, account, facebookPageId)
  if (channel === 'google_business') {
    const endpoint = googlePosts(account)
    const location = account.split('/')[1]
    const [target, posts] = await Promise.all([
      read(
        `https://mybusinessbusinessinformation.googleapis.com/v1/locations/${location}?readMask=name,title,metadata`,
        token,
      ),
      read(`${endpoint}?pageSize=1`, token),
    ])
    if (target.name !== `locations/${location}` || !value(target, 'title'))
      throw new Error('Google did not confirm that location.')
    const receipt = items(posts.localPosts).find(
      (entry) => entry.state === 'LIVE',
    )
    return {
      label: value(target, 'title')!,
      receiptId: receipt ? (value(receipt, 'name') ?? null) : null,
      receiptLink: receipt ? (value(receipt, 'searchUrl') ?? null) : null,
    }
  }
  if (channel === 'youtube') {
    const target = (await authorizedYouTubeChannels(token)).find(
      ({ id }) => id === account,
    )
    const label = target && value(object(target.snippet), 'title')
    if (!label)
      throw new Error('The YouTube connection does not own that channel.')
    return { label, receiptId: null, receiptLink: null }
  }
  if (channel === 'facebook' || channel === 'instagram') {
    const accountId = numericAccount(account)
    const profile = await read(
      channel === 'facebook'
        ? `${graphHost}/me?fields=id,name`
        : `${graphHost}/${accountId}?fields=id,username`,
      token,
    )
    const label = value(profile, channel === 'facebook' ? 'name' : 'username')
    if (profile.id === accountId && label) {
      return {
        label: channel === 'instagram' ? '@' + label : label,
        receiptId: null,
        receiptLink: null,
      }
    }
    throw new Error('Meta did not confirm this destination.')
  }
  throw new Error('This channel uses a manual posting pack.')
}

function approvedLink(channel: Channel, candidate?: string) {
  if (!candidate) return undefined
  try {
    const url = new URL(candidate)
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      (channelCatalog[channel].hosts as string[]).includes(url.hostname)
      ? url.toString()
      : undefined
  } catch {
    return undefined
  }
}

function knownId(id?: string) {
  if (!id || !/^[\w-]{1,230}$/.test(id))
    throw new Error('The platform did not return a usable post ID.')
  return id
}

function fingerprint(url: string) {
  return createHash('sha256').update(url).digest('hex')
}

async function inspectPost(
  channel: Channel,
  payload: PublishPayload,
  state: Checkpoint,
  token: string,
): Promise<ProviderOutcome> {
  const account = payload.destination.accountId
  if (channel === 'google_business' && state.id) {
    const post = await read(
      `${googlePosts(account)}/${knownId(state.id)}`,
      token,
    )
    if (post.state === 'REJECTED')
      return {
        status: 'failed',
        id: state.id,
        message: 'Google rejected this update.',
      }
    if (post.state === 'LIVE')
      return {
        status: 'live',
        id: state.id,
        url: approvedLink(channel, value(post, 'searchUrl')),
      }
    return { ...pending, id: state.id }
  }
  if (channel === 'facebook' && state.id) {
    const post = await read(
      `${graphHost}/${knownId(state.id)}?fields=${state.step === 'fb_reel' ? 'permalink_url,status' : 'permalink_url,is_published,from'}`,
      token,
    )
    const url = approvedLink(channel, value(post, 'permalink_url'))
    const publishing = object(object(post.status).publishing_phase)
    const confirmed =
      state.step === 'fb_reel'
        ? publishing.status === 'complete'
        : post.is_published === true && object(post.from).id === account
    if (confirmed && url) return { status: 'live', id: state.id, url }
    return { ...pending, id: state.id }
  }
  if (channel === 'instagram' && state.step === 'ig_media' && state.id) {
    const post = await read(
      `${graphHost}/${knownId(state.id)}?fields=id,permalink,username`,
      token,
    )
    const url = approvedLink(channel, value(post, 'permalink'))
    return post.id === state.id &&
      url &&
      '@' + post.username === payload.destination.accountLabel
      ? { status: 'live', id: state.id, url }
      : { ...pending, id: state.id }
  }
  if (channel === 'youtube' && state.id) {
    const data = await read(
      `${youtubeHost}/videos?part=snippet,status&id=${knownId(state.id)}`,
      token,
    )
    const item = items(data.items).find(({ id }) => id === state.id)
    if (!item || object(item.snippet).channelId !== account)
      return { ...pending, id: state.id }
    const status = object(item.status)
    if (['failed', 'rejected', 'deleted'].includes(String(status.uploadStatus)))
      return {
        status: 'failed',
        id: state.id,
        message: 'YouTube rejected this upload.',
      }
    if (
      status.uploadStatus === 'processed' &&
      status.privacyStatus === payload.visibility
    ) {
      return {
        status: payload.visibility === 'private' ? 'private' : 'live',
        id: state.id,
        url: `https://youtu.be/${state.id}`,
      }
    }
    return { ...pending, id: state.id }
  }
  return unknownReceipt
}

function trustedUploadUrl(url: string | null, hostnames: string[]) {
  if (!url) throw new Error('The platform did not supply an upload session.')
  const parsed = new URL(url)
  if (
    parsed.protocol !== 'https:' ||
    !hostnames.includes(parsed.hostname) ||
    parsed.username ||
    parsed.password ||
    parsed.port
  )
    throw new Error('The platform returned an unexpected upload host.')
  return parsed.toString()
}

export async function sendToProvider(
  channel: Channel,
  payload: PublishPayload,
  saved: Checkpoint,
  checkpoint: (current: Checkpoint) => Promise<void>,
  verifyOnly: boolean,
  facebookPageId?: string,
): Promise<ProviderOutcome> {
  const account = payload.destination.accountId
  const token = await tokenFor(channel, account, facebookPageId)
  if (channel === 'youtube' && saved.session && !saved.id) {
    const session = trustedUploadUrl(saved.session, [
      'www.googleapis.com',
      'youtube.googleapis.com',
    ])
    const status = await providerFetch(session, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Range': `bytes */${saved.total}`,
        'Content-Length': '0',
      },
    })
    if (status.status === 308)
      return {
        ...unknownReceipt,
        message:
          'YouTube reports an incomplete upload. Check Studio before starting another upload.',
      }
    const id = knownId(value(object(await status.json()), 'id'))
    const done = { step: 'yt_video', id }
    await checkpoint(done)
    return inspectPost(channel, payload, done, token)
  }
  if (
    channel === 'instagram' &&
    saved.id &&
    (saved.step === 'ig_container' || saved.step === 'ig_publish')
  ) {
    const id = knownId(saved.id)
    const container = await read(`${graphHost}/${id}?fields=status_code`, token)
    if (['ERROR', 'EXPIRED'].includes(String(container.status_code)))
      return {
        status: 'failed',
        message: 'Instagram rejected or expired the media container.',
      }
    if (saved.step === 'ig_publish') {
      const recent = await read(
        `${graphHost}/${numericAccount(account)}/media?fields=caption,permalink,timestamp&limit=12`,
        token,
      )
      const match = items(recent.data).find(
        ({ caption }) => caption === payload.caption,
      )
      return match
        ? {
            ...unknownReceipt,
            message:
              'A recent Instagram post has matching copy. Confirm it on Instagram before taking another action.',
          }
        : unknownReceipt
    }
    if (container.status_code !== 'FINISHED') return pending
    await checkpoint({ step: 'ig_publish', id })
    const result = await post(
      `${graphHost}/${numericAccount(account)}/media_publish`,
      token,
      { creation_id: id },
    )
    const done = { step: 'ig_media', id: knownId(value(result, 'id')) }
    await checkpoint(done)
    return inspectPost(channel, payload, done, token)
  }
  if (verifyOnly && !saved.id && channel === 'google_business') {
    const recent = await read(`${googlePosts(account)}?pageSize=20`, token)
    const matched = items(recent.localPosts).filter(
      (item) =>
        item.summary === payload.caption &&
        object(item.callToAction).url === payload.link &&
        items(item.media).some(
          ({ sourceUrl }) =>
            typeof sourceUrl === 'string' &&
            fingerprint(sourceUrl) === saved.mediaFingerprint,
        ),
    )
    if (matched.length === 1) {
      const parent = `accounts/${account.replace('/', '/locations/')}/localPosts/`
      const name = value(matched[0], 'name')
      if (name?.startsWith(parent)) {
        const found = {
          step: 'gbp_post',
          id: knownId(name.slice(parent.length)),
        }
        await checkpoint(found)
        return inspectPost(channel, payload, found, token)
      }
    }
    return unknownReceipt
  }
  if (verifyOnly && !saved.id && channel === 'facebook') {
    const recent = await read(
      `${graphHost}/${numericAccount(account)}/published_posts?fields=message,permalink_url,created_time&limit=12`,
      token,
    )
    const match = items(recent.data).find(
      ({ message }) => message === payload.caption,
    )
    return match
      ? {
          ...unknownReceipt,
          message:
            'A recent Facebook post has matching copy. Confirm it on the Page before taking another action.',
        }
      : unknownReceipt
  }
  if (verifyOnly || saved.id) return inspectPost(channel, payload, saved, token)
  await verifyProvider(channel, account, facebookPageId)
  if (channel === 'google_business') {
    await checkpoint({
      step: 'gbp_creating',
      mediaFingerprint: fingerprint(payload.media),
    })
    const result = await post(googlePosts(account), token, {
      languageCode: 'en-US',
      topicType: 'STANDARD',
      summary: payload.caption,
      callToAction: { actionType: 'LEARN_MORE', url: payload.link },
      media: [{ mediaFormat: 'PHOTO', sourceUrl: payload.media }],
    })
    const name = value(result, 'name')
    const parent = `accounts/${account.replace('/', '/locations/')}/localPosts/`
    if (!name?.startsWith(parent))
      throw new Error('Google did not return a post for the expected location.')
    const done = { step: 'gbp_post', id: knownId(name.slice(parent.length)) }
    await checkpoint(done)
    return inspectPost(channel, payload, done, token)
  }
  if (channel === 'facebook' && payload.mediaKind === 'photo') {
    const result = await post(
      `${graphHost}/${numericAccount(account)}/photos`,
      token,
      {
        caption: payload.caption,
        url: payload.media,
        published: true,
      },
    )
    const done = { step: 'fb_post', id: knownId(value(result, 'post_id')) }
    await checkpoint(done)
    return inspectPost(channel, payload, done, token)
  }
  if (channel === 'facebook') {
    const reels = `${graphHost}/${numericAccount(account)}/video_reels`
    const setup = await post(reels, token, { upload_phase: 'start' })
    const id = knownId(value(setup, 'video_id'))
    const uploadUrl = trustedUploadUrl(value(setup, 'upload_url') ?? null, [
      'rupload.facebook.com',
    ])
    await providerFetch(uploadUrl, {
      method: 'POST',
      headers: { Authorization: `OAuth ${token}`, file_url: payload.media },
    })
    const done = { step: 'fb_reel', id }
    await checkpoint(done)
    await post(reels, token, {
      upload_phase: 'finish',
      video_id: id,
      video_state: 'PUBLISHED',
      description: payload.caption,
    })
    return inspectPost(channel, payload, done, token)
  }
  if (channel === 'instagram') {
    const media =
      payload.mediaKind === 'photo'
        ? { image_url: payload.media }
        : { media_type: 'REELS', video_url: payload.media }
    const result = await post(
      `${graphHost}/${numericAccount(account)}/media`,
      token,
      { ...media, caption: payload.caption },
    )
    await checkpoint({ step: 'ig_container', id: knownId(value(result, 'id')) })
    return pending
  }
  if (channel === 'youtube') {
    const media = await providerFetch(payload.media)
    const total = Number(media.headers.get('content-length'))
    if (!Number.isSafeInteger(total) || total <= 0 || !media.body)
      throw new Error('The finished video size could not be confirmed.')
    const response = await providerFetch(
      'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'X-Upload-Content-Type': 'video/mp4',
          'X-Upload-Content-Length': String(total),
        },
        body: JSON.stringify({
          snippet: {
            title: payload.title,
            description: payload.caption,
            categoryId: '22',
          },
          status: {
            privacyStatus: payload.visibility,
            selfDeclaredMadeForKids: false,
          },
        }),
      },
    )
    const session = trustedUploadUrl(response.headers.get('location'), [
      'www.googleapis.com',
      'youtube.googleapis.com',
    ])
    await checkpoint({ step: 'yt_upload', session, total })
    const upload = await providerFetch(
      session,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'video/mp4',
          'Content-Length': String(total),
        },
        body: media.body,
        duplex: 'half',
      } as RequestInit,
      120_000,
    )
    const done = {
      step: 'yt_video',
      id: knownId(value(object(await upload.json()), 'id')),
    }
    await checkpoint(done)
    return inspectPost(channel, payload, done, token)
  }
  throw new Error('This channel is manual.')
}

export function providerFailure(
  error: unknown,
  attempted: boolean,
): ProviderOutcome {
  if (
    error instanceof ProviderError &&
    error.status < 500 &&
    error.status !== 408 &&
    error.status !== 409
  ) {
    return attempted
      ? {
          ...unknownReceipt,
          message: `The platform returned HTTP ${error.status} while checking delivery. Review the receipt before retrying.`,
        }
      : {
          status: 'failed',
          message: `The platform returned HTTP ${error.status}. Check its connection or account permissions.`,
        }
  }
  return unknownReceipt
}
