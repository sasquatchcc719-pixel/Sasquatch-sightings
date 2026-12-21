import type { SupabaseClient } from '@supabase/supabase-js'
import { loadProfitAndLossCost } from '@/lib/quickbooks-profit-loss'
import { loadUtilizationSupplementRows } from '@/lib/ops/utilization-supplement'
import type { ReportCardInput } from '@/lib/reports/report-card'
import { listExpenseLines } from '@/lib/quickbooks-expenses'
import {
  loadPayrollFundingReconciliations,
  reconcilePayrollFunding,
  type PayrollFundingRecord,
} from './payroll-funding'
import {
  loadRecordedBusinessLabor,
  businessLaborSummary,
  type BusinessLaborSummary,
} from './business-labor'
import {
  excludeJobsCoveredByRevenueEntries,
  utilizationHoursFromAppointment,
} from '@/lib/ops/utilization-metrics'

const MOUNTAIN_TIME = 'America/Denver'
export const OWNER_FIELD_REPLACEMENT_RATE = 31
export const BUSINESS_COST_HISTORY_START = '2026-05-01'

export type CostWindow = { start: string; end: string }
export type BusinessCostPeriod = 'rolling_28_day' | 'weekly' | 'year_to_date'

export type BusinessCostSnapshot = Partial<BusinessLaborSummary> & {
  periodKind: BusinessCostPeriod
  windowStart: string
  windowEnd: string
  capturedAt: string
  revenue: number
  productiveHours: number
  quickbooksCost: number
  excludedBookkeepingAdjustments: number
  ownerFieldHours: number
  ownerReplacementCost: number
  revenuePerHour: number
  bookCostPerHour: number
  ownerAdjustedCostPerHour: number
  bookCostPct: number
  ownerAdjustedCostPct: number
  ownerAdjustedMarginPct: number
  expenseBreakdown: Record<string, number>
}

type RevenueHourRow = {
  date: string
  revenue: number
  hours: number
}

type OwnerHourRow = { date: string; hours: number }

const round2 = (value: number) =>
  Math.round((value + Number.EPSILON) * 100) / 100

export function addDays(dateKey: string, days: number): string {
  const date = new Date(`${dateKey}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function mountainDateKey(value: Date | string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: MOUNTAIN_TIME,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(value))
  const part = (name: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === name)?.value || ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

export function latestCompletedWednesday(now = new Date()): string {
  const yesterday = addDays(mountainDateKey(now), -1)
  const day = new Date(`${yesterday}T12:00:00Z`).getUTCDay()
  const daysSinceWednesday = (day - 3 + 7) % 7
  return addDays(yesterday, -daysSinceWednesday)
}

export function weeklyCostWindowsSince(
  earliestStart = BUSINESS_COST_HISTORY_START,
  now = new Date(),
): CostWindow[] {
  const windows: CostWindow[] = []
  for (let end = latestCompletedWednesday(now); ; end = addDays(end, -7)) {
    const start = addDays(end, -6)
    if (start < earliestStart) break
    windows.push({ start, end })
  }
  return windows.reverse()
}

export function yearToDateCostWindow(now = new Date()): CostWindow {
  const end = latestCompletedWednesday(now)
  return { start: `${end.slice(0, 4)}-01-01`, end }
}

export function calculateBusinessCostSnapshot(params: {
  periodKind: BusinessCostPeriod
  window: CostWindow
  revenue: number
  productiveHours: number
  quickbooksCost: number
  excludedBookkeepingAdjustments: number
  ownerFieldHours: number
  expenseBreakdown: Record<string, number>
  capturedAt?: string
}): BusinessCostSnapshot {
  const ownerReplacementCost =
    params.ownerFieldHours * OWNER_FIELD_REPLACEMENT_RATE
  const ownerAdjustedCost = params.quickbooksCost + ownerReplacementCost
  const revenuePerHour =
    params.productiveHours > 0 ? params.revenue / params.productiveHours : 0
  const bookCostPerHour =
    params.productiveHours > 0
      ? params.quickbooksCost / params.productiveHours
      : 0
  const ownerAdjustedCostPerHour =
    params.productiveHours > 0 ? ownerAdjustedCost / params.productiveHours : 0
  const bookCostPct =
    params.revenue > 0 ? (params.quickbooksCost / params.revenue) * 100 : 0
  const ownerAdjustedCostPct =
    params.revenue > 0 ? (ownerAdjustedCost / params.revenue) * 100 : 0

  return {
    periodKind: params.periodKind,
    windowStart: params.window.start,
    windowEnd: params.window.end,
    capturedAt: params.capturedAt || new Date().toISOString(),
    revenue: round2(params.revenue),
    productiveHours: round2(params.productiveHours),
    quickbooksCost: round2(params.quickbooksCost),
    excludedBookkeepingAdjustments: round2(
      params.excludedBookkeepingAdjustments,
    ),
    ownerFieldHours: round2(params.ownerFieldHours),
    ownerReplacementCost: round2(ownerReplacementCost),
    revenuePerHour: round2(revenuePerHour),
    bookCostPerHour: round2(bookCostPerHour),
    ownerAdjustedCostPerHour: round2(ownerAdjustedCostPerHour),
    bookCostPct: round2(bookCostPct),
    ownerAdjustedCostPct: round2(ownerAdjustedCostPct),
    ownerAdjustedMarginPct: round2(100 - ownerAdjustedCostPct),
    expenseBreakdown: params.expenseBreakdown,
  }
}

function inWindow(date: string, window: CostWindow): boolean {
  return date >= window.start && date <= window.end
}

async function loadRevenueHourRows(
  supabase: SupabaseClient,
  earliestStart: string,
): Promise<RevenueHourRow[]> {
  const [
    { data: jobs, error: jobsError },
    { data: entries, error: entriesError },
    { data: coverageEntries, error: coverageEntriesError },
  ] = await Promise.all([
    supabase
      .from('jobs')
      .select('invoice_amount, hours_worked, created_at, ops_invoice_id')
      .gte('created_at', `${earliestStart}T00:00:00Z`),
    supabase
      .from('revenue_entries')
      .select(
        'invoice_amount, hours_worked, entry_date, drive_minutes, ops_invoice_id',
      )
      .gte('entry_date', earliestStart),
    // Coverage cannot share the reporting cutoff. An older revenue entry can
    // cover a job post published later; limiting this lookup caused April work
    // batch-published in May to appear as zero-hour May revenue.
    supabase
      .from('revenue_entries')
      .select('ops_invoice_id')
      .not('ops_invoice_id', 'is', null),
  ])
  if (jobsError) throw jobsError
  if (entriesError) throw entriesError
  if (coverageEntriesError) throw coverageEntriesError

  const supplement = await loadUtilizationSupplementRows(supabase)
  return [
    ...excludeJobsCoveredByRevenueEntries(
      jobs || [],
      coverageEntries || [],
    ).map((row) => ({
      date: mountainDateKey(row.created_at),
      revenue: Number(row.invoice_amount || 0),
      hours: Number(row.hours_worked || 0),
    })),
    ...(entries || []).map((row) => ({
      date: String(row.entry_date).slice(0, 10),
      revenue: Number(row.invoice_amount || 0),
      hours:
        Number(row.hours_worked || 0) + Number(row.drive_minutes || 0) / 60,
    })),
    ...supplement
      .filter((row) => row.date.slice(0, 10) >= earliestStart)
      .map((row) => ({
        date: row.date.slice(0, 10),
        revenue: Number(row.invoice_amount || 0),
        hours: Number(row.hours_worked || 0),
      })),
  ]
}

async function loadOwnerHourRows(
  supabase: SupabaseClient,
  earliestStart: string,
): Promise<OwnerHourRow[]> {
  const { data: owner, error: ownerError } = await supabase
    .from('staff_users')
    .select('id')
    .eq('is_active', true)
    .eq('role', 'owner')
    .order('scheduling_priority', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (ownerError) throw ownerError
  if (!owner) return []

  const { data: appointments, error } = await supabase
    .from('ops_appointments')
    .select(
      'appointment_date, start_time, end_time, on_my_way_at, completed_at',
    )
    .eq('assigned_staff_user_id', owner.id)
    .eq('status', 'completed')
    .gte('appointment_date', earliestStart)
  if (error) throw error

  return (appointments || []).map((appointment) => ({
    date: String(appointment.appointment_date).slice(0, 10),
    hours: utilizationHoursFromAppointment(appointment),
  }))
}

function toRow(snapshot: BusinessCostSnapshot) {
  return {
    period_kind: snapshot.periodKind,
    window_start: snapshot.windowStart,
    window_end: snapshot.windowEnd,
    captured_at: snapshot.capturedAt,
    revenue: snapshot.revenue,
    productive_hours: snapshot.productiveHours,
    quickbooks_cost: snapshot.quickbooksCost,
    excluded_bookkeeping_adjustments: snapshot.excludedBookkeepingAdjustments,
    owner_field_hours: snapshot.ownerFieldHours,
    owner_replacement_cost: snapshot.ownerReplacementCost,
    revenue_per_hour: snapshot.revenuePerHour,
    book_cost_per_hour: snapshot.bookCostPerHour,
    owner_adjusted_cost_per_hour: snapshot.ownerAdjustedCostPerHour,
    book_cost_pct: snapshot.bookCostPct,
    owner_adjusted_cost_pct: snapshot.ownerAdjustedCostPct,
    owner_adjusted_margin_pct: snapshot.ownerAdjustedMarginPct,
    expense_breakdown: snapshot.expenseBreakdown,
  }
}

export function coerceBusinessCostSnapshot(
  row: Record<string, unknown>,
): BusinessCostSnapshot {
  return {
    periodKind:
      (row.period_kind as BusinessCostPeriod | undefined) || 'rolling_28_day',
    windowStart: String(row.window_start),
    windowEnd: String(row.window_end),
    capturedAt: String(row.captured_at),
    revenue: Number(row.revenue || 0),
    productiveHours: Number(row.productive_hours || 0),
    quickbooksCost: Number(row.quickbooks_cost || 0),
    excludedBookkeepingAdjustments: Number(
      row.excluded_bookkeeping_adjustments || 0,
    ),
    ownerFieldHours: Number(row.owner_field_hours || 0),
    ownerReplacementCost: Number(row.owner_replacement_cost || 0),
    revenuePerHour: Number(row.revenue_per_hour || 0),
    bookCostPerHour: Number(row.book_cost_per_hour || 0),
    ownerAdjustedCostPerHour: Number(row.owner_adjusted_cost_per_hour || 0),
    bookCostPct: Number(row.book_cost_pct || 0),
    ownerAdjustedCostPct: Number(row.owner_adjusted_cost_pct || 0),
    ownerAdjustedMarginPct: Number(row.owner_adjusted_margin_pct || 0),
    expenseBreakdown:
      row.expense_breakdown && typeof row.expense_breakdown === 'object'
        ? Object.fromEntries(
            Object.entries(row.expense_breakdown).map(([key, value]) => [
              key,
              Number(value || 0),
            ]),
          )
        : {},
  }
}

export async function refreshBusinessCostSnapshots(
  supabase: SupabaseClient,
  windows: CostWindow[],
  periodKind: BusinessCostPeriod,
): Promise<BusinessCostSnapshot[]> {
  if (windows.length === 0) return []
  const earliestStart = windows.reduce(
    (min, window) => (window.start < min ? window.start : min),
    windows[0].start,
  )
  const [revenueRows, ownerRows] = await Promise.all([
    loadRevenueHourRows(supabase, earliestStart),
    loadOwnerHourRows(supabase, earliestStart),
  ])
  const snapshots: BusinessCostSnapshot[] = []

  for (const window of windows) {
    const operational = revenueRows
      .filter((row) => inWindow(row.date, window))
      .reduce(
        (sum, row) => ({
          revenue: sum.revenue + row.revenue,
          hours: sum.hours + row.hours,
        }),
        { revenue: 0, hours: 0 },
      )
    if (operational.hours <= 0) continue

    const ownerFieldHours = ownerRows
      .filter((row) => inWindow(row.date, window))
      .reduce((sum, row) => sum + row.hours, 0)
    const quickbooks = await loadProfitAndLossCost({
      startDate: window.start,
      endDate: window.end,
    })
    snapshots.push(
      calculateBusinessCostSnapshot({
        periodKind,
        window,
        revenue: operational.revenue,
        productiveHours: operational.hours,
        quickbooksCost: quickbooks.operatingCost,
        excludedBookkeepingAdjustments: quickbooks.reconciliationDiscrepancies,
        ownerFieldHours,
        expenseBreakdown: quickbooks.expenseBreakdown,
      }),
    )
  }

  if (snapshots.length > 0) {
    const { error } = await supabase
      .from('business_cost_snapshots')
      .upsert(snapshots.map(toRow), {
        onConflict: 'period_kind,window_start,window_end',
      })
    if (error) throw error
  }
  return snapshots
}

/** A provider allocation cannot replace wages after its clock/bonus source changed. */
export async function validatePayrollFundingCoverage(
  supabase: SupabaseClient,
  records: PayrollFundingRecord[],
): Promise<Map<string, string>> {
  const issues = new Map<string, string>()
  const ranges = new Map<string, { start: string; end: string }>()
  for (const row of records) {
    if (
      Number(row.replaced_wages) <= 0 &&
      row.evidence.local_recorded_earned == null
    )
      continue
    const key = `${row.qb_entity}:${row.qb_transaction_id}`
    const staff = row.evidence.staff_user_id
    if (
      typeof staff !== 'string' ||
      !row.period_start ||
      !row.period_end ||
      typeof row.evidence.local_recorded_earned !== 'number' ||
      !Array.isArray(row.evidence.clock_entry_ids) ||
      !row.evidence.clock_entry_ids.every((id) => typeof id === 'string')
    ) {
      issues.set(
        key,
        `${key}: payroll replacement lacks employee/work-period clock evidence.`,
      )
      continue
    }
    const range = ranges.get(staff)
    ranges.set(staff, {
      start:
        range && range.start < row.period_start
          ? range.start
          : row.period_start,
      end: range && range.end > row.period_end ? range.end : row.period_end,
    })
  }
  const laborByStaff = new Map(
    await Promise.all(
      [...ranges].map(
        async ([staff, range]) =>
          [
            staff,
            await loadRecordedBusinessLabor(
              supabase,
              range.start,
              range.end,
              staff,
            ),
          ] as const,
      ),
    ),
  )
  for (const row of records) {
    const key = `${row.qb_entity}:${row.qb_transaction_id}`
    if (
      issues.has(key) ||
      (Number(row.replaced_wages) <= 0 &&
        row.evidence.local_recorded_earned == null)
    )
      continue
    const labor = (
      laborByStaff.get(row.evidence.staff_user_id as string) || []
    ).filter(
      (day) => day.date >= row.period_start! && day.date <= row.period_end!,
    )
    const amount = round2(
      labor.reduce((sum, day) => sum + day.grossWages + day.extraPay, 0),
    )
    const currentIds = labor.flatMap((day) => day.clockEntryIds || []).sort()
    const expectedIds = [...(row.evidence.clock_entry_ids as string[])].sort()
    if (
      amount !== row.evidence.local_recorded_earned ||
      JSON.stringify(currentIds) !== JSON.stringify(expectedIds) ||
      labor.some((day) => day.issues.length)
    ) {
      issues.set(
        key,
        `${key}: covered timesheets or earned extras changed; review payroll replacement before using cost/hour or margin.`,
      )
    }
  }
  // A net check and its withholding funding share one earned-wage cap. Each
  // transaction balancing independently does not prove the run balances.
  const runs = new Map<string, PayrollFundingRecord[]>()
  for (const row of records) {
    const staff = row.evidence.staff_user_id
    if (typeof staff !== 'string' || row.evidence.local_recorded_earned == null)
      continue
    const key = `${staff}:${row.check_date}`
    runs.set(key, [...(runs.get(key) || []), row])
  }
  for (const run of runs.values()) {
    const first = run[0]
    const inconsistent = run.some(
      (row) =>
        row.period_start !== first.period_start ||
        row.period_end !== first.period_end ||
        row.evidence.local_recorded_earned !==
          first.evidence.local_recorded_earned,
    )
    const replacedCents = run.reduce(
      (sum, row) => sum + Math.round(Number(row.replaced_wages) * 100),
      0,
    )
    const providerGross = run
      .filter((row) => row.evidence.provider_gross != null)
      .map((row) => Number(row.evidence.provider_gross))
    const exceedsCap =
      !Number.isFinite(replacedCents) ||
      replacedCents >
        Math.round(Number(first.evidence.local_recorded_earned) * 100) ||
      providerGross.some(
        (gross) =>
          !Number.isFinite(gross) ||
          gross < 0 ||
          replacedCents > Math.round(gross * 100),
      )
    if (
      inconsistent ||
      providerGross.some((gross) => gross !== providerGross[0]) ||
      exceedsCap
    ) {
      for (const row of run) {
        const key = `${row.qb_entity}:${row.qb_transaction_id}`
        issues.set(
          key,
          `${key}: payroll run has inconsistent coverage or replaces more than its verified earned/provider wages. Review all funding transactions together.`,
        )
      }
    }
  }
  return issues
}

export async function loadBusinessCostSnapshots(
  supabase: SupabaseClient,
  periodKind: BusinessCostPeriod,
  limit = 52,
): Promise<BusinessCostSnapshot[]> {
  let query = supabase
    .from('business_cost_snapshots')
    .select('*')
    .eq('period_kind', periodKind)
  if (periodKind === 'weekly') {
    query = query.gte('window_start', BUSINESS_COST_HISTORY_START)
  }
  const { data, error } = await query
    .order('window_end', { ascending: false })
    .limit(limit)
  if (error) throw error
  const snapshots = (data || [])
    .map((row) => coerceBusinessCostSnapshot(row))
    .reverse()
  if (!snapshots.length) return snapshots
  const start = snapshots.reduce(
    (min, s) => (s.windowStart < min ? s.windowStart : min),
    snapshots[0].windowStart,
  )
  const end = snapshots.at(-1)!.windowEnd
  const [labor, expenses, fundingRecords] = await Promise.all([
    loadRecordedBusinessLabor(supabase, start, end),
    listExpenseLines({ since: start }),
    loadPayrollFundingReconciliations(supabase, start, end),
  ])
  const coverageIssues = await validatePayrollFundingCoverage(
    supabase,
    fundingRecords,
  )
  const verifiedFundingRecords = fundingRecords.filter(
    (record) =>
      !coverageIssues.has(`${record.qb_entity}:${record.qb_transaction_id}`),
  )
  const firstRecordedDay = labor.find((row) => row.entries > 0)?.date
  const enriched: BusinessCostSnapshot[] = []
  for (const snapshot of snapshots) {
    const window = { start: snapshot.windowStart, end: snapshot.windowEnd }
    const funding = reconcilePayrollFunding(
      expenses,
      verifiedFundingRecords,
      window,
    )
    const matched = new Set(funding.matchedTransactionKeys)
    const payrollLines = expenses.filter(
      (line) =>
        line.date >= window.start &&
        line.date <= window.end &&
        /^Payroll expenses(?::|$)/i.test(line.account),
    )
    const unverified = payrollLines.filter(
      (line) =>
        line.amount > 0 &&
        !matched.has(`${line.entity}:${line.txnId}`) &&
        /(^Payroll expenses$|(?:^|:)(?:Wages|Salaries|Salaries & wages)(?::|$))/i.test(
          line.account,
        ) &&
        firstRecordedDay &&
        line.date >= firstRecordedDay,
    )
    const pending = fundingRecords.filter(
      (record) =>
        record.txn_date >= window.start &&
        record.txn_date <= window.end &&
        record.evidence.replacement_pending === true &&
        firstRecordedDay &&
        record.txn_date >= firstRecordedDay,
    )
    const unverifiedCash = round2(
      unverified.reduce((sum, line) => sum + Math.abs(line.amount), 0) +
        pending.reduce((sum, record) => sum + Number(record.expected_total), 0),
    )
    const invalidCoverage = fundingRecords.filter(
      (record) =>
        record.txn_date >= window.start &&
        record.txn_date <= window.end &&
        coverageIssues.has(`${record.qb_entity}:${record.qb_transaction_id}`),
    )
    const invalidCoverageCash = invalidCoverage.reduce(
      (sum, record) => sum + Number(record.expected_total),
      0,
    )
    const payrollIssues = invalidCoverage.map(
      (record) =>
        coverageIssues.get(`${record.qb_entity}:${record.qb_transaction_id}`)!,
    )
    // The chart uses saved cash P&Ls. Do not join newly reclassified funding to
    // an obsolete payroll total, or present a margin from mixed source versions.
    const savedPayroll = Object.entries(snapshot.expenseBreakdown)
      .filter(([label]) => /^Payroll expenses(?: \/ |$)/i.test(label))
      .reduce((sum, [, amount]) => sum + amount, 0)
    const livePayroll = payrollLines.reduce((sum, line) => sum + line.amount, 0)
    const stalePayroll = Math.abs(round2(savedPayroll - livePayroll)) > 0.01
    if (stalePayroll) {
      payrollIssues.push(
        'QuickBooks payroll changed after this saved reading. Refresh its cash P&L before using cost/hour or margin.',
      )
    }
    enriched.push({
      ...snapshot,
      ...businessLaborSummary(
        {
          ...snapshot,
          payrollFunding: funding,
          payrollIssues,
          unreconciledPayrollCash: Math.max(
            unverifiedCash,
            invalidCoverageCash,
            stalePayroll
              ? Math.max(Math.abs(savedPayroll), Math.abs(livePayroll), 0.01)
              : 0,
          ),
        },
        labor,
      ),
    })
  }
  return enriched
}

function signed(value: number, suffix = ''): string {
  const sign = value > 0 ? '+' : ''
  return `${sign}${value.toFixed(1)}${suffix}`
}

function signedMoney(value: number): string {
  const sign = value > 0 ? '+' : value < 0 ? '-' : ''
  return `${sign}$${Math.abs(value).toFixed(2)}`
}

function reportingCostPerHour(snapshot: BusinessCostSnapshot) {
  return snapshot.trackedCostPerHour ?? snapshot.bookCostPerHour
}
function reportingCostPct(snapshot: BusinessCostSnapshot) {
  return snapshot.trackedCostPct ?? snapshot.bookCostPct
}

export function buildBusinessCostDigest(
  weeklySnapshots: BusinessCostSnapshot[],
  yearToDate: BusinessCostSnapshot | null,
): string {
  const latest = weeklySnapshots[weeklySnapshots.length - 1]
  if (!latest) return 'Business Cost Report — no productive hours available.'
  const previous = weeklySnapshots[weeklySnapshots.length - 2]
  const includesPayroll = latest.trackedCostPerHour !== undefined
  const costLabel = includesPayroll
    ? 'Tracked cost/hour'
    : 'QuickBooks cost/hour'
  const payrollPending = !!latest.unreconciledPayroll
  const costDelta =
    previous && !payrollPending && !previous.unreconciledPayroll
      ? reportingCostPerHour(latest) - reportingCostPerHour(previous)
      : null
  const marginDelta = previous
    ? reportingCostPct(previous) - reportingCostPct(latest)
    : null
  const latestMarginPct = 100 - reportingCostPct(latest)

  return [
    'Weekly Business Cost Report',
    `${latest.windowStart} through ${latest.windowEnd} (Thu–Wed)`,
    '',
    `Work completed: $${latest.revenue.toFixed(2)} revenue across ${latest.productiveHours.toFixed(1)} productive hours`,
    '',
    `Revenue/hour: $${latest.revenuePerHour.toFixed(2)}`,
    ...(payrollPending
      ? [`${costLabel} and margin: withheld pending payroll reconciliation.`]
      : [
          `${costLabel}: $${reportingCostPerHour(latest).toFixed(2)}`,
          `Cost share: ${reportingCostPct(latest).toFixed(1)}%`,
          `${includesPayroll ? 'After tracked costs' : 'Margin after QuickBooks costs'}: ${latestMarginPct.toFixed(1)}%`,
        ]),
    ...(includesPayroll
      ? [
          `Recorded wages + extras: $${(latest.recordedLabor || 0).toFixed(2)} across ${(latest.recordedPaidHours || 0).toFixed(1)} paid clock hours`,
        ]
      : []),
    ...(latest.laborIssues?.length
      ? ['PROVISIONAL — PAYROLL NEEDS REVIEW', ...latest.laborIssues]
      : []),
    ...(costDelta === null
      ? []
      : [
          '',
          `Versus prior week: cost/hour ${signedMoney(costDelta)}, margin ${signed(marginDelta || 0, ' pts')}`,
        ]),
    ...(yearToDate
      ? [
          '',
          `${yearToDate.windowEnd.slice(0, 4)} YEAR-TO-DATE AVERAGE`,
          `Revenue/hour: $${yearToDate.revenuePerHour.toFixed(2)}`,
          ...(yearToDate.unreconciledPayroll
            ? [
                `${costLabel} and margin: withheld pending payroll reconciliation.`,
              ]
            : [
                `${costLabel}: $${reportingCostPerHour(yearToDate).toFixed(2)}`,
                `Cost share: ${reportingCostPct(yearToDate).toFixed(1)}%`,
                `${includesPayroll ? 'After tracked costs' : 'Margin after QuickBooks costs'}: ${(100 - reportingCostPct(yearToDate)).toFixed(1)}%`,
              ]),
        ]
      : []),
    '',
    includesPayroll
      ? 'Tracked costs include recorded earned wages, earned bonuses, and approved premiums plus QuickBooks non-wage expenses. Booked wage payments are replaced, not added twice; wages before timeclock coverage stay booked. Other costs follow cash dates. This is not complete net profit. No owner-labor estimate or untracked time is added.'
      : 'Costs are actual cash-basis QuickBooks P&L expenses with reconciliation discrepancies removed. No owner-labor estimate, depreciation estimate, processor fees, loan principal, owner draws, income-tax payments, or untracked office time are included.',
  ].join('\n')
}

function shortDate(dateKey: string): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${dateKey}T12:00:00Z`))
}

export function buildBusinessCostReportCard(
  weeklySnapshots: BusinessCostSnapshot[],
  yearToDate: BusinessCostSnapshot | null,
): { card: ReportCardInput; caption: string; runKey: string } | null {
  const latest = weeklySnapshots[weeklySnapshots.length - 1]
  if (!latest) return null

  const includesPayroll = latest.trackedCostPerHour !== undefined
  const needsReview = !!latest.laborIssues?.length
  const payrollPending = !!latest.unreconciledPayroll
  const gap = latest.revenuePerHour - reportingCostPerHour(latest)
  const profitable = gap >= 0
  const latestMarginPct = 100 - reportingCostPct(latest)
  const year = latest.windowEnd.slice(0, 4)
  const card: ReportCardInput = {
    eyebrow: 'Weekly Business Economics',
    title: 'Income vs. cost',
    subtitle: `${shortDate(latest.windowStart)}–${shortDate(latest.windowEnd)} · Thursday–Wednesday`,
    verdict: {
      text: needsReview
        ? 'Provisional — recorded payroll needs review.'
        : profitable
          ? `Income stayed $${gap.toFixed(0)}/hour above ${includesPayroll ? 'tracked' : 'QuickBooks'} cost.`
          : `${includesPayroll ? 'Tracked' : 'QuickBooks'} cost exceeded income by $${Math.abs(gap).toFixed(0)}/hour.`,
      tone: needsReview ? 'warn' : profitable ? 'good' : 'bad',
    },
    metrics: [
      {
        label: 'Income / hour',
        value: `$${latest.revenuePerHour.toFixed(0)}`,
        note: `$${latest.revenue.toFixed(0)} total revenue`,
        tone: 'good',
      },
      {
        label: 'Cost / hour',
        value: payrollPending
          ? 'Payroll review'
          : `$${reportingCostPerHour(latest).toFixed(0)}`,
        note: includesPayroll
          ? 'Recorded payroll + QB non-wage costs'
          : 'Actual QuickBooks expenses',
        tone: profitable ? 'warn' : 'bad',
      },
      {
        label: includesPayroll ? 'After tracked costs' : 'Margin after costs',
        value: payrollPending ? 'Pending' : `${latestMarginPct.toFixed(1)}%`,
        note: needsReview
          ? 'Payroll review required'
          : `${reportingCostPct(latest).toFixed(1)}% cost share`,
        tone: profitable ? 'good' : 'bad',
      },
      {
        label: `${year} YTD average`,
        value:
          yearToDate && !yearToDate.unreconciledPayroll
            ? `$${yearToDate.revenuePerHour.toFixed(0)}/$${reportingCostPerHour(yearToDate).toFixed(0)}`
            : 'Pending',
        note: yearToDate ? 'income / cost per hour' : 'No YTD snapshot',
        tone: 'neutral',
      },
    ],
    incomeCostSeries: weeklySnapshots.some(
      (snapshot) => snapshot.unreconciledPayroll,
    )
      ? undefined
      : {
          label: 'Weekly dollars per productive hour',
          points: weeklySnapshots.map((snapshot) => ({
            label: shortDate(snapshot.windowEnd),
            income: snapshot.revenuePerHour,
            cost: reportingCostPerHour(snapshot),
          })),
        },
    footer: payrollPending
      ? 'Payroll funding awaits its wage, tax and fee split; cost and margin are withheld. Revenue and recorded hours remain available.'
      : includesPayroll
        ? 'Recorded earned payroll + QB non-wage expenses; wage payments counted once. Not net profit. No owner-labor estimate is added.'
        : 'Costs are actual cash-basis QuickBooks expenses. No owner-labor estimate is added.',
  }

  return {
    card,
    caption: needsReview
      ? `${year} business costs — provisional; payroll needs review`
      : `${year} income vs. ${includesPayroll ? 'tracked' : 'QuickBooks'} cost per productive hour · Latest margin ${latestMarginPct.toFixed(1)}%`,
    runKey: latest.windowEnd,
  }
}
