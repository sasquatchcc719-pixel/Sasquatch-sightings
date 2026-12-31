import { describe, expect, it, vi } from 'vitest'
import { GET } from './route'

const mock = vi.hoisted(() => ({
  access: vi.fn(),
  client: vi.fn(),
  history: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ requireAnyRole: mock.access }))
vi.mock('@/supabase/server', () => ({ createAdminClient: mock.client }))
vi.mock('@/lib/ops/customer-text-history', () => ({ loadCustomerTextHistory: mock.history }))

const routeParams = { params: Promise.resolve({ id: 'job-a' }) }
const request = new Request('https://example.invalid')

function fixture(assigned: boolean) {
  const queries: [string, string, unknown][] = []
  mock.client.mockReturnValue({
    from(table: string) {
      return {
        select() { return this },
        eq(key: string, value: string) { queries.push([table, key, value]); return this },
        neq() { return this },
        limit() { return this },
        maybeSingle() {
          return { data: table === 'ops_appointments'
            ? (assigned ? { id: 'visit-a' } : null)
            : { customer_id: 'customer-a', invoice_id: 'invoice-a' } }
        },
      }
    },
  })
  mock.history.mockClear().mockResolvedValue([{ direction: 'inbound', content: 'Thank you' }])
  return queries
}

describe('restoration customer texts', () => {
  it('denies an unassigned technician without looking up the customer or conversation', async () => {
    mock.access.mockResolvedValue({ role: 'tech', staff: { id: 'tech-a' } })
    const queries = fixture(false)
    const response = await GET(request, routeParams)
    expect(response.status).toBe(403)
    expect(queries).toEqual([
      ['ops_appointments', 'restoration_project_id', 'job-a'],
      ['ops_appointments', 'assigned_staff_user_id', 'tech-a'],
    ])
    expect(mock.history).not.toHaveBeenCalled()
  })

  it('uses the project customer for assigned technicians and serves private text history', async () => {
    mock.access.mockResolvedValue({ role: 'tech', staff: { id: 'tech-a' } })
    fixture(true)
    const response = await GET(request, routeParams)
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(mock.history).toHaveBeenCalledWith(expect.anything(), 'customer-a', { includeSentTexts: true, invoiceId: 'invoice-a' })
    expect(await response.json()).toEqual({ messages: [{ direction: 'inbound', content: 'Thank you' }] })
  })
})
