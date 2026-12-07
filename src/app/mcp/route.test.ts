// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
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

vi.mock('@/supabase/server', () => ({
  createAdminClient: () => ({
    rpc,
    from: () => ({
      insert,
    }),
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

describe('/mcp authentication', () => {
  beforeEach(() => {
    insert.mockClear()
    rpc.mockClear()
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
