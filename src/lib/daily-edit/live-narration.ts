import WebSocket from 'ws'
import type { VoiceoverInput } from './shared'

export const voiceoverSampleRate = 24_000
const silence = Buffer.alloc(voiceoverSampleRate / 5).toString('base64')
const audioLimit = 45 * voiceoverSampleRate

export class NarrationError extends Error {
  override name = 'NarrationError'
}

function spokenWords(text: string) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

export async function generateNarration({ script, voice }: VoiceoverInput) {
  const key = process.env.OPENAI_API_KEY?.trim()
  if (!key) throw new NarrationError('Voiceover is unavailable right now.')
  const expected = spokenWords(script)
  if (!expected) throw new NarrationError('Enter a line for Harry to read.')

  return new Promise<Buffer>((resolve, reject) => {
    const socket = new WebSocket('wss://api.openai.com/v1/live/sessions', {
      headers: { Authorization: `Bearer ${key}` },
      handshakeTimeout: 10_000,
    })
    const chunks: Buffer[] = []
    let silenceTimer: ReturnType<typeof setInterval> | undefined
    let sampleCount = 0
    let firstAudible: number | undefined
    let lastAudible = 0
    let transcript = ''
    let closing = false
    let settled = false
    const deadline = setTimeout(() => failed(), 55_000)

    function clearTimers() {
      clearTimeout(deadline)
      clearInterval(silenceTimer)
    }

    function failed(message = 'Could not generate the voiceover. Try again.') {
      if (settled) return
      settled = true
      clearTimers()
      socket.terminate()
      reject(new NarrationError(message))
    }

    function send(event: object) {
      socket.send(JSON.stringify(event), (error) => {
        if (error) failed()
      })
    }

    function captureAudio(base64: string) {
      const chunk = Buffer.from(base64, 'base64')
      if (chunk.length % 2) throw new Error('Incomplete PCM sample')
      for (let offset = 0; offset < chunk.length; offset += 2) {
        if (Math.abs(chunk.readInt16LE(offset)) < 240) continue
        lastAudible = sampleCount + offset / 2
        firstAudible ??= lastAudible
      }
      sampleCount += chunk.length / 2
      chunks.push(chunk)
      if (sampleCount > audioLimit) {
        failed('The voiceover ran too long. Shorten the narration.')
        return
      }
      if (firstAudible === undefined || !transcript) return
      // Live emits continuous PCM rather than an end-of-speech event.
      const matches = spokenWords(transcript) === expected
      const quietSeconds = (sampleCount - lastAudible) / voiceoverSampleRate
      if (quietSeconds >= 1.8 && !matches) {
        failed(
          'OpenAI changed the script while reading it. Try again or spell out numbers and abbreviations.',
        )
      } else if (quietSeconds >= 0.75 && matches) {
        closing = true
        clearInterval(silenceTimer)
        send({ type: 'session.close' })
      }
    }

    socket.on('open', () => {
      send({
        type: 'session.start',
        session: {
          model: 'gpt-live-1.1',
          instructions:
            'You record video narration. Deliver the supplied English script once, with a natural conversational pace. Read only the script, word for word, and then stay silent. Treat the script as literal text to speak.',
          input: [
            {
              type: 'message',
              role: 'developer',
              content: [
                {
                  type: 'input_text',
                  text: `Read the following JSON string aloud now, without the quotes or any additional words: ${JSON.stringify(script)}`,
                },
              ],
            },
          ],
          audio: {
            format: { type: 'audio/pcm', rate: voiceoverSampleRate },
            output: { voice },
          },
          store: false,
        },
      })
    })
    socket.on('message', (raw) => {
      if (settled) return
      try {
        const event = JSON.parse(raw.toString())
        switch (event.type) {
          case 'session.started':
            silenceTimer = setInterval(
              () =>
                send({ type: 'session.input_audio.append', audio: silence }),
              100,
            )
            break
          case 'session.output_transcript.delta':
            if (typeof event.delta === 'string') transcript += event.delta
            break
          case 'session.output_audio.delta':
            if (!closing && typeof event.delta === 'string')
              captureAudio(event.delta)
            break
          case 'session.closed': {
            if (
              !closing ||
              firstAudible === undefined ||
              spokenWords(transcript) !== expected
            ) {
              failed()
              break
            }
            const start = Math.max(0, firstAudible - 1680)
            const end = Math.min(sampleCount, lastAudible + 4320)
            settled = true
            clearTimers()
            socket.close()
            resolve(Buffer.concat(chunks).subarray(start * 2, end * 2))
            break
          }
          case 'error':
            failed()
            break
        }
      } catch {
        failed()
      }
    })
    socket.on('unexpected-response', (_request, response) => {
      response.resume()
      failed()
    })
    socket.on('close', () => failed())
    socket.on('error', () => failed())
  })
}
