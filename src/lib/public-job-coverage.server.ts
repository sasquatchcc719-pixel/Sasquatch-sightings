import { loadCustomerValueIndex } from '@/lib/ops/business-health'
import { dispatchLocation } from '@/lib/ops/daily-dispatch'
import {
  buildHistoricalJobPins,
  type HistoricalJobPin,
  type HistoricalServiceAddress,
} from '@/lib/public-job-coverage'
import { createAdminClient } from '@/supabase/server'

type PublishedJobRecord = {
  gps_lat: number | string | null
  gps_lng: number | string | null
  ops_invoice_id: string | null
}

const addressFields =
  'id, customer_id, street_1, city, state, zip_code, latitude, longitude, geocode_source'

async function loadCompletedServiceAddresses(
  supabase: ReturnType<typeof createAdminClient>,
): Promise<HistoricalServiceAddress[]> {
  const addresses: HistoricalServiceAddress[] = []
  const pageSize = 500

  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from('ops_service_addresses')
      .select(
        `${addressFields}, geocoded_at, customer:ops_customers!inner(), visits:ops_appointments!ops_appointments_service_address_id_fkey!inner(gps_lat,gps_lng)`,
      )
      .or('is_internal.is.null,is_internal.eq.false', {
        referencedTable: 'customer',
      })
      .eq('visits.kind', 'service')
      .eq('visits.status', 'completed')
      .or('visit_type.is.null,visit_type.neq.commercial_measurement', {
        referencedTable: 'visits',
      })
      .order('id')
      .range(offset, offset + pageSize - 1)

    if (error) throw error
    for (const { visits, ...address } of data) {
      const location =
        dispatchLocation(address, null, null) ??
        visits
          .map(({ gps_lat, gps_lng }) =>
            dispatchLocation(null, gps_lat, gps_lng),
          )
          .find((point) => point != null)
      if (location) {
        addresses.push({
          ...address,
          latitude: location.lat,
          longitude: location.lng,
        })
      }
    }
    if (data.length < pageSize) return addresses
  }
}

export async function loadHistoricalJobPins(
  publishedJobs: PublishedJobRecord[],
): Promise<HistoricalJobPin[]> {
  const supabase = createAdminClient()
  const invoiceIds = publishedJobs
    .map((job) => job.ops_invoice_id)
    .filter((id): id is string => !!id)

  const [historyIndex, addressesResult, invoicesResult, completedAddresses] =
    await Promise.all([
      loadCustomerValueIndex(supabase, { includeOpsVisits: false }),
      supabase
        .from('ops_service_addresses')
        .select(addressFields)
        .not('latitude', 'is', null)
        .not('longitude', 'is', null)
        .limit(2000),
      invoiceIds.length > 0
        ? supabase
            .from('ops_invoices')
            .select('id, appointment_id')
            .in('id', invoiceIds)
        : Promise.resolve({ data: [], error: null }),
      loadCompletedServiceAddresses(supabase),
    ])

  if (addressesResult.error) throw addressesResult.error
  if (invoicesResult.error) throw invoicesResult.error

  const appointmentIds = (invoicesResult.data || [])
    .map((invoice) => invoice.appointment_id)
    .filter((id): id is string => !!id)
  const appointmentsResult =
    appointmentIds.length > 0
      ? await supabase
          .from('ops_appointments')
          .select('id, service_address_id')
          .in('id', appointmentIds)
      : { data: [], error: null }

  if (appointmentsResult.error) throw appointmentsResult.error

  const appointmentIdByInvoiceId = new Map(
    (invoicesResult.data || []).map((invoice) => [
      invoice.id,
      invoice.appointment_id,
    ]),
  )
  const addressIdByAppointmentId = new Map(
    (appointmentsResult.data || []).map((appointment) => [
      appointment.id,
      appointment.service_address_id,
    ]),
  )

  const addressById = new Map(
    [...(addressesResult.data || []), ...completedAddresses].map((address) => [
      address.id,
      address,
    ]),
  )

  return buildHistoricalJobPins({
    addresses: [...addressById.values()],
    completedAddressIds: new Set(
      completedAddresses.map((address) => address.id),
    ),
    customerIdsWithJobHistory: new Set(
      [...historyIndex].flatMap(([id, history]) =>
        history.lastKnownService ? [id] : [],
      ),
    ),
    publishedJobs: publishedJobs.map((job) => ({
      gps_lat: job.gps_lat,
      gps_lng: job.gps_lng,
      represented_address_id: job.ops_invoice_id
        ? addressIdByAppointmentId.get(
            appointmentIdByInvoiceId.get(job.ops_invoice_id) || '',
          ) || null
        : null,
    })),
  })
}
