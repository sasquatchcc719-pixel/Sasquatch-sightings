// @vitest-environment node
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { createClient } from '@supabase/supabase-js'
import { NextRequest } from 'next/server'
import { afterAll, expect, it, vi } from 'vitest'
import { createSasquatchMcpServer } from './server'
import { POST } from '@/app/api/admin/ops/publishing/route'

const fixture = vi.hoisted(() => ({
  db: {} as ReturnType<typeof createClient>,
}))
vi.mock('@/supabase/server', () => ({ createAdminClient: () => fixture.db }))
vi.mock('@/lib/auth', () => ({
  requireAnyRole: async () => ({ id: 'synthetic-owner', role: 'owner' }),
}))

const fixtureFile = process.env.MCP_AUDIT_MP4
const origin = process.env.MCP_AUDIT_STORAGE_ORIGIN
const key = process.env.MCP_AUDIT_STORAGE_KEY
const baseline = process.env.MCP_AUDIT_EXPECT_BASELINE === '1'
const open: Array<{ close(): Promise<void> }> = []
afterAll(async () => {
  for (const connection of open.splice(0)) await connection.close()
})

it.runIf(Boolean(fixtureFile && origin && key))(
  'uploads the unchanged 91 MB synthetic MP4 through private storage and lists it over MCP',
  async () => {
    const url = new URL(origin!)
    if (url.origin !== 'http://127.0.0.1:63121' || url.pathname !== '/')
      throw new Error(
        'This fixture requires the dedicated loopback-only Supabase stack',
      )
    fixture.db = createClient(url.origin, key!, {
      auth: { persistSession: false },
    })
    const original = await readFile(fixtureFile!)
    expect(original.length).toBe(91_000_000)
    const sha256 = createHash('sha256').update(original).digest('hex')
    const title = 'Synthetic CapCut-size fixture ' + Date.now()
    const server = createSasquatchMcpServer()
    const client = new Client({ name: 'local-storage-audit', version: '1.0.0' })
    const [peer, transport] = InMemoryTransport.createLinkedPair()
    const send = peer.send.bind(peer)
    peer.send = (message, options) =>
      send(message, {
        ...options,
        authInfo: {
          token: 'local-fixture',
          clientId: 'fixture',
          scopes: ['business:read', 'content:publish'],
          extra: { subject: '10000000-0000-4000-8000-000000000001' },
        },
      })
    await server.connect(transport)
    await client.connect(peer)
    open.push(client, server)

    const admin = await POST(
      new NextRequest('http://localhost/api/admin/ops/publishing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'upload-video',
          title,
          bytes: original.length,
          sha256,
        }),
      }),
    )
    expect(admin.status).toBe(baseline ? 400 : 200)
    const slot = await client.callTool({
      name: 'get_private_finished_video_upload',
      arguments: { title, sha256 },
    })
    if (slot.isError)
      throw new Error(
        JSON.stringify(slot.content)
          .replace(/https?:[^"\s]+/g, '[url]')
          .replace(/eyJ[A-Za-z0-9_.-]+/g, '[token]'),
      )
    const upload = slot.structuredContent as { key: string; uploadUrl: string }
    const response = await fetch(upload.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'video/mp4' },
      body: original,
    })
    if (baseline) {
      expect(response.ok).toBe(false)
      expect(await response.text()).toMatch(/size|large|maximum/i)
      return
    }
    expect(response.ok, await response.text()).toBe(true)
    const verified = await client.callTool({
      name: 'verify_private_finished_video_upload',
      arguments: { key: upload.key, sha256 },
    })
    expect(verified.isError, JSON.stringify(verified.content)).not.toBe(true)
    expect(verified.structuredContent).toMatchObject({
      video: { key: upload.key, title },
    })
    const adminVerify = await POST(
      new NextRequest('http://localhost/api/admin/ops/publishing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'verify-video',
          key: upload.key,
          sha256,
        }),
      }),
    )
    expect(adminVerify.status).toBe(200)
    const library = await client.callTool({
      name: 'list_finished_publishing_videos',
      arguments: {},
    })
    expect(library.structuredContent).toMatchObject({
      videos: expect.arrayContaining([
        { key: upload.key, date: upload.key.slice(0, 10), title },
      ]),
    })
    const path = 'publishing-uploads/' + upload.key
    const bucket = fixture.db.storage.from('daily-edits')
    const info = await bucket.info(path)
    expect(Number(info.data?.size ?? info.data?.metadata?.size)).toBe(
      original.length,
    )
    const publicResponse = await fetch(
      bucket.getPublicUrl(path).data.publicUrl,
      { method: 'HEAD' },
    )
    expect(publicResponse.ok).toBe(false)
  },
  60_000,
)
