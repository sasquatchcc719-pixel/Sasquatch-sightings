// @vitest-environment node
import type { ServerContext } from '@modelcontextprotocol/server'
import { afterEach, expect, it, vi } from 'vitest'
import {
  publishingRequestState,
  requestDraftConfirmation,
} from './chat-confirmation'

const mocks = vi.hoisted(() => ({ get: vi.fn(), approve: vi.fn() }))
vi.mock('./queue', () => ({
  getPublishingDraft: mocks.get,
  approvePublishingDraft: mocks.approve,
  PublishingError: Error,
}))

const db = {} as Parameters<typeof requestDraftConfirmation>[0]
const ref = {
  id: '0de2136f-7e8c-4dce-88a9-982f64fef079',
  revision: 'cb4e9434-dc98-466e-998d-ed8de19c1187',
}

const clientContext = (subject = 'owner', elicitation = {}) =>
  ({
    http: { authInfo: { extra: { subject } } },
    mcpReq: {
      envelope: {
        'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        'io.modelcontextprotocol/clientCapabilities': {
          elicitation,
          extensions: { 'openai/elicitation': { form: {} } },
        },
      },
    },
  }) as unknown as ServerContext

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

it('requests confirmation without approving, and accepts only the exact signed retry', async () => {
  vi.stubEnv(
    'SIGHTINGS_PUBLISHING_TOKEN_KEY',
    Buffer.alloc(32, 7).toString('base64'),
  )
  const ctx = clientContext('owner', { form: {} })
  mocks.get.mockResolvedValue({
    ...ref,
    status: 'draft',
    caption: 'Channel copy.',
    destination: {
      channelLabel: 'Facebook',
      accountLabel: 'Sasquatch Carpet Cleaning',
    },
  })
  const form = await requestDraftConfirmation(db, 'owner', ref, ctx)
  expect(form).toMatchObject({
    resultType: 'input_required',
    inputRequests: {
      owner: {
        method: 'elicitation/create',
        params: { message: expect.stringContaining('Channel copy.') },
      },
    },
  })
  expect(mocks.approve).not.toHaveBeenCalled()
  if (!('resultType' in form)) throw new Error('No confirmation was returned')
  const codec = publishingRequestState()!
  const verified = await codec.verify(form.requestState!, ctx)
  await expect(
    codec.verify(form.requestState!, clientContext('someone-else')),
  ).rejects.toThrow('bind')

  ctx.mcpReq.requestState = (() => verified) as typeof ctx.mcpReq.requestState
  ctx.mcpReq.inputResponses = { owner: { action: 'decline' } }
  await expect(
    requestDraftConfirmation(db, 'owner', ref, ctx),
  ).resolves.toMatchObject({ status: 'declined' })
  ctx.mcpReq.inputResponses = {
    owner: { action: 'accept', content: { approve: true } },
  }
  await expect(
    requestDraftConfirmation(db, 'owner', { ...ref, revision: ref.id }, ctx),
  ).rejects.toThrow('different version')
  expect(mocks.approve).not.toHaveBeenCalled()

  await expect(
    requestDraftConfirmation(db, 'owner', ref, ctx),
  ).resolves.toMatchObject({ status: 'approved' })
  expect(mocks.approve).toHaveBeenCalledWith(db, ref.id, ref.revision, 'owner')
})

it('leaves the draft unchanged when the client cannot ask the owner', async () => {
  vi.stubEnv(
    'SIGHTINGS_PUBLISHING_TOKEN_KEY',
    Buffer.alloc(32, 7).toString('base64'),
  )
  await expect(
    requestDraftConfirmation(db, 'owner', ref, { mcpReq: {} } as ServerContext),
  ).resolves.toMatchObject({
    status: 'unavailable',
    availability: { reason: 'no_protocol_envelope' },
  })
  await expect(
    requestDraftConfirmation(
      db,
      'owner',
      ref,
      clientContext('owner', { url: {} }),
    ),
  ).resolves.toMatchObject({
    status: 'unavailable',
    availability: { reason: 'form_not_advertised', protocol: '2026-07-28' },
  })
  expect(mocks.approve).not.toHaveBeenCalled()
})

it('uses the standard form for clients with an empty elicitation capability', async () => {
  vi.stubEnv(
    'SIGHTINGS_PUBLISHING_TOKEN_KEY',
    Buffer.alloc(32, 7).toString('base64'),
  )
  mocks.get.mockResolvedValue({
    ...ref,
    status: 'draft',
    caption: 'Private preview.',
    destination: { channelLabel: 'Facebook', accountLabel: 'Mock Page' },
  })
  await expect(
    requestDraftConfirmation(db, 'owner', ref, clientContext()),
  ).resolves.toMatchObject({
    resultType: 'input_required',
    inputRequests: {
      owner: {
        params: {
          requestedSchema: { properties: { approve: { type: 'boolean' } } },
        },
      },
    },
  })
  expect(mocks.approve).not.toHaveBeenCalled()
})
