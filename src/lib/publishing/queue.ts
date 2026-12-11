import {
  availableAuthorizations,
  canAuthorize,
  MetaPublishingAccessError,
} from './authorization'
import { createHash, randomUUID } from 'node:crypto'
import { createAdminClient } from '@/supabase/server'
import {
  getDailyEdit,
  getStudioEdit,
  editSourcesStillCleared,
} from '@/lib/daily-edit/store'
import { mountainDateKey } from '@/lib/ops/calendar-dates'
import { DAILY_EDIT_BUCKET } from '@/lib/daily-edit/shared'
import { loadMusicLibrary, musicIsInSeason } from '@/lib/daily-edit/music'
import { finishedVideoPrefix, finishedVideoSource } from './finished-video'
import {
  providerConfigured,
  hasProvisionedToken,
  providerFailure,
  sendToProvider,
  unknownReceipt,
  verifyProvider,
  type ProviderOutcome,
} from './providers'
import {
  channelCatalog,
  destination,
  publishingApi,
  publishingPage,
  type Channel,
  type Destination,
  type DraftView,
  type destinationInput,
  type prepareInput,
  type runInput,
} from './shared'
import { z } from 'zod'

const drafts = 'content_publishing_drafts'
const destinations = 'content_publishing_destinations'
const origin = 'https://sightings.sasquatchcarpet.com'
const demoSource = 'ad72cfaa-89a0-4c27-b9c3-a1fff79d433a'
const testEnabled = () => process.env.SIGHTINGS_PUBLISHING_ALLOW_MOCK === 'true'
type Db = ReturnType<typeof createAdminClient>
type TargetRow = {
  channel: Channel
  revision: string
  channel_label: string
  account_id: string
  account_label: string
  composer_url: string
  connector: 'manual' | 'api'
}
type Row = {
  id: string
  revision: string
  version: number
  test_mode: boolean
  channel: Channel
  source_date: string
  source_revision: string
  media_path: string
  media_kind: DraftView['mediaKind']
  destination: Destination | null
  caption: string
  title: string
  link: string | null
  visibility: DraftView['visibility']
  status: DraftView['status']
  approved_by: string | null
  approved_revision: string | null
  approved_at: string | null
  scheduled_at: string | null
  attempted_at: string | null
  next_check_at: string | null
  platform_id: string | null
  permalink: string | null
  message: string | null
  provider_data: Parameters<typeof sendToProvider>[2]
}

export class PublishingError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}

function dbError(error: unknown) {
  if (error) throw new Error('Publishing storage request failed.')
}
function activeMode(
  channel: Channel,
  kind: Row['media_kind'],
  target: TargetRow,
  visibility: Row['visibility'],
): Destination['mode'] {
  if (
    channel === 'youtube' &&
    visibility === 'public' &&
    process.env.SIGHTINGS_PUBLISHING_YOUTUBE_PUBLIC !== 'true'
  )
    return 'manual'
  return target.connector === 'api' &&
    providerConfigured(channel) &&
    (channelCatalog[channel].direct as string[]).includes(kind)
    ? 'api'
    : 'manual'
}
function externalCaption(row: Pick<Row, 'channel' | 'caption' | 'link'>) {
  return row.link && row.channel !== 'google_business'
    ? `${row.caption}\n\n${row.link}`
    : row.caption
}
function demoDestination(channel: Channel): Destination {
  return {
    revision: demoSource,
    channelLabel: channelCatalog[channel].label,
    accountId: `mock-${channel}`,
    accountLabel: `Mock ${channelCatalog[channel].label} business account`,
    composerUrl: `${origin}${publishingPage}?test=1`,
    mode: channelCatalog[channel].direct.length ? 'mock' : 'manual',
  }
}
function assertTestEnabled(test: boolean) {
  if (test && !testEnabled())
    throw new PublishingError('The private mock workspace is disabled.', 403)
}
function domainAllowed(channel: Channel, url: string) {
  const host = new URL(url).hostname
  return (
    channel === 'eighth' ||
    (channelCatalog[channel].hosts as string[]).includes(host)
  )
}
async function findTarget(db: Db, channel: Channel) {
  const { data, error } = await db
    .from(destinations)
    .select('*')
    .eq('channel', channel)
    .maybeSingle()
  dbError(error)
  return data as TargetRow | null
}
function targetSnapshot(
  target: TargetRow,
  kind: Row['media_kind'],
  visibility: Row['visibility'],
): Destination {
  return destination.parse({
    revision: target.revision,
    channelLabel: target.channel_label,
    accountId: target.account_id,
    accountLabel: target.account_label,
    composerUrl: target.composer_url,
    mode: activeMode(target.channel, kind, target, visibility),
  })
}

export async function channelsForPublishing(db: Db, test: boolean) {
  assertTestEnabled(test)
  const [{ data, error }, authorized] = await Promise.all([
    db.from(destinations).select('*'),
    test ? Promise.resolve(new Set<string>()) : availableAuthorizations(db),
  ])
  dbError(error)
  const targets = new Map(
    (data as TargetRow[]).map((row) => [row.channel, row]),
  )
  return (Object.keys(channelCatalog) as Channel[]).map((channel) => {
    const provider =
      channel === 'facebook' || channel === 'instagram'
        ? 'meta'
        : channel === 'youtube' || channel === 'google_business'
          ? channel
          : null
    const design = channelCatalog[channel],
      target = targets.get(channel)
    return {
      channel,
      label: test ? design.label : (target?.channel_label ?? design.label),
      accountId: test
        ? demoDestination(channel).accountId
        : (target?.account_id ?? null),
      accountLabel: test
        ? demoDestination(channel).accountLabel
        : (target?.account_label ?? null),
      composer: test
        ? demoDestination(channel).composerUrl
        : (target?.composer_url ?? design.composer),
      mode: test
        ? demoDestination(channel).mode
        : target?.connector === 'api' && providerConfigured(channel)
          ? 'api'
          : 'manual',
      directMedia: design.direct,
      credentialsReady: Boolean(
        provider && (hasProvisionedToken(channel) || authorized.has(provider)),
      ),
      oauthProvider: provider && canAuthorize(provider) ? provider : null,
    }
  })
}

async function linkedFacebookPage(db: Db, channel: Channel) {
  if (channel !== 'instagram') return undefined
  const page = await findTarget(db, 'facebook')
  return page?.connector === 'api' ? page.account_id : undefined
}

export async function configureDestination(
  db: Db,
  input: z.infer<typeof destinationInput>,
  actor: string,
) {
  if (!domainAllowed(input.channel, input.composerUrl))
    throw new PublishingError('Use a posting screen on the selected platform.')
  if (input.mode === 'api' && !channelCatalog[input.channel].direct.length)
    throw new PublishingError('This channel uses manual posting.')
  let verified: Awaited<ReturnType<typeof verifyProvider>> | null = null
  if (input.mode === 'api') {
    try {
      verified = await verifyProvider(
        input.channel,
        input.accountId,
        await linkedFacebookPage(db, input.channel),
      )
    } catch (error) {
      if (error instanceof MetaPublishingAccessError)
        throw new PublishingError(error.message)
      throw new PublishingError(
        'This connection could not verify the exact account. Check the provider authorization and ID.',
      )
    }
  }
  const { error } = await db.from(destinations).upsert({
    channel: input.channel,
    revision: randomUUID(),
    channel_label:
      input.channel === 'eighth'
        ? (input.channelLabel ?? 'Nextdoor')
        : channelCatalog[input.channel].label,
    account_id: input.accountId,
    account_label: verified?.label ?? input.accountLabel,
    composer_url: input.composerUrl,
    connector: input.mode,
    updated_by: actor,
    updated_at: new Date().toISOString(),
  })
  dbError(error)
  return { verified }
}
function studioProjectFromMedia(path: string) {
  const [prefix, id] = path.split('/')
  return prefix === 'studio' && z.uuid().safeParse(id).success ? id : undefined
}

async function source(
  db: Db,
  date: string | undefined,
  revision?: string,
  studioProject?: string,
  options: { includeTrash?: boolean } = {},
) {
  const row = studioProject
    ? await getStudioEdit(db, studioProject, options)
    : date
      ? await getDailyEdit(db, date)
      : null
  if (
    !row ||
    row.status !== 'approved' ||
    !row.artifact ||
    !row.plan ||
    !['photo', 'video'].includes(row.plan.decision) ||
    (revision && row.revision !== revision) ||
    !(await editSourcesStillCleared(db, row))
  )
    throw new PublishingError(
      'This Daily Edit must be approved and cleared for publication.',
      409,
    )
  if (row.plan.track && !row.remove_music) {
    const track = (await loadMusicLibrary()).find(
      ({ id }) => id === row.plan?.track,
    )
    if (!track || !musicIsInSeason(track))
      throw new PublishingError(
        'Reapprove a Daily Edit with an eligible soundtrack.',
        409,
      )
  }
  return {
    artifact: row.artifact,
    date: row.service_date ?? mountainDateKey(new Date(row.requested_at)),
    revision: row.revision,
    kind: row.plan.decision as Row['media_kind'],
  }
}

async function revalidateMedia(db: Db, row: Row) {
  assertTestEnabled(row.test_mode)
  if (row.test_mode) return
  if (row.media_path.startsWith(finishedVideoPrefix)) {
    const ready = await finishedVideoSource(
      db,
      row.media_path.slice(finishedVideoPrefix.length),
      row.source_date,
    )
    if (ready?.revision !== row.source_revision || row.media_kind !== 'video')
      throw new PublishingError(
        'The finished video is no longer available.',
        409,
      )
    return
  }
  const ready = await source(
    db,
    row.source_date,
    row.source_revision,
    studioProjectFromMedia(row.media_path),
    { includeTrash: true },
  )
  if (
    row.media_path !==
    (ready.kind === 'video' && row.media_kind === 'photo'
      ? `${ready.artifact}.poster.jpg`
      : ready.artifact)
  ) {
    throw new PublishingError('The approved media changed.', 409)
  }
}

async function revalidateDestination(db: Db, row: Row) {
  if (!row.destination)
    throw new PublishingError(
      'The owner must select the exact destination account, then prepare this draft again.',
      409,
    )
  if (row.test_mode) return row.destination
  const current = await findTarget(db, row.channel)
  if (
    !current ||
    current.revision !== row.destination.revision ||
    activeMode(row.channel, row.media_kind, current, row.visibility) !==
      row.destination.mode
  ) {
    throw new PublishingError(
      'The destination or connection changed. Prepare and approve a new version.',
      409,
    )
  }
  return row.destination
}

async function getRow(db: Db, id: string) {
  const { data, error } = await db
    .from(drafts)
    .select('*')
    .eq('id', id)
    .maybeSingle()
  dbError(error)
  if (!data) throw new PublishingError('Publishing draft not found.', 404)
  const row = data as Row
  assertTestEnabled(row.test_mode)
  return row
}
async function change(db: Db, row: Row, patch: Partial<Row>) {
  const { data, error } = await db
    .from(drafts)
    .update({
      ...patch,
      updated_at: new Date().toISOString(),
      version: row.version + 1,
    })
    .eq('id', row.id)
    .eq('version', row.version)
    .select('*')
    .maybeSingle()
  dbError(error)
  return data as Row | null
}
function view(row: Row): DraftView {
  const preview = `${origin}${publishingApi}/media?id=${row.id}&revision=${row.revision}`
  const workspace = `${origin}${publishingPage}?${row.test_mode ? 'test=1&' : ''}draft=${row.id}`
  return {
    id: row.id,
    revision: row.revision,
    date: row.source_date,
    ...(studioProjectFromMedia(row.media_path) && {
      studioProject: studioProjectFromMedia(row.media_path),
      sourceRevision: row.source_revision,
    }),
    finishedVideo: row.media_path.startsWith(finishedVideoPrefix)
      ? row.media_path.slice(finishedVideoPrefix.length)
      : undefined,
    channel: row.channel,
    test: row.test_mode,
    mediaKind: row.media_kind,
    title: row.title,
    caption: row.caption,
    link: row.link,
    visibility: row.visibility,
    destination: row.destination,
    status: row.status,
    schedule: row.scheduled_at,
    platformId: row.platform_id,
    permalink: row.permalink,
    message: row.message,
    preview,
    workspace,
    pack:
      row.destination?.mode === 'manual' &&
      row.approved_revision === row.revision &&
      ['approved', 'scheduled', 'manual'].includes(row.status)
        ? {
            download: `${preview}&download=1`,
            caption: row.link ? `${row.caption}\n\n${row.link}` : row.caption,
            postingScreen: row.destination.composerUrl,
          }
        : null,
  }
}

export async function listPublishingDrafts(
  db: Db,
  test: boolean,
  channel?: Channel,
) {
  assertTestEnabled(test)
  let query = db.from(drafts).select('*').eq('test_mode', test)
  if (channel) query = query.eq('channel', channel)
  const { data, error } = await query
    .order('updated_at', { ascending: false })
    .limit(80)
  dbError(error)
  return (data as Row[]).map(view)
}

export async function getPublishingDraft(db: Db, id: string) {
  return view(await getRow(db, id))
}

export async function preparePublishingDraft(
  db: Db,
  input: z.infer<typeof prepareInput>,
) {
  assertTestEnabled(input.test)
  if (
    input.studioProject
      ? input.test || input.finishedVideo || input.date || !input.sourceRevision
      : !input.date
  )
    throw new PublishingError(
      'Choose a service date or the exact approved Content Studio project revision.',
    )
  if (
    input.finishedVideo &&
    (input.test ||
      input.sourceRevision ||
      input.mediaKind === 'photo' ||
      input.channel === 'google_business')
  )
    throw new PublishingError(
      'Use a finished video with a video draft in the business queue.',
    )
  const ready = input.test
    ? {
        revision: demoSource,
        artifact: '',
        kind: 'video' as const,
        date: input.date!,
      }
    : input.finishedVideo
      ? await finishedVideoSource(db, input.finishedVideo, input.date!)
      : await source(db, input.date, input.sourceRevision, input.studioProject)
  if (!ready)
    throw new PublishingError(
      'The finished video could not be found for that date.',
      404,
    )
  const sourceDate = input.date ?? ('date' in ready ? ready.date : undefined)
  if (!sourceDate)
    throw new PublishingError('The edit has no valid source date.')
  const kind =
    input.mediaKind ??
    (input.channel === 'google_business' ? 'photo' : ready.kind)
  if (input.channel === 'google_business' && (kind !== 'photo' || !input.link))
    throw new PublishingError(
      'Google Updates need a photo and a Learn more link.',
    )
  if (input.channel === 'youtube' && (kind !== 'video' || !input.title))
    throw new PublishingError('YouTube needs a video and its title.')
  if (!input.test && ready.kind === 'photo' && kind === 'video')
    throw new PublishingError('The approved Daily Edit is a photo.')
  const visibility = input.test
    ? 'private'
    : (input.visibility ?? (input.channel === 'youtube' ? 'private' : 'public'))
  if (input.test && input.visibility === 'public')
    throw new PublishingError('Mock uploads are always private.')
  if (!input.test && input.channel !== 'youtube' && visibility === 'private')
    throw new PublishingError(
      'This platform’s publishing queue uses its public business feed.',
    )
  const postText = externalCaption({ ...input, link: input.link ?? null })
  const max =
    input.channel === 'google_business'
      ? 1500
      : input.channel === 'instagram'
        ? 2200
        : 5000
  if (postText.length > max)
    throw new PublishingError(
      `The approved text must be ${max} characters or fewer for this channel.`,
    )
  const media = input.test
    ? `publishing-mock/sample.${kind === 'photo' ? 'jpg' : 'mp4'}`
    : ready.kind === 'video' && kind === 'photo'
      ? `${ready.artifact}.poster.jpg`
      : ready.artifact
  const target = input.test ? null : await findTarget(db, input.channel)
  const selected = input.test
    ? demoDestination(input.channel)
    : target
      ? targetSnapshot(target, kind, visibility)
      : null
  const { data, error } = await db
    .from(drafts)
    .select('*')
    .eq('test_mode', input.test)
    .eq('source_date', sourceDate)
    .eq('source_revision', ready.revision)
    .eq('channel', input.channel)
    .maybeSingle()
  dbError(error)
  const row = data as Row | null
  if ((row && row.revision !== input.revision) || (!row && input.revision))
    throw new PublishingError(
      'Refresh the channel draft and use its current revision.',
      409,
    )
  if (
    row &&
    (row.attempted_at ||
      !['draft', 'approved', 'scheduled', 'manual', 'held'].includes(
        row.status,
      ))
  ) {
    throw new PublishingError(
      'This version has a delivery attempt. Review its receipt before creating another post.',
      409,
    )
  }
  const patch: Partial<Row> = {
    revision: randomUUID(),
    status: 'draft',
    destination: selected,
    title: input.title ?? '',
    caption: input.caption,
    link: input.link ?? null,
    visibility,
    media_path: media,
    media_kind: kind,
    approved_by: null,
    approved_at: null,
    approved_revision: null,
    scheduled_at: null,
    message: null,
  }
  if (row) {
    const updated = await change(db, row, patch)
    if (!updated) throw new PublishingError('The draft changed.', 409)
    return view(updated)
  }
  const inserted = await db
    .from(drafts)
    .insert({
      ...patch,
      test_mode: input.test,
      source_date: sourceDate,
      source_revision: ready.revision,
      channel: input.channel,
    })
    .select('*')
    .single()
  if (inserted.error?.code === '23505')
    throw new PublishingError(
      'A draft already exists for that channel and edit.',
      409,
    )
  dbError(inserted.error)
  return view(inserted.data as Row)
}

async function approvalCandidate(db: Db, id: string, revision: string) {
  const row = await getRow(db, id)
  if (row.revision !== revision || row.status !== 'draft')
    throw new PublishingError('Review the current draft before approving.', 409)
  await revalidateMedia(db, row)
  const target = await revalidateDestination(db, row)
  return { row, target }
}

export async function publishingApprovalSnapshot(
  db: Db,
  id: string,
  revision: string,
) {
  const { row, target } = await approvalCandidate(db, id, revision)
  return {
    test: row.test_mode,
    item: {
      id: row.id,
      revision: row.revision,
      channel: row.channel,
      destination: target,
      mediaPath: row.media_path,
      mediaKind: row.media_kind,
      title: row.title,
      caption: row.caption,
      link: row.link,
    },
  }
}

export async function approvePublishingDraft(
  db: Db,
  id: string,
  revision: string,
  owner: string,
) {
  const { row } = await approvalCandidate(db, id, revision)
  return saveApproval(db, row, owner)
}

async function saveApproval(db: Db, row: Row, owner: string) {
  const updated = await change(db, row, {
    status: 'approved',
    approved_revision: row.revision,
    approved_by: owner,
    approved_at: new Date().toISOString(),
  })
  if (!updated) throw new PublishingError('The draft changed.', 409)
  return view(updated)
}

export async function approvePublishingDraftFromChat(
  db: Db,
  input: {
    id: string
    revision: string
    destinationRevision: string
    test: boolean
    ownerMessage: string
  },
  owner: string,
  clientId: string,
) {
  const { row, target } = await approvalCandidate(db, input.id, input.revision)
  if (
    row.test_mode !== input.test ||
    target.revision !== input.destinationRevision
  )
    throw new PublishingError(
      'Review the exact draft and destination again.',
      409,
    )

  const { error } = await db.from('mcp_action_audit').insert({
    actor_user_id: owner,
    action_type: 'publishing_approval_relay',
    status: 'requested',
    target_ids: {
      draft_id: row.id,
      draft_revision: row.revision,
      destination_revision: target.revision,
    },
    payload_hash: createHash('sha256')
      .update(JSON.stringify(input))
      .digest('hex'),
    result: { source: 'chat_relay', client_id: clientId, test: row.test_mode },
  })
  dbError(error)
  return saveApproval(db, row, owner)
}

export async function requestPublishing(
  db: Db,
  input: z.infer<typeof runInput>,
) {
  const row = await getRow(db, input.id)
  if (
    row.revision !== input.revision ||
    row.approved_revision !== input.revision
  )
    throw new PublishingError(
      'Owner approval is required for this exact version and destination.',
      409,
    )
  if (
    [
      'sending',
      'processing',
      'live',
      'private',
      'manual',
      'uncertain',
    ].includes(row.status)
  )
    return view(row)
  if (!['approved', 'scheduled'].includes(row.status))
    throw new PublishingError(
      'Check the receipt before requesting another attempt.',
      409,
    )
  await revalidateMedia(db, row)
  const target = await revalidateDestination(db, row)
  const at = input.at
    ? new Date(input.at).toISOString()
    : new Date().toISOString()
  const manual = target.mode === 'manual' && Date.parse(at) <= Date.now()
  const updated = await change(db, row, {
    status: manual ? 'manual' : 'scheduled',
    scheduled_at: at,
  })
  if (!updated) throw new PublishingError('The draft changed.', 409)
  return view(updated)
}

export async function publishingMedia(
  db: Db,
  id: string,
  revision: string,
  download: boolean,
  expiresIn = 120,
) {
  const row = await getRow(db, id)
  if (row.revision !== revision || (download && !view(row).pack))
    throw new PublishingError('This media version is unavailable.', 404)
  await revalidateMedia(db, row)
  if (download) await revalidateDestination(db, row)
  return signPublishingMedia(
    db,
    row.media_path,
    expiresIn,
    download
      ? `sasquatch-${row.source_date}-${row.channel}.${row.media_kind === 'video' ? 'mp4' : 'jpg'}`
      : undefined,
  )
}

export async function getPublishingVideoForChat(
  db: Db,
  id: string,
  revision: string,
) {
  const row = await getRow(db, id)
  if (row.revision !== revision || row.media_kind !== 'video')
    throw new PublishingError(
      'This finished video version is unavailable.',
      404,
    )
  await revalidateMedia(db, row)

  const fileName =
    !row.test_mode && row.media_path.startsWith(finishedVideoPrefix)
      ? row.media_path.slice(row.media_path.lastIndexOf('_') + 1)
      : `sightings-finished-${row.source_date}.mp4`
  const expiresInSeconds = 5 * 60
  const downloadUrl = await signPublishingMedia(
    db,
    row.media_path,
    expiresInSeconds,
    fileName,
  )

  return {
    id: row.id,
    revision: row.revision,
    fileName,
    mimeType: 'video/mp4' as const,
    downloadUrl,
    expiresInSeconds,
  }
}

async function signPublishingMedia(
  db: Db,
  path: string,
  expiresIn: number,
  fileName?: string,
) {
  const { data, error } = await db.storage
    .from(DAILY_EDIT_BUCKET)
    .createSignedUrl(
      path,
      expiresIn,
      fileName ? { download: fileName } : undefined,
    )
  dbError(error)
  return data!.signedUrl
}

async function dispatch(db: Db, candidate: Row) {
  const verifyOnly = candidate.status !== 'scheduled'
  let row = await change(db, candidate, {
    status: 'sending',
    attempted_at: candidate.attempted_at ?? new Date().toISOString(),
    next_check_at: new Date(Date.now() + 10 * 60_000).toISOString(),
  })
  if (!row) return
  let result: ProviderOutcome | { status: 'held' | 'manual'; message: string }
  try {
    if (row.approved_revision !== row.revision)
      throw new PublishingError('Owner approval is required.')
    // Receipt reads may continue after publication. A pending Instagram container
    // can still create a live post, so revalidate consent before advancing it.
    if (!verifyOnly || row.provider_data.step === 'ig_container')
      await revalidateMedia(db, row)
    const dest = await revalidateDestination(db, row)
    if (dest.mode === 'manual')
      result = { status: 'manual', message: 'Open the manual posting pack.' }
    else if (row.test_mode)
      result = {
        status: 'private',
        id: `mock-${row.id}`,
        message:
          'Simulated platform confirmation. This mock preview stayed private.',
      }
    else {
      const { data, error } = await db.storage
        .from(DAILY_EDIT_BUCKET)
        .createSignedUrl(row.media_path, 900)
      dbError(error)
      result = await sendToProvider(
        row.channel,
        {
          ...row,
          caption: externalCaption(row),
          mediaKind: row.media_kind,
          destination: dest,
          media: data!.signedUrl,
        },
        row.provider_data,
        async (provider_data) => {
          const updated = await change(db, row!, { provider_data })
          if (!updated)
            throw new Error('The delivery checkpoint could not be saved.')
          row = updated
        },
        verifyOnly,
        await linkedFacebookPage(db, row.channel),
      )
    }
  } catch (error) {
    result =
      error instanceof PublishingError
        ? { status: 'held', message: error.message }
        : verifyOnly && candidate.status === 'sending' && !row.provider_data.id
          ? unknownReceipt
          : providerFailure(
              error,
              verifyOnly || Object.keys(row.provider_data).length > 0,
            )
  }
  const checking = ['processing', 'uncertain'].includes(result.status)
  const age = Date.now() - Date.parse(row.attempted_at ?? '')
  await change(db, row, {
    status: result.status,
    message: result.message ?? null,
    platform_id:
      'id' in result ? (result.id ?? row.platform_id) : row.platform_id,
    permalink: 'url' in result ? (result.url ?? row.permalink) : row.permalink,
    next_check_at:
      checking && age < 24 * 60 * 60_000
        ? new Date(
            Date.now() + (age < 15 * 60_000 ? 60_000 : 15 * 60_000),
          ).toISOString()
        : null,
  })
}

export async function processPublishingQueue(db: Db, production = false) {
  const now = new Date().toISOString()
  let query = db
    .from(drafts)
    .select('*')
    .or(
      `and(status.eq.scheduled,scheduled_at.lte.${now}),and(status.in.(sending,processing,uncertain),next_check_at.lte.${now})`,
    )
  if (!production)
    query = query.or('test_mode.is.true,destination->>mode.eq.manual')
  const { data, error } = await query.order('updated_at').limit(4)
  dbError(error)
  const results = await Promise.allSettled(
    (data as Row[]).map((row) => dispatch(db, row)),
  )
  return {
    checked: results.length,
    errors: results.filter((result) => result.status === 'rejected').length,
  }
}
