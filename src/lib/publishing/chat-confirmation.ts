import {
  acceptedContent,
  createRequestStateCodec,
  inputRequired,
  type ServerContext,
} from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { createAdminClient } from '@/supabase/server'
import {
  approvePublishingDraft,
  getPublishingDraft,
  PublishingError,
} from './queue'
import { draftRef, draftViewSchema } from './shared'

const context = z.object({
  kind: z.literal('approve_sightings_draft'),
  ref: draftRef,
})
const envelope = z.object({
  'io.modelcontextprotocol/protocolVersion': z.string().optional(),
  'io.modelcontextprotocol/clientCapabilities': z
    .object({
      elicitation: z
        .object({
          form: z.object({}).optional(),
          url: z.object({}).optional(),
        })
        .optional(),
      extensions: z
        .object({
          'openai/elicitation': z.object({ form: z.object({}) }).optional(),
        })
        .optional(),
    })
    .optional(),
})
const confirmationUnavailable = z.object({
  reason: z.enum([
    'signing_not_configured',
    'no_protocol_envelope',
    'no_client_capabilities',
    'form_not_advertised',
  ]),
  protocol: z.string().nullable(),
})
const confirmation = z.object({
  approve: z
    .boolean()
    .describe('Approve this exact draft for later publishing'),
})
export const chatConfirmationResult = z.object({
  status: z.enum(['approved', 'declined', 'unavailable']),
  draft: draftViewSchema.optional(),
  message: z.string(),
  availability: confirmationUnavailable.optional(),
})

export function publishingRequestState() {
  const key = Buffer.from(
    process.env.SIGHTINGS_PUBLISHING_TOKEN_KEY ?? '',
    'base64',
  )
  return key.length === 32
    ? createRequestStateCodec<z.infer<typeof context>>({
        key,
        ttlSeconds: 15 * 60,
        bind: (ctx) => String(ctx.http?.authInfo?.extra?.subject ?? ''),
      })
    : null
}

type Db = ReturnType<typeof createAdminClient>
type Ref = z.infer<typeof draftRef>

export async function requestDraftConfirmation(
  db: Db,
  subject: string,
  ref: Ref,
  ctx: ServerContext,
) {
  const codec = publishingRequestState()
  const clientEnvelope = envelope.safeParse(ctx.mcpReq.envelope).data
  const client = clientEnvelope?.['io.modelcontextprotocol/clientCapabilities']
  const formMode = client?.elicitation
  // The SDK treats an empty elicitation declaration as support for forms.
  const supportsForm = formMode && (formMode.form || !formMode.url)
  if (!codec || !supportsForm)
    return {
      status: 'unavailable' as const,
      message:
        'This chat does not support the owner confirmation form. The draft is still waiting for approval.',
      availability: {
        reason: !codec
          ? ('signing_not_configured' as const)
          : !clientEnvelope
            ? ('no_protocol_envelope' as const)
            : !client
              ? ('no_client_capabilities' as const)
              : ('form_not_advertised' as const),
        protocol:
          clientEnvelope?.['io.modelcontextprotocol/protocolVersion'] ?? null,
      },
    }

  const responses = ctx.mcpReq.inputResponses
  if (responses && Object.keys(responses).length) {
    const state = context.safeParse(ctx.mcpReq.requestState())
    if (
      !state.success ||
      state.data.ref.id !== ref.id ||
      state.data.ref.revision !== ref.revision
    )
      throw new PublishingError(
        'This confirmation expired or is for a different version.',
        409,
      )

    const accepted = acceptedContent(responses, 'owner', confirmation)
    if (accepted?.approve !== true)
      return {
        status: 'declined' as const,
        message: 'The draft is still waiting for approval.',
      }
    return {
      status: 'approved' as const,
      draft: await approvePublishingDraft(db, ref.id, ref.revision, subject),
      message: 'Approved for later publishing. Nothing was scheduled or sent.',
    }
  }

  const row = await getPublishingDraft(db, ref.id)
  if (
    row.revision !== ref.revision ||
    row.status !== 'draft' ||
    !row.destination
  )
    throw new PublishingError(
      'Review the current draft and destination before approving.',
      409,
    )

  const extended = formMode.form && client?.extensions?.['openai/elicitation']
  const message = [
    `Approve this ${row.test ? 'mock ' : ''}${row.destination.channelLabel} draft for ${row.destination.accountLabel}?`,
    row.title,
    row.caption,
    row.link,
    'This saves approval only. Harry can schedule or publish later when you ask.',
  ]
    .filter(Boolean)
    .join('\n\n')
  return inputRequired({
    requestState: await codec.mint(
      { kind: 'approve_sightings_draft', ref },
      ctx,
    ),
    inputRequests: {
      owner: inputRequired.elicit({
        mode: 'form',
        message,
        requestedSchema: extended
          ? { type: 'object', properties: {} }
          : confirmation,
        ...(extended
          ? {
              _meta: {
                'openai/elicitation': {
                  requestedSchema: z.toJSONSchema(confirmation, {
                    target: 'draft-7',
                  }),
                },
              },
            }
          : {}),
      }),
    },
  })
}
