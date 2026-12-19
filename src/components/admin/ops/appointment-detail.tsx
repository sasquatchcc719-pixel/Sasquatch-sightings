'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Loader2,
  MessageSquare,
  Receipt,
  MessageCircle,
  Navigation,
  Clock,
  Repeat,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import {
  ARRIVAL_THRESHOLD_METERS,
  distanceMeters as calculateDistance,
  geocodeAddress,
} from '@/lib/ops/arrival'
import {
  CANONICAL_LEAD_SOURCE_OPTIONS,
  PublicLeadSourceOption,
  getPublicLeadSourceOptions,
  normalizeLeadSource,
} from '@/lib/lead-sources'
import { isWarrantyAppointment } from '@/lib/ops/warranty-appointment'
import {
  canEditAppointmentJobTimes,
  JobTimesEditor,
  type JobTimeFields,
} from './job-times-editor'

type AppointmentDetailProps = {
  appointmentId: string
}

type AppointmentDetail = JobTimeFields & {
  id: string
  appointment_date: string
  start_time: string
  end_time: string
  payment_status: string
  assigned_staff_user_id: string | null
  service_concern_id?: string | null
  internal_notes: string | null
  expects_gift_card: boolean
  quoted_total: number
  lead_source: string | null
  lead_source_key: string | null
  lead_source_detail: string | null
  original_lead_source: string | null
  ops_customers:
    | {
        full_name: string
        first_name: string | null
        last_name: string | null
        business_name: string | null
        email: string | null
        phone: string
        notes: string | null
      }
    | null
    | Array<{
        full_name: string
        first_name: string | null
        last_name: string | null
        business_name: string | null
        email: string | null
        phone: string
        notes: string | null
      }>
  ops_service_addresses:
    | {
        label: string | null
        street_1: string
        street_2: string | null
        city: string
        state: string
        zip_code: string
        gate_code: string | null
        notes: string | null
      }
    | null
    | Array<{
        label: string | null
        street_1: string
        street_2: string | null
        city: string
        state: string
        zip_code: string
        gate_code: string | null
        notes: string | null
      }>
  kind?: string
  parked_at?: string | null
  restoration_project_id?: string | null
  visit_type?: string | null
  recurring_template_id?: string | null
  ops_appointment_line_items: Array<{
    id: string
    name_snapshot: string
    quantity: number
    unit_price: number
    line_total: number
    service_catalog_items?:
      | { slug?: string | null }
      | Array<{ slug?: string | null }>
      | null
  }>
  ops_invoices:
    | {
        id: string
        status: string
        payment_status: string
        total: number
      }
    | null
    | Array<{
        id: string
        status: string
        payment_status: string
        total: number
      }>
}

function unwrapRelation<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null
  return Array.isArray(value) ? value[0] || null : value
}

function formatElapsed(elapsedMs: number): string {
  const totalSec = Math.max(0, Math.floor(elapsedMs / 1000))
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

function timeToMinutes(value: string): number {
  const [h, m] = String(value).slice(0, 5).split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

export function AppointmentDetail({ appointmentId }: AppointmentDetailProps) {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [actionLoading, setActionLoading] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saveMessage, setSaveMessage] = useState<string | null>(null)
  const [staff, setStaff] = useState<{ id: string; display_name: string }[]>([])
  const [canOverrideConflict, setCanOverrideConflict] = useState(false)
  const [allowConflict, setAllowConflict] = useState(false)
  const [appointment, setAppointment] = useState<AppointmentDetail | null>(null)
  const [form, setForm] = useState({
    appointment_date: '',
    start_time: '',
    end_time: '',
    assigned_staff_user_id: '',
    status: 'booked',
    payment_status: 'unpaid',
    internal_notes: '',
    expects_gift_card: false,
    lead_source: '',
    lead_source_key: '',
    lead_source_detail: '',
  })
  const [leadSourceOptions, setLeadSourceOptions] = useState<
    PublicLeadSourceOption[]
  >(() => getPublicLeadSourceOptions(CANONICAL_LEAD_SOURCE_OPTIONS))
  type OnMyWaySmsInfo = { body: string; actuallySent: boolean }
  const [onMyWaySmsInfo, setOnMyWaySmsInfo] = useState<OnMyWaySmsInfo | null>(
    null,
  )
  const [driveStartedAtMs, setDriveStartedAtMs] = useState<number | null>(null)
  const [driveElapsedMs, setDriveElapsedMs] = useState(0)
  const [jobStartedAtMs, setJobStartedAtMs] = useState<number | null>(null)
  const [jobElapsedMs, setJobElapsedMs] = useState(0)
  const [currentLocation, setCurrentLocation] = useState<{
    lat: number
    lng: number
  } | null>(null)
  const [jobLocation, setJobLocation] = useState<{
    lat: number
    lng: number
  } | null>(null)
  const [distanceToJob, setDistanceToJob] = useState<number | null>(null)
  const [geoWatchId, setGeoWatchId] = useState<number | null>(null)
  const [autoArrivedTriggered, setAutoArrivedTriggered] = useState(false)
  const [recurringLinkOptions, setRecurringLinkOptions] = useState<
    { id: string; label: string }[] | null
  >(null)
  const [selectedRecurringTid, setSelectedRecurringTid] = useState<string>('')

  const loadAppointment = useCallback(
    async (mode: 'initial' | 'refresh' = 'initial') => {
      if (mode === 'initial') setLoading(true)
      setError(null)
      try {
        const response = await fetch(
          `/api/admin/ops/appointments/${appointmentId}`,
          {
            cache: 'no-store',
          },
        )
        const result = await response.json()
        if (!response.ok) {
          throw new Error(result.error || 'Failed to load appointment')
        }
        setAppointment(result.appointment)
        setStaff(result.staff || [])
        setCanOverrideConflict(result.can_override_conflict === true)
        setForm({
          appointment_date: result.appointment.appointment_date,
          start_time: String(result.appointment.start_time).slice(0, 5),
          end_time: String(result.appointment.end_time).slice(0, 5),
          assigned_staff_user_id:
            result.appointment.assigned_staff_user_id || '',
          status: result.appointment.status,
          payment_status: result.appointment.payment_status,
          internal_notes: result.appointment.internal_notes || '',
          expects_gift_card: result.appointment.expects_gift_card === true,
          lead_source: result.appointment.lead_source || '',
          lead_source_key:
            result.appointment.lead_source_key ||
            normalizeLeadSource(result.appointment.lead_source).source_key,
          lead_source_detail: result.appointment.lead_source_detail || '',
        })
      } catch (loadError) {
        setError(
          loadError instanceof Error
            ? loadError.message
            : 'Failed to load appointment',
        )
      } finally {
        if (mode === 'initial') setLoading(false)
      }
    },
    [appointmentId],
  )

  useEffect(() => {
    void loadAppointment('initial')
  }, [loadAppointment])

  useEffect(() => {
    fetch('/api/public/lead-sources', { cache: 'no-store' })
      .then((res) =>
        res.ok ? res.json() : Promise.reject(new Error('failed')),
      )
      .then((data) => {
        if (Array.isArray(data.options) && data.options.length > 0) {
          setLeadSourceOptions(data.options)
        }
      })
      .catch(() => {
        setLeadSourceOptions(
          getPublicLeadSourceOptions(CANONICAL_LEAD_SOURCE_OPTIONS),
        )
      })
  }, [])

  // Offer re-link to recurring when this job was detached (e.g. old calendar move bug).
  useEffect(() => {
    if (!appointment?.id) return
    const kind = appointment.kind ?? 'service'
    if (kind === 'estimate' || appointment.recurring_template_id) {
      setRecurringLinkOptions(null)
      return
    }
    let alive = true
    void (async () => {
      try {
        const res = await fetch(
          `/api/admin/ops/appointments/${appointment.id}/recurring-link-options`,
          { cache: 'no-store' },
        )
        const data = (await res.json()) as {
          templates?: { id: string; label: string }[]
        }
        if (!alive) return
        const list = data.templates || []
        setRecurringLinkOptions(list)
        if (list[0]) setSelectedRecurringTid(list[0].id)
      } catch {
        if (alive) setRecurringLinkOptions([])
      }
    })()
    return () => {
      alive = false
    }
  }, [appointment])

  // Load drive start time from sessionStorage
  useEffect(() => {
    if (!appointment?.id || appointment.status !== 'on_my_way') return
    const raw = sessionStorage.getItem(`ops_onmyway_${appointment.id}`)
    if (raw && driveStartedAtMs === null) {
      const ms = Number(raw)
      if (Number.isFinite(ms)) setDriveStartedAtMs(ms)
    }
  }, [appointment, driveStartedAtMs])

  // Load job start time from sessionStorage
  useEffect(() => {
    if (!appointment?.id || appointment.status !== 'in_progress') return
    const raw = sessionStorage.getItem(`ops_inprogress_${appointment.id}`)
    if (raw && jobStartedAtMs === null) {
      const ms = Number(raw)
      if (Number.isFinite(ms)) setJobStartedAtMs(ms)
    }
  }, [appointment, jobStartedAtMs])

  // Load SMS info
  useEffect(() => {
    if (!appointment?.id || appointment.status !== 'on_my_way') return
    const raw = sessionStorage.getItem(`ops_omw_sms_${appointment.id}`)
    if (!raw) return
    try {
      const parsed = JSON.parse(raw) as Partial<OnMyWaySmsInfo>
      if (typeof parsed.body === 'string') {
        setOnMyWaySmsInfo(
          (prev) =>
            prev ?? {
              body: parsed.body!,
              actuallySent:
                typeof parsed.actuallySent === 'boolean'
                  ? parsed.actuallySent
                  : true,
            },
        )
      }
    } catch {
      /* ignore */
    }
  }, [appointment])

  // Clean up timers when job completed
  useEffect(() => {
    if (appointment?.id && appointment.status === 'completed') {
      sessionStorage.removeItem(`ops_onmyway_${appointment.id}`)
      sessionStorage.removeItem(`ops_inprogress_${appointment.id}`)
      sessionStorage.removeItem(`ops_omw_sms_${appointment.id}`)
      setDriveStartedAtMs(null)
      setJobStartedAtMs(null)
      setOnMyWaySmsInfo(null)
    }
  }, [appointment])

  // Drive timer tick
  useEffect(() => {
    if (appointment?.status !== 'on_my_way' || driveStartedAtMs == null) return
    const tick = () => setDriveElapsedMs(Date.now() - driveStartedAtMs)
    tick()
    const id = window.setInterval(tick, 1000)
    return () => window.clearInterval(id)
  }, [appointment, driveStartedAtMs])

  // Job timer tick
  useEffect(() => {
    if (appointment?.status !== 'in_progress' || jobStartedAtMs == null) return
    const tick = () => setJobElapsedMs(Date.now() - jobStartedAtMs)
    tick()
    const id = window.setInterval(tick, 1000)
    return () => window.clearInterval(id)
  }, [appointment, jobStartedAtMs])

  // Geocode job address when appointment loads
  useEffect(() => {
    if (!appointment) return
    const address = unwrapRelation(appointment.ops_service_addresses)
    if (!address) return

    const fullAddress = `${address.street_1}, ${address.city}, ${address.state} ${address.zip_code}`
    geocodeAddress(fullAddress)
      .then((coords) => {
        if (coords) setJobLocation(coords)
      })
      .catch(() => {
        /* ignore geocoding errors */
      })
  }, [appointment])

  // Start GPS tracking when on_my_way
  useEffect(() => {
    if (appointment?.status !== 'on_my_way' || !jobLocation) {
      // Stop tracking if not on_my_way or no job location
      if (geoWatchId !== null) {
        navigator.geolocation.clearWatch(geoWatchId)
        setGeoWatchId(null)
      }
      return
    }

    // Start tracking
    if (!navigator.geolocation) return

    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        const newLocation = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        }
        setCurrentLocation(newLocation)

        // Calculate distance to job
        const distance = calculateDistance(
          newLocation.lat,
          newLocation.lng,
          jobLocation.lat,
          jobLocation.lng,
        )
        setDistanceToJob(distance)
      },
      (error) => {
        console.error('Geolocation error:', error)
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 5000,
      },
    )

    setGeoWatchId(watchId)

    return () => {
      navigator.geolocation.clearWatch(watchId)
    }
  }, [appointment, jobLocation, geoWatchId])

  // Auto-trigger arrival when within threshold
  useEffect(() => {
    if (
      appointment?.status !== 'on_my_way' ||
      distanceToJob === null ||
      distanceToJob > ARRIVAL_THRESHOLD_METERS ||
      autoArrivedTriggered
    ) {
      return
    }

    // We've arrived! Auto-transition to in_progress
    setAutoArrivedTriggered(true)
    void runQuickAction({
      label: 'Start Job',
      status: 'in_progress',
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [distanceToJob, appointment, autoArrivedTriggered])

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    setSaveMessage(null)
    try {
      const { expects_gift_card: expectsGiftCard, ...jobDetails } = form
      const startM = timeToMinutes(form.start_time)
      const endM = timeToMinutes(form.end_time)
      if (endM <= startM) {
        setError('End time must be after start time.')
        setSaving(false)
        return
      }
      const response = await fetch(
        `/api/admin/ops/appointments/${appointmentId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...jobDetails,
            ...(expectsGiftCard !== (appointment?.expects_gift_card === true)
              ? { expects_gift_card: expectsGiftCard }
              : {}),
            assigned_staff_user_id: form.assigned_staff_user_id || null,
            allow_conflict: canOverrideConflict && allowConflict,
            notify_customer_on_reschedule: true,
          }),
        },
      )
      const result = await response.json()
      if (!response.ok) {
        throw new Error(result.error || 'Failed to update appointment')
      }
      await loadAppointment('refresh')
      setAllowConflict(false)
      setSaveMessage('Job saved.')
      router.refresh()
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : 'Failed to update appointment',
      )
    } finally {
      setSaving(false)
    }
  }

  const runQuickAction = async (updates: {
    status?: string
    payment_status?: string
    label: string
    on_my_way_at?: string | null
    skip_customer_communications?: boolean
  }) => {
    setActionLoading(updates.label)
    setError(null)
    try {
      const response = await fetch(
        `/api/admin/ops/appointments/${appointmentId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(updates.status ? { status: updates.status } : {}),
            ...(updates.payment_status
              ? { payment_status: updates.payment_status }
              : {}),
            ...(updates.on_my_way_at !== undefined
              ? { on_my_way_at: updates.on_my_way_at }
              : {}),
            ...(updates.skip_customer_communications
              ? { skip_customer_communications: true }
              : {}),
          }),
        },
      )
      const result = (await response.json()) as {
        error?: string
        lifecycle_notifications?: Array<{
          channel: string
          body: string
          actually_sent?: boolean
        }>
      }
      if (!response.ok) {
        throw new Error(result.error || 'Failed to update job status')
      }
      const sms = result.lifecycle_notifications?.find(
        (n) => n.channel === 'sms',
      )
      if (sms && typeof sms.body === 'string') {
        const actuallySent = sms.actually_sent !== false
        const next: OnMyWaySmsInfo = { body: sms.body, actuallySent }
        setOnMyWaySmsInfo(next)
        sessionStorage.setItem(
          `ops_omw_sms_${appointmentId}`,
          JSON.stringify(next),
        )
      }
      if (updates.status === 'on_my_way') {
        const t = Date.now()
        setDriveStartedAtMs(t)
        sessionStorage.setItem(`ops_onmyway_${appointmentId}`, String(t))
        setAutoArrivedTriggered(false) // Reset for next time
      } else if (updates.status === 'booked') {
        setDriveStartedAtMs(null)
        sessionStorage.removeItem(`ops_onmyway_${appointmentId}`)
      }
      if (updates.status === 'in_progress') {
        const t = Date.now()
        setJobStartedAtMs(t)
        sessionStorage.setItem(`ops_inprogress_${appointmentId}`, String(t))
      }
      await loadAppointment('refresh')
      router.refresh()
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : 'Failed to update job status',
      )
    } finally {
      setActionLoading(null)
    }
  }

  const handleDeleteJob = async () => {
    const confirmed = window.confirm(
      'Delete this job and its invoice? This cannot be undone.',
    )
    if (!confirmed) return

    setActionLoading('Delete Job')
    setError(null)
    try {
      const response = await fetch(
        `/api/admin/ops/appointments/${appointmentId}`,
        {
          method: 'DELETE',
        },
      )
      const result = await response.json()
      if (!response.ok) {
        throw new Error(result.error || 'Failed to delete job')
      }
      router.push('/admin/operations')
      router.refresh()
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : 'Failed to delete job',
      )
    } finally {
      setActionLoading(null)
    }
  }

  const handleLinkRecurring = async (templateId: string) => {
    setActionLoading('recurring-link')
    setError(null)
    try {
      const response = await fetch(
        `/api/admin/ops/appointments/${appointmentId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ recurring_template_id: templateId }),
        },
      )
      const result = (await response.json()) as { error?: string }
      if (!response.ok) {
        throw new Error(result.error || 'Failed to link recurring series')
      }
      await router.push(`/admin/operations/recurring/visit/${appointmentId}`)
      router.refresh()
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Failed to link recurring series',
      )
    } finally {
      setActionLoading(null)
    }
  }

  if (loading) {
    return (
      <div className="text-muted-foreground flex items-center gap-3">
        <Loader2 className="h-5 w-5 animate-spin" />
        Loading job detail...
      </div>
    )
  }

  if (!appointment) {
    return <div className="text-muted-foreground text-sm">Job not found.</div>
  }

  const customer = unwrapRelation(appointment.ops_customers)
  const address = unwrapRelation(appointment.ops_service_addresses)
  const invoice = unwrapRelation(appointment.ops_invoices)

  const showDriveTimer =
    appointment.status === 'on_my_way' && driveStartedAtMs != null
  const showJobTimer =
    appointment.status === 'in_progress' && jobStartedAtMs != null
  const showDistanceIndicator =
    appointment.status === 'on_my_way' && distanceToJob !== null
  const selectedLeadSource = leadSourceOptions.find(
    (option) => option.key === form.lead_source_key,
  )

  return (
    <div className="space-y-6">
      {error ? (
        <Card className="border-destructive/30 bg-destructive/10 text-destructive p-4 text-sm">
          {error}
        </Card>
      ) : null}

      {recurringLinkOptions && recurringLinkOptions.length > 0 && (
        <Card className="border-amber-200 bg-amber-50 p-4 text-amber-950">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex gap-3">
              <Repeat className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
              <div>
                <p className="font-medium">Not linked to a recurring series</p>
                <p className="text-sm text-amber-900/90">
                  This job is missing the recurring link, so you see the one-off
                  job layout. Link it to restore line-item editing and calendar
                  styling (common after the old &quot;move detaches&quot;
                  behavior).
                </p>
                {recurringLinkOptions.length > 1 && (
                  <div className="mt-2">
                    <label className="text-xs font-medium text-amber-900/80">
                      Series
                      <select
                        className="text-foreground ml-2 rounded-md border border-amber-300 bg-white px-2 py-1 text-sm"
                        value={selectedRecurringTid}
                        onChange={(e) =>
                          setSelectedRecurringTid(e.target.value)
                        }
                      >
                        {recurringLinkOptions.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              className="shrink-0 bg-amber-900 text-white hover:bg-amber-800"
              disabled={actionLoading === 'recurring-link'}
              onClick={() => {
                const templateId =
                  recurringLinkOptions.length === 1
                    ? recurringLinkOptions[0].id
                    : selectedRecurringTid
                if (templateId) void handleLinkRecurring(templateId)
              }}
            >
              {actionLoading === 'recurring-link' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                'Link to series'
              )}
            </Button>
          </div>
        </Card>
      )}

      {/* Timer Status Cards */}
      {(showDriveTimer || showJobTimer) && (
        <div className="grid gap-4 md:grid-cols-2">
          {showDriveTimer && (
            <Card className="border-green-500/50 bg-green-500/10 p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-green-500/20">
                    <Navigation className="h-6 w-6 text-green-600" />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-green-900">
                      On My Way
                    </p>
                    <p className="text-2xl font-bold text-green-700">
                      {formatElapsed(driveElapsedMs)}
                    </p>
                  </div>
                </div>
                {showDistanceIndicator && (
                  <div className="text-right">
                    <p className="text-xs text-green-700">Distance</p>
                    <p className="text-lg font-semibold text-green-900">
                      {distanceToJob < 1000
                        ? `${Math.round(distanceToJob)}m`
                        : `${(distanceToJob / 1000).toFixed(1)}km`}
                    </p>
                  </div>
                )}
              </div>
              {showDistanceIndicator && distanceToJob < 100 && (
                <p className="mt-2 text-xs font-medium text-green-700">
                  🎯 Almost there! Auto-starting job when you arrive...
                </p>
              )}
            </Card>
          )}

          {showJobTimer && (
            <Card className="border-blue-500/50 bg-blue-500/10 p-4">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-500/20">
                  <Clock className="h-6 w-6 text-blue-600" />
                </div>
                <div>
                  <p className="text-sm font-medium text-blue-900">
                    Job In Progress
                  </p>
                  <p className="text-2xl font-bold text-blue-700">
                    {formatElapsed(jobElapsedMs)}
                  </p>
                </div>
              </div>
            </Card>
          )}
        </div>
      )}

      <Card className="border-border/60 bg-card/80 p-5 shadow-sm backdrop-blur">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-muted-foreground text-xs font-medium tracking-[0.22em] uppercase">
              Job
            </p>
            <h2 className="mt-1 text-2xl font-semibold">
              {customer?.business_name ||
                customer?.full_name ||
                'Unknown customer'}
            </h2>
            <p className="text-muted-foreground mt-2 text-sm">
              {appointment.ops_appointment_line_items
                .map((item) => item.name_snapshot)
                .join(', ')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="capitalize">
              {appointment.status.replaceAll('_', ' ')}
            </Badge>
            <Badge variant="outline" className="capitalize">
              {isWarrantyAppointment(appointment)
                ? 'Warranty'
                : appointment.payment_status}
            </Badge>
            {invoice?.id ? (
              <Button asChild size="sm" variant="outline">
                <Link href={`/admin/operations/invoices/${invoice.id}`}>
                  <Receipt className="mr-2 h-4 w-4" />
                  Open Invoice
                </Link>
              </Button>
            ) : null}
          </div>
        </div>
      </Card>

      <div className="grid gap-6 xl:grid-cols-[1fr,0.9fr]">
        <Card className="border-border/60 bg-card/80 p-5 shadow-sm backdrop-blur">
          <h3 className="text-lg font-semibold">Schedule + Status</h3>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <div className="md:col-span-2">
              <Label htmlFor="job-technician">Technician</Label>
              <select
                id="job-technician"
                className="border-input bg-background h-10 w-full rounded-md border px-3 text-sm"
                value={form.assigned_staff_user_id}
                onChange={(event) => {
                  setSaveMessage(null)
                  setForm((current) => ({
                    ...current,
                    assigned_staff_user_id: event.target.value,
                  }))
                }}
              >
                <option value="">Unassigned</option>
                {staff.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.display_name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="job-date">Date</Label>
              <Input
                id="job-date"
                type="date"
                value={form.appointment_date}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    appointment_date: event.target.value,
                  }))
                }
              />
            </div>
            <div>
              <Label htmlFor="job-time">Start Time</Label>
              <Input
                id="job-time"
                type="time"
                value={form.start_time}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    start_time: event.target.value,
                  }))
                }
              />
            </div>
            <div>
              <Label htmlFor="job-end-time">End Time</Label>
              <Input
                id="job-end-time"
                type="time"
                value={form.end_time}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    end_time: event.target.value,
                  }))
                }
              />
            </div>
            <div>
              <Label htmlFor="job-status">Status</Label>
              <select
                id="job-status"
                className="border-input bg-background h-10 w-full rounded-md border px-3 text-sm"
                value={form.status}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    status: event.target.value,
                  }))
                }
              >
                <option value="booked">Booked</option>
                <option value="confirmed">Confirmed</option>
                <option value="on_my_way">On my way</option>
                <option value="in_progress">In progress</option>
                <option value="completed">Completed</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
            <div>
              <Label htmlFor="job-payment-status">Payment Status</Label>
              <select
                id="job-payment-status"
                className="border-input bg-background h-10 w-full rounded-md border px-3 text-sm"
                value={form.payment_status}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    payment_status: event.target.value,
                  }))
                }
              >
                <option value="unpaid">Unpaid</option>
                <option value="partial">Partial</option>
                <option value="paid">Paid</option>
                <option value="waived">Waived</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <Label htmlFor="job-lead-source">Lead Source</Label>
              <select
                id="job-lead-source"
                className="border-input bg-background h-10 w-full rounded-md border px-3 text-sm"
                value={form.lead_source_key}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    lead_source_key: event.target.value,
                    lead_source_detail: '',
                  }))
                }
              >
                <option value="">Not specified</option>
                {leadSourceOptions.map((option) => (
                  <option key={option.key} value={option.value}>
                    {option.customer_label}
                  </option>
                ))}
              </select>
            </div>
            {selectedLeadSource?.requires_detail ? (
              <div className="md:col-span-2">
                <Label htmlFor="job-lead-source-detail">
                  {selectedLeadSource.detail_label || 'Lead Source Detail'} *
                </Label>
                <Input
                  id="job-lead-source-detail"
                  value={form.lead_source_detail}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      lead_source_detail: event.target.value,
                    }))
                  }
                />
              </div>
            ) : null}
            <label className="flex cursor-pointer items-center gap-2 text-sm md:col-span-2">
              <input
                type="checkbox"
                checked={form.expects_gift_card}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    expects_gift_card: event.target.checked,
                  }))
                }
                className="size-4 accent-emerald-700"
              />
              Paying with a gift card
            </label>
            <div className="md:col-span-2">
              <Label htmlFor="job-notes">Internal Notes</Label>
              <Textarea
                id="job-notes"
                value={form.internal_notes}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    internal_notes: event.target.value,
                  }))
                }
              />
            </div>
          </div>

          {canOverrideConflict ? (
            <div className="mt-4 rounded-md border border-amber-500/30 bg-amber-500/5 p-3">
              <label className="flex items-center gap-2 text-sm font-medium">
                <input
                  type="checkbox"
                  checked={allowConflict}
                  onChange={(event) => setAllowConflict(event.target.checked)}
                />
                Allow double booking
              </label>
              <p className="text-muted-foreground mt-1 text-xs">
                Save even if this overlaps another job or blocked time. You can
                adjust the time or technician later.
              </p>
            </div>
          ) : null}
          {saveMessage ? (
            <p role="status" className="mt-3 text-sm text-green-600">
              {saveMessage}
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={handleSave} disabled={saving}>
              {saving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : null}
              Save Job
            </Button>
            <Button asChild variant="outline">
              <Link href="/admin/operations">Back to Schedule</Link>
            </Button>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={Boolean(actionLoading)}
              onClick={() =>
                void runQuickAction({
                  label: 'Confirm',
                  status: 'confirmed',
                })
              }
            >
              {actionLoading === 'Confirm' ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : null}
              Confirm
            </Button>
            <Button
              variant="outline"
              className={
                appointment.status === 'on_my_way'
                  ? 'border-green-600 bg-green-600 text-white hover:bg-green-700'
                  : ''
              }
              disabled={Boolean(actionLoading)}
              onClick={() =>
                void runQuickAction({
                  label:
                    appointment.status === 'on_my_way'
                      ? 'Back to Scheduled'
                      : 'On My Way',
                  status:
                    appointment.status === 'on_my_way' ? 'booked' : 'on_my_way',
                  ...(appointment.status === 'on_my_way'
                    ? { on_my_way_at: null }
                    : {}),
                })
              }
            >
              {actionLoading === 'On My Way' ||
              actionLoading === 'Back to Scheduled' ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : null}
              {appointment.status === 'on_my_way'
                ? 'Back to Scheduled'
                : 'On My Way'}
            </Button>
            <Button
              variant="outline"
              disabled={Boolean(actionLoading)}
              onClick={() =>
                void runQuickAction({
                  label: 'Complete',
                  status: 'completed',
                })
              }
            >
              {actionLoading === 'Complete' ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : null}
              Complete
            </Button>
            <Button
              variant="outline"
              disabled={Boolean(actionLoading)}
              onClick={() =>
                void runQuickAction({
                  label: 'Quiet Close',
                  status: 'completed',
                  skip_customer_communications: true,
                })
              }
            >
              {actionLoading === 'Quiet Close' ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : null}
              Quiet Close
            </Button>
            <Button
              variant="outline"
              disabled={Boolean(actionLoading)}
              onClick={() =>
                void runQuickAction({
                  label: 'Cancel',
                  status: 'cancelled',
                })
              }
            >
              {actionLoading === 'Cancel' ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : null}
              Cancel
            </Button>
            <Button
              variant="outline"
              disabled={Boolean(actionLoading)}
              onClick={() =>
                void runQuickAction({
                  label: 'Mark Paid',
                  payment_status: 'paid',
                })
              }
            >
              {actionLoading === 'Mark Paid' ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : null}
              Mark Paid
            </Button>
            <Button
              variant="outline"
              disabled={Boolean(actionLoading)}
              onClick={() => void handleDeleteJob()}
            >
              {actionLoading === 'Delete Job' ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : null}
              Delete Job
            </Button>
          </div>
          {canOverrideConflict && canEditAppointmentJobTimes(appointment) && (
            <JobTimesEditor
              appointment={appointment}
              disabled={saving || Boolean(actionLoading)}
              onSaved={(changes) => {
                setAppointment(
                  (current) => current && { ...current, ...changes },
                )
                setForm((form) => ({
                  ...form,
                  status: changes.status,
                  payment_status: changes.payment_status,
                }))
                router.refresh()
              }}
            />
          )}
          <div className="border-border/60 bg-muted/40 mt-3 min-h-[5rem] rounded-xl border p-3">
            <p className="text-muted-foreground mb-2 flex items-center gap-2 text-xs font-medium uppercase">
              <MessageSquare className="h-3.5 w-3.5 shrink-0" />
              Customer text (On My Way)
            </p>
            {onMyWaySmsInfo ? (
              <>
                <p className="text-foreground text-sm whitespace-pre-wrap">
                  {onMyWaySmsInfo.body || (
                    <span className="text-muted-foreground italic">
                      (Template is empty)
                    </span>
                  )}
                </p>
                <p
                  className={
                    onMyWaySmsInfo.actuallySent
                      ? 'mt-2 text-xs text-green-700'
                      : 'mt-2 text-xs text-amber-700'
                  }
                >
                  {onMyWaySmsInfo.actuallySent
                    ? 'Sent to the customer by SMS.'
                    : 'Preview only — this was not sent (template off, missing phone, or SMS not configured).'}
                </p>
              </>
            ) : (
              <p className="text-muted-foreground text-sm leading-relaxed italic">
                After you tap On My Way, the exact message text appears here so
                you can confirm what customers receive (or review the preview if
                texting is turned off).
              </p>
            )}
          </div>
        </Card>

        <div className="space-y-6">
          <Card className="border-border/60 bg-card/80 p-5 shadow-sm backdrop-blur">
            <h3 className="text-lg font-semibold">Customer</h3>
            <div className="mt-4 space-y-2 text-sm">
              <div className="font-medium">
                {customer?.full_name || 'Unknown'}
              </div>
              {customer?.business_name ? (
                <div className="text-muted-foreground">
                  {customer.business_name}
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-2">
                <div className="text-muted-foreground">
                  {customer?.phone || 'No phone'}
                </div>
                {customer?.phone ? (
                  <Button
                    asChild
                    size="sm"
                    variant="default"
                    className="bg-green-600 hover:bg-green-700"
                  >
                    <a href={`sms:${customer.phone}`}>
                      <MessageCircle className="mr-2 h-4 w-4" />
                      Text Customer
                    </a>
                  </Button>
                ) : null}
              </div>
              <div className="text-muted-foreground">
                {customer?.email || 'No email'}
              </div>
              {customer?.notes ? (
                <div className="border-border/60 bg-background/70 text-muted-foreground rounded-xl border p-3">
                  {customer.notes}
                </div>
              ) : null}
            </div>
          </Card>

          <Card className="border-border/60 bg-card/80 p-5 shadow-sm backdrop-blur">
            <h3 className="text-lg font-semibold">Service Address</h3>
            <div className="text-muted-foreground mt-4 space-y-2 text-sm">
              <div className="text-foreground font-medium">
                {address?.label || 'Service Address'}
              </div>
              <div>{address?.street_1}</div>
              {address?.street_2 ? <div>{address.street_2}</div> : null}
              <div>
                {address?.city}, {address?.state} {address?.zip_code}
              </div>
              {address?.gate_code ? (
                <div>Gate code: {address.gate_code}</div>
              ) : null}
              {address?.notes ? (
                <div className="border-border/60 bg-background/70 rounded-xl border p-3">
                  {address.notes}
                </div>
              ) : null}
            </div>
          </Card>
        </div>
      </div>

      <Card className="border-border/60 bg-card/80 p-5 shadow-sm backdrop-blur">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-lg font-semibold">Line Items</h3>
          <Badge variant="outline">
            ${Number(appointment.quoted_total).toFixed(2)}
          </Badge>
        </div>
        <div className="mt-4 space-y-3">
          {appointment.ops_appointment_line_items.map((item) => (
            <div
              key={item.id}
              className="border-border/60 bg-background/70 rounded-2xl border p-4"
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="font-medium">{item.name_snapshot}</div>
                  <div className="text-muted-foreground mt-1 text-sm">
                    Qty {Number(item.quantity)} · $
                    {Number(item.unit_price).toFixed(2)} each
                  </div>
                </div>
                <div className="font-semibold">
                  ${Number(item.line_total).toFixed(2)}
                </div>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}
