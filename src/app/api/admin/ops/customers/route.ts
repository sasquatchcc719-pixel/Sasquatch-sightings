import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAnyRole } from '@/lib/auth'
import { normalizePhone } from '@/lib/blacklist'
import {
  filterDirectoryCustomers,
  loadCustomerLastService,
  loadHousecallSmsOptInHistory,
  readCustomerDirectoryPages,
} from '@/lib/ops/customer-directory-history'
import type { CustomerSmsStatus } from '@/lib/ops/customer-sms-status'
import { loadCustomerSmsStatuses } from '@/lib/ops/customer-sms-opt-ins'
import { createAdminClient } from '@/supabase/server'

export async function GET(request: NextRequest) {
  try {
    const access = await requireAnyRole([
      'admin',
      'owner',
      'dispatcher',
      'marketing',
    ])
    const supabase = createAdminClient()
    const params = request.nextUrl.searchParams
    const query = (params.get('q') ?? '').trim()
    const owner = access.role === 'owner' && access.staff?.is_active
    const options = z
      .object({
        smsStatus: z
          .enum(['unknown', 'opted_in', 'opted_out', 'housecall_pro_history'])
          .nullable(),
        through: z.iso.date().nullable(),
        sort: z.enum(['recently_updated', 'oldest_service']).nullable(),
        page: z.coerce.number().int().min(1).max(10_000),
      })
      .safeParse({
        smsStatus: params.get('smsStatus'),
        through: params.get('through'),
        sort: params.get('sort'),
        page: params.get('page') ?? 1,
      })
    if (!options.success)
      return NextResponse.json(
        { error: 'Check the customer filters.' },
        { status: 400 },
      )
    const { smsStatus, through, sort, page } = options.data
    if (smsStatus && !owner)
      return NextResponse.json(
        { error: 'Owner access is required for the SMS filter.' },
        { status: 403 },
      )

    const historicSmsFilter = smsStatus === 'housecall_pro_history'
    const currentSmsFilter = historicSmsFilter ? null : smsStatus
    const oldestFirst = sort === 'oldest_service'
    const filterByDate = Boolean(through || oldestFirst)
    const from = (page - 1) * 10
    let hasMore = false
    let statuses: Map<string, CustomerSmsStatus> | null = null
    let housecallSmsOptIns: Map<string, string> | null = null
    let lastService: Awaited<
      ReturnType<typeof loadCustomerLastService>
    > | null = null
    let pageIds: string[] | null = null

    // Filter the matching catalog before fetching full cards for this page.
    const search = query
      ? ['full_name', 'business_name', 'phone', 'email']
          .map((field) => `${field}.ilike.${JSON.stringify(`%${query}%`)}`)
          .join(',')
      : null
    if (smsStatus || filterByDate) {
      const candidates = await readCustomerDirectoryPages((start, end) => {
        let request = supabase
          .from('ops_customers')
          .select('id, phone, is_internal, quickbooks_customer_id')
          .order('updated_at', { ascending: false })
          .order('id')
        if (search) request = request.or(search)
        return request.range(start, end)
      })
      const [
        candidateStatuses,
        candidateLastService,
        candidateHousecallOptIns,
      ] = await Promise.all([
        currentSmsFilter ? loadCustomerSmsStatuses(supabase, candidates) : null,
        filterByDate
          ? loadCustomerLastService(supabase, candidates, false)
          : null,
        historicSmsFilter
          ? loadHousecallSmsOptInHistory(supabase, candidates, false)
          : null,
      ])
      statuses = candidateStatuses
      lastService = candidateLastService
      housecallSmsOptIns = candidateHousecallOptIns
      const candidateMatches = housecallSmsOptIns
        ? candidates.filter((candidate) =>
            housecallSmsOptIns?.has(candidate.id),
          )
        : candidates
      const matches = filterDirectoryCustomers(candidateMatches, {
        smsStatus: currentSmsFilter,
        statuses,
        through: through ?? '',
        oldestFirst,
        lastService: lastService ?? new Map(),
      })
      hasMore = matches.length > from + 10
      pageIds = matches.slice(from, from + 10).map((customer) => customer.id)
      if (pageIds.length === 0)
        return NextResponse.json({ customers: [], hasMore })
    }

    let customerQuery = supabase
      .from('ops_customers')
      .select(
        `
          *,
          ops_service_addresses (
            id,
            label,
            street_1,
            street_2,
            city,
            state,
            zip_code,
            gate_code,
            notes
          )
        `,
      )
      .order('updated_at', { ascending: false })
      .order('id')
    if (pageIds) customerQuery = customerQuery.in('id', pageIds)
    else {
      if (search) customerQuery = customerQuery.or(search)
      customerQuery = customerQuery.range(from, from + 10)
    }

    const { data, error } = await customerQuery
    if (error) throw error

    const customers = data || []
    if (pageIds) {
      const positions = new Map(pageIds.map((id, index) => [id, index]))
      customers.sort((a, b) => positions.get(a.id)! - positions.get(b.id)!)
    } else {
      hasMore = customers.length > 10
      customers.splice(10)
    }

    if (customers.length > 0) {
      const customerIds = customers.map((c: { id: string }) => c.id)
      const customerPhones = new Set(
        customers
          .map((customer: { phone?: string | null }) =>
            normalizePhone(String(customer.phone || '')),
          )
          .filter((phone: string) => phone.length === 10),
      )
      for (const customer of customers as Record<string, unknown>[]) {
        customer.is_blacklisted = false
        customer.blacklist_entry_id = null
        customer.blacklist_reason = null
        customer.blacklisted_at = null
      }

      if (customerPhones.size > 0) {
        const { data: blacklistRows, error: blacklistError } = await supabase
          .from('blacklist')
          .select('id, phone, reason, created_at')
          .in('phone', [...customerPhones])

        if (blacklistError) throw blacklistError

        const blacklistByPhone = new Map(
          (blacklistRows || []).map((entry) => [
            normalizePhone(String(entry.phone || '')),
            entry,
          ]),
        )
        for (const customer of customers as Record<string, unknown>[]) {
          const entry = blacklistByPhone.get(
            normalizePhone(String(customer.phone || '')),
          )
          customer.is_blacklisted = Boolean(entry)
          customer.blacklist_entry_id = entry?.id ?? null
          customer.blacklist_reason = entry?.reason ?? null
          customer.blacklisted_at = entry?.created_at ?? null
        }
      }

      const [smsStatuses, lastServiceDates, housecallOptInDates] =
        await Promise.all([
          statuses ??
            (owner
              ? loadCustomerSmsStatuses(supabase, customers).catch(() => null)
              : null),
          lastService ??
            loadCustomerLastService(supabase, customers, true).catch(
              () => null,
            ),
          housecallSmsOptIns ??
            (owner
              ? loadHousecallSmsOptInHistory(supabase, customers, true).catch(
                  () => null,
                )
              : null),
        ])
      for (const customer of customers as Record<string, unknown>[]) {
        customer.sms_marketing_status = smsStatuses?.get(customer.id as string)
        customer.housecall_sms_opt_in_observed_at = housecallOptInDates?.get(
          customer.id as string,
        )
        customer.last_service =
          lastServiceDates?.get(customer.id as string) ?? null
      }

      const { data: statsRows } = await supabase.rpc(
        'get_customer_stats_batch',
        { customer_ids: customerIds },
      )

      if (statsRows && Array.isArray(statsRows)) {
        const statsMap = new Map<string, Record<string, unknown>>()
        for (const row of statsRows) {
          statsMap.set(row.customer_id, row)
        }
        for (const customer of customers as Record<string, unknown>[]) {
          const stats = statsMap.get(customer.id as string)
          customer.job_count = stats?.job_count ?? 0
          customer.last_job_date = stats?.last_job_date ?? null
          customer.total_revenue = stats?.total_revenue ?? 0
          customer.lead_source = stats?.lead_source ?? null
        }
      }

      const { data: jobRows } = await supabase
        .from('ops_appointments')
        .select(
          `id, status, appointment_date, start_time, kind, visit_type, restoration_project_id,
           ops_invoices ( id ),
           ops_service_addresses ( street_1, city ),
           ops_job_photos (
             id,
             public_url,
             label,
             source,
             uploaded_by_label,
             original_filename,
             created_at
           ),
           customer_id`,
        )
        .in('customer_id', customerIds)
        .neq('status', 'cancelled')
        .order('appointment_date', { ascending: false })

      if (jobRows && Array.isArray(jobRows)) {
        const jobsMap = new Map<string, Record<string, unknown>[]>()
        for (const row of jobRows) {
          const cid = row.customer_id as string
          if (!jobsMap.has(cid)) jobsMap.set(cid, [])
          jobsMap.get(cid)!.push(row)
        }
        for (const customer of customers as Record<string, unknown>[]) {
          customer.jobs = jobsMap.get(customer.id as string) ?? []
        }
      }

      const { data: mediaRows, error: mediaError } = await supabase
        .from('ops_customer_media')
        .select(
          'id, customer_id, appointment_id, job_photo_id, storage_path, content_type, category, created_at',
        )
        .in('customer_id', customerIds)
        .eq('status', 'available')
        .order('created_at', { ascending: false })

      if (mediaError) throw mediaError
      const signedMedia = await Promise.all(
        (mediaRows || []).map(async (row) => {
          const { data: signed } = await supabase.storage
            .from('customer-media')
            .createSignedUrl(row.storage_path, 60 * 60)
          return {
            id: row.id,
            customer_id: row.customer_id,
            appointment_id: row.appointment_id,
            job_photo_id: row.job_photo_id,
            content_type: row.content_type,
            category: row.category,
            created_at: row.created_at,
            signed_url: signed?.signedUrl || null,
          }
        }),
      )
      const mediaMap = new Map<string, Record<string, unknown>[]>()
      for (const media of signedMedia) {
        if (!media.customer_id || !media.signed_url) continue
        if (!mediaMap.has(media.customer_id))
          mediaMap.set(media.customer_id, [])
        mediaMap.get(media.customer_id)!.push(media)
      }
      for (const customer of customers as Record<string, unknown>[]) {
        customer.customer_media = mediaMap.get(customer.id as string) ?? []
      }
    }

    return NextResponse.json({ customers, hasMore })
  } catch (error) {
    console.error('[ops/customers][GET] Error:', error)
    return NextResponse.json(
      { error: 'Failed to load customers' },
      { status: 500 },
    )
  }
}
