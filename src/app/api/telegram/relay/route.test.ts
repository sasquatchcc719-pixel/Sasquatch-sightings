// @vitest-environment node
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  rememberRelayGroup: vi.fn(),
  relayTopicReplyToSms: vi.fn(),
  publishingCallback: vi.fn(),
}))

vi.mock('@/supabase/server', () => ({
  createAdminClient: () => ({}),
}))

vi.mock('@/lib/telegram/relay', () => ({
  handleCustomerMediaCallback: vi.fn().mockResolvedValue(false),
  postToTopic: vi.fn().mockResolvedValue(true),
  registerRelayOperator: vi.fn(),
  rememberRelayGroup: mocks.rememberRelayGroup,
  relayTopicReplyToSms: mocks.relayTopicReplyToSms,
}))

vi.mock('@/lib/ops/tomorrow-fill', () => ({
  handleTomorrowFillTelegramCallback: vi.fn().mockResolvedValue(false),
}))

vi.mock('@/lib/ops/commercial-ach-approval', () => ({
  handleCommercialAchTelegramCallback: vi.fn().mockResolvedValue(false),
}))

vi.mock('@/lib/publishing/telegram-review', () => ({
  handlePublishingTelegramCallback: mocks.publishingCallback,
}))

import { POST } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('TELEGRAM_RELAY_SECRET_TOKEN', 'test-relay-secret')
})
afterEach(() => vi.unstubAllEnvs())

describe('Telegram relay webhook', () => {
  it.each([false, true])(
    'rejects missing configuration or credentials: %s',
    async (configured) => {
      if (!configured) vi.stubEnv('TELEGRAM_RELAY_SECRET_TOKEN', '')
      const response = await POST(
        new NextRequest('https://example.test/api/telegram/relay', {
          method: 'POST',
          body: 'not json',
        }),
      )
      expect(response.status).toBe(401)
      expect(mocks.rememberRelayGroup).not.toHaveBeenCalled()
      expect(mocks.relayTopicReplyToSms).not.toHaveBeenCalled()
    },
  )
  it('ignores the bot-authored outbound mirror so it cannot become another SMS', async () => {
    const request = new NextRequest(
      'https://sightings.sasquatchcarpet.com/api/telegram/relay',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-telegram-bot-api-secret-token': 'test-relay-secret',
        },
        body: JSON.stringify({
          update_id: 1,
          message: {
            message_id: 2,
            from: { id: 3, is_bot: true, first_name: 'Sasquatch Bot' },
            chat: {
              id: -1001234567890,
              title: 'Customers',
              type: 'supergroup',
            },
            text: 'Harry:\nWe can be there Tuesday.',
            message_thread_id: 321,
            is_topic_message: true,
          },
        }),
      },
    )

    const response = await POST(request)

    expect(response.status).toBe(200)
    expect(mocks.relayTopicReplyToSms).not.toHaveBeenCalled()
  })

  it('routes the publishing prefix only after verifying the Telegram webhook secret', async () => {
    const request = (secret: string) =>
      new NextRequest(
        'https://sightings.sasquatchcarpet.com/api/telegram/relay',
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-telegram-bot-api-secret-token': secret,
          },
          body: JSON.stringify({
            callback_query: {
              id: 'mock-callback',
              data: 'pr:a:mock',
              from: { id: 42 },
              message: {
                message_id: 7,
                chat: { id: 42, type: 'private' },
                forward_origin: { type: 'user' },
              },
            },
          }),
        },
      )
    expect((await POST(request('wrong-secret'))).status).toBe(401)
    expect(mocks.publishingCallback).not.toHaveBeenCalled()
    expect((await POST(request('test-relay-secret'))).status).toBe(200)
    expect(mocks.publishingCallback).toHaveBeenCalledTimes(1)
    expect(mocks.publishingCallback).toHaveBeenCalledWith(
      {},
      {
        id: 'mock-callback',
        data: 'pr:a:mock',
        userId: 42,
        chatId: 42,
        chatType: 'private',
        messageId: 7,
        forwarded: true,
        inaccessible: false,
      },
    )
    expect(mocks.relayTopicReplyToSms).not.toHaveBeenCalled()
  })
})
