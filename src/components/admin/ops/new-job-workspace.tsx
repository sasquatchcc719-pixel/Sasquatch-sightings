'use client'

import { serviceLineTotal, copiedServicePrice } from '@/lib/ops/service-pricing'
import { useLineItemReorder } from '@/components/ops/line-item-reorder'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  Check,
  ChevronDown,
  Copy,
  Loader2,
  Minus,
  Plus,
  Search,
  Tag,
  Trash2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ServicePhoto } from '@/components/ops/service-photo'
import { ServiceCategoryPicker } from '@/components/ops/service-category-picker'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import {
  applyAppointmentBuffer,
  calculateAppointmentDurationFromTotal,
  DEFAULT_APPOINTMENT_BUFFER_MINUTES,
  resolveSelectedStartTime,
} from '@/lib/ops/availability'
import {
  CANONICAL_LEAD_SOURCE_OPTIONS,
  PublicLeadSourceOption,
  getPublicLeadSourceOptions,
} from '@/lib/lead-sources'
import { DayTimePicker } from './day-time-picker'
import { CityQuickPick } from './city-quick-pick'
import { nextZipForCityPick } from '@/lib/ops/service-cities'
import { MINIMUM_JOB_TOTAL } from '@/lib/ops/booking-pricing'
import type { BookingCouponTextChoice } from '@/lib/ops/booking-coupon-texts'
import { getWarrantyWorkDurationMinutes } from '@/lib/ops/warranty-appointment'
import { isAreaUnit } from '@/lib/ops/estimates'
import { ResidentialEstimatePanel } from './residential-estimate-panel'

type ServiceItem = {
  id: string
  name: string
  slug?: string | null
  category: string
  base_price: number | null
  pricing_unit?: string | null
  default_duration_minutes?: number | null
  buffer_minutes?: number | null
}

type CustomerAddress = {
  id: string
  label: string | null
  street_1: string
  street_2: string | null
  city: string
  state: string
  zip_code: string
  gate_code: string | null
  notes: string | null
}

type CustomerSearchResult = {
  id: string
  full_name: string
  first_name: string | null
  last_name: string | null
  business_name: string | null
  is_commercial?: boolean | null
  email: string | null
  phone: string
  notes: string | null
  ops_service_addresses: CustomerAddress[]
}

type SchedulePreview = {
  appointments: Array<{
    id: string
    appointment_date: string
    start_time: string
    end_time: string
    status: string
    assigned_staff_user_id: string | null
    ops_customers:
      | {
          full_name: string
          business_name: string | null
        }
      | {
          full_name: string
          business_name: string | null
        }[]
      | null
    ops_appointment_line_items: Array<{
      id: string
      name_snapshot: string
    }>
  }>
  events: Array<{
    id: string
    title: string
    start_date: string
    end_date: string
    start_time: string | null
    end_time: string | null
  }>
  dailyAvailability: Array<{
    staff_user_id: string
    date: string
    is_open: boolean
  }>
}

type LineItemForm = {
  client_id: string
  service_catalog_item_id: string
  name_snapshot: string
  quantity: string
  unit_price: string
  duration_minutes: number
  buffer_minutes: number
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

type PastJobLineItem = {
  service_catalog_item_id: string | null
  name_snapshot: string
  quantity: number
  unit_price: number
  duration_minutes: number
  buffer_minutes: number
  line_total: number
}

type PastJob = {
  id: string
  appointment_date: string
  start_time: string | null
  total: number
  payment_status: string | null
  service_address_id: string | null
  address: {
    id: string
    label: string | null
    street_1: string
    street_2: string | null
    city: string
    state: string
    zip_code: string
    gate_code: string | null
    notes: string | null
  } | null
  line_items: PastJobLineItem[]
}

type WarrantyConcernPrefill = {
  id: string
  category: string
  initial_message: string | null
  internal_notes: string | null
  customer: CustomerSearchResult | CustomerSearchResult[] | null
  original_job:
    | {
        id: string
        appointment_date: string
        service_address_id: string | null
        lead_source_key: string | null
        lead_source_detail: string | null
        original_lead_source: string | null
      }
    | Array<{
        id: string
        appointment_date: string
        service_address_id: string | null
        lead_source_key: string | null
        lead_source_detail: string | null
        original_lead_source: string | null
      }>
    | null
}

const WARRANTY_CATEGORY_LABELS: Record<string, string> = {
  unclassified: 'Service Concern',
  visible_spot: 'Spot / Stain',
  odor: 'Odor',
  excess_moisture: 'Excess Moisture',
  texture: 'Texture / Stiffness',
  pricing: 'Pricing Concern',
  technician: 'Technician Concern',
  damage: 'Possible Damage',
  other: 'Other Concern',
}

function formatPastJobDate(dateKey: string): string {
  return new Date(`${dateKey}T12:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

function summarizePastJob(job: PastJob): string {
  const parts = job.line_items.map((li) => {
    const qty = li.quantity && li.quantity !== 1 ? `${li.quantity}× ` : ''
    return `${qty}${li.name_snapshot}`
  })
  const shown = parts.slice(0, 3).join(', ')
  return parts.length > 3 ? `${shown} +${parts.length - 3} more` : shown
}

function formatDateKey(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function startOfWeek(dateValue: string): Date {
  const date = new Date(`${dateValue}T12:00:00`)
  date.setDate(date.getDate() - date.getDay())
  return date
}

function addDays(date: Date, amount: number) {
  const next = new Date(date)
  next.setDate(next.getDate() + amount)
  return next
}

function unwrapRelation<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null
  return Array.isArray(value) ? value[0] || null : value
}

function pickDefaultCategory(categories: string[]): string {
  const normalized = categories
    .map((category) => category.trim())
    .filter(Boolean)
  if (normalized.length === 0) return ''

  const exact = normalized.find(
    (category) => category.toLowerCase() === 'carpet cleaning',
  )
  if (exact) return exact

  const closeMatch = normalized.find((category) => {
    const value = category.toLowerCase()
    return value.includes('carpet') && value.includes('clean')
  })
  if (closeMatch) return closeMatch

  return normalized[0]
}

function last10Digits(phone: string): string {
  const d = String(phone || '').replace(/\D/g, '')
  return d.length >= 10 ? d.slice(-10) : d
}

/** Keep booking on the selected row unless the phone number clearly changed. */
function customerFormStillMatchesSelection(
  form: { phone: string },
  selected: CustomerSearchResult,
): boolean {
  const a = last10Digits(form.phone)
  const b = last10Digits(selected.phone || '')
  return Boolean(a && b && a === b)
}

function splitFullName(fullName: string): {
  firstName: string
  lastName: string
} {
  const parts = String(fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (parts.length === 0) return { firstName: '', lastName: '' }
  if (parts.length === 1) return { firstName: parts[0], lastName: '' }
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(' '),
  }
}

export function NewJobWorkspace() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const serviceConcernId = String(
    searchParams.get('service_concern_id') || '',
  ).trim()
  const hasAppliedPrefillRef = useRef(false)
  const hasAppliedConcernPrefillRef = useRef(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [estimateRequested, setEstimateRequested] = useState(
    () => searchParams.get('mode') === 'estimate',
  )
  const [estimateBusy, setEstimateBusy] = useState(false)
  const [warrantyPrefillLoading, setWarrantyPrefillLoading] = useState(false)
  const [warrantyConcern, setWarrantyConcern] =
    useState<WarrantyConcernPrefill | null>(null)
  const [warrantyDurationMinutes, setWarrantyDurationMinutes] = useState(60)
  const [error, setError] = useState<string | null>(null)
  const [services, setServices] = useState<ServiceItem[]>([])
  const [selectedCategory, setSelectedCategory] = useState('')
  const [customerQuery, setCustomerQuery] = useState('')
  const [customerResults, setCustomerResults] = useState<
    CustomerSearchResult[]
  >([])
  const [searchingCustomers, setSearchingCustomers] = useState(false)
  // After a customer is picked, collapse the results list (with a brief
  // highlight) so the form fields underneath become visible.
  const [resultsCollapsed, setResultsCollapsed] = useState(false)
  // Past completed jobs for the selected customer, for one-tap repeat.
  const [pastJobs, setPastJobs] = useState<PastJob[]>([])
  const [pastJobsLoading, setPastJobsLoading] = useState(false)
  const [appliedPastJobId, setAppliedPastJobId] = useState<string | null>(null)
  // Bumped each time a past job is applied, to retrigger the populate animation.
  const [populateKey, setPopulateKey] = useState(0)
  const jobDetailsRef = useRef<HTMLDivElement | null>(null)
  const [schedulePreview, setSchedulePreview] = useState<SchedulePreview>({
    appointments: [],
    events: [],
    dailyAvailability: [],
  })
  const [availableSlots, setAvailableSlots] = useState<
    Array<{ start_time: string; end_time: string }>
  >([])
  const [loadingSlots, setLoadingSlots] = useState(false)
  const [slotWarning, setSlotWarning] = useState<string | null>(null)
  const [staffMembers, setStaffMembers] = useState<
    Array<{
      id: string
      display_name: string
      scheduling_priority: number
      default_open?: boolean | null
    }>
  >([])

  const [lineItems, setLineItems] = useState<LineItemForm[]>([])
  const reorderLines = useLineItemReorder(
    lineItems,
    setLineItems,
    (line) => line.client_id,
  )
  // null follows the service subtotal; a typed amount is an intentional override.
  const [minimumOverride, setMinimumOverride] = useState<string | null>(null)

  const [couponTextChoice, setCouponTextChoice] =
    useState<BookingCouponTextChoice | null>(null)
  const [customerForm, setCustomerForm] = useState({
    first_name: '',
    last_name: '',
    business_name: '',
    email: '',
    phone: '',
    notes: '',
  })

  const [addressSelection, setAddressSelection] = useState<'new' | string>(
    'new',
  )
  const [addressForm, setAddressForm] = useState({
    label: 'Service Address',
    street_1: '',
    street_2: '',
    city: 'Colorado Springs',
    state: 'CO',
    zip_code: '',
    gate_code: '',
    notes: '',
  })

  const [appointmentForm, setAppointmentForm] = useState({
    appointment_date: formatDateKey(new Date()),
    start_time: '09:00',
    assigned_staff_user_id: '',
    internal_notes: '',
    expects_gift_card: false,
  })

  const [discount, setDiscount] = useState('0')
  const [promoCodes, setPromoCodes] = useState<PromoCode[]>([])
  const [selectedPromoCode, setSelectedPromoCode] = useState('')
  const [couponCodesOpen, setCouponCodesOpen] = useState(false)
  const [promoPreviewLoading, setPromoPreviewLoading] = useState(false)
  const [promoMessage, setPromoMessage] = useState<string | null>(null)
  const [leadSourceOverride, setLeadSourceOverride] = useState<string | null>(
    null,
  )
  const [leadSourceDetail, setLeadSourceDetail] = useState('')
  const [isCommercial, setIsCommercial] = useState(false)
  const estimateMode = estimateRequested && !serviceConcernId && !isCommercial
  const [leadSourceOptions, setLeadSourceOptions] = useState<
    PublicLeadSourceOption[]
  >(() => getPublicLeadSourceOptions(CANONICAL_LEAD_SOURCE_OPTIONS))
  const [useCustomTime, setUseCustomTime] = useState(false)
  // Read by the slot loader below, which must not re-run just because the mode
  // flipped — it only needs to know whether the time on screen was typed by
  // hand before it decides to replace it.
  const useCustomTimeRef = useRef(useCustomTime)
  useEffect(() => {
    useCustomTimeRef.current = useCustomTime
  }, [useCustomTime])

  // A conflict the server refused, held so the admin can confirm and rebook
  // through it — after-hours and stacked work is exactly what the override is
  // for.
  const [conflictOverride, setConflictOverride] = useState<string | null>(null)

  // A refused time that has since been changed is no longer the question.
  useEffect(() => {
    setConflictOverride(null)
  }, [
    appointmentForm.appointment_date,
    appointmentForm.start_time,
    appointmentForm.assigned_staff_user_id,
  ])

  // Custom time is a per-day decision, not a mode you get stuck in. It flips on
  // automatically when a day has no opening long enough (see the slot loader
  // below), and without this reset it stayed on for every day picked
  // afterwards — so the open-window buttons appeared to have vanished for
  // good, even on wide-open days.
  useEffect(() => {
    setUseCustomTime(false)
  }, [appointmentForm.appointment_date])

  // Address lookup (server /api/.../address-suggest) — manual fields still canonical
  const [addrSearchQuery, setAddrSearchQuery] = useState('')
  const [addrSuggestions, setAddrSuggestions] = useState<
    Array<{
      label: string
      street: string
      city: string
      state: string
      zip: string
    }>
  >([])
  const [addrLoading, setAddrLoading] = useState(false)
  const addrDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const addrBlurDismissRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [selectedCustomer, setSelectedCustomer] =
    useState<CustomerSearchResult | null>(null)
  const bookingCustomerId =
    selectedCustomer &&
    customerFormStillMatchesSelection(customerForm, selectedCustomer)
      ? selectedCustomer.id
      : null
  const leadSource =
    leadSourceOverride ??
    (bookingCustomerId && !serviceConcernId ? 'repeat_customer' : '')

  const dismissAddrSuggestions = useCallback(() => {
    if (addrBlurDismissRef.current) {
      clearTimeout(addrBlurDismissRef.current)
      addrBlurDismissRef.current = null
    }
    setAddrSuggestions([])
    setAddrSearchQuery('')
  }, [])

  const scheduleDismissAddrSuggestions = useCallback(() => {
    if (addrBlurDismissRef.current) clearTimeout(addrBlurDismissRef.current)
    addrBlurDismissRef.current = setTimeout(() => {
      addrBlurDismissRef.current = null
      setAddrSuggestions([])
      setAddrSearchQuery('')
    }, 200)
  }, [])

  const cancelAddrSuggestionDismiss = useCallback(() => {
    if (addrBlurDismissRef.current) {
      clearTimeout(addrBlurDismissRef.current)
      addrBlurDismissRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => {
      if (addrBlurDismissRef.current) clearTimeout(addrBlurDismissRef.current)
    }
  }, [])

  useEffect(() => {
    if (hasAppliedPrefillRef.current) return

    const dateParam = String(searchParams.get('date') || '').trim()
    const timeParam = String(searchParams.get('time') || '')
      .trim()
      .slice(0, 5)

    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : null
    const validTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(timeParam)
      ? timeParam
      : null

    if (!validDate && !validTime) {
      hasAppliedPrefillRef.current = true
      return
    }

    setAppointmentForm((current) => ({
      ...current,
      appointment_date: validDate || current.appointment_date,
      start_time: validTime || current.start_time,
    }))
    hasAppliedPrefillRef.current = true
  }, [searchParams])

  useEffect(() => {
    async function loadServices() {
      setLoading(true)
      try {
        const response = await fetch('/api/admin/ops/bootstrap', {
          cache: 'no-store',
        })
        const result = await response.json()
        if (!response.ok) {
          throw new Error(result.error || 'Failed to load services')
        }
        // The customer checkout offers this same catalog item as an upsell.
        const fetchedServices = ((result.services || []) as ServiceItem[]).map(
          (service) =>
            service.slug === 'free-uv-inspection' &&
            service.category === 'Checkout Upsells'
              ? { ...service, category: 'Carpet Cleaning' }
              : service,
        )
        setServices(fetchedServices)
        if (fetchedServices.length > 0) {
          const discoveredCategories = [
            ...new Set(
              fetchedServices.map((service) =>
                String(service.category || '').trim(),
              ),
            ),
          ]
          const defaultCategory = pickDefaultCategory(discoveredCategories)
          if (defaultCategory) {
            setSelectedCategory(defaultCategory)
          }
        }
        const today = formatDateKey(new Date())
        const staffRes = await fetch(
          `/api/admin/ops/schedule?start_date=${today}&end_date=${today}`,
          { cache: 'no-store' },
        )
        const staffResult = await staffRes.json()
        if (staffResult.staff) {
          setStaffMembers(staffResult.staff)
          if (staffResult.staff.length > 0) {
            setAppointmentForm((cur) => ({
              ...cur,
              assigned_staff_user_id:
                cur.assigned_staff_user_id || staffResult.staff[0].id,
            }))
          }
        }
      } catch (loadError) {
        setError(
          loadError instanceof Error
            ? loadError.message
            : 'Failed to load services',
        )
      } finally {
        setLoading(false)
      }
    }

    void loadServices()
  }, [])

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
    fetch('/api/admin/promo-codes', { cache: 'no-store' })
      .then((res) =>
        res.ok ? res.json() : Promise.reject(new Error('failed')),
      )
      .then((data) => {
        setPromoCodes(Array.isArray(data.promo_codes) ? data.promo_codes : [])
      })
      .catch(() => setPromoCodes([]))
  }, [])

  const loadSchedulePreview = useCallback(async () => {
    if (estimateMode) return
    try {
      const weekStart = startOfWeek(appointmentForm.appointment_date)
      const weekEnd = addDays(weekStart, 6)
      const response = await fetch(
        `/api/admin/ops/schedule?start_date=${formatDateKey(weekStart)}&end_date=${formatDateKey(weekEnd)}`,
        { cache: 'no-store' },
      )
      const result = await response.json()
      if (!response.ok) {
        throw new Error(result.error || 'Failed to load week preview')
      }
      setSchedulePreview({
        appointments: result.appointments || [],
        events: result.events || [],
        dailyAvailability: result.dailyAvailability || [],
      })
    } catch (previewError) {
      setError(
        previewError instanceof Error
          ? previewError.message
          : 'Failed to load week preview',
      )
    }
  }, [appointmentForm.appointment_date, estimateMode])

  useEffect(() => {
    void loadSchedulePreview()
  }, [loadSchedulePreview])

  useEffect(() => {
    // A new search query means the user wants to pick again — re-open the list.
    setResultsCollapsed(false)
    async function searchCustomers() {
      setSearchingCustomers(true)
      try {
        const response = await fetch(
          `/api/admin/ops/customers?q=${encodeURIComponent(customerQuery)}`,
          { cache: 'no-store' },
        )
        const result = await response.json()
        if (!response.ok) {
          throw new Error(result.error || 'Failed to search customers')
        }
        setCustomerResults(result.customers || [])
      } catch (searchError) {
        setError(
          searchError instanceof Error
            ? searchError.message
            : 'Failed to search customers',
        )
      } finally {
        setSearchingCustomers(false)
      }
    }

    if (!customerQuery.trim()) {
      setCustomerResults([])
      return
    }

    const timeoutId = window.setTimeout(() => {
      void searchCustomers()
    }, 250)

    return () => window.clearTimeout(timeoutId)
  }, [customerQuery])

  // Load the selected customer's past completed jobs for one-tap repeat.
  const selectedCustomerId = selectedCustomer?.id
  useEffect(() => {
    if (!selectedCustomerId) {
      setPastJobs([])
      setAppliedPastJobId(null)
      return
    }
    let cancelled = false
    setPastJobsLoading(true)
    setAppliedPastJobId(null)
    fetch(`/api/admin/ops/customers/${selectedCustomerId}/past-jobs`, {
      cache: 'no-store',
    })
      .then((response) => response.json())
      .then((data) => {
        if (cancelled) return
        setPastJobs(Array.isArray(data.jobs) ? data.jobs : [])
      })
      .catch(() => {
        if (!cancelled) setPastJobs([])
      })
      .finally(() => {
        if (!cancelled) setPastJobsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [selectedCustomerId])

  const servicesById = useMemo(
    () => new Map(services.map((service) => [service.id, service])),
    [services],
  )

  // Match a past invoice line (which only carries a name) back to a catalog
  // service so we can recover its duration/buffer for scheduling.
  const serviceByName = useMemo(
    () =>
      new Map(
        services.map((service) => [service.name.trim().toLowerCase(), service]),
      ),
    [services],
  )

  const categories = useMemo(() => {
    return [
      ...new Set(services.map((service) => service.category.trim())),
    ].sort((a, b) => a.localeCompare(b))
  }, [services])

  useEffect(() => {
    if (categories.length === 0) {
      if (selectedCategory) setSelectedCategory('')
      return
    }

    if (!selectedCategory || !categories.includes(selectedCategory)) {
      setSelectedCategory(pickDefaultCategory(categories))
    }
  }, [categories, selectedCategory])

  const servicesInSelectedCategory = useMemo(() => {
    if (!selectedCategory) return services
    return services.filter(
      (service) => service.category.trim() === selectedCategory,
    )
  }, [services, selectedCategory])

  const isStaffOpenForPreviewDate = useCallback(
    (staffId: string, dateKey: string): boolean => {
      const override = schedulePreview.dailyAvailability.find(
        (availability) =>
          availability.staff_user_id === staffId &&
          availability.date === dateKey,
      )
      if (override) return override.is_open
      const staff = staffMembers.find((member) => member.id === staffId)
      return staff?.default_open ?? true
    },
    [schedulePreview.dailyAvailability, staffMembers],
  )

  // Booked jobs on the currently selected day — context for the live timeline.
  const selectedDayAppointments = useMemo(() => {
    return schedulePreview.appointments
      .filter(
        (appointment) =>
          appointment.appointment_date === appointmentForm.appointment_date &&
          (!appointmentForm.assigned_staff_user_id ||
            appointment.assigned_staff_user_id ===
              appointmentForm.assigned_staff_user_id),
      )
      .map((appointment) => {
        const customer = unwrapRelation(appointment.ops_customers)
        return {
          id: appointment.id,
          start_time: appointment.start_time,
          end_time: appointment.end_time,
          label:
            customer?.business_name ||
            customer?.full_name ||
            'Booked appointment',
          detail: appointment.ops_appointment_line_items
            .map((item) => item.name_snapshot)
            .join(', '),
        }
      })
  }, [
    schedulePreview.appointments,
    appointmentForm.appointment_date,
    appointmentForm.assigned_staff_user_id,
  ])

  const selectedStaffClosedForDay = useMemo(() => {
    if (!appointmentForm.assigned_staff_user_id) return false
    return !isStaffOpenForPreviewDate(
      appointmentForm.assigned_staff_user_id,
      appointmentForm.appointment_date,
    )
  }, [
    appointmentForm.assigned_staff_user_id,
    appointmentForm.appointment_date,
    isStaffOpenForPreviewDate,
  ])

  const servicesSubtotal = lineItems.reduce((sum, item) => {
    const service = servicesById.get(item.service_catalog_item_id)
    const quantity = Number(item.quantity || 0)
    const unitPrice = Number(item.unit_price || service?.base_price || 0)
    if (!Number.isFinite(quantity) || quantity <= 0) return sum
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) return sum
    return sum + serviceLineTotal(item, quantity, unitPrice)
  }, 0)
  const totalSelectedUnits = lineItems.reduce(
    (sum, item) => sum + Math.max(0, Number(item.quantity || 0)),
    0,
  )
  const manualWarrantyMinutes = getWarrantyWorkDurationMinutes({
    ops_appointment_line_items: lineItems.map((item) => {
      const service = servicesById.get(item.service_catalog_item_id)
      return {
        name_snapshot: item.name_snapshot,
        duration_minutes: Number(
          item.duration_minutes || service?.default_duration_minutes || 0,
        ),
        service_catalog_items: service ? { slug: service.slug } : null,
      }
    }),
  })
  const minimumApplies =
    !estimateMode && !serviceConcernId && manualWarrantyMinutes == null
  const automaticMinimum = Math.max(
    0,
    Math.round((MINIMUM_JOB_TOTAL - servicesSubtotal) * 100) / 100,
  )
  const minimumAdjustment =
    minimumApplies && servicesSubtotal > 0
      ? minimumOverride === null
        ? automaticMinimum
        : Math.max(0, Number(minimumOverride) || 0)
      : 0
  // Derive the charge rather than syncing another editable line through effects.
  // The quote, scheduling, estimate preview, and saved job use the same lines.
  const pricedLineItems: LineItemForm[] =
    minimumAdjustment > 0
      ? [
          ...lineItems,
          {
            client_id: 'minimum-dispatch-adjustment',
            service_catalog_item_id: '',
            name_snapshot: 'Minimum Dispatch Adjustment',
            quantity: '1',
            unit_price: minimumAdjustment.toFixed(2),
            duration_minutes: 0,
            buffer_minutes: 0,
          },
        ]
      : lineItems
  const subtotalQuote = servicesSubtotal + minimumAdjustment
  const discountAmount = Math.max(0, Number(discount || 0))
  const totalQuote = Math.max(0, subtotalQuote - discountAmount)
  // The reserved calendar block is sized by the dollar subtotal (2h / 3h / 4h
  // tiers) — exactly what the server stores when it creates the appointment
  // (see calculateAppointmentDurationFromTotal in /api/admin/ops/appointments).
  // Availability MUST be checked against that same block. Sizing it off summed
  // line-item minutes let a 3–4 hour job be offered a 2-hour gap and double-book
  // the next appointment (e.g. a 4-hour 9 AM job slotted in front of an 11 AM).
  const serviceMinutesForCurrentSelection = serviceConcernId
    ? warrantyDurationMinutes
    : manualWarrantyMinutes != null
      ? manualWarrantyMinutes
      : totalSelectedUnits > 0
        ? calculateAppointmentDurationFromTotal(subtotalQuote, pricedLineItems)
        : 0
  const bufferMinutesForCurrentSelection =
    serviceMinutesForCurrentSelection > 0
      ? DEFAULT_APPOINTMENT_BUFFER_MINUTES
      : 0
  const requiredMinutesForCurrentSelection = applyAppointmentBuffer(
    serviceMinutesForCurrentSelection,
    bufferMinutesForCurrentSelection,
  )
  const unpricedLineItems = lineItems.filter(
    (item) =>
      Number(item.quantity || 0) > 0 &&
      (item.unit_price === '' ||
        Number(item.unit_price) < 0 ||
        (Number(item.unit_price) === 0 &&
          servicesById.get(item.service_catalog_item_id)?.base_price !== 0)),
  ).length
  const selectedLeadSource = leadSourceOptions.find(
    (option) => option.key === leadSource,
  )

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

  useEffect(() => {
    if (!selectedPromoCode) {
      setPromoPreviewLoading(false)
      setPromoMessage(null)
      return
    }

    const controller = new AbortController()
    const timeoutId = window.setTimeout(async () => {
      setPromoPreviewLoading(true)
      try {
        const params = new URLSearchParams({
          code: selectedPromoCode,
          subtotal: String(subtotalQuote),
        })
        const response = await fetch(`/api/public/promo-preview?${params}`, {
          cache: 'no-store',
          signal: controller.signal,
        })
        const result = await response.json()
        if (!response.ok || !result.applied) {
          setDiscount('0')
          setPromoMessage(`${selectedPromoCode} cannot be applied.`)
          return
        }

        const amount = Math.max(0, Number(result.discount_amount || 0))
        setDiscount(String(amount))
        setPromoMessage(
          amount > 0
            ? `${selectedPromoCode} applied — $${amount.toFixed(2)} off.`
            : `${selectedPromoCode} selected — increase the subtotal to unlock its first discount tier.`,
        )
      } catch (previewError) {
        if ((previewError as Error).name !== 'AbortError') {
          setDiscount('0')
          setPromoMessage('Could not calculate that coupon. Try again.')
        }
      } finally {
        if (!controller.signal.aborted) setPromoPreviewLoading(false)
      }
    }, 150)

    return () => {
      window.clearTimeout(timeoutId)
      controller.abort()
    }
  }, [selectedPromoCode, subtotalQuote])

  const handleSelectCustomer = (customer: CustomerSearchResult) => {
    setCouponTextChoice(null)
    setAddrSearchQuery('')
    setAddrSuggestions([])
    const derivedName = splitFullName(customer.full_name)
    setSelectedCustomer(customer)
    // Highlight the chosen card, then collapse the list out of the way so the
    // customer's details below are visible (CSS handles the brief delay).
    setResultsCollapsed(true)
    setCustomerForm({
      first_name: customer.first_name || derivedName.firstName,
      last_name: customer.last_name || derivedName.lastName,
      business_name: customer.business_name || '',
      email: customer.email || '',
      phone: customer.phone || '',
      notes: customer.notes || '',
    })
    setIsCommercial(
      Boolean(customer.is_commercial) ||
        Boolean(String(customer.business_name || '').trim()),
    )
    if (customer.ops_service_addresses?.length > 0) {
      const firstAddress = customer.ops_service_addresses[0]
      setAddressSelection(firstAddress.id)
      setAddressForm({
        label: firstAddress.label || 'Service Address',
        street_1: firstAddress.street_1,
        street_2: firstAddress.street_2 || '',
        city: firstAddress.city,
        state: firstAddress.state,
        zip_code: firstAddress.zip_code,
        gate_code: firstAddress.gate_code || '',
        notes: firstAddress.notes || '',
      })
    }
  }

  useEffect(() => {
    if (!serviceConcernId || hasAppliedConcernPrefillRef.current) return
    hasAppliedConcernPrefillRef.current = true
    setWarrantyPrefillLoading(true)
    fetch(
      `/api/admin/ops/service-concerns/${encodeURIComponent(serviceConcernId)}/booking-prefill`,
      { cache: 'no-store' },
    )
      .then(async (response) => {
        const payload = await response.json()
        if (!response.ok) {
          throw new Error(payload.error || 'Failed to load warranty return')
        }
        return payload.concern as WarrantyConcernPrefill
      })
      .then((concern) => {
        const customer = unwrapRelation(concern.customer)
        const originalJob = unwrapRelation(concern.original_job)
        if (!customer || !originalJob) {
          throw new Error('The service concern is missing its original job')
        }
        const derivedName = splitFullName(customer.full_name)
        const originalAddress = customer.ops_service_addresses?.find(
          (address) => address.id === originalJob.service_address_id,
        )
        if (!originalAddress) {
          throw new Error('The original service address could not be loaded')
        }
        setWarrantyConcern(concern)
        setSelectedCustomer(customer)
        setCustomerQuery(customer.business_name || customer.full_name)
        setResultsCollapsed(true)
        setCustomerForm({
          first_name: customer.first_name || derivedName.firstName,
          last_name: customer.last_name || derivedName.lastName,
          business_name: customer.business_name || '',
          email: customer.email || '',
          phone: customer.phone || '',
          notes: customer.notes || '',
        })
        setIsCommercial(Boolean(customer.is_commercial))
        setAddressSelection(originalAddress.id)
        setAddressForm({
          label: originalAddress.label || 'Service Address',
          street_1: originalAddress.street_1,
          street_2: originalAddress.street_2 || '',
          city: originalAddress.city,
          state: originalAddress.state,
          zip_code: originalAddress.zip_code,
          gate_code: originalAddress.gate_code || '',
          notes: originalAddress.notes || '',
        })
        setLineItems([
          {
            client_id: crypto.randomUUID(),
            service_catalog_item_id: '',
            name_snapshot: `Warranty Return — ${WARRANTY_CATEGORY_LABELS[concern.category] || 'Service Concern'}`,
            quantity: '1',
            unit_price: '0',
            duration_minutes: warrantyDurationMinutes,
            buffer_minutes: DEFAULT_APPOINTMENT_BUFFER_MINUTES,
          },
        ])
        setDiscount('0')
        setLeadSourceOverride(
          originalJob.lead_source_key || originalJob.original_lead_source || '',
        )
        setLeadSourceDetail(originalJob.lead_source_detail || '')
        setAppointmentForm((current) => ({
          ...current,
          internal_notes: [
            `Warranty return for original job ${originalJob.appointment_date}.`,
            concern.initial_message,
            concern.internal_notes,
          ]
            .filter(Boolean)
            .join('\n'),
        }))
      })
      .catch((loadError) => {
        setError(
          loadError instanceof Error
            ? loadError.message
            : 'Failed to load warranty return',
        )
      })
      .finally(() => setWarrantyPrefillLoading(false))
  }, [serviceConcernId, warrantyDurationMinutes])

  const handleAddressSelectionChange = (value: string) => {
    setAddressSelection(value)
    if (value === 'new') {
      setAddrSearchQuery('')
      setAddrSuggestions([])
      return
    }
    const selectedAddress = selectedCustomer?.ops_service_addresses?.find(
      (address) => address.id === value,
    )
    if (!selectedAddress) return
    setAddressForm({
      label: selectedAddress.label || 'Service Address',
      street_1: selectedAddress.street_1,
      street_2: selectedAddress.street_2 || '',
      city: selectedAddress.city,
      state: selectedAddress.state,
      zip_code: selectedAddress.zip_code,
      gate_code: selectedAddress.gate_code || '',
      notes: selectedAddress.notes || '',
    })
  }

  const handleUsePastJob = (job: PastJob) => {
    // Refresh old standard rates for this new quote, preserving negotiated prices.
    setMinimumOverride(null)
    setLineItems(
      job.line_items
        .filter((li) => li.name_snapshot !== 'Minimum Dispatch Adjustment')
        .map((li) => {
          const matched = li.service_catalog_item_id
            ? servicesById.get(li.service_catalog_item_id)
            : serviceByName.get(li.name_snapshot.trim().toLowerCase())
          return {
            client_id: crypto.randomUUID(),
            service_catalog_item_id:
              li.service_catalog_item_id || matched?.id || '',
            name_snapshot: li.name_snapshot,
            quantity: String(li.quantity || 1),
            unit_price:
              li.unit_price != null
                ? String(copiedServicePrice(li, matched?.base_price))
                : '',
            duration_minutes:
              li.duration_minutes || matched?.default_duration_minutes || 0,
            buffer_minutes: li.buffer_minutes || matched?.buffer_minutes || 0,
          }
        }),
    )

    // Use that job's service address when we have it saved on the customer.
    if (job.service_address_id) {
      const saved = selectedCustomer?.ops_service_addresses?.find(
        (address) => address.id === job.service_address_id,
      )
      if (saved) {
        handleAddressSelectionChange(job.service_address_id)
      } else if (job.address) {
        setAddressSelection('new')
        setAddressForm({
          label: job.address.label || 'Service Address',
          street_1: job.address.street_1,
          street_2: job.address.street_2 || '',
          city: job.address.city,
          state: job.address.state,
          zip_code: job.address.zip_code,
          gate_code: job.address.gate_code || '',
          notes: job.address.notes || '',
        })
      }
    }

    setAppliedPastJobId(job.id)
    setResultsCollapsed(true)
    // Retrigger the populate animation and bring the pricing card into view.
    setPopulateKey((key) => key + 1)
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        jobDetailsRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        })
      })
    }
  }

  const handleLineItemChange = (
    index: number,
    field: keyof LineItemForm,
    value: string,
  ) => {
    setLineItems((current) =>
      current.map((item, itemIndex) => {
        if (itemIndex !== index) return item
        if (field === 'service_catalog_item_id') {
          const service = servicesById.get(value)
          return {
            ...item,
            service_catalog_item_id: value,
            name_snapshot: service?.name || item.name_snapshot,
            unit_price:
              service?.base_price !== null && service?.base_price !== undefined
                ? String(service.base_price)
                : item.unit_price,
            duration_minutes:
              service?.default_duration_minutes ?? item.duration_minutes,
            buffer_minutes: service?.buffer_minutes ?? item.buffer_minutes,
          }
        }
        return {
          ...item,
          [field]: value,
        }
      }),
    )
  }

  const upsertLineItemQuantity = (
    service: ServiceItem,
    nextQuantity: number,
  ) => {
    setLineItems((current) => {
      const matchingLines = current.filter(
        (item) => item.service_catalog_item_id === service.id,
      )
      if (matchingLines.length > 1) return current
      const existing = matchingLines[0]
      if (nextQuantity <= 0) {
        return current.filter(
          (item) => item.service_catalog_item_id !== service.id,
        )
      }
      if (existing) {
        return current.map((item) =>
          item.service_catalog_item_id === service.id
            ? { ...item, quantity: String(nextQuantity) }
            : item,
        )
      }
      return [
        ...current,
        {
          client_id: crypto.randomUUID(),
          service_catalog_item_id: service.id,
          name_snapshot: service.name,
          quantity: String(nextQuantity),
          unit_price:
            service.base_price !== null && service.base_price !== undefined
              ? String(service.base_price)
              : '',
          duration_minutes: service.default_duration_minutes ?? 0,
          buffer_minutes: service.buffer_minutes ?? 0,
        },
      ]
    })
  }

  const submitBooking = async (allowConflict: boolean) => {
    if (estimateMode || estimateBusy || saving) return
    setSaving(true)
    setError(null)
    setConflictOverride(null)

    if (!serviceConcernId && !leadSource.trim()) {
      setError('Please select a lead source before saving.')
      setSaving(false)
      return
    }
    if (
      !serviceConcernId &&
      selectedLeadSource?.requires_detail &&
      !leadSourceDetail.trim()
    ) {
      setError(
        selectedLeadSource.detail_label || 'Please add lead source detail.',
      )
      setSaving(false)
      return
    }

    try {
      const payload = {
        service_concern_id: serviceConcernId || null,
        warranty_duration_minutes: serviceConcernId
          ? warrantyDurationMinutes
          : null,
        customer_id: bookingCustomerId,
        customer: {
          ...customerForm,
          coupon_text_choice: couponTextChoice ?? undefined,
        },
        address:
          addressSelection !== 'new'
            ? { id: addressSelection }
            : {
                ...addressForm,
              },
        appointment: appointmentForm,
        // A hand-typed time IS the admin override the picker promises — after
        // hours, weekends, or stacked on a full day. The server's conflict
        // guard exists for the silent case (a job that grew past the slot it
        // was given), not to overrule a deliberate choice.
        allow_conflict: allowConflict || useCustomTime,
        promo_code: selectedPromoCode || null,
        discount_amount: selectedPromoCode
          ? 0
          : Math.max(0, Number(discount || 0)),
        lead_source_key: leadSource.trim() || null,
        lead_source_detail: leadSourceDetail.trim() || null,
        is_commercial: isCommercial,
        line_items: pricedLineItems.map((item) => ({
          service_catalog_item_id: item.service_catalog_item_id || null,
          name_snapshot: item.name_snapshot,
          quantity: Number(item.quantity || 1),
          unit_price: Number(item.unit_price || 0),
          duration_minutes: Number(item.duration_minutes || 0),
          buffer_minutes: Number(item.buffer_minutes || 0),
        })),
      }

      const response = await fetch('/api/admin/ops/appointments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const result = await response.json()
      if (!response.ok) {
        if (response.status === 409 && result.code === 'appointment_conflict') {
          // Not a dead end: show what it runs into and let the admin book
          // through it.
          setConflictOverride(
            result.error || 'That time is already spoken for.',
          )
          return
        }
        throw new Error(result.error || 'Failed to create job')
      }

      // Land on the schedule at the booked day so the new job is visible in
      // context with the day's other jobs (and its start/stop can be tweaked).
      router.push(`/admin/operations?date=${appointmentForm.appointment_date}`)
      router.refresh()
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : 'Failed to create job',
      )
    } finally {
      setSaving(false)
    }
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (estimateMode) return
    await submitBooking(false)
  }

  useEffect(() => {
    async function loadAvailableTimes() {
      if (
        estimateMode ||
        !appointmentForm.appointment_date ||
        requiredMinutesForCurrentSelection <= 0
      ) {
        setAvailableSlots([])
        return
      }
      setLoadingSlots(true)
      try {
        const searchParams = new URLSearchParams({
          date: appointmentForm.appointment_date,
          required_minutes: String(requiredMinutesForCurrentSelection),
        })
        if (appointmentForm.assigned_staff_user_id) {
          searchParams.set(
            'staff_user_id',
            appointmentForm.assigned_staff_user_id,
          )
        }
        const response = await fetch(
          `/api/admin/ops/slots?${searchParams.toString()}`,
          { cache: 'no-store' },
        )
        const result = await response.json()
        if (!response.ok) {
          throw new Error(result.error || 'Failed to load available slots')
        }
        const slots: Array<{ start_time: string; end_time: string }> =
          Array.isArray(result.slots) ? result.slots : []
        setAvailableSlots(slots)
        if (slots.length === 0) {
          // Nothing on this day is long enough for the job as currently
          // priced. Flipping to custom time silently used to leave the start
          // time the admin picked when the job was smaller still selected —
          // that's how a 4-hour job ended up on top of an 11 AM appointment.
          // Say so out loud; the server also refuses the overlap now.
          setUseCustomTime(true)
          setSlotWarning(
            `No ${requiredMinutesForCurrentSelection / 60}-hour opening left on ${appointmentForm.appointment_date}. Pick another day, or set a time by hand knowing it will overlap.`,
          )
          return
        }
        setSlotWarning(null)

        // Snap to the first opening only when the admin is picking from the
        // grid. A time typed by hand is an override — reassigning the tech or
        // editing services used to silently drag a 6:00 PM job back to 9:00 AM.
        setAppointmentForm((current) => {
          const nextStart = resolveSelectedStartTime({
            slots,
            currentStartTime: current.start_time,
            useCustomTime: useCustomTimeRef.current,
          })
          return nextStart === current.start_time
            ? current
            : { ...current, start_time: nextStart }
        })
      } catch (slotError) {
        setError(
          slotError instanceof Error
            ? slotError.message
            : 'Failed to load available slots',
        )
      } finally {
        setLoadingSlots(false)
      }
    }

    void loadAvailableTimes()
  }, [
    estimateMode,
    appointmentForm.appointment_date,
    appointmentForm.assigned_staff_user_id,
    requiredMinutesForCurrentSelection,
  ])

  return (
    <div className="space-y-6">
      {serviceConcernId ? (
        <Card className="border-blue-500/30 bg-blue-500/10 p-4 text-sm">
          <div className="font-semibold text-blue-200">
            Scheduling an approved warranty return
          </div>
          <p className="text-muted-foreground mt-1">
            The customer, original address, $0 warranty line, and original lead
            attribution are linked to the concern. You choose the technician,
            day, start time, and work duration below.
          </p>
          {warrantyPrefillLoading ? (
            <p className="mt-2 flex items-center gap-2 text-blue-200">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading original job…
            </p>
          ) : warrantyConcern ? (
            <p className="mt-2 text-xs text-blue-200">
              Concern:{' '}
              {WARRANTY_CATEGORY_LABELS[warrantyConcern.category] ||
                'Service concern'}
            </p>
          ) : null}
        </Card>
      ) : null}
      {error ? (
        <Card className="border-destructive/30 bg-destructive/10 text-destructive p-4 text-sm">
          {error}
        </Card>
      ) : null}

      {conflictOverride && !estimateMode ? (
        <Card className="border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-300">
          <p>{conflictOverride}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => void submitBooking(true)}
            >
              {saving ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Booking...
                </>
              ) : (
                'Book it anyway'
              )}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={() => setConflictOverride(null)}
            >
              Pick another time
            </Button>
          </div>
        </Card>
      ) : null}

      <form className="grid gap-6" onSubmit={handleSubmit}>
        <fieldset
          disabled={estimateBusy}
          className="mx-auto w-full max-w-4xl min-w-0 space-y-6"
        >
          <Card
            className={`border-border/60 bg-card/80 p-5 shadow-sm backdrop-blur ${
              serviceConcernId ? 'hidden' : ''
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold">
                  Repeat a Customer&apos;s Job
                </h2>
                <p className="text-muted-foreground mt-1 text-sm">
                  Look up a returning customer to reuse a past job — or start
                  fresh below.
                </p>
              </div>
              <Badge variant="outline">${totalQuote.toFixed(2)} quote</Badge>
            </div>

            <div className="mt-4">
              <Label htmlFor="customer-lookup">Find customer</Label>
              <div className="relative">
                <Search className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
                <Input
                  id="customer-lookup"
                  className="pl-9"
                  value={customerQuery}
                  onChange={(event) => setCustomerQuery(event.target.value)}
                  placeholder="Search by name, business, phone, or email"
                />
              </div>
              {searchingCustomers ? (
                <div className="text-muted-foreground mt-2 flex items-center gap-2 text-sm">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Searching customers...
                </div>
              ) : null}
              {customerResults.length > 0 ? (
                <div
                  className={`overflow-hidden transition-all ease-out ${
                    resultsCollapsed
                      ? 'pointer-events-none max-h-0 opacity-0 delay-150 duration-300'
                      : 'max-h-[640px] opacity-100 duration-200'
                  }`}
                >
                  <div className="mt-3 grid gap-2">
                    {customerResults.map((customer) => (
                      <button
                        key={customer.id}
                        type="button"
                        className={`rounded-2xl border p-3 text-left transition ${
                          selectedCustomer?.id === customer.id
                            ? 'border-primary bg-primary/5'
                            : 'border-border/60 bg-background/70 hover:bg-muted/60'
                        }`}
                        onClick={() => handleSelectCustomer(customer)}
                      >
                        <div className="font-medium">
                          {customer.business_name || customer.full_name}
                        </div>
                        <div className="text-muted-foreground mt-1 text-sm">
                          {customer.full_name} · {customer.phone}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              {selectedCustomer && resultsCollapsed ? (
                <button
                  type="button"
                  onClick={() => setResultsCollapsed(false)}
                  className="text-muted-foreground hover:text-foreground mt-2 inline-flex items-center gap-2 text-sm transition"
                >
                  <Check className="text-primary h-4 w-4" />
                  Using{' '}
                  <span className="text-foreground font-medium">
                    {selectedCustomer.business_name ||
                      selectedCustomer.full_name}
                  </span>
                  {customerResults.length > 1 ? (
                    <span className="text-muted-foreground/70">
                      · tap to change
                    </span>
                  ) : null}
                </button>
              ) : null}
            </div>

            {selectedCustomer ? (
              <div className="border-border/60 mt-5 border-t pt-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Previous jobs</h3>
                  {pastJobsLoading ? (
                    <Loader2 className="text-muted-foreground h-4 w-4 animate-spin" />
                  ) : null}
                </div>
                {!pastJobsLoading && pastJobs.length === 0 ? (
                  <p className="text-muted-foreground mt-2 text-sm">
                    No completed jobs on file for this customer yet — build the
                    job below.
                  </p>
                ) : null}
                {pastJobs.length > 0 ? (
                  <div className="mt-3 grid gap-2">
                    {pastJobs.map((job) => (
                      <button
                        key={job.id}
                        type="button"
                        onClick={() => handleUsePastJob(job)}
                        className={`rounded-2xl border p-3 text-left transition ${
                          appliedPastJobId === job.id
                            ? 'border-emerald-400/70 bg-emerald-400/10'
                            : 'border-border/60 bg-background/70 hover:bg-muted/60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="font-medium">
                            {formatPastJobDate(job.appointment_date)}
                          </div>
                          <div className="text-sm font-semibold">
                            ${job.total.toFixed(2)}
                          </div>
                        </div>
                        <div className="text-muted-foreground mt-1 text-sm">
                          {summarizePastJob(job)}
                        </div>
                        {job.address ? (
                          <div className="text-muted-foreground/80 mt-0.5 text-xs">
                            {job.address.street_1}, {job.address.city}
                          </div>
                        ) : null}
                        {appliedPastJobId === job.id ? (
                          <div className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-emerald-500">
                            <Check className="h-3 w-3" /> Loaded into the job
                            below
                          </div>
                        ) : null}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </Card>

          <Card
            ref={jobDetailsRef}
            className={`border-border/60 bg-card/80 scroll-mt-4 p-5 shadow-sm backdrop-blur ${
              serviceConcernId ? 'hidden' : ''
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-semibold">Job Details + Pricing</h3>
                <p className="text-muted-foreground mt-1 text-sm">
                  Choose a category, tap plus/minus for quantities, then adjust
                  price if needed.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setLineItems((current) => [
                    ...current,
                    {
                      client_id: crypto.randomUUID(),
                      service_catalog_item_id: '',
                      name_snapshot: '',
                      quantity: '1',
                      unit_price: '',
                      duration_minutes: 0,
                      buffer_minutes: 0,
                    },
                  ])
                }
              >
                <Plus className="mr-2 h-4 w-4" />
                Add Custom Line
              </Button>
            </div>

            <div className="mt-4 space-y-4">
              <ServiceCategoryPicker
                categories={categories}
                services={services}
                value={selectedCategory}
                onChange={setSelectedCategory}
              />

              <div
                key={`job-items-${populateKey}`}
                className="animate-in fade-in-50 slide-in-from-top-1 space-y-4 duration-500"
              >
                <div className="grid gap-2">
                  {servicesInSelectedCategory.map((service) => {
                    const matchingLines = lineItems.filter(
                      (item) => item.service_catalog_item_id === service.id,
                    )
                    const hasSeparateLines = matchingLines.length > 1
                    const quantity = matchingLines.reduce(
                      (sum, item) => sum + Number(item.quantity || 0),
                      0,
                    )
                    const lineSubtotal = matchingLines.reduce(
                      (sum, item) =>
                        sum +
                        serviceLineTotal(
                          item,
                          Number(item.quantity || 0),
                          Number(item.unit_price || 0),
                        ),
                      0,
                    )
                    return (
                      <div
                        key={service.id}
                        className="border-border/60 bg-background/70 flex flex-wrap items-center gap-3 rounded-2xl border px-3 py-2"
                      >
                        <div className="flex min-w-0 flex-[1_1_12rem] items-center gap-3">
                          <ServicePhoto
                            name={service.name}
                            slug={service.slug}
                            category={service.category}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="font-medium">{service.name}</div>
                            <div className="text-muted-foreground text-xs">
                              {service.base_price !== null
                                ? `$${Number(service.base_price).toFixed(2)} ${isAreaUnit(service.pricing_unit) ? 'per sq ft' : 'each'}`
                                : 'Set price manually'}
                            </div>
                            {hasSeparateLines ? (
                              <p className="text-muted-foreground text-xs">
                                Edit each area in the lines below.
                              </p>
                            ) : null}
                            {quantity > 0 ? (
                              <div className="text-xs font-semibold">
                                Running line total: ${lineSubtotal.toFixed(2)}
                              </div>
                            ) : null}
                          </div>
                        </div>
                        <div className="ml-auto flex shrink-0 items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            onClick={() =>
                              upsertLineItemQuantity(service, quantity - 1)
                            }
                            disabled={hasSeparateLines}
                          >
                            <Minus className="h-4 w-4" />
                          </Button>
                          <Input
                            type="number"
                            min="0"
                            step="1"
                            value={String(quantity)}
                            aria-label={`${service.name} quantity`}
                            disabled={hasSeparateLines}
                            className="h-9 w-20 text-center font-semibold tabular-nums"
                            onChange={(event) => {
                              const nextQuantity = Number(
                                event.target.value || 0,
                              )
                              if (
                                Number.isFinite(nextQuantity) &&
                                nextQuantity >= 0
                              ) {
                                upsertLineItemQuantity(service, nextQuantity)
                              }
                            }}
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            onClick={() =>
                              upsertLineItemQuantity(service, quantity + 1)
                            }
                            disabled={hasSeparateLines}
                          >
                            <Plus className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    )
                  })}
                </div>

                {reorderLines.status}
                {lineItems.map((item, index) => {
                  const service = servicesById.get(item.service_catalog_item_id)
                  return (
                    <div
                      key={item.client_id}
                      {...reorderLines.cardProps(item.client_id)}
                      className="border-border/60 bg-background/70 relative rounded-2xl border p-4 pr-12"
                    >
                      {reorderLines.handle(
                        item.client_id,
                        index,
                        item.name_snapshot,
                      )}
                      <div className="flex items-start gap-3">
                        <ServicePhoto
                          name={service?.name || item.name_snapshot}
                          slug={service?.slug}
                          category={service?.category}
                        />
                        <div className="grid min-w-0 flex-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
                          <div>
                            <Label htmlFor={`service-${index}`}>Service</Label>
                            <select
                              id={`service-${index}`}
                              className="border-input bg-background h-10 w-full rounded-md border px-3 text-sm"
                              value={item.service_catalog_item_id}
                              onChange={(event) =>
                                handleLineItemChange(
                                  index,
                                  'service_catalog_item_id',
                                  event.target.value,
                                )
                              }
                            >
                              <option value="">Select service</option>
                              {services.map((service) => (
                                <option key={service.id} value={service.id}>
                                  {service.name}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <Label htmlFor={`name-${index}`}>
                              Display Name
                            </Label>
                            <Input
                              id={`name-${index}`}
                              value={item.name_snapshot}
                              onChange={(event) =>
                                handleLineItemChange(
                                  index,
                                  'name_snapshot',
                                  event.target.value,
                                )
                              }
                            />
                          </div>
                          <div>
                            <Label htmlFor={`qty-${index}`}>Quantity</Label>
                            <Input
                              id={`qty-${index}`}
                              type="number"
                              value={item.quantity}
                              onChange={(event) =>
                                handleLineItemChange(
                                  index,
                                  'quantity',
                                  event.target.value,
                                )
                              }
                            />
                          </div>
                          <div>
                            <Label htmlFor={`price-${index}`}>Unit Price</Label>
                            <Input
                              id={`price-${index}`}
                              type="number"
                              step="0.01"
                              value={item.unit_price}
                              onChange={(event) =>
                                handleLineItemChange(
                                  index,
                                  'unit_price',
                                  event.target.value,
                                )
                              }
                            />
                          </div>
                        </div>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            setLineItems((current) => {
                              const sourceIndex = current.findIndex(
                                (line) => line.client_id === item.client_id,
                              )
                              const copy = {
                                ...current[sourceIndex],
                                client_id: crypto.randomUUID(),
                              }
                              return [
                                ...current.slice(0, sourceIndex + 1),
                                copy,
                                ...current.slice(sourceIndex + 1),
                              ]
                            })
                          }
                        >
                          <Copy className="mr-2 h-4 w-4" />
                          Duplicate Line
                        </Button>
                        {lineItems.length > 1 ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              setLineItems((current) =>
                                current.filter(
                                  (_, itemIndex) => itemIndex !== index,
                                ),
                              )
                            }
                          >
                            <Trash2 className="mr-2 h-4 w-4" />
                            Remove Line
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            {minimumApplies && servicesSubtotal > 0 ? (
              <div className="border-border/60 bg-background/70 mt-4 rounded-2xl border p-4">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <Label htmlFor="minimum-adjustment">
                      Minimum Dispatch Adjustment ($)
                    </Label>
                    <p
                      id="minimum-adjustment-help"
                      className="text-muted-foreground mt-1 text-xs"
                    >
                      {minimumOverride === null
                        ? `Automatically adjusts to the $${MINIMUM_JOB_TOTAL} minimum before discounts as services change.`
                        : 'Custom adjustment. Set to 0 to book below the minimum.'}
                    </p>
                  </div>
                  <Input
                    id="minimum-adjustment"
                    type="number"
                    min="0"
                    step="0.01"
                    className="h-11 w-28"
                    aria-describedby="minimum-adjustment-help"
                    value={minimumOverride ?? minimumAdjustment.toFixed(2)}
                    onChange={(event) => setMinimumOverride(event.target.value)}
                  />
                </div>
                {minimumOverride !== null ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="mt-3 min-h-11"
                    onClick={() => setMinimumOverride(null)}
                  >
                    Use automatic minimum
                  </Button>
                ) : null}
              </div>
            ) : null}

            <div className="border-border/60 bg-background/80 mt-4 rounded-2xl border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold">Running Quote</div>
                  <div className="text-muted-foreground text-xs">
                    {totalSelectedUnits} selected item
                    {totalSelectedUnits === 1 ? '' : 's'}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  {discountAmount > 0 ? (
                    <div className="text-sm text-slate-500 tabular-nums line-through">
                      ${subtotalQuote.toFixed(2)}
                    </div>
                  ) : null}
                  <div className="text-xl font-bold">
                    ${totalQuote.toFixed(2)}
                  </div>
                </div>
              </div>
              <div className="border-border/60 mt-3 rounded-xl border p-3">
                <Button
                  type="button"
                  variant="ghost"
                  className="h-auto w-full justify-between gap-3 p-0 hover:bg-transparent"
                  aria-expanded={couponCodesOpen}
                  aria-controls="new-job-coupon-codes"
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
                  <div id="new-job-coupon-codes">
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
                          : promoMessage}
                      </p>
                    ) : null}
                    <div className="mt-3 flex items-center gap-2 border-t pt-3">
                      <label
                        htmlFor="new-job-discount"
                        className="text-sm whitespace-nowrap text-slate-500"
                      >
                        Custom discount ($)
                      </label>
                      <input
                        id="new-job-discount"
                        type="number"
                        min="0"
                        step="0.01"
                        value={discount}
                        onChange={(e) => {
                          setSelectedPromoCode('')
                          setDiscount(e.target.value)
                        }}
                        className="border-input bg-background h-8 w-24 rounded-md border px-2 text-right text-sm"
                      />
                    </div>
                  </div>
                ) : null}
              </div>
              {unpricedLineItems > 0 ? (
                <p className="text-muted-foreground mt-2 text-xs">
                  {unpricedLineItems} selected service
                  {unpricedLineItems === 1 ? ' has' : 's have'} no price yet.
                </p>
              ) : null}
            </div>
          </Card>

          {!serviceConcernId && !isCommercial ? (
            <ResidentialEstimatePanel
              estimateMode={estimateMode}
              onModeChange={(value) => {
                setEstimateRequested(value)
                setError(null)
                setConflictOverride(null)
              }}
              input={{
                customer_id: bookingCustomerId,
                customer: customerForm,
                address:
                  addressSelection !== 'new'
                    ? { id: addressSelection }
                    : addressForm,
                promo_code: selectedPromoCode || null,
                discount_amount: selectedPromoCode ? 0 : discountAmount,
                line_items: pricedLineItems
                  .filter((item) => Number(item.quantity) > 0)
                  .map((item) => ({
                    service_catalog_item_id:
                      item.service_catalog_item_id || null,
                    name_snapshot: item.name_snapshot,
                    quantity: Number(item.quantity),
                    unit_price: Number(item.unit_price || 0),
                  })),
              }}
              onEmailChange={(email) =>
                setCustomerForm((current) => ({ ...current, email }))
              }
              onNameChange={(first_name) =>
                setCustomerForm((current) => ({ ...current, first_name }))
              }
              disabled={saving || loading || promoPreviewLoading}
              onBusyChange={setEstimateBusy}
            />
          ) : null}

          {!estimateMode ? (
            <Card className="border-border/60 bg-card/80 p-5 shadow-sm backdrop-blur">
              <h3 className="text-lg font-semibold">Schedule</h3>

              {serviceConcernId ? (
                <div className="mt-4">
                  <Label htmlFor="warranty-duration">On-site work time</Label>
                  <select
                    id="warranty-duration"
                    className="border-input bg-background mt-1 h-10 w-full rounded-md border px-3 text-sm"
                    value={warrantyDurationMinutes}
                    onChange={(event) =>
                      setWarrantyDurationMinutes(Number(event.target.value))
                    }
                  >
                    <option value={60}>1 hour</option>
                    <option value={90}>1½ hours</option>
                    <option value={120}>2 hours</option>
                    <option value={180}>3 hours</option>
                    <option value={240}>4 hours</option>
                  </select>
                  <p className="text-muted-foreground mt-1 text-xs">
                    Warranty returns default to one hour. Choose a longer visit
                    only when the work needs it.
                  </p>
                </div>
              ) : null}

              <div className="mt-4">
                <Label htmlFor="appointment-tech">Assigned Technician</Label>
                <select
                  id="appointment-tech"
                  className="border-input bg-background mt-1 h-10 w-full rounded-md border px-3 text-sm"
                  value={appointmentForm.assigned_staff_user_id}
                  onChange={(event) =>
                    setAppointmentForm((current) => ({
                      ...current,
                      assigned_staff_user_id: event.target.value,
                    }))
                  }
                >
                  {staffMembers.map((staff) => (
                    <option key={staff.id} value={staff.id}>
                      {staff.display_name}
                    </option>
                  ))}
                  {staffMembers.length === 0 && (
                    <option value="">Loading...</option>
                  )}
                </select>
              </div>

              {slotWarning && (
                <p className="mt-4 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-400">
                  {slotWarning}
                </p>
              )}

              <div className="mt-4">
                <DayTimePicker
                  selectedDate={appointmentForm.appointment_date}
                  onSelectDate={(dateKey) =>
                    setAppointmentForm((current) => ({
                      ...current,
                      appointment_date: dateKey,
                    }))
                  }
                  selectedTime={appointmentForm.start_time}
                  onSelectTime={(time) =>
                    setAppointmentForm((current) => ({
                      ...current,
                      start_time: time,
                    }))
                  }
                  appointments={selectedDayAppointments}
                  availableSlots={availableSlots}
                  requiredMinutes={requiredMinutesForCurrentSelection}
                  serviceMinutes={serviceMinutesForCurrentSelection}
                  bufferMinutes={bufferMinutesForCurrentSelection}
                  loadingSlots={loadingSlots}
                  useCustomTime={useCustomTime}
                  onToggleCustomTime={() => setUseCustomTime((v) => !v)}
                  staffClosed={selectedStaffClosedForDay}
                  staffUserId={appointmentForm.assigned_staff_user_id}
                />
              </div>

              <div className="mt-5 grid gap-3 md:grid-cols-2">
                <div>
                  <Label htmlFor="lead-source">
                    Lead Source {serviceConcernId ? '(from original job)' : '*'}
                  </Label>
                  <select
                    id="lead-source"
                    className="border-input bg-background mt-1 h-10 w-full rounded-md border px-3 text-sm"
                    value={leadSource}
                    disabled={Boolean(serviceConcernId)}
                    onChange={(event) => {
                      setLeadSourceOverride(event.target.value)
                      setLeadSourceDetail('')
                    }}
                  >
                    <option value="">— Select source —</option>
                    {leadSourceOptions.map((option) => (
                      <option key={option.key} value={option.value}>
                        {option.customer_label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-end">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isCommercial}
                    onClick={() => setIsCommercial((v) => !v)}
                    className={`flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left text-sm transition-colors ${
                      isCommercial
                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-100'
                        : 'border-input bg-background'
                    }`}
                  >
                    <span>
                      <span className="font-medium">Commercial account</span>
                      <span className="text-muted-foreground mt-0.5 block text-xs">
                        Not a marketing lead — rolls into Commercial revenue
                      </span>
                    </span>
                    <span
                      className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors ${
                        isCommercial ? 'bg-amber-500' : 'bg-muted'
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                          isCommercial ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </span>
                  </button>
                </div>
                {!serviceConcernId && selectedLeadSource?.requires_detail ? (
                  <div>
                    <Label htmlFor="lead-source-detail">
                      {selectedLeadSource.detail_label || 'Lead Source Detail'}{' '}
                      *
                    </Label>
                    <Input
                      id="lead-source-detail"
                      className="mt-1"
                      value={leadSourceDetail}
                      onChange={(event) =>
                        setLeadSourceDetail(event.target.value)
                      }
                    />
                  </div>
                ) : null}
                <label className="flex cursor-pointer items-center gap-2 text-sm md:col-span-2">
                  <input
                    type="checkbox"
                    checked={appointmentForm.expects_gift_card}
                    onChange={(event) =>
                      setAppointmentForm((current) => ({
                        ...current,
                        expects_gift_card: event.target.checked,
                      }))
                    }
                    className="size-4 accent-emerald-700"
                  />
                  Paying with a gift card
                </label>
                <div className="md:col-span-2">
                  <Label htmlFor="internal-notes">Internal Notes</Label>
                  <Textarea
                    id="internal-notes"
                    className="mt-1"
                    value={appointmentForm.internal_notes}
                    onChange={(event) =>
                      setAppointmentForm((current) => ({
                        ...current,
                        internal_notes: event.target.value,
                      }))
                    }
                    placeholder="Crew notes, quoting details, access reminders"
                  />
                </div>
              </div>
            </Card>
          ) : null}

          <Card className="border-border/60 bg-card/80 p-5 shadow-sm backdrop-blur">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-semibold">
                  Customer{estimateMode ? ' (optional)' : ''}
                </h3>
                <p className="text-muted-foreground mt-1 text-sm">
                  Auto-filled from the lookup above — or enter a new customer
                  here.
                </p>
              </div>
            </div>

            <div className="mt-4 space-y-4">
              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <Label htmlFor="first-name">
                    First Name{estimateMode ? '' : ' *'}
                  </Label>
                  <Input
                    id="first-name"
                    value={customerForm.first_name}
                    onChange={(event) =>
                      setCustomerForm((current) => ({
                        ...current,
                        first_name: event.target.value,
                      }))
                    }
                  />
                </div>
                <div>
                  <Label htmlFor="last-name">
                    Last Name{estimateMode ? '' : ' *'}
                  </Label>
                  <Input
                    id="last-name"
                    value={customerForm.last_name}
                    onChange={(event) =>
                      setCustomerForm((current) => ({
                        ...current,
                        last_name: event.target.value,
                      }))
                    }
                  />
                </div>
                <div>
                  <Label htmlFor="business-name">Business Name</Label>
                  <Input
                    id="business-name"
                    value={customerForm.business_name}
                    onChange={(event) => {
                      const value = event.target.value
                      setCustomerForm((current) => ({
                        ...current,
                        business_name: value,
                      }))
                      if (value.trim()) setIsCommercial(true)
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="customer-phone">
                    Phone{estimateMode ? '' : ' *'}
                  </Label>
                  <Input
                    id="customer-phone"
                    value={customerForm.phone}
                    onChange={(event) => {
                      setCustomerForm((current) => ({
                        ...current,
                        phone: event.target.value,
                      }))
                      setCouponTextChoice(null)
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="customer-email">Email *</Label>
                  <Input
                    id="customer-email"
                    type="email"
                    value={customerForm.email}
                    onChange={(event) =>
                      setCustomerForm((current) => ({
                        ...current,
                        email: event.target.value,
                      }))
                    }
                  />
                </div>
                {!estimateMode && (
                  <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2 md:col-span-2">
                    <legend className="sr-only">Coupon texts</legend>
                    <span className="text-sm font-medium">
                      Coupon texts <span className="text-muted-foreground">(optional)</span>
                    </span>
                    {(['yes', 'no'] as const).map((choice) => (
                      <label key={choice} className="flex cursor-pointer items-center gap-2 text-sm">
                        <input
                          type="radio"
                          name="phone-booking-coupon-texts"
                          value={choice}
                          checked={couponTextChoice === choice}
                          onChange={() => setCouponTextChoice(choice)}
                          className="h-4 w-4 accent-green-600"
                        />
                        {choice === 'yes' ? 'Yes' : 'No'}
                      </label>
                    ))}
                  </fieldset>
                )}
                <div className="md:col-span-2">
                  <Label htmlFor="customer-notes">Customer Notes</Label>
                  <Textarea
                    id="customer-notes"
                    value={customerForm.notes}
                    onChange={(event) =>
                      setCustomerForm((current) => ({
                        ...current,
                        notes: event.target.value,
                      }))
                    }
                    placeholder="General customer notes"
                  />
                </div>
              </div>
            </div>
          </Card>

          <Card className="border-border/60 bg-card/80 p-5 shadow-sm backdrop-blur">
            <div>
              <h3 className="text-lg font-semibold">
                Service Address{estimateMode ? ' (optional)' : ''}
              </h3>
              <p className="text-muted-foreground mt-1 text-sm">
                Select an existing property or add another address for this
                customer.
              </p>
            </div>

            {selectedCustomer?.ops_service_addresses?.length ? (
              <div className="mt-4">
                <Label htmlFor="saved-address">Saved Addresses</Label>
                <select
                  id="saved-address"
                  className="border-input bg-background mt-1 h-10 w-full rounded-md border px-3 text-sm"
                  value={addressSelection}
                  onChange={(event) =>
                    handleAddressSelectionChange(event.target.value)
                  }
                >
                  {selectedCustomer.ops_service_addresses.map((address) => (
                    <option key={address.id} value={address.id}>
                      {(address.label || 'Service Address') +
                        ` · ${address.street_1}, ${address.city}`}
                    </option>
                  ))}
                  <option value="new">Add another address</option>
                </select>
              </div>
            ) : null}

            {addressSelection !== 'new' ? (
              <div className="mt-3 rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3 text-sm">
                <div className="font-medium">
                  Using saved address for this job
                </div>
                <div className="mt-1 text-emerald-100/90">
                  {addressForm.street_1}
                  {addressForm.street_2
                    ? `, ${addressForm.street_2}`
                    : ''}, {addressForm.city}, {addressForm.state}{' '}
                  {addressForm.zip_code}
                </div>
                <div className="mt-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => handleAddressSelectionChange('new')}
                  >
                    Use New Address Instead
                  </Button>
                </div>
              </div>
            ) : null}

            {addressSelection === 'new' ? (
              <div className="mt-4 space-y-4">
                <Card className="p-4">
                  <h4 className="text-sm font-semibold">Search address</h4>
                  <p className="text-muted-foreground mt-1 text-xs">
                    Optional. Suggestions are Colorado only (service area). Type
                    and pick a match to autofill the fields below, or skip and
                    use manual entry.
                  </p>
                  <div className="relative mt-3">
                    <Label htmlFor="address-lookup" className="sr-only">
                      Search address
                    </Label>
                    <Input
                      id="address-lookup"
                      autoComplete="off"
                      value={addrSearchQuery}
                      placeholder="Search street, city, or full address…"
                      onChange={(event) => {
                        const q = event.target.value
                        setAddrSearchQuery(q)
                        if (addrDebounceRef.current)
                          clearTimeout(addrDebounceRef.current)
                        if (q.length < 3) {
                          setAddrSuggestions([])
                          return
                        }
                        addrDebounceRef.current = setTimeout(async () => {
                          setAddrLoading(true)
                          try {
                            const res = await fetch(
                              `/api/admin/ops/address-suggest?q=${encodeURIComponent(q)}`,
                              { cache: 'no-store' },
                            )
                            if (!res.ok) {
                              setAddrSuggestions([])
                              return
                            }
                            const data = (await res.json()) as {
                              suggestions?: Array<{
                                label: string
                                street: string
                                city: string
                                state: string
                                zip: string
                              }>
                            }
                            setAddrSuggestions(data.suggestions ?? [])
                          } catch {
                            setAddrSuggestions([])
                          } finally {
                            setAddrLoading(false)
                          }
                        }, 320)
                      }}
                      onFocus={cancelAddrSuggestionDismiss}
                      onBlur={scheduleDismissAddrSuggestions}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          event.preventDefault()
                          dismissAddrSuggestions()
                        }
                      }}
                    />
                    {addrLoading ? (
                      <Loader2 className="text-muted-foreground absolute top-2.5 right-3 h-4 w-4 animate-spin" />
                    ) : null}
                    {addrSuggestions.length > 0 ? (
                      <ul
                        className="border-border bg-card absolute z-50 mt-1 w-full overflow-hidden rounded-xl border shadow-lg"
                        role="listbox"
                      >
                        {addrSuggestions.map((s, i) => (
                          <li key={i}>
                            <button
                              type="button"
                              className="hover:bg-accent w-full px-4 py-2.5 text-left text-sm"
                              onMouseDown={(event) => {
                                event.preventDefault()
                                setAddressForm((current) => ({
                                  ...current,
                                  street_1: s.street,
                                  city: s.city || current.city,
                                  state:
                                    s.state && s.state.length === 2
                                      ? s.state.toUpperCase()
                                      : current.state,
                                  zip_code: s.zip || current.zip_code,
                                }))
                                dismissAddrSuggestions()
                              }}
                            >
                              {s.label}
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                </Card>

                <Card className="p-4">
                  <h4 className="text-sm font-semibold">Manual entry</h4>
                  <p className="text-muted-foreground mt-1 text-xs">
                    This is what gets saved on the job. You can type from
                    scratch or fix any field after using search above.
                  </p>
                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                    <div>
                      <Label htmlFor="address-label">Label</Label>
                      <Input
                        id="address-label"
                        value={addressForm.label}
                        onChange={(event) =>
                          setAddressForm((current) => ({
                            ...current,
                            label: event.target.value,
                          }))
                        }
                      />
                    </div>
                    <div className="md:col-span-2">
                      <Label htmlFor="street-1">
                        Street{estimateMode ? '' : ' *'}
                      </Label>
                      <Input
                        id="street-1"
                        autoComplete="street-address"
                        value={addressForm.street_1}
                        placeholder="e.g. 15778 Long Valley Dr"
                        onChange={(event) =>
                          setAddressForm((current) => ({
                            ...current,
                            street_1: event.target.value,
                          }))
                        }
                      />
                    </div>
                    <div>
                      <Label htmlFor="street-2">Unit / Street 2</Label>
                      <Input
                        id="street-2"
                        value={addressForm.street_2}
                        onChange={(event) =>
                          setAddressForm((current) => ({
                            ...current,
                            street_2: event.target.value,
                          }))
                        }
                      />
                    </div>
                    <div>
                      <Label htmlFor="gate-code">Gate Code</Label>
                      <Input
                        id="gate-code"
                        value={addressForm.gate_code}
                        onChange={(event) =>
                          setAddressForm((current) => ({
                            ...current,
                            gate_code: event.target.value,
                          }))
                        }
                      />
                    </div>
                    <div>
                      <Label htmlFor="city">
                        City{estimateMode ? '' : ' *'}
                      </Label>
                      <CityQuickPick
                        className="mt-1.5 mb-2"
                        value={addressForm.city}
                        onPick={(picked) =>
                          setAddressForm((current) => ({
                            ...current,
                            city: picked.city,
                            state: picked.state,
                            zip_code: nextZipForCityPick(
                              current.zip_code,
                              picked,
                            ),
                          }))
                        }
                        zipValue={addressForm.zip_code}
                        onPickZip={(zip) =>
                          setAddressForm((current) => ({
                            ...current,
                            zip_code: zip,
                          }))
                        }
                      />
                      <Input
                        id="city"
                        value={addressForm.city}
                        placeholder="Or type another city"
                        onChange={(event) =>
                          setAddressForm((current) => ({
                            ...current,
                            city: event.target.value,
                          }))
                        }
                      />
                    </div>
                    <div>
                      <Label htmlFor="state">
                        State{estimateMode ? '' : ' *'}
                      </Label>
                      <Input
                        id="state"
                        value={addressForm.state}
                        onChange={(event) =>
                          setAddressForm((current) => ({
                            ...current,
                            state: event.target.value,
                          }))
                        }
                      />
                    </div>
                    <div>
                      <Label htmlFor="zip-code">
                        Zip{estimateMode ? '' : ' *'}
                      </Label>
                      <Input
                        id="zip-code"
                        value={addressForm.zip_code}
                        onChange={(event) =>
                          setAddressForm((current) => ({
                            ...current,
                            zip_code: event.target.value,
                          }))
                        }
                      />
                    </div>
                    <div className="md:col-span-2">
                      <Label htmlFor="address-notes">Access Notes</Label>
                      <Textarea
                        id="address-notes"
                        value={addressForm.notes}
                        onChange={(event) =>
                          setAddressForm((current) => ({
                            ...current,
                            notes: event.target.value,
                          }))
                        }
                        placeholder="Gate codes, parking, lockbox, property manager instructions"
                      />
                    </div>
                  </div>
                </Card>
              </div>
            ) : null}
          </Card>

          <div className="flex flex-wrap gap-2">
            {!estimateMode ? (
              <Button
                type="submit"
                disabled={saving || loading || warrantyPrefillLoading}
              >
                {saving ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : null}
                {serviceConcernId ? 'Schedule Warranty Return' : 'Save Job'}
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  document
                    .getElementById('email-estimate')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }
              >
                Back to estimate email
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                router.push(
                  serviceConcernId
                    ? '/admin/operations/service-concerns'
                    : '/admin/operations',
                )
              }
            >
              Cancel
            </Button>
          </div>

          {/*
            Opaque background (no backdrop-blur): a sticky element with
            backdrop-blur caches its composited layer on mobile Safari and
            paints stale totals even though the underlying state is correct.
            The key on the inner row forces a fresh repaint whenever the totals
            change, so the number can never go stale.
          */}
          <Card className="border-border/60 bg-card sticky bottom-20 z-20 p-3 shadow-lg sm:bottom-3">
            <div
              key={`quick-quote-${totalSelectedUnits}-${totalQuote.toFixed(2)}`}
              className="flex items-center justify-between gap-3"
            >
              <div>
                <p className="text-muted-foreground text-xs font-medium uppercase">
                  Quick Quote
                </p>
                <p className="text-sm">
                  {totalSelectedUnits} selected · Tap items above for instant
                  total
                </p>
              </div>
              <div className="text-2xl font-bold tabular-nums">
                ${totalQuote.toFixed(2)}
              </div>
            </div>
          </Card>
        </fieldset>
      </form>
    </div>
  )
}
