import type { TelegramInlineButton } from '@/lib/telegram'

export type TelegramReviewOwner = { chatId: number; userId: number }

function positiveId(value?: string) {
  if (!value || !/^[1-9]\d*$/.test(value.trim())) return null
  const id = Number(value)
  return Number.isSafeInteger(id) ? id : null
}

export function configuredTelegramReviewOwner(): TelegramReviewOwner | null {
  const userId = positiveId(
    process.env.CHARLES_TELEGRAM_USER_ID?.trim() ||
      process.env.CHARLES_TELEGRAM_CHAT_ID,
  )
  const chatId = positiveId(process.env.TELEGRAM_CHAT_ID)
  return chatId && chatId === userId && process.env.TELEGRAM_RELAY_SECRET_TOKEN
    ? { chatId, userId }
    : null
}

async function call<T>(method: string, body: object): Promise<T> {
  const token = process.env.TELEGRAM_BOT_TOKEN
  if (!token) throw new Error('The existing Telegram bot is unavailable.')
  try {
    const response = await fetch(
      `https://api.telegram.org/bot${token}/${method}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
        cache: 'no-store',
      },
    )
    const payload = (await response.json()) as { ok: boolean; result?: T }
    if (response.ok && payload.ok && payload.result !== undefined)
      return payload.result
  } catch {
    // Neither bot tokens, review text nor temporary media URLs belong in logs.
  }
  throw new Error(`Telegram could not complete ${method}.`)
}

type PrivateChat = { id: number; type: string }
type TelegramMessage = { chat: PrivateChat; message_id: number }

export async function verifyTelegramReviewOwner() {
  const owner = configuredTelegramReviewOwner()
  if (!owner)
    throw new Error(
      'A verified private Telegram owner is required for publishing reviews.',
    )
  const chat = await call<PrivateChat>('getChat', { chat_id: owner.chatId })
  if (chat.type !== 'private' || chat.id !== owner.chatId)
    throw new Error(
      'The configured Telegram conversation is not the verified owner’s private chat.',
    )
  return owner
}

function checkedMessage(message: TelegramMessage, chatId: number) {
  if (
    message.chat?.id !== chatId ||
    message.chat.type !== 'private' ||
    !Number.isSafeInteger(message.message_id) ||
    message.message_id <= 0
  )
    throw new Error(
      'Telegram did not confirm delivery to the verified private chat.',
    )
  return message.message_id
}

export async function sendTelegramReviewVideo(
  chatId: number,
  video: string,
  caption: string,
) {
  const message = await call<TelegramMessage>('sendVideo', {
    chat_id: chatId,
    video,
    caption,
    protect_content: true,
    supports_streaming: true,
  })
  return checkedMessage(message, chatId)
}

export async function sendTelegramReviewText(chatId: number, text: string) {
  const message = await call<TelegramMessage>('sendMessage', {
    chat_id: chatId,
    text,
    protect_content: true,
    link_preview_options: { is_disabled: true },
  })
  return checkedMessage(message, chatId)
}

export async function addTelegramReviewButtons(
  chatId: number,
  messageId: number,
  buttons: TelegramInlineButton[],
) {
  await call('editMessageReplyMarkup', {
    chat_id: chatId,
    message_id: messageId,
    reply_markup: { inline_keyboard: [buttons] },
  })
}
