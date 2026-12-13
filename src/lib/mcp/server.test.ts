// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { getCapabilityCatalog } from './operations'
import { MCP_SERVER_NAME, MCP_SERVER_VERSION, MCP_TOOL_NAMES } from './release'
import { createSasquatchMcpServer, MCP_SERVER_INSTRUCTIONS } from './server'

const thumbnailMocks = vi.hoisted(() => ({
  get: vi.fn(),
  view: vi.fn(),
  download: vi.fn(),
  sign: vi.fn(),
  makeStandalone: vi.fn(),
}))
const saveHarryRoutineCalendar = vi.hoisted(() => vi.fn())
const saveHarryRuleLibrary = vi.hoisted(() => vi.fn())
const saveHarryDashboardSnapshot = vi.hoisted(() => vi.fn())
const saveHarryVideoIdeaReport = vi.hoisted(() => vi.fn())

vi.mock('@/lib/harry/routine-calendar-store', () => ({
  saveHarryRoutineCalendar,
}))
vi.mock('@/lib/harry/rules-store', () => ({
  saveHarryRuleLibrary,
}))
vi.mock('@/lib/harry/dashboard-store', () => ({
  saveHarryDashboardSnapshot,
}))
vi.mock('@/lib/harry/video-idea-report-store', () => ({
  saveHarryVideoIdeaReport,
}))

vi.mock('@/lib/daily-edit/store', async (original) => ({
  ...(await original<typeof import('@/lib/daily-edit/store')>()),
  getSelectedEdit: thumbnailMocks.get,
  dailyEditView: thumbnailMocks.view,
}))
vi.mock('@/lib/daily-edit/standalone-thumbnail', async (original) => ({
  ...(await original<typeof import('@/lib/daily-edit/standalone-thumbnail')>()),
  makeStandaloneThumbnail: thumbnailMocks.makeStandalone,
}))
vi.mock('@/supabase/server', async (original) => ({
  ...(await original<typeof import('@/supabase/server')>()),
  createAdminClient: () => ({
    storage: {
      from: () => ({
        download: thumbnailMocks.download,
        createSignedUrl: thumbnailMocks.sign,
      }),
    },
  }),
}))

const expectedTools = [...MCP_TOOL_NAMES]

const originalReadTools = expectedTools.slice(0, 11)

const openConnections: Array<{ close(): Promise<void> }> = []

afterEach(async () => {
  await Promise.all(
    openConnections.splice(0).map((connection) => connection.close()),
  )
})

async function connectedClient(scopes?: string[]) {
  const server = createSasquatchMcpServer()
  const client = new Client({ name: 'test-client', version: '1.0.0' })
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair()
  if (scopes) {
    const send = clientTransport.send.bind(clientTransport)
    clientTransport.send = (message, options) =>
      send(message, {
        ...options,
        authInfo: {
          token: 'test-token',
          clientId: 'test-client',
          scopes,
          extra: { subject: 'test-owner' },
        },
      })
  }
  openConnections.push(client, server)
  await server.connect(serverTransport)
  await client.connect(clientTransport)
  return client
}

describe('Sasquatch read-only MCP server', () => {
  it('initializes and discovers the backward-compatible and operations read-only tools', async () => {
    const client = await connectedClient()
    const { tools } = await client.listTools()

    expect(tools.map((tool) => tool.name)).toEqual(expectedTools)
    for (const tool of tools) {
      expect(tool.description).toBeTruthy()
      expect(tool.outputSchema).toMatchObject({ type: 'object' })
      expect(tool._meta?.securitySchemes).toEqual([
        { type: 'oauth2', scopes: ['openid', 'email'] },
      ])
    }
    for (const name of originalReadTools) {
      expect(
        tools.find((tool) => tool.name === name)?.annotations,
      ).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      })
    }
    expect(
      tools.find((tool) => tool.name === 'execute_customer_message')
        ?.annotations,
    ).toMatchObject({ readOnlyHint: false, openWorldHint: true })
    expect(
      tools.find((tool) => tool.name === 'execute_appointment_update')
        ?.annotations,
    ).toMatchObject({ readOnlyHint: false, destructiveHint: true })
  })

  it('exposes truck status as an owner read and rejects unauthenticated calls', async () => {
    const client = await connectedClient()
    const { tools } = await client.listTools()
    expect(
      tools.find((tool) => tool.name === 'get_box_truck_status')?.annotations,
    ).toMatchObject({ readOnlyHint: true, destructiveHint: false })
    const result = await client.callTool({
      name: 'get_box_truck_status',
      arguments: { history_days: 90 },
    })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain(
      'OAuth authorization is required',
    )
  })

  it('requires the owner business write grant to sync a complete private routine list', async () => {
    const denied = await connectedClient(['business:read'])
    const allowed = await connectedClient(['business:read', 'business:write'])
    const snapshot = {
      complete: true,
      observedAt: '2026-12-12T22:00:00Z',
      routines: [
        {
          id: 'test-1',
          title: 'Run the brief',
          status: 'active',
          timing: 'fixed',
        },
      ],
    }
    saveHarryRoutineCalendar.mockResolvedValueOnce('2026-12-12T22:00:04Z')
    const request = { name: 'save_harry_routine_snapshot', arguments: snapshot }

    expect((await denied.callTool(request)).isError).toBe(true)
    expect(saveHarryRoutineCalendar).not.toHaveBeenCalled()
    expect((await allowed.callTool(request)).structuredContent).toMatchObject({
      status: 'synced',
      routineCount: 1,
    })
    expect(saveHarryRoutineCalendar).toHaveBeenCalledWith(
      expect.anything(),
      'test-owner',
      snapshot,
    )
  })

  it('only accepts a complete owner-authorized custom rules snapshot', async () => {
    const denied = await connectedClient(['business:read'])
    const allowed = await connectedClient(['business:read', 'business:write'])
    saveHarryRuleLibrary.mockResolvedValueOnce('2026-12-12T22:01:00Z')
    const snapshot = {
      complete: true,
      observedAt: '2026-12-12T22:00:00Z',
      rules: [{ text: 'Ask before sending.', handling: 'ask_first' }],
    }
    const request = { name: 'save_harry_rules_snapshot', arguments: snapshot }

    expect((await denied.callTool(request)).isError).toBe(true)
    expect(saveHarryRuleLibrary).not.toHaveBeenCalled()
    expect((await allowed.callTool(request)).structuredContent).toMatchObject({
      status: 'synced',
      ruleCount: 1,
    })
    expect(saveHarryRuleLibrary).toHaveBeenCalledWith(
      expect.anything(),
      'test-owner',
      snapshot.observedAt,
      snapshot.rules,
    )
  })

  it('stores reported work, decisions, and run history as a private activity snapshot', async () => {
    const actor = await connectedClient(['business:read', 'business:write'])
    saveHarryDashboardSnapshot.mockResolvedValueOnce('2026-12-12T22:01:00Z')
    const snapshot = {
      complete: true,
      observedAt: '2026-12-12T22:00:00Z',
      activity: {
        attention: [
          { id: 'decision-1', title: 'Review draft', status: 'approval' },
        ],
        work: [{ id: 'job-1', title: 'Prepare the brief', status: 'running' }],
        runs: [
          {
            id: 'run-1',
            title: 'Morning check',
            status: 'completed',
            at: '2026-12-12T15:00:00Z',
          },
        ],
      },
    }
    const result = await actor.callTool({
      name: 'save_harry_activity_snapshot',
      arguments: snapshot,
    })
    expect(result.structuredContent).toMatchObject({ status: 'synced' })
    expect(saveHarryDashboardSnapshot).toHaveBeenCalledWith(
      expect.anything(),
      'test-owner',
      'activity',
      snapshot.observedAt,
      snapshot.activity,
    )
  })

  it('saves an owner-authorized daily idea report with public source links', async () => {
    const denied = await connectedClient(['business:read'])
    const allowed = await connectedClient(['business:read', 'business:write'])
    const report = {
      routineId: 'idea-routine',
      scheduledFor: '2026-12-13T08:30:00-07:00',
      observedAt: '2026-12-13T08:40:00-07:00',
      ideas: [
        {
          hook: 'How much dirt does your entry mat catch?',
          visual: 'Show a close-up of what comes out of the mat.',
          why: 'A practical winter cleaning question.',
          sources: [
            { title: 'Entry mat care', url: 'https://example.com/mat-care' },
          ],
        },
      ],
    }
    const name = 'save_harry_video_idea_report'
    expect((await denied.callTool({ name, arguments: report })).isError).toBe(
      true,
    )
    expect(
      (
        await allowed.callTool({
          name,
          arguments: {
            ...report,
            ideas: [
              {
                ...report.ideas[0],
                sources: [{ title: 'Unsafe', url: 'javascript:alert(1)' }],
              },
            ],
          },
        })
      ).isError,
    ).toBe(true)
    expect(saveHarryVideoIdeaReport).not.toHaveBeenCalled()

    saveHarryVideoIdeaReport.mockResolvedValueOnce({
      saved: true,
      day: '2026-12-13',
    })
    const result = await allowed.callTool({ name, arguments: report })
    expect(result.structuredContent).toMatchObject({
      status: 'saved',
      day: '2026-12-13',
      calendarUrl: expect.stringContaining('?day=2026-12-13'),
    })
    expect(saveHarryVideoIdeaReport).toHaveBeenCalledWith(
      expect.anything(),
      'test-owner',
      report,
    )
  })

  it('opens the actual thumbnail MCP tool for a scoped, exact and cleared revision', async () => {
    const revision = '2377fb60-3bc0-48f6-b86d-0243bea1a6e8'
    const args = { date: '2026-12-03', revision, format: 'short' }
    const name = 'get_daily_edit_youtube_thumbnail'
    const client = await connectedClient(['business:read', 'content:edit'])
    const denied = await connectedClient(['business:read'])
    const call = (argsOverride = {}) =>
      client.callTool({ name, arguments: { ...args, ...argsOverride } })
    const plan = { decision: 'video', hasYouTubeCovers: true }
    thumbnailMocks.get.mockResolvedValue({ revision, artifact: 'private.mp4' })
    thumbnailMocks.view.mockResolvedValue({ status: 'review', plan })
    thumbnailMocks.download.mockResolvedValue({ data: new Blob(['jpeg']) })
    thumbnailMocks.sign.mockResolvedValue({
      data: { signedUrl: 'https://private.example.test/cover' },
    })

    expect((await denied.callTool({ name, arguments: args })).isError).toBe(
      true,
    )
    expect(
      (await call({ revision: 'c1fe4cb1-93cf-41dd-80c3-db8fa71d9b97' }))
        .isError,
    ).toBe(true)
    expect((await call({ download: true })).isError).toBe(true)
    expect(thumbnailMocks.sign).not.toHaveBeenCalled()
    expect(await call()).toMatchObject({
      structuredContent: { revision, format: 'short' },
      content: [
        { type: 'text' },
        { type: 'image', mimeType: 'image/jpeg', data: 'anBlZw==' },
      ],
    })
    expect(thumbnailMocks.download).toHaveBeenCalledOnce()
    expect(thumbnailMocks.download).toHaveBeenCalledWith(
      'private.mp4.youtube-short.jpg',
    )

    thumbnailMocks.view.mockResolvedValue({ status: 'approved', plan })
    expect(await call({ download: true })).toMatchObject({
      structuredContent: {
        expiresIn: 60,
        downloadUrl: 'https://private.example.test/cover',
      },
    })
    thumbnailMocks.view.mockResolvedValue({ status: 'held', plan: null })
    expect((await call()).isError).toBe(true)
    expect(thumbnailMocks.download).toHaveBeenCalledOnce()
  })

  it('accepts native image attachments in the standalone thumbnail tool', async () => {
    const name = 'generate_youtube_thumbnail'
    const args = {
      format: 'landscape',
      headline: 'See the fan',
      file: {
        file_id: 'image-ref',
        download_url: 'https://files.oaiusercontent.com/test.png',
      },
    }
    const denied = await connectedClient(['business:read'])
    const client = await connectedClient(['business:read', 'content:edit'])
    const { tools } = await client.listTools()
    expect(
      tools.find((tool) => tool.name === name)?._meta?.['openai/fileParams'],
    ).toEqual(['file'])
    expect((await denied.callTool({ name, arguments: args })).isError).toBe(
      true,
    )
    expect(
      (
        await client.callTool({
          name,
          arguments: {
            ...args,
            imageUpload: '04930d51-e1e6-4cac-8eb5-19789d57ff08',
          },
        })
      ).isError,
    ).toBe(true)
    const savedVideo = {
      format: args.format,
      headline: args.headline,
      finishedVideo: '2026-12-08_04930d51-e1e6-4cac-8eb5-19789d57ff08_Fan.mp4',
    }
    expect(
      (await client.callTool({ name, arguments: savedVideo })).isError,
    ).toBe(true)
    expect(thumbnailMocks.makeStandalone).not.toHaveBeenCalled()
    thumbnailMocks.makeStandalone.mockResolvedValue({
      jpeg: Buffer.from('jpeg'),
      view: {
        source: 'nano-banana',
        format: 'landscape',
        downloadUrl: 'https://private.example.test/cover',
        expiresIn: 300,
      },
    })
    expect(await client.callTool({ name, arguments: args })).toMatchObject({
      structuredContent: {
        source: 'nano-banana',
        format: 'landscape',
        expiresIn: 300,
      },
      content: [
        { type: 'text' },
        { type: 'image', mimeType: 'image/jpeg', data: 'anBlZw==' },
      ],
    })
    expect(thumbnailMocks.makeStandalone).toHaveBeenCalledWith(
      expect.anything(),
      'test-owner',
      args,
    )
    const publisher = await connectedClient([
      'business:read',
      'content:edit',
      'content:publish',
    ])
    expect(
      (await publisher.callTool({ name, arguments: savedVideo })).isError,
    ).not.toBe(true)
    expect(thumbnailMocks.makeStandalone).toHaveBeenLastCalledWith(
      expect.anything(),
      'test-owner',
      savedVideo,
    )
  })

  it('offers private Daily Edit tools with owner-scoped access', async () => {
    const client = await connectedClient()
    const { tools } = await client.listTools()
    expect(
      tools.find(({ name }) => name === 'get_daily_edit_framing')?.annotations
        ?.readOnlyHint,
    ).toBe(true)
    expect(
      tools.find(({ name }) => name === 'set_daily_edit_framing')?.annotations
        ?.openWorldHint,
    ).toBe(false)

    const start = tools.find(({ name }) => name === 'start_daily_edit')
    expect(start?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    })
    const startRequest = {
      name: 'start_daily_edit',
      arguments: { date: '2026-12-03' },
    }
    const started = await client.callTool(startRequest)
    const preview = await client.callTool({
      name: 'get_daily_edit_framing',
      arguments: { date: '2026-12-03' },
    })
    const edited = await client.callTool({
      name: 'set_daily_edit_framing',
      arguments: {
        date: '2026-12-03',
        revision: '0f07cadf-c6d7-467c-a7dd-16be49e91b8d',
        layout: 'framed',
        frames: [{ at: 4, layout: 'full' }],
        removeMusic: false,
      },
    })
    const undo = tools.find(({ name }) => name === 'undo_daily_edit')
    expect(undo?.outputSchema?.properties).toHaveProperty('reviewUrl')
    expect(undo?.annotations?.readOnlyHint).toBe(false)
    const undoRequest = {
      name: 'undo_daily_edit',
      arguments: {
        date: '2026-12-03',
        revision: '0f07cadf-c6d7-467c-a7dd-16be49e91b8d',
      },
    }
    const undone = await client.callTool(undoRequest)
    for (const response of [started, preview, edited, undone]) {
      expect(response.isError).toBe(true)
      expect(JSON.stringify(response.content)).toContain(
        'OAuth authorization is required',
      )
    }

    const readOnly = await connectedClient(['business:read'])
    const denied = await readOnly.callTool(startRequest)
    expect(denied.isError).toBe(true)
    expect(JSON.stringify(denied.content)).toContain('content editing grant')
    const deniedUndo = await readOnly.callTool(undoRequest)
    expect(deniedUndo.isError).toBe(true)
    expect(JSON.stringify(deniedUndo.content)).toContain(
      'content editing grant',
    )

    const owner = await connectedClient(['business:read', 'content:edit'])
    const invalid = await owner.callTool({
      ...startRequest,
      arguments: { date: '2026-02-30' },
    })
    expect(invalid.isError).toBe(true)
    expect(JSON.stringify(invalid.content)).toContain(
      'Use a valid calendar date',
    )
  })

  it('exposes the editing playbook as a separate authorized reference', async () => {
    const client = await connectedClient()
    const { tools } = await client.listTools()
    const preview = tools.find(({ name }) => name === 'get_daily_edit_framing')
    const playbook = tools.find(
      ({ name }) => name === 'get_content_editing_playbook',
    )

    expect(preview?.outputSchema?.properties).toHaveProperty('plan')
    expect(preview?.outputSchema?.properties).toHaveProperty('fieldNotes')
    expect(preview?.outputSchema?.properties).not.toHaveProperty('playbook')
    expect(preview?.outputSchema?.properties).not.toHaveProperty('references')
    expect(playbook?.annotations?.readOnlyHint).toBe(true)
    expect(playbook?.outputSchema?.properties).toHaveProperty('playbook')
    expect(playbook?.outputSchema?.properties).toHaveProperty('references')

    const readOnly = await connectedClient(['business:read'])
    const denied = await readOnly.callTool({
      name: 'get_content_editing_playbook',
      arguments: {},
    })
    expect(denied.isError).toBe(true)
    expect(JSON.stringify(denied.content)).toContain('content editing grant')

    const owner = await connectedClient(['business:read', 'content:edit'])
    const result = await owner.callTool({
      name: 'get_content_editing_playbook',
      arguments: {},
    })
    expect(result.isError).not.toBe(true)
    expect(result.structuredContent).toMatchObject({
      playbook: expect.stringContaining('IMG_6063'),
      references: expect.arrayContaining([
        expect.objectContaining({ title: expect.stringContaining('MIT') }),
      ]),
    })
  })

  it('rejects list_appointments without a date or complete range', async () => {
    const client = await connectedClient()
    const result = await client.callTool({
      name: 'list_appointments',
      arguments: {},
    })

    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain(
      'Provide date, or provide both start and end',
    )
  })

  it('rejects broad or empty business searches', async () => {
    const client = await connectedClient()
    const result = await client.callTool({
      name: 'search_business_records',
      arguments: { query: '' },
    })

    expect(result.isError).toBe(true)
  })

  it('builds the read-only capability catalog without database access', () => {
    const result = getCapabilityCatalog()

    expect(result).toMatchObject({
      server: { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    })
    expect(JSON.stringify(result)).toContain('customer contact or campaigns')
    expect(result.operating_policy.direct_instruction).toContain(
      'without asking the same question again',
    )
    expect(result.operating_policy.client_confirmation_note).toContain(
      'single control',
    )
    expect(JSON.stringify(result.capabilities)).toContain('owner-handed-off')
    expect(MCP_SERVER_INSTRUCTIONS).toContain(
      'direct instruction from the authenticated owner',
    )
  })
})
