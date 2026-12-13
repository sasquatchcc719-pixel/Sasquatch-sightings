import { z } from 'zod'
import { requireAnyRole } from '@/lib/auth'
import { createAdminClient } from '@/supabase/server'
import { listAuthorizedPublishingAccounts } from '@/lib/publishing/providers'
import { MetaPublishingAccessError } from '@/lib/publishing/authorization'
import {
  createFinishedVideoUpload,
  verifyFinishedVideoUpload,
  listFinishedVideos,
  renameFinishedVideo,
} from '@/lib/publishing/finished-video'
import {
  approvePublishingDraft,
  channelsForPublishing,
  configureDestination,
  getPublishingDraft,
  listPublishingDrafts,
  preparePublishingDraft,
  PublishingError,
  requestPublishing,
} from '@/lib/publishing/queue'
import {
  accountLookupChannel,
  channelKey,
  destinationInput,
  draftRef,
  finishedVideoKey,
  finishedVideoMaxBytes,
  finishedVideoTitle,
  prepareInput,
  runInput,
} from '@/lib/publishing/shared'

const roles: Parameters<typeof requireAnyRole>[0] = [
  'owner',
  'admin',
  'marketing',
]
const headers = { 'Cache-Control': 'private, no-store' }
const json = (value: object, status = 200) =>
  Response.json(value, { status, headers })
const videoSha256 = z.string().regex(/^[0-9a-f]{64}$/)
const commands = z.discriminatedUnion('action', [
  prepareInput.extend({ action: z.literal('prepare') }),
  draftRef.extend({ action: z.literal('approve') }),
  runInput.extend({ action: z.literal('publish') }),
  destinationInput.extend({ action: z.literal('destination') }),
  z.object({
    action: z.literal('upload-video'),
    title: finishedVideoTitle,
    bytes: z.number().int().positive().max(finishedVideoMaxBytes),
    sha256: videoSha256.optional(),
  }),
  z.object({
    action: z.literal('verify-video'),
    key: finishedVideoKey,
    sha256: videoSha256,
  }),
  z.object({
    action: z.literal('rename-video'),
    key: finishedVideoKey,
    title: finishedVideoTitle,
  }),
])

function failed(error: unknown) {
  if (error instanceof PublishingError)
    return json({ error: error.message }, error.status)
  if (error instanceof MetaPublishingAccessError)
    return json({ error: error.message }, 409)
  if (error instanceof Error && error.message === 'Not authorized')
    return json({ error: 'Publishing access required.' }, 403)
  console.error(
    '[publishing] request failed',
    error instanceof Error ? error.name : 'UnknownError',
  )
  return json({ error: 'Could not open the publishing queue.' }, 500)
}

export async function GET(request: Request) {
  try {
    const actor = await requireAnyRole(roles)
    const query = new URL(request.url).searchParams
    const lookup = query.get('accounts')
    if (lookup !== null) {
      if (actor.role !== 'owner') {
        return json(
          { error: 'Only the owner can look up authorized accounts.' },
          403,
        )
      }
      const channel = accountLookupChannel.safeParse(lookup)
      if (!channel.success) {
        return json(
          {
            error:
              'Choose Google Business Profile, Facebook, Instagram, or YouTube.',
          },
          400,
        )
      }
      return json({
        accounts: await listAuthorizedPublishingAccounts(channel.data),
      })
    }
    const test = query.get('test') === '1'
    const id = z.uuid().safeParse(query.get('draft'))
    const channel = channelKey.safeParse(query.get('channel'))
    const db = createAdminClient()
    if (id.success)
      return json({ draft: await getPublishingDraft(db, id.data) })
    const [channels, drafts, finishedVideos] = await Promise.all([
      channelsForPublishing(db, test),
      listPublishingDrafts(
        db,
        test,
        channel.success ? channel.data : undefined,
      ),
      test ? [] : listFinishedVideos(db),
    ])
    return json({
      channels,
      drafts,
      finishedVideos,
      owner: actor.role === 'owner',
      testAvailable: process.env.SIGHTINGS_PUBLISHING_ALLOW_MOCK === 'true',
    })
  } catch (error) {
    return failed(error)
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireAnyRole(roles)
    const parsed = commands.safeParse(await request.json().catch(() => null))
    if (!parsed.success)
      return json(
        {
          error:
            parsed.error.issues[0]?.message ?? 'Check the publishing details.',
        },
        400,
      )
    const input = parsed.data,
      db = createAdminClient()
    if (input.action === 'prepare')
      return json({ draft: await preparePublishingDraft(db, input) })
    if (actor.role !== 'owner') {
      if (input.action === 'rename-video')
        return json(
          { error: 'Only the owner can rename finished videos.' },
          403,
        )
      return json(
        { error: 'The owner manages approval, publication, and accounts.' },
        403,
      )
    }
    if (input.action === 'upload-video')
      return json(
        await createFinishedVideoUpload(db, input.title, input.sha256),
      )
    if (input.action === 'verify-video')
      return json({
        video: await verifyFinishedVideoUpload(db, input.key, input.sha256),
      })
    if (input.action === 'rename-video') {
      const video = await renameFinishedVideo(db, input.key, input.title)
      return video
        ? json({ video })
        : json({ error: 'This finished video could not be found.' }, 404)
    }
    if (input.action === 'approve')
      return json({
        draft: await approvePublishingDraft(
          db,
          input.id,
          input.revision,
          actor.id,
        ),
      })
    if (input.action === 'publish')
      return json({ draft: await requestPublishing(db, input) })
    return json(await configureDestination(db, input, actor.id))
  } catch (error) {
    return failed(error)
  }
}
