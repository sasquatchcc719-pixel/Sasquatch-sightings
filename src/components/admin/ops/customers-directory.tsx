'use client'

import Link from 'next/link'
import Image from 'next/image'
import { useEffect, useState } from 'react'
import {
  Briefcase,
  Ban,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  DollarSign,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  MessageSquarePlus,
  Pencil,
  Phone,
  Search,
  UserRound,
} from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { CityQuickPick } from './city-quick-pick'
import { nextZipForCityPick } from '@/lib/ops/service-cities'
import { CustomerDeleteControl } from './customer-delete-control'
import { CustomerBlacklistControl } from './customer-blacklist-control'
import { CustomerSmsOptIns } from './customer-sms-opt-ins'
import { CustomerSmsStatusControl } from './customer-sms-status-control'
import {
  customerSmsStatusLabels,
  type CustomerSmsStatus,
  type CustomerSmsFilter,
} from '@/lib/ops/customer-sms-status'
import type { CustomerLastService } from '@/lib/ops/customer-directory-history'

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

type CustomerJob = {
  id: string
  status: string
  appointment_date: string
  start_time: string | null
  kind?: string | null
  visit_type?: string | null
  restoration_project_id?: string | null
  ops_invoices: { id: string } | null
  ops_service_addresses: { street_1: string; city: string } | null
  ops_job_photos?: CustomerJobPhoto[]
}

type CustomerJobPhoto = {
  id: string
  public_url: string | null
  label: string | null
  source: string | null
  uploaded_by_label: string | null
  original_filename: string | null
  created_at: string
}

type CustomerInboundMedia = {
  id: string
  appointment_id: string | null
  job_photo_id: string | null
  content_type: string
  category: string
  created_at: string
  signed_url: string
}

type CustomerRow = {
  id: string
  full_name: string
  first_name: string | null
  last_name: string | null
  business_name: string | null
  is_commercial?: boolean | null
  email: string | null
  phone: string
  notes: string | null
  email_opt_out: boolean | null
  is_blacklisted?: boolean
  blacklist_reason?: string | null
  blacklisted_at?: string | null
  billing_mode?: 'immediate' | 'monthly_consolidated'
  quickbooks_customer_id: string | null
  created_at: string
  job_count?: number
  last_service?: CustomerLastService | null
  sms_marketing_status?: CustomerSmsStatus
  housecall_sms_opt_in_observed_at?: string
  total_revenue?: number
  lead_source?: string | null
  jobs?: CustomerJob[]
  customer_media?: CustomerInboundMedia[]
  ops_service_addresses: CustomerAddress[]
}

type CustomerEditState = {
  first_name: string
  last_name: string
  business_name: string
  phone: string
  email: string
  notes: string
  is_commercial: boolean
  email_opt_out: boolean
  billing_mode: 'immediate' | 'monthly_consolidated'
  addresses: Array<{
    id: string
    label: string
    street_1: string
    street_2: string
    city: string
    state: string
    zip_code: string
    gate_code: string
    notes: string
  }>
}

function formatCurrency(cents: number): string {
  return `$${cents.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function formatCustomerSince(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
}

const UPCOMING_STATUSES = new Set([
  'booked',
  'confirmed',
  'on_my_way',
  'in_progress',
])
const STAT_TOGGLE_CLASS =
  'inline-flex cursor-pointer items-center gap-1 rounded-md border border-transparent bg-secondary px-2.5 py-0.5 text-xs font-normal text-secondary-foreground transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2'

function formatJobDate(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

function formatTime(hhmm: string | null): string {
  if (!hhmm) return ''
  const [h, m] = hhmm.slice(0, 5).split(':').map(Number)
  const d = new Date()
  d.setHours(h, m, 0, 0)
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

function getJobPhotos(job: CustomerJob): CustomerJobPhoto[] {
  return (job.ops_job_photos || [])
    .filter((photo) => Boolean(photo.public_url))
    .sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    )
}

function getCustomerPhotoCount(customer: CustomerRow): number {
  const jobPhotoCount = (customer.jobs || []).reduce(
    (count, job) => count + getJobPhotos(job).length,
    0,
  )
  const conversationOnlyCount = (customer.customer_media || []).filter(
    (media) => Boolean(media.signed_url) && !media.job_photo_id,
  ).length
  return jobPhotoCount + conversationOnlyCount
}

function getConversationOnlyMedia(
  customer: CustomerRow,
): CustomerInboundMedia[] {
  return (customer.customer_media || []).filter(
    (media) => Boolean(media.signed_url) && !media.job_photo_id,
  )
}

function customerMediaLabel(category: string): string {
  if (category === 'estimate') return 'Estimate / preliminary'
  if (category === 'customer_file') return 'Customer file'
  if (category === 'preexisting_damage') return 'Pre-existing damage'
  if (category === 'job') return 'Job & invoice'
  return 'Unclassified text photo'
}

function formatJobAddress(
  address: CustomerJob['ops_service_addresses'],
): string | null {
  if (!address) return null
  return [address.street_1, address.city].filter(Boolean).join(', ') || null
}

export function CustomersDirectory({
  canDeleteCustomers = false,
  canManageBlacklist = false,
  canManageSmsOptIns = false,
}: {
  canDeleteCustomers?: boolean
  canManageBlacklist?: boolean
  canManageSmsOptIns?: boolean
}) {
  const [showSmsOptIns, setShowSmsOptIns] = useState(false)
  const [searching, setSearching] = useState(true)
  const [completedQuery, setCompletedQuery] = useState<string | null>(null)
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [searchFailed, setSearchFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [smsStatus, setSmsStatus] = useState<CustomerSmsFilter | ''>('')
  const [through, setThrough] = useState('')
  const [sort, setSort] = useState('recently_updated')
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const params = new URLSearchParams({ q: query.trim() })
  if (smsStatus && canManageSmsOptIns) params.set('smsStatus', smsStatus)
  if (through) params.set('through', through)
  if (sort !== 'recently_updated') params.set('sort', sort)
  if (page > 1) params.set('page', String(page))
  const directoryQuery = params.toString()
  const [customers, setCustomers] = useState<CustomerRow[]>([])
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editForm, setEditForm] = useState<CustomerEditState | null>(null)
  const [editSaving, setEditSaving] = useState(false)
  const [expandedJobs, setExpandedJobs] = useState<
    Record<string, 'upcoming' | 'completed' | null>
  >({})
  const [expandedPhotos, setExpandedPhotos] = useState<Record<string, boolean>>(
    {},
  )

  useEffect(() => {
    const controller = new AbortController()
    let active = true

    const fetchCustomers = async () => {
      setSearching(true)
      setError(null)
      setSearchFailed(false)
      try {
        const response = await fetch(
          `/api/admin/ops/customers?${directoryQuery}`,
          { cache: 'no-store', signal: controller.signal },
        )
        const result = await response.json()
        if (!active) return
        if (!response.ok) {
          throw new Error(result.error || 'Failed to load customers')
        }
        setCustomers(result.customers || [])
        setHasMore(Boolean(result.hasMore))
      } catch (searchError) {
        if (!active) return
        setCustomers([])
        setSearchFailed(true)
        setError(
          searchError instanceof Error
            ? searchError.message
            : 'Failed to load customers',
        )
      } finally {
        if (active) {
          setCompletedQuery(directoryQuery)
          setSearching(false)
        }
      }
    }

    const timeoutId = window.setTimeout(() => {
      void fetchCustomers()
    }, 250)
    return () => {
      active = false
      window.clearTimeout(timeoutId)
      controller.abort()
    }
  }, [directoryQuery, refreshVersion])

  const searchPending = searching || completedQuery !== directoryQuery

  const startEdit = (customer: CustomerRow) => {
    setEditForm({
      first_name: customer.first_name || '',
      last_name: customer.last_name || '',
      business_name: customer.business_name || '',
      phone: customer.phone || '',
      email: customer.email || '',
      notes: customer.notes || '',
      is_commercial:
        Boolean(customer.is_commercial) ||
        Boolean(String(customer.business_name || '').trim()),
      email_opt_out: customer.email_opt_out ?? false,
      billing_mode: customer.billing_mode ?? 'immediate',
      addresses: (customer.ops_service_addresses || []).map((a) => ({
        id: a.id,
        label: a.label || '',
        street_1: a.street_1,
        street_2: a.street_2 || '',
        city: a.city,
        state: a.state,
        zip_code: a.zip_code,
        gate_code: a.gate_code || '',
        notes: a.notes || '',
      })),
    })
    setEditingId(customer.id)
  }

  const cancelEdit = () => {
    setEditingId(null)
    setEditForm(null)
  }

  const saveEdit = async (customerId: string) => {
    if (!editForm) return
    setEditSaving(true)
    setError(null)
    try {
      const response = await fetch(`/api/admin/ops/customers/${customerId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer: {
            first_name: editForm.first_name,
            last_name: editForm.last_name,
            business_name: editForm.business_name || null,
            phone: editForm.phone,
            email: editForm.email || null,
            notes: editForm.notes || null,
            is_commercial: editForm.is_commercial,
            email_opt_out: editForm.email_opt_out,
            billing_mode: editForm.billing_mode,
          },
          addresses: editForm.addresses.map((a) => ({
            id: a.id,
            label: a.label || null,
            street_1: a.street_1,
            street_2: a.street_2 || null,
            city: a.city,
            state: a.state,
            zip_code: a.zip_code,
            gate_code: a.gate_code || null,
            notes: a.notes || null,
          })),
        }),
      })
      const result = await response.json()
      if (!response.ok) {
        throw new Error(result.error || 'Failed to update customer')
      }
      setEditingId(null)
      setEditForm(null)
      setSearching(true)
      setRefreshVersion((version) => version + 1)
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : 'Failed to update customer',
      )
    } finally {
      setEditSaving(false)
    }
  }

  const updateAddrField = (addrIndex: number, field: string, value: string) => {
    setEditForm((prev) => {
      if (!prev) return prev
      const addresses = [...prev.addresses]
      addresses[addrIndex] = { ...addresses[addrIndex], [field]: value }
      return { ...prev, addresses }
    })
  }

  /** Set several address fields at once (used by the city quick-pick). */
  const updateAddrFields = (
    addrIndex: number,
    patch: Record<string, string>,
  ) => {
    setEditForm((prev) => {
      if (!prev) return prev
      const addresses = [...prev.addresses]
      addresses[addrIndex] = { ...addresses[addrIndex], ...patch }
      return { ...prev, addresses }
    })
  }

  return (
    <div className="space-y-6">
      <Card className="border-border/60 bg-card/80 p-5 shadow-sm backdrop-blur">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl font-semibold">Customers</h2>
            <p className="text-muted-foreground mt-1 text-sm">
              Returning customer directory from Ops records, including saved
              service addresses used by New Job.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canManageSmsOptIns && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-expanded={showSmsOptIns}
                aria-controls={
                  showSmsOptIns ? 'customer-sms-opt-ins' : undefined
                }
                onClick={() => setShowSmsOptIns((open) => !open)}
              >
                <MessageSquarePlus className="size-4" aria-hidden="true" />
                Bulk SMS opt-in
              </Button>
            )}
            <Button asChild size="sm">
              <Link href="/admin/operations/new-job">New Job</Link>
            </Button>
          </div>
        </div>

        <div className="mt-4">
          <label
            htmlFor="customers-search"
            className="text-muted-foreground text-xs font-medium tracking-[0.2em] uppercase"
          >
            Search
          </label>
          <div className="relative mt-2">
            <Search className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
            <Input
              id="customers-search"
              className="pl-9"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setPage(1)
              }}
              placeholder="Name, business, phone, or email"
            />
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {canManageSmsOptIns && (
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="customers-sms-status">
                  SMS marketing status
                </Label>
                <select
                  id="customers-sms-status"
                  className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
                  value={smsStatus}
                  onChange={(event) => {
                    setSmsStatus(event.target.value as CustomerSmsFilter | '')
                    setPage(1)
                  }}
                >
                  <option value="">All statuses</option>
                  {Object.entries(customerSmsStatusLabels).map(
                    ([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ),
                  )}
                  <option value="housecall_pro_history">
                    Recovered Housecall Pro opt-ins
                  </option>
                </select>
              </div>
            )}
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="customers-through">
                Last service on or before
              </Label>
              <Input
                id="customers-through"
                type="date"
                value={through}
                aria-describedby="customers-history-help"
                onChange={(event) => {
                  setThrough(event.target.value)
                  setPage(1)
                }}
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="customers-sort">Sort customers</Label>
              <select
                id="customers-sort"
                className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
                value={sort}
                onChange={(event) => {
                  setSort(event.target.value)
                  setPage(1)
                }}
              >
                <option value="recently_updated">Recently updated</option>
                <option value="oldest_service">
                  Oldest last service first
                </option>
              </select>
            </div>
          </div>
          <p
            id="customers-history-help"
            className="text-muted-foreground mt-2 text-xs"
          >
            Uses saved Sightings and Housecall Pro service dates, with linked
            QuickBooks invoice dates when service history is missing.
          </p>
        </div>
      </Card>

      {canManageSmsOptIns && showSmsOptIns && <CustomerSmsOptIns />}

      {error && !searchPending ? (
        <Card className="border-destructive/30 bg-destructive/10 text-destructive p-4 text-sm">
          {error}
        </Card>
      ) : null}

      {searchPending ? (
        <Card className="border-border/60 bg-card/80 p-4 text-sm shadow-sm backdrop-blur">
          <div
            role="status"
            className="text-muted-foreground flex items-center gap-2"
          >
            <Loader2 className="h-4 w-4 animate-spin" />
            Searching...
          </div>
        </Card>
      ) : searchFailed ? null : customers.length === 0 ? (
        <Card className="border-border/60 bg-card/80 p-6 shadow-sm backdrop-blur">
          <div className="text-muted-foreground text-sm">
            No customers match this search and filters.
          </div>
        </Card>
      ) : (
        <div className="grid gap-3">
          {customers.map((customer) => {
            const isEditing = editingId === customer.id

            return (
              <Card
                key={customer.id}
                className={`bg-card/80 p-4 shadow-sm backdrop-blur ${
                  customer.is_blacklisted
                    ? 'border-red-500/45'
                    : 'border-border/60'
                }`}
              >
                {isEditing && editForm ? (
                  /* ── Edit mode ──────────────────────────────── */
                  <div className="space-y-4">
                    <p className="text-muted-foreground text-xs font-medium tracking-[0.2em] uppercase">
                      Edit Customer
                    </p>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <Label className="text-xs">First Name</Label>
                        <Input
                          value={editForm.first_name}
                          onChange={(e) =>
                            setEditForm((f) =>
                              f ? { ...f, first_name: e.target.value } : f,
                            )
                          }
                          className="h-9"
                        />
                      </div>
                      <div>
                        <Label className="text-xs">Last Name</Label>
                        <Input
                          value={editForm.last_name}
                          onChange={(e) =>
                            setEditForm((f) =>
                              f ? { ...f, last_name: e.target.value } : f,
                            )
                          }
                          className="h-9"
                        />
                      </div>
                    </div>
                    <div>
                      <Label className="text-xs">Business Name</Label>
                      <Input
                        value={editForm.business_name}
                        onChange={(e) => {
                          const value = e.target.value
                          setEditForm((f) =>
                            f
                              ? {
                                  ...f,
                                  business_name: value,
                                  is_commercial: value.trim()
                                    ? true
                                    : f.is_commercial,
                                }
                              : f,
                          )
                        }}
                        className="h-9"
                      />
                    </div>
                    <div className="flex items-center justify-between rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-3">
                      <div>
                        <p className="text-sm font-medium text-sky-100">
                          Commercial account
                        </p>
                        <p className="mt-0.5 text-xs text-sky-100/60">
                          Revenue reports under Commercial, not a marketing lead
                          source.
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={editForm.is_commercial}
                        onClick={() =>
                          setEditForm((f) =>
                            f ? { ...f, is_commercial: !f.is_commercial } : f,
                          )
                        }
                        className={`relative ml-4 inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none ${
                          editForm.is_commercial ? 'bg-sky-500' : 'bg-white/20'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition-transform ${
                            editForm.is_commercial
                              ? 'translate-x-5'
                              : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                    <div className="rounded-xl border border-violet-500/30 bg-violet-500/10 px-4 py-3">
                      <Label className="text-sm font-medium text-violet-100">
                        Billing policy
                      </Label>
                      <p className="mt-0.5 text-xs text-violet-100/60">
                        Monthly consolidation holds every completed cleaning and
                        closed restoration project for one reviewed invoice.
                      </p>
                      <select
                        value={editForm.billing_mode}
                        onChange={(event) =>
                          setEditForm((form) =>
                            form
                              ? {
                                  ...form,
                                  billing_mode: event.target.value as
                                    | 'immediate'
                                    | 'monthly_consolidated',
                                }
                              : form,
                          )
                        }
                        className="border-input bg-background mt-2 h-9 w-full rounded-md border px-3 text-sm"
                      >
                        <option value="immediate">Invoice each job</option>
                        <option value="monthly_consolidated">
                          One monthly consolidated invoice
                        </option>
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <Label className="text-xs">Phone</Label>
                        <Input
                          value={editForm.phone}
                          onChange={(e) =>
                            setEditForm((f) =>
                              f ? { ...f, phone: e.target.value } : f,
                            )
                          }
                          className="h-9"
                        />
                      </div>
                      <div>
                        <Label className="text-xs">Email</Label>
                        <Input
                          value={editForm.email}
                          onChange={(e) =>
                            setEditForm((f) =>
                              f ? { ...f, email: e.target.value } : f,
                            )
                          }
                          className="h-9"
                        />
                      </div>
                    </div>
                    <div>
                      <Label className="text-xs">Notes</Label>
                      <textarea
                        className="border-border/60 bg-background/70 w-full rounded-xl border p-3 text-sm"
                        rows={2}
                        value={editForm.notes}
                        onChange={(e) =>
                          setEditForm((f) =>
                            f ? { ...f, notes: e.target.value } : f,
                          )
                        }
                      />
                    </div>

                    <div className="flex items-center justify-between rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3">
                      <div>
                        <p className="text-sm font-medium text-amber-200">
                          Suppress all emails
                        </p>
                        <p className="mt-0.5 text-xs text-amber-200/60">
                          No booking confirmations, job-complete emails, or drip
                          campaigns. Use for QB-billed commercial accounts (e.g.
                          Recovery Village).
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={editForm.email_opt_out}
                        onClick={() =>
                          setEditForm((f) =>
                            f ? { ...f, email_opt_out: !f.email_opt_out } : f,
                          )
                        }
                        className={`relative ml-4 inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none ${
                          editForm.email_opt_out
                            ? 'bg-amber-500'
                            : 'bg-white/20'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition-transform ${
                            editForm.email_opt_out
                              ? 'translate-x-5'
                              : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    {editForm.addresses.map((addr, addrIdx) => (
                      <div
                        key={addr.id}
                        className="border-border/60 space-y-2 rounded-xl border p-3"
                      >
                        <p className="text-muted-foreground text-xs font-medium tracking-[0.2em] uppercase">
                          Address {addrIdx + 1}
                        </p>
                        <div>
                          <Label className="text-xs">Street</Label>
                          <Input
                            value={addr.street_1}
                            onChange={(e) =>
                              updateAddrField(
                                addrIdx,
                                'street_1',
                                e.target.value,
                              )
                            }
                            className="h-9"
                          />
                        </div>
                        <div>
                          <Label className="text-xs">Street 2</Label>
                          <Input
                            value={addr.street_2}
                            onChange={(e) =>
                              updateAddrField(
                                addrIdx,
                                'street_2',
                                e.target.value,
                              )
                            }
                            className="h-9"
                            placeholder="Apt, Suite, etc."
                          />
                        </div>
                        <CityQuickPick
                          value={addr.city}
                          onPick={(picked) =>
                            updateAddrFields(addrIdx, {
                              city: picked.city,
                              state: picked.state,
                              zip_code: nextZipForCityPick(
                                addr.zip_code,
                                picked,
                              ),
                            })
                          }
                          zipValue={addr.zip_code}
                          onPickZip={(zip) =>
                            updateAddrFields(addrIdx, { zip_code: zip })
                          }
                        />
                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <Label className="text-xs">City</Label>
                            <Input
                              value={addr.city}
                              onChange={(e) =>
                                updateAddrField(addrIdx, 'city', e.target.value)
                              }
                              className="h-9"
                              placeholder="Or type another"
                            />
                          </div>
                          <div>
                            <Label className="text-xs">State</Label>
                            <Input
                              value={addr.state}
                              onChange={(e) =>
                                updateAddrField(
                                  addrIdx,
                                  'state',
                                  e.target.value,
                                )
                              }
                              className="h-9"
                            />
                          </div>
                          <div>
                            <Label className="text-xs">Zip</Label>
                            <Input
                              value={addr.zip_code}
                              onChange={(e) =>
                                updateAddrField(
                                  addrIdx,
                                  'zip_code',
                                  e.target.value,
                                )
                              }
                              className="h-9"
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <Label className="text-xs">Gate Code</Label>
                            <Input
                              value={addr.gate_code}
                              onChange={(e) =>
                                updateAddrField(
                                  addrIdx,
                                  'gate_code',
                                  e.target.value,
                                )
                              }
                              className="h-9"
                              placeholder="Optional"
                            />
                          </div>
                          <div>
                            <Label className="text-xs">Access Notes</Label>
                            <Input
                              value={addr.notes}
                              onChange={(e) =>
                                updateAddrField(
                                  addrIdx,
                                  'notes',
                                  e.target.value,
                                )
                              }
                              className="h-9"
                              placeholder="Optional"
                            />
                          </div>
                        </div>
                      </div>
                    ))}

                    <div className="flex gap-2 pt-1">
                      <Button
                        className="flex-1 gap-2"
                        disabled={editSaving}
                        onClick={() => void saveEdit(customer.id)}
                      >
                        {editSaving ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : null}
                        {editSaving ? 'Saving…' : 'Save Changes'}
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={cancelEdit}
                        disabled={editSaving}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  /* ── View mode ─────────────────────────────── */
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <UserRound className="h-4 w-4" />
                          <div className="font-semibold">
                            {customer.business_name || customer.full_name}
                          </div>
                        </div>
                        {customer.business_name ? (
                          <div className="text-muted-foreground mt-1 text-sm">
                            Contact: {customer.full_name}
                          </div>
                        ) : null}
                        <div className="text-muted-foreground mt-1 text-sm break-words">
                          {customer.phone}
                          {customer.email ? ` · ${customer.email}` : ''}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {customer.phone?.replace(/\D/g, '') &&
                        !customer.is_blacklisted ? (
                          <Button asChild className="min-h-11 gap-2 px-4">
                            <a
                              href={`tel:${customer.phone.replace(/[^+\d]/g, '')}`}
                              aria-label={`Call ${customer.business_name || customer.full_name} at ${customer.phone}`}
                            >
                              <Phone className="h-4 w-4" />
                              Call
                            </a>
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1.5"
                          onClick={() => startEdit(customer)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Edit
                        </Button>
                        {canManageBlacklist ? (
                          <CustomerBlacklistControl
                            customerId={customer.id}
                            label={customer.business_name || customer.full_name}
                            isBlacklisted={Boolean(customer.is_blacklisted)}
                            reason={customer.blacklist_reason}
                            onChanged={(blacklisted, reason) =>
                              setCustomers((current) =>
                                current.map((row) =>
                                  row.id === customer.id
                                    ? {
                                        ...row,
                                        is_blacklisted: blacklisted,
                                        blacklist_reason: reason,
                                        blacklisted_at: blacklisted
                                          ? new Date().toISOString()
                                          : null,
                                        email_opt_out: blacklisted
                                          ? true
                                          : row.email_opt_out,
                                      }
                                    : row,
                                ),
                              )
                            }
                          />
                        ) : null}
                        {canDeleteCustomers ? (
                          <CustomerDeleteControl
                            customerId={customer.id}
                            label={customer.business_name || customer.full_name}
                            onDeleted={(customerId) =>
                              setCustomers((current) =>
                                current.filter((row) => row.id !== customerId),
                              )
                            }
                          />
                        ) : null}
                        <Badge variant="outline">
                          {customer.ops_service_addresses?.length || 0} address
                          {(customer.ops_service_addresses?.length || 0) === 1
                            ? ''
                            : 'es'}
                        </Badge>
                      </div>
                    </div>

                    {canManageSmsOptIns && (
                      <CustomerSmsStatusControl
                        customerId={customer.id}
                        label={customer.business_name || customer.full_name}
                        phone={customer.phone}
                        status={customer.sms_marketing_status}
                        onSaved={(status) => {
                          setCustomers((current) =>
                            current.map((row) =>
                              row.id === customer.id
                                ? { ...row, sms_marketing_status: status }
                                : row,
                            ),
                          )
                          if (
                            smsStatus &&
                            smsStatus !== 'housecall_pro_history' &&
                            status !== smsStatus
                          )
                            setRefreshVersion((version) => version + 1)
                        }}
                      />
                    )}

                    {canManageSmsOptIns &&
                      customer.housecall_sms_opt_in_observed_at && (
                        <Badge
                          variant="outline"
                          className="mt-2 w-fit gap-1.5 text-xs font-normal"
                        >
                          Housecall Pro SMS opt-in on file ·{' '}
                          {new Intl.DateTimeFormat('en-US', {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                            timeZone: 'America/Denver',
                          }).format(
                            new Date(customer.housecall_sms_opt_in_observed_at),
                          )}
                        </Badge>
                      )}

                    {/* ── Stats row ────────────────────────────── */}
                    {(() => {
                      const allJobs = customer.jobs ?? []
                      const upcoming = allJobs.filter((j) =>
                        UPCOMING_STATUSES.has(j.status),
                      )
                      const completed = allJobs.filter(
                        (j) => j.status === 'completed',
                      )
                      const photoCount = getCustomerPhotoCount(customer)
                      const conversationMedia =
                        getConversationOnlyMedia(customer)
                      const photoJobs = allJobs.filter(
                        (job) => getJobPhotos(job).length > 0,
                      )
                      const expanded = expandedJobs[customer.id] ?? null
                      const photosExpanded =
                        expandedPhotos[customer.id] === true
                      const toggleExpand = (type: 'upcoming' | 'completed') =>
                        setExpandedJobs((prev) => ({
                          ...prev,
                          [customer.id]:
                            prev[customer.id] === type ? null : type,
                        }))
                      const togglePhotos = () =>
                        setExpandedPhotos((prev) => ({
                          ...prev,
                          [customer.id]: !prev[customer.id],
                        }))
                      const expandedList =
                        expanded === 'upcoming'
                          ? upcoming
                          : expanded === 'completed'
                            ? completed
                            : []

                      return (
                        <>
                          <div className="mt-3 flex flex-wrap gap-2">
                            {customer.is_blacklisted ? (
                              <Badge
                                variant="outline"
                                className="gap-1 border-red-500/45 bg-red-500/15 text-xs font-medium text-red-200"
                                title={customer.blacklist_reason || undefined}
                              >
                                <Ban className="h-3 w-3" />
                                Blacklisted
                              </Badge>
                            ) : null}
                            {upcoming.length > 0 ? (
                              <button
                                type="button"
                                className={`${STAT_TOGGLE_CLASS} text-blue-300 hover:bg-blue-500/20`}
                                onClick={() => toggleExpand('upcoming')}
                              >
                                <Clock className="h-3 w-3" />
                                {upcoming.length} upcoming
                                {expanded === 'upcoming' ? (
                                  <ChevronUp className="h-3 w-3" />
                                ) : (
                                  <ChevronDown className="h-3 w-3" />
                                )}
                              </button>
                            ) : null}
                            {completed.length > 0 ? (
                              <button
                                type="button"
                                className={`${STAT_TOGGLE_CLASS} hover:bg-green-500/20`}
                                onClick={() => toggleExpand('completed')}
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                {completed.length} completed
                                {expanded === 'completed' ? (
                                  <ChevronUp className="h-3 w-3" />
                                ) : (
                                  <ChevronDown className="h-3 w-3" />
                                )}
                              </button>
                            ) : null}
                            {photoCount > 0 ? (
                              <button
                                type="button"
                                className={`${STAT_TOGGLE_CLASS} hover:bg-sky-500/20`}
                                onClick={togglePhotos}
                              >
                                <ImageIcon className="h-3 w-3" />
                                {photoCount} photo
                                {photoCount === 1 ? '' : 's'}
                                {photosExpanded ? (
                                  <ChevronUp className="h-3 w-3" />
                                ) : (
                                  <ChevronDown className="h-3 w-3" />
                                )}
                              </button>
                            ) : null}
                            {customer.last_service ? (
                              <Badge
                                variant="secondary"
                                className="gap-1 text-xs font-normal"
                              >
                                <CalendarDays className="h-3 w-3" />
                                {customer.last_service.source === 'quickbooks'
                                  ? 'QuickBooks invoice'
                                  : customer.last_service.source ===
                                      'housecall_pro'
                                    ? 'Last Housecall Pro service'
                                    : 'Last completed job'}
                                {' · '}
                                {formatJobDate(customer.last_service.date)}
                              </Badge>
                            ) : null}
                            {(customer.total_revenue ?? 0) > 0 ? (
                              <Badge
                                variant="secondary"
                                className="gap-1 text-xs font-normal"
                              >
                                <DollarSign className="h-3 w-3" />
                                {formatCurrency(customer.total_revenue!)}
                              </Badge>
                            ) : null}
                            {customer.lead_source ? (
                              <Badge
                                variant="outline"
                                className="text-xs font-normal"
                              >
                                {customer.lead_source}
                              </Badge>
                            ) : null}
                            {customer.quickbooks_customer_id ? (
                              <Badge
                                variant="outline"
                                className="text-xs font-normal"
                              >
                                QB
                              </Badge>
                            ) : null}
                            {customer.email_opt_out ? (
                              <Badge
                                variant="outline"
                                className="border-amber-500/40 bg-amber-500/10 text-xs font-normal text-amber-300"
                              >
                                No emails
                              </Badge>
                            ) : null}
                          </div>

                          {expanded && expandedList.length > 0 ? (
                            <div className="mt-2 space-y-1.5">
                              {expandedList.map((job) => {
                                const addr = job.ops_service_addresses
                                const invoiceId = job.ops_invoices?.id
                                // A water loss has no invoice until the project
                                // closes, so link the project itself rather than
                                // leaving a dead end on the customer record.
                                const projectId =
                                  job.kind === 'restoration'
                                    ? job.restoration_project_id
                                    : null
                                const href = invoiceId
                                  ? `/admin/operations/invoices/${invoiceId}`
                                  : projectId
                                    ? `/admin/operations/restoration/${projectId}`
                                    : null
                                const content = (
                                  <div
                                    className={`flex items-center justify-between rounded-lg border px-3 py-2 text-sm ${
                                      href
                                        ? 'border-border/60 bg-background/70 hover:border-primary/40 hover:bg-primary/5 cursor-pointer transition-colors'
                                        : 'border-border/40 bg-background/50'
                                    }`}
                                  >
                                    <div className="flex items-center gap-3">
                                      <span className="font-medium">
                                        {formatJobDate(job.appointment_date)}
                                      </span>
                                      {job.start_time ? (
                                        <span className="text-muted-foreground text-xs">
                                          {formatTime(job.start_time)}
                                        </span>
                                      ) : null}
                                      {addr ? (
                                        <span className="text-muted-foreground text-xs">
                                          {addr.street_1}, {addr.city}
                                        </span>
                                      ) : null}
                                    </div>
                                    <span className="flex shrink-0 items-center gap-2">
                                      {projectId ? (
                                        <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-xs font-medium text-sky-600 dark:text-sky-300">
                                          Water loss
                                          {job.visit_type
                                            ? ` · ${job.visit_type}`
                                            : ''}
                                        </span>
                                      ) : null}
                                      {href ? (
                                        <ExternalLink className="text-muted-foreground h-3.5 w-3.5" />
                                      ) : (
                                        <span className="text-muted-foreground text-xs">
                                          No invoice
                                        </span>
                                      )}
                                    </span>
                                  </div>
                                )
                                return href ? (
                                  <Link key={job.id} href={href}>
                                    {content}
                                  </Link>
                                ) : (
                                  <div key={job.id}>{content}</div>
                                )
                              })}
                            </div>
                          ) : null}

                          {photosExpanded &&
                          (photoJobs.length > 0 ||
                            conversationMedia.length > 0) ? (
                            <div className="border-border/60 bg-background/70 mt-3 rounded-xl border p-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 text-sm font-medium">
                                  <ImageIcon className="text-muted-foreground h-4 w-4" />
                                  Customer & Job Photos
                                </div>
                                <Badge
                                  variant="outline"
                                  className="text-xs font-normal"
                                >
                                  {photoCount} total
                                </Badge>
                              </div>
                              <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
                                {conversationMedia.map((media) => (
                                  <div
                                    key={media.id}
                                    className="border-border/60 bg-card/70 overflow-hidden rounded-lg border"
                                  >
                                    <a
                                      href={media.signed_url}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="bg-muted relative block aspect-[4/3]"
                                    >
                                      {media.content_type.startsWith(
                                        'image/',
                                      ) ? (
                                        <Image
                                          src={media.signed_url}
                                          alt="Customer-submitted text message photo"
                                          fill
                                          unoptimized
                                          sizes="(max-width: 768px) 50vw, (max-width: 1280px) 33vw, 25vw"
                                          className="object-cover"
                                        />
                                      ) : (
                                        <div className="flex h-full items-center justify-center p-3 text-center text-xs font-medium">
                                          Open customer attachment
                                        </div>
                                      )}
                                    </a>
                                    <div className="space-y-1.5 p-2">
                                      <Badge className="bg-sky-500/15 text-[10px] font-medium text-sky-300">
                                        Text message
                                      </Badge>
                                      <div className="text-muted-foreground text-xs">
                                        {customerMediaLabel(media.category)}
                                      </div>
                                      <div className="text-muted-foreground text-[10px]">
                                        {new Date(
                                          media.created_at,
                                        ).toLocaleDateString()}
                                      </div>
                                    </div>
                                  </div>
                                ))}
                                {photoJobs.flatMap((job) => {
                                  const invoiceId = job.ops_invoices?.id
                                  // Same as above: a water loss has no invoice
                                  // until it closes, so open the project.
                                  const jobHref = invoiceId
                                    ? `/admin/operations/invoices/${invoiceId}`
                                    : job.kind === 'restoration' &&
                                        job.restoration_project_id
                                      ? `/admin/operations/restoration/${job.restoration_project_id}`
                                      : null
                                  const address = formatJobAddress(
                                    job.ops_service_addresses,
                                  )

                                  return getJobPhotos(job).map((photo) => {
                                    const photoUrl = photo.public_url || ''

                                    return (
                                      <div
                                        key={photo.id}
                                        className="border-border/60 bg-card/70 overflow-hidden rounded-lg border"
                                      >
                                        <a
                                          href={photoUrl}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="bg-muted relative block aspect-[4/3]"
                                        >
                                          <Image
                                            src={photoUrl}
                                            alt={`${photo.source === 'customer' ? 'Customer-submitted' : 'Staff-uploaded'} job photo from ${formatJobDate(job.appointment_date)}`}
                                            fill
                                            sizes="(max-width: 768px) 50vw, (max-width: 1280px) 33vw, 25vw"
                                            className="object-cover"
                                          />
                                        </a>
                                        <div className="space-y-1.5 p-2">
                                          <div className="flex items-center justify-between gap-2">
                                            <span className="truncate text-xs font-medium">
                                              {formatJobDate(
                                                job.appointment_date,
                                              )}
                                            </span>
                                            {photo.source === 'customer' ? (
                                              <Badge className="shrink-0 bg-emerald-500/15 text-[10px] font-medium text-emerald-300">
                                                Customer
                                              </Badge>
                                            ) : null}
                                          </div>
                                          {address ? (
                                            <div
                                              className="text-muted-foreground truncate text-xs"
                                              title={address}
                                            >
                                              {address}
                                            </div>
                                          ) : null}
                                          {jobHref ? (
                                            <Button
                                              asChild
                                              size="sm"
                                              variant="ghost"
                                              className="h-7 w-full justify-start px-2 text-xs"
                                            >
                                              <Link href={jobHref}>
                                                {invoiceId
                                                  ? 'Open invoice'
                                                  : 'Open water loss'}
                                                <ExternalLink className="ml-auto h-3 w-3" />
                                              </Link>
                                            </Button>
                                          ) : (
                                            <div className="text-muted-foreground px-2 text-xs">
                                              No invoice
                                            </div>
                                          )}
                                        </div>
                                      </div>
                                    )
                                  })
                                })}
                              </div>
                            </div>
                          ) : null}
                        </>
                      )
                    })()}

                    {/* Customer since */}
                    {customer.created_at ? (
                      <div className="text-muted-foreground mt-2 text-xs">
                        Customer since{' '}
                        {formatCustomerSince(customer.created_at)}
                      </div>
                    ) : null}

                    {/* Notes */}
                    {customer.notes ? (
                      <div className="text-muted-foreground mt-2 text-sm">
                        {customer.notes}
                      </div>
                    ) : null}

                    {/* Addresses */}
                    {customer.ops_service_addresses?.length > 0 ? (
                      <div className="mt-3 grid gap-2">
                        {customer.ops_service_addresses.map((address) => (
                          <div
                            key={address.id}
                            className="border-border/60 bg-background/70 rounded-xl border p-3 text-sm"
                          >
                            <div className="font-medium">
                              {address.label || 'Service Address'}
                            </div>
                            <div className="text-muted-foreground mt-1">
                              {address.street_1}
                              {address.street_2
                                ? `, ${address.street_2}`
                                : ''}, {address.city}, {address.state}{' '}
                              {address.zip_code}
                            </div>
                            {address.gate_code ? (
                              <div className="text-muted-foreground mt-1 text-xs">
                                Gate: {address.gate_code}
                              </div>
                            ) : null}
                            {address.notes ? (
                              <div className="text-muted-foreground mt-1 text-xs">
                                Notes: {address.notes}
                              </div>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </>
                )}
              </Card>
            )
          })}
        </div>
      )}
      {!searchPending && !searchFailed && (page > 1 || hasMore) && (
        <nav
          aria-label="Customer results pages"
          className="flex flex-wrap items-center justify-center gap-3"
        >
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={page === 1}
            onClick={() => setPage((current) => current - 1)}
          >
            Previous
          </Button>
          <span className="text-muted-foreground text-sm">Page {page}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!hasMore}
            onClick={() => setPage((current) => current + 1)}
          >
            Next
          </Button>
        </nav>
      )}
    </div>
  )
}
