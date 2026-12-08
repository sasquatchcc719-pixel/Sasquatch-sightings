// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  sendTelegramReviewVideo,
  verifyTelegramReviewOwner,
} from './telegram-delivery'

beforeEach(() => {
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 'mock-token')
  vi.stubEnv('TELEGRAM_RELAY_SECRET_TOKEN', 'mock-secret')
  vi.stubEnv('TELEGRAM_CHAT_ID', ' 321 ')
  vi.stubEnv('CHARLES_TELEGRAM_USER_ID', '')
  vi.stubEnv('CHARLES_TELEGRAM_CHAT_ID', ' 321 ')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('checks the configured private owner through Telegram before sending one protected video', async () => {
  const api = vi.fn(async (url: string, request: RequestInit) => {
    const body = JSON.parse(String(request.body))
    expect(body.chat_id).toBe(321)
    const chat = { id: 321, type: 'private' }
    if (url.endsWith('/getChat'))
      return Response.json({ ok: true, result: chat })
    expect(url).toMatch(/\/sendVideo$/)
    expect(body).toMatchObject({
      protect_content: true,
      caption: 'Exact copy.',
    })
    expect(body).not.toHaveProperty('reply_markup')
    return Response.json({ ok: true, result: { chat, message_id: 7 } })
  })
  vi.stubGlobal('fetch', api)
  await expect(verifyTelegramReviewOwner()).resolves.toEqual({
    chatId: 321,
    userId: 321,
  })
  await expect(
    sendTelegramReviewVideo(
      321,
      'https://storage.example.test/signed',
      'Exact copy.',
    ),
  ).resolves.toBe(7)
  expect(api).toHaveBeenCalledTimes(2)
})

it('rejects a different configured owner before reading Telegram and rejects a nonprivate result', async () => {
  const api = vi.fn(async () =>
    Response.json({ ok: true, result: { id: 321, type: 'group' } }),
  )
  vi.stubGlobal('fetch', api)
  vi.stubEnv('CHARLES_TELEGRAM_USER_ID', '322')
  await expect(verifyTelegramReviewOwner()).rejects.toThrow(
    'verified private Telegram owner',
  )
  expect(api).not.toHaveBeenCalled()
  vi.stubEnv('CHARLES_TELEGRAM_USER_ID', '321')
  await expect(verifyTelegramReviewOwner()).rejects.toThrow(
    'not the verified owner’s private chat',
  )
})
