// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import type { AuthInfo } from '@modelcontextprotocol/server'

const owner = 'f8b5e475-eaee-4b1c-9cf1-e40b7195a22f'
const authorization = {
  token: 'test-token',
  clientId: 'chatgpt-test',
  scopes: ['business:read'],
  extra: { subject: owner, email: 'owner@example.com' },
} satisfies AuthInfo

vi.mock('@/lib/mcp/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/mcp/auth')>()
  return {
    ...actual,
    authorizeMcpBearer: vi.fn(async (header: string | null) => {
      if (header !== 'Bearer test-token') {
        throw new actual.McpAuthorizationError(
          'A Bearer access token is required',
        )
      }
      return authorization
    }),
  }
})

const insert = vi.fn().mockResolvedValue({ error: null })
const rpc = vi.fn().mockResolvedValue({
  data: [{ allowed: true, retry_after_seconds: 0 }],
  error: null,
})
const publishingDraft = vi.fn()
const publishingUpdateResult = vi.fn()
const publishingUpdate = vi.fn(() => {
  const query = {
    eq: () => query,
    select: () => ({ maybeSingle: publishingUpdateResult }),
  }
  return query
})
const approvalAudit = vi.fn()
const storageInfo = vi.fn()
const signMedia = vi.fn()

vi.mock('@/supabase/server', () => ({
  createAdminClient: () => ({
    rpc,
    from: (table: string) => ({
      insert: table === 'mcp_action_audit' ? approvalAudit : insert,
      ...(table === 'content_publishing_drafts'
        ? {
            select: () => ({ eq: () => ({ maybeSingle: publishingDraft }) }),
            update: publishingUpdate,
          }
        : {}),
    }),
    storage: {
      from: () => ({ info: storageInfo, createSignedUrl: signMedia }),
    },
  }),
}))

import { POST } from './route'
import {
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  MCP_TOOL_NAMES,
} from '@/lib/mcp/release'

const endpoint = 'https://sightings.sasquatchcarpet.com/mcp'

function request(body: Record<string, unknown>, headers?: HeadersInit) {
  return new NextRequest(endpoint, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: {
      Authorization: 'Bearer test-token',
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
      ...headers,
    },
  })
}

async function rpcPayload(response: Response) {
  const text = await response.text()
  if (response.headers.get('content-type')?.includes('text/event-stream')) {
    const data = text
      .split('\n')
      .find((line) => line.startsWith('data: '))
      ?.slice(6)
    if (!data) throw new Error(`Missing SSE data frame: ${text}`)
    return JSON.parse(data)
  }
  return JSON.parse(text)
}

const modernMeta = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientInfo': {
    name: 'chatgpt-regression-test',
    version: '1',
  },
  'io.modelcontextprotocol/clientCapabilities': {},
}

async function callTool(name: string, args: Record<string, unknown>) {
  return rpcPayload(
    await POST(
      request(
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args, _meta: modernMeta },
        },
        {
          'MCP-Protocol-Version': '2026-07-28',
          'MCP-Method': 'tools/call',
          'MCP-Name': name,
        },
      ),
    ),
  )
}

describe('/mcp authentication', () => {
  beforeEach(() => {
    authorization.scopes = ['business:read']
    insert.mockClear()
    rpc.mockClear()
    publishingDraft.mockReset()
    storageInfo.mockReset()
    signMedia.mockReset()
  })

  it('delivers the private publishing review card as an MCP Apps resource', async () => {
    const uri = 'ui://sightings/publishing-review.html'
    const response = await POST(
      request(
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'resources/read',
          params: { uri, _meta: modernMeta },
        },
        {
          'MCP-Protocol-Version': '2026-07-28',
          'MCP-Method': 'resources/read',
          'MCP-Name': uri,
        },
      ),
    )
    expect(response.status).toBe(200)
    expect(await rpcPayload(response)).toMatchObject({
      result: {
        contents: [
          {
            uri,
            mimeType: 'text/html;profile=mcp-app',
            text: expect.stringContaining('Approve this version'),
          },
        ],
      },
    })
  })

  it('returns an OAuth discovery challenge without a Bearer token', async () => {
    const response = await POST(
      new NextRequest('https://sightings.sasquatchcarpet.com/mcp', {
        method: 'POST',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-06-18',
            capabilities: {},
            clientInfo: { name: 'test', version: '1' },
          },
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'Unauthorized' })
    expect(response.headers.get('www-authenticate')).toContain(
      'resource_metadata="https://sightings.sasquatchcarpet.com/.well-known/oauth-protected-resource"',
    )
  })

  it('serves discovery, tool listing, and a read-only tool call over MCP 2026-07-28', async () => {
    const discover = await POST(
      request(
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'server/discover',
          params: { _meta: modernMeta },
        },
        {
          'MCP-Protocol-Version': '2026-07-28',
          'MCP-Method': 'server/discover',
        },
      ),
    )
    expect(discover.status).toBe(200)
    expect(await rpcPayload(discover)).toMatchObject({
      result: {
        supportedVersions: ['2026-07-28'],
        capabilities: { tools: {}, events: {} },
      },
    })

    const list = await POST(
      request(
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/list',
          params: { _meta: modernMeta },
        },
        {
          'MCP-Protocol-Version': '2026-07-28',
          'MCP-Method': 'tools/list',
        },
      ),
    )
    expect(list.status).toBe(200)
    const listed = await rpcPayload(list)
    expect(listed.result.tools).toHaveLength(MCP_TOOL_NAMES.length)
    expect(listed.result.tools).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'get_capability_catalog' }),
        expect.objectContaining({ name: 'list_unscheduled_appointments' }),
        expect.objectContaining({
          name: 'import_chat_finished_video',
          _meta: expect.objectContaining({ 'openai/fileParams': ['file'] }),
        }),
        expect.objectContaining({
          name: 'review_publishing_drafts_in_chat',
          _meta: expect.objectContaining({
            ui: { resourceUri: 'ui://sightings/publishing-review.html' },
          }),
        }),
        expect.objectContaining({
          name: 'approve_publishing_from_card',
          _meta: expect.objectContaining({ ui: { visibility: ['app'] } }),
        }),
      ]),
    )

    const call = await POST(
      request(
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'get_capability_catalog',
            arguments: {},
            _meta: modernMeta,
          },
        },
        {
          'MCP-Protocol-Version': '2026-07-28',
          'MCP-Method': 'tools/call',
          'MCP-Name': 'get_capability_catalog',
        },
      ),
    )
    expect(call.status).toBe(200)
    const called = await rpcPayload(call)
    expect(called.error).toBeUndefined()
    expect(called).toMatchObject({
      result: {
        structuredContent: {
          server: { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
        },
      },
    })
  })

  it('keeps the legacy initialize and tools/list flow working', async () => {
    const initialize = await POST(
      request({
        jsonrpc: '2.0',
        id: 10,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'legacy-regression-test', version: '1' },
        },
      }),
    )
    expect(initialize.status).toBe(200)
    expect(await rpcPayload(initialize)).toMatchObject({
      result: {
        protocolVersion: '2025-11-25',
        serverInfo: { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
      },
    })

    const list = await POST(
      request(
        {
          jsonrpc: '2.0',
          id: 11,
          method: 'tools/list',
          params: {},
        },
        { 'MCP-Protocol-Version': '2025-11-25' },
      ),
    )
    expect(list.status).toBe(200)
    expect((await rpcPayload(list)).result.tools).toHaveLength(
      MCP_TOOL_NAMES.length,
    )
  })
})

describe('finished video transfer to chat', () => {
  const id = 'aec1cc05-a7ec-4434-8606-2ed31209111b'
  const revision = 'fe35fa35-2bcb-4544-8ea3-e88b73332925'
  const sourceRevision = 'e0cc43d9-791f-41df-8de2-1f49ca8feea8'
  const path = `publishing-uploads/2026-12-08_${sourceRevision}_Synthetic cut.mp4`
  const downloadUrl = 'https://storage.example.test/finished.mp4?token=mock'
  const name = 'get_publishing_video_for_chat'
  const row = {
    id,
    revision,
    source_revision: sourceRevision,
    source_date: '2026-12-08',
    test_mode: false,
    media_kind: 'video',
    media_path: path,
    status: 'draft',
  }

  async function transfer(ref = { id, revision }) {
    return callTool(name, ref)
  }

  beforeEach(() => {
    authorization.scopes = ['business:read', 'content:publish']
    publishingDraft.mockReset().mockResolvedValue({ data: row, error: null })
    storageInfo.mockReset().mockResolvedValue({
      data: { contentType: 'video/mp4', size: 100 },
      error: null,
    })
    signMedia
      .mockReset()
      .mockResolvedValue({ data: { signedUrl: downloadUrl }, error: null })
  })

  it('returns an expiring download of the exact draft video before approval', async () => {
    const result = await transfer()
    expect(result.result.structuredContent).toEqual({
      video: {
        id,
        revision,
        fileName: 'Synthetic cut.mp4',
        mimeType: 'video/mp4',
        downloadUrl,
        expiresInSeconds: 300,
      },
    })
    expect(signMedia).toHaveBeenCalledTimes(1)
    expect(signMedia).toHaveBeenCalledWith(path, 300, {
      download: 'Synthetic cut.mp4',
    })
  })

  it('refuses stale revisions, photos, and invalid MP4 metadata without signing', async () => {
    const stale = await transfer({ id, revision: sourceRevision })
    expect(stale.result).toMatchObject({ isError: true })

    publishingDraft.mockResolvedValueOnce({
      data: { ...row, media_kind: 'photo' },
      error: null,
    })
    const photo = await transfer()
    expect(photo.result).toMatchObject({ isError: true })

    storageInfo.mockResolvedValueOnce({
      data: { contentType: 'text/html', size: 100 },
      error: null,
    })
    const wrongFile = await transfer()
    expect(wrongFile.result).toMatchObject({ isError: true })
    expect(signMedia).not.toHaveBeenCalled()
  })

  it('requires the existing publishing grant before reading the asset', async () => {
    authorization.scopes = ['business:read']
    const result = await transfer()
    expect(result.result).toMatchObject({ isError: true })
    expect(publishingDraft).not.toHaveBeenCalled()
    expect(signMedia).not.toHaveBeenCalled()
  })
})

describe('publishing approval relayed from chat', () => {
  const name = 'record_publishing_chat_approval'
  const id = 'aec1cc05-a7ec-4434-8606-2ed31209111b'
  const revision = 'fe35fa35-2bcb-4544-8ea3-e88b73332925'
  const destinationRevision = 'e0cc43d9-791f-41df-8de2-1f49ca8feea8'
  const approval = {
    id,
    revision,
    destinationRevision,
    test: true,
    ownerApproved: true,
    ownerMessage: 'I approve this private mock draft.',
  }
  const mockDraft = {
    id,
    revision,
    version: 0,
    source_date: '2026-12-08',
    test_mode: true,
    channel: 'youtube',
    media_kind: 'video',
    media_path: 'publishing-mock/sample.mp4',
    visibility: 'private',
    title: 'Synthetic draft',
    caption: 'Private mock review only.',
    link: null,
    destination: {
      revision: destinationRevision,
      mode: 'mock',
      channelLabel: 'YouTube',
      accountId: 'mock-youtube',
      accountLabel: 'Mock YouTube business account',
      composerUrl: 'https://studio.youtube.com',
    },
    status: 'draft',
    scheduled_at: null,
    platform_id: null,
    permalink: null,
    message: null,
  }

  beforeEach(() => {
    vi.stubEnv('SIGHTINGS_PUBLISHING_ALLOW_MOCK', 'true')
    authorization.scopes = ['business:read', 'content:publish']
    publishingDraft
      .mockReset()
      .mockResolvedValue({ data: mockDraft, error: null })
    publishingUpdate.mockClear()
    publishingUpdateResult.mockReset().mockResolvedValue({
      data: { ...mockDraft, status: 'approved' },
      error: null,
    })
    approvalAudit.mockReset().mockResolvedValue({ error: null })
  })

  afterEach(() => vi.unstubAllEnvs())

  it('audits the relay and approves the exact mock revision without scheduling', async () => {
    const result = await callTool(name, approval)
    expect(result.result.structuredContent.draft).toMatchObject({
      id,
      revision,
      status: 'approved',
      schedule: null,
      platformId: null,
    })
    expect(approvalAudit).toHaveBeenCalledWith({
      actor_user_id: owner,
      action_type: 'publishing_approval_relay',
      status: 'requested',
      target_ids: {
        draft_id: id,
        draft_revision: revision,
        destination_revision: destinationRevision,
      },
      payload_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
      result: { source: 'chat_relay', client_id: 'chatgpt-test', test: true },
    })
    expect(publishingUpdate.mock.calls).toEqual([
      [
        {
          status: 'approved',
          approved_revision: revision,
          approved_by: owner,
          approved_at: expect.any(String),
          updated_at: expect.any(String),
          version: 1,
        },
      ],
    ])
  })

  it('rejects a decline, stale draft, changed destination, or mock/live mismatch', async () => {
    for (const changed of [
      { ownerApproved: false },
      { revision: destinationRevision },
      { destinationRevision: revision },
      { test: false },
    ]) {
      const result = await callTool(name, { ...approval, ...changed })
      expect(result.result).toMatchObject({ isError: true })
    }
    expect(approvalAudit).not.toHaveBeenCalled()
    expect(publishingUpdate).not.toHaveBeenCalled()
  })

  it('requires publishing access and preserves the draft if the audit fails', async () => {
    authorization.scopes = ['business:read']
    const denied = await callTool(name, approval)
    expect(denied.result).toMatchObject({ isError: true })
    expect(publishingDraft).not.toHaveBeenCalled()

    authorization.scopes = ['business:read', 'content:publish']
    approvalAudit.mockResolvedValueOnce({ error: { code: 'test-error' } })
    const failed = await callTool(name, approval)
    expect(failed.result).toMatchObject({ isError: true })
    expect(publishingUpdate).not.toHaveBeenCalled()
  })
})
