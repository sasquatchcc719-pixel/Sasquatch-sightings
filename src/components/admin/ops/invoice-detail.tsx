'use client'

import { serviceLineTotal } from '@/lib/ops/service-pricing'
import { useLineItemReorder } from '@/components/ops/line-item-reorder'
import { InvoiceVehicleHistory } from './invoice-vehicle-history'

import { ServiceCategoryPicker } from '@/components/ops/service-category-picker'
import type { ServicePhotoIdentity } from '@/lib/ops/service-photos'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import {
  CalendarClock,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Image as ImageIcon,
  Loader2,
  Mail,
  MapPin,
  MessageSquare,
  Pencil,
  PenTool,
  Phone,
  Sparkles,
  Tag,
  Trash2,
  UserRoundCheck,
  X,
  type LucideIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CleaningReminderButtons } from '@/components/ops/cleaning-reminder-buttons'
import { FiberCheckPanel } from '@/components/ops/fiber-check-panel'
import { DirectionsButtons } from '@/components/ops/directions-buttons'
import { CustomerTextHistory } from '@/components/ops/customer-text-history'
import type { CustomerTextMessage } from '@/lib/ops/customer-text-history'
import { StreetViewCard } from '@/components/ops/street-view-card'
import { CustomerContact } from '@/components/ops/customer-contact'
import { ServicePhoto } from '@/components/ops/service-photo'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Textarea } from '@/components/ui/textarea'
import { BeforeAfterCombiner } from '@/components/admin/before-after-combiner'
import { JobFieldNotes } from '@/components/admin/job-field-notes'
import { JobCaptureMediaCard } from './job-capture-media'
import type { SavedJobFieldNote } from '@/lib/job-field-note'
import { invoiceJobEvidence } from '@/lib/invoice-job-evidence.mjs'
import { getCurrentLocation, type GpsCoordinates } from '@/lib/image-utils'
import { dispatchLocation } from '@/lib/ops/daily-dispatch'
import { isRestorationDiscountAmount } from '@/lib/ops/restoration-discount'
import { formatSquareAmount } from '@/lib/payments/square'
import { squareGiftCardInvoiceNote } from '@/lib/payments/square-gift-note'
import {
  CANONICAL_LEAD_SOURCE_OPTIONS,
  PublicLeadSourceOption,
  getPublicLeadSourceOptions,
  normalizeLeadSource,
} from '@/lib/lead-sources'
import { SignatureModal } from './signature-modal'
import { CityQuickPick } from './city-quick-pick'
import { nextZipForCityPick } from '@/lib/ops/service-cities'
import { lastPaymentText, type PaymentTextSend } from '@/lib/ops/payment-texts'
import { fetchInvoiceWithRetry } from '@/lib/ops/invoice-loading'
import {
  PaymentTextHistoryList,
  PaymentTextLastSent,
} from '@/components/ops/payment-text-history'

/** A ring-within-a-ring progress node for the Sightings Map Post stepper. */
function PublishStepNode({
  step,
  label,
  icon: Icon,
  done,
  active,
}: {
  step: number
  label: string
  icon: LucideIcon
  done: boolean
  active: boolean
}) {
  return (
    <div className="flex flex-col items-center gap-1.5 text-center">
      <div
        className={`relative flex h-12 w-12 items-center justify-center rounded-full transition-all duration-500 ${
          done
            ? 'bg-emerald-500 ring-4 ring-emerald-500/25'
            : active
              ? 'animate-pulse bg-emerald-50 ring-2 ring-emerald-400'
              : 'bg-muted ring-border ring-2'
        }`}
      >
        {done ? (
          <Check className="h-6 w-6 text-white" />
        ) : (
          <Icon
            className={`h-5 w-5 ${active ? 'text-emerald-600' : 'text-muted-foreground'}`}
          />
        )}
        <span
          className={`absolute -top-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold ${
            done
              ? 'bg-emerald-600 text-white'
              : active
                ? 'bg-emerald-500 text-white'
                : 'bg-foreground/70 text-background'
          }`}
        >
          {step}
        </span>
      </div>
      <span
        className={`text-[11px] leading-tight font-medium ${
          done
            ? 'text-emerald-600'
            : active
              ? 'text-foreground'
              : 'text-muted-foreground'
        }`}
      >
        {label}
      </span>
    </div>
  )
}

/** Numbered header for each step inside the Sightings Map Post bubble. */
function StepSectionHeader({
  step,
  title,
  done,
}: {
  step: number
  title: string
  done: boolean
}) {
  return (
    <div className="flex items-center gap-2.5">
      <span
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold transition-colors ${
          done
            ? 'bg-emerald-500 text-white'
            : 'bg-foreground/10 text-foreground'
        }`}
      >
        {done ? <Check className="h-3.5 w-3.5" /> : step}
      </span>
      <h3 className="text-base font-semibold">{title}</h3>
      {done ? (
        <span className="ml-auto text-xs font-semibold text-emerald-600">
          Done
        </span>
      ) : null}
    </div>
  )
}

type JobPhoto = {
  id: string
  appointment_id: string
  storage_path: string
  public_url: string
  label: 'before' | 'after' | 'general' | 'fiber_check'
  watermarked: boolean
  source?: 'staff' | 'customer' | null
  uploaded_by_label?: string | null
  original_filename?: string | null
  created_at: string
}

type InvoiceDetailProps = {
  invoiceId: string
  mode?: 'admin' | 'tech'
  showVehicleHistory?: boolean
}

type OpsCustomer = {
  id: string
  full_name: string
  first_name: string | null
  last_name: string | null
  is_internal?: boolean
  business_name: string | null
  phone: string | null
  email: string | null
}

type OpsAddress = {
  id: string
  street_1: string
  street_2: string | null
  city: string
  state: string
  zip_code: string
  latitude?: number | null
  longitude?: number | null
  geocoded_at?: string | null
  geocode_source?: string | null
  gate_code: string | null
  notes: string | null
}

type OpsTechnician = {
  id: string
  display_name: string
}

type OpsAppointment = {
  id: string
  appointment_date: string
  start_time: string
  end_time: string
  status: string
  kind?: string
  restoration_project_id?: string | null
  visit_type?: string | null
  lead_source: string | null
  lead_source_key: string | null
  lead_source_detail: string | null
  original_lead_source: string | null
  internal_notes: string | null
  gps_lat: number | null
  gps_lng: number | null
  assigned_staff: OpsTechnician | OpsTechnician[] | null
  ops_customers: OpsCustomer | OpsCustomer[] | null
  ops_service_addresses: OpsAddress | OpsAddress[] | null
  ops_job_photos: JobPhoto[] | null
  ops_job_field_notes: SavedJobFieldNote | SavedJobFieldNote[] | null
}

type InvoiceDetail = {
  id: string
  invoice_number: number | null
  status: string
  payment_status: string
  payment_method: string | null
  quickbooks_invoice_id: string | null
  subtotal: number
  total: number
  restoration_billing?: {
    discount_amount: number
    deductible_credit: number
    balance_cents: number
    paid_cents: number
    can_edit_discount: boolean
  }
  discount_amount: number | null
  discount_metadata: {
    promo?: {
      code?: string
      type?: string
      amount?: number
      applied_subtotal?: number
    }
  } | null
  percentage_discount_label: string | null
  percentage_discount_percent: number | null
  percentage_discount_scope: string | null
  percentage_discount_amount: number | null
  signature_url: string | null
  signature_captured_at: string | null
  signature_customer_name: string | null
  ops_appointments: OpsAppointment | OpsAppointment[] | null
  ops_invoice_line_items: Array<{
    id: string
    appointment_line_item_id: string | null
    service_catalog_item_id: string | null
    description: string
    quantity: number
    unit_price: number
    line_total: number
    excluded_at?: string | null
  }>
}

type PromoCode = {
  id: string
  code: string
  discount_type: 'flat' | 'percent' | 'tiered'
  discount_amount: number
  description: string | null
  active: boolean
  expires_at: string | null
  max_uses: number | null
  use_count: number
}

type InvoiceLoadPayload = {
  invoice: InvoiceDetail
  customerMessages?: CustomerTextMessage[]
  paymentTexts?: PaymentTextSend[]
}

type SendChannel = 'sms' | 'email'
type SquareEmailPreview = {
  to: string
  subject: string
  html: string
  review: { createdAt: number; fingerprint: string }
}

type CustomerEditForm = {
  first_name: string
  last_name: string
  business_name: string
  phone: string
  email: string
}

type AddressEditForm = {
  street_1: string
  street_2: string
  city: string
  state: string
  zip_code: string
  gate_code: string
  notes: string
}

type AppointmentEditForm = {
  lead_source: string
  lead_source_key: string
  lead_source_detail: string
  internal_notes: string
}

const LINE_ITEM_INPUT_TONES = [
  'border-emerald-200 bg-emerald-50 text-emerald-950 focus-visible:ring-emerald-500/40',
  'border-sky-200 bg-sky-50 text-sky-950 focus-visible:ring-sky-500/40',
  'border-amber-200 bg-amber-50 text-amber-950 focus-visible:ring-amber-500/40',
  'border-violet-200 bg-violet-50 text-violet-950 focus-visible:ring-violet-500/40',
  'border-rose-200 bg-rose-50 text-rose-950 focus-visible:ring-rose-500/40',
  'border-cyan-200 bg-cyan-50 text-cyan-950 focus-visible:ring-cyan-500/40',
]

const SQUARE_SECONDARY_BUTTON_CLASS =
  'h-auto min-h-11 min-w-0 gap-1.5 px-2 py-2 text-center text-xs leading-tight whitespace-normal sm:text-sm'

function SquareLogoMark({ className = '' }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center rounded-sm border-2 border-current ${className}`}
    >
      <span className="h-1.5 w-1.5 rounded-[1px] border border-current" />
    </span>
  )
}

function VenmoLogoMark({ className = '' }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center font-black tracking-tighter ${className}`}
    >
      V
    </span>
  )
}

function lineItemInputTone(index: number): string {
  return LINE_ITEM_INPUT_TONES[index % LINE_ITEM_INPUT_TONES.length]
}

function unwrapRelation<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null
  return Array.isArray(value) ? value[0] || null : value
}

function formatDriveElapsed(elapsedMs: number): string {
  const totalSec = Math.max(0, Math.floor(elapsedMs / 1000))
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

async function saveAppointmentGps(
  appointmentId: string,
  coords: GpsCoordinates,
  signal?: AbortSignal,
) {
  const response = await fetch(`/api/admin/ops/appointments/${appointmentId}/gps`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(coords),
    signal,
  })
  if (!response.ok) {
    const data = await response.json()
    throw new Error(data.error || 'Failed to save GPS')
  }
}

export function InvoiceDetail({
  invoiceId,
  mode = 'admin',
  showVehicleHistory = false,
}: InvoiceDetailProps) {
  const isTechMode = mode === 'tech'
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [actionLoading, setActionLoading] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null)
  const [status, setStatus] = useState('pending')
  const [paymentMethod, setPaymentMethod] = useState<string | null>(null)
  const [discount, setDiscount] = useState('0')
  const [restorationDiscountFeedback, setRestorationDiscountFeedback] = useState<string | null>(null)
  const [promoCodes, setPromoCodes] = useState<PromoCode[]>([])
  const [selectedPromoCode, setSelectedPromoCode] = useState('')
  const [couponCodesOpen, setCouponCodesOpen] = useState(false)
  const [promoSelectionDirty, setPromoSelectionDirty] = useState(false)
  const [promoPreviewLoading, setPromoPreviewLoading] = useState(false)
  const [promoMessage, setPromoMessage] = useState<string | null>(null)
  const [sendLoading, setSendLoading] = useState<SendChannel | null>(null)
  const [sendFeedback, setSendFeedback] = useState<{
    channel: SendChannel
    ok: boolean
    message: string
  } | null>(null)
  const [paymentLinkLoading, setPaymentLinkLoading] = useState<
    'quickbooks' | 'square' | 'venmo' | null
  >(null)
  const [paymentLinkFeedback, setPaymentLinkFeedback] = useState<{
    type: 'quickbooks' | 'square' | 'venmo'
    ok: boolean
    message: string
  } | null>(null)
  const [paymentLinkPhones, setPaymentLinkPhones] = useState<{
    invoiceId: string
    square?: string
    venmo?: string
  }>({ invoiceId })
  const [squareEmailPreview, setSquareEmailPreview] =
    useState<SquareEmailPreview | null>(null)
  const [squareEmailBusy, setSquareEmailBusy] = useState(false)
  const [squareEmailFeedback, setSquareEmailFeedback] = useState<{
    ok: boolean
    message: string
  } | null>(null)
  const [startingTap, setStartingTap] = useState(false)
  const [serviceCatalog, setServiceCatalog] = useState<
    Array<{
      id: string
      name: string
      slug?: string | null
      category: string
      base_price: number | null
      pricing_unit?: string | null
    }>
  >([])
  const [showServicePicker, setShowServicePicker] = useState(false)
  const [pickerCategory, setPickerCategory] = useState<string | null>(null)
  const [photos, setPhotos] = useState<JobPhoto[]>([])
  const [photoUploading, setPhotoUploading] = useState(false)
  const [photoWatermark, setPhotoWatermark] = useState(false)
  const [photoError, setPhotoError] = useState<string | null>(null)
  const [combinedImageDataUrl, setCombinedImageDataUrl] = useState<
    string | null
  >(null)
  const [aiDescription, setAiDescription] = useState('')
  const [fieldNotes, setFieldNotes] = useState<{
    invoiceId: string
    draft: string
    saved: SavedJobFieldNote | null
  } | null>(null)
  const currentFieldNotes =
    fieldNotes?.invoiceId === invoiceId ? fieldNotes : null
  const originalFieldNotes = currentFieldNotes?.draft ?? ''
  const fieldNotesDirty =
    originalFieldNotes.trim() !== (currentFieldNotes?.saved?.note ?? '')
  const [fieldNotesBusy, setFieldNotesBusy] = useState(false)
  const [fieldNotesSaving, setFieldNotesSaving] = useState(false)
  const [fieldNoteFeedback, setFieldNoteFeedback] = useState<{
    message: string
    error?: boolean
  } | null>(null)
  const [aiDescLoading, setAiDescLoading] = useState(false)
  const [publishLoading, setPublishLoading] = useState(false)
  const [publishSuccess, setPublishSuccess] = useState(false)
  const [publishMessage, setPublishMessage] = useState<string | null>(null)
  const [statsRecordLoading, setStatsRecordLoading] = useState(false)
  const closeJobBusy =
    statsRecordLoading || fieldNotesBusy || fieldNotesSaving || publishLoading
  const [statsRecordMessage, setStatsRecordMessage] = useState<string | null>(
    null,
  )
  const [closeLocationChoice, setCloseLocationChoice] = useState<
    'normal' | 'quiet' | null
  >(null)
  const [closeLocationError, setCloseLocationError] = useState<string | null>(
    null,
  )
  const [closeGpsPending, setCloseGpsPending] = useState(false)
  const closeGpsRequest = useRef<AbortController | null>(null)

  useEffect(() => {
    return () => {
      closeGpsRequest.current?.abort()
      closeGpsRequest.current = null
    }
  }, [invoiceId])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [lineItems, setLineItems] = useState<
    Array<{
      id: string
      appointment_line_item_id: string | null
      service_catalog_item_id: string | null
      photo_service?: ServicePhotoIdentity
      description: string
      quantity: number
      unit_price: string
      excluded_at?: string | null
      excluded_reason?: string | null
      excluded_original_total?: number | null
    }>
  >([])
  const reorderLines = useLineItemReorder(
    lineItems,
    setLineItems,
    (line) => line.id,
  )
  const lineItemServices = useMemo(
    () =>
      new Map(
        lineItems.map((item) => [
          item.id,
          serviceCatalog.find(
            (service) => service.id === item.service_catalog_item_id,
          ) ??
            item.photo_service ??
            serviceCatalog.find(
              (service) =>
                service.name.trim().toLowerCase() ===
                item.description.trim().toLowerCase(),
            ),
        ]),
      ),
    [lineItems, serviceCatalog],
  )
  type OnMyWaySmsInfo = { body: string; actuallySent: boolean }
  const [onMyWaySmsInfo, setOnMyWaySmsInfo] = useState<OnMyWaySmsInfo | null>(
    null,
  )
  const [customerMessages, setCustomerMessages] = useState<CustomerTextMessage[]>(
    [],
  )
  const [paymentTexts, setPaymentTexts] = useState<PaymentTextSend[]>([])
  const [driveStartedAtMs, setDriveStartedAtMs] = useState<number | null>(null)
  const [showSignatureModal, setShowSignatureModal] = useState(false)
  // Rugs and upholstery must be identified before a signature is captured.
  const [fiberGateAllowed, setFiberGateAllowed] = useState(true)
  const [fiberRefreshKey, setFiberRefreshKey] = useState(0)
  const [driveElapsedMs, setDriveElapsedMs] = useState(0)

  const availablePromoCodes = useMemo(() => {
    const now = Date.now()
    return promoCodes
      .filter((promo) => {
        if (!promo.active) return false
        if (promo.expires_at && new Date(promo.expires_at).getTime() < now) {
          return false
        }
        return promo.max_uses === null || promo.use_count < promo.max_uses
      })
      .sort((a, b) => a.code.localeCompare(b.code))
  }, [promoCodes])

  const [editingCustomer, setEditingCustomer] = useState(false)
  const [customerSaving, setCustomerSaving] = useState(false)
  const [customerForm, setCustomerForm] = useState<CustomerEditForm>({
    first_name: '',
    last_name: '',
    business_name: '',
    phone: '',
    email: '',
  })
  const [addressForm, setAddressForm] = useState<AddressEditForm>({
    street_1: '',
    street_2: '',
    city: '',
    state: '',
    zip_code: '',
    gate_code: '',
    notes: '',
  })
  const [appointmentForm, setAppointmentForm] = useState<AppointmentEditForm>({
    lead_source: '',
    lead_source_key: '',
    lead_source_detail: '',
    internal_notes: '',
  })
  const [leadSourceOptions, setLeadSourceOptions] = useState<
    PublicLeadSourceOption[]
  >(() => getPublicLeadSourceOptions(CANONICAL_LEAD_SOURCE_OPTIONS))
  const [gpsCapturing, setGpsCapturing] = useState(false)
  const [gpsCoords, setGpsCoords] = useState<{
    lat: number
    lng: number
  } | null>(null)
  const [gpsFeedback, setGpsFeedback] = useState<{
    ok: boolean
    message: string
  } | null>(null)
  const [manualGpsInput, setManualGpsInput] = useState('')
  const [manualGpsSaving, setManualGpsSaving] = useState(false)

  const handleCaptureGps = async () => {
    const apptId = unwrapRelation(invoice?.ops_appointments)?.id
    if (!apptId) return

    setGpsCapturing(true)
    setGpsFeedback(null)

    try {
      const coords = await getCurrentLocation()
      if (!coords) {
        setGpsFeedback({
          ok: false,
          message:
            'Could not get your location. Make sure location is enabled.',
        })
        return
      }

      await saveAppointmentGps(apptId, coords)

      setGpsCoords(coords)
      setGpsFeedback({
        ok: true,
        message: `GPS saved: ${coords.lat.toFixed(6)}, ${coords.lng.toFixed(6)}`,
      })
      setTimeout(() => setGpsFeedback(null), 5000)
    } catch (err) {
      setGpsFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to capture GPS',
      })
    } finally {
      setGpsCapturing(false)
    }
  }

  const handleSaveManualGps = async () => {
    const apptId = unwrapRelation(invoice?.ops_appointments)?.id
    if (!apptId) return

    // Parse input like "39.2703, -104.99486" or "39.2703,-104.99486"
    const parts = manualGpsInput
      .trim()
      .split(',')
      .map((p) => p.trim())
    if (parts.length !== 2) {
      setGpsFeedback({
        ok: false,
        message:
          'Enter coordinates as: latitude, longitude (e.g., 39.2703, -104.99486)',
      })
      return
    }

    const lat = parseFloat(parts[0])
    const lng = parseFloat(parts[1])

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      setGpsFeedback({
        ok: false,
        message: 'Enter valid latitude and longitude numbers',
      })
      return
    }

    if (lat < -90 || lat > 90) {
      setGpsFeedback({
        ok: false,
        message: 'Latitude must be between -90 and 90',
      })
      return
    }

    if (lng < -180 || lng > 180) {
      setGpsFeedback({
        ok: false,
        message: 'Longitude must be between -180 and 180',
      })
      return
    }

    setManualGpsSaving(true)
    setGpsFeedback(null)

    try {
      await saveAppointmentGps(apptId, { lat, lng })

      setGpsCoords({ lat, lng })
      setGpsFeedback({
        ok: true,
        message: `GPS saved: ${lat.toFixed(6)}, ${lng.toFixed(6)}`,
      })
      setTimeout(() => setGpsFeedback(null), 5000)
    } catch (err) {
      setGpsFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to save GPS',
      })
    } finally {
      setManualGpsSaving(false)
    }
  }

  const loadInvoice = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setLoading(true)
      setError(null)
      try {
        const result =
          await fetchInvoiceWithRetry<InvoiceLoadPayload>(invoiceId)
        setInvoice(result.invoice)
        setStatus(result.invoice.status)
        setDiscount(String(result.invoice.restoration_billing?.discount_amount ?? result.invoice.discount_amount ?? 0))
        setSelectedPromoCode(
          String(result.invoice.discount_metadata?.promo?.code || '').trim(),
        )
        setPromoSelectionDirty(false)
        setPromoMessage(null)
        setPaymentMethod(result.invoice.payment_method ?? null)
        setCustomerMessages(
          Array.isArray(result.customerMessages) ? result.customerMessages : [],
        )
        setPaymentTexts(
          Array.isArray(result.paymentTexts) ? result.paymentTexts : [],
        )

        // Load appointment data for GPS and photos
        const appt = Array.isArray(result.invoice.ops_appointments)
          ? result.invoice.ops_appointments[0]
          : result.invoice.ops_appointments

        const savedNote = unwrapRelation(appt?.ops_job_field_notes) ?? null
        setFieldNotes((current) => {
          if (current?.invoiceId === invoiceId) {
            if (current.draft.trim() !== (current.saved?.note ?? '')) {
              return current
            }
            if (
              current.saved &&
              (!savedNote ||
                Date.parse(current.saved.updated_at) >
                  Date.parse(savedNote.updated_at))
            ) {
              return current
            }
          }
          return { invoiceId, draft: savedNote?.note ?? '', saved: savedNote }
        })

        // Load GPS coordinates if they exist
        if (
          appt?.gps_lat &&
          appt?.gps_lng &&
          Number.isFinite(appt.gps_lat) &&
          Number.isFinite(appt.gps_lng)
        ) {
          setGpsCoords({ lat: appt.gps_lat, lng: appt.gps_lng })
        } else {
          setGpsCoords(null)
        }

        // Photos are now embedded in the invoice response via the appointment join
        const embeddedPhotos = appt?.ops_job_photos ?? null
        if (Array.isArray(embeddedPhotos)) {
          setPhotos(embeddedPhotos)
        } else if (appt?.id) {
          // Fallback: fetch separately if the join didn't return photos
          const photosRes = await fetch(
            `/api/admin/ops/appointments/${appt.id}/photos`,
            { cache: 'no-store' },
          )
          if (photosRes.ok) {
            const photosData = await photosRes.json()
            setPhotos(photosData.photos ?? [])
          }
        }
        setLineItems(
          (result.invoice.ops_invoice_line_items || []).map(
            (item: {
              id: string
              appointment_line_item_id: string | null
              service_catalog_item_id: string | null
              photo_service?: ServicePhotoIdentity
              description: string
              quantity: number
              unit_price: number
              excluded_at?: string | null
              excluded_reason?: string | null
              excluded_original_total?: number | null
            }) => ({
              id: item.id,
              appointment_line_item_id: item.appointment_line_item_id,
              service_catalog_item_id: item.service_catalog_item_id,
              photo_service: item.photo_service,
              description: item.description,
              quantity: Number(item.quantity),
              unit_price: String(item.unit_price),
              excluded_at: item.excluded_at ?? null,
              excluded_reason: item.excluded_reason ?? null,
              excluded_original_total:
                item.excluded_original_total == null
                  ? null
                  : Number(item.excluded_original_total),
            }),
          ),
        )
      } catch (loadError) {
        setError(
          loadError instanceof Error
            ? loadError.message
            : 'Failed to load invoice',
        )
      } finally {
        setLoading(false)
      }
    },
    [invoiceId],
  )

  useEffect(() => {
    void loadInvoice()
  }, [loadInvoice])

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

  useEffect(() => {
    const ap = invoice ? unwrapRelation(invoice.ops_appointments) : null
    if (!ap?.id || ap.status !== 'on_my_way') return
    const raw = sessionStorage.getItem(`ops_onmyway_${ap.id}`)
    if (raw && driveStartedAtMs === null) {
      const ms = Number(raw)
      if (Number.isFinite(ms)) setDriveStartedAtMs(ms)
    }
  }, [invoice, driveStartedAtMs])

  useEffect(() => {
    const ap = invoice ? unwrapRelation(invoice.ops_appointments) : null
    if (!ap?.id || ap.status !== 'on_my_way') return
    const raw = sessionStorage.getItem(`ops_omw_sms_${ap.id}`)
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
  }, [invoice])

  useEffect(() => {
    const ap = invoice ? unwrapRelation(invoice.ops_appointments) : null
    if (ap?.id && ap.status === 'completed') {
      const rawStart = sessionStorage.getItem(`ops_onmyway_${ap.id}`)
      if (rawStart) {
        const mins = Math.round((Date.now() - Number(rawStart)) / 60000)
        sessionStorage.setItem(
          `ops_drive_saved_min_${ap.id}`,
          String(Math.max(0, mins)),
        )
      }
      sessionStorage.removeItem(`ops_onmyway_${ap.id}`)
      sessionStorage.removeItem(`ops_omw_sms_${ap.id}`)
      setDriveStartedAtMs(null)
      setOnMyWaySmsInfo(null)
    }
  }, [invoice])

  useEffect(() => {
    const ap = invoice ? unwrapRelation(invoice.ops_appointments) : null
    if (ap?.status !== 'on_my_way' || driveStartedAtMs == null) return
    const tick = () => setDriveElapsedMs(Date.now() - driveStartedAtMs)
    tick()
    const id = window.setInterval(tick, 1000)
    return () => window.clearInterval(id)
  }, [invoice, driveStartedAtMs])

  useEffect(() => {
    fetch('/api/admin/ops/services', { cache: 'no-store' })
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data.services)) setServiceCatalog(data.services)
      })
      .catch(() => {
        /* non-fatal */
      })
  }, [])

  useEffect(() => {
    fetch('/api/admin/promo-codes', { cache: 'no-store' })
      .then((response) =>
        response.ok
          ? response.json()
          : Promise.reject(new Error('Failed to load coupon codes')),
      )
      .then((data) => {
        if (Array.isArray(data.promo_codes)) {
          setPromoCodes(data.promo_codes)
        }
      })
      .catch(() => {
        setPromoCodes([])
      })
  }, [])

  useEffect(() => {
    if (!promoSelectionDirty || !selectedPromoCode) return

    const controller = new AbortController()
    const subtotal = lineItems.reduce(
      (sum, item) =>
        sum +
        serviceLineTotal(item, item.quantity, Number(item.unit_price || 0)),
      0,
    )
    setPromoPreviewLoading(true)
    setPromoMessage(null)

    fetch(
      `/api/public/promo-preview?code=${encodeURIComponent(selectedPromoCode)}&subtotal=${encodeURIComponent(String(subtotal))}`,
      { cache: 'no-store', signal: controller.signal },
    )
      .then(async (response) => {
        const result = await response.json()
        if (!response.ok || !result.applied) {
          throw new Error(
            'This coupon cannot be applied to the current invoice.',
          )
        }
        const amount = Math.max(0, Number(result.discount_amount || 0))
        setDiscount(amount.toFixed(2))
        setPromoMessage(
          amount > 0
            ? `${selectedPromoCode} applied — $${amount.toFixed(2)} off.`
            : `${selectedPromoCode} selected — increase the subtotal to unlock its first discount tier.`,
        )
      })
      .catch((previewError) => {
        if (
          previewError instanceof DOMException &&
          previewError.name === 'AbortError'
        ) {
          return
        }
        setDiscount('0')
        setPromoMessage(
          previewError instanceof Error
            ? previewError.message
            : 'This coupon cannot be applied to the current invoice.',
        )
      })
      .finally(() => {
        if (!controller.signal.aborted) setPromoPreviewLoading(false)
      })

    return () => controller.abort()
  }, [lineItems, promoSelectionDirty, selectedPromoCode])

  const saveRestorationDiscount = async (verifyQuickBooks = false) => {
    setSaving(true)
    setError(null)
    setRestorationDiscountFeedback(null)
    try {
      const response = await fetch(`/api/admin/ops/invoices/${invoiceId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(verifyQuickBooks
          ? { restoration_quickbooks_discount_amount: Number(discount || 0) }
          : { restoration_discount_amount: Number(discount || 0) }
        ),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Failed to save discount')
      await loadInvoice()
      setRestorationDiscountFeedback(
        result.warning || (verifyQuickBooks ? 'QuickBooks payment verified and recorded.' : 'Discount saved.'),
      )
    } catch (discountError) {
      setError(discountError instanceof Error ? discountError.message : 'Failed to save discount')
    } finally {
      setSaving(false)
    }
  }

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    try {
      const response = await fetch(`/api/admin/ops/invoices/${invoiceId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status,
          payment_method: paymentMethod,
          promo_code: selectedPromoCode || null,
          discount_amount: Number(discount || 0),
          percentage_discount_amount: percentageDiscountAmount,
          percentage_discount_label: invoice?.percentage_discount_label ?? null,
          percentage_discount_percent:
            invoice?.percentage_discount_percent ?? 0,
          percentage_discount_scope: invoice?.percentage_discount_scope ?? null,
          line_items: lineItems.map((item) => ({
            id: item.id,
            appointment_line_item_id: item.appointment_line_item_id,
            service_catalog_item_id: item.service_catalog_item_id,
            description: item.description,
            quantity: item.quantity,
            unit_price: Number(item.unit_price || 0),
          })),
        }),
      })
      const result = await response.json()
      if (!response.ok) {
        throw new Error(result.error || 'Failed to update invoice')
      }
      if (result.invoice) {
        setInvoice((current) =>
          current ? { ...current, ...result.invoice } : current,
        )
        setDiscount(String(result.invoice.discount_amount || 0))
        setSelectedPromoCode(
          String(result.invoice.discount_metadata?.promo?.code || '').trim(),
        )
        setPromoSelectionDirty(false)
      }
      router.refresh()
      // Line items may have been added or removed — reload the fiber gate.
      setFiberRefreshKey((k) => k + 1)
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : 'Failed to update invoice',
      )
    } finally {
      setSaving(false)
    }
  }

  const enterCustomerEdit = () => {
    const appt = unwrapRelation(invoice?.ops_appointments)
    const cust = unwrapRelation(appt?.ops_customers)
    const addr = unwrapRelation(appt?.ops_service_addresses)
    setCustomerForm({
      first_name: cust?.first_name || '',
      last_name: cust?.last_name || '',
      business_name: cust?.business_name || '',
      phone: cust?.phone || '',
      email: cust?.email || '',
    })
    setAddressForm({
      street_1: addr?.street_1 || '',
      street_2: addr?.street_2 || '',
      city: addr?.city || '',
      state: addr?.state || '',
      zip_code: addr?.zip_code || '',
      gate_code: addr?.gate_code || '',
      notes: addr?.notes || '',
    })
    setAppointmentForm({
      lead_source: appt?.lead_source || '',
      lead_source_key:
        appt?.lead_source_key ||
        normalizeLeadSource(appt?.lead_source).source_key,
      lead_source_detail: appt?.lead_source_detail || '',
      internal_notes: appt?.internal_notes || '',
    })
    setEditingCustomer(true)
  }

  const handleSaveCustomer = async () => {
    setCustomerSaving(true)
    setError(null)
    try {
      const response = await fetch(`/api/admin/ops/invoices/${invoiceId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer: {
            first_name: customerForm.first_name,
            last_name: customerForm.last_name,
            business_name: customerForm.business_name || null,
            phone: customerForm.phone,
            email: customerForm.email || null,
          },
          address: {
            street_1: addressForm.street_1,
            street_2: addressForm.street_2 || null,
            city: addressForm.city,
            state: addressForm.state,
            zip_code: addressForm.zip_code,
            gate_code: addressForm.gate_code || null,
            notes: addressForm.notes || null,
          },
          appointment: {
            lead_source_key: appointmentForm.lead_source_key || null,
            lead_source_detail: appointmentForm.lead_source_detail || null,
            internal_notes: appointmentForm.internal_notes || null,
          },
        }),
      })
      const result = await response.json()
      if (!response.ok) {
        throw new Error(result.error || 'Failed to update customer')
      }
      setEditingCustomer(false)
      await loadInvoice()
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : 'Failed to update customer',
      )
    } finally {
      setCustomerSaving(false)
    }
  }

  const runAppointmentAction = async (updates: {
    status?: string
    payment_status?: string
    label: string
    on_my_way_at?: string | null
  }) => {
    const appointment = unwrapRelation(invoice?.ops_appointments)
    if (!appointment?.id) return
    setActionLoading(updates.label)
    setError(null)
    try {
      const response = await fetch(
        `/api/admin/ops/appointments/${appointment.id}`,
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
        throw new Error(result.error || 'Failed to update job')
      }
      const sms = result.lifecycle_notifications?.find(
        (n) => n.channel === 'sms',
      )
      if (sms && typeof sms.body === 'string') {
        const actuallySent = sms.actually_sent !== false
        const next: OnMyWaySmsInfo = { body: sms.body, actuallySent }
        setOnMyWaySmsInfo(next)
        sessionStorage.setItem(
          `ops_omw_sms_${appointment.id}`,
          JSON.stringify(next),
        )
      }
      if (updates.status === 'on_my_way') {
        const t = Date.now()
        setDriveStartedAtMs(t)
        sessionStorage.setItem(`ops_onmyway_${appointment.id}`, String(t))
      } else if (updates.status === 'booked') {
        setDriveStartedAtMs(null)
        sessionStorage.removeItem(`ops_onmyway_${appointment.id}`)
      }
      await loadInvoice()
      router.refresh()
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : 'Failed to update job',
      )
    } finally {
      setActionLoading(null)
    }
  }

  const handleDeleteJob = async () => {
    const confirmed = window.confirm(
      'Delete this job? The appointment and invoice will both be permanently removed.',
    )
    if (!confirmed) return

    const apptId = unwrapRelation(invoice?.ops_appointments)?.id
    if (!apptId) {
      setError('No appointment linked to this invoice.')
      return
    }

    setActionLoading('Delete Job')
    setError(null)
    try {
      const response = await fetch(`/api/admin/ops/appointments/${apptId}`, {
        method: 'DELETE',
      })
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

  const handleSend = async (channel: SendChannel, type?: 'receipt') => {
    setSendLoading(channel)
    setSendFeedback(null)
    try {
      const response = await fetch(
        `/api/admin/ops/invoices/${invoiceId}/send`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ channel, type }),
        },
      )
      const result = (await response.json()) as {
        error?: string
        sms?: { sid?: string; to?: string }
        email_delivery?: { to?: string; id?: string }
      }
      if (!response.ok) {
        setSendFeedback({
          channel,
          ok: false,
          message: result.error || 'Failed to send',
        })
      } else {
        const mailedTo =
          type === 'receipt'
            ? (result.email_delivery?.to ?? '').trim() || undefined
            : undefined
        setSendFeedback({
          channel,
          ok: true,
          message:
            type === 'receipt'
              ? mailedTo
                ? `Receipt emailed to ${mailedTo}.`
                : 'Receipt emailed.'
              : channel === 'sms'
                ? 'Text sent!'
                : 'Email sent!',
        })
        const hideAfterMs = type === 'receipt' ? 8000 : 4000
        setTimeout(() => setSendFeedback(null), hideAfterMs)
        // Auto-advance status to sent
        if (status === 'pending' && type !== 'receipt') {
          setStatus('sent')
          await fetch(`/api/admin/ops/invoices/${invoiceId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'sent' }),
          })
        }
        if (channel === 'sms') await loadInvoice({ silent: true })
      }
    } catch {
      setSendFeedback({ channel, ok: false, message: 'Failed to send' })
    } finally {
      setSendLoading(null)
    }
  }

  const handleMarkPaid = async (method: string) => {
    setStatus('paid')
    setPaymentMethod(method)
    try {
      await fetch(`/api/admin/ops/invoices/${invoiceId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'paid', payment_method: method }),
      })
    } catch {
      // best-effort — state is already updated optimistically
    }
  }

  const handlePhotoUpload = async (file: File) => {
    const apptId = unwrapRelation(invoice?.ops_appointments)?.id
    if (!apptId) return
    setPhotoUploading(true)
    setPhotoError(null)
    try {
      const fd = new FormData()
      fd.append('image', file)
      fd.append('label', 'general')
      fd.append('watermark', String(photoWatermark))
      const res = await fetch(`/api/admin/ops/appointments/${apptId}/photos`, {
        method: 'POST',
        body: fd,
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Upload failed')
      setPhotos((prev) => [...prev, data.photo])
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Upload failed')
    } finally {
      setPhotoUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handlePhotoDelete = async (photoId: string) => {
    const apptId = unwrapRelation(invoice?.ops_appointments)?.id
    if (!apptId) return
    try {
      const res = await fetch(
        `/api/admin/ops/appointments/${apptId}/photos?photoId=${photoId}`,
        { method: 'DELETE' },
      )
      if (!res.ok) throw new Error('Delete failed')
      setPhotos((prev) => prev.filter((p) => p.id !== photoId))
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Delete failed')
    }
  }

  const handleSaveSignature = async (
    signatureData: string,
    customerName: string,
  ) => {
    try {
      const res = await fetch(
        `/api/admin/ops/invoices/${invoiceId}/signature`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ signatureData, customerName }),
        },
      )

      if (!res.ok) throw new Error('Failed to save signature')

      const data = await res.json()

      // Update local invoice state
      setInvoice((prev) =>
        prev
          ? {
              ...prev,
              signature_url: data.signatureUrl,
              signature_captured_at: new Date().toISOString(),
              signature_customer_name: customerName,
            }
          : null,
      )

      alert('Signature saved successfully!')
    } catch (err) {
      console.error('Signature save error:', err)
      throw err
    }
  }

  // Hand the amount to Square for Tap to Pay or manual card entry, then
  // return through the existing payment confirmation route.
  const chargeWithSquare = async () => {
    const apptId = unwrapRelation(invoice?.ops_appointments)?.id
    if (!apptId) {
      setPaymentLinkFeedback({
        type: 'square',
        ok: false,
        message: 'No appointment linked to this invoice.',
      })
      return
    }
    setStartingTap(true)
    setPaymentLinkFeedback(null)
    try {
      const response = await fetch(
        `/api/tech/appointments/${apptId}/square-pos-url`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // Come back to whatever page we started on (admin invoice or tech job).
          body: JSON.stringify({ returnTo: window.location.pathname }),
        },
      )
      const result = (await response.json()) as { error?: string; url?: string }
      if (!response.ok || !result.url) {
        throw new Error(result.error || 'Could not start Square payment')
      }
      window.location.href = result.url
    } catch (err) {
      setPaymentLinkFeedback({
        type: 'square',
        ok: false,
        message: err instanceof Error ? err.message : 'Could not start payment',
      })
      setStartingTap(false)
    }
  }

  // When Square Point of Sale switches back after a tap-to-pay charge, surface
  // the result and refresh so the paid status reflects, then clear the param.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const payment = params.get('payment')
    if (!payment) return
    if (payment === 'success' || payment === 'received') {
      setPaymentLinkFeedback({
        type: 'square',
        ok: true,
        message:
          payment === 'success'
            ? 'Card payment received — invoice marked paid.'
            : 'Card payment received. Refresh in a moment to confirm.',
      })
      router.refresh()
    } else if (payment === 'verification_pending') {
      setPaymentLinkFeedback({
        type: 'square',
        ok: false,
        message: 'Payment verification is pending. Check the Square receipt before taking another payment.',
      })
      router.refresh()
    } else if (payment === 'canceled') {
      setPaymentLinkFeedback({
        type: 'square',
        ok: false,
        message: 'Payment was canceled in Square.',
      })
    } else if (payment === 'error') {
      setPaymentLinkFeedback({
        type: 'square',
        ok: false,
        message: 'Square could not complete the payment. Please try again.',
      })
    }
    params.delete('payment')
    const clean =
      window.location.pathname + (params.toString() ? `?${params}` : '')
    window.history.replaceState(null, '', clean)
  }, [isTechMode, router])

  const handleSendPaymentLink = async (
    type: 'quickbooks' | 'square' | 'venmo',
    phone?: string,
  ) => {
    setPaymentLinkLoading(type)
    setPaymentLinkFeedback(null)
    try {
      const response = await fetch(
        `/api/admin/ops/invoices/${invoiceId}/send`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            channel: 'sms',
            type:
              type === 'quickbooks'
                ? 'payment_link'
                : type === 'square'
                  ? 'square_payment_link'
                  : 'venmo_payment_link',
            send_to_phone: phone?.trim() || undefined,
          }),
        },
      )
      const result = await response.json()
      if (!response.ok) {
        const message = result.error || 'Failed to send payment link'
        setPaymentLinkFeedback({
          type,
          ok: false,
          message,
        })
        if (type === 'quickbooks') setError(message)
      } else {
        setPaymentLinkFeedback({
          type,
          ok: true,
          message:
            type === 'quickbooks'
              ? invoice?.quickbooks_invoice_id
                ? `QuickBooks payment link sent to ${result.sms?.to || 'customer'}${result.sms?.sid ? ` (${result.sms.sid})` : ''}.`
                : `QuickBooks invoice synced and payment link sent to ${result.sms?.to || 'customer'}${result.sms?.sid ? ` (${result.sms.sid})` : ''}.`
              : type === 'square'
                ? `Square payment link sent to ${result.sms?.to || 'customer'}${result.sms?.sid ? ` (${result.sms.sid})` : ''}.`
                : `Venmo payment link sent to ${result.sms?.to || 'customer'}${result.sms?.sid ? ` (${result.sms.sid})` : ''}.`,
        })
        if (type === 'quickbooks') setError(null)
        setTimeout(() => setPaymentLinkFeedback(null), 8000)
        await loadInvoice({ silent: true })
      }
    } catch (sendError) {
      const message =
        sendError instanceof Error
          ? sendError.message
          : 'Failed to send payment link'
      setPaymentLinkFeedback({
        type,
        ok: false,
        message,
      })
      if (type === 'quickbooks') setError(message)
    } finally {
      setPaymentLinkLoading(null)
    }
  }

  const handleSquareEmail = async (review?: SquareEmailPreview['review']) => {
    setSquareEmailBusy(true)
    setSquareEmailFeedback(null)
    try {
      const response = await fetch(`/api/admin/ops/invoices/${invoiceId}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: 'email',
          type: 'square_payment_link',
          preview: !review,
          review,
        }),
      })
      const result = (await response.json()) as {
        error?: string
        email_preview?: SquareEmailPreview
        email_delivery?: { to: string; id: string }
      }
      if (!response.ok) {
        if (response.status === 409) setSquareEmailPreview(null)
        throw new Error(
          result.error || 'Could not prepare the Square payment email.',
        )
      }
      if (!review && result.email_preview) {
        setSquareEmailPreview(result.email_preview)
      } else if (review && result.email_delivery?.id) {
        setSquareEmailPreview(null)
        setSquareEmailFeedback({
          ok: true,
          message: `Square link emailed to ${result.email_delivery.to} (${result.email_delivery.id}).`,
        })
      } else {
        throw new Error('The email service did not confirm the request.')
      }
    } catch (error) {
      setSquareEmailFeedback({
        ok: false,
        message:
          error instanceof Error ? error.message : 'Square payment email failed.',
      })
    } finally {
      setSquareEmailBusy(false)
    }
  }

  const updateFieldNote = (draft: string) => {
    setFieldNoteFeedback(null)
    setFieldNotes((current) =>
      current?.invoiceId === invoiceId ? { ...current, draft } : current,
    )
  }

  const persistFieldNotes = async () => {
    if (!currentFieldNotes || !fieldNotesDirty) return
    setFieldNotesSaving(true)
    setFieldNoteFeedback(null)
    try {
      const response = await fetch(`/api/admin/ops/invoices/${invoiceId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fieldNote: {
            note: originalFieldNotes,
            expectedUpdatedAt: currentFieldNotes.saved?.updated_at ?? null,
          },
        }),
      })
      const result = (await response.json()) as {
        error?: string
        fieldNote?: SavedJobFieldNote
      }
      if (!response.ok || !result.fieldNote) {
        throw new Error(result.error || 'Could not save the job field note')
      }
      const saved = result.fieldNote
      setFieldNotes((current) =>
        current?.invoiceId === invoiceId ? { ...current, saved } : current,
      )
      setFieldNoteFeedback({ message: 'Job field note saved.' })
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Could not save the job field note'
      setFieldNoteFeedback({ message, error: true })
      throw error
    } finally {
      setFieldNotesSaving(false)
    }
  }

  const handleGenerateDescription = async () => {
    if (fieldNotesBusy || aiDescLoading || publishLoading || publishSuccess) return
    const addr = unwrapRelation(
      unwrapRelation(invoice?.ops_appointments)?.ops_service_addresses,
    )
    const city = addr?.city?.trim()
    const evidence = invoiceJobEvidence(
      invoice?.ops_invoice_line_items ?? [],
      serviceCatalog,
    )
    if (!city || (!evidence.rooms && !originalFieldNotes.trim())) {
      setError('Use a saved service address and invoice items or original field notes to generate a description. You can also write the public description yourself.')
      return
    }

    setError(null)
    setAiDescLoading(true)
    try {
      const res = await fetch('/api/generate-description', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceType: evidence.serviceType,
          city,
          neighborhood: '',
          rooms: evidence.rooms,
          notes: originalFieldNotes,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to generate')
      setAiDescription(data.description || '')
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to generate description',
      )
    } finally {
      setAiDescLoading(false)
    }
  }

  const resolveDriveMinutesForStats = (): number | null => {
    const ap = unwrapRelation(invoice?.ops_appointments)
    if (!ap?.id) return null
    const saved = sessionStorage.getItem(`ops_drive_saved_min_${ap.id}`)
    if (saved != null && Number.isFinite(Number(saved))) {
      return Math.max(0, Math.round(Number(saved)))
    }
    if (ap.status === 'on_my_way' && driveStartedAtMs != null) {
      return Math.max(0, Math.round((Date.now() - driveStartedAtMs) / 60000))
    }
    return null
  }

  const handleFinishAndCloseJob = async (
    skipCustomerCommunications = false,
    pinPending = false,
  ) => {
    if (closeJobBusy) return
    setStatsRecordLoading(true)
    setStatsRecordMessage(null)
    setError(null)
    try {
      await persistFieldNotes()
      const driveMinutes = resolveDriveMinutesForStats()
      const response = await fetch(
        `/api/admin/ops/invoices/${invoiceId}/record-stats`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(driveMinutes != null ? { drive_minutes: driveMinutes } : {}),
            mark_completed: true,
            ...(skipCustomerCommunications
              ? { skip_customer_communications: true }
              : {}),
          }),
        },
      )
      const result = (await response.json()) as {
        error?: string
        ok?: boolean
        already_recorded?: boolean
        message?: string
      }
      if (!response.ok) {
        throw new Error(result.error || 'Failed to close out job')
      }
      if (result.already_recorded) {
        setStatsRecordMessage(
          result.message ||
            'This job was already closed out in stats (no duplicate revenue). QuickBooks sync was retried if applicable.',
        )
      } else {
        setStatsRecordMessage(
          skipCustomerCommunications
            ? 'Job closed quietly: revenue, stats, and QuickBooks updated. Customer follow-ups and review request were skipped.'
            : 'Job closed: revenue, stats, and QuickBooks updated. You can still combine photos below if you want a post later.',
        )
      }
      if (pinPending) {
        setStatsRecordMessage((message) =>
          `${message ?? 'Job closed.'} The map pin is waiting for a verified location.`,
        )
      }
      await loadInvoice({ silent: true })
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to close out job')
    } finally {
      setStatsRecordLoading(false)
    }
  }

  const startCloseJob = (quiet: boolean) => {
    if (closeJobBusy || closeLocationChoice) return
    const job = unwrapRelation(invoice?.ops_appointments)
    const property = unwrapRelation(job?.ops_service_addresses)
    const customer = unwrapRelation(job?.ops_customers)

    if (
      job?.kind === 'service' &&
      job.visit_type !== 'commercial_measurement' &&
      !customer?.is_internal &&
      property &&
      !dispatchLocation(property, gpsCoords?.lat, gpsCoords?.lng)
    ) {
      setCloseLocationChoice(quiet ? 'quiet' : 'normal')
      return
    }

    void handleFinishAndCloseJob(quiet)
  }

  const dismissCloseLocation = () => {
    closeGpsRequest.current?.abort()
    closeGpsRequest.current = null
    setCloseGpsPending(false)
    setCloseLocationError(null)
    setCloseLocationChoice(null)
  }

  const closeWithoutLocation = () => {
    if (!closeLocationChoice || closeJobBusy) return
    dismissCloseLocation()
    void handleFinishAndCloseJob(closeLocationChoice === 'quiet', true)
  }

  const handleCaptureCloseLocation = async () => {
    const appointmentId = unwrapRelation(invoice?.ops_appointments)?.id
    if (
      !appointmentId ||
      !closeLocationChoice ||
      closeGpsRequest.current ||
      closeJobBusy
    ) {
      return
    }

    const request = new AbortController()
    closeGpsRequest.current = request
    setCloseGpsPending(true)
    setCloseLocationError(null)
    try {
      const coords = await getCurrentLocation()
      if (request.signal.aborted) return
      if (!coords || !dispatchLocation(null, coords.lat, coords.lng)) {
        setCloseLocationError(
          'Location is unavailable. Try again or choose Close anyway.',
        )
        return
      }
      await saveAppointmentGps(appointmentId, coords, request.signal)
      if (request.signal.aborted) return
      setGpsCoords(coords)
      dismissCloseLocation()
      await handleFinishAndCloseJob(closeLocationChoice === 'quiet')
    } catch {
      if (!request.signal.aborted) {
        setCloseLocationError(
          'Could not save your location. Try again or choose Close anyway.',
        )
      }
    } finally {
      if (closeGpsRequest.current === request) {
        closeGpsRequest.current = null
        setCloseGpsPending(false)
      }
    }
  }

  const handleFinishAndPublish = async () => {
    if (closeJobBusy || closeLocationChoice || aiDescLoading || publishSuccess) {
      setError('Finish recording or generating the description before publishing.')
      return
    }
    if (!combinedImageDataUrl) {
      setError('Please combine before/after photos first.')
      return
    }
    if (!aiDescription.trim()) {
      setError('Please generate or write an AI description first.')
      return
    }

    setPublishLoading(true)
    setPublishMessage(null)
    setError(null)
    try {
      await persistFieldNotes()
      const res = await fetch(combinedImageDataUrl)
      const blob = await res.blob()
      const imageFile = new File([blob], 'combined.jpg', {
        type: 'image/jpeg',
      })

      const fd = new FormData()
      fd.append('image', imageFile)
      fd.append('description', aiDescription)
      fd.append('rawVoiceInput', originalFieldNotes)

      const response = await fetch(
        `/api/admin/ops/invoices/${invoiceId}/publish`,
        { method: 'POST', body: fd },
      )
      const result = await response.json()
      if (!response.ok) {
        throw new Error(result.error || 'Failed to publish')
      }

      setPublishSuccess(true)
      const googleOk = Boolean(result.channels?.googleBusiness?.ok)
      const zapierOk = Boolean(result.channels?.zapier?.ok)
      const zapierSkipped = Boolean(result.channels?.zapier?.skipped)
      const googleError = result.channels?.googleBusiness?.error
      const zapierError = result.channels?.zapier?.error

      if (googleOk && (zapierOk || zapierSkipped)) {
        setPublishMessage(
          zapierSkipped
            ? 'The job page is live and Google Business posted it. Zapier is not configured, so Facebook/LinkedIn/Instagram were skipped.'
            : 'The job page is live. Google Business and Zapier both accepted the post.',
        )
      } else if (googleOk) {
        setPublishMessage(
          `The job page is live and Google Business posted it, but Zapier needs attention: ${zapierError || 'unknown Zapier error'}`,
        )
      } else if (zapierOk) {
        setPublishMessage(
          `The job page is live and Zapier accepted the post, but Google Business needs attention: ${googleError || 'unknown Google Business error'}`,
        )
      } else {
        setPublishMessage(
          `The job page is live, but Google Business and Zapier both need attention. Google: ${googleError || 'unknown error'}. Zapier: ${zapierError || 'unknown error'}.`,
        )
      }
      router.refresh()
    } catch (publishError) {
      setError(
        publishError instanceof Error
          ? publishError.message
          : 'Failed to publish job',
      )
    } finally {
      setPublishLoading(false)
    }
  }

  if (loading) {
    return (
      <div className="text-muted-foreground flex items-center gap-3">
        <Loader2 className="h-5 w-5 animate-spin" />
        Loading invoice...
      </div>
    )
  }

  if (!invoice) {
    return (
      <Card className="mx-auto max-w-md space-y-4 p-5 text-center">
        <p className="text-sm font-medium">
          {error || 'This invoice could not be found.'}
        </p>
        <Button type="button" onClick={() => void loadInvoice()}>
          Try again
        </Button>
      </Card>
    )
  }

  const appointment = unwrapRelation(invoice.ops_appointments)
  const technician = unwrapRelation(appointment?.assigned_staff)
  const customer = unwrapRelation(appointment?.ops_customers)
  const address = unwrapRelation(appointment?.ops_service_addresses)
  const subtotalCalc = lineItems.reduce(
    (sum, item) =>
      sum + serviceLineTotal(item, item.quantity, Number(item.unit_price || 0)),
    0,
  )
  const discountAmount = Math.max(0, Number(discount || 0))
  const percentageDiscountAmount = Math.max(
    0,
    Number(invoice.percentage_discount_amount || 0),
  )
  const total = Math.max(
    0,
    subtotalCalc - discountAmount - percentageDiscountAmount,
  )
  const restoration = invoice.restoration_billing
  const restorationDiscountDirty =
    Boolean(restoration?.can_edit_discount) && Number(discount || 0) !== restoration?.discount_amount
  const billableTotal = restoration ? Number(invoice.total) : total > 0.005 ? total : Number(invoice.total || 0)
  const squareAmount = formatSquareAmount(restoration ? restoration.balance_cents / 100 : billableTotal)
  const canUseInvoicePaymentLinks = !restoration || (
    restoration.balance_cents > 0 && restoration.paid_cents === 0
  )
  const lastSquareText = lastPaymentText(paymentTexts, 'square_payment_link')
  const lastVenmoText = lastPaymentText(paymentTexts, 'venmo_payment_link')
  const receiptEmail = customer?.email?.trim() ?? ''
  const canEmailSquareLink =
    status !== 'void' && invoice.payment_status === 'unpaid' && canUseInvoicePaymentLinks
  const publishNeedsAttention = /needs? attention/i.test(publishMessage ?? '')
  const selectedLeadSource = leadSourceOptions.find(
    (option) => option.key === appointmentForm.lead_source_key,
  )
  const currentPaymentPhones =
    paymentLinkPhones.invoiceId === invoiceId ? paymentLinkPhones : null
  const squareLinkPhone = currentPaymentPhones?.square ?? customer?.phone ?? ''
  const venmoLinkPhone = currentPaymentPhones?.venmo ?? customer?.phone ?? ''
  const paymentLinkPhoneField = (provider: 'square' | 'venmo', phone: string) => {
    const id = `${provider}-payment-link-phone`
    const name = provider === 'square' ? 'Square' : 'Venmo'
    return (
      <div className="min-w-0">
        <Label htmlFor={id} className="text-xs font-semibold">
          Text {name} link to
        </Label>
        <Input
          id={id}
          type="tel"
          inputMode="tel"
          placeholder="(719) 555-0123"
          value={phone}
          onChange={(e) => {
            const value = e.target.value
            setPaymentLinkPhones((current) => ({
              ...(current.invoiceId === invoiceId ? current : { invoiceId }),
              [provider]: value,
            }))
          }}
          className="mt-1 min-h-11 border-neutral-500/60 px-2"
        />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {error ? (
        <Card className="border-destructive/30 bg-destructive/10 text-destructive p-4 text-sm">
          {error}
        </Card>
      ) : null}

      {/* ── Customer header card ───────────────────────────── */}
      <Card className="border-border/60 bg-card/80 p-6 shadow-sm backdrop-blur">
        {/* Top action row */}
        {!isTechMode ? (
          <div className="mb-4 flex items-center justify-end gap-2">
            {!editingCustomer ? (
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={enterCustomerEdit}
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit
              </Button>
            ) : null}
            {appointment?.id ? (
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                disabled={Boolean(actionLoading)}
                onClick={() =>
                  router.push(
                    `/admin/operations/appointments/${appointment.id}`,
                  )
                }
              >
                <CalendarClock className="h-3.5 w-3.5" />
                Reschedule
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="destructive"
              disabled={Boolean(actionLoading)}
              onClick={() => void handleDeleteJob()}
            >
              {actionLoading === 'Delete Job' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : null}
              Delete Job
            </Button>
          </div>
        ) : null}

        {editingCustomer ? (
          /* ── Edit mode ─────────────────────────────────────── */
          <div className="space-y-4">
            <p className="text-muted-foreground text-xs font-medium tracking-[0.2em] uppercase">
              Edit Customer &amp; Address
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="edit-first-name" className="text-xs">
                  First Name
                </Label>
                <Input
                  id="edit-first-name"
                  value={customerForm.first_name}
                  onChange={(e) =>
                    setCustomerForm((f) => ({
                      ...f,
                      first_name: e.target.value,
                    }))
                  }
                  className="h-9"
                />
              </div>
              <div>
                <Label htmlFor="edit-last-name" className="text-xs">
                  Last Name
                </Label>
                <Input
                  id="edit-last-name"
                  value={customerForm.last_name}
                  onChange={(e) =>
                    setCustomerForm((f) => ({
                      ...f,
                      last_name: e.target.value,
                    }))
                  }
                  className="h-9"
                />
              </div>
            </div>
            <div>
              <Label htmlFor="edit-business" className="text-xs">
                Business Name
              </Label>
              <Input
                id="edit-business"
                value={customerForm.business_name}
                onChange={(e) =>
                  setCustomerForm((f) => ({
                    ...f,
                    business_name: e.target.value,
                  }))
                }
                className="h-9"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="edit-phone" className="text-xs">
                  Phone
                </Label>
                <Input
                  id="edit-phone"
                  value={customerForm.phone}
                  onChange={(e) =>
                    setCustomerForm((f) => ({ ...f, phone: e.target.value }))
                  }
                  className="h-9"
                />
              </div>
              <div>
                <Label htmlFor="edit-email" className="text-xs">
                  Email
                </Label>
                <Input
                  id="edit-email"
                  value={customerForm.email}
                  onChange={(e) =>
                    setCustomerForm((f) => ({ ...f, email: e.target.value }))
                  }
                  className="h-9"
                />
              </div>
            </div>

            <div>
              <Label htmlFor="edit-lead-source" className="text-xs">
                Lead Source
              </Label>
              <select
                id="edit-lead-source"
                value={appointmentForm.lead_source_key}
                onChange={(e) =>
                  setAppointmentForm((f) => ({
                    ...f,
                    lead_source_key: e.target.value,
                    lead_source_detail: '',
                  }))
                }
                className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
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
              <div>
                <Label htmlFor="edit-lead-source-detail" className="text-xs">
                  {selectedLeadSource.detail_label || 'Lead Source Detail'} *
                </Label>
                <Input
                  id="edit-lead-source-detail"
                  value={appointmentForm.lead_source_detail}
                  onChange={(e) =>
                    setAppointmentForm((f) => ({
                      ...f,
                      lead_source_detail: e.target.value,
                    }))
                  }
                  className="h-9"
                />
              </div>
            ) : null}

            <div>
              <Label htmlFor="edit-internal-notes" className="text-xs">
                Job Notes
              </Label>
              <Textarea
                id="edit-internal-notes"
                value={appointmentForm.internal_notes}
                onChange={(e) =>
                  setAppointmentForm((f) => ({
                    ...f,
                    internal_notes: e.target.value,
                  }))
                }
                className="min-h-[80px] text-sm"
                placeholder="Internal notes about this job (not visible to customer)"
              />
            </div>

            <div className="border-border/60 border-t pt-4">
              <p className="text-muted-foreground mb-3 text-xs font-medium tracking-[0.2em] uppercase">
                Service Address
              </p>
              <div>
                <Label htmlFor="edit-street1" className="text-xs">
                  Street
                </Label>
                <Input
                  id="edit-street1"
                  value={addressForm.street_1}
                  onChange={(e) =>
                    setAddressForm((f) => ({ ...f, street_1: e.target.value }))
                  }
                  className="h-9"
                />
              </div>
              <div className="mt-2">
                <Label htmlFor="edit-street2" className="text-xs">
                  Street 2
                </Label>
                <Input
                  id="edit-street2"
                  value={addressForm.street_2}
                  onChange={(e) =>
                    setAddressForm((f) => ({ ...f, street_2: e.target.value }))
                  }
                  className="h-9"
                  placeholder="Apt, Suite, etc."
                />
              </div>
              <CityQuickPick
                className="mt-2"
                value={addressForm.city}
                onPick={(picked) =>
                  setAddressForm((f) => ({
                    ...f,
                    city: picked.city,
                    state: picked.state,
                    zip_code: nextZipForCityPick(f.zip_code, picked),
                  }))
                }
                zipValue={addressForm.zip_code}
                onPickZip={(zip) =>
                  setAddressForm((f) => ({ ...f, zip_code: zip }))
                }
              />
              <div className="mt-2 grid grid-cols-3 gap-2">
                <div>
                  <Label htmlFor="edit-city" className="text-xs">
                    City
                  </Label>
                  <Input
                    id="edit-city"
                    value={addressForm.city}
                    onChange={(e) =>
                      setAddressForm((f) => ({ ...f, city: e.target.value }))
                    }
                    className="h-9"
                    placeholder="Or type another"
                  />
                </div>
                <div>
                  <Label htmlFor="edit-state" className="text-xs">
                    State
                  </Label>
                  <Input
                    id="edit-state"
                    value={addressForm.state}
                    onChange={(e) =>
                      setAddressForm((f) => ({ ...f, state: e.target.value }))
                    }
                    className="h-9"
                  />
                </div>
                <div>
                  <Label htmlFor="edit-zip" className="text-xs">
                    Zip
                  </Label>
                  <Input
                    id="edit-zip"
                    value={addressForm.zip_code}
                    onChange={(e) =>
                      setAddressForm((f) => ({
                        ...f,
                        zip_code: e.target.value,
                      }))
                    }
                    className="h-9"
                  />
                </div>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="edit-gate" className="text-xs">
                    Gate Code
                  </Label>
                  <Input
                    id="edit-gate"
                    value={addressForm.gate_code}
                    onChange={(e) =>
                      setAddressForm((f) => ({
                        ...f,
                        gate_code: e.target.value,
                      }))
                    }
                    className="h-9"
                    placeholder="Optional"
                  />
                </div>
                <div>
                  <Label htmlFor="edit-addr-notes" className="text-xs">
                    Access Notes
                  </Label>
                  <Input
                    id="edit-addr-notes"
                    value={addressForm.notes}
                    onChange={(e) =>
                      setAddressForm((f) => ({ ...f, notes: e.target.value }))
                    }
                    className="h-9"
                    placeholder="Optional"
                  />
                </div>
              </div>
            </div>

            <div className="flex gap-2 pt-1">
              <Button
                className="flex-1 gap-2"
                disabled={customerSaving}
                onClick={() => void handleSaveCustomer()}
              >
                {customerSaving ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : null}
                {customerSaving ? 'Saving…' : 'Save Changes'}
              </Button>
              <Button
                variant="ghost"
                onClick={() => setEditingCustomer(false)}
                disabled={customerSaving}
              >
                Cancel
              </Button>
              {paymentLinkFeedback?.type === 'quickbooks' ? (
                <p
                  className={`mt-2 text-sm ${paymentLinkFeedback.ok ? 'text-green-700' : 'text-red-600'}`}
                >
                  {paymentLinkFeedback.message}
                </p>
              ) : null}
            </div>
          </div>
        ) : (
          /* ── View mode (existing display) ──────────────────── */
          <>
            {/* Name + total */}
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-muted-foreground text-xs font-medium tracking-[0.2em] uppercase">
                  Invoice
                </p>
                <h2 className="mt-1 text-3xl font-bold">
                  {customer?.business_name || customer?.full_name || 'Customer'}
                </h2>
                <p className="text-muted-foreground mt-1 text-sm">
                  {appointment?.appointment_date} ·{' '}
                  {appointment?.start_time.slice(0, 5)} –{' '}
                  {appointment?.end_time.slice(0, 5)}
                </p>
              </div>
              <p className="text-3xl font-bold tabular-nums">
                ${billableTotal.toFixed(2)}
              </p>
            </div>
            <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-sm text-emerald-950">
              <UserRoundCheck className="h-4 w-4 shrink-0 text-emerald-700" />
              <span className="font-medium">
                {appointment?.status === 'completed'
                  ? 'Completed by:'
                  : 'Technician:'}
              </span>
              <span className="font-semibold">
                {technician?.display_name || 'Unassigned'}
              </span>
            </div>

            {/* On My Way button */}
            {appointment?.id && appointment.status !== 'completed' ? (
              <div className="border-border/60 bg-muted/30 mt-5 rounded-xl border p-4">
                <Button
                  variant="outline"
                  className={`h-14 w-full text-base font-semibold ${
                    appointment.status === 'on_my_way'
                      ? 'border-green-600 bg-green-600 text-white hover:bg-green-700'
                      : ''
                  }`}
                  disabled={Boolean(actionLoading)}
                  onClick={() =>
                    void runAppointmentAction({
                      label:
                        appointment.status === 'on_my_way'
                          ? 'Back to Scheduled'
                          : 'On My Way',
                      status:
                        appointment.status === 'on_my_way'
                          ? 'booked'
                          : 'on_my_way',
                      ...(appointment.status === 'on_my_way'
                        ? { on_my_way_at: null }
                        : {}),
                    })
                  }
                >
                  {actionLoading === 'On My Way' ||
                  actionLoading === 'Back to Scheduled' ? (
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                  ) : null}
                  {appointment.status === 'on_my_way'
                    ? 'Back to Scheduled'
                    : 'On My Way'}
                </Button>
                {appointment.status === 'on_my_way' &&
                driveStartedAtMs != null ? (
                  <p className="mt-3 text-center font-mono text-sm font-semibold text-green-700">
                    Drive time {formatDriveElapsed(driveElapsedMs)}
                  </p>
                ) : null}
                <div className="border-border/60 bg-background/70 mt-3 min-h-[4rem] rounded-lg border p-3">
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
                      After you tap On My Way, the exact message text appears
                      here so you can confirm what customers receive.
                    </p>
                  )}
                </div>
              </div>
            ) : null}

            {/* Text message history with this customer */}
            {customerMessages.length > 0 ? (
              <div className="border-border/60 bg-muted/20 mt-5 rounded-xl border p-4">
                <p className="text-muted-foreground mb-3 flex items-center gap-2 text-xs font-medium uppercase">
                  <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                  Text messages ({customerMessages.length})
                </p>
                <CustomerTextHistory messages={customerMessages} />
              </div>
            ) : null}

            {/* Contact info */}
            <div className="mt-5 space-y-2 text-sm">
              <CustomerContact phone={customer?.phone} />
              {customer?.email ? (
                <div className="text-muted-foreground flex items-center gap-2">
                  <Mail className="h-4 w-4 shrink-0" />
                  <span>{customer.email}</span>
                </div>
              ) : null}
              {address ? (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center gap-2">
                    <MapPin className="text-muted-foreground h-4 w-4 shrink-0" />
                    <span className="text-muted-foreground flex-1">
                      {address.street_1}
                      {address.street_2 ? `, ${address.street_2}` : ''},{' '}
                      {address.city}, {address.state} {address.zip_code}
                    </span>
                  </div>
                  {address.gate_code ? (
                    <p className="text-muted-foreground ml-6 text-xs">
                      Gate: {address.gate_code}
                    </p>
                  ) : null}
                  {address.notes ? (
                    <p className="text-muted-foreground ml-6 text-xs">
                      Notes: {address.notes}
                    </p>
                  ) : null}
                  {appointment?.internal_notes ? (
                    <div className="mt-3 ml-6 rounded-md border border-amber-200 bg-amber-50/50 p-3">
                      <p className="mb-1 text-xs font-medium text-amber-900">
                        Job Notes:
                      </p>
                      <p className="text-sm whitespace-pre-wrap text-amber-900">
                        {appointment.internal_notes}
                      </p>
                    </div>
                  ) : null}
                  <DirectionsButtons address={address} />
                </div>
              ) : null}
              {appointment?.lead_source ? (
                <p className="text-muted-foreground">
                  Source: {appointment.lead_source}
                </p>
              ) : null}
            </div>
          </>
        )}

        {!isTechMode && showVehicleHistory && <InvoiceVehicleHistory invoiceId={invoiceId} />}

        {/* Divider + receipt delivery actions */}
        <div className="border-border/60 mt-6 border-t pt-5">
          <p className="text-muted-foreground mb-3 text-xs font-semibold tracking-widest uppercase">
            Receipt
          </p>
          <div className="space-y-2">
            <p className="text-muted-foreground text-xs">
              {status !== 'paid'
                ? 'Mark the invoice paid first, then email the itemized receipt.'
                : receiptEmail
                  ? isTechMode
                    ? `Sends to the customer email on file: ${receiptEmail}.`
                    : `Sends to the customer email on file: ${receiptEmail}. Edit Customer to change it, then Save.`
                  : 'Add and save an email address on this customer before sending a receipt.'}
            </p>
            <Button
              variant="outline"
              className="gap-2"
              disabled={
                sendLoading !== null || status !== 'paid' || !receiptEmail
              }
              onClick={() => void handleSend('email', 'receipt')}
            >
              {sendLoading === 'email' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Mail className="h-4 w-4" />
              )}
              Email Itemized Receipt
            </Button>
          </div>
          {sendFeedback ? (
            <p
              className={`mt-2 text-sm ${sendFeedback.ok ? 'text-green-600' : 'text-red-500'}`}
            >
              {sendFeedback.message}
            </p>
          ) : null}
        </div>
      </Card>

      {/* ── Street View panel ───────────────────────────────── */}
      <StreetViewCard address={address} />

      {/* ── Invoice status card ─────────────────────────────── */}
      <Card className="border-border/60 bg-card/80 p-5 shadow-sm backdrop-blur">
        {/* Status badge */}
        <div className="mb-5 flex items-center justify-between">
          <h3 className="text-lg font-semibold">Invoice</h3>
          <span
            className={`rounded-full px-3 py-1 text-sm font-semibold ${
              status === 'paid'
                ? 'bg-green-100 text-green-800'
                : status === 'sent'
                  ? 'bg-blue-100 text-blue-800'
                  : status === 'void'
                    ? 'bg-gray-100 text-gray-500'
                    : 'bg-amber-100 text-amber-800'
            }`}
          >
            {status === 'paid' && paymentMethod
              ? `Paid · ${paymentMethod === 'quickbooks' ? 'QuickBooks' : paymentMethod.charAt(0).toUpperCase() + paymentMethod.slice(1)}`
              : status === 'paid'
                ? 'Paid'
                : status === 'sent'
                  ? 'Sent'
                  : status === 'void'
                    ? 'Void'
                    : 'Pending'}
          </span>
        </div>

        {status !== 'paid' &&
        invoice.payment_status !== 'paid' &&
        status !== 'void' &&
        invoice.invoice_number &&
        canUseInvoicePaymentLinks &&
        Number(invoice.total) > 0 ? (
          <details className="border-border mb-5 space-y-2 rounded-lg border p-3 text-sm">
            <summary className="cursor-pointer font-medium">
              Redeem a gift card
            </summary>
            <p className="text-muted-foreground">
              After the cleaning, open Square Point of Sale. Ring up the saved
              invoice total of ${Number(invoice.total).toFixed(2)} as a custom
              amount and add this note to that line item.
            </p>
            <code className="bg-muted block rounded p-2 select-all">
              {squareGiftCardInvoiceNote(invoice.invoice_number)}
            </code>
            <p className="text-muted-foreground">
              Choose Gift Card and scan the customer’s QR code or enter the card
              number. If a balance is due, collect it in the same Square sale.
              Wait for the paid status before closing out the job.
            </p>
          </details>
        ) : null}

        {/* Mark as Paid */}
        {status !== 'paid' ? (
          <div className="mb-5">
            <p className="text-muted-foreground mb-2 text-xs font-semibold tracking-widest uppercase">
              Mark as Paid
            </p>
            <div className="flex flex-wrap gap-2">
              {['Square', 'Cash', 'Venmo', 'Check'].map((method) => (
                <Button
                  key={method}
                  size="sm"
                  variant="outline"
                  className={
                    method === 'Square'
                      ? 'gap-1.5 border-blue-300 text-blue-700 hover:bg-blue-50'
                      : 'gap-1.5 border-green-300 text-green-700 hover:bg-green-50'
                  }
                  disabled={Boolean(restoration && (saving || restorationDiscountDirty))}
                  onClick={() => void handleMarkPaid(method.toLowerCase())}
                >
                  {method === 'Square' ? (
                    <SquareLogoMark className="h-3.5 w-3.5" />
                  ) : method === 'Venmo' ? (
                    <VenmoLogoMark className="h-3.5 w-3.5 text-[13px]" />
                  ) : null}
                  {method}
                </Button>
              ))}
            </div>

            {squareAmount && (!restoration || restoration.balance_cents > 0) ? (
              <div className="mt-4 rounded-xl border border-black bg-neutral-950 p-3">
                <p className="flex items-center gap-2 text-sm font-semibold text-white">
                  <SquareLogoMark className="h-4 w-4" />
                  Square Pay
                </p>
                <div className="mt-3 rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-neutral-100">
                  {canUseInvoicePaymentLinks ? (
                    <>
                  <div className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                    {paymentLinkPhoneField('square', squareLinkPhone)}
                    <Button
                      type="button"
                      className="h-auto min-h-11 bg-white px-3 whitespace-normal text-black hover:bg-neutral-200"
                      disabled={startingTap || paymentLinkLoading !== null || saving || restorationDiscountDirty}
                      onClick={() =>
                        void handleSendPaymentLink('square', squareLinkPhone)
                      }
                    >
                      {paymentLinkLoading === 'square' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <MessageSquare className="h-4 w-4" />
                      )}
                      {paymentLinkLoading === 'square'
                        ? 'Sending…'
                        : lastSquareText
                          ? 'Text Square Link Again'
                          : 'Text Square Link'}
                    </Button>
                  </div>
                  <PaymentTextLastSent send={lastSquareText} tone="dark" />
                    </>
                  ) : null}
                  {paymentLinkFeedback?.type === 'square' ? (
                    <p
                      role={paymentLinkFeedback.ok ? 'status' : 'alert'}
                      className={`mt-2 text-sm ${paymentLinkFeedback.ok ? 'text-green-300' : 'text-red-300'}`}
                    >
                      {paymentLinkFeedback.message}
                    </p>
                  ) : null}
                </div>
                <Button
                  type="button"
                  className="mt-5 h-auto min-h-14 w-full bg-emerald-700 px-3 py-3 text-base font-semibold whitespace-normal text-white hover:bg-emerald-800"
                  disabled={startingTap || paymentLinkLoading !== null || saving || restorationDiscountDirty}
                  onClick={() => void chargeWithSquare()}
                >
                  {startingTap ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <SquareLogoMark className="h-4 w-4 shrink-0" />
                  )}
                  {startingTap ? 'Opening…' : `Tap Card · $${squareAmount}`}
                </Button>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className={`${SQUARE_SECONDARY_BUTTON_CLASS} border-neutral-600 bg-transparent text-neutral-200 hover:bg-neutral-800 hover:text-white`}
                    disabled={startingTap || paymentLinkLoading !== null || saving || restorationDiscountDirty}
                    onClick={() => void chargeWithSquare()}
                  >
                    <Phone className="h-4 w-4" />
                    <span>Manual Entry</span>
                  </Button>
                  {canEmailSquareLink ? (
                    <Button
                      type="button"
                      className={`${SQUARE_SECONDARY_BUTTON_CLASS} bg-white text-black hover:bg-neutral-200`}
                      disabled={squareEmailBusy || !receiptEmail || saving || restorationDiscountDirty}
                      onClick={() => void handleSquareEmail()}
                    >
                      {squareEmailBusy && !squareEmailPreview ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Mail className="h-4 w-4" />
                      )}
                      Email Link
                    </Button>
                  ) : null}
                </div>
                {canEmailSquareLink ? (
                  <>
                    {!receiptEmail ? (
                      <p className="mt-1 text-xs text-neutral-300">
                        Save a customer email to use this option.
                      </p>
                    ) : null}
                    {squareEmailPreview ? (
                      <section
                        aria-label="Review Square payment email"
                        className="mt-3 space-y-2 rounded-lg bg-white p-3 text-sm text-neutral-950"
                      >
                        <h4 className="font-semibold">Review payment email</h4>
                        <p className="break-words">To {squareEmailPreview.to}</p>
                        <p className="font-medium">{squareEmailPreview.subject}</p>
                        <iframe
                          title="Square payment email preview"
                          srcDoc={squareEmailPreview.html}
                          sandbox=""
                          className="h-80 w-full rounded-md border border-neutral-200"
                        />
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            disabled={squareEmailBusy}
                            onClick={() =>
                              void handleSquareEmail(squareEmailPreview.review)
                            }
                          >
                            {squareEmailBusy ? 'Sending…' : 'Send Email'}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            className="border-neutral-300 bg-white text-neutral-950"
                            disabled={squareEmailBusy}
                            onClick={() => setSquareEmailPreview(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      </section>
                    ) : null}
                    {squareEmailFeedback ? (
                      <p
                        role={squareEmailFeedback.ok ? 'status' : 'alert'}
                        className={`mt-2 break-words text-sm ${squareEmailFeedback.ok ? 'text-green-300' : 'text-red-300'}`}
                      >
                        {squareEmailFeedback.message}
                      </p>
                    ) : null}
                  </>
                ) : null}
              </div>
            ) : null}

            <div className="mt-3 rounded-xl border border-blue-200 bg-blue-50 p-3 text-blue-950">
              <p className="flex items-center gap-2 text-sm font-semibold text-blue-950">
                <VenmoLogoMark className="h-4 w-4 text-[15px] text-[#008CFF]" />
                Venmo Pay
              </p>
              <div className="mt-2 grid items-end gap-2 min-[375px]:grid-cols-[minmax(0,1fr)_auto]">
                {paymentLinkPhoneField('venmo', venmoLinkPhone)}
                <Button
                  type="button"
                  className="min-h-11 bg-blue-600 px-3 text-sm text-white hover:bg-blue-500"
                  disabled={paymentLinkLoading !== null}
                  onClick={() =>
                    void handleSendPaymentLink('venmo', venmoLinkPhone)
                  }
                >
                  {paymentLinkLoading === 'venmo'
                    ? 'Sending…'
                    : lastVenmoText
                      ? 'Text Again'
                      : 'Text Link'}
                </Button>
              </div>
              {lastVenmoText ? (
                <PaymentTextLastSent send={lastVenmoText} tone="light" />
              ) : null}
              {paymentLinkFeedback?.type === 'venmo' ? (
                <p
                  role={paymentLinkFeedback.ok ? 'status' : 'alert'}
                  className={`mt-2 text-sm ${paymentLinkFeedback.ok ? 'text-green-600' : 'text-red-500'}`}
                >
                  {paymentLinkFeedback.message}
                </p>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="mb-5">
            <Button
              size="sm"
              variant="ghost"
              className="text-muted-foreground text-xs"
              onClick={() => {
                setStatus('pending')
                setPaymentMethod(null)
              }}
            >
              Undo payment
            </Button>
          </div>
        )}

        <PaymentTextHistoryList sends={paymentTexts} />
      </Card>

      <Card className="border-border/60 bg-card/80 p-5 shadow-sm backdrop-blur">
        {restoration ? (
          <div className="space-y-3">
            <h3 className="text-lg font-semibold">Line Items</h3>
            <ul className="divide-border divide-y text-sm">
              {invoice.ops_invoice_line_items.map((item) => (
                <li key={item.id} className="flex justify-between gap-4 py-2">
                  <span>{item.description} · {item.quantity}</span>
                  <span className="tabular-nums">${Number(item.line_total).toFixed(2)}</span>
                </li>
              ))}
            </ul>
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span className="tabular-nums">${Number(invoice.subtotal).toFixed(2)}</span>
            </div>
            {restoration.deductible_credit > 0 ? (
              <div className="flex justify-between">
                <span>Deductible split</span>
                <span className="tabular-nums">−${restoration.deductible_credit.toFixed(2)}</span>
              </div>
            ) : null}
            <form
              className="flex flex-wrap items-center justify-between gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                void saveRestorationDiscount()
              }}
            >
              <Label htmlFor="restoration-invoice-discount">Dollar Discount</Label>
              {restoration.can_edit_discount ? (
                <div className="flex items-center gap-2">
                  <Input
                    id="restoration-invoice-discount"
                    className="w-24 text-right"
                    type="number"
                    min="0"
                    step="0.01"
                    value={discount}
                    onChange={(event) => {
                      setDiscount(event.target.value)
                      setRestorationDiscountFeedback(null)
                    }}
                  />
                  <Button
                    type="submit"
                    disabled={saving || !restorationDiscountDirty || !isRestorationDiscountAmount(Number(discount || 0))}
                  >
                    Save Discount
                  </Button>
                </div>
              ) : (
                <span id="restoration-invoice-discount" className="tabular-nums">
                  −${restoration.discount_amount.toFixed(2)}
                </span>
              )}
            </form>
            {restoration.can_edit_discount && invoice.quickbooks_invoice_id ? (
              <Button
                type="button"
                variant="outline"
                disabled={saving || !isRestorationDiscountAmount(Number(discount || 0))}
                onClick={() => void saveRestorationDiscount(true)}
              >
                Verify QuickBooks Payment
              </Button>
            ) : null}
            {restorationDiscountFeedback ? <p role="status">{restorationDiscountFeedback}</p> : null}
            <div className="flex justify-between border-t pt-2 text-lg font-bold">
              <span>Total</span>
              <span className="tabular-nums">${billableTotal.toFixed(2)}</span>
            </div>
            {restoration.paid_cents > 0 ? (
              <div className="flex justify-between font-semibold">
                <span>Balance due</span>
                <span className="tabular-nums">${(Math.max(0, restoration.balance_cents) / 100).toFixed(2)}</span>
              </div>
            ) : null}
          </div>
        ) : (
        <>
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-lg font-semibold">Line Items</h3>
          <Button
            type="button"
            size="default"
            className="bg-emerald-700 px-5 text-white hover:bg-emerald-600"
            onClick={() => {
              setPickerCategory(null)
              setShowServicePicker(true)
            }}
          >
            + Add Service
          </Button>
        </div>

        {/* ── Service Picker Modal ─────────────────────────── */}
        {showServicePicker
          ? createPortal(
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Add service"
                className="fixed inset-0 z-[220] flex items-end justify-center bg-black/50 sm:items-center"
              >
                <div className="bg-card max-h-[85dvh] w-full max-w-2xl overflow-y-auto rounded-t-2xl p-5 shadow-xl sm:rounded-2xl">
                  <div className="mb-4 flex items-center justify-between">
                    <h4 className="text-base font-semibold">
                      {pickerCategory ? pickerCategory : 'Select a category'}
                    </h4>
                    <button
                      type="button"
                      aria-label="Close service picker"
                      onClick={() => {
                        setShowServicePicker(false)
                        setPickerCategory(null)
                      }}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>

                  {pickerCategory === null ? (
                    /* Step 1 — Category list */
                    <ServiceCategoryPicker
                      categories={Array.from(
                        new Set(
                          serviceCatalog.map((service) => service.category),
                        ),
                      ).sort()}
                      services={serviceCatalog}
                      value=""
                      onChange={setPickerCategory}
                    />
                  ) : (
                    /* Step 2 — Services in selected category */
                    <div className="space-y-2">
                      <button
                        type="button"
                        className="text-muted-foreground mb-1 flex items-center gap-1 text-xs hover:underline"
                        onClick={() => setPickerCategory(null)}
                      >
                        ← Back
                      </button>
                      {serviceCatalog
                        .filter((s) => s.category === pickerCategory)
                        .map((service) => (
                          <div
                            key={service.id}
                            className="border-border/60 flex w-full items-center gap-3 rounded-xl border px-3 py-2"
                          >
                            <ServicePhoto
                              name={service.name}
                              slug={service.slug}
                              category={service.category}
                            />
                            <button
                              type="button"
                              className="hover:bg-accent flex min-w-0 flex-1 items-center justify-between gap-3 rounded-lg px-1 py-1 text-left text-sm transition-colors"
                              onClick={() => {
                                setLineItems((current) => [
                                  ...current,
                                  {
                                    id: `new-${Date.now()}`,
                                    appointment_line_item_id: null,
                                    service_catalog_item_id: service.id,
                                    description: service.name,
                                    quantity: 1,
                                    unit_price:
                                      service.base_price != null
                                        ? String(service.base_price)
                                        : '0',
                                  },
                                ])
                                setShowServicePicker(false)
                                setPickerCategory(null)
                              }}
                            >
                              <span className="font-medium">
                                {service.name}
                              </span>
                              {service.base_price != null ? (
                                <span className="text-muted-foreground shrink-0 text-xs">
                                  ${service.base_price}
                                </span>
                              ) : null}
                            </button>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              </div>,
              document.body,
            )
          : null}
        <div className="mt-3 space-y-2">
          {reorderLines.status}
          {lineItems.map((item, index) => (
            <div
              key={item.id}
              {...reorderLines.cardProps(item.id)}
              className={`relative rounded-xl p-3 shadow-sm ${
                item.excluded_at
                  ? 'border-2 border-red-500/60 bg-red-50 opacity-90'
                  : 'bg-white'
              }`}
            >
              {reorderLines.handle(item.id, index, item.description)}
              {item.excluded_at ? (
                <div className="mb-2 rounded-lg bg-red-600 px-2.5 py-1.5">
                  <p className="text-xs font-bold tracking-wide text-white uppercase">
                    Not performed — removed from invoice
                  </p>
                  {item.excluded_reason ? (
                    <p className="text-[11px] text-red-50">
                      {item.excluded_reason}
                    </p>
                  ) : null}
                  {item.excluded_original_total != null ? (
                    <p className="text-[11px] text-red-100">
                      Was ${item.excluded_original_total.toFixed(2)} — not
                      charged
                    </p>
                  ) : null}
                </div>
              ) : null}
              <div className="flex flex-col gap-3">
                <div className="flex min-h-11 items-start justify-between gap-3 pr-10">
                  <div>
                    <ServicePhoto
                      size="invoice"
                      name={
                        lineItemServices.get(item.id)?.name || item.description
                      }
                      slug={lineItemServices.get(item.id)?.slug}
                      category={lineItemServices.get(item.id)?.category}
                    />
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove line ${index + 1}: ${item.description || 'Custom service'}`}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-500 transition hover:bg-rose-50 hover:text-rose-700"
                    onClick={() =>
                      setLineItems((current) =>
                        current.filter((_, lineIndex) => lineIndex !== index),
                      )
                    }
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <div className="min-w-0">
                  <Label
                    htmlFor={`line-description-${index}`}
                    className="text-xs font-medium text-slate-600"
                  >
                    Service name
                  </Label>
                  <div className="grid">
                    {/* Mirror wrapping so the editable field fits its whole name,
                        including on phones that do not auto-size textareas. */}
                    <div
                      aria-hidden="true"
                      className="invisible col-start-1 row-start-1 min-h-10 border px-3 py-2 text-base leading-6 break-words whitespace-pre-wrap"
                    >
                      {item.description}{' '}
                    </div>
                    <Textarea
                      id={`line-description-${index}`}
                      rows={1}
                      value={item.description}
                      className={`col-start-1 row-start-1 h-full min-h-10 resize-none overflow-hidden text-base leading-6 break-words ${lineItemInputTone(index)}`}
                      onChange={(event) =>
                        setLineItems((current) =>
                          current.map((line, lineIndex) =>
                            lineIndex === index
                              ? { ...line, description: event.target.value }
                              : line,
                          ),
                        )
                      }
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-xs font-medium text-slate-600">
                      Qty
                    </Label>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-10 w-8 shrink-0 border-slate-200 bg-slate-50 p-0 text-slate-700 hover:bg-slate-100"
                        onClick={() =>
                          setLineItems((current) =>
                            current.map((line, lineIndex) =>
                              lineIndex === index
                                ? {
                                    ...line,
                                    quantity: Math.max(1, line.quantity - 1),
                                  }
                                : line,
                            ),
                          )
                        }
                      >
                        −
                      </Button>
                      <Input
                        type="number"
                        min="1"
                        step="1"
                        inputMode="numeric"
                        value={String(item.quantity)}
                        className={`h-10 min-w-0 flex-1 [appearance:textfield] px-1 text-center text-base tabular-nums [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none ${lineItemInputTone(index)}`}
                        onChange={(event) => {
                          const nextQuantity = Number(event.target.value || 0)
                          if (
                            Number.isFinite(nextQuantity) &&
                            nextQuantity >= 1
                          ) {
                            setLineItems((current) =>
                              current.map((line, lineIndex) =>
                                lineIndex === index
                                  ? { ...line, quantity: nextQuantity }
                                  : line,
                              ),
                            )
                          }
                        }}
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-10 w-8 shrink-0 border-slate-200 bg-slate-50 p-0 text-slate-700 hover:bg-slate-100"
                        onClick={() =>
                          setLineItems((current) =>
                            current.map((line, lineIndex) =>
                              lineIndex === index
                                ? { ...line, quantity: line.quantity + 1 }
                                : line,
                            ),
                          )
                        }
                      >
                        +
                      </Button>
                    </div>
                  </div>
                  <div>
                    <Label className="text-xs font-medium text-slate-600">
                      Unit Price
                    </Label>
                    <Input
                      type="text"
                      inputMode="decimal"
                      value={item.unit_price || ''}
                      className={`h-10 text-base ${lineItemInputTone(index)}`}
                      onChange={(e) => {
                        const value = e.target.value
                        // Allow empty, digits, and one decimal point
                        if (value === '' || /^\d*\.?\d{0,2}$/.test(value)) {
                          setLineItems((current) =>
                            current.map((line, lineIndex) =>
                              lineIndex === index
                                ? { ...line, unit_price: value }
                                : line,
                            ),
                          )
                        }
                      }}
                      onBlur={(e) => {
                        // Format on blur to ensure proper decimal places
                        const value = e.target.value
                        const numValue = parseFloat(value)
                        if (!isNaN(numValue) && numValue >= 0) {
                          setLineItems((current) =>
                            current.map((line, lineIndex) =>
                              lineIndex === index
                                ? {
                                    ...line,
                                    unit_price: numValue.toFixed(2),
                                  }
                                : line,
                            ),
                          )
                        } else {
                          // Reset to 0 if invalid
                          setLineItems((current) =>
                            current.map((line, lineIndex) =>
                              lineIndex === index
                                ? { ...line, unit_price: '0.00' }
                                : line,
                            ),
                          )
                        }
                      }}
                      placeholder="0.00"
                    />
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="border-border/60 mt-3 space-y-1 border-t pt-3">
          {discountAmount > 0 ? (
            <div className="flex items-center justify-end gap-6 text-sm text-slate-600">
              <span>Subtotal</span>
              <span className="tabular-nums">${subtotalCalc.toFixed(2)}</span>
            </div>
          ) : null}
          <div className="flex justify-end">
            <div className="border-border/60 w-full rounded-xl border p-3 sm:max-w-md">
              <Button
                type="button"
                variant="ghost"
                className="h-auto w-full justify-between gap-3 p-0 hover:bg-transparent"
                aria-expanded={couponCodesOpen}
                aria-controls="invoice-coupon-codes"
                onClick={() => setCouponCodesOpen((open) => !open)}
              >
                <span className="flex min-w-0 items-center gap-2 text-left">
                  <Tag className="h-4 w-4 shrink-0 text-emerald-500" />
                  <span>
                    <span className="block text-sm font-medium">
                      Coupon codes
                    </span>
                    <span className="text-muted-foreground block text-xs font-normal">
                      {selectedPromoCode
                        ? `${selectedPromoCode} selected`
                        : discountAmount > 0
                          ? `$${discountAmount.toFixed(2)} custom discount`
                          : `${availablePromoCodes.length} available`}
                    </span>
                  </span>
                </span>
                <ChevronDown
                  className={`text-muted-foreground h-4 w-4 shrink-0 transition-transform ${
                    couponCodesOpen ? 'rotate-180' : ''
                  }`}
                />
              </Button>
              {couponCodesOpen ? (
                <div id="invoice-coupon-codes">
                  <p className="text-muted-foreground mt-3 text-xs">
                    Tap a code to calculate and track its discount.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {availablePromoCodes.map((promo) => (
                      <Button
                        key={promo.id}
                        type="button"
                        size="sm"
                        className="h-auto min-h-10 flex-col gap-0 px-3 py-1.5"
                        variant={
                          selectedPromoCode === promo.code
                            ? 'default'
                            : 'outline'
                        }
                        title={promo.description || promo.code}
                        onClick={() => {
                          const next =
                            selectedPromoCode === promo.code ? '' : promo.code
                          setSelectedPromoCode(next)
                          setPromoSelectionDirty(Boolean(next))
                          setPromoMessage(null)
                          if (!next) setDiscount('0')
                        }}
                      >
                        <span>{promo.code}</span>
                        <span className="text-[10px] font-normal opacity-70">
                          {promo.discount_type === 'flat'
                            ? `$${Number(promo.discount_amount).toFixed(0)} off`
                            : promo.discount_type === 'percent'
                              ? `${Number(promo.discount_amount).toFixed(0)}% off`
                              : 'Tiered discount'}
                        </span>
                      </Button>
                    ))}
                  </div>
                  {selectedPromoCode ? (
                    <p className="text-muted-foreground mt-2 text-xs">
                      {promoPreviewLoading
                        ? `Calculating ${selectedPromoCode}…`
                        : promoMessage ||
                          `${selectedPromoCode} is saved on this invoice.`}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
          <div className="flex items-center justify-end gap-4">
            <div className="flex items-center gap-2">
              <Label
                htmlFor="invoice-discount"
                className="text-sm whitespace-nowrap text-slate-500"
              >
                Dollar Discount
                {selectedPromoCode ? ` · ${selectedPromoCode}` : ''}
              </Label>
              <Input
                id="invoice-discount"
                type="number"
                min="0"
                step="0.01"
                value={discount}
                className="h-8 w-24 text-right text-sm"
                onChange={(e) => {
                  setSelectedPromoCode('')
                  setPromoSelectionDirty(false)
                  setPromoMessage(null)
                  setDiscount(e.target.value)
                }}
              />
            </div>
          </div>
          {percentageDiscountAmount > 0 ? (
            <div className="flex items-center justify-end gap-4">
              <div className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-right text-sm text-green-800">
                <div className="font-medium">Percentage Discounts</div>
                <div className="text-xs">
                  {invoice.percentage_discount_label || 'Scoped discount'} ·{' '}
                  {Number(invoice.percentage_discount_percent || 0).toFixed(0)}%
                  off{' '}
                  {invoice.percentage_discount_scope === 'rug_cleaning'
                    ? 'rug cleaning'
                    : invoice.percentage_discount_scope || 'selected items'}
                  : −${percentageDiscountAmount.toFixed(2)}
                </div>
              </div>
            </div>
          ) : null}
          <div className="flex items-center justify-between gap-4">
            <Button onClick={handleSave} disabled={saving} className="px-8">
              {saving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : null}
              Save Invoice
            </Button>
            <div className="flex items-center gap-6 text-lg font-bold">
              <span>Total</span>
              <span className="tabular-nums">${billableTotal.toFixed(2)}</span>
            </div>
          </div>

        </div>
        </>
        )}

        <div>
          {appointment?.id ? (
            <FiberCheckPanel
              appointmentId={appointment.id}
              onGateChange={setFiberGateAllowed}
              onInvoiceChanged={() => {
                void loadInvoice()
                router.refresh()
              }}
              refreshKey={fiberRefreshKey}
            />
          ) : null}

          {/* Get Signature Button */}
          {!invoice?.signature_url && billableTotal > 0 && (
            <div className="border-border/60 mt-4 border-t pt-4">
              <Button
                onClick={() => setShowSignatureModal(true)}
                disabled={!fiberGateAllowed}
                variant="outline"
                className="w-full gap-2 border-green-500/40 text-green-400 hover:border-green-400 hover:bg-green-500/10 disabled:opacity-40"
              >
                <PenTool className="h-4 w-4" />
                Get Customer Signature
              </Button>
              <p className="text-muted-foreground mt-2 text-center text-xs">
                {fiberGateAllowed
                  ? 'Capture signature to confirm price agreement'
                  : 'Identify every rug and upholstery piece above before the customer signs'}
              </p>
            </div>
          )}
        </div>
      </Card>

      {/* Customer Signature */}
      {invoice?.signature_url && (
        <Card className="border-border/60 bg-card/80 p-5 shadow-sm backdrop-blur">
          <div className="mb-3 flex items-center gap-2">
            <PenTool className="text-muted-foreground h-5 w-5" />
            <h3 className="text-lg font-semibold">Customer Signature</h3>
            <Badge variant="outline" className="bg-green-500/15 text-green-400">
              Signed
            </Badge>
          </div>
          <div className="space-y-3">
            <div className="border-border/60 overflow-hidden rounded-xl border bg-white p-4">
              <img
                src={invoice.signature_url}
                alt="Customer signature"
                className="mx-auto max-h-32 w-auto"
              />
            </div>
            <div className="text-muted-foreground text-sm">
              <p>
                <strong>Signed by:</strong> {invoice.signature_customer_name}
              </p>
              <p>
                <strong>Date:</strong>{' '}
                {invoice.signature_captured_at
                  ? new Date(invoice.signature_captured_at).toLocaleString(
                      'en-US',
                      {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                      },
                    )
                  : 'Unknown'}
              </p>
              <p>
                <strong>Amount:</strong> ${billableTotal.toFixed(2)}
              </p>
            </div>
          </div>
        </Card>
      )}
      {appointment && (
        <Card className="border-border/60 bg-card/80 p-5 shadow-sm backdrop-blur">
          <JobCaptureMediaCard
            key={appointment.id}
            appointmentId={appointment.id}
            purpose="pre-existing-damage"
          />
        </Card>
      )}
      <Card className="border-border/60 bg-card/80 space-y-4 p-5 shadow-sm backdrop-blur">
        <h3 className="text-lg font-semibold">Job capture</h3>
        {appointment && (
          <>
            <JobCaptureMediaCard
              key={appointment.id}
              appointmentId={appointment.id}
            />
            <div className="space-y-3">
              <JobFieldNotes
                value={originalFieldNotes}
                onChange={updateFieldNote}
                onBusyChange={setFieldNotesBusy}
                disabled={
                  fieldNotesSaving ||
                  statsRecordLoading ||
                  publishLoading ||
                  closeLocationChoice !== null
                }
              />
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  disabled={
                    !fieldNotesDirty || closeJobBusy || closeLocationChoice !== null
                  }
                  onClick={() => void persistFieldNotes().catch(() => {})}
                >
                  {fieldNotesSaving ? 'Saving…' : 'Save field note'}
                </Button>
                {fieldNoteFeedback && (
                  <p
                    role={fieldNoteFeedback.error ? 'alert' : 'status'}
                    className={
                      fieldNoteFeedback.error
                        ? 'text-destructive text-sm'
                        : 'text-muted-foreground text-sm'
                    }
                  >
                    {fieldNoteFeedback.message}
                  </p>
                )}
              </div>
            </div>
          </>
        )}
        <details className="group border-border/60 rounded-lg border p-3">
          <summary className="flex cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
            <Camera className="text-muted-foreground size-4" aria-hidden="true" />
            <span className="font-medium">Invoice photos</span>
            {photos.length > 0 ? (
              <Badge variant="outline">{photos.length}</Badge>
            ) : null}
            <ChevronDown
              className="ml-auto size-4 group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>
          {/* Photo gallery */}
          {photos.length > 0 ? (
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {photos.map((photo) => (
                <div key={photo.id} className="group relative">
                  <a
                    href={photo.public_url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <img
                      src={photo.public_url}
                      alt="Job photo"
                      className="aspect-square w-full rounded-xl object-cover shadow-sm transition group-hover:opacity-90"
                    />
                  </a>
                  <div className="mt-1 flex justify-end px-0.5">
                    {photo.source === 'customer' ? (
                      <Badge
                        variant="outline"
                        className="mr-auto bg-sky-500/10 text-sky-600"
                      >
                        Customer
                      </Badge>
                    ) : null}
                    <button
                      type="button"
                      className="text-muted-foreground hover:text-destructive p-1"
                      onClick={() => void handlePhotoDelete(photo.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground mt-3 text-sm">
              Photos added here are included in the invoice email.
            </p>
          )}

          {/* Upload controls */}
          <div className="border-border/60 mt-4 border-t pt-4">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={photoWatermark}
                  onChange={(e) => setPhotoWatermark(e.target.checked)}
                  className="h-4 w-4 rounded"
                />
                Add Sasquatch watermark
              </label>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void handlePhotoUpload(file)
                }}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="gap-2"
                disabled={photoUploading}
                onClick={() => fileInputRef.current?.click()}
              >
                {photoUploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Camera className="h-4 w-4" />
                )}
                {photoUploading ? 'Uploading…' : 'Add invoice photo'}
              </Button>
            </div>

            {photoError ? (
              <p className="mt-2 text-sm text-red-500">{photoError}</p>
            ) : null}
          </div>
        </details>
      </Card>

      {/* Close out job: revenue, stats, QuickBooks; social post is optional below */}
      <Card className="border-border/60 bg-card/80 p-5 shadow-sm backdrop-blur">
        <h3 className="text-lg font-semibold">Finish &amp; close job</h3>
        <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
          Use this when the work is done. It records revenue and hours in your
          stats (including drive time from <strong>On My Way</strong> when
          available), marks the job completed, and sends the invoice to{' '}
          <strong>QuickBooks</strong> when connected. Completed jobs with a
          mapped service location get a plain pin on the Sightings map.
        </p>
        {/* Reminder lives here, not up top: setting it is part of closing out
            the job, and it replaces the duplicate Job-site GPS panel that used
            to sit here (the identical controls remain in the map-post section). */}
        {appointment?.id ? (
          <div className="mt-4">
            <CleaningReminderButtons appointmentId={appointment.id} />
          </div>
        ) : null}
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          <Button
            type="button"
            className="h-14 border-green-600 bg-green-600 text-base font-semibold text-white hover:bg-green-700"
            disabled={closeJobBusy || closeLocationChoice !== null}
            onClick={() => startCloseJob(false)}
          >
            {statsRecordLoading ? (
              <Loader2 className="mr-2 h-5 w-5 animate-spin" />
            ) : null}
            {statsRecordLoading ? 'Closing out…' : 'Finish & close job'}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-14 text-base font-semibold"
            disabled={closeJobBusy || closeLocationChoice !== null}
            onClick={() => startCloseJob(true)}
          >
            {statsRecordLoading ? (
              <Loader2 className="mr-2 h-5 w-5 animate-spin" />
            ) : null}
            Quiet close
          </Button>
        </div>
        {closeLocationChoice && (
          <section
            aria-labelledby="close-location-title"
            className="border-border bg-muted/45 mt-4 space-y-3 rounded-lg border p-4"
          >
            <div className="flex items-start gap-2.5">
              <MapPin
                className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600"
                aria-hidden="true"
              />
              <div>
                <h4 id="close-location-title" className="font-semibold">
                  Map pin needs a location
                </h4>
                <p className="text-muted-foreground mt-1 text-sm">
                  Use your phone’s location for the approximate pin if you’re
                  still at the job.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                disabled={closeGpsPending || closeJobBusy}
                onClick={() => void handleCaptureCloseLocation()}
              >
                {closeGpsPending && <Loader2 className="animate-spin" />}
                {closeGpsPending
                  ? 'Getting location…'
                  : 'Use my location & close'}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={closeJobBusy}
                onClick={closeWithoutLocation}
              >
                Close anyway
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={dismissCloseLocation}
              >
                Cancel
              </Button>
            </div>
            {closeLocationError && (
              <p role="alert" className="text-destructive text-sm">
                {closeLocationError}
              </p>
            )}
          </section>
        )}
        {statsRecordMessage ? (
          <p className="text-muted-foreground mt-3 text-center text-sm">
            {statsRecordMessage}
          </p>
        ) : null}
      </Card>

      {/* ── Sightings Map Post — one tool, three steps ─────── */}
      <details className="group bg-card/80 relative space-y-5 overflow-hidden rounded-xl border border-emerald-500/40 p-5 shadow-sm backdrop-blur">
        <summary className="flex cursor-pointer list-none items-center gap-2.5 [&::-webkit-details-marker]:hidden">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 ring-1 ring-emerald-500/30">
            <ImageIcon className="h-5 w-5" aria-hidden="true" />
          </span>
          <span>
            <span className="block text-lg font-bold">Sightings Map Post</span>
            <span className="text-muted-foreground block text-xs">
              Optional public before/after post
            </span>
          </span>
          <ChevronDown
            className="ml-auto h-5 w-5 shrink-0 transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>

        {/* Progress rings */}
        <div className="grid grid-cols-3 gap-2">
          <PublishStepNode
            step={1}
            label="Combine photos"
            icon={ImageIcon}
            done={!!combinedImageDataUrl || publishSuccess}
            active={!combinedImageDataUrl && !publishSuccess}
          />
          <PublishStepNode
            step={2}
            label="Description"
            icon={Sparkles}
            done={aiDescription.trim().length > 0 || publishSuccess}
            active={
              !!combinedImageDataUrl &&
              aiDescription.trim().length === 0 &&
              !publishSuccess
            }
          />
          <PublishStepNode
            step={3}
            label="Locate & publish"
            icon={MapPin}
            done={publishSuccess}
            active={
              !!combinedImageDataUrl &&
              aiDescription.trim().length > 0 &&
              !publishSuccess
            }
          />
        </div>

        {/* ── Step 1: Combine before / after ── */}
        <section className="border-border/60 bg-background/40 space-y-3 rounded-xl border p-4">
          <StepSectionHeader
            step={1}
            title="Combine before & after"
            done={!!combinedImageDataUrl || publishSuccess}
          />
          <BeforeAfterCombiner
            embedded
            onCombined={(dataUrl) => setCombinedImageDataUrl(dataUrl)}
          />
        </section>

        {/* ── Step 2: Write the description ── */}
        <section className="border-border/60 bg-background/40 space-y-3 rounded-xl border p-4">
          <StepSectionHeader
            step={2}
            title="Write the description"
            done={aiDescription.trim().length > 0 || publishSuccess}
          />
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="public-job-description">Public description / preview</Label>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="gap-1.5"
              disabled={aiDescLoading || fieldNotesBusy || publishLoading || publishSuccess}
              onClick={() => void handleGenerateDescription()}
            >
              {aiDescLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {aiDescLoading ? 'Generating…' : 'Generate'}
            </Button>
          </div>
          <textarea
            id="public-job-description"
            className="border-border/60 bg-background/70 w-full rounded-xl border p-3 text-sm"
            rows={4}
            placeholder="Generate a description from saved work and your notes, or type your own."
            value={aiDescription}
            disabled={aiDescLoading || publishLoading || publishSuccess}
            onChange={(e) => setAiDescription(e.target.value)}
          />
          <p className="text-muted-foreground text-xs">
            Review the public description before publishing. Generate again
            after changing the field note to update the draft.
          </p>
        </section>

        {/* ── Step 3: Locate & publish ── */}
        <section className="border-border/60 bg-background/40 space-y-3 rounded-xl border p-4">
          <StepSectionHeader
            step={3}
            title="Locate & publish featured post"
            done={publishSuccess}
          />
          {!publishSuccess ? (
            <>
              <p className="text-muted-foreground text-sm leading-relaxed">
                Optional: create a public before/after post. Your utilization
                stats already count from the job record when you publish; use{' '}
                <strong>Finish &amp; close job</strong> above if you are
                skipping social media.
              </p>
              <div className="bg-muted/50 border-border/60 rounded-md border p-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <MapPin className="h-4 w-4" />
                    <span className="text-sm font-medium">
                      {gpsCoords
                        ? 'GPS: Using device location'
                        : 'GPS: Not captured'}
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleCaptureGps()}
                    disabled={gpsCapturing || closeGpsPending}
                  >
                    {gpsCapturing ? (
                      <>
                        <Loader2 className="mr-2 h-3 w-3 animate-spin" />
                        Getting...
                      </>
                    ) : (
                      <>
                        <MapPin className="mr-2 h-3 w-3" />
                        Use Current Location
                      </>
                    )}
                  </Button>
                </div>

                {/* Manual GPS input */}
                <div className="mt-3 space-y-2">
                  <p className="text-muted-foreground text-xs">
                    Or paste coordinates manually (for when you don&apos;t have
                    service):
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="39.2703, -104.99486"
                      value={manualGpsInput}
                      onChange={(e) => setManualGpsInput(e.target.value)}
                      className="border-border/60 bg-background/70 flex-1 rounded-lg border px-3 py-2 text-sm"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="default"
                      disabled={manualGpsSaving || !manualGpsInput.trim()}
                      onClick={() => void handleSaveManualGps()}
                    >
                      {manualGpsSaving ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        'Save'
                      )}
                    </Button>
                  </div>
                </div>

                {gpsFeedback ? (
                  <p
                    className={`mt-2 text-sm ${gpsFeedback.ok ? 'text-green-600' : 'text-red-500'}`}
                  >
                    {gpsFeedback.message}
                  </p>
                ) : gpsCoords ? (
                  <p className="text-muted-foreground mt-2 text-xs">
                    Coordinates: {gpsCoords.lat.toFixed(6)},{' '}
                    {gpsCoords.lng.toFixed(6)}
                  </p>
                ) : (
                  <p className="text-muted-foreground mt-2 text-xs">
                    A job-site location is required for a featured post.
                  </p>
                )}
              </div>
              <Button
                className={`h-14 w-full gap-2 bg-green-600 text-lg font-bold text-white transition-all hover:bg-green-700 ${
                  !publishLoading &&
                  !fieldNotesBusy &&
                  !fieldNotesSaving &&
                  !statsRecordLoading &&
                  !aiDescLoading &&
                  combinedImageDataUrl &&
                  aiDescription.trim() &&
                  gpsCoords
                    ? 'animate-pulse shadow-lg ring-4 shadow-green-500/40 ring-green-400/50'
                    : ''
                }`}
                disabled={
                  publishLoading ||
                  fieldNotesBusy ||
                  fieldNotesSaving ||
                  statsRecordLoading ||
                  closeLocationChoice !== null ||
                  aiDescLoading ||
                  !combinedImageDataUrl ||
                  !aiDescription.trim() ||
                  !gpsCoords
                }
                onClick={() => void handleFinishAndPublish()}
              >
                {publishLoading ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-5 w-5" />
                )}
                {publishLoading
                  ? 'Publishing…'
                  : 'Publish to social & create post'}
              </Button>
              {!combinedImageDataUrl || !aiDescription.trim() || !gpsCoords ? (
                <p className="text-muted-foreground text-center text-xs">
                  {!gpsCoords
                    ? 'Use Current Location before publishing the map post'
                    : !combinedImageDataUrl && !aiDescription.trim()
                      ? 'Combine photos and generate a description to publish'
                      : !combinedImageDataUrl
                        ? 'Combine before/after photos to continue'
                        : 'Generate or write a description to continue'}
                </p>
              ) : null}
            </>
          ) : (
            <div
              className={`rounded-xl border p-5 text-center ${
                publishNeedsAttention
                  ? 'border-amber-200 bg-amber-50'
                  : 'border-green-200 bg-green-50'
              }`}
            >
              <CheckCircle2
                className={`mx-auto h-10 w-10 ${
                  publishNeedsAttention ? 'text-amber-600' : 'text-green-600'
                }`}
              />
              <p
                className={`mt-2 text-lg font-bold ${
                  publishNeedsAttention ? 'text-amber-900' : 'text-green-800'
                }`}
              >
                {publishNeedsAttention
                  ? 'Job page published'
                  : 'Post published!'}
              </p>
              <p className="text-muted-foreground mt-1 text-sm">
                {publishMessage ||
                  'The before/after is live and stats include this job from the published record.'}
              </p>
            </div>
          )}
        </section>
      </details>

      {/* Signature Modal */}
      <SignatureModal
        isOpen={showSignatureModal}
        onClose={() => setShowSignatureModal(false)}
        onSave={handleSaveSignature}
        totalAmount={billableTotal}
        customerName={customer?.full_name || ''}
      />
    </div>
  )
}
