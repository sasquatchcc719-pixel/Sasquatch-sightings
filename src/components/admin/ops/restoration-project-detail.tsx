'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import {
  Droplets,
  Loader2,
  Mic,
  Phone,
  Plus,
  Trash2,
  Wind,
  CheckCircle2,
  MessageSquare,
  Camera,
  FileText,
  ChevronDown,
  Ruler,
  Maximize,
  Minimize,
  SlidersHorizontal,
  Hand,
  BrickWall,
  Scaling,
  GitCommitHorizontal,
  CornerDownRight,
  SquareDashed,
  Columns2,
  Unlink,
  DoorOpen,
  RotateCcw,
  Eraser,
  Undo2,
  MapPin,
  CalendarDays,
  DollarSign,
  Mail,
  Truck,
  X,
  AlertTriangle,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import planLayout from './floor-plan.module.css'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { isRestorationDiscountAmount } from '@/lib/ops/restoration-discount'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { DirectionsButtons } from '@/components/ops/directions-buttons'
import {
  hoursSince,
  warningsForLoss,
} from '@/lib/ops/restoration-material-guidance'
import {
  buildDryingPlan,
  type AirflowDensity,
  type LossClass,
} from '@/lib/ops/restoration-drying-plan'
import { GROUP_ORDER } from '@/lib/ops/restoration-catalog-groups'
import {
  WallPlan,
  type PlanPin,
  type WallPlanTool,
} from '@/components/ops/wall-plan'
import type { PlanAction, PlanSnapshot } from '@/lib/ops/restoration-plan-edits'
import { ClosetEditor } from '@/components/ops/closet-editor'
import { loopAreaSqft, resolveWalls } from '@/lib/ops/restoration-walls'
import { roomAt, outline, measureOutline, type MappedCloset } from '@/lib/ops/restoration-plan-geometry'
import type {
  PlanNode,
  PlanWall,
  WallOpening,
} from '@/lib/ops/restoration-walls'
import {
  buildRoomPlacement,
  editableRoomDimensions,
  roomDimensions,
  type RoomDimensions,
  type RoomPlacementRequest,
} from '@/lib/ops/restoration-room-placement'
import {
  RestorationRoomEditor,
  RoomDimensionFields,
  type RoomMeasurements,
} from '@/components/ops/restoration-room-editor'
import { CustomerContact } from '@/components/ops/customer-contact'
import { MapQuantityPicker, SavedQuantity } from '@/components/ops/map-quantity-picker'
import { measuredRooms, roomQuantity, roomLabel, type RoomSelection } from '@/lib/ops/restoration-map-quantity'
import { isTrimDetach } from '@/lib/ops/restoration-catalog'
import { LineCandidateRow } from '@/components/ops/line-candidate-row'
import { dryingDaysFromVisits, isMapEquipment, validEquipmentCount } from '@/lib/ops/restoration-daily-billing'
import {
  moistureBandForPoint,
  displayDryStandard,
  dryStandardLabel,
  revisedDryStandard,
  DEFAULT_DRYWALL_TARGET,
  type DryStandardSource,
  BAND_PIN_CLASS,
  BAND_LABEL,
} from '@/lib/ops/restoration-moisture'
import { SignatureModal } from '@/components/admin/ops/signature-modal'
import { nextVisitAction, type VisitStatus } from '@/lib/ops/arrival'
import { captureDateFor } from '@/lib/ops/exif-capture-date'
import { downscaleImage } from '@/lib/ops/downscale-image'
import { RestorationCustomerMessages } from '@/components/ops/restoration-customer-messages'
import { StreetViewCard } from '@/components/ops/street-view-card'
import { DryingChart } from '@/components/ops/drying-chart'
import {
  AirReadingsCard,
  MapAirReadings,
  type AirReading,
  type NewAirReading,
} from '@/components/ops/air-readings-card'
import { EquipmentPinEditor, isDehumidifier } from '@/components/ops/equipment-pin-editor'
import { grainsPerPound } from '@/lib/ops/restoration-psychrometry'
import type { AirValues } from '@/lib/ops/restoration-air-values'
import { equipmentCountEdit, equipmentLeftRunning } from '@/lib/ops/restoration-note-equipment'
import { readingForVisit } from '@/lib/ops/restoration-visit-scope'
import { restorationVisitReview } from '@/lib/ops/restoration-visit-review'
import { positionForVisit, unitsByRoom } from '@/lib/ops/restoration-equipment-position'
import { LOSS_SOURCES } from '@/lib/ops/restoration-loss-sources'
import { useVisitDictation } from '@/components/ops/use-visit-dictation'
import { noteTextFor, noteIsDirty } from '@/lib/ops/restoration-note-scope'
import {
  equipmentLedger,
  ledgerBatches,
  ledgerAsOf,
  placementsAsOf,
  unitDays,
} from '@/lib/ops/restoration-equipment-ledger'
import { buildRestorationBillingSummary } from '@/lib/ops/restoration-billing-summary'
import {
  EquipmentBillingDateEditor,
  equipmentDateGrid,
  EquipmentDateField,
} from '@/components/admin/ops/equipment-billing-date-editor'
import { RestorationChargeRemoveButton } from '@/components/admin/ops/restoration-charge-remove-button'
import { deleteRestorationChargeAndRefresh } from '@/lib/ops/restoration-charge-client'

/**
 * The restoration project screen.
 *
 * Day 1 (mitigation) is the heavy screen: intake, line items, equipment, deposit.
 * Monitor days are deliberately light — readings and little else — because they
 * are fifteen minutes of work and a drive, done one-handed on a phone.
 */

type Line = RoomSelection & {
  id: string
  name_snapshot: string
  quantity: number
  unit_price: number
  line_total: number
  restoration_catalog_code: string | null
  pricing_unit_snapshot: string | null
}

type Visit = {
  id: string
  appointment_date: string
  start_time: string
  end_time: string
  status: string
  visit_type: 'mitigation' | 'monitor' | 'final' | null
  visit_sequence: number | null
  completed_at: string | null
  restoration_visit_note: string | null
  ops_appointment_line_items: Line[]
}

type ReadingPoint = {
  id: string
  label: string
  material: string | null
  dry_standard: number | null
  dry_standard_source?: DryStandardSource | null
  map_x: number | null
  map_y: number | null
  area_id: string | null
  restoration_readings: Array<{
    id: string
    value: number
    taken_at: string
    appointment_id: string | null
  }>
}

type Detail = {
  project: {
    id: string
    status: string
    water_category: number | null
    loss_class: number | null
    after_hours_call: boolean
    source_of_loss: string | null
    cause_narrative: string | null
    loss_date: string | null
    loss_time: string | null
    estimate_signed_at: string | null
    estimate_signed_name: string | null
    estimate_signature_url: string | null
    estimate_sent_at: string | null
    estimate_copied_at: string | null
    acknowledged_warnings: string[] | null
    deductible: number | null
    deductible_credit: number | null
    discount_amount: number
    invoice_id: string | null
    ops_customers: {
      id: string
      full_name: string
      business_name: string | null
      phone: string
      email: string | null
    } | null
    ops_service_addresses: {
      id: string
      street_1: string
      street_2: string | null
      city: string
      state: string
      zip_code: string
      gate_code: string | null
    } | null
  }
  can_edit_discount: boolean
  visits: Visit[]
  queue: Array<{
    id: string
    visit_type: string
    visit_sequence: number | null
    status: string
  }>
  equipment: Array<{
    id: string
    catalog_code: string
    placed_at: string
    removed_at: string | null
    placed_on: string
    removed_on: string | null
    area_id: string | null
    map_x: number | null
    map_y: number | null
  }>
  equipment_positions: Array<{
    area_id: string | null
    placement_id: string
    appointment_id: string
    map_x: number | null
    map_y: number | null
    visit_date: string | null
    moved_at: string
  }>
  equipment_billing: Array<{
    catalog_code: string
    description: string
    unit_price: number
    units: number
    unit_days: number
    line_total: number
  }>
  reading_points: ReadingPoint[]
  air_readings: AirReading[]
  estimate_lines: Array<RoomSelection & {
    id: string
    restoration_catalog_code: string | null
    name_snapshot: string
    quantity: number
    units: number | null
    days: number | null
    unit_price: number
    line_total: number
    unit: string | null
  }>
  areas: Array<{
    id: string
    name: string
    floor_sqft: number | null
    plan_perimeter_ft: number | null
    affected_sqft: number | null
    wall_linear_ft: number | null
    ceiling_height_ft: number | null
    affected_wall_ceiling_sqft: number | null
    insets_offsets: number | null
    geometry: { length_ft?: number; width_ft?: number } | null
    updated_at: string
    plan_x: number | null
    plan_y: number | null
    points: Array<{ x: number; y: number }> | null
  }>
  openings: Array<{
    id: string
    area_id: string
    kind: string
    wall_index: number
    offset_ft: number
    width_ft: number
  }>
  payments: Array<{
    id: string
    kind: string
    method: string
    amount_cents: number
  }>
  photos: Array<{
    id: string
    public_url: string
    restoration_phase: string | null
    appointment_id: string
  }>
  totals: {
    work: number
    equipment: number
    gross_subtotal: number
    deductible_credit: number
    discount_amount: number
    subtotal: number
    paid_cents: number
    balance_cents: number
  }
}

type CatalogItem = {
  concept_code: string
  label: string
  code: string
  unit: string
  unit_price: number
  billable: boolean
  daily: boolean
  group: string
}

type ParsedLine = RoomSelection & {
  conceptCode: string
  label: string
  code: string
  unit: string
  unitPrice: number
  quantity: number | null
  daily: boolean
  days: number | null
  heard: string
  confidence: 'high' | 'low'
}

/** Local calendar day, matching how appointment_date is stored. */
function toDateKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

const money = (n: number) =>
  n.toLocaleString('en-US', { style: 'currency', currency: 'USD' })

const shortDate = (value: string, showYear = false) =>
  new Date(`${value}T12:00:00`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: showYear ? 'numeric' : undefined,
  })

function visitName(visit: Visit) {
  if (visit.visit_type === 'mitigation') return 'Mitigation'
  if (visit.visit_type === 'final') return 'Final visit'
  if (visit.visit_type === 'monitor') {
    return visit.visit_sequence == null ? 'Monitor' : `Monitor ${visit.visit_sequence}`
  }
  return 'Visit'
}

function visitDateLabel(value: string) {
  return new Date(`${value}T12:00:00`).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  })
}

/** The standard arc of a water-loss file, which is also how the report is organised. */
const PHOTO_PHASES = [
  { value: 'arrival', label: 'Arrival' },
  { value: 'source_of_loss', label: 'Source' },
  { value: 'affected_materials', label: 'Affected' },
  { value: 'moisture_reading', label: 'Readings' },
  { value: 'equipment_placement', label: 'Equipment' },
  { value: 'demo', label: 'Demo' },
  { value: 'completion', label: 'Complete' },
]

/**
 * One accent system for the whole screen.
 *
 * Water losses are sky/teal throughout — the same colour as the calendar block —
 * with amber reserved for a wet reading and green for one that has hit its dry
 * standard. Semantic colour stays semantic: it never gets spent on decoration,
 * so when something is amber on this screen it always means "not dry yet".
 */
const SECTION_CARD =
  'border-border/60 bg-card/80 relative overflow-hidden p-3.5 sm:p-5 before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-sky-500/70'
const REVIEW_ACCENT = 'border-amber-500/65'
const REVIEW_TEXT = 'text-amber-800 dark:text-amber-300'
const SECTION_TITLE = 'flex items-center gap-2 text-lg font-semibold'
const SECTION_ICON = 'h-4 w-4 text-sky-600 dark:text-sky-400'
const PANEL_HEAD =
  'bg-sky-50 text-sky-900 dark:bg-sky-950/50 dark:text-sky-200 px-3 py-2 text-xs'
const ACTION_BUTTON = 'bg-sky-600 text-white hover:bg-sky-500'

const PAYMENT_ROW =
  'grid grid-cols-1 gap-2 @min-[260px]:grid-cols-[minmax(0,1fr)_9rem] @min-[440px]:grid-cols-[10rem_10rem]'

const MATERIALS = [
  'Drywall',
  'Subfloor',
  'Framing',
  'Hardwood',
  'Concrete',
  'Insulation',
  'Plaster',
  'Tile',
  'Cabinet',
  'Trim',
]

/**
 * The four pieces of equipment Charles actually runs. Everything else in the
 * catalog is still addable by hand from the line-item picker; these are the
 * quick buttons, and there are four because there are four.
 *
 * The glyph goes on the map pin — four identical blue dots tell you nothing
 * about what is sitting in the room.
 */
const EQUIPMENT_CODES = [
  { code: 'DRY', label: 'Air mover', glyph: 'AM' },
  { code: 'DHM>>', label: 'Large dehu', glyph: 'LG' },
  { code: 'DHM>', label: 'Small dehu', glyph: 'SM' },
  { code: 'NAFAN', label: 'Air scrubber', glyph: 'AS' },
]

export function equipmentGlyph(code: string): string {
  if (code === 'DRY+' || code === 'DRY++') return 'AM'
  return EQUIPMENT_CODES.find((e) => e.code === code)?.glyph ?? '◈'
}

export function RestorationProjectDetail({
  projectId,
  visitId,
}: {
  projectId: string
  /**
   * Which visit to open on. The admin screen passes this in the URL; the tech
   * portal renders the component directly for the visit the tech tapped, so it
   * has no query string to put it in.
   */
  visitId?: string
}) {
  const searchVisitId = useSearchParams().get('visit')
  const requestedVisitId = visitId ?? searchVisitId
  return (
    <RestorationProject
      key={JSON.stringify([projectId, requestedVisitId])}
      projectId={projectId}
      requestedVisitId={requestedVisitId}
      inTechPortal={Boolean(visitId)}
    />
  )
}

function RestorationProject({
  projectId,
  requestedVisitId,
  inTechPortal,
}: {
  projectId: string
  requestedVisitId: string | null
  inTechPortal: boolean
}) {
  const [techHeaderHeight, setTechHeaderHeight] = useState(0)
  useLayoutEffect(() => {
    if (!inTechPortal) return
    const header = document.querySelector('[data-tech-header]')
    if (!header) return
    const measure = () => setTechHeaderHeight(header.getBoundingClientRect().height)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(header)
    return () => observer.disconnect()
  }, [inTechPortal])

  const [detail, setDetail] = useState<Detail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [projectDiscountDraft, setProjectDiscountDraft] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const [activeVisitId, setActiveVisitId] = useState<string | null>(null)
  const [catalog, setCatalog] = useState<CatalogItem[]>([])
  const [catalogQuery, setCatalogQuery] = useState('')
  const [openGroup, setOpenGroup] = useState<string | null>(null)

  const [estimateOpen, setEstimateOpen] = useState(false)
  const [estimateTranscript, setEstimateTranscript] = useState('')
  const [estimateProposed, setEstimateProposed] = useState<ParsedLine[]>([])
  const [estimateUnmatched, setEstimateUnmatched] = useState<string[]>([])
  const [estimateQuery, setEstimateQuery] = useState('')
  const [estimateEmail, setEstimateEmail] = useState('')
  const [estimatePhone, setEstimatePhone] = useState('')
  const [signatureOpen, setSignatureOpen] = useState(false)
  const [sendResult, setSendResult] = useState<string | null>(null)

  // Move leads and is the default. Every other tool draws or places something,
  // and having Wall lead meant walls got drawn across a finished plan while
  // trying to reach a reading point on a phone.
  const [planTool, setPlanTool] = useState<WallPlanTool>('move')
  const [fullPlan, setFullPlan] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const workspace = useRef<HTMLDivElement>(null)
  const expandButton = useRef<HTMLButtonElement>(null)
  const invoiceScroll = useRef<number | null>(null)
  useLayoutEffect(() => {
    const panel = workspace.current
    if (!fullPlan && invoiceScroll.current !== null) {
      window.scrollTo({ top: invoiceScroll.current, behavior: 'instant' })
      expandButton.current?.focus({ preventScroll: true })
      invoiceScroll.current = null
    }
    if (!fullPlan || !panel) return
    // Use the browser's top layer above the app navigation, including on
    // phones without the Fullscreen API. Keep the same editor and drafts.
    const previous = document.documentElement.style.overflow
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullPlan(false)
    }
    const viewport = window.visualViewport
    // On mobile the visible area can move inside the layout viewport while
    // the browser adjusts for its own chrome, keyboard or focused control.
    const syncViewport = () => {
      if (!viewport || viewport.width <= 0 || viewport.height <= 0) return
      panel.style.top = `${viewport.offsetTop}px`
      panel.style.left = `${viewport.offsetLeft}px`
      panel.style.width = `${viewport.width}px`
      panel.style.height = `${viewport.height}px`
    }
    document.documentElement.style.overflow = 'hidden'
    syncViewport()
    panel.showPopover?.()
    panel.focus({ preventScroll: true })
    viewport?.addEventListener('resize', syncViewport)
    viewport?.addEventListener('scroll', syncViewport)
    document.addEventListener('keydown', escape)
    return () => {
      viewport?.removeEventListener('resize', syncViewport)
      viewport?.removeEventListener('scroll', syncViewport)
      panel.style.removeProperty('top')
      panel.style.removeProperty('left')
      panel.style.removeProperty('width')
      panel.style.removeProperty('height')
      document.removeEventListener('keydown', escape)
      document.documentElement.style.overflow = previous
    }
  }, [fullPlan])
  const [attachWall, setAttachWall] = useState<{ wallId: string; offsetFt: number } | null>(null)
  const [attachAreaId, setAttachAreaId] = useState('')
  const [attachRotated, setAttachRotated] = useState(false)
  const [firstRoomOpen, setFirstRoomOpen] = useState(false)
  const [roomsOpen, setRoomsOpen] = useState(false)
  const [editingRoom, setEditingRoom] = useState<string | null>(null)
  const [newRoomId, setNewRoomId] = useState('')
  const [roomDraft, setRoomDraft] = useState({ name: '', lengthFt: '', widthFt: '', ceilingFt: '8' })
  const [attachMessage, setAttachMessage] = useState<{ text: string; error?: boolean } | null>(null)
  const [attachingRoom, setAttachingRoom] = useState(false)
  // Common sizes, so the usual case is one tap and anything else is one edit.
  const [openingKind, setOpeningKind] = useState<'doorway' | 'window'>(
    'doorway',
  )
  const [openingWidth, setOpeningWidth] = useState(3)
  const [selectedOpeningId, setSelectedOpeningId] = useState<string | null>(
    null,
  )
  const [selectedEquipmentId, setSelectedEquipmentId] = useState<string | null>(
    null,
  )
  const [placeRoom, setPlaceRoom] = useState('')
  const [placeCount, setPlaceCount] = useState('1')
  const [recordedAmount, setRecordedAmount] = useState('')
  const [recordedMethod, setRecordedMethod] = useState('square_other')
  const [planReady, setPlanReady] = useState<boolean | null>(null)
  const [closetDraft, setClosetDraft] = useState<MappedCloset | null>(null)
  const [adjustCloset, setAdjustCloset] = useState(true)
  const [automaticDoor, setAutomaticDoor] = useState(true)
  const [mapSaving, setMapSaving] = useState(false)
  const [planData, setPlanData] = useState<{
    version: string
    canUndo: boolean
    areas: PlanSnapshot['areas']
    nodes: PlanNode[]
    walls: PlanWall[]
    openings: WallOpening[]
  }>({ nodes: [], walls: [], openings: [], areas: [], version: '', canUndo: false })
  const [airflowDensity, setAirflowDensity] = useState<AirflowDensity>('normal')
  const [selectedPointId, setSelectedPointId] = useState<string | null>(null)
  const [draftPoint, setDraftPoint] = useState<ReadingPoint | null>(null)
  const [mapMaterial, setMapMaterial] = useState('Drywall')

  function closePoint() {
    setDraftPoint(null)
    setSelectedPointId(null)
  }

  const [depositAmount, setDepositAmount] = useState('1000')
  const [finalPaymentAmount, setFinalPaymentAmount] = useState('')
  const [checkAmount, setCheckAmount] = useState('')

  const [photoPhase, setPhotoPhase] = useState<string>('affected_materials')
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState<{
    done: number
    total: number
  } | null>(null)

  const [pointLabel, setPointLabel] = useState('')
  const [pointMaterial, setPointMaterial] = useState('Drywall')
  const [pointGoal, setPointGoal] = useState('')

  /** Null until Charles opens or closes the work card himself on this screen. */
  const [workOpenOverride, setWorkOpenOverride] = useState<boolean | null>(null)

  const load = useCallback(async () => {
    try {
      const response = await fetch(
        `/api/admin/ops/restoration/projects/${projectId}/detail`,
        { cache: 'no-store' },
      )
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Failed to load')
      setDetail(result)
      setActiveVisitId((current) => {
        if (current && result.visits.some((v: Visit) => v.id === current))
          return current

        // The visit that was clicked to get here. Arriving from the calendar on
        // today's monitor and landing on the mitigation day means readings and
        // photos file to the wrong day unless you notice and change it.
        const asked = requestedVisitId
        if (asked && result.visits.some((v: Visit) => v.id === asked))
          return asked

        // Otherwise today's visit, then the first still open.
        const today = toDateKey(new Date())
        const todays = result.visits.find(
          (v: Visit) =>
            v.appointment_date === today && v.status !== 'completed',
        )
        const open = result.visits.find((v: Visit) => v.status !== 'completed')
        return (todays ?? open ?? result.visits[0])?.id ?? null
      })
      return result as Detail
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load')
    } finally {
      setLoading(false)
    }
  }, [projectId, requestedVisitId])

  const loadPlan = useCallback(async () => {
    try {
      const response = await fetch(
        `/api/admin/ops/restoration/projects/${projectId}/walls`,
        { cache: 'no-store' },
      )
      if (!response.ok) throw new Error('Could not read the floor plan.')
      const result = await response.json()
      setPlanData({
        version: result.version,
        canUndo: result.canUndo,
        areas: result.areas ?? [],
        nodes: (result.nodes ?? []).map(
          (n: { id: string; x: string; y: string }) => ({
            id: n.id,
            x: Number(n.x),
            y: Number(n.y),
          }),
        ),
        walls: (result.walls ?? []).map(
          (w: {
            id: string
            start_node_id: string
            end_node_id: string
            area_id: string | null
            is_partial_height: boolean
            label: string | null
          }) => ({
            id: w.id,
            startNodeId: w.start_node_id,
            endNodeId: w.end_node_id,
            areaId: w.area_id,
            isPartialHeight: w.is_partial_height,
            label: w.label,
          }),
        ),
        openings: (result.openings ?? []).map(
          (o: {
            id: string
            wall_id: string
            kind: string
            offset_ft: string
            width_ft: string
          }) => ({
            id: o.id,
            wallId: o.wall_id,
            kind: o.kind as WallOpening['kind'],
            offsetFt: Number(o.offset_ft),
            widthFt: Number(o.width_ft),
          }),
        ),
      })
      setPlanReady(true)
      return true
    } catch {
      setPlanReady(false)
      return false
    }
  }, [projectId])

  useEffect(() => {
    void load()
    void loadPlan()
  }, [load, loadPlan])

  // A selection that outlived its door leaves a Delete button that deletes
  // nothing, which reads as the delete being broken.
  useEffect(() => {
    if (!selectedOpeningId) return
    if (!planData.openings.some((o) => o.id === selectedOpeningId)) {
      setSelectedOpeningId(null)
    }
  }, [planData.openings, selectedOpeningId])

  // Contact details come from the customer record, editable in case the person
  // standing there wants it sent somewhere else.
  useEffect(() => {
    const customer = detail?.project.ops_customers
    if (!customer) return
    setEstimateEmail((current) => current || customer.email || '')
    setEstimatePhone((current) => current || customer.phone || '')
  }, [detail])

  const project = detail?.project
  const category = project?.water_category ?? 1
  const afterHours = Boolean(project?.after_hours_call)

  useEffect(() => {
    if (!project) return
    const params = new URLSearchParams({
      category: String(category),
      after_hours: String(afterHours),
      q: catalogQuery,
    })
    let cancelled = false
    const timer = setTimeout(async () => {
      const response = await fetch(
        `/api/admin/ops/restoration/catalog?${params}`,
        {
          cache: 'no-store',
        },
      )
      const result = await response.json()
      if (!cancelled && response.ok) setCatalog(result.items ?? [])
    }, 200)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [project, category, afterHours, catalogQuery])

  const activeVisit = useMemo(
    () => detail?.visits.find((v) => v.id === activeVisitId) ?? null,
    [detail, activeVisitId],
  )
  const dictation = useVisitDictation(activeVisit, detail?.equipment)
  const { transcript, unmatched, noteTranscript, note, feedback } = dictation.draft
  const { ready: proposed, matches } = dictation
  const noteEdit = activeVisit && note !== undefined ? { visitId: activeVisit.id, text: note } : null
  const isMitigation = activeVisit?.visit_type === 'mitigation'

  const balanceDueDollars = useMemo(() => {
    const cents = detail?.totals.balance_cents ?? 0
    return cents > 0 ? (cents / 100).toFixed(2) : ''
  }, [detail?.totals.balance_cents])

  const previousBalance = useRef('')
  useEffect(() => {
    const previous = previousBalance.current
    previousBalance.current = balanceDueDollars
    setFinalPaymentAmount((value) => !value || value === previous ? balanceDueDollars : value)
    setCheckAmount((value) => !value || value === previous ? balanceDueDollars : value)
  }, [balanceDueDollars])

  const dryingPlan = useMemo(
    () =>
      buildDryingPlan(
        (detail?.areas ?? []).map((area) => {
          // A closed outline includes its closets. Count the footprint once.
          const polygon = outline(planData.nodes, planData.walls, area.id)
          const mapped = polygon && loopAreaSqft(polygon, polygon.map(n => n.id))
          const size = roomDimensions(area.geometry)
          const measured = size && size.lengthFt * size.widthFt
          return {
            name: area.name,
            floorSqft: mapped || Number(area.floor_sqft) || measured,
            ceilingHeightFt: area.ceiling_height_ft,
          }
        }),
        {
          lossClass: (detail?.project.loss_class ?? 2) as LossClass,
          density: airflowDensity,
        },
      ),
    [detail?.areas, detail?.project.loss_class, planData, airflowDensity],
  )
  const { totalCubicFt, perArea: roomVolumes } = dryingPlan
  const missingFloor = roomVolumes.some(room => room.missingFloor)
  const assumedHeight = roomVolumes.some(room => !room.missingFloor && room.assumedHeight)

  /** What the next unnamed point will be called, matching the server's rule. */
  const nextPointNumber = useMemo(() => {
    const highest = (detail?.reading_points ?? []).reduce((max, point) => {
      const asNumber = Number(String(point.label ?? '').trim())
      return Number.isInteger(asNumber) && asNumber > max ? asNumber : max
    }, 0)
    return highest + 1
  }, [detail?.reading_points])

  /**
   * The work card is open on a work day and collapsed on a monitor, until
   * Charles says otherwise on this screen. Most monitors add no work at all.
   */
  const workOpen = useMemo(() => {
    if (workOpenOverride != null) return workOpenOverride
    const visit = detail?.visits.find((v) => v.id === activeVisitId) ?? null
    return visit?.visit_type !== 'monitor'
  }, [workOpenOverride, detail?.visits, activeVisitId])

  /** The day being viewed, which scopes every reading on the screen. */
  const activeVisitDate = useMemo(
    () =>
      detail?.visits.find((v) => v.id === activeVisitId)?.appointment_date ??
      null,
    [detail?.visits, activeVisitId],
  )

  /**
   * The per-unit arithmetic behind each equipment line, as of the visit being
   * viewed — so stepping back through the days shows the cost climbing, which
   * is the shape of a drying job and was invisible when every day showed today's
   * total.
   */
  const ledgerMoment = useMemo(
    () => ledgerAsOf(activeVisitDate, toDateKey(new Date())),
    [activeVisitDate],
  )
  const ledger = useMemo(
    () =>
      equipmentLedger(
        placementsAsOf(detail?.equipment ?? [], ledgerMoment),
        ledgerMoment,
      ),
    [detail?.equipment, ledgerMoment],
  )
  /** The same units, grouped by the days they share, so a batch edits at once. */
  const batches = useMemo(
    () =>
      ledgerBatches(
        placementsAsOf(detail?.equipment ?? [], ledgerMoment),
        ledgerMoment,
      ),
    [detail?.equipment, ledgerMoment],
  )

  const ledgerTotal = useMemo(() => {
    const priceByCode = new Map(
      (detail?.equipment_billing ?? []).map((row) => [
        row.catalog_code,
        Number(row.unit_price),
      ]),
    )
    return ledger.reduce(
      (sum, line) => sum + line.unitDays * (priceByCode.get(line.code) ?? 0),
      0,
    )
  }, [ledger, detail?.equipment_billing])

  const equipmentLocations = useMemo(() => {
    const positions = new Map<string, ReturnType<typeof positionForVisit>>()
    const rooms = new Map<string, string | null>()
    for (const placement of detail?.equipment ?? []) {
      // Where this unit stood on the visit being viewed. Unlike a reading, a
      // fan nobody moved is still where it was, so an unmoved visit inherits
      // the last position before it.
      const at = positionForVisit(
        placement,
        detail?.equipment_positions ?? [],
        {
          id: activeVisitId,
          appointment_date: activeVisitDate,
        },
      )
      positions.set(placement.id, at)
      const areaId = at.x != null && at.y != null
        ? roomAt(planData.nodes, planData.walls, { x: at.x, y: at.y })
        : at.areaId
      rooms.set(placement.id, areaId ?? null)
    }
    return { positions, rooms }
  }, [detail, activeVisitId, activeVisitDate, planData])

  const planPins = useMemo<PlanPin[]>(() => {
    const pins: PlanPin[] = []
    for (const placement of detail?.equipment ?? []) {
      if (activeVisitDate && placement.placed_on > activeVisitDate) continue
      const at = equipmentLocations.positions.get(placement.id)!
      pins.push({
        id: placement.id,
        kind: 'equipment',
        label: EQUIPMENT_CODES.find(e => e.code === placement.catalog_code)?.label ?? placement.catalog_code,
        roomName: at.areaId ? detail?.areas.find(a => a.id === at.areaId)?.name : undefined,
        movedAt: at.movedAt,
        glyph: equipmentGlyph(placement.catalog_code),
        // Dehus are boxes on the floor; air movers are points.
        shape: placement.catalog_code.startsWith('DHM') ? 'box' : 'dot',
        xFt: at.x,
        yFt: at.y,
        removed: Boolean(placement.removed_at || placement.removed_on),
      })
    }
    for (const point of detail?.reading_points ?? []) {
      // What was read ON this visit. Nothing is carried forward: a day nobody
      // worked has no readings, and showing the previous day's numbers on it
      // makes a visit that has not happened look done.
      const latest = readingForVisit(point.restoration_readings, activeVisitId)
      pins.push({
        id: point.id,
        kind: 'reading',
        label: point.label,
        xFt: point.map_x,
        yFt: point.map_y,
        value: latest ? Number(latest.value) : null,
        // Distinguish a saved drywall target from an unverified reference.
        band: moistureBandForPoint(latest ? Number(latest.value) : null, point),
      })
    }
    if (draftPoint && !draftPoint.id) {
      pins.push({
        id: 'draft', kind: 'reading', label: draftPoint.label,
        xFt: draftPoint.map_x, yFt: draftPoint.map_y,
      })
    }
    return pins
  }, [detail, activeVisitId, activeVisitDate, equipmentLocations, draftPoint])

  const savedPoint = useMemo(
    () => detail?.reading_points.find((p) => p.id === selectedPointId) ?? null,
    [detail, selectedPointId],
  )
  const selectedPoint = draftPoint ?? savedPoint

  // Safety conditions that change how the job is run, surfaced rather than
  // buried: contaminated water means no fans yet, and past 48 hours the
  // dry-in-place guidance no longer applies.
  const lossWarnings = useMemo(() => {
    if (!detail?.project) return []
    const lossAt = detail.project.loss_date
      ? `${detail.project.loss_date}T${detail.project.loss_time ?? '00:00'}`
      : null
    return warningsForLoss({
      waterCategory: detail.project.water_category,
      hoursSinceLoss: hoursSince(lossAt),
      acknowledged: detail.project.acknowledged_warnings,
    })
  }, [detail])

  const estimateTotal = useMemo(
    () =>
      Math.round(
        (detail?.estimate_lines ?? []).reduce(
          (sum, l) => sum + Number(l.line_total),
          0,
        ) * 100,
      ) / 100,
    [detail],
  )

  /** Every charge on the project, not only the visit currently open above. */
  const billingSummary = useMemo(
    () =>
      buildRestorationBillingSummary({
        visits: detail?.visits ?? [],
        equipment: detail?.equipment ?? [],
        equipmentBilling: detail?.equipment_billing ?? [],
      }),
    [detail],
  )

  const catalogResults = catalog
  const groupedCatalog = useMemo(() => {
    const map = new Map<string, CatalogItem[]>()
    for (const item of catalog) {
      const list = map.get(item.group)
      if (list) list.push(item)
      else map.set(item.group, [item])
    }
    return map
  }, [catalog])

  const measured = useMemo(() => ({
    SF: measuredRooms(detail?.areas ?? [], 'SF'),
    LF: measuredRooms(detail?.areas ?? [], 'LF'),
  }), [detail?.areas])
  function roomsFor(unit: string | null) {
    return unit === 'SF' || unit === 'LF' ? measured[unit] : []
  }

  async function call(url: string, init: RequestInit, key: string) {
    setBusy(key)
    setError(null)
    try {
      const response = await fetch(url, {
        headers: { 'Content-Type': 'application/json' },
        ...init,
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.error || 'Request failed')
      await load()
      return result
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed')
      return null
    } finally {
      setBusy(null)
    }
  }

  async function removeCharge(url: string, key: string, success: string) {
    setBusy(key)
    setError(null)
    setNotice(null)
    try {
      await deleteRestorationChargeAndRefresh(url, async () => { await load() })
      setNotice(success)
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove this charge')
      return false
    } finally {
      setBusy(null)
    }
  }

  /**
   * How long equipment is quoted to run. It goes in on the mitigation day and
   * comes out on the last monitor, so the monitor count is the answer — and it
   * is only ever a starting number, because the box is editable.
   */
  const measuredAir = useMemo(
    () => (detail?.air_readings ?? []).filter(r =>
      r.appointment_id === activeVisitId && r.reading_status === 'measured'),
    [detail?.air_readings, activeVisitId],
  )
  const latestAffected = measuredAir.findLast(r => r.role === 'affected')
  const latestAffectedGpp = latestAffected?.temp_f != null && latestAffected.rh_pct != null
    ? grainsPerPound(latestAffected.temp_f, latestAffected.rh_pct) : null

  // A null room overrides any inherited pin for this visit. Only the
  // position changes, so the rental and its billing dates stay intact.
  async function assignEquipmentRoom(placementId: string, areaId: string | null) {
    const saved = await call(
      `/api/admin/ops/restoration/equipment/${placementId}`,
      { method: 'PUT', body: JSON.stringify({ appointment_id: activeVisitId, area_id: areaId }) },
      `move-${placementId}`,
    )
    return Boolean(saved)
  }

  const selectedEquipment = useMemo(
    () => detail?.equipment.find((e) => e.id === selectedEquipmentId) ?? null,
    [detail?.equipment, selectedEquipmentId],
  )

  const quotedDryingDays = useMemo(
    () => dryingDaysFromVisits(detail?.visits ?? []),
    [detail?.visits],
  )

  function proposedWork(line: ParsedLine) {
    if (isMapEquipment(line.code)) {
      const units = line.quantity ?? 1
      return { concept_code: line.conceptCode, quantity: validEquipmentCount(units) ? units : 0, map_room_ids: null }
    }
    if (isTrimDetach(line.code)) {
      return { concept_code: line.conceptCode, quantity: line.quantity ?? 0, map_room_ids: null }
    }
    const rooms = roomsFor(line.unit)
    const ids = line.map_room_ids !== undefined ? line.map_room_ids
      : !line.daily && line.quantity == null && rooms.length ? rooms.map(r => r.id) : null
    return {
      concept_code: line.conceptCode,
      quantity: ids ? roomQuantity(rooms, ids) : line.quantity ?? 1,
      map_room_ids: ids,
    }
  }

  function updateEstimateDraft(index: number) {
    return (quantity: number, map_room_ids: string[] | null) =>
      setEstimateProposed(current => current.map((line, i) =>
        i === index ? { ...line, quantity, map_room_ids } : line,
      ))
  }

  async function addEstimateLines(
    lines: Array<RoomSelection & {
      concept_code: string
      quantity: number | null
      units?: number
      days?: number
    }>,
  ) {
    if (lines.length === 0) return
    return call(
      `/api/admin/ops/restoration/projects/${projectId}/estimate`,
      { method: 'POST', body: JSON.stringify({ lines }) },
      'add-estimate',
    )
  }

  async function addFromCatalog(item: CatalogItem, quantity: number, map_room_ids?: string[] | null) {
    await addLines([
      {
        concept_code: item.concept_code,
        quantity: quantity > 0 ? quantity : 1,
        map_room_ids,
      },
    ])
  }

  async function addLines(
    lines: Array<RoomSelection & { concept_code: string; quantity: number | null }>,
  ) {
    if (!activeVisitId || lines.length === 0) return
    const result = await call(
      `/api/admin/ops/restoration/visits/${activeVisitId}/line-items`,
      { method: 'POST', body: JSON.stringify({ lines }) },
      'add-lines',
    )
    if (result?.placed) {
      dictation.change({ feedback: `${result.placed} added to Equipment. Open Pan to drag from Off map.` })
    }
    return result
  }

  async function runParse() {
    if (!activeVisit || !transcript.trim() || busy) return
    setBusy('parse')
    setError(null)
    try {
      const response = await fetch('/api/admin/ops/restoration/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project_id: projectId, transcript, include_visit_note: true }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not read that')
      // A different technician may have added work since this screen opened.
      const refreshed = await load()
      const visit = refreshed?.visits.find(v => v.id === activeVisit.id)
      if (!visit) throw new Error('Could not check this visit. Try scanning again.')
      dictation.scanned(result, visit)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read that')
    } finally {
      setBusy(null)
    }
  }

  const roomNames = useMemo(
    () => Object.fromEntries(detail?.areas.map((area) => [area.id, area.name]) ?? []),
    [detail?.areas],
  )
  function equipmentRoomName(room: string | null) {
    return room && roomNames[room] ? roomNames[room] : 'Unassigned'
  }
  function equipmentRoomSummary(ids: string[]) {
    return unitsByRoom(ids, equipmentLocations.rooms)
      .map(group => `${equipmentRoomName(group.room)} × ${group.ids.length}`).join(' · ')
  }
  const hasAnchorWalls = planData.walls.some((wall) => !wall.isPartialHeight)
  const hasRoomWalls = planData.walls.some(wall => wall.areaId)
  const measuredCount = planData.areas.filter(area => roomDimensions(area.geometry)).length
  const showStart = planReady && !hasRoomWalls && !editingRoom && !closetDraft && planTool === 'move'
  const [fitRevision, setFitRevision] = useState(0)
  const placingRoom = firstRoomOpen || planTool === 'attach'
  const selectedAttachWall = planData.walls.find((wall) => wall.id === attachWall?.wallId)
  const attachOptions = detail?.areas.filter((area) => area.id !== selectedAttachWall?.areaId) ?? []
  const roomToAttach = attachOptions.find((area) => area.id === attachAreaId)
  const creatingRoom = attachAreaId === 'new' || (!attachAreaId && attachOptions.length === 0)
  const placementName = creatingRoom ? roomDraft.name.trim() : roomToAttach?.name
  const placementAreaId = creatingRoom ? newRoomId : roomToAttach?.id
  const needsDimensions = creatingRoom || Boolean(firstRoomOpen && roomToAttach) || Boolean(roomToAttach &&
    !roomDimensions(roomToAttach.geometry) &&
    !planData.walls.some((wall) => wall.areaId === roomToAttach.id))
  const enteredDimensions = needsDimensions && roomDimensions({
    length_ft: Number(roomDraft.lengthFt),
    width_ft: Number(roomDraft.widthFt),
  })
  const newRoom = creatingRoom ? {
    name: roomDraft.name.trim(),
    ceilingFt: Number(roomDraft.ceilingFt),
  } : undefined
  const placementRequest: RoomPlacementRequest | null = attachWall && placementAreaId ? {
    ...attachWall,
    areaId: placementAreaId,
    rotate: attachRotated,
    ...(enteredDimensions || {}),
  } : null
  let roomPreview: ReturnType<typeof buildRoomPlacement> | null = null
  let placementError: string | null = null
  if (planTool === 'attach' && placementRequest && (!needsDimensions || enteredDimensions)) {
    try {
      roomPreview = buildRoomPlacement(planData.nodes, planData.walls, roomToAttach?.geometry ?? null, placementRequest)
    } catch (error) {
      placementError = error instanceof Error ? error.message : 'Could not preview the room.'
    }
  }

  function resetAttachment() {
    setAttachWall(null)
    setAttachAreaId('')
    setAttachRotated(false)
    setFirstRoomOpen(false)
    setRoomDraft({ name: '', lengthFt: '', widthFt: '', ceilingFt: '8' })
    setAttachMessage(null)
  }

  function startRoomPlacement(standalone = false) {
    resetAttachment()
    closePoint()
    setRoomsOpen(false)
    setEditingRoom(null)
    setNewRoomId(crypto.randomUUID())
    if (standalone || !hasAnchorWalls) setAttachAreaId('new')
    setFirstRoomOpen(standalone || !hasAnchorWalls)
    setPlanTool(standalone || !hasAnchorWalls ? 'move' : 'attach')
  }

  async function savePlacedRoom() {
    if (!placementName || !placementAreaId || attachingRoom || (needsDimensions && !enteredDimensions)) return
    const command = firstRoomOpen
      ? { first: true, areaId: placementAreaId, ...enteredDimensions }
      : placementRequest && roomPreview && { ...placementRequest, preview: roomPreview.corners }
    if (!command) return

    setAttachingRoom(true)
    setAttachMessage(null)
    try {
      await saveRoomRequest('POST', { ...command, newRoom })
      const [refreshed] = await Promise.all([loadPlan(), load()])
      setFitRevision(n => n + 1)
      resetAttachment()
      setPlanTool('move')
      setRoomsOpen(false)
      setEditingRoom(null)
      setAttachMessage({
        text: refreshed
          ? firstRoomOpen ? `${placementName} is on the map.` : `${placementName} is attached.`
          : `${placementName} was saved. Refresh to see the updated map.`,
      })
    } catch (error) {
      setAttachMessage({
        text: error instanceof Error ? error.message : 'Could not save this room. Try again.',
        error: true,
      })
    } finally {
      setAttachingRoom(false)
    }
  }

  async function saveRoomRequest(method: 'POST' | 'PATCH', body: object) {
    const response = await fetch(
      `/api/admin/ops/restoration/projects/${projectId}/room-placement`,
      {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, version: planData.version }),
      },
    )
    if (!response.ok) {
      const result = await response.json().catch(() => ({}))
      if (response.status === 409) await Promise.all([loadPlan(), load()])
      throw new Error(result.error ?? 'Could not save this room. Try again.')
    }
  }

  function closeCloset() {
    setClosetDraft(null)
    setAdjustCloset(true)
    setAutomaticDoor(true)
    setPlanTool('move')
    setAttachMessage(null)
  }

  async function editMap(action: PlanAction) {
    if (mapSaving || !planReady || attachingRoom || (placingRoom && !(firstRoomOpen && action.type === 'undo'))) return
    if (firstRoomOpen && action.type === 'undo') {
      if ((roomDraft.name || roomDraft.lengthFt || roomDraft.widthFt) && !window.confirm('Discard this unsaved room and undo the last map edit?')) return
      resetAttachment()
    }
    if (editingRoom) {
      setAttachMessage({ text: 'Save or cancel the room edit first.', error: true })
      return
    }
    setMapSaving(true)
    setAttachMessage(null)
    try {
      const response = await fetch(`/api/admin/ops/restoration/projects/${projectId}/walls`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: planData.version, action }),
      })
      if (!response.ok) {
        if (response.status === 409) await Promise.all([loadPlan(), load()])
        const result = await response.json().catch(() => ({}))
        throw new Error(result.error || 'Could not save this map edit.')
      }
      const closetSaved = action.type === 'closet' || action.type === 'removeCloset'
      if (closetSaved) closeCloset()
      const [refreshed] = await Promise.all([loadPlan(), load()])
      if (!refreshed) throw new Error('Edit saved. Refresh to see the latest map.')
      if (['clear', 'redraw', 'undo'].includes(action.type)) {
        setFitRevision(n => n + 1)
        setPlanTool('move')
        closePoint()
        setSelectedEquipmentId(null)
        setToolsOpen(false)
      }
      if (action.type === 'clear') startRoomPlacement(true)
      if (action.type === 'redraw') setAttachMessage({ text: 'Rooms drawn from saved measurements.' })
      if (closetSaved) setAttachMessage({ text: action.type === 'closet' ? 'Closet saved.' : 'Closet removed.' })
      if (action.type === 'move' && action.moves.length === 1) {
        const moved = action.moves[0]
        const areaId = planData.walls.find(w => w.areaId && (w.startNodeId === moved.id || w.endNodeId === moved.id))?.areaId
        if (areaId) {
          const loop = outline(planData.nodes.map(n => n.id === moved.id ? moved : n), planData.walls, areaId)
          if (loop) {
            const measured = measureOutline(loop, [])
            setAttachMessage({ text: `${roomNames[areaId]} · ${measured.floor_sqft} SF floor · ${measured.plan_perimeter_ft} LF perimeter` })
          }
        }
      }
      if (action.type === 'finishRoom') {
        setPlanTool('move')
        setToolsOpen(false)
        setRoomsOpen(false)
        setAttachMessage({ text: action.newRoom ? `${action.newRoom.name} added to Rooms.` : `${roomNames[action.areaId]} linked. Affected measurements kept.` })
      }
      if (action.type === 'inset') {
        setPlanTool('move')
        setAttachMessage({ text: 'Inset saved. Affected measurements kept.' })
      }
      if (action.type === 'pivot') {
        setPlanTool('corner')
        setAttachMessage({ text: 'Pivot added. Drag the new corner to angle the wall.' })
      }
      if (action.type === 'detach') {
        setPlanTool('resize')
        setAttachMessage({ text: 'Room detached. Drag it into position or use Attach room again.' })
      }
      if (action.type === 'undo') {
        setAttachMessage({ text: 'Last map edit undone. Affected measurements kept.' })
      }
    } catch (error) {
      setAttachMessage({ text: error instanceof Error ? error.message : 'Could not save this map edit.', error: true })
    } finally {
      setMapSaving(false)
    }
  }

  async function saveRoomEdits(area: Detail['areas'][number], fields: RoomMeasurements, dimensions?: RoomDimensions) {
    await saveRoomRequest('PATCH', { areaId: area.id, updatedAt: area.updated_at, fields, dimensions })
    const [refreshed] = await Promise.all([loadPlan(), load()])
    if (dimensions) {
      setFitRevision(n => n + 1)
      setRoomsOpen(false)
      setToolsOpen(false)
      setPlanTool('move')
    }
    setEditingRoom(null)
    setAttachMessage({ text: refreshed ? `${fields.name} was saved.` : 'Room saved. Refresh to see the updated map.' })
  }

  if (loading) {
    return (
      <div className="text-muted-foreground flex items-center gap-2 p-6 text-sm">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading project…
      </div>
    )
  }
  if (!detail || !project) {
    return <div className="p-6 text-sm">{error ?? 'Project not found.'}</div>
  }

  const address = project.ops_service_addresses
  const customer = project.ops_customers
  const runningEquipment = detail.equipment.filter((e) => !e.removed_at && e.placed_on <= ledgerMoment)
  const closed = project.status === 'closed'
  const financiallyLocked = closed || Boolean(project.invoice_id)
  // Number units within their equipment type, independent of date batches.
  // Pulling or restoring a fan should not renumber its neighbors.
  const unitNumbers = new Map<string, number>()
  const counts = new Map<string, number>()
  for (const unit of detail.equipment) {
    const number = (counts.get(unit.catalog_code) ?? 0) + 1
    counts.set(unit.catalog_code, number)
    unitNumbers.set(unit.id, number)
  }

  function pulledEquipmentRow(
    placementId: string,
    code: string,
    { placedOn, removedOn }: { placedOn: string; removedOn: string | null },
    unitPrice: number,
  ) {
    if (!removedOn || financiallyLocked) return null
    const amount = unitDays(placedOn, removedOn, ledgerMoment) * unitPrice
    const key = `restore-${placementId}`
    const room = equipmentRoomName(equipmentLocations.rooms.get(placementId) ?? null)
    const unit = `Unit ${unitNumbers.get(placementId)}`
    const target = `${code} ${unit} in ${room}, in ${shortDate(placedOn)}, out ${shortDate(removedOn)}, ID ${placementId.slice(-8)}`
    return (
      <div key={placementId} className="border-border/60 flex w-full flex-wrap items-center gap-2 border-t pt-2 text-xs">
        <div className="mr-auto min-w-0 [overflow-wrap:anywhere]">
          <div className="font-medium">{unit} · {room}</div>
          <div className="text-muted-foreground">Pulled {shortDate(removedOn)}</div>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
          <Button type="button" size="sm" variant="outline"
            className="h-9 gap-1 border-sky-500/40 px-2 text-sky-700 dark:text-sky-300"
            disabled={busy !== null}
            aria-label={`Restore ${code} ${unit} in ${room}, pulled ${shortDate(removedOn)}`}
            onClick={async () => {
              setNotice(null)
              const restored = await call(
                `/api/admin/ops/restoration/equipment/${placementId}`,
                {
                  method: 'PATCH',
                  body: JSON.stringify({ project_id: projectId, removed_at: null, expected_removed_on: removedOn }),
                },
                key,
              )
              if (restored) setNotice(`${code} ${unit} restored. Billing continues from ${shortDate(placedOn)}.`)
            }}>
            <RotateCcw aria-hidden="true" /> {busy === key ? 'Restoring…' : 'Restore'}
          </Button>
          <RestorationChargeRemoveButton
            target={target}
            amount={amount}
            disabled={busy !== null}
            onRemove={() => removeCharge(
              `/api/admin/ops/restoration/equipment/${placementId}?projectId=${encodeURIComponent(projectId)}`,
              `del-equipment-${placementId}`,
              `Removed one ${code} placement and refreshed the job total.`,
            )}
          />
        </div>
      </div>
    )
  }

  const visitNoteText = noteTextFor(noteEdit, activeVisit)
  const visitDay = toDateKey(new Date())
  const reviewData = {
    today: visitDay,
    air: detail.air_readings,
    points: detail.reading_points,
    photos: detail.photos,
    equipment: detail.equipment,
  }
  const review = restorationVisitReview(activeVisit, reviewData)
  const materialReadingCount = review.materials
  const photoCount = review.photos
  const unsavedNote = Boolean(noteTranscript.trim()) || noteIsDirty(noteEdit, activeVisit)
  const roomsMissing = planReady && (roomVolumes.length === 0 || missingFloor)
  const needsReview = !closed && review.showReminders
  const missingBenchmarkCount = detail.reading_points.filter(
    point => point.restoration_readings.length > 0 && point.dry_standard == null,
  ).length
  const missingReadingCount = detail.reading_points.filter(
    point => point.restoration_readings.length === 0,
  ).length
  const hasIncompleteEvidence = missingBenchmarkCount > 0 ||
    missingReadingCount > 0 || detail.reading_points.length === 0
  const benchmarkReview = missingBenchmarkCount > 0
    ? `Record a benchmark for ${missingBenchmarkCount} monitored ${missingBenchmarkCount === 1 ? 'point' : 'points'}.`
    : 'Review missing material readings.'
  const reviewItems = [
    { id: 'loss-source', label: 'Select the source of loss', missing: !project.source_of_loss },
    { id: 'floor-plan', label: 'Check room measurements', missing: roomsMissing },
    { id: 'work-charges', label: 'No mitigation work logged', missing: review.workMissing && !financiallyLocked },
    { id: 'equipment-charges', label: 'No equipment logged', missing: review.equipmentMissing && !financiallyLocked },
    { id: 'visit-air-readings', label: `Air readings: ${review.missingAir.join(', ')}`, missing: review.missingAir.length > 0 },
    { id: 'visit-note-section', label: unsavedNote ? 'Save the visit note' : 'No visit note saved', missing: unsavedNote || review.noteMissing },
    { id: 'material-readings', label: 'No material readings logged', missing: materialReadingCount === 0 },
    { id: 'visit-photos', label: 'No photos uploaded', missing: photoCount === 0 },
  ].filter(item => needsReview && item.missing)
  const reviewIds = new Set(reviewItems.map(item => item.id))
  const otherVisitsToReview = !closed && activeVisit && !isMitigation
    ? detail.visits.filter(visit => {
        if (visit.id === activeVisitId || visit.status !== 'completed') return false
        const result = restorationVisitReview(visit, reviewData)
        return result.showReminders && (
          result.noteMissing || result.missingAir.length > 0 || result.materials === 0 ||
          result.photos === 0 || result.workMissing || result.equipmentMissing
        )
      })
    : []

  function sectionReviewClass(id: string) {
    return reviewIds.has(id) ? REVIEW_ACCENT : ''
  }

  const equipmentTally = activeVisitDate ? equipmentLeftRunning(detail.equipment, activeVisitDate) : ''
  const countEdit = equipmentCountEdit(visitNoteText, equipmentTally)
  const canSwitchVisit = busy === null && !draftPoint
  const dayLabel = activeVisitDate === visitDay ? 'Today'
    : activeVisitDate && activeVisitDate > visitDay ? 'Upcoming' : 'Past visit'
  const multipleVisitsOnDay = detail.visits.some(
    visit => visit.id !== activeVisitId && visit.appointment_date === activeVisitDate,
  )
  const visitBar = (
    <div className={`${planLayout.visitBar} flex min-w-0 shrink-0 items-center justify-between gap-2 px-2.5 py-1.5 text-sm`}>
      <span role="status" className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-semibold">{activeVisit ? visitName(activeVisit) : 'No visit selected'}</span>
        {activeVisit && (
          <span className="text-xs">
            {visitDateLabel(activeVisit.appointment_date)}
            {multipleVisitsOnDay ? ` · ${activeVisit.start_time.slice(0, 5)}` : ''}
            {' · '}{dayLabel}
          </span>
        )}
      </span>
      {detail.visits.length > 1 && (
        <label className="relative flex min-h-9 shrink-0 items-center gap-1 rounded-md border border-current/30 px-2 text-xs font-medium focus-within:outline-2 has-disabled:opacity-50">
          Change <ChevronDown className="size-3.5" aria-hidden="true" />
          <select
            aria-label="Change visit"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
            value={activeVisitId ?? ''}
            disabled={!canSwitchVisit}
            onChange={e => { closePoint(); setActiveVisitId(e.target.value) }}
          >
            {detail.visits.map(visit => (
              <option key={visit.id} value={visit.id}>
                {visitName(visit)} · {visitDateLabel(visit.appointment_date)} · {visit.start_time.slice(0, 5)}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  )

  const visitAirCount = activeVisitId
    ? detail.air_readings.filter(reading => reading.appointment_id === activeVisitId).length
    : 0

  const visitDehus = activeVisitDate ? detail.equipment.filter(unit =>
    isDehumidifier(unit.catalog_code) && unit.placed_on <= activeVisitDate &&
    (!unit.removed_on || unit.removed_on >= activeVisitDate),
  ) : []
  const outletUnits = visitDehus.map((unit, index) => {
    const name = EQUIPMENT_CODES.find(code => code.code === unit.catalog_code)?.label ?? unit.catalog_code
    const room = detail.areas.find(area => area.id === equipmentLocations.rooms.get(unit.id))?.name
    return { id: unit.id, label: [visitDehus.length > 1 ? `${name} ${index + 1}` : name, room].filter(Boolean).join(' · ') }
  })

  async function logAirReading(reading: NewAirReading) {
    if (!activeVisitId) return false
    const result = await call(
      `/api/admin/ops/restoration/projects/${projectId}/readings`,
      {
        method: 'POST',
        body: JSON.stringify({ kind: 'air', appointment_id: activeVisitId, ...reading }),
      },
      'air-reading',
    )
    return result != null
  }

  function editAirReading(readingId: string, patch: AirValues) {
    return call(
      `/api/admin/ops/restoration/air-readings/${readingId}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
      `air-${readingId}`,
    )
  }

  const mapToolsButton = (
    <Button type="button" variant="outline" size="sm" className="h-10 min-w-0 gap-1 px-1"
      aria-label="Map tools" aria-expanded={toolsOpen} aria-controls="floor-plan-tools"
      onClick={() => setToolsOpen(open => !open)}>
      <SlidersHorizontal className="size-4" aria-hidden="true" />
      <span className={fullPlan ? 'max-[420px]:capitalize' : undefined}>
        <span className={fullPlan ? 'max-[420px]:hidden' : undefined}>Map </span>tools
      </span>
    </Button>
  )

  const readingsButton = (
    <Button type="button" size="sm" variant={planTool === 'pin' ? 'default' : 'outline'}
      className={`h-10 min-w-0 gap-1 px-1 ${planTool === 'pin' ? ACTION_BUTTON : ''}`}
      aria-pressed={planTool === 'pin'}
      disabled={!planReady || !activeVisitId || !!closetDraft || placingRoom || attachingRoom || mapSaving || busy !== null}
      onClick={() => {
        closePoint()
        if (planTool === 'pin') {
          setPlanTool('move')
          return
        }
        resetAttachment()
        setRoomsOpen(false)
        setEditingRoom(null)
        setToolsOpen(false)
        setSelectedEquipmentId(null)
        setPlanTool('pin')
      }}>
      <Droplets className="size-4" aria-hidden="true" /> Readings
    </Button>
  )

  const undoMapButton = (
    <Button type="button" size="sm" variant="outline" className="h-10 min-w-0 gap-1 px-1"
      title="Undo up to 10 saved map edits. Room entries and affected measurements stay in Rooms."
      disabled={!!closetDraft || !planReady || !planData.canUndo || mapSaving || attachingRoom || planTool === 'attach' || Boolean(editingRoom)}
      onClick={() => void editMap({ type: 'undo' })}>
      <Undo2 className="h-4 w-4" aria-hidden="true" /> Undo
    </Button>
  )

  const attachSubmit = planTool === 'attach' && placementName ? (
    <Button type="submit" form="room-placement-form" className="mt-2 w-full sm:w-auto"
      disabled={!roomPreview || attachingRoom}>
      {attachingRoom ? 'Saving…' : `Attach ${placementName}`}
    </Button>
  ) : null

  return (
    <div
      data-visit-stage={activeVisit?.visit_type ?? undefined}
      style={inTechPortal ? { '--visit-sticky-top': `${techHeaderHeight}px` } as CSSProperties : undefined}
      className={`${planLayout.visitPage} mx-auto flex max-w-3xl flex-col gap-4 rounded-xl px-1 pt-4 pb-28 sm:px-4`}
    >
      <div
        className={`${planLayout.stickyVisit} sticky z-20 overflow-hidden rounded-lg shadow-md`}
        inert={fullPlan}
      >
        {visitBar}
      </div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Droplets className="h-5 w-5 text-sky-600" />
            <h1 className="text-2xl font-semibold">
              {customer?.business_name || customer?.full_name || 'Water loss'}
            </h1>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge variant={category === 3 ? 'destructive' : 'secondary'}>
              Category {category}
            </Badge>
            {afterHours ? <Badge variant="outline">After hours</Badge> : null}
            <Badge variant={closed ? 'secondary' : 'default'}>
              {closed ? 'Closed' : 'Active'}
            </Badge>
            <select
              id="loss-source"
              aria-label="Source of loss"
              className={`bg-background scroll-mt-36 h-7 rounded-md border px-2 text-xs ${reviewIds.has('loss-source') ? REVIEW_ACCENT : 'border-input'}`}
              value={project.source_of_loss ?? ''}
              onChange={(e) =>
                void call(
                  `/api/admin/ops/restoration/projects/${projectId}`,
                  {
                    method: 'PATCH',
                    body: JSON.stringify({ source_of_loss: e.target.value }),
                  },
                  'source-of-loss',
                )
              }
            >
              <option value="" disabled>
                Source of loss
              </option>
              {LOSS_SOURCES.map((source) => (
                <option key={source.value} value={source.value}>
                  {source.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <CustomerContact phone={customer?.phone} className="min-w-64" />
      </div>

      {/*
        Pinned to the bottom of the screen rather than the top of the page.
        This screen is several thousand pixels long and the work happens far
        down it — an error banner at the top is one Charles scrolled past
        without seeing, while a reading he had just taken quietly failed to
        save. A message about something that just went wrong has to appear
        where the thing that went wrong is.
      */}
      {error ? (
        <div
          role="alert"
          className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-lg sm:inset-x-6"
        >
          <div className="border-destructive/40 bg-destructive text-destructive-foreground flex items-start gap-3 rounded-lg border px-4 py-3 text-sm shadow-lg">
            <span className="min-w-0 flex-1">{error}</span>
            <button
              type="button"
              aria-label="Dismiss"
              className="shrink-0 opacity-80 hover:opacity-100"
              onClick={() => setError(null)}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : null}
      {!error && notice ? (
        <div
          role="status"
          className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-lg sm:inset-x-6"
        >
          <div className="flex items-start gap-3 rounded-lg border border-emerald-300 bg-emerald-700 px-4 py-3 text-sm text-white shadow-lg dark:border-emerald-800">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1">{notice}</span>
            <button
              type="button"
              aria-label="Dismiss"
              className="shrink-0 opacity-80 hover:opacity-100"
              onClick={() => setNotice(null)}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : null}

      {lossWarnings.map((warning) => (
        <Card
          key={warning.key}
          className={`p-4 text-sm ${
            warning.severity === 'critical'
              ? 'border-red-300 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200'
              : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200'
          }`}
        >
          <p className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4" />
            {warning.title}
          </p>
          <p className="mt-1">{warning.detail}</p>
          <div className="mt-2 flex items-center justify-between gap-2">
            <p className="text-xs opacity-70">
              {warning.source} · internal only
            </p>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 text-xs"
              onClick={() =>
                void call(
                  `/api/admin/ops/restoration/projects/${projectId}`,
                  {
                    method: 'PATCH',
                    body: JSON.stringify({
                      acknowledge_warning: warning.key,
                    }),
                  },
                  `ack-${warning.key}`,
                )
              }
            >
              Got it
            </Button>
          </div>
        </Card>
      ))}

      {address ? (
        <Card className={SECTION_CARD}>
          <h2 className={`${SECTION_TITLE} mb-2`}>
            <MapPin className={SECTION_ICON} /> Service address
          </h2>
          <p className="text-sm">
            {address.street_1}
            {address.street_2 ? `, ${address.street_2}` : ''}
          </p>
          <p className="text-muted-foreground mb-3 text-sm">
            {address.city}, {address.state} {address.zip_code}
          </p>
          {address.gate_code ? (
            <p className="text-muted-foreground mb-3 text-xs">
              Gate: {address.gate_code}
            </p>
          ) : null}
          <DirectionsButtons address={address} />
          <div className="mt-3 empty:hidden">
            <StreetViewCard address={address} showUnavailable />
          </div>
        </Card>
      ) : null}

      {customer && <RestorationCustomerMessages projectId={projectId} className={SECTION_CARD} />}

      {/* ── Estimate ───────────────────────────────────────── */}
      <Card className={SECTION_CARD}>
        <button
          type="button"
          className="flex w-full items-center justify-between gap-3 text-left"
          onClick={() => setEstimateOpen((open) => !open)}
        >
          <span>
            <span className={SECTION_TITLE}>
              <FileText className={SECTION_ICON} /> Estimate
            </span>
            <span className="text-muted-foreground mt-1 block text-sm">
              {estimateTotal > 0
                ? `${detail.estimate_lines.length} line${
                    detail.estimate_lines.length === 1 ? '' : 's'
                  } · ${money(estimateTotal)}`
                : 'What it is going to cost — the first thing they ask.'}
            </span>
          </span>
          <span className="text-muted-foreground text-xs">
            {estimateOpen
              ? 'Hide'
              : estimateTotal > 0
                ? 'Open'
                : 'Give estimate'}
          </span>
        </button>

        {estimateOpen ? (
          <div className="mt-4 flex flex-col gap-3">
            <Label
              htmlFor="estimate-dictate"
              className="flex items-center gap-2"
            >
              <Mic className="h-4 w-4" /> Say what you expect to do
            </Label>
            <Textarea
              id="estimate-dictate"
              rows={2}
              value={estimateTranscript}
              onChange={(e) => setEstimateTranscript(e.target.value)}
              placeholder="extract 400 square feet of carpet, remove pad, 4 foot flood cut 60 feet, dump fee, 3 monitors"
            />
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                className={`${ACTION_BUTTON} gap-2`}
                disabled={
                  busy === 'estimate-parse' || !estimateTranscript.trim()
                }
                onClick={async () => {
                  setBusy('estimate-parse')
                  setError(null)
                  try {
                    const response = await fetch(
                      '/api/admin/ops/restoration/parse',
                      {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          project_id: projectId,
                          transcript: estimateTranscript,
                        }),
                      },
                    )
                    const result = await response.json()
                    if (!response.ok)
                      throw new Error(result.error || 'Could not read that')
                    setEstimateProposed(result.lines ?? [])
                    setEstimateUnmatched(result.unmatched ?? [])
                  } catch (e) {
                    setError(
                      e instanceof Error ? e.message : 'Could not read that',
                    )
                  } finally {
                    setBusy(null)
                  }
                }}
              >
                {busy === 'estimate-parse' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
                Scan
              </Button>
              {estimateProposed.length > 0 ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={estimateProposed.some(line => !line.daily && !(proposedWork(line).quantity > 0))}
                  onClick={async () => {
                    const added = await addEstimateLines(
                      estimateProposed.map((p) => {
                        // "Eight fans" heard on equipment is eight units, and
                        // the days come from the schedule unless they were
                        // spoken — never from the unit count.
                        if (p.daily) {
                          const units = p.quantity ?? 1
                          const days = p.days ?? quotedDryingDays
                          return {
                            concept_code: p.conceptCode,
                            quantity: units * days,
                            units,
                            days,
                          }
                        }
                        return proposedWork(p)
                      }),
                    )
                    if (!added) return
                    setEstimateProposed([])
                    setEstimateUnmatched([])
                    setEstimateTranscript('')
                  }}
                >
                  Add all {estimateProposed.length}
                </Button>
              ) : null}
            </div>

            {estimateProposed.length > 0 ? (
              <div className="border-border/60 overflow-hidden rounded-md border">
                <div
                  className={`${PANEL_HEAD} flex items-center justify-between gap-2`}
                >
                  <span>
                    Priced for Category {category}
                    {afterHours ? ', after hours' : ''}. Set a quantity and add.
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setEstimateProposed([])
                      setEstimateUnmatched([])
                    }}
                  >
                    Clear
                  </button>
                </div>
                {estimateProposed.map((line, index) => (
                  <LineCandidateRow
                    key={`${line.code}-${index}`}
                    code={line.code}
                    label={line.label}
                    unit={line.unit}
                    unitPrice={line.unitPrice}
                    daily={line.daily}
                    defaultDays={line.days ?? quotedDryingDays}
                    defaultQuantity={line.quantity}
                    rooms={roomsFor(line.unit)}
                    initialRoomIds={line.map_room_ids}
                    onDraft={updateEstimateDraft(index)}
                    onAdd={async (quantity, parts, map_room_ids) => {
                      const added = await addEstimateLines([
                        { concept_code: line.conceptCode, quantity, map_room_ids, ...parts },
                      ])
                      if (!added) return
                      setEstimateProposed((current) =>
                        current.filter((_, i) => i !== index),
                      )
                    }}
                    onDismiss={() =>
                      setEstimateProposed((current) =>
                        current.filter((_, i) => i !== index),
                      )
                    }
                  />
                ))}
                {estimateUnmatched.length > 0 ? (
                  <p className="text-muted-foreground border-border/60 border-t px-3 py-2 text-xs">
                    Couldn&apos;t match: {estimateUnmatched.join(', ')}
                  </p>
                ) : null}
              </div>
            ) : null}

            <div className="flex flex-col gap-2">
              <Label htmlFor="estimate-search">Add by hand</Label>
              <Input
                id="estimate-search"
                value={estimateQuery}
                onChange={(e) => setEstimateQuery(e.target.value)}
                placeholder="extraction, flood cut, pad…"
              />
              {estimateQuery.trim().length > 1 ? (
                <div className="border-border/60 max-h-64 overflow-y-auto rounded-md border">
                  {catalog
                    .filter(
                      (item) =>
                        item.label
                          .toLowerCase()
                          .includes(estimateQuery.trim().toLowerCase()) ||
                        item.code
                          .toLowerCase()
                          .includes(estimateQuery.trim().toLowerCase()),
                    )
                    .slice(0, 30)
                    .map((item) => (
                      <LineCandidateRow
                        key={item.concept_code}
                        code={item.code}
                        label={item.label}
                        unit={item.unit}
                        unitPrice={item.unit_price}
                        billable={item.billable}
                        daily={item.daily}
                        defaultDays={quotedDryingDays}
                        defaultQuantity={null}
                        rooms={roomsFor(item.unit)}
                        onAdd={(quantity, parts, map_room_ids) =>
                          addEstimateLines([
                            {
                              concept_code: item.concept_code,
                              quantity,
                              map_room_ids,
                              ...parts,
                            },
                          ])
                        }
                      />
                    ))}
                </div>
              ) : null}
            </div>

            {detail.estimate_lines.length > 0 ? (
              <div className="flex flex-col divide-y">
                {detail.estimate_lines.map((line) => (
                  <div
                    key={line.id}
                    className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 text-sm"
                  >
                    <span className="min-w-0 basis-full sm:flex-1">{line.name_snapshot}</span>
                    {line.units != null ? (
                      // Equipment keeps the two numbers it was quoted with, so a
                      // day added or a fan pulled is one edit, not mental
                      // arithmetic redone against a bare 24.
                      <>
                        <Input
                          className="h-8 w-14 text-right"
                          type="number"
                          min={0}
                          step="any"
                          aria-label="How many"
                          defaultValue={Number(line.units)}
                          onBlur={(e) => {
                            const units = Number(e.target.value)
                            if (units > 0 && units !== Number(line.units)) {
                              void call(
                                `/api/admin/ops/restoration/estimate-lines/${line.id}`,
                                {
                                  method: 'PATCH',
                                  body: JSON.stringify({ units }),
                                },
                                `est-${line.id}`,
                              )
                            }
                          }}
                        />
                        <span className="text-muted-foreground text-xs">×</span>
                        <Input
                          className="h-8 w-14 text-right"
                          type="number"
                          min={0}
                          step="any"
                          aria-label="Days"
                          defaultValue={Number(line.days ?? 1)}
                          onBlur={(e) => {
                            const days = Number(e.target.value)
                            if (days > 0 && days !== Number(line.days ?? 1)) {
                              void call(
                                `/api/admin/ops/restoration/estimate-lines/${line.id}`,
                                {
                                  method: 'PATCH',
                                  body: JSON.stringify({ days }),
                                },
                                `est-${line.id}`,
                              )
                            }
                          }}
                        />
                        <span className="text-muted-foreground w-10 text-xs">
                          days
                        </span>
                      </>
                    ) : (
                      <>
                        <SavedQuantity
                          label={line.name_snapshot}
                          quantity={line.quantity}
                          disabled={Boolean(project.estimate_signed_at) || financiallyLocked || busy === `qty-${line.id}`}
                          onSave={quantity => call(
                            `/api/admin/ops/restoration/estimate-lines/${line.id}`,
                            { method: 'PATCH', body: JSON.stringify({ quantity }) },
                            `qty-${line.id}`,
                          )}
                        />
                        <span className="text-muted-foreground w-10 text-xs">
                          {line.unit}
                        </span>
                      </>
                    )}
                    {/*
                      The rate is editable because some of a water loss is
                      bought rather than performed: hired demolition labor costs
                      whatever that contractor charges. The catalog price is the
                      starting number.
                    */}
                    <label className="flex items-center gap-1">
                      <span className="text-muted-foreground text-xs">@</span>
                      <Input
                        className="h-8 w-20 text-right"
                        type="number"
                        min={0}
                        step="any"
                        aria-label="Rate"
                        defaultValue={Number(line.unit_price)}
                        onBlur={(e) => {
                          const unitPrice = Number(e.target.value)
                          if (
                            unitPrice > 0 &&
                            unitPrice !== Number(line.unit_price)
                          ) {
                            void call(
                              `/api/admin/ops/restoration/estimate-lines/${line.id}`,
                              {
                                method: 'PATCH',
                                body: JSON.stringify({ unit_price: unitPrice }),
                              },
                              `est-${line.id}`,
                            )
                          }
                        }}
                      />
                    </label>
                    <span className="w-20 text-right font-medium">
                      {money(Number(line.line_total))}
                    </span>
                    <button
                      type="button"
                      aria-label="Remove estimate line"
                      onClick={() =>
                        void call(
                          `/api/admin/ops/restoration/estimate-lines/${line.id}`,
                          { method: 'DELETE' },
                          `est-del-${line.id}`,
                        )
                      }
                    >
                      <Trash2 className="text-muted-foreground h-4 w-4" />
                    </button>
                    {line.units == null && !isTrimDetach(line.restoration_catalog_code) && !project.estimate_signed_at && !financiallyLocked && roomsFor(line.unit).length > 0 && (
                      <MapQuantityPicker saved label={line.name_snapshot} rooms={roomsFor(line.unit)}
                        unit={line.unit} ids={line.map_room_ids ?? null} disabled={busy !== null}
                        onChange={ids => void call(
                          `/api/admin/ops/restoration/estimate-lines/${line.id}`,
                          { method: 'PATCH', body: JSON.stringify(ids ? { map_room_ids: ids } : { quantity: Number(line.quantity) }) },
                          `rooms-${line.id}`,
                        )}
                      />
                    )}
                  </div>
                ))}
                <div className="flex items-center justify-between pt-2 text-base font-semibold">
                  <span>Estimate total</span>
                  <span className="text-sky-700 tabular-nums dark:text-sky-300">
                    {money(estimateTotal)}
                  </span>
                </div>
              </div>
            ) : null}

            {detail.estimate_lines.length > 0 && !closed ? (
              <Button
                variant="outline"
                className="w-full gap-2"
                disabled={busy === 'copy-estimate'}
                onClick={() =>
                  void call(
                    `/api/admin/ops/restoration/projects/${projectId}/estimate`,
                    { method: 'PUT', body: JSON.stringify({}) },
                    'copy-estimate',
                  )
                }
              >
                <Plus className="h-4 w-4" />
                {detail.project.estimate_copied_at
                  ? 'Copy to the work again'
                  : 'Start the work from this estimate'}
              </Button>
            ) : null}

            {detail.estimate_lines.length > 0 ? (
              <div className="border-border/60 flex flex-col gap-2 border-t pt-3">
                <Label className="text-sm">Send it to them</Label>
                <div className="flex flex-wrap gap-2">
                  <Input
                    className="h-9 min-w-48 flex-1"
                    type="email"
                    aria-label="Send estimate to email"
                    placeholder="email"
                    value={estimateEmail}
                    onChange={(e) => setEstimateEmail(e.target.value)}
                  />
                  <Input
                    className="h-9 min-w-36 flex-1"
                    type="tel"
                    aria-label="Send estimate to phone"
                    placeholder="phone"
                    value={estimatePhone}
                    onChange={(e) => setEstimatePhone(e.target.value)}
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    className={ACTION_BUTTON}
                    disabled={busy === 'send-estimate'}
                    onClick={async () => {
                      setBusy('send-estimate')
                      setSendResult(null)
                      setError(null)
                      try {
                        const response = await fetch(
                          `/api/admin/ops/restoration/projects/${projectId}/estimate/send`,
                          {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              email: true,
                              sms: true,
                              to_email: estimateEmail || null,
                              to_phone: estimatePhone || null,
                            }),
                          },
                        )
                        const result = await response.json()
                        if (!response.ok)
                          throw new Error(result.error || 'Could not send')
                        setSendResult(
                          [
                            result.sent.length > 0
                              ? `Sent by ${result.sent.join(' and ')}`
                              : 'Nothing sent',
                            ...(result.skipped ?? []),
                          ].join(' · '),
                        )
                        await load()
                      } catch (e) {
                        setError(
                          e instanceof Error ? e.message : 'Could not send',
                        )
                      } finally {
                        setBusy(null)
                      }
                    }}
                  >
                    {busy === 'send-estimate' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Mail className="h-4 w-4" />
                    )}
                    Send estimate
                  </Button>

                  {detail.project.estimate_signed_at ? (
                    <span className="flex items-center gap-2 text-sm text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="h-4 w-4" />
                      Signed by {detail.project.estimate_signed_name}
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setSignatureOpen(true)}
                    >
                      Get signature
                    </Button>
                  )}
                </div>

                {detail.project.estimate_sent_at ? (
                  <p className="text-muted-foreground text-xs">
                    Last sent{' '}
                    {new Date(detail.project.estimate_sent_at).toLocaleString()}
                  </p>
                ) : null}
                {sendResult ? (
                  <p className="text-muted-foreground text-xs">{sendResult}</p>
                ) : null}
                {detail.project.estimate_signed_at ? (
                  <p className="text-muted-foreground text-xs">
                    Signed estimates are locked. Changes go on the work below.
                  </p>
                ) : null}
              </div>
            ) : null}

            <SignatureModal
              isOpen={signatureOpen}
              onClose={() => setSignatureOpen(false)}
              totalAmount={estimateTotal}
              customerName={
                detail.project.ops_customers?.business_name ||
                detail.project.ops_customers?.full_name ||
                ''
              }
              onSave={async (signatureData, customerName) => {
                await call(
                  `/api/admin/ops/restoration/projects/${projectId}/estimate/signature`,
                  {
                    method: 'POST',
                    body: JSON.stringify({ signatureData, customerName }),
                  },
                  'estimate-signature',
                )
                setSignatureOpen(false)
              }}
            />
          </div>
        ) : null}
      </Card>

      {/* ── Visits ─────────────────────────────────────────── */}
      <Card className={SECTION_CARD}>
        <h2 className={`${SECTION_TITLE} mb-3`}>
          <CalendarDays className={SECTION_ICON} /> Visits
        </h2>
        <div className="flex flex-col gap-2">
          {detail.visits.map((visit) => (
            <button
              key={visit.id}
              type="button"
              aria-pressed={visit.id === activeVisitId}
              disabled={!canSwitchVisit}
              onClick={() => { closePoint(); setActiveVisitId(visit.id) }}
              className={`flex items-center justify-between rounded-md border px-3 py-2 text-left text-sm ${
                visit.id === activeVisitId
                  ? 'border-primary bg-primary/5'
                  : 'border-border/60 hover:bg-muted/50'
              }`}
            >
              <span>
                <span className="font-medium">{visitName(visit)}</span>
                <span className="text-muted-foreground">
                  {' '}
                  ·{' '}
                  {new Date(
                    `${visit.appointment_date}T12:00:00`,
                  ).toLocaleDateString('en-US', {
                    weekday: 'short',
                    month: 'short',
                    day: 'numeric',
                  })}{' '}
                  {visit.start_time.slice(0, 5)}
                </span>
                {visit.id === activeVisitId ? (
                  // Picking a visit is what decides the day readings and photos
                  // are filed under, and that was doing its work silently.
                  <span className="mt-0.5 block text-xs text-sky-700 dark:text-sky-300">
                    Readings and photos land on this day
                  </span>
                ) : null}
              </span>
              <Badge
                variant={visit.status === 'completed' ? 'secondary' : 'outline'}
              >
                {visit.status}
              </Badge>
            </button>
          ))}
          {detail.queue.filter((q) => q.status === 'queued').length > 0 ? (
            <p className="text-muted-foreground mt-1 text-xs">
              {detail.queue.filter((q) => q.status === 'queued').length} monitor
              visit(s) waiting in the tray — place them from the schedule.
            </p>
          ) : null}

          {/*
            Three monitors is the starting guess, not a promise. A closet that
            stalls or a customer who unplugged the equipment means a fourth, and
            there was no way to add one. It joins the tray rather than the
            calendar, because a monitor gets fitted around cleaning work by hand.
          */}
          {!closed ? (
            <Button
              variant="outline"
              size="sm"
              className="mt-1 gap-2"
              disabled={busy === 'add-monitor'}
              onClick={() =>
                void call(
                  `/api/admin/ops/restoration/projects/${projectId}/queue`,
                  { method: 'POST', body: JSON.stringify({}) },
                  'add-monitor',
                )
              }
            >
              <Plus className="h-4 w-4" /> Add another monitor visit
            </Button>
          ) : null}
        </div>
      </Card>

      {activeVisit && !closed ? (
        <Card className={SECTION_CARD}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className={SECTION_TITLE}>
                <Truck className={SECTION_ICON} />
                <span className="capitalize">
                  {activeVisit.visit_type}
                </span>{' '}
                visit
              </h2>
              <p className="text-muted-foreground mt-1 text-sm">
                {activeVisit.appointment_date} at{' '}
                {activeVisit.start_time.slice(0, 5)} ·{' '}
                {activeVisit.status.replace(/_/g, ' ')}
              </p>
            </div>
            {(() => {
              const action = nextVisitAction(activeVisit.status as VisitStatus)
              if (!action) return null
              return (
                <Button
                  size="lg"
                  className={ACTION_BUTTON}
                  disabled={busy === 'visit-status'}
                  onClick={() =>
                    void call(
                      `/api/admin/ops/appointments/${activeVisit.id}`,
                      {
                        method: 'PATCH',
                        body: JSON.stringify({ status: action.status }),
                      },
                      'visit-status',
                    )
                  }
                >
                  {busy === 'visit-status' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : null}
                  {action.label}
                </Button>
              )
            })()}
          </div>
          {activeVisit.status === 'booked' ||
          activeVisit.status === 'confirmed' ? (
            <p className="text-muted-foreground mt-2 text-xs">
              On My Way texts the customer that you are heading over.
            </p>
          ) : null}

          {/*
            A monitor visit is thirty minutes of readings. Walking it through
            on-my-way, start work, finish visit is three taps to record that
            nothing happened worth three taps — and leaving it on "on my way"
            afterwards is what actually occurs. One button closes it from
            wherever it got stuck.

            It texts the customer what was done and that the equipment stays
            running, which is the question somebody with fans in their basement
            actually has. Said on the button, because a control that sends a
            message should say so before it is pressed.
          */}
          {activeVisit.status !== 'completed' &&
          activeVisit.status !== 'cancelled' ? (
            <Button
              variant="outline"
              size="sm"
              className="mt-3 w-full gap-2"
              disabled={busy === 'close-visit'}
              onClick={() =>
                void call(
                  `/api/admin/ops/restoration/visits/${activeVisit.id}/close`,
                  { method: 'POST', body: JSON.stringify({}) },
                  'close-visit',
                )
              }
            >
              {busy === 'close-visit' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              Close this visit
            </Button>
          ) : null}
          {activeVisit.status !== 'completed' &&
          activeVisit.status !== 'cancelled' ? (
            <p className="text-muted-foreground mt-1 text-center text-xs">
              Texts the customer that the visit is done and the equipment keeps
              running.
            </p>
          ) : null}
        </Card>
      ) : null}

      {/* ── Floor plan ─────────────────────────────────────── */}
      {!closed ? (
        <Card id="floor-plan" className={`${SECTION_CARD} ${sectionReviewClass('floor-plan')}`}>
          {reviewIds.has('floor-plan') && (
            <p className={`mb-1 text-xs font-medium ${REVIEW_TEXT}`}>Room measurements to review</p>
          )}
          <div ref={workspace} popover={fullPlan ? 'manual' : undefined}
            tabIndex={fullPlan ? -1 : undefined}
            role={fullPlan ? 'region' : undefined} aria-label={fullPlan ? 'Full screen floor plan' : undefined}
            className={fullPlan
              ? planLayout.full + ' bg-background text-foreground fixed top-0 left-0 z-[100] m-0 flex h-dvh max-h-none w-full max-w-none flex-col overflow-clip overscroll-none border-0 p-0 pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] outline-none'
              : 'contents'}>
          {fullPlan && visitBar}
          {fullPlan && (
            <div className={planLayout.bar + " mx-auto grid w-full max-w-xl shrink-0 grid-cols-4 gap-1.5 px-2 py-1.5"}>
              {mapToolsButton}
              {readingsButton}
              {undoMapButton}
              <Button type="button" aria-label="Exit full screen" variant="outline" size="sm" className="h-10 gap-1 px-1" onClick={() => setFullPlan(false)}>
                <Minimize className="size-4" /> <span>Exit<span className="max-[420px]:sr-only"> full screen</span></span>
              </Button>
            </div>
          )}
          <WallPlan
            key={fitRevision}
            controlsPanel={{
              className: fullPlan ? planLayout.panel : 'contents',
              footer: fullPlan && attachSubmit,
              menu: (
                <>
          <div data-plan-menu={toolsOpen || undefined} className={!fullPlan ? '@container' : toolsOpen ? '@container max-h-[42dvh] shrink-0 overflow-y-auto overscroll-contain p-2' : 'hidden'}>
          <div className="mb-2 grid items-center gap-2 @min-[600px]:grid-cols-[auto_1fr]">
            {!fullPlan && (
              <div className="flex items-center justify-between gap-2">
                <h2 className={SECTION_TITLE}><Ruler className={SECTION_ICON} /> Floor plan</h2>
                <Button ref={expandButton} type="button" size="sm" variant="outline" className="h-10 gap-1.5 px-2.5" onClick={() => {
                  invoiceScroll.current = window.scrollY
                  setToolsOpen(false)
                  setFullPlan(true)
                }}>
                  <Maximize className="size-4" /> Full screen
                </Button>
              </div>
            )}
            <div className={`gap-1.5 ${!fullPlan && planTool === 'pin' ? 'hidden' : 'grid'} ${fullPlan ? 'col-span-full grid-cols-2' : 'grid-cols-[1fr_1.25fr_1fr]'}`}>
              {!fullPlan && undoMapButton}
              <Button type="button" size="sm" className="h-10 min-w-0 gap-1 px-1" disabled={!!closetDraft || !planReady || mapSaving || attachingRoom || placingRoom}
                onClick={() => { setToolsOpen(false); startRoomPlacement() }}>
                <Plus className="size-4 @max-[300px]:hidden" /> {hasAnchorWalls ? 'Attach room' : 'Add first room'}
              </Button>
              <Button type="button" size="sm" variant="outline" className="h-10 min-w-0 gap-1 px-1" disabled={!!closetDraft || !planReady || mapSaving || placingRoom}
                aria-expanded={roomsOpen} aria-controls="restoration-room-list"
                onClick={() => {
                  setRoomsOpen(!roomsOpen)
                  setEditingRoom(null)
                }}>
                Rooms ({detail.areas.length})
                <ChevronDown className={`size-4 transition-transform @max-[280px]:hidden ${roomsOpen ? 'rotate-180' : ''}`} />
              </Button>
            </div>
          </div>
          {planReady === false ? (
            <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
              <p role="status">The floor plan could not load.</p>
              <Button type="button" size="sm" variant="outline" onClick={() => void loadPlan()}>Retry map</Button>
            </div>
          ) : null}
          {roomsOpen ? (
            <div id="restoration-room-list" className="border-border/60 mb-3 divide-y rounded-lg border">
              {detail.areas.length === 0 ? <p className="text-muted-foreground p-3 text-sm">No rooms added yet.</p> : null}
              {detail.areas.map((area) => {
                const expanded = editingRoom === area.id
                const corners = expanded && outline(planData.nodes, planData.walls, area.id)
                let measured
                if (corners) {
                  try { measured = measureOutline(corners, []) } catch { /* Legacy open or crossed outlines have no reliable totals. */ }
                }
                const offMap = planReady && !planData.walls.some(w => w.areaId === area.id)
                const room = expanded ? editableRoomDimensions(planData.nodes, planData.walls, area.id, area.geometry) : null
                return (
                  <div key={area.id}>
                    <button type="button" aria-expanded={expanded}
                      className="hover:bg-muted/50 flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm font-medium"
                      onClick={() => setEditingRoom(expanded ? null : area.id)}>
                      <span>{area.name}{offMap ? <span className="text-muted-foreground text-xs"> · Off map</span> : null}</span>
                      <span className="text-muted-foreground flex items-center gap-2 text-xs">
                        {area.affected_sqft != null ? `${area.affected_sqft} SF affected` : null}
                        <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`} />
                      </span>
                    </button>
                    {expanded && measured ? (
                      <p className="text-muted-foreground px-3 pb-2 text-sm">
                        Map · {measured.floor_sqft} SF floor · {measured.plan_perimeter_ft} LF perimeter
                      </p>
                    ) : null}
                    {room ? (
                      <RestorationRoomEditor key={`${area.id}-${area.updated_at}`} area={area}
                        dimensions={room.dimensions} custom={room.custom} offMap={!!offMap}
                        onCancel={() => setEditingRoom(null)}
                        onSave={(fields, dimensions) => saveRoomEdits(area, fields, dimensions)}
                        onRemove={async () => {
                          const linked = [...detail.estimate_lines, ...detail.visits.flatMap(v => v.ops_appointment_line_items)]
                            .some(line => line.map_room_ids?.includes(area.id))
                          if (linked && !window.confirm('Remove this room from linked items? Items with no other rooms will keep their current quantity as Manual.')) return
                          const removed = await call(
                            `/api/admin/ops/restoration/areas/${area.id}`,
                            { method: 'DELETE' },
                            `del-area-${area.id}`,
                          )
                          if (!removed) throw new Error('Could not remove this room.')
                          await loadPlan()
                          setEditingRoom(null)
                        }}
                      />
                    ) : null}
                  </div>
                )
              })}
            </div>
          ) : null}

            {!fullPlan && (
              <div className="mb-2 grid grid-cols-2 gap-1.5">
                {mapToolsButton}
                {readingsButton}
              </div>
            )}

            <div id="floor-plan-tools" hidden={!toolsOpen || placingRoom}>
              {toolsOpen && !placingRoom && (
                <div className="mb-2 grid gap-1.5">
                  <div className="border-border/60 bg-muted/30 grid grid-cols-5 gap-1 rounded-lg border p-1 @min-[600px]:grid-cols-9">
                    {(
                      [
                        ['move', 'Pan', Hand, 'Pan map'],
                        ['wall', 'Wall', BrickWall],
                        ['resize', 'Resize', Scaling, 'Move or resize room'],
                        ['pivot', 'Pivot', GitCommitHorizontal, 'Add pivot'],
                        ['corner', 'Corner', CornerDownRight],
                        ['inset', 'Inset', SquareDashed, 'Inset corner'],
                        ['closet', 'Closet', Columns2],
                        ['detach', 'Detach', Unlink],
                        ['door', 'Door', DoorOpen],
                      ] as const
                    ).map(([value, label, Icon, name]) => (
                      <button
                        key={value}
                        type="button"
                        aria-label={name ?? label}
                        title={name ?? label}
                        aria-pressed={planTool === value}
                        disabled={!!closetDraft || attachingRoom || mapSaving || ((value === 'closet' || value === 'inset') && !!editingRoom)}
                        onClick={() => {
                          resetAttachment()
                          if (value === 'closet') setRoomsOpen(false)
                          setPlanTool(value)
                          if (value !== 'door') setToolsOpen(false)
                          closePoint()
                          setSelectedEquipmentId(null)
                        }}
                        className={`flex h-12 min-w-0 flex-col items-center justify-center gap-1 rounded-md text-[11px] leading-none font-medium disabled:opacity-50 @min-[300px]:text-xs ${
                          planTool === value
                            ? 'bg-sky-600 text-white'
                            : 'text-foreground/80 hover:bg-muted'
                        }`}
                      >
                        <Icon className="size-4" aria-hidden="true" />
                        {label}
                      </button>
                    ))}
                  </div>
                  {(measuredCount > 0 || planData.walls.length > 0) && (
                    <details key={String(fullPlan)} className="group/reset border-border/60 rounded-md border">
                      <summary className="text-muted-foreground flex min-h-9 cursor-pointer list-none items-center justify-between gap-1.5 px-2 text-xs [&::-webkit-details-marker]:hidden">
                        Plan reset options
                        <ChevronDown className="size-3.5 shrink-0 group-open/reset:rotate-180" aria-hidden="true" />
                      </summary>
                      <div className="grid auto-cols-fr grid-flow-col gap-1.5 p-1.5 pt-0">
                        {measuredCount > 0 ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="text-muted-foreground h-9 gap-1.5 px-1"
                            aria-label="Redraw measured rooms"
                            title="Replaces the walls generated from your measured rooms. Hand-drawn walls are left alone."
                            disabled={!!closetDraft || !!draftPoint || mapSaving}
                            onClick={() => {
                              if (window.confirm('Replace measured outlines and their closets and openings with rectangles?')) {
                                void editMap({ type: 'redraw' })
                              }
                            }}
                          >
                            <RotateCcw aria-hidden="true" /> Redraw rooms
                          </Button>
                        ) : null}
                        {planData.walls.length > 0 ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="text-muted-foreground hover:text-destructive h-9 gap-1.5 px-1"
                            disabled={!!closetDraft || !!draftPoint || mapSaving}
                            onClick={() => {
                              if (window.confirm('Clear walls, closets and doors and start a new drawing? Saved measurements stay in Rooms. Equipment and charges stay on the job.')) {
                                void editMap({ type: 'clear' })
                              }
                            }}
                          >
                            <Eraser aria-hidden="true" /> Clear plan
                          </Button>
                        ) : null}
                      </div>
                    </details>
                  )}

                  {planTool === 'door' ? (
                    <div className="grid grid-cols-6 items-center gap-1.5 @min-[420px]:grid-cols-5">
                      {(
                        [
                          ['doorway', 'Door'],
                          ['window', 'Window'],
                        ] as const
                      ).map(([kind, label]) => (
                        <button
                          key={kind}
                          type="button"
                          onClick={() => setOpeningKind(kind)}
                          className={`col-span-3 h-9 rounded-md border text-xs @min-[420px]:col-span-1 ${
                            openingKind === kind
                              ? kind === 'window'
                                ? 'border-cyan-400 bg-cyan-500 text-white'
                                : 'border-amber-400 bg-amber-500 text-white'
                              : 'border-border/60 hover:bg-muted/60'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                      {(
                        [
                          ['Single', 3],
                          ['Double', 6],
                        ] as const
                      ).map(([label, width]) => (
                        <button
                          key={label}
                          type="button"
                          onClick={() => setOpeningWidth(width)}
                          className={`col-span-2 h-9 rounded-md border text-xs @min-[420px]:col-span-1 ${
                            openingWidth === width
                              ? 'border-sky-500 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                              : 'border-border/60 hover:bg-muted/60'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                      <label className="col-span-2 flex items-center gap-1 @min-[420px]:col-span-1">
                        <Input
                          className="h-9 min-w-0 text-center"
                          type="number"
                          step="any"
                          min={0.5}
                          aria-label="Opening width in feet"
                          value={openingWidth}
                          onChange={(e) =>
                            setOpeningWidth(Number(e.target.value) || 3)
                          }
                        />
                        <span className="text-muted-foreground text-xs">ft</span>
                      </label>
                      {selectedOpeningId ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive col-span-full h-9 text-xs"
                          onClick={() => void editMap({ type: 'deleteDoor', id: selectedOpeningId })}
                        >
                          <Trash2 className="mr-1 h-3 w-3" /> Delete selected
                        </Button>
                      ) : null}
                    </div>
                  ) : null}

                </div>
              )}
            </div>

          </div>
          <div data-plan-context className={fullPlan ? 'max-h-[38dvh] shrink-0 overflow-y-auto overscroll-contain px-2' : 'contents'}>
            {planTool === 'pin' && (
              <div className={planLayout.readings + " @container mb-1.5"}>
                <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-1.5 @max-[170px]:grid-cols-1">
                  <select
                    aria-label="Material for the next reading"
                    className="border-input bg-background h-10 min-w-0 rounded-md border px-1.5 text-sm"
                    value={mapMaterial}
                    disabled={Boolean(selectedPoint)}
                    onChange={e => setMapMaterial(e.target.value)}
                  >
                    {MATERIALS.map(material => <option key={material}>{material}</option>)}
                  </select>
                  <Button type="button" size="sm" variant="outline" className="h-10 px-3"
                    disabled={busy !== null}
                    onClick={() => { closePoint(); setPlanTool('move') }}>
                    Done
                  </Button>
                </div>
                <div className="text-muted-foreground mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] @max-[180px]:grid @max-[180px]:grid-cols-[auto_1fr]">
                  {(['dry', 'drying', 'wet', 'unknown'] as const).map(band => (
                    <span key={band} className="inline-flex items-center gap-1">
                      <span className={`size-2 rounded-full ${BAND_PIN_CLASS[band]}`} />
                      {{ dry: 'Dry', drying: 'Drying', wet: 'Wet', unknown: 'No data / goal' }[band]}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {showStart && !placingRoom && detail.areas.length > 0 ? (
              <div className="mb-2 grid grid-cols-2 gap-1.5">
                <p className="text-muted-foreground col-span-2 text-xs">Previous measurements are saved in Rooms.</p>
                <Button type="button" size="sm" className="h-10" disabled={mapSaving}
                  onClick={() => { setToolsOpen(false); startRoomPlacement(true) }}>
                  <Plus /> New room
                </Button>
                <Button type="button" variant="outline" size="sm" className="h-10" disabled={mapSaving}
                  onClick={() => { setToolsOpen(false); setPlanTool('wall') }}>
                  <BrickWall /> Draw walls
                </Button>
              </div>
            ) : null}
            {attachMessage ? (
              <p
                role={attachMessage.error ? 'alert' : 'status'}
                className={`mb-2 text-sm ${attachMessage.error ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-300'}`}
              >
                {attachMessage.text}
              </p>
            ) : null}
            {placingRoom ? (
              <form className="mb-2 space-y-3 rounded-lg border border-sky-500/40 bg-sky-500/5 p-3"
                id="room-placement-form"
                onSubmit={(event) => {
                  event.preventDefault()
                  void savePlacedRoom()
                }}>
                {firstRoomOpen && detail.areas.length > 0 ? (
                  <p className="text-muted-foreground text-xs">
                    {creatingRoom ? 'Saved rooms stay on the job. Choose one below to update it without counting it twice.' : 'Saving updates this room and its map-based quantities. Affected measurements stay as entered.'}
                  </p>
                ) : null}
                {!firstRoomOpen ? (
                  <p className="text-sm font-medium">
                    {!attachWall
                      ? 'Tap the wall the rooms share.'
                      : !selectedAttachWall
                        ? 'That wall is gone. Tap another wall.'
                        : roomPreview
                          ? 'Tap along the wall to adjust the placement.'
                          : 'Choose an existing room or add a new one.'}
                  </p>
                ) : null}
                {firstRoomOpen || selectedAttachWall ? (
                  <div className="space-y-3" id="attach-room-picker">
                    {attachOptions.length ? (
                      <label className="block space-y-1 text-sm">
                        <span>Room to place</span>
                        <select
                          className="border-input bg-background h-10 w-full rounded-md border px-2 text-sm"
                          value={attachAreaId}
                          disabled={attachingRoom}
                          onChange={(event) => {
                            setAttachAreaId(event.target.value)
                            setAttachRotated(false)
                            const saved = firstRoomOpen && roomDimensions(attachOptions.find(a => a.id === event.target.value)?.geometry ?? null)
                            setRoomDraft({ name: '', lengthFt: saved ? String(saved.lengthFt) : '', widthFt: saved ? String(saved.widthFt) : '', ceilingFt: '8' })
                            setAttachMessage(null)
                          }}
                        >
                          <option value="">Choose a room</option>
                          <option value="new">Add new room</option>
                          {attachOptions.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}
                        </select>
                      </label>
                    ) : null}
                    {creatingRoom ? (
                      <label className="block space-y-1 text-sm">
                        <span>Room name</span>
                        <Input required maxLength={200} value={roomDraft.name} disabled={attachingRoom}
                          onChange={(event) => setRoomDraft({ ...roomDraft, name: event.target.value })} />
                      </label>
                    ) : null}
                    {needsDimensions ? (
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" key={attachAreaId}>
                        <RoomDimensionFields required disabled={attachingRoom}
                          dimensions={firstRoomOpen && roomToAttach ? roomDimensions(roomToAttach.geometry) : null}
                          onChange={(field, value) => setRoomDraft((draft) => ({ ...draft, [field]: value }))} />
                        {creatingRoom ? (
                          <label className="space-y-1 text-sm">
                            <span>Ceiling (ft)</span>
                            <Input type="number" min="0.1" max="1000" step="any" required
                              value={roomDraft.ceilingFt} disabled={attachingRoom}
                              onChange={(event) => setRoomDraft({ ...roomDraft, ceilingFt: event.target.value })} />
                          </label>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {placementError ? <p role="status" className="text-destructive text-sm">{placementError}</p> : null}
                <div className="flex flex-wrap gap-2">
                  {firstRoomOpen ? (
                    <Button type="submit" size="sm" disabled={attachingRoom || !placementName || (needsDimensions && !enteredDimensions)}>
                      {attachingRoom ? 'Saving…' : 'Save room'}
                    </Button>
                  ) : placementAreaId && (enteredDimensions || roomToAttach) ? (
                    <Button type="button" variant="outline" size="sm" disabled={attachingRoom}
                      onClick={() => setAttachRotated(!attachRotated)}>
                      Rotate room
                    </Button>
                  ) : null}
                  <Button type="button" variant="ghost" size="sm" disabled={attachingRoom} onClick={() => {
                    resetAttachment()
                    setPlanTool('move')
                  }}>
                    Cancel
                  </Button>
                  {firstRoomOpen && (
                    <Button type="button" variant="outline" size="sm" disabled={attachingRoom}
                      onClick={() => { resetAttachment(); setPlanTool('wall'); setToolsOpen(false) }}>
                      Draw walls
                    </Button>
                  )}
                </div>
              </form>
            ) : null}

            {mapSaving ? <p data-plan-saving role="status" className="mb-1 text-xs">Saving map…</p> : null}
            {planTool === 'pivot' || (planTool === 'closet' && !closetDraft) || planTool === 'detach' ? (
              <p className="mb-2 text-sm font-medium">
                {planTool === 'pivot' ? 'Tap a wall to add a pivot, then drag the new corner.'
                  : planTool === 'detach' ? 'Tap inside the room to move it clear of the other rooms.'
                  : 'Draw a rough closet or tap a saved one. You can adjust each wall before sizing the door.'}
              </p>
            ) : null}
            {closetDraft ? (
              <ClosetEditor
                draft={closetDraft}
                boundary={resolveWalls(planData.nodes, planData.walls.filter(w => w.areaId === closetDraft.areaId))}
                busy={mapSaving || !planReady}
                adjusting={adjustCloset}
                onAdjust={adjust => {
                  if (!adjust) setAutomaticDoor(false)
                  setAdjustCloset(adjust)
                }}
                onChange={next => { setClosetDraft(next); setAttachMessage(null) }}
                onCancel={closeCloset}
                onSave={() => {
                  const { areaId, id, ...shape } = closetDraft
                  void editMap({ type: 'closet', areaId, closet: { ...shape, id: id || undefined } })
                }}
                onRemove={() => {
                  if (window.confirm('Remove this closet and its doorway?')) {
                    void editMap({ type: 'removeCloset', areaId: closetDraft.areaId, id: closetDraft.id })
                  }
                }}
              />
            ) : null}
          </div>
                </>
              ),
            }}
              fullScreen={fullPlan}
              planVersion={planData.version}
              onCancelInset={() => { setPlanTool('move'); setAttachMessage(null) }}
              onReviewRoom={placingRoom || editingRoom || attachingRoom ? undefined : () => {
                setToolsOpen(false)
                setRoomsOpen(false)
                setAttachMessage(null)
                setPlanTool('wall')
              }}
              closetDraft={closetDraft}
              adjustCloset={adjustCloset}
              automaticDoor={automaticDoor}
              onClosetDraft={next => { setClosetDraft(next); setAttachMessage(null) }}
              saving={mapSaving || !planReady}
              closets={planData.areas.flatMap(area => area.plan_closets.map(c => ({ ...c, areaId: area.id })))}
              onPlanEdit={editMap}
              onPlanError={text => setAttachMessage({ text, error: true })}
              nodes={planData.nodes}
              walls={planData.walls}
              openings={planData.openings}
              pins={planPins}
              visitId={activeVisitId}
              positionSaving={busy?.startsWith('move-') || busy === 'pull-equipment'}
              tool={planTool}
              roomNames={roomNames}
              attachWallId={planTool === 'attach' ? attachWall?.wallId : undefined}
              roomPreview={roomPreview ? { ...roomPreview, name: placementName || 'New room' } : undefined}
              onAttachWall={(wallId, offsetFt) => {
                if (attachingRoom) return
                setAttachWall({ wallId, offsetFt })
                if (!attachWall) {
                  requestAnimationFrame(() =>
                    document.getElementById('attach-room-picker')?.scrollIntoView({ block: 'nearest' }),
                  )
                }
                if (planData.walls.find((wall) => wall.id === wallId)?.areaId === attachAreaId) {
                  setAttachAreaId('')
                  setRoomDraft({ name: '', lengthFt: '', widthFt: '', ceilingFt: '8' })
                }
                setAttachMessage(null)
              }}
              selectedPinId={selectedPoint ? selectedPoint.id || 'draft' : selectedEquipmentId}
              airControls={planTool === 'pin' && activeVisitId && !selectedPoint ? (
                <MapAirReadings key={activeVisitId} readings={detail.air_readings} activeVisitId={activeVisitId}
                  outletUnits={outletUnits} busy={busy !== null} onLog={logAirReading} onEdit={editAirReading} />
              ) : null}
              pinEditor={
                !['move', 'pin'].includes(planTool) ? null : selectedEquipment ? (
                  <EquipmentPinEditor
                    key={`${activeVisitId}-${selectedEquipment.id}`}
                    equipment={selectedEquipment}
                    visitLabel={activeVisitDate ? shortDate(activeVisitDate) : 'the selected visit'}
                    label={
                      EQUIPMENT_CODES.find(
                        (e) => e.code === selectedEquipment.catalog_code,
                      )?.label ?? selectedEquipment.catalog_code
                    }
                    readings={measuredAir}
                    busy={busy !== null}
                    roomAirGpp={latestAffectedGpp}
                    onClose={() => setSelectedEquipmentId(null)}
                    onUnassign={!activeVisitId || financiallyLocked ? undefined : () =>
                      assignEquipmentRoom(selectedEquipment.id, null)
                    }
                    onPull={!activeVisitId || financiallyLocked ? undefined : async () => {
                      const pulled = await call(
                        `/api/admin/ops/restoration/equipment/${selectedEquipment.id}`,
                        {
                          method: 'PATCH',
                          body: JSON.stringify({
                            removed_at: new Date().toISOString(),
                            appointment_id: activeVisitId,
                          }),
                        },
                        'pull-equipment',
                      )
                      return Boolean(pulled)
                    }}
                    onLogOutlet={(reading) =>
                      // Against this unit and this visit, so two dehus on one
                      // job never get each other's numbers.
                      call(
                        `/api/admin/ops/restoration/projects/${projectId}/readings`,
                        {
                          method: 'POST',
                          body: JSON.stringify({
                            kind: 'air',
                            role: 'dehu_outlet',
                            appointment_id: activeVisitId,
                            equipment_placement_id: selectedEquipment.id,
                            location: selectedEquipment.catalog_code,
                            ...reading,
                          }),
                        },
                        'dehu-outlet',
                      )
                    }
                  />
                ) : selectedPoint ? (
                  <MapPointEditor
                    key={`${activeVisitId}-${draftPoint ? 'draft' : selectedPoint.id}`}
                    isDraft={!!draftPoint}
                    point={selectedPoint}
                    activeVisitId={activeVisitId}
                    visitLabel={
                      activeVisit
                        ? `${visitName(activeVisit)} · ${shortDate(activeVisit.appointment_date)}`
                        : 'No visit selected'
                    }
                    onClose={closePoint}
                    onSave={(patch) =>
                      call(
                        `/api/admin/ops/restoration/reading-points/${selectedPoint.id}`,
                        { method: 'PATCH', body: JSON.stringify(patch) },
                        `pt-${selectedPoint.id}`,
                      )
                    }
                    onReading={async value => {
                      const url = `/api/admin/ops/restoration/projects/${projectId}/readings`
                      let id = selectedPoint.id
                      if (!id) {
                        const created = await call(url, {
                          method: 'PUT',
                          body: JSON.stringify({
                            label: selectedPoint.label, material: selectedPoint.material,
                            map_x: selectedPoint.map_x, map_y: selectedPoint.map_y,
                          }),
                        }, 'place-pin')
                        if (!created?.point?.id) return null
                        id = created.point.id
                        // A retry after a failed reading must reuse the saved point.
                        setDraftPoint({ ...selectedPoint, id })
                      }
                      return call(url, {
                        method: 'POST',
                        body: JSON.stringify({
                          kind: 'material', reading_point_id: id, appointment_id: activeVisitId, value,
                        }),
                      }, `read-${id}`)
                    }}
                    onEditReading={(readingId, value) =>
                      call(
                        `/api/admin/ops/restoration/readings/${readingId}`,
                        { method: 'PATCH', body: JSON.stringify({ value }) },
                        `rd-${readingId}`,
                      )
                    }
                    onRemoveReading={(readingId) =>
                      call(
                        `/api/admin/ops/restoration/readings/${readingId}`,
                        { method: 'DELETE' },
                        `rd-${readingId}`,
                      )
                    }
                    onRemove={async () => {
                      const removed = await call(
                        `/api/admin/ops/restoration/reading-points/${selectedPoint.id}`,
                        { method: 'DELETE' },
                        `pt-${selectedPoint.id}`,
                      )
                      if (removed) closePoint()
                    }}
                  />
                ) : null
              }
              onDrawWall={segment => void editMap({ type: 'draw', ...segment })}
              onMoveRoom={moves => void editMap({ type: 'move', moves })}
              onSetWallLength={(_, id, x, y) => void editMap({ type: 'move', moves: [{ id, x, y }] })}
              onMoveNode={(id, x, y) => void editMap({ type: 'move', moves: [{ id, x, y }] })}
              onDeleteWall={wallId => void editMap({ type: 'deleteWall', wallId })}
              openingKind={openingKind}
              openingWidthFt={openingWidth}
              selectedOpeningId={selectedOpeningId}
              onSelectOpening={setSelectedOpeningId}
              onPlaceDoor={(wallId, offsetFt) => void editMap({ type: 'door', wallId, offsetFt, kind: openingKind, widthFt: openingWidth })}
              onMoveOpening={(id, wallId, offsetFt) => void editMap({ type: 'moveDoor', id, wallId, offsetFt })}
              onDeleteOpening={id => void editMap({ type: 'deleteDoor', id })}
              onDropPin={({ xFt, yFt }) => {
                if (!activeVisitId || busy || selectedPoint) return
                setSelectedEquipmentId(null)
                const labels = new Set(detail.reading_points.map(p => p.label))
                let number = 1
                while (labels.has(`${mapMaterial} ${number}`)) number++
                setDraftPoint({
                  id: '', label: `${mapMaterial} ${number}`, material: mapMaterial,
                  map_x: xFt, map_y: yFt, area_id: null, dry_standard: null,
                  dry_standard_source: mapMaterial === 'Drywall' ? 'drywall_default' : null,
                  restoration_readings: [],
                })
              }}
              onMovePin={!activeVisitId || financiallyLocked ? undefined : async (pinId, xFt, yFt) => {
                // The move belongs to the visit being viewed, so moving a fan
                // on Monday leaves Sunday's layout exactly as it was.
                setSelectedEquipmentId(null)
                setSelectedPointId(null)
                setAttachMessage(null)
                const moved = await call(
                  `/api/admin/ops/restoration/equipment/${pinId}`,
                  {
                    method: 'PUT',
                    body: JSON.stringify({
                      appointment_id: activeVisitId,
                      map_x: xFt,
                      map_y: yFt,
                    }),
                  },
                  `move-${pinId}`,
                )
                if (!moved) setAttachMessage({ text: 'Could not save the equipment position. Try again.', error: true })
              }}
              onPinClick={(pin) => {
                if (busy || draftPoint) return
                if (pin.kind === 'equipment') {
                  setSelectedPointId(null)
                  setSelectedEquipmentId((current) =>
                    current === pin.id ? null : pin.id,
                  )
                  return
                }
                setSelectedEquipmentId(null)
                setSelectedPointId((current) =>
                  current === pin.id ? null : pin.id,
                )
              }}
            />
            {!fullPlan && activeVisitId && !financiallyLocked && planTool === 'move' &&
              planPins.some(pin => pin.kind === 'equipment' && !pin.removed && (pin.xFt == null || pin.yFt == null)) ? (
              <p className="mt-2 text-xs font-medium text-sky-700 dark:text-sky-300">
                Drag an icon onto the map or tap it, then tap a spot. These units are already on the job.
              </p>
            ) : null}
            {!fullPlan && attachSubmit}
            <p hidden={fullPlan} className="text-muted-foreground mt-1 text-xs">
              {['attach', 'pivot', 'detach', 'closet', 'inset'].includes(planTool) ? null : planTool === 'move'
                ? 'Drag to pan or pinch to zoom. Tap a wall to move it, adjust its ends or delete it.'
                : planTool === 'wall'
                  ? 'Drag from a wall or corner to draw. Drag open space to pan or pinch to zoom. Use Free angle for diagonals. Close the outline to create or link a room.'
                  : planTool === 'resize'
                    ? 'Drag a wall to resize. Drag an end dot to change the angle. Drag inside to move the room. Tap a measurement to edit its length.'
                    : planTool === 'corner'
                      ? 'Drag a corner to reshape the room. The map recalculates floor area and perimeter. Affected measurements stay as entered.'
                      : planTool === 'door'
                        ? 'Tap a wall to place. Drag one to move it along a wall or onto another. Tap to select, then Delete selected.'
                        : 'Tap a spot to record a reading. Tap a numbered pin to update it.'}
            </p>
          </div>

          {roomVolumes.length > 0 ? (
            <details className="group/recommendation mt-3 rounded-lg border border-sky-200 bg-sky-50/70 text-sm dark:border-sky-900 dark:bg-sky-950/40">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-3 py-2 text-sky-900 dark:text-sky-200 [&::-webkit-details-marker]:hidden">
                <span className="min-w-0">
                  <span className="block font-medium">Equipment recommendation</span>
                  {totalCubicFt > 0 ? (
                    <span className="flex flex-wrap gap-x-2 text-xs">
                      <span>{dryingPlan.airMovers} air mover{dryingPlan.airMovers === 1 ? '' : 's'}</span>
                      {dryingPlan.suggestedDehu && (
                        <>
                          <span>{dryingPlan.dehuCount} {dryingPlan.suggestedDehu === 'DHM>>' ? 'LGR' : 'small'} dehu{dryingPlan.dehuCount === 1 ? '' : 's'}</span>
                          <span>{dryingPlan.dehumidifierPintsPerDay} PPD target</span>
                        </>
                      )}
                      {missingFloor && <span className="text-amber-800 dark:text-amber-300">Partial estimate</span>}
                    </span>
                  ) : <span className="block text-xs">Room dimensions needed</span>}
                </span>
                <ChevronDown className="size-4 shrink-0 group-open/recommendation:rotate-180" aria-hidden="true" />
              </summary>
              <div className="border-t border-sky-500/20 px-3 pt-2 pb-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium text-sky-900 dark:text-sky-200">
                    {totalCubicFt > 0
                      ? `${totalCubicFt.toLocaleString()} cu ft of air`
                      : 'Air volume unavailable'}
                  </p>
                  <div className="flex items-center gap-2">
                    <Label htmlFor="loss-class" className="text-xs">
                      Class
                    </Label>
                    <select
                      id="loss-class"
                      className="border-input bg-background h-8 rounded-md border px-2 text-sm"
                      value={project.loss_class ?? 2}
                      onChange={(e) =>
                        void call(
                          `/api/admin/ops/restoration/projects/${projectId}`,
                          {
                            method: 'PATCH',
                            body: JSON.stringify({
                              loss_class: Number(e.target.value),
                            }),
                          },
                          'class',
                        )
                      }
                    >
                      {[1, 2, 3, 4].map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Build-out density"
                      className="border-input bg-background h-8 rounded-md border px-2 text-sm"
                      value={airflowDensity}
                      onChange={(e) =>
                        setAirflowDensity(e.target.value as AirflowDensity)
                      }
                    >
                      <option value="open">Open</option>
                      <option value="normal">Normal</option>
                      <option value="dense">Dense</option>
                    </select>
                  </div>
                </div>

                {missingFloor ? (
                  <p className="mt-1 text-xs">
                    {totalCubicFt > 0 ? 'Partial volume. ' : ''}
                    Add missing floor dimensions under Rooms to include every room.
                  </p>
                ) : null}
                {assumedHeight ? (
                  <p className="mt-1 text-xs">Estimated using 8 ft for missing ceiling heights.</p>
                ) : null}
                <h3 className="mt-3 text-xs font-medium">How this was worked out</h3>
                <div className="text-muted-foreground mt-1 flex flex-col gap-1 text-xs">
                  {totalCubicFt > 0 ? (
                    <p>Estimate one air mover per {dryingPlan.cubicFtPerMover} cu ft, rounded up in each room.</p>
                  ) : null}
                  {roomVolumes.map((room, index) => (
                    <div key={index} className="border-t border-sky-500/20 py-1">
                      <strong>{room.name}</strong>
                      {room.missingFloor ? (
                        <div>Missing floor dimensions</div>
                      ) : (
                        <div>
                          {room.floorSqft.toLocaleString(undefined, { maximumFractionDigits: 2 })} SF × {room.ceilingHeightFt} ft
                          {room.assumedHeight ? ' (assumed)' : ''} = {room.cubicFt.toLocaleString()} cu ft
                          {' · '}{room.total} air mover{room.total === 1 ? '' : 's'}
                        </div>
                      )}
                    </div>
                  ))}
                  {dryingPlan.dehumidifierPintsPerDay ? (
                    <p className="border-t border-sky-500/20 pt-2">
                      {totalCubicFt.toLocaleString()} cu ft ÷ {dryingPlan.dehuFactor} (LGR, Class {project.loss_class ?? 2})
                      {' = '}{dryingPlan.dehumidifierPintsPerDay} pints per day, rounded up.
                    </p>
                  ) : null}
                </div>
                {totalCubicFt > 0 ? (
                  <p className="text-muted-foreground mt-2 text-xs">
                    Planning estimate only. You choose which equipment to place.
                  </p>
                ) : null}
              </div>
            </details>
          ) : null}
        </Card>
      ) : null}

      {/* ── Work on this visit ─────────────────────────────── */}
      {activeVisit && !financiallyLocked ? (
        <Card id="work-charges" className={`${SECTION_CARD} ${sectionReviewClass('work-charges')} @container [overflow-wrap:anywhere]`}>
          {/*
            Collapsed on a monitor visit. Most monitors add no work at all —
            they are readings and a look around — so this card sat open taking
            half the screen above the things that ARE used every visit. It stays
            available, because occasionally a monitor turns into demolition.
          */}
          <button
            type="button"
            className="mb-3 flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 text-left"
            onClick={() => setWorkOpenOverride(!workOpen)}
          >
            <h2 className={SECTION_TITLE}>
              <Mic className={SECTION_ICON} /> Work ·{' '}
              <span className="capitalize">{activeVisit.visit_type}</span>
            </h2>
            <span className="flex items-center gap-2">
              <span className="text-muted-foreground text-sm">
                {money(
                  activeVisit.ops_appointment_line_items.reduce(
                    (s, l) => s + Number(l.line_total),
                    0,
                  ),
                )}
              </span>
              <span className="text-muted-foreground text-xs">
                {workOpen ? 'Hide' : 'Add work'}
              </span>
            </span>
          </button>

          {reviewIds.has('work-charges') && (
            <p className={`mb-2 text-xs font-medium ${REVIEW_TEXT}`}>No mitigation work logged</p>
          )}

          {workOpen ? (
            <>
              <div className="mb-4 flex flex-col gap-2">
                <Label htmlFor="dictate" className="flex items-center gap-2">
                  <Mic className="h-4 w-4" /> Say what you did
                </Label>
                <Textarea
                  id="dictate"
                  rows={2}
                  value={transcript}
                  onChange={(e) => dictation.change({ transcript: e.target.value })}
                  placeholder="remove carpet, 4 foot flood cut, remove pad, spray antimicrobial"
                />
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    className={`${ACTION_BUTTON} gap-2`}
                    disabled={!!busy || !transcript.trim()}
                    onClick={() => void runParse()}
                  >
                    {busy === 'parse' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Mic className="h-4 w-4" />
                    )}
                    Scan
                  </Button>
                  {proposed.length > 0 ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!!busy || proposed.some(line => !(proposedWork(line).quantity > 0))}
                      onClick={async () => {
                        const added = await addLines(
                          proposed.map(proposedWork),
                        )
                        if (!added) return
                        dictation.removeLines(proposed)
                      }}
                    >
                      Add all {proposed.length}
                    </Button>
                  ) : null}
                </div>

                {feedback || noteIsDirty(noteEdit, activeVisit) ? (
                  <div role="status" className="flex items-center justify-between gap-2 text-xs">
                    <span>{feedback ?? 'Today’s note has unsaved changes.'}</span>
                    {noteIsDirty(noteEdit, activeVisit) ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          const field = document.getElementById('visit-note')
                          field?.focus({ preventScroll: true })
                          field?.scrollIntoView({ block: 'center' })
                        }}
                      >
                        Review note
                      </Button>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-muted-foreground text-xs">
                    Scan suggests line items and drafts today’s note for review.
                  </p>
                )}

                {matches.map(({ line, saved }) => (
                  <div key={line.key} className="border-border/60 rounded-md border px-3 py-2 text-xs">
                    <p className="font-medium">
                      {line.label} · {saved.length ? 'Already on this visit' : 'Already suggested'}
                    </p>
                    {saved.map((item, index) => (
                      <p key={index} className="text-muted-foreground">
                        {item.quantity} {line.unit}
                        {item.map_room_ids?.length
                          ? ' · ' + item.map_room_ids.map(id => roomNames[id] ?? 'Unknown room').join(', ')
                          : null}
                      </p>
                    ))}
                    <p className="mt-1">“{line.heard || line.label}” · Skipped to avoid a duplicate.</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" disabled={!!busy}
                        onClick={() => dictation.removeLines([line])}>
                        Dismiss
                      </Button>
                      <Button size="sm" variant="ghost" disabled={!!busy}
                        onClick={() => dictation.reviewSeparately(line)}>
                        Review separately
                      </Button>
                    </div>
                  </div>
                ))}
                {proposed.length > 0 ? (
                  <fieldset disabled={!!busy} className="border-border/60 mt-1 min-w-0 overflow-hidden rounded-md border">
                    <div
                      className={`${PANEL_HEAD} flex items-center justify-between gap-2`}
                    >
                      <p className="text-xs">
                        Priced for Category {category}
                        {afterHours ? ', after hours' : ''}. Set a quantity and
                        add.
                      </p>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-xs"
                        onClick={() => dictation.change({ proposed: [], unmatched: [] })}
                      >
                        Clear
                      </Button>
                    </div>
                    {proposed.map((line) => (
                      <LineCandidateRow
                        key={line.key}
                        code={line.code}
                        label={line.label}
                        unit={line.unit}
                        unitPrice={line.unitPrice}
                        // Use a spoken quantity when there was one, otherwise fall
                        // back to what the room measured out at.
                        defaultQuantity={line.quantity}
                        rooms={line.daily ? [] : roomsFor(line.unit)}
                        initialRoomIds={line.map_room_ids}
                        onDraft={(quantity, map_room_ids) =>
                          dictation.change(current => ({
                            proposed: current.proposed.map(item =>
                              item.key === line.key ? { ...item, quantity, map_room_ids } : item,
                            ),
                          }))
                        }
                        onAdd={async (quantity, _, map_room_ids) => {
                          const added = await addLines([
                            { concept_code: line.conceptCode, quantity, map_room_ids },
                          ])
                          if (added) dictation.removeLines([line])
                        }}
                        onDismiss={() => dictation.removeLines([line])}
                      />
                    ))}
                  </fieldset>
                ) : null}
                {unmatched.length > 0 ? (
                  <p className="text-muted-foreground text-xs">
                    Couldn&apos;t match: {unmatched.join(', ')}
                  </p>
                ) : null}
              </div>

              <details key={activeVisit.id} className="group/manual mb-2">
                <summary className="text-muted-foreground hover:text-foreground flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 rounded-md px-2 text-sm [&::-webkit-details-marker]:hidden">
                  Add by hand
                  <ChevronDown className="size-4 shrink-0 group-open/manual:rotate-180" aria-hidden="true" />
                </summary>
                <div className="mt-1 flex flex-col gap-2">
                  <Input
                    aria-label="Search the price book"
                    value={catalogQuery}
                    onChange={(e) => setCatalogQuery(e.target.value)}
                    placeholder="extraction, flood cut, pad…"
                  />
                  <fieldset className="border-border/60 min-w-0 max-h-80 overflow-hidden overflow-y-auto rounded-md border" disabled={!!busy}>
                    <div className={`${PANEL_HEAD} sticky top-0`}>
                      {catalogQuery.trim()
                        ? `Matching "${catalogQuery.trim()}" · priced for Category ${category}${afterHours ? ', after hours' : ''}`
                        : `Priced for Category ${category}${afterHours ? ', after hours' : ''}. Pick a group.`}
                    </div>
                    {catalogQuery.trim().length > 0 ? (
                      // Searching: a flat list is what you want, not folded groups.
                      catalogResults.length > 0 ? (
                        catalogResults
                          .slice(0, 60)
                          .map((item) => (
                            <LineCandidateRow
                              key={item.concept_code}
                              code={item.code}
                              label={item.label}
                              unit={item.unit}
                              unitPrice={item.unit_price}
                              billable={item.billable}
                              defaultQuantity={null}
                              rooms={item.daily ? [] : roomsFor(item.unit)}
                              onAdd={(quantity, _, ids) =>
                                addFromCatalog(item, quantity, ids)
                              }
                            />
                          ))
                      ) : (
                        <p className="text-muted-foreground px-3 py-2 text-sm">
                          No match.
                        </p>
                      )
                    ) : (
                      GROUP_ORDER.filter((group) =>
                        groupedCatalog.has(group),
                      ).map((group) => {
                        const items = groupedCatalog.get(group) ?? []
                        const open = openGroup === group
                        return (
                          <div
                            key={group}
                            className="border-border/60 border-b last:border-b-0"
                          >
                            <button
                              type="button"
                              className="hover:bg-muted/50 flex w-full items-center justify-between px-3 py-2.5 text-left text-sm font-medium"
                              onClick={() => setOpenGroup(open ? null : group)}
                            >
                              <span className="flex items-center gap-2">
                                <span
                                  className={`text-muted-foreground text-xs transition-transform ${open ? 'rotate-90' : ''}`}
                                  aria-hidden
                                >
                                  ▸
                                </span>
                                {group}
                              </span>
                              <span className="text-muted-foreground text-xs tabular-nums">
                                {items.length}
                              </span>
                            </button>
                            {open
                              ? items.map((item) => (
                                  <LineCandidateRow
                                    key={item.concept_code}
                                    code={item.code}
                                    label={item.label}
                                    unit={item.unit}
                                    unitPrice={item.unit_price}
                                    billable={item.billable}
                                    defaultQuantity={null}
                                    rooms={item.daily ? [] : roomsFor(item.unit)}
                                    onAdd={(quantity, _, ids) =>
                                      addFromCatalog(item, quantity, ids)
                                    }
                                  />
                                ))
                              : null}
                          </div>
                        )
                      })
                    )}
                  </fieldset>
                </div>
              </details>

              <div className="flex flex-col divide-y">
                {activeVisit.ops_appointment_line_items.map((line) => (
                  <div
                    key={line.id}
                    className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 text-sm"
                  >
                    <span className="min-w-0 basis-full @min-[470px]:flex-1">{line.name_snapshot}</span>
                    <SavedQuantity
                      label={line.name_snapshot}
                      quantity={line.quantity}
                      disabled={busy === `qty-${line.id}`}
                      onSave={quantity => call(
                        `/api/admin/ops/restoration/line-items/${line.id}`,
                        { method: 'PATCH', body: JSON.stringify({ quantity }) },
                        `qty-${line.id}`,
                      )}
                    />
                    <span className="text-muted-foreground text-xs">
                      {line.pricing_unit_snapshot}
                    </span>
                    <span className="ml-auto text-right font-medium tabular-nums">
                      {money(Number(line.line_total))}
                    </span>
                    <RestorationChargeRemoveButton
                      target={`work charge “${line.name_snapshot}” on ${shortDate(activeVisit.appointment_date)}`}
                      amount={Number(line.line_total)}
                      disabled={busy !== null}
                      onRemove={() =>
                        removeCharge(
                          `/api/admin/ops/restoration/line-items/${line.id}?projectId=${encodeURIComponent(projectId)}`,
                          `del-${line.id}`,
                          `Removed ${line.name_snapshot} and refreshed the job total.`,
                        )
                      }
                    />
                    {!isTrimDetach(line.restoration_catalog_code) && roomsFor(line.pricing_unit_snapshot).length > 0 && (
                      <MapQuantityPicker saved label={line.name_snapshot} rooms={roomsFor(line.pricing_unit_snapshot)}
                        unit={line.pricing_unit_snapshot} ids={line.map_room_ids ?? null} disabled={busy !== null}
                        onChange={ids => void call(
                          `/api/admin/ops/restoration/line-items/${line.id}`,
                          { method: 'PATCH', body: JSON.stringify(ids ? { map_room_ids: ids } : { quantity: Number(line.quantity) }) },
                          `rooms-${line.id}`,
                        )}
                      />
                    )}
                  </div>
                ))}
                {activeVisit.ops_appointment_line_items.length === 0 ? (
                  <p className="text-muted-foreground py-2 text-sm">
                    Nothing added yet.
                  </p>
                ) : null}
              </div>
            </>
          ) : null}
        </Card>
      ) : null}

      {/* ── Equipment ──────────────────────────────────────── */}
      {!financiallyLocked ? (
        <details id="equipment-charges" className={`${SECTION_CARD} ${sectionReviewClass('equipment-charges')} group/equipment @container [overflow-wrap:anywhere]`}>
          <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-md group-open/equipment:mb-3 [&::-webkit-details-marker]:hidden">
            <h2 className={SECTION_TITLE}>
              <Wind className={SECTION_ICON} /> Equipment
            </h2>
            <span className={`ml-auto text-right text-sm tabular-nums ${reviewIds.has('equipment-charges') ? REVIEW_TEXT : 'text-muted-foreground'}`}>
              {ledger.reduce((n, l) => n + l.running, 0)} running · {money(ledgerTotal)}
            </span>
            <ChevronDown className="text-muted-foreground size-4 shrink-0 group-open/equipment:rotate-180" aria-hidden="true" />
          </summary>

          {/*
            How many, then add. Setting ten fans is one action rather than ten
            taps on a phone in a wet basement — but it is still Charles's number
            and Charles's tap, which is the part that matters.
          */}
          <h3 className="mb-2 text-sm font-medium">Add equipment</h3>
          <div className="mb-3 grid grid-cols-2 gap-2 @min-[520px]:flex @min-[520px]:flex-wrap">
            <div className="col-span-full flex min-w-0 gap-2">
              <Input
                className="h-10 w-16 shrink-0 text-right"
                type="number"
                min={1}
                max={60}
                step={1}
                aria-label="How many to place"
                value={placeCount}
                onChange={(e) => setPlaceCount(e.target.value)}
              />
              {detail.areas.length > 0 && (
                <select
                  aria-label="Room for new equipment"
                  value={roomNames[placeRoom] ? placeRoom : ''}
                  className="border-input bg-background h-10 min-w-0 flex-1 rounded-md border px-2 text-sm"
                  onChange={(e) => setPlaceRoom(e.target.value)}
                >
                  <option value="">Choose room later</option>
                  {detail.areas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            {EQUIPMENT_CODES.map((equipment) => (
              <Button
                key={equipment.code}
                size="sm"
                variant="outline"
                className="h-10 gap-1 border-sky-500/40 px-1 text-sky-700 hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-sky-950/40 @min-[520px]:px-3"
                disabled={
                  busy === `place-${equipment.code}` ||
                  !(Number(placeCount) > 0)
                }
                onClick={() =>
                  void call(
                    `/api/admin/ops/restoration/projects/${projectId}/equipment`,
                    {
                      method: 'POST',
                      body: JSON.stringify({
                        catalog_code: equipment.code,
                        area_id: roomNames[placeRoom] ? placeRoom : null,
                        count: Math.max(1, Math.floor(Number(placeCount) || 1)),
                        // Set down on the day being worked, not the day it was
                        // typed — equipment gets entered after the fact.
                        appointment_id: activeVisitId,
                      }),
                    },
                    `place-${equipment.code}`,
                  )
                }
              >
                <Plus className="h-3 w-3" /> {equipment.label}
              </Button>
            ))}
          </div>

          {/*
            The old row read "{units} x {unit_days / units}d", an average that
            describes no actual fan — six running two days and two pulled after
            one showed as "8 x 1.75d". And it sat beside a running count that
            disagreed with it, which is how Charles concluded the arithmetic was
            broken when it was the label.
          */}
          {detail.equipment_billing.length > 0 ? (
            <div className="flex flex-col divide-y text-sm">
              <p className="text-muted-foreground pb-2 text-xs">
                Rooms reflect the selected visit. Each amount covers the full placement.
              </p>
              {detail.equipment_billing.map((row) => {
                const line = ledger.find((l) => l.code === row.catalog_code)
                return (
                  <div key={row.catalog_code} className="py-2">
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-1 @max-[245px]:grid-cols-1">
                      <span>
                        <code className="text-muted-foreground text-xs">{row.catalog_code}</code>{' '}
                        {row.description}
                      </span>
                      <span className="font-medium tabular-nums">
                        {money((line?.unitDays ?? 0) * Number(row.unit_price))}
                      </span>
                      <span className="text-muted-foreground col-span-full text-xs tabular-nums">
                        {line?.unitDays ?? 0} unit-day{line?.unitDays === 1 ? '' : 's'} × {money(Number(row.unit_price))}
                      </span>
                    </div>
                    {line && (
                      <div className="mt-1 flex flex-wrap gap-2 text-xs">
                        {unitsByRoom(line.units.map(unit => unit.id), equipmentLocations.rooms).map(group => {
                          const days = line.units.reduce((sum, unit) => sum + (group.ids.includes(unit.id) ? unit.days : 0), 0)
                          return (
                            <span key={group.room ?? 'none'} className="rounded bg-sky-500/10 px-2 py-1 text-sky-800 dark:text-sky-200">
                              {equipmentRoomName(group.room)} × {group.ids.length} · {money(days * Number(row.unit_price))}
                            </span>
                          )
                        })}
                      </div>
                    )}
                    {line ? (
                      <details className="mt-1">
                        <summary className="cursor-pointer py-2 text-xs font-medium text-sky-700 dark:text-sky-300">
                          Manage {line.units.length} placement
                          {line.units.length === 1 ? '' : 's'}
                          {line.pulled ? ` · ${line.pulled} pulled · Restore or edit` : ' — rooms, dates and removal'}
                        </summary>
                        <div className="mt-2 flex flex-col gap-2">
                          {/*
                            The day equipment went in is what bills, and it is
                            the thing most often wrong: eight fans set on
                            Saturday, typed in on Monday. Editable, in batches,
                            because correcting eight fans one at a time is not
                            something anybody does twice.
                          */}
                          {batches
                            .filter((batch) => batch.code === row.catalog_code)
                            .map((batch) => (
                              <div
                                key={`${batch.placedOn}-${batch.removedOn ?? 'on'}`}
                                className="border-border/60 @container flex flex-wrap items-center gap-2 rounded-md border p-2 text-xs"
                              >
                                <span className="text-muted-foreground tabular-nums">
                                  {batch.units} unit{batch.units === 1 ? '' : 's'} × {batch.days} day{batch.days === 1 ? '' : 's'} = {batch.unitDays} unit-day{batch.unitDays === 1 ? '' : 's'}
                                </span>
                                <div className={`${equipmentDateGrid} basis-full`}>
                                  <EquipmentDateField
                                    label="In"
                                    code={row.catalog_code}
                                    defaultValue={batch.placedOn}
                                    onBlur={(e) => {
                                      if (
                                        !e.target.value ||
                                        e.target.value === batch.placedOn
                                      )
                                        return
                                      void call(
                                        `/api/admin/ops/restoration/projects/${projectId}/equipment/days`,
                                        {
                                          method: 'PATCH',
                                          body: JSON.stringify({
                                            ids: batch.ids,
                                            placed_on: e.target.value,
                                          }),
                                        },
                                        `days-${batch.ids[0]}`,
                                      )
                                    }}
                                  />
                                  <EquipmentDateField
                                    label="Out"
                                    code={row.catalog_code}
                                    defaultValue={batch.removedOn ?? ''}
                                    onBlur={(e) => {
                                      const value = e.target.value || null
                                      if (value === batch.removedOn) return
                                      void call(
                                        `/api/admin/ops/restoration/projects/${projectId}/equipment/days`,
                                        {
                                          method: 'PATCH',
                                          body: JSON.stringify({
                                            ids: batch.ids,
                                            removed_on: value,
                                          }),
                                        },
                                        `days-${batch.ids[0]}`,
                                      )
                                    }}
                                  />
                                </div>
                                {batch.ids.map((placementId) => {
                                  if (batch.removedOn) {
                                    return pulledEquipmentRow(placementId, row.catalog_code, batch, Number(row.unit_price))
                                  }
                                  const at = equipmentLocations.positions.get(placementId)
                                  const room = equipmentLocations.rooms.get(placementId) ?? null
                                  return (
                                    <div key={placementId} className="border-border/60 flex min-w-0 basis-full flex-wrap items-center gap-2 border-t pt-2">
                                      <span>Unit {unitNumbers.get(placementId)}</span>
                                      {at?.x != null && at?.y != null ? (
                                        <span className="mr-auto">{equipmentRoomName(room)} · On map</span>
                                      ) : (
                                        <select aria-label={`Room for ${row.catalog_code} unit ${unitNumbers.get(placementId)}`}
                                          className="border-input bg-background mr-auto h-10 min-w-0 max-w-full rounded-md border px-2"
                                          value={room ?? ''} disabled={!activeVisitId || busy !== null}
                                          onChange={e => void assignEquipmentRoom(placementId, e.target.value || null)}>
                                          <option value="">Unassigned</option>
                                          {detail.areas.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                                        </select>
                                      )}
                                      <RestorationChargeRemoveButton
                                        label="Remove"
                                        target={`${row.catalog_code} in ${equipmentRoomName(room)} unit ${unitNumbers.get(placementId)}, in ${shortDate(batch.placedOn)}, still running, ID ${placementId.slice(-8)}`}
                                        amount={
                                          batch.days * Number(row.unit_price)
                                        }
                                        disabled={busy !== null}
                                        onRemove={() =>
                                          removeCharge(
                                            `/api/admin/ops/restoration/equipment/${placementId}?projectId=${encodeURIComponent(projectId)}`,
                                            `del-equipment-${placementId}`,
                                            `Removed one ${row.catalog_code} placement and refreshed the job total.`,
                                          )
                                        }
                                      />
                                    </div>
                                  )
                                })}
                              </div>
                            ))}
                          {line.pulled > 0 ? (
                            <span className="text-muted-foreground text-xs">
                              Restore keeps the original start date and bills the unit as running continuously.
                            </span>
                          ) : null}
                        </div>
                      </details>
                    ) : null}
                  </div>
                )
              })}
            </div>
          ) : null}

          {runningEquipment.length > 0 ? (
            <div className="border-border/60 mt-3 border-t pt-3">
              <Label className="text-muted-foreground mb-2 block text-xs">
                Pull equipment as you take it out
              </Label>
              <div className="flex flex-col gap-1.5">
                {Object.entries(
                  runningEquipment.reduce<Record<string, string[]>>(
                    (groups, placement) => {
                      const list = groups[placement.catalog_code]
                      if (list) list.push(placement.id)
                      else groups[placement.catalog_code] = [placement.id]
                      return groups
                    },
                    {},
                  ),
                ).flatMap(([code, all]) => unitsByRoom(all, equipmentLocations.rooms).map(({room, ids}) => (
                  <div key={code + room} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 @max-[275px]:basis-full">
                      <code className="font-mono text-xs text-sky-600 dark:text-sky-400">
                        {code}
                      </code>{' '}
                      <span className="text-muted-foreground">
                        {equipmentRoomName(room)} · {ids.length} running
                      </span>
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8"
                      disabled={busy === `pull-${code}`}
                      onClick={() =>
                        void call(
                          `/api/admin/ops/restoration/equipment/${ids[ids.length - 1]}`,
                          {
                            method: 'PATCH',
                            // Pulled on the day being worked, which is the day
                            // that stops the clock.
                            body: JSON.stringify({
                              appointment_id: activeVisitId,
                            }),
                          },
                          `pull-${code}`,
                        )
                      }
                    >
                      Pull 1
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-muted-foreground h-8"
                      disabled={busy === `pull-all-${code}`}
                      onClick={async () => {
                        for (const id of ids) {
                          await fetch(
                            `/api/admin/ops/restoration/equipment/${id}`,
                            {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                appointment_id: activeVisitId,
                              }),
                            },
                          )
                        }
                        await load()
                      }}
                    >
                      Pull all {ids.length}
                    </Button>
                  </div>
                )))}
              </div>
            </div>
          ) : null}
        </details>
      ) : null}

      {/* ── Air readings ───────────────────────────────────── */}
      {!closed ? (
        <details id="visit-air-readings" className={`${SECTION_CARD} ${sectionReviewClass('visit-air-readings')} group/air`}>
          <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-md group-open/air:mb-3 [&::-webkit-details-marker]:hidden">
            <h2 className={SECTION_TITLE}>
              <Wind className={SECTION_ICON} /> Air readings
            </h2>
            <span className={`ml-auto text-right text-sm tabular-nums ${reviewIds.has('visit-air-readings') ? REVIEW_TEXT : 'text-muted-foreground'}`}>
              {visitAirCount} logged
            </span>
            <ChevronDown className="text-muted-foreground size-4 shrink-0 group-open/air:rotate-180" aria-hidden="true" />
          </summary>
          {reviewIds.has('visit-air-readings') && (
            <p className={`mb-2 text-xs font-medium ${REVIEW_TEXT}`}>
              Still to log: {review.missingAir.join(', ')}
            </p>
          )}
          <AirReadingsCard
            readings={detail.air_readings}
            activeVisitId={activeVisitId}
            visitIds={detail.visits.filter(v => v.status !== 'cancelled').map(v => v.id)}
            visitLabel={
              activeVisit
                ? `${visitName(activeVisit)} · ${visitDateLabel(activeVisit.appointment_date)}`
                : 'No visit selected'
            }
            busy={busy !== null}
            onEdit={editAirReading}
            onRemove={(readingId) =>
              call(
                `/api/admin/ops/restoration/air-readings/${readingId}`,
                { method: 'DELETE' },
                `air-${readingId}`,
              )
            }
            onLog={logAirReading}
          />
        </details>
      ) : null}

      {/* ── The day's note ─────────────────────────────────── */}
      {activeVisit && !closed ? (
        <Card id="visit-note-section" className={`${SECTION_CARD} ${sectionReviewClass('visit-note-section')}`}>
          <h2 className={`${SECTION_TITLE} mb-1`}>
            <Mic className={SECTION_ICON} /> Today&apos;s note
          </h2>
          {reviewIds.has('visit-note-section') && (
            <p className={`mb-1 text-xs font-medium ${REVIEW_TEXT}`}>
              {unsavedNote ? 'Note has unsaved changes' : 'No note saved for this visit'}
            </p>
          )}
          <p className="text-muted-foreground mb-3 text-sm">
            Work scans and dictation add to this visit’s draft. Review and save it here.
          </p>

          {/*
            Dictate, then clean up. The model is given the day's real figures —
            the readings taken. Equipment counts stay linked to the equipment log
            so a pull after dictation can still be reflected in the draft.
          */}
          <Textarea
            rows={3}
            className="mb-2"
            placeholder="Talk about the day — what you found, what you did, what still needs attention…"
            value={noteTranscript}
            onChange={(e) => dictation.change({ noteTranscript: e.target.value })}
          />
          <Button
            size="sm"
            className={`${ACTION_BUTTON} mb-3 gap-2`}
            disabled={!!busy || !noteTranscript.trim()}
            onClick={async () => {
              const result = await call(
                `/api/admin/ops/restoration/visits/${activeVisit.id}/note-draft`,
                {
                  method: 'POST',
                  body: JSON.stringify({
                    transcript: noteTranscript,
                  }),
                },
                'note-draft',
              )
              if (result?.note) dictation.written(result.note)
            }}
          >
            {busy === 'note-draft' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Mic className="h-4 w-4" />
            )}
            Write it up
          </Button>

          <Label htmlFor="visit-note" className="mb-1 block">
            The note for{' '}
            {activeVisit.visit_type === 'monitor' ? 'this monitor' : 'this day'}
          </Label>
          <Textarea
            id="visit-note"
            rows={4}
            placeholder="What you saw, what moved, what still needs attention…"
            value={visitNoteText}
            onChange={(e) => dictation.change({ note: e.target.value, feedback: undefined })}
          />
          {(detail.equipment.length > 0 || countEdit?.updatesCount) && (
            <div className="border-border/70 mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md border px-2.5 py-1.5 text-xs">
              <div role="status">
                <span className="font-medium">Equipment left running</span>
                <span className="text-muted-foreground"> · {equipmentTally || 'None'}</span>
                {countEdit?.updatesCount && (
                  <p className="mt-0.5 text-amber-700 dark:text-amber-300">The count in this note differs from the equipment log.</p>
                )}
              </div>
              {countEdit && (
                <Button type="button" size="sm" variant="outline" className="min-h-9"
                  disabled={busy !== null}
                  onClick={() => dictation.change({ note: countEdit.text, feedback: undefined })}
                >
                  {countEdit.updatesCount ? 'Update draft count' : 'Add count to draft'}
                </Button>
              )}
            </div>
          )}
          {/*
            An explicit Save. A drafted note that was never touched afterwards
            fired no blur and was never written — Charles wrote today's note,
            saw it on screen, and the database kept nothing.
          */}
          <Button
            size="sm"
            variant="outline"
            className="mt-2 gap-2"
            disabled={!!busy || !noteIsDirty(noteEdit, activeVisit)}
            onClick={async () => {
              const saved = await call(
                `/api/admin/ops/restoration/visits/${activeVisit.id}/note`,
                {
                  method: 'PUT',
                  body: JSON.stringify({ note: noteEdit?.text ?? '' }),
                },
                'visit-note',
              )
              if (saved) dictation.saved()
            }}
          >
            {busy === 'visit-note' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : null}
            {noteIsDirty(noteEdit, activeVisit) ? 'Save this note' : 'Saved'}
          </Button>
          <p className="text-muted-foreground mt-1 text-xs">
            Editable, and yours — it goes into the final report in date order.
          </p>
        </Card>
      ) : null}

      {/* ── Reading points (placed on day 1, tapped on every visit) ── */}
      {!closed ? (
        <details id="material-readings" className={`${SECTION_CARD} ${sectionReviewClass('material-readings')} group/material`}>
          <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-md group-open/material:mb-3 [&::-webkit-details-marker]:hidden">
            <h2 className={SECTION_TITLE}>
              <Droplets className={`${SECTION_ICON} shrink-0`} /> Material readings
            </h2>
            <span className={`ml-auto text-right text-sm tabular-nums ${reviewIds.has('material-readings') ? REVIEW_TEXT : 'text-muted-foreground'}`}>
              {materialReadingCount} {materialReadingCount === 1 ? 'reading' : 'readings'}
            </span>
            <ChevronDown className="text-muted-foreground size-4 shrink-0 group-open/material:rotate-180" aria-hidden="true" />
          </summary>
          <p className="text-muted-foreground mb-3 text-sm">
            Open <strong>Readings</strong>, choose a material and tap
            the map. Tap the same pin on later visits.
          </p>

          {/*
            One note per visit, written for whoever reads the report later.
            Readings say the numbers moved; this says the closet still smells
            and the customer moved a fan — which is how a carrier understands
            why a job took five days rather than three.
          */}
          {/*
            The chart is the one artefact that shows a carrier the job was
            worked rather than merely billed: points falling toward their
            standard over four days is an argument no invoice line makes.
          */}
          <div className="mb-4">
            <DryingChart points={detail.reading_points.map(point => ({
              ...point,
              dry_standard: point.material === 'Drywall' ? point.dry_standard : displayDryStandard(point),
            }))} />
          </div>

          <div className="flex flex-col divide-y">
            {detail.reading_points.map((point) => {
              const history = [...point.restoration_readings].sort(
                (a, b) =>
                  new Date(a.taken_at).getTime() -
                  new Date(b.taken_at).getTime(),
              )
              const visitReading = readingForVisit(history, activeVisitId)
              const latest = history[history.length - 1]
              const atGoal =
                moistureBandForPoint(latest ? Number(latest.value) : null, point) === 'dry'
              return (
                <div
                  key={point.id}
                  id={`reading-point-${point.id}`}
                  className={`flex flex-col gap-2 rounded-md py-3 transition-colors ${
                    selectedPointId === point.id
                      ? 'bg-sky-50 dark:bg-sky-950/40'
                      : ''
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      className="h-9 min-w-40 flex-1"
                      defaultValue={point.label}
                      aria-label="Point name"
                      onBlur={(e) => {
                        const label = e.target.value.trim()
                        if (label && label !== point.label) {
                          void call(
                            `/api/admin/ops/restoration/reading-points/${point.id}`,
                            {
                              method: 'PATCH',
                              body: JSON.stringify({ label }),
                            },
                            `pt-${point.id}`,
                          )
                        }
                      }}
                    />
                    <select
                      className="border-input bg-background h-9 rounded-md border px-2 text-sm"
                      aria-label="Material"
                      value={point.material ?? ''}
                      onChange={(e) =>
                        void call(
                          `/api/admin/ops/restoration/reading-points/${point.id}`,
                          {
                            method: 'PATCH',
                            body: JSON.stringify({
                              material: e.target.value || null,
                            }),
                          },
                          `pt-${point.id}`,
                        )
                      }
                    >
                      {MATERIALS.map((material) => (
                        <option key={material} value={material}>
                          {material}
                        </option>
                      ))}
                    </select>
                    <Input
                      key={`${point.id}-${point.dry_standard_source}`}
                      className="h-9 w-28"
                      type="number"
                      step="any"
                      min={0}
                      placeholder={point.dry_standard_source === 'drywall_default'
                        ? `Default ${DEFAULT_DRYWALL_TARGET}`
                        : 'Measured value'}
                      aria-label="Measured unaffected-material benchmark"
                      defaultValue={point.dry_standard_source === 'drywall_default' ? '' : point.dry_standard ?? ''}
                      onBlur={(e) => {
                        const measured = revisedDryStandard(e.target.value, point.dry_standard, point.dry_standard_source)
                        if (measured === undefined) return
                        void call(
                          `/api/admin/ops/restoration/reading-points/${point.id}`,
                          { method: 'PATCH', body: JSON.stringify({ dry_standard: measured }) },
                          `pt-${point.id}`,
                        )
                      }}
                    />
                    <form
                      key={`${activeVisitId}-${visitReading?.id}-${visitReading?.value}`}
                      className="flex min-w-0 items-center gap-1.5"
                      onSubmit={(event) => {
                        event.preventDefault()
                        if (!activeVisitId || busy) return
                        const raw = String(new FormData(event.currentTarget).get('reading') ?? '')
                        const value = Number(raw)
                        if (!raw || !Number.isFinite(value) || value < 0) return
                        if (visitReading) {
                          if (Number(visitReading.value) === value) return
                          void call(
                            `/api/admin/ops/restoration/readings/${visitReading.id}`,
                            { method: 'PATCH', body: JSON.stringify({ value }) },
                            `rd-${visitReading.id}`,
                          )
                        } else {
                          void call(
                            `/api/admin/ops/restoration/projects/${projectId}/readings`,
                            {
                              method: 'POST',
                              body: JSON.stringify({
                                kind: 'material',
                                reading_point_id: point.id,
                                appointment_id: activeVisitId,
                                value,
                              }),
                            },
                            `read-${point.id}`,
                          )
                        }
                      }}
                    >
                      <Input
                        className="h-9 w-20 text-right"
                        name="reading"
                        type="number"
                        min={0}
                        step="any"
                        inputMode="decimal"
                        required
                        placeholder="%"
                        aria-label={`Reading for ${point.label}`}
                        defaultValue={visitReading?.value ?? ''}
                        disabled={!activeVisitId}
                      />
                      <Button type="submit" size="sm" variant="outline" className="h-9 px-2"
                        disabled={!activeVisitId || busy !== null}>
                        {visitReading ? 'Update' : 'Log reading'}
                      </Button>
                    </form>
                    <button
                      type="button"
                      aria-label={`Remove ${point.label}`}
                      onClick={() =>
                        void call(
                          `/api/admin/ops/restoration/reading-points/${point.id}`,
                          { method: 'DELETE' },
                          `pt-${point.id}`,
                        )
                      }
                    >
                      <Trash2 className="text-muted-foreground h-4 w-4" />
                    </button>
                  </div>
                  <p className="text-muted-foreground text-xs">
                    {history.length > 0
                      ? history.map((r) => `${r.value}%`).join(' → ')
                      : 'no readings yet'}
                    {atGoal ? ' · dry' : ''}
                  </p>
                </div>
              )
            })}
            {detail.reading_points.length === 0 ? (
              <p className="text-muted-foreground py-2 text-sm">
                No points yet. Add one for each material you are drying — they
                number themselves.
              </p>
            ) : null}
          </div>

          <div className="border-border/60 mt-4 border-t pt-4">
            <Label className="mb-2 block text-sm">Add a point</Label>
            <div className="flex flex-wrap gap-2">
              {/* Blank means the next number. A name is optional, and rare. */}
              <Input
                className="h-9 min-w-40 flex-1"
                value={pointLabel}
                onChange={(e) => setPointLabel(e.target.value)}
                placeholder={`${nextPointNumber} — or type a name`}
              />
              <select
                className="border-input bg-background h-9 rounded-md border px-2 text-sm"
                value={pointMaterial}
                onChange={(e) => setPointMaterial(e.target.value)}
              >
                {[
                  'Drywall',
                  'Subfloor',
                  'Framing',
                  'Hardwood',
                  'Concrete',
                  'Insulation',
                ].map((material) => (
                  <option key={material} value={material}>
                    {material}
                  </option>
                ))}
              </select>
              <Input
                className="h-9 w-24"
                type="number"
                step="any"
                value={pointGoal}
                onChange={(e) => setPointGoal(e.target.value)}
                aria-label="Measured unaffected-material benchmark"
                placeholder={pointMaterial === 'Drywall' ? `Default ${DEFAULT_DRYWALL_TARGET}` : 'Measured value'}
              />
              <Button
                size="sm"
                className={ACTION_BUTTON}
                disabled={busy === 'add-point'}
                onClick={async () => {
                  await call(
                    `/api/admin/ops/restoration/projects/${projectId}/readings`,
                    {
                      method: 'PUT',
                      body: JSON.stringify({
                        label: pointLabel.trim(),
                        material: pointMaterial,
                        dry_standard:
                          pointGoal === '' ? null : Number(pointGoal),
                      }),
                    },
                    'add-point',
                  )
                  setPointLabel('')
                  setPointGoal('')
                }}
              >
                <Plus className="h-4 w-4" /> Add
              </Button>
            </div>
          </div>
        </details>
      ) : null}

      {/* ── Photos ─────────────────────────────────────────── */}
      {activeVisitId && !closed ? (
        <details id="visit-photos" className={`${SECTION_CARD} ${sectionReviewClass('visit-photos')} group/photos`}>
          <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-md group-open/photos:mb-3 [&::-webkit-details-marker]:hidden">
            <h2 className={SECTION_TITLE}>
              <Camera className={SECTION_ICON} /> Photos
            </h2>
            <span className={`ml-auto text-right text-sm tabular-nums ${reviewIds.has('visit-photos') ? REVIEW_TEXT : 'text-muted-foreground'}`}>
              {photoCount} {photoCount === 1 ? 'photo' : 'photos'}
            </span>
            <ChevronDown className="text-muted-foreground size-4 shrink-0 group-open/photos:rotate-180" aria-hidden="true" />
          </summary>
          <p className="text-muted-foreground mb-3 text-sm">
            Pick the phase once, then shoot as many as you need — they all land
            tagged. Uploading a backlog sorts each photo onto the visit it was
            taken on.
          </p>

          <div className="mb-3 flex flex-wrap gap-1.5">
            {PHOTO_PHASES.map((phase) => (
              <button
                key={phase.value}
                type="button"
                onClick={() => setPhotoPhase(phase.value)}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                  photoPhase === phase.value
                    ? 'border-sky-600 bg-sky-600 text-white'
                    : 'border-border/60 hover:bg-muted/60'
                }`}
              >
                {phase.label}
              </button>
            ))}
          </div>

          <label className="border-border/60 hover:bg-muted/40 flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-6 text-sm">
            {uploading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Camera className="h-4 w-4" />
            )}
            {uploading
              ? uploadProgress
                ? `Uploading ${uploadProgress.done + 1} of ${uploadProgress.total}…`
                : 'Uploading…'
              : 'Add photos'}
            <input
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              disabled={uploading}
              onChange={async (e) => {
                const files = Array.from(e.target.files ?? [])
                if (files.length === 0 || !activeVisitId) return
                e.target.value = ''
                setUploading(true)
                setError(null)
                setUploadProgress({ done: 0, total: files.length })
                const failures: string[] = []

                for (const [index, file] of files.entries()) {
                  try {
                    // EXIF DateTimeOriginal off the ORIGINAL file, before any
                    // re-encode: a canvas drops EXIF, and that date is what
                    // sorts a backlog onto the right day.
                    const capturedAt = await captureDateFor(file)

                    // A phone photo is megabytes the server only resizes away,
                    // and a big enough one never arrives at all.
                    const upload = await downscaleImage(file)

                    const form = new FormData()
                    form.append('image', upload)
                    form.append('label', 'general')
                    form.append('restoration_phase', photoPhase)
                    if (capturedAt) {
                      form.append('captured_at', capturedAt.toISOString())
                    }
                    // Attach to the visit that happened on the day the photo was
                    // taken, so uploading a backlog sorts itself onto the right
                    // days instead of piling onto whichever visit is open.
                    const targetVisitId = capturedAt
                      ? (detail.visits.find(
                          (v) => v.appointment_date === toDateKey(capturedAt),
                        )?.id ?? activeVisitId)
                      : activeVisitId
                    const response = await fetch(
                      `/api/admin/ops/appointments/${targetVisitId}/photos`,
                      { method: 'POST', body: form },
                    )
                    if (!response.ok) {
                      const result = await response.json().catch(() => ({}))
                      throw new Error(result.error || `HTTP ${response.status}`)
                    }
                  } catch (uploadError) {
                    // One bad photo must not abandon the other nineteen.
                    failures.push(
                      `${file.name}: ${
                        uploadError instanceof Error
                          ? uploadError.message
                          : 'failed'
                      }`,
                    )
                  }
                  setUploadProgress({ done: index + 1, total: files.length })
                }

                await load()
                setUploading(false)
                setUploadProgress(null)
                if (failures.length > 0) {
                  setError(
                    `${failures.length} of ${files.length} photos did not upload — ${failures[0]}`,
                  )
                }
              }}
            />
          </label>

          {detail.photos.length > 0 ? (
            <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
              <p className="text-muted-foreground col-span-full text-xs">Photos from all visits</p>
              {detail.photos.map((photo) => (
                <figure
                  key={photo.id}
                  className="overflow-hidden rounded-md border"
                >
                  <a href={photo.public_url} target="_blank" rel="noopener noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={photo.public_url}
                      loading="lazy"
                      alt={photo.restoration_phase ?? 'Job photo'}
                      className="h-20 w-full object-cover"
                    />
                  </a>
                  <figcaption className="bg-muted/40 text-muted-foreground truncate px-1.5 py-1 text-[10px]">
                    {PHOTO_PHASES.find(
                      (p) => p.value === photo.restoration_phase,
                    )?.label ?? 'Untagged'}
                  </figcaption>
                </figure>
              ))}
            </div>
          ) : null}
        </details>
      ) : null}

      {/* ── Money ──────────────────────────────────────────── */}
      <Card
        id="money"
        className={`${SECTION_CARD} @container border-sky-500/30 [overflow-wrap:anywhere]`}
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className={SECTION_TITLE}>
            <DollarSign className={SECTION_ICON} /> Money
          </h2>
          <div className="ml-auto text-right">
            <span className="text-muted-foreground block text-xs">
              Current charges
            </span>
            <span className="text-xl font-semibold text-sky-700 tabular-nums dark:text-sky-300">
              {money(detail.totals.gross_subtotal)}
            </span>
          </div>
          {financiallyLocked && (
            <p className="text-muted-foreground basis-full text-xs">
              Charges are locked because the job is closed or invoiced.
            </p>
          )}
        </div>

        <div className="flex flex-col gap-4">
          <section aria-labelledby="money-work">
            <div className="flex flex-wrap items-center gap-x-2 border-b pb-2">
              <h3 id="money-work" className="font-semibold">
                Work charges
              </h3>
              {!financiallyLocked && (
                <a
                  href="#work-charges"
                  className="py-2 text-xs text-sky-700 underline underline-offset-2 @max-[275px]:order-last @max-[275px]:basis-full dark:text-sky-300"
                >
                  Add or edit
                </a>
              )}
              <span className="ml-auto font-semibold tabular-nums">
                {money(detail.totals.work)}
              </span>
            </div>
            {billingSummary.work.length > 0 ? (
              <div className="divide-y">
                {billingSummary.work.map((line) => (
                  <div key={line.id} className="py-3 text-sm">
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 @max-[250px]:grid-cols-1">
                      <p className="font-medium">{line.description}</p>
                      <p className="font-semibold tabular-nums">
                        {money(line.lineTotal)}
                      </p>
                      <p className="text-muted-foreground col-span-full text-xs tabular-nums">
                        {line.quantity.toLocaleString()}
                        {line.unit ? ` ${line.unit}` : ''} ×{' '}
                        {money(line.unitPrice)}
                      </p>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2">
                      <p className="text-muted-foreground min-w-32 flex-1 text-xs capitalize">
                        {line.visitType ?? 'visit'} ·{' '}
                        {shortDate(line.appointmentDate)}
                        {line.mapRoomIds?.length
                          ? ` · ${roomLabel(roomsFor(line.unit), line.mapRoomIds)}`
                          : ''}
                      </p>
                      {!financiallyLocked ? (
                        <RestorationChargeRemoveButton
                          target={`work charge “${line.description}” on ${shortDate(line.appointmentDate)}`}
                          amount={line.lineTotal}
                          disabled={busy !== null}
                          onRemove={() =>
                            removeCharge(
                              `/api/admin/ops/restoration/line-items/${line.id}?projectId=${encodeURIComponent(projectId)}`,
                              `money-del-${line.id}`,
                              `Removed ${line.description} and refreshed the job total.`,
                            )
                          }
                        />
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground bg-muted/30 mt-2 rounded-md px-3 py-3 text-sm">
                No Work charges have been added to any visit yet.
              </p>
            )}
          </section>

          <section aria-labelledby="money-equipment">
            <div className="flex flex-wrap items-center justify-between gap-x-2 border-b pb-2">
              <h3 id="money-equipment" className="font-semibold">
                Equipment charges
              </h3>
              <span className="ml-auto font-semibold tabular-nums">
                {money(detail.totals.equipment)}
              </span>
            </div>
            {billingSummary.equipment.length > 0 ? (
              <div className="divide-y">
                {billingSummary.equipment.map((line) => (
                  <div key={line.code} className="py-3 text-sm">
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 @max-[250px]:grid-cols-1">
                      <p className="font-medium">
                        <code className="text-muted-foreground mr-1 text-xs">
                          {line.code}
                        </code>
                        {line.description}
                      </p>
                      <p className="font-semibold tabular-nums">
                        {money(line.lineTotal)}
                      </p>
                      <p className="text-muted-foreground col-span-full text-xs tabular-nums">
                        {line.unitDays.toLocaleString()} unit-day
                        {line.unitDays === 1 ? '' : 's'} ×{' '}
                        {money(line.unitPrice)}
                      </p>
                    </div>
                    <div className="mt-2 grid gap-2">
                      {line.batches.map((batch, index) => (
                        <div
                          key={batch.ids.join('-')}
                          className="bg-muted/25 min-w-0 rounded-md border px-3 text-xs"
                        >
                          <div className="flex flex-wrap justify-between gap-x-2 gap-y-1 pt-2">
                            <span className="font-medium">
                              {batch.units}{' '}
                              {batch.removedOn ? 'pulled' : 'running'}
                            </span>
                            <span className="text-muted-foreground">
                              {batch.removedOn
                                ? `${shortDate(batch.placedOn, true)} – ${shortDate(batch.removedOn, true)}`
                                : `Since ${shortDate(batch.placedOn, true)}`}
                            </span>
                          </div>
                          <p className="text-muted-foreground mt-1 last:pb-2">
                            {equipmentRoomSummary(batch.ids)}
                          </p>
                          {!financiallyLocked && (
                            <details className="group/units">
                              <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-1 font-medium text-sky-700 dark:text-sky-300 [&::-webkit-details-marker]:hidden">
                                {batch.removedOn
                                  ? 'Edit dates, restore or remove'
                                  : batch.units === 1
                                    ? 'Edit dates or remove unit'
                                    : 'Edit dates or remove units'}
                                <ChevronDown className="size-4 shrink-0 group-open/units:rotate-180" />
                              </summary>
                              <EquipmentBillingDateEditor
                                id={`equipment-dates-${line.code.replace(/[^a-zA-Z0-9]/g, '-')}-${index}`}
                                code={line.code}
                                units={batch.units}
                                placedOn={batch.placedOn}
                                removedOn={batch.removedOn}
                                onSave={async (placedOn, removedOn) =>
                                  Boolean(
                                    await call(
                                      `/api/admin/ops/restoration/projects/${projectId}/equipment/days`,
                                      {
                                        method: 'PATCH',
                                        body: JSON.stringify({
                                          ids: batch.ids,
                                          placed_on: placedOn,
                                          removed_on: removedOn,
                                        }),
                                      },
                                      `billing-dates-${batch.ids[0]}`,
                                    ),
                                  )
                                }
                              />
                              {batch.removedOn ? (
                                <div className="grid grid-cols-1 gap-2 pb-2">
                                  {batch.ids.map((placementId) =>
                                    pulledEquipmentRow(
                                      placementId,
                                      line.code,
                                      batch,
                                      line.unitPrice,
                                    ),
                                  )}
                                </div>
                              ) : (
                                <div className="divide-y border-t">
                                  {batch.ids.map((placementId) => (
                                    <div
                                      key={placementId}
                                      className="flex flex-wrap items-center justify-between gap-x-1 py-1"
                                    >
                                      <span className="min-w-24 flex-1">
                                        Unit {unitNumbers.get(placementId)} ·{' '}
                                        {equipmentRoomName(
                                          equipmentLocations.rooms.get(
                                            placementId,
                                          ) ?? null,
                                        )}
                                      </span>
                                      <RestorationChargeRemoveButton
                                        target={`${line.code} unit ${unitNumbers.get(placementId)} in ${equipmentRoomName(equipmentLocations.rooms.get(placementId) ?? null)}, in ${shortDate(batch.placedOn)}, still running, ID ${placementId.slice(-8)}`}
                                        amount={
                                          unitDays(
                                            batch.placedOn,
                                            batch.removedOn,
                                            toDateKey(new Date()),
                                          ) * line.unitPrice
                                        }
                                        disabled={busy !== null}
                                        onRemove={() =>
                                          removeCharge(
                                            `/api/admin/ops/restoration/equipment/${placementId}?projectId=${encodeURIComponent(projectId)}`,
                                            `money-del-equipment-${placementId}`,
                                            `Removed one ${line.code} placement and refreshed the job total.`,
                                          )
                                        }
                                      />
                                    </div>
                                  ))}
                                </div>
                              )}
                            </details>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground bg-muted/30 mt-2 rounded-md px-3 py-3 text-sm">
                No equipment charges are running or recorded on this job.
              </p>
            )}
          </section>
        </div>

        <div className="flex flex-col gap-2 border-t-2 border-sky-500/30 pt-3 text-sm">
          <div className="flex flex-wrap justify-between gap-x-2 font-medium">
            <span>Job subtotal</span>
            <span className="tabular-nums">
              {money(detail.totals.gross_subtotal)}
            </span>
          </div>
          {/*
            Splitting the deductible is routine on an insurance job: they owe
            $1,000, and we discount $500 of our own work so they are not out of
            pocket for all of it. Half is the usual starting number and never a
            rule, so the box is prefilled and editable, and it comes off the
            bottom line rather than off any one line item.
          */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
            <span className="text-muted-foreground min-w-28 flex-1">
              Deductible split
              {detail.project.deductible ? (
                <span className="block text-xs">
                  {money(Number(detail.project.deductible))} deductible
                </span>
              ) : null}
            </span>
            <div className="ml-auto flex items-center gap-1">
              <span className="text-muted-foreground text-xs whitespace-nowrap">
                −$
              </span>
              <Input
                className="h-10 w-28 px-2 text-right"
                type="number"
                min={0}
                step="any"
                aria-label="Deductible credit"
                placeholder={
                  detail.project.deductible
                    ? String(Number(detail.project.deductible) / 2)
                    : '0'
                }
                defaultValue={
                  detail.project.deductible_credit != null
                    ? Number(detail.project.deductible_credit)
                    : ''
                }
                disabled={closed}
                onBlur={(e) => {
                  const raw = e.target.value.trim()
                  const credit = raw === '' ? null : Number(raw)
                  if (credit != null && !(credit >= 0)) return
                  if (
                    credit === Number(detail.project.deductible_credit ?? NaN)
                  )
                    return
                  void call(
                    `/api/admin/ops/restoration/projects/${projectId}`,
                    {
                      method: 'PATCH',
                      body: JSON.stringify({ deductible_credit: credit }),
                    },
                    'deductible-credit',
                  )
                }}
              />
            </div>
          </div>

          <form
            className="flex flex-wrap items-center justify-between gap-2 border-t pt-2"
            onSubmit={async (event) => {
              event.preventDefault()
              const amount = Number(projectDiscountDraft || 0)
              if (!detail.can_edit_discount || !isRestorationDiscountAmount(amount)) return
              const result = await call(
                `/api/admin/ops/restoration/projects/${projectId}`,
                { method: 'PATCH', body: JSON.stringify({ discount_amount: amount }) },
                'job-discount',
              )
              if (result) setProjectDiscountDraft(null)
            }}
          >
            <Label htmlFor="restoration-job-discount">Dollar Discount</Label>
            {detail.can_edit_discount ? (
              <div className="flex items-center gap-2">
                <Input
                  id="restoration-job-discount"
                  className="w-28 text-right"
                  type="number"
                  min={0}
                  step="0.01"
                  value={projectDiscountDraft ?? detail.project.discount_amount ?? 0}
                  onChange={(event) => setProjectDiscountDraft(event.target.value)}
                />
                <Button
                  type="submit"
                  disabled={
                    busy === 'job-discount' ||
                    projectDiscountDraft === null ||
                    Number(projectDiscountDraft || 0) === Number(detail.project.discount_amount ?? 0) ||
                    !isRestorationDiscountAmount(Number(projectDiscountDraft || 0))
                  }
                >
                  Save Discount
                </Button>
              </div>
            ) : (
              <span className="tabular-nums">−{money(detail.totals.discount_amount)}</span>
            )}
          </form>

          <div className="mt-1 flex flex-wrap justify-between gap-x-2 border-t pt-2 text-base font-semibold">
            <span>
              {detail.totals.deductible_credit > 0
                ? 'Customer owes'
                : 'Running total'}
            </span>
            <span className="text-sky-700 tabular-nums dark:text-sky-300">
              {money(detail.totals.subtotal)}
            </span>
          </div>
          {detail.totals.paid_cents !== 0 ? (
            <>
              {/*
                Listed individually, not just summed. The same $1,000 recorded
                twice halves what the customer is billed, and a total alone
                cannot show that it happened.
              */}
              {detail.payments.map((payment) => (
                <div
                  key={payment.id}
                  className="flex flex-wrap items-center justify-between gap-x-2"
                >
                  <span className="text-muted-foreground text-xs">
                    {payment.kind} · {payment.method.replace(/_/g, ' ')}
                  </span>
                  <span className="flex items-center gap-1">
                    <span>−{money(payment.amount_cents / 100)}</span>
                    {!closed ? (
                      <button
                        type="button"
                        aria-label="Remove this payment"
                        className="grid size-10 place-items-center"
                        onClick={() =>
                          void call(
                            `/api/admin/ops/restoration/payments/${payment.id}`,
                            { method: 'DELETE' },
                            `pay-${payment.id}`,
                          )
                        }
                      >
                        <Trash2 className="text-muted-foreground h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </span>
                </div>
              ))}
              <div className="flex justify-between">
                <span className="text-muted-foreground">Paid so far</span>
                <span>−{money(detail.totals.paid_cents / 100)}</span>
              </div>
              <div className="flex justify-between text-base font-semibold">
                <span>
                  {detail.totals.balance_cents < 0 ? 'Refund due' : 'Balance'}
                </span>
                <span
                  className={
                    detail.totals.balance_cents < 0
                      ? 'text-amber-600 tabular-nums dark:text-amber-400'
                      : 'text-sky-700 tabular-nums dark:text-sky-300'
                  }
                >
                  {money(Math.abs(detail.totals.balance_cents) / 100)}
                </span>
              </div>
            </>
          ) : null}
        </div>

        {detail.totals.balance_cents > 0 ? (
          <div className="mt-4 flex flex-col gap-3 border-t pt-4">
            <Label>Collect final payment</Label>
            <div className={PAYMENT_ROW}>
              <Input
                aria-label="Final payment amount"
                className="h-11 min-w-0 px-2 tabular-nums"
                type="number"
                min={1}
                step="any"
                value={finalPaymentAmount}
                onChange={(e) => setFinalPaymentAmount(e.target.value)}
              />
              <Button
                className="h-11"
                disabled={
                  busy === 'final-payment-tap' ||
                  !(Number(finalPaymentAmount) > 0) ||
                  !activeVisitId
                }
                onClick={async () => {
                  setBusy('final-payment-tap')
                  setError(null)
                  try {
                    const response = await fetch(
                      `/api/admin/ops/restoration/visits/${activeVisitId}/deposit-link`,
                      {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          amount_cents: Math.round(
                            Number(finalPaymentAmount) * 100,
                          ),
                          kind: 'payment',
                          returnTo: `/admin/operations/restoration/${projectId}`,
                        }),
                      },
                    )
                    const result = await response.json()
                    if (!response.ok)
                      throw new Error(result.error || 'Square is unavailable')
                    window.location.href = result.url
                  } catch (e) {
                    setError(
                      e instanceof Error ? e.message : 'Square is unavailable',
                    )
                    setBusy(null)
                  }
                }}
              >
                {busy === 'final-payment-tap' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  'Tap to Pay'
                )}
              </Button>
            </div>
            <Button
              variant="outline"
              className="h-11 @min-[440px]:w-[20.5rem]"
              disabled={busy === 'final-payment-link'}
              onClick={() =>
                call(
                  `/api/admin/ops/restoration/projects/${projectId}/final-payment-link`,
                  { method: 'POST' },
                  'final-payment-link',
                )
              }
            >
              {busy === 'final-payment-link' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                'Text pay link'
              )}
            </Button>
            <div className={PAYMENT_ROW}>
              <Input
                aria-label="Check amount"
                className="h-11 min-w-0 px-2 tabular-nums"
                type="number"
                min={0}
                step="any"
                value={checkAmount}
                onChange={(e) => setCheckAmount(e.target.value)}
              />
              <Button
                variant="outline"
                className="h-11"
                disabled={
                  busy === 'final-payment-check' ||
                  !(Number(checkAmount) > 0) ||
                  !activeVisitId
                }
                onClick={async () => {
                  await call(
                    `/api/admin/ops/restoration/visits/${activeVisitId}/deposit`,
                    {
                      method: 'POST',
                      body: JSON.stringify({
                        amount_cents: Math.round(Number(checkAmount) * 100),
                        method: 'check',
                        kind: 'payment',
                        note: 'Check received',
                      }),
                    },
                    'final-payment-check',
                  )
                  setCheckAmount('')
                }}
              >
                Record a check
              </Button>
            </div>
          </div>
        ) : null}

        {isMitigation && !closed && detail.totals.paid_cents === 0 ? (
          <div className="mt-4 flex flex-col gap-2 border-t pt-4">
            <Label htmlFor="deposit-amount">Deposit</Label>
            <div className={PAYMENT_ROW}>
              <Input
                id="deposit-amount"
                className="h-11 min-w-0 px-2 tabular-nums"
                type="number"
                min={1}
                step="any"
                value={depositAmount}
                onChange={(e) => setDepositAmount(e.target.value)}
              />
              <Button
                className="h-11"
                disabled={busy === 'deposit-link' || Number(depositAmount) <= 0}
                onClick={async () => {
                  setBusy('deposit-link')
                  setError(null)
                  try {
                    const response = await fetch(
                      `/api/admin/ops/restoration/visits/${activeVisitId}/deposit-link`,
                      {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          amount_cents: Math.round(Number(depositAmount) * 100),
                          returnTo: `/admin/operations/restoration/${projectId}`,
                        }),
                      },
                    )
                    const result = await response.json()
                    if (!response.ok)
                      throw new Error(result.error || 'Square is unavailable')
                    // Hands off to the Square app; it returns to this page.
                    window.location.href = result.url
                  } catch (e) {
                    setError(
                      e instanceof Error ? e.message : 'Square is unavailable',
                    )
                    setBusy(null)
                  }
                }}
              >
                {busy === 'deposit-link' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  'Tap to Pay'
                )}
              </Button>
            </div>
            <p className="text-muted-foreground text-xs">
              Credited against the final invoice when the project closes.
            </p>
          </div>
        ) : null}

        {/*
          Money already taken, recorded rather than charged again. Square Tap to
          Pay above is for collecting now; this is for a payment that happened
          elsewhere — on the Square app, in cash, by check — including one taken
          before this job existed in the system. It stays available for the whole
          job, because gating it to the mitigation day meant a deposit taken on
          day one could not be entered on day three, and it allows more than one,
          because a customer can pay twice.
        */}
        {!closed ? (
          <div className="mt-4 flex flex-col gap-2 border-t pt-4">
            <Label htmlFor="recorded-amount">
              Record a payment already taken
            </Label>
            <div className="grid grid-cols-1 gap-2 @min-[280px]:grid-cols-[minmax(0,1fr)_10rem] @min-[430px]:grid-cols-[10rem_10rem_6rem]">
              <Input
                id="recorded-amount"
                className="h-11 min-w-0 px-2 tabular-nums"
                type="number"
                min={0}
                step="any"
                placeholder="1000"
                value={recordedAmount}
                onChange={(e) => setRecordedAmount(e.target.value)}
              />
              <select
                aria-label="How it was paid"
                className="border-input bg-background h-11 min-w-0 rounded-md border px-2"
                value={recordedMethod}
                onChange={(e) => setRecordedMethod(e.target.value)}
              >
                <option value="square_other">Square</option>
                <option value="cash">Cash</option>
                <option value="check">Check</option>
                <option value="card_other">Card, elsewhere</option>
                <option value="other">Other</option>
              </select>
              <Button
                variant="outline"
                className="col-span-full h-11 @min-[430px]:col-span-1"
                disabled={
                  busy === 'deposit' ||
                  !(Number(recordedAmount) > 0) ||
                  !activeVisitId
                }
                onClick={async () => {
                  await call(
                    `/api/admin/ops/restoration/visits/${activeVisitId}/deposit`,
                    {
                      method: 'POST',
                      body: JSON.stringify({
                        amount_cents: Math.round(Number(recordedAmount) * 100),
                        method: recordedMethod,
                        kind: 'deposit',
                        note: 'recorded by hand — taken outside the app',
                      }),
                    },
                    'deposit',
                  )
                  setRecordedAmount('')
                }}
              >
                Record
              </Button>
            </div>
          </div>
        ) : null}

        <Button
          asChild
          variant="outline"
          className="mt-4 h-auto min-h-11 w-full gap-2 px-2 whitespace-normal"
        >
          <a
            href={`/api/admin/ops/restoration/projects/${projectId}/report`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <FileText className="h-4 w-4" />
            Drying report (PDF)
          </a>
        </Button>

        {hasIncompleteEvidence ? (
          <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">
            {benchmarkReview} The report will include a drying status page with the available readings.
          </p>
        ) : null}

        <Button
          variant="outline"
          className="mt-2 h-auto min-h-11 w-full gap-2 px-2 whitespace-normal"
          disabled={busy === 'email-report'}
          onClick={() =>
            call(
              `/api/admin/ops/restoration/projects/${projectId}/report/email`,
              { method: 'POST' },
              'email-report',
            )
          }
        >
          {busy === 'email-report' ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Mail className="h-4 w-4" />
          )}
          Email report to customer
        </Button>

        {project.invoice_id ? (
          <Button asChild variant="outline" className="mt-2 w-full">
            <Link href={`/admin/operations/invoices/${project.invoice_id}`}>
              Open invoice
            </Link>
          </Button>
        ) : null}
        {!closed ? (
          <Button
            variant="ghost"
            className="text-destructive hover:bg-destructive/10 mt-5 h-auto min-h-11 w-full gap-2 whitespace-normal"
            disabled={busy === 'delete-project'}
            onClick={async () => {
              const visits = detail.visits.length
              const queued = detail.queue.filter(
                (q) => q.status === 'queued',
              ).length
              if (
                !window.confirm(
                  `Delete this water loss?\n\nThis removes ${visits} scheduled visit${
                    visits === 1 ? '' : 's'
                  }${queued > 0 ? ` and ${queued} still in the tray` : ''}, plus all rooms, ` +
                    'equipment, readings and photos. It cannot be undone.',
                )
              ) {
                return
              }
              setBusy('delete-project')
              const response = await fetch(
                `/api/admin/ops/restoration/projects/${projectId}`,
                { method: 'DELETE' },
              )
              if (!response.ok) {
                const result = await response.json().catch(() => ({}))
                setError(result.error || 'Could not delete this loss')
                setBusy(null)
                return
              }
              window.location.href = '/admin/operations'
            }}
          >
            {busy === 'delete-project' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Trash2 className="h-4 w-4" />
            )}
            Delete this water loss
          </Button>
        ) : null}
      </Card>

      {/* ── Close ──────────────────────────────────────────── */}
      {!closed && activeVisit && !isMitigation ? (
        <Card className={SECTION_CARD}>
          <h2 className="mb-1 text-lg font-semibold">Dry standard reached?</h2>
          <p className="text-muted-foreground mb-3 text-sm">
            Closing pulls all remaining equipment, cancels the monitor visits
            you no longer need, and builds the single invoice for the whole
            loss.
          </p>

          {hasIncompleteEvidence ? (
            <p className="mb-3 text-sm text-amber-700 dark:text-amber-300">
              {benchmarkReview} Closing with incomplete measurements produces a drying status page.
            </p>
          ) : null}

          {(reviewItems.length > 0 || otherVisitsToReview.length > 0) && (
            <section aria-label="Before closing" className="mb-3 rounded-md border border-amber-500/60 bg-amber-500/5 p-3 text-sm">
              <h3 className={`font-semibold ${REVIEW_TEXT}`}>Review before closing</h3>
              {reviewItems.length > 0 && (
                <ul className="mt-1 space-y-1">
                  {reviewItems.map(item => (
                    <li key={item.id}>
                      <a className="underline underline-offset-2" href={`#${item.id}`}
                        onClick={() => {
                          const section = document.getElementById(item.id)
                          if (section instanceof HTMLDetailsElement) section.open = true
                        }}>
                        {item.label}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
              {otherVisitsToReview.length > 0 && (
                <details className="mt-2">
                  <summary className="cursor-pointer">
                    {otherVisitsToReview.length} other completed {otherVisitsToReview.length === 1 ? 'visit' : 'visits'} to review
                  </summary>
                  <ul className="mt-1 space-y-1">
                    {otherVisitsToReview.map(visit => (
                      <li key={visit.id}>
                        <button type="button" className="text-left underline underline-offset-2"
                          disabled={!canSwitchVisit}
                          onClick={() => { closePoint(); setActiveVisitId(visit.id) }}>
                          {visitName(visit)} · {visitDateLabel(visit.appointment_date)}
                        </button>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          )}

          {/*
            What the invoice will say, before it says it. The deposit was taken
            on day one against a total nobody knew yet, so seeing the deposit and
            the deductible credit land is the difference between confidence and
            opening the invoice afterwards to check.
          */}
          <div className="border-border/60 mb-3 flex flex-col gap-1 rounded-md border p-3 text-sm">
            <div className="flex flex-wrap justify-between gap-x-2">
              <span className="text-muted-foreground">Work and equipment</span>
              <span className="tabular-nums">
                {money(detail.totals.gross_subtotal)}
              </span>
            </div>
            {detail.totals.deductible_credit > 0 ? (
              <div className="flex flex-wrap justify-between gap-x-2">
                <span className="text-muted-foreground">Deductible split</span>
                <span className="tabular-nums">
                  −{money(detail.totals.deductible_credit)}
                </span>
              </div>
            ) : null}
            {detail.totals.discount_amount > 0 ? (
              <div className="flex justify-between">
                <span className="text-muted-foreground">Dollar Discount</span>
                <span className="tabular-nums">−{money(detail.totals.discount_amount)}</span>
              </div>
            ) : null}
            {detail.totals.paid_cents > 0 ? (
              <div className="flex flex-wrap justify-between gap-x-2">
                <span className="text-muted-foreground">
                  Deposit already taken
                </span>
                <span className="tabular-nums">
                  −{money(detail.totals.paid_cents / 100)}
                </span>
              </div>
            ) : null}
            <div className="mt-1 flex flex-wrap justify-between gap-x-2 border-t pt-2 font-semibold">
              <span>
                {detail.totals.balance_cents < 0
                  ? 'Refund to the customer'
                  : 'Customer owes'}
              </span>
              <span
                className={
                  detail.totals.balance_cents < 0
                    ? 'text-amber-600 tabular-nums dark:text-amber-400'
                    : 'text-sky-700 tabular-nums dark:text-sky-300'
                }
              >
                {money(Math.abs(detail.totals.balance_cents) / 100)}
              </span>
            </div>
          </div>
          <Button
            className="h-auto min-h-11 w-full gap-2 px-2 whitespace-normal"
            disabled={busy === 'close'}
            onClick={() =>
              void call(
                `/api/admin/ops/restoration/projects/${projectId}/close`,
                {
                  method: 'POST',
                  body: JSON.stringify({
                    closing_appointment_id: activeVisitId,
                  }),
                },
                'close',
              )
            }
          >
            {busy === 'close' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="h-4 w-4" />
            )}
            Close project and invoice
          </Button>
        </Card>
      ) : null}

      {!closed && isMitigation ? (
        <p className="text-muted-foreground px-1 text-center text-xs">
          Nothing is dry on day one — the project closes from a monitor visit.
        </p>
      ) : null}
    </div>
  )
}

/**
 * Editing a moisture point where it actually is, on the plan.
 *
 * The reading box is first and focused, because that is the thing being done
 * ninety percent of the time: walk to the wall, hold the meter, type the number.
 * Renaming the point or changing its material is right there for the times the
 * point was dropped before it was known what it was measuring.
 */
function MapPointEditor({
  point,
  isDraft,
  activeVisitId,
  visitLabel,
  onSave,
  onReading,
  onEditReading,
  onRemoveReading,
  onRemove,
  onClose,
}: {
  point: ReadingPoint
  isDraft: boolean
  activeVisitId: string | null
  visitLabel: string
  onSave: (patch: Record<string, unknown>) => void | Promise<unknown>
  onReading: (value: number) => void | Promise<unknown>
  onEditReading: (readingId: string, value: number) => void | Promise<unknown>
  onRemoveReading: (readingId: string) => void | Promise<unknown>
  onRemove: () => void | Promise<unknown>
  onClose: () => void
}) {
  const [value, setValue] = useState('')
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [expanded, setExpanded] = useState(false)

  const history = [...point.restoration_readings].sort(
    (a, b) => new Date(a.taken_at).getTime() - new Date(b.taken_at).getTime(),
  )
  // What was read on the visit being viewed, and nothing else. A visit with no
  // reading shows none — the history is below, dated, for context.
  const mine = readingForVisit(point.restoration_readings, activeVisitId)
  const standard = displayDryStandard(point)
  const band = moistureBandForPoint(value ? Number(value) : mine?.value, point)

  // Only a successful save closes the editor and leaves the tool ready for another tap.
  async function submit() {
    const numeric = Number(value)
    if (saving || !activeVisitId || !Number.isFinite(numeric) || value === '' || numeric < 0) return
    setSaving(true)
    setFailed(false)
    const saved = await (mine ? onEditReading(mine.id, numeric) : onReading(numeric))
    setSaving(false)
    if (!saved) {
      setFailed(true)
      return
    }
    setValue('')
    onClose()
  }

  return (
    <Card className={`bg-card border-sky-400/60 p-2.5 shadow-lg dark:border-sky-500/50 ${isDraft && !point.id ? planLayout.draft : ''}`}>
      <div className="flex items-center justify-between gap-1">
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <p className="text-sm font-medium">{point.label}</p>
          <p className="text-muted-foreground text-xs" data-reading-visit>{visitLabel}</p>
        </div>
        <button type="button" className="text-destructive grid size-10 shrink-0 place-items-center"
          aria-label={point.id ? `Remove point ${point.label}` : 'Discard point'}
          disabled={saving}
          onClick={() => {
            if (!point.id) return onClose()
            if (window.confirm(`Remove ${point.label} from the map? Saved readings stay in the report.`)) void onRemove()
          }}>
          <Trash2 className="size-4" />
        </button>
        {point.id && (
          <button type="button" className="grid size-10 shrink-0 place-items-center"
            aria-label="Close" disabled={saving} onClick={onClose}>
            <X className="size-4" />
          </button>
        )}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <Input
          autoFocus
          className="h-11 min-w-0 flex-1 text-right text-base"
          type="number"
          step="any"
          min={0}
          inputMode="decimal"
          placeholder={mine ? String(mine.value) : 'Reading'}
          aria-label={`Reading for ${point.label}`}
          disabled={saving || !activeVisitId}
          value={value}
          onChange={e => setValue(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') void submit() }}
        />
        <Button type="button" size="sm" className={`${ACTION_BUTTON} h-11`} onClick={submit}
          disabled={!activeVisitId || saving || !value || Number(value) < 0}>
          {saving ? 'Saving…' : mine ? 'Update' : 'Save'}
        </Button>
      </div>
      {failed && <p role="alert" className="text-destructive mt-1 text-xs">Reading not saved. Try again.</p>}
      <div className="text-muted-foreground mt-2 flex flex-wrap items-center gap-1.5 text-xs">
        <span className={`size-2.5 rounded-full ${BAND_PIN_CLASS[band]}`} />
        {standard == null ? 'No dry standard set' : (
          <span>{point.dry_standard == null && point.dry_standard_source == null ? 'Reference' : dryStandardLabel(point.dry_standard_source)} {standard}
            {band !== 'unknown' && ` · ${BAND_LABEL[band]}`}
          </span>
        )}
      </div>
      {!isDraft && (
        <button type="button" className="mt-1 min-h-9 text-xs text-sky-700 dark:text-sky-300"
          aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Hide details' : 'Dry standard, material & history'}
        </button>
      )}

      {/*
        Every reading is editable and removable. They are typed one-handed in a
        wet basement, and a 340 where 34 was meant rescales the drying chart,
        drags the trend, and goes into the report an adjuster reads. Until now
        the only remedy was deleting the point and losing its whole history.
      */}
      {expanded && history.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1">
          {history.map((reading) => (
            <span
              key={reading.id}
              className="border-border/60 flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs"
            >
              <input
                className="w-9 bg-transparent text-right tabular-nums outline-none"
                type="number"
                step="any"
                min={0}
                aria-label={`Reading taken ${new Date(reading.taken_at).toLocaleDateString()}`}
                title={new Date(reading.taken_at).toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                })}
                defaultValue={Number(reading.value)}
                onBlur={(e) => {
                  const value = Number(e.target.value)
                  if (e.target.value && value >= 0 && value !== Number(reading.value)) {
                    void onEditReading(reading.id, value)
                  }
                }}
              />
              <span className="text-muted-foreground">%</span>
              <button
                type="button"
                aria-label="Remove this reading"
                onClick={() => void onRemoveReading(reading.id)}
              >
                <X className="text-muted-foreground h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      {expanded && (
        <div className="mt-3 flex flex-col gap-2 border-t pt-3">
          <Input
            className="h-9"
            defaultValue={point.label}
            aria-label="Point name"
            onBlur={(e) => {
              const label = e.target.value.trim()
              if (label && label !== point.label) void onSave({ label })
            }}
          />
          <div className="grid grid-cols-2 gap-2 text-xs">
            <span>Material</span>
            <span>Measured benchmark</span>
            <select
              className="border-input bg-background h-10 min-w-0 rounded-md border px-1 text-base"
              aria-label="Material"
              value={point.material ?? ''}
              onChange={(e) =>
                void onSave({ material: e.target.value || null })
              }
            >
              {MATERIALS.map((material) => (
                <option key={material} value={material}>
                  {material}
                </option>
              ))}
            </select>
            <Input
              className="h-10 min-w-0"
              type="number"
              step="any"
              inputMode="decimal"
              key={`${point.id}-${point.dry_standard_source}`}
              min={0}
              placeholder={point.dry_standard_source === 'drywall_default'
                ? `Default ${DEFAULT_DRYWALL_TARGET}`
                : 'Measured value'}
              aria-label="Measured unaffected-material benchmark"
              defaultValue={point.dry_standard_source === 'drywall_default' ? '' : point.dry_standard ?? ''}
              onBlur={(e) => {
                const measured = revisedDryStandard(e.target.value, point.dry_standard, point.dry_standard_source)
                if (measured !== undefined) void onSave({ dry_standard: measured })
              }}
            />
          </div>
        </div>
      )}
    </Card>
  )
}
