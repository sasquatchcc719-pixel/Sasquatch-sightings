// @vitest-environment node
import { Fragment } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SoftphoneProvider } from '@/components/admin/softphone'

const mocks = vi.hoisted(() => ({ access: vi.fn(), redirect: vi.fn() }))
vi.mock('@/lib/auth', () => ({ getUserWithRole: mocks.access }))
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }))
vi.mock('@/components/admin/softphone', () => ({
  SoftphoneProvider: () => null,
}))
vi.mock('@/components/admin-navigation', () => ({
  AdminNavigation: () => null,
}))
vi.mock('@/components/admin/mobile-header', () => ({
  MobileHeader: () => null,
}))
vi.mock('@/components/admin/mobile-bottom-nav', () => ({
  MobileBottomNav: () => null,
}))
vi.mock('@/components/auth-button', () => ({ AuthButton: () => null }))
vi.mock('@/lib/admin-navigation-server', () => ({
  readNavigationPreferences: async () => null,
}))
import AdminLayout from './layout'

beforeEach(() => {
  vi.resetAllMocks()
  mocks.redirect.mockImplementation((path) => {
    throw new Error(`REDIRECT:${path}`)
  })
})
afterEach(() => vi.unstubAllEnvs())

describe('admin layout membership', () => {
  it.each([
    [null, '/protected'],
    ['client_manager', '/protected'],
    ['partner', '/partners'],
    ['tech', '/tech'],
  ])(
    'redirects %s before rendering the admin shell',
    async (role, destination) => {
      mocks.access.mockResolvedValue({
        user: { id: 'user-1' },
        role,
        partner: null,
      })
      await expect(AdminLayout({ children: null })).rejects.toThrow(
        `REDIRECT:${destination}`,
      )
      expect(mocks.redirect).toHaveBeenCalledOnce()
    },
  )

  it('sends unauthenticated visitors to login', async () => {
    mocks.access.mockResolvedValue({ user: null, role: null, partner: null })
    await expect(AdminLayout({ children: null })).rejects.toThrow(
      'REDIRECT:/auth/login',
    )
  })

  it.each(['admin', 'owner', 'dispatcher', 'marketing'])(
    'preserves the %s admin shell',
    async (role) => {
      mocks.access.mockResolvedValue({
        user: { id: 'staff-1' },
        role,
        partner: null,
      })
      expect(await AdminLayout({ children: null })).toBeTruthy()
      expect(mocks.redirect).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['owner', '', Fragment],
    ['owner', 'fixture-key-secret', SoftphoneProvider],
    ['marketing', 'fixture-key-secret', Fragment],
  ] as const)(
    'only starts browser calling for an authorized %s with all credentials',
    async (role, keySecret, shell) => {
      vi.stubEnv('TWILIO_ACCOUNT_SID', 'fixture-account')
      vi.stubEnv('TWILIO_API_KEY_SID', 'fixture-key')
      vi.stubEnv('TWILIO_API_KEY_SECRET', keySecret)
      vi.stubEnv('TWILIO_TWIML_APP_SID', 'fixture-app')
      mocks.access.mockResolvedValue({
        user: { id: 'staff-1' },
        role,
        partner: null,
      })
      expect((await AdminLayout({ children: null })).type).toBe(shell)
    },
  )
})
