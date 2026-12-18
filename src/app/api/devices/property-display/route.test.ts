// @vitest-environment node
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ load: vi.fn() }))
vi.mock('@/lib/echo-show-temperature', () => ({
  loadEchoShowPropertyContent: mocks.load,
}))
import { GET } from './route'
const token = 'a'.repeat(64)
beforeEach(() => {
  vi.stubEnv(
    'PROPERTY_DISPLAY_READ_TOKEN_SHA256',
    createHash('sha256').update(token).digest('hex'),
  )
  mocks.load.mockReset().mockResolvedValue({
    boxTruck: { displayTemperature: '42°F' },
    van: { displayTemperature: '55°F' },
    weather: { displayTemperature: '37°F' },
    sourceAvailable: true,
  })
})
afterEach(() => vi.unstubAllEnvs())
describe('scoped property display read', () => {
  it('rejects missing or mismatched tokens before reading data', async () => {
    expect((await GET(new Request('https://example.com'))).status).toBe(401)
    expect(
      (
        await GET(
          new Request('https://example.com', {
            headers: { authorization: `Bearer ${'b'.repeat(64)}` },
          }),
        )
      ).status,
    ).toBe(401)
    expect(mocks.load).not.toHaveBeenCalled()
  })
  it('returns only weather and the two approved vehicle readings without caching', async () => {
    const response = await GET(
      new Request('https://example.com', {
        headers: { authorization: `Bearer ${token}` },
      }),
    )
    expect(response.status).toBe(200)
    expect(Object.keys(await response.json())).toEqual([
      'boxTruck',
      'van',
      'weather',
    ])
    expect(response.headers.get('cache-control')).toBe('no-store')
  })
})
