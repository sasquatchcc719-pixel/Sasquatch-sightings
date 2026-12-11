import type { SupabaseClient } from '@supabase/supabase-js'
import { loadAddOnBonuses } from '@/lib/ops/add-on-bonuses'
import { DAVID_PAYROLL_STAFF_ID } from '@/lib/ops/payroll-gratuities'
import { getSundayWorkweek, mountainDateKey } from '@/lib/ops/timesheet-pay'
import {
  effectiveInvoiceAmount,
  utilizationHoursFromAppointment,
} from '@/lib/ops/utilization-metrics'

/**
 * Per-tech profitability: what a tech generates (completed-job revenue and
 * on-the-job hours) against what they cost (timesheet paid hours and labor
 * cost). Gross payroll stays available for reference; configured fully loaded
 * estimates model employer payroll burden such as taxes and insurance.
 */

export type TechMonthRow = {
  month: string // YYYY-MM
  jobs: number
  revenue: number
  jobHours: number
  paidHours: number
  /** Payroll recorded on the timesheet, before employer burden. */
  grossWages: number
  /** Saved after-hours premiums and earned add-on bonuses. */
  supplementalPay: number
  laborCostIsEstimate: boolean
  /** Loaded estimate or recorded gross pay, plus saved premiums and earned bonuses. */
  laborCost: number
  /** laborCost / paidHours (falls back to jobHours when no timesheets) */
  laborCostPerPaidHour: number
  /** revenue / paidHours (falls back to jobHours when no timesheets) */
  revenuePerPaidHour: number
  /** laborCost / revenue, as percent 0–100 */
  laborPercent: number
  /** jobHours / paidHours, as percent 0–100 */
  billableEfficiency: number
  /** revenue - laborCost */
  profitAfterLaborCost: number
}

export type TechDayRow = Omit<TechMonthRow, 'month'> & {
  date: string // YYYY-MM-DD
  /** (revenue - laborCost) / paidHours (falls back to jobHours) */
  profitPerHour: number
  isLive: boolean
}

export type TechPerformance = {
  staffUserId: string
  displayName: string
  laborIssues: { date: string; message: string }[]
  days: TechDayRow[]
  months: TechMonthRow[]
  totals: Omit<TechMonthRow, 'month'>
}

type ApptInput = {
  appointment_date: string
  revenue: number
  hours: number
}

type TimesheetInput = {
  work_date: string
  payable_minutes: number
  gross_pay: number
  isLive?: boolean
}

type SupplementalPayInput = {
  work_date: string
  pay: number
}

type StoredTimesheetInput = TimesheetInput & {
  started_at?: string | null
  ended_at?: string | null
  break_minutes?: number | null
  hourly_rate?: number | null
  clock_state?: string | null
  break_started_at?: string | null
}

const round1 = (n: number) => Math.round(n * 10) / 10
const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * Configured field-labor estimate, including employer taxes, insurance, and
 * similar employment costs. Keeping this separate from timesheet gross pay
 * lets historical reports be recalculated without rewriting payroll records.
 */
const FULLY_LOADED_HOURLY_COST_BY_STAFF_ID: Record<string, number> = {
  [DAVID_PAYROLL_STAFF_ID]: 31,
}

export function buildTechLaborIssues(
  timesheets: StoredTimesheetInput[],
  now: Date,
): TechPerformance['laborIssues'] {
  const today = mountainDateKey(now)
  return timesheets.flatMap((timesheet) => {
    const date = timesheet.work_date.slice(0, 10)
    if (
      ['active', 'on_break'].includes(timesheet.clock_state || '') &&
      date < today
    ) {
      return [
        {
          date,
          message:
            'An earlier shift is still open. Review the missing clock-out; labor totals are provisional.',
        },
      ]
    }
    const elapsedHours =
      timesheet.started_at && timesheet.ended_at
        ? (new Date(timesheet.ended_at).getTime() -
            new Date(timesheet.started_at).getTime()) /
          3_600_000
        : 0
    if (
      timesheet.clock_state === 'complete' &&
      (timesheet.payable_minutes > 16 * 60 || elapsedHours > 16)
    ) {
      return [
        {
          date,
          message:
            'Recorded shift exceeds 16 hours. Review the clock-out time; totals include the recorded hours.',
        },
      ]
    }
    return []
  })
}

export function buildOwnerTimesheets(
  appointments: ApptInput[],
  hourlyRate: number,
): TimesheetInput[] {
  return appointments
    .filter((appointment) => appointment.hours > 0)
    .map((appointment) => ({
      work_date: appointment.appointment_date.slice(0, 10),
      payable_minutes: appointment.hours * 60,
      gross_pay: round2(appointment.hours * hourlyRate),
    }))
}

export function timesheetInputAt(
  timesheet: StoredTimesheetInput,
  now: Date,
): TimesheetInput {
  const isLive = ['active', 'on_break'].includes(timesheet.clock_state || '')
  if (!isLive || !timesheet.started_at) {
    return {
      work_date: timesheet.work_date,
      payable_minutes: Number(timesheet.payable_minutes || 0),
      gross_pay: Number(timesheet.gross_pay || 0),
    }
  }

  const elapsedMinutes = Math.max(
    0,
    Math.round(
      (now.getTime() - new Date(timesheet.started_at).getTime()) / 60_000,
    ),
  )
  const activeBreakMinutes =
    timesheet.clock_state === 'on_break' && timesheet.break_started_at
      ? Math.max(
          0,
          Math.round(
            (now.getTime() - new Date(timesheet.break_started_at).getTime()) /
              60_000,
          ),
        )
      : 0
  const payableMinutes = Math.max(
    0,
    elapsedMinutes - Number(timesheet.break_minutes || 0) - activeBreakMinutes,
  )

  return {
    work_date: timesheet.work_date,
    payable_minutes: payableMinutes,
    gross_pay: round2(
      (payableMinutes / 60) * Number(timesheet.hourly_rate || 0),
    ),
    isLive: true,
  }
}

// Apply the labor estimate to each shift so higher recorded pay is retained.
function shiftLaborCost(shift: TimesheetInput, loadedRate?: number) {
  const gross = shift.gross_pay || 0
  return round2(
    loadedRate == null
      ? gross
      : Math.max(gross, ((shift.payable_minutes || 0) / 60) * loadedRate),
  )
}

function summarize(
  jobs: number,
  revenue: number,
  jobHours: number,
  paidHours: number,
  grossWages: number,
  baseLaborCost: number,
  laborCostIsEstimate: boolean,
  supplementalPay = 0,
): Omit<TechMonthRow, 'month'> {
  const hourBase = paidHours > 0 ? paidHours : jobHours
  const laborCost = baseLaborCost + supplementalPay
  return {
    jobs,
    revenue: round2(revenue),
    jobHours: round1(jobHours),
    paidHours: round1(paidHours),
    grossWages: round2(grossWages),
    supplementalPay: round2(supplementalPay),
    laborCostIsEstimate,
    laborCost: round2(laborCost),
    laborCostPerPaidHour: hourBase > 0 ? round2(laborCost / hourBase) : 0,
    revenuePerPaidHour: hourBase > 0 ? round2(revenue / hourBase) : 0,
    laborPercent: revenue > 0 ? round1((laborCost / revenue) * 100) : 0,
    billableEfficiency:
      paidHours > 0 ? round1((jobHours / paidHours) * 100) : 0,
    profitAfterLaborCost: round2(revenue - laborCost),
  }
}

export function buildTechDayRows(
  appointments: ApptInput[],
  timesheets: TimesheetInput[],
  fullyLoadedHourlyCost?: number,
  supplementalPay: SupplementalPayInput[] = [],
): TechDayRow[] {
  type Acc = {
    jobs: number
    revenue: number
    jobHours: number
    paidHours: number
    grossWages: number
    baseLaborCost: number
    supplementalPay: number
    isLive: boolean
  }
  const byDay = new Map<string, Acc>()
  const acc = (date: string): Acc => {
    let a = byDay.get(date)
    if (!a) {
      a = {
        jobs: 0,
        revenue: 0,
        jobHours: 0,
        paidHours: 0,
        grossWages: 0,
        baseLaborCost: 0,
        supplementalPay: 0,
        isLive: false,
      }
      byDay.set(date, a)
    }
    return a
  }

  for (const appt of appointments) {
    const a = acc(appt.appointment_date.slice(0, 10))
    a.jobs++
    a.revenue += appt.revenue
    a.jobHours += appt.hours
  }
  for (const ts of timesheets) {
    const a = acc(ts.work_date.slice(0, 10))
    a.paidHours += (ts.payable_minutes || 0) / 60
    a.grossWages += ts.gross_pay || 0
    a.baseLaborCost += shiftLaborCost(ts, fullyLoadedHourlyCost)
    a.isLive ||= !!ts.isLive
  }
  for (const payment of supplementalPay) {
    acc(payment.work_date.slice(0, 10)).supplementalPay += payment.pay
  }

  return [...byDay.entries()]
    .sort((x, y) => (x[0] < y[0] ? -1 : 1))
    .map(([date, a]) => {
      const summary = summarize(
        a.jobs,
        a.revenue,
        a.jobHours,
        a.paidHours,
        a.grossWages,
        a.baseLaborCost,
        fullyLoadedHourlyCost != null && a.paidHours > 0,
        a.supplementalPay,
      )
      const hourBase = a.paidHours > 0 ? a.paidHours : a.jobHours
      return {
        date,
        ...summary,
        profitPerHour:
          hourBase > 0
            ? round2((summary.revenue - summary.laborCost) / hourBase)
            : 0,
        isLive: a.isLive,
      }
    })
}

export function buildTechMonthRows(
  appointments: ApptInput[],
  timesheets: TimesheetInput[],
  fullyLoadedHourlyCost?: number,
  supplementalPay: SupplementalPayInput[] = [],
): { months: TechMonthRow[]; totals: Omit<TechMonthRow, 'month'> } {
  type Acc = {
    jobs: number
    revenue: number
    jobHours: number
    paidHours: number
    grossWages: number
    baseLaborCost: number
    supplementalPay: number
  }
  const byMonth = new Map<string, Acc>()
  const acc = (month: string): Acc => {
    let a = byMonth.get(month)
    if (!a) {
      a = {
        jobs: 0,
        revenue: 0,
        jobHours: 0,
        paidHours: 0,
        grossWages: 0,
        baseLaborCost: 0,
        supplementalPay: 0,
      }
      byMonth.set(month, a)
    }
    return a
  }

  for (const appt of appointments) {
    const a = acc(appt.appointment_date.slice(0, 7))
    a.jobs++
    a.revenue += appt.revenue
    a.jobHours += appt.hours
  }
  for (const ts of timesheets) {
    const a = acc(ts.work_date.slice(0, 7))
    a.paidHours += (ts.payable_minutes || 0) / 60
    a.grossWages += ts.gross_pay || 0
    a.baseLaborCost += shiftLaborCost(ts, fullyLoadedHourlyCost)
  }
  for (const payment of supplementalPay) {
    acc(payment.work_date.slice(0, 7)).supplementalPay += payment.pay
  }

  const months = [...byMonth.entries()]
    .sort((x, y) => (x[0] < y[0] ? -1 : 1))
    .map(([month, a]) => ({
      month,
      ...summarize(
        a.jobs,
        a.revenue,
        a.jobHours,
        a.paidHours,
        a.grossWages,
        a.baseLaborCost,
        fullyLoadedHourlyCost != null && a.paidHours > 0,
        a.supplementalPay,
      ),
    }))

  const t = [...byMonth.values()].reduce(
    (s, a) => ({
      jobs: s.jobs + a.jobs,
      revenue: s.revenue + a.revenue,
      jobHours: s.jobHours + a.jobHours,
      paidHours: s.paidHours + a.paidHours,
      grossWages: s.grossWages + a.grossWages,
      baseLaborCost: s.baseLaborCost + a.baseLaborCost,
      supplementalPay: s.supplementalPay + a.supplementalPay,
    }),
    {
      jobs: 0,
      revenue: 0,
      jobHours: 0,
      paidHours: 0,
      grossWages: 0,
      baseLaborCost: 0,
      supplementalPay: 0,
    },
  )

  return {
    months,
    totals: summarize(
      t.jobs,
      t.revenue,
      t.jobHours,
      t.paidHours,
      t.grossWages,
      t.baseLaborCost,
      fullyLoadedHourlyCost != null && t.paidHours > 0,
      t.supplementalPay,
    ),
  }
}

type PerformanceStaff = {
  id: string
  display_name: string
}

async function loadStaffActivity(
  supabase: SupabaseClient,
  staff: PerformanceStaff,
  since: string | null,
) {
  let apptQuery = supabase
    .from('ops_appointments')
    .select(
      `
        appointment_date,
        start_time,
        end_time,
        quoted_total,
        on_my_way_at,
        completed_at,
        kind,
        visit_type,
        ops_invoices (
          total,
          ops_invoice_line_items ( line_total )
        )
      `,
    )
    .eq('assigned_staff_user_id', staff.id)
    .eq('status', 'completed')
  if (since) apptQuery = apptQuery.gte('appointment_date', since)

  let tsQuery = supabase
    .from('ops_timesheet_entries')
    .select(
      'work_date, payable_minutes, gross_pay, started_at, ended_at, break_minutes, hourly_rate, clock_state, break_started_at',
    )
    .eq('staff_user_id', staff.id)
  if (since) tsQuery = tsQuery.gte('work_date', since)

  const [appointmentResult, timesheetResult] = await Promise.all([
    apptQuery,
    tsQuery,
  ])
  if (appointmentResult.error) throw appointmentResult.error
  if (timesheetResult.error) throw timesheetResult.error
  const appts = appointmentResult.data
  const timesheets = timesheetResult.data

  const apptInputs: ApptInput[] = (appts || [])
    .filter((a) => a.appointment_date)
    .map((a) => {
      const inv = Array.isArray(a.ops_invoices)
        ? a.ops_invoices[0]
        : a.ops_invoices
      const lineItems = Array.isArray(inv?.ops_invoice_line_items)
        ? inv.ops_invoice_line_items
        : inv?.ops_invoice_line_items
          ? [inv.ops_invoice_line_items]
          : []
      /**
       * A water loss invoices once, at the close, and that invoice hangs off
       * whichever visit it was closed from. Crediting the assigned tech with
       * the whole invoice therefore hands an entire flood to whoever
       * happened to be on the last trip.
       *
       * That is exactly what happened on the Benns loss: David was assigned
       * the two-hour equipment pickup and the report credited him the full
       * $4,052.46. Charles: "He doesn't deserve any credit for it for
       * revenue whatsoever. I know he picked up the equipment, but that's
       * literally all he did."
       *
       * The money follows the mitigation day, where the work is. Monitors
       * and the final pickup still count their hours — the trip happened —
       * but carry no revenue of their own.
       */
      const isRestoration =
        (a as { kind?: string | null }).kind === 'restoration' ||
        Boolean((a as { visit_type?: string | null }).visit_type)
      const isMitigation =
        (a as { visit_type?: string | null }).visit_type === 'mitigation'
      const revenue =
        isRestoration && !isMitigation
          ? 0
          : effectiveInvoiceAmount({
              invoiceTotal: inv?.total != null ? Number(inv.total) : null,
              invoiceLineItems: lineItems,
              quotedTotal: Number(a.quoted_total || 0),
              kind: a.kind ? String(a.kind) : null,
            })

      return {
        appointment_date: String(a.appointment_date),
        revenue,
        hours: utilizationHoursFromAppointment(a),
      }
    })
  return {
    apptInputs,
    timesheets: (timesheets || []) as StoredTimesheetInput[],
  }
}

async function loadStaffSupplementalPay(
  supabase: SupabaseClient,
  staffId: string,
  since: string | null,
  today = mountainDateKey(new Date()),
): Promise<SupplementalPayInput[]> {
  let premiumQuery = supabase
    .from('ops_after_hours_premiums')
    .select('work_date, premium_pay')
    .eq('staff_user_id', staffId)
    .in('status', ['approved', 'paid'])
  if (since) premiumQuery = premiumQuery.gte('work_date', since)

  const [premiumResult, bonuses] = await Promise.all([
    premiumQuery,
    loadAddOnBonuses(supabase, {
      startDate: since ?? '1900-01-01',
      endDate: today,
      staffUserId: staffId,
    }),
  ])
  if (premiumResult.error) throw premiumResult.error

  return [
    ...(premiumResult.data || []).map((premium) => ({
      work_date: String(premium.work_date),
      pay: Number(premium.premium_pay || 0),
    })),
    ...bonuses.rows
      .filter((bonus) => bonus.status === 'earned')
      .map((bonus) => ({
        work_date: bonus.appointmentDate,
        pay: bonus.bonusAmount,
      })),
  ]
}

async function loadStaffPerformance(
  supabase: SupabaseClient,
  staff: PerformanceStaff,
  since: string | null,
  hourlyRateOverride?: number,
): Promise<TechPerformance | null> {
  const { apptInputs, timesheets } = await loadStaffActivity(
    supabase,
    staff,
    since,
  )

  const supplementalPay =
    hourlyRateOverride == null
      ? await loadStaffSupplementalPay(supabase, staff.id, since)
      : []

  const timesheetInputs =
    hourlyRateOverride == null
      ? timesheets.map((timesheet) => timesheetInputAt(timesheet, new Date()))
      : buildOwnerTimesheets(apptInputs, hourlyRateOverride)
  const fullyLoadedHourlyCost = FULLY_LOADED_HOURLY_COST_BY_STAFF_ID[staff.id]
  const { months, totals } = buildTechMonthRows(
    apptInputs,
    timesheetInputs,
    fullyLoadedHourlyCost,
    supplementalPay,
  )
  const days = buildTechDayRows(
    apptInputs,
    timesheetInputs,
    fullyLoadedHourlyCost,
    supplementalPay,
  )

  if (months.length === 0) return null

  return {
    staffUserId: staff.id,
    displayName: staff.display_name,
    laborIssues:
      hourlyRateOverride == null
        ? buildTechLaborIssues(timesheets, new Date())
        : [],
    days,
    months,
    totals,
  }
}

export async function loadTechPerformance(
  supabase: SupabaseClient,
  options?: { sinceDate?: string },
): Promise<TechPerformance[]> {
  const since = options?.sinceDate ?? null

  const { data: techs, error } = await supabase
    .from('staff_users')
    .select('id, display_name')
    .eq('is_active', true)
    .eq('role', 'tech')
  if (error) throw error

  if (!techs || techs.length === 0) return []

  const results = await Promise.all(
    techs.map((tech) => loadStaffPerformance(supabase, tech, since)),
  )

  return results.filter((result): result is TechPerformance => result !== null)
}

export async function loadOwnerPerformance(
  supabase: SupabaseClient,
  options?: { sinceDate?: string; hourlyRate?: number },
): Promise<TechPerformance | null> {
  const { data: owner, error } = await supabase
    .from('staff_users')
    .select('id, display_name')
    .eq('is_active', true)
    .eq('role', 'owner')
    .order('scheduling_priority', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (error) throw error

  if (!owner) return null

  return loadStaffPerformance(
    supabase,
    owner,
    options?.sinceDate ?? null,
    options?.hourlyRate ?? 25,
  )
}

export type TechHourlyWeek = {
  startDate: string
  revenue: number
  paidHours: number
  laborCost: number
  profitPerHour: number | null
  provisional: boolean
}

function recentWorkweekStarts(today: string) {
  const start = new Date(`${getSundayWorkweek(today).startDate}T00:00:00Z`)
  return Array.from({ length: 12 }, (_, index) => {
    const week = new Date(start)
    week.setUTCDate(start.getUTCDate() - (11 - index) * 7)
    return week.toISOString().slice(0, 10)
  })
}

export function buildTechHourlyWeeks(
  appointments: ApptInput[],
  timesheets: StoredTimesheetInput[],
  now: Date,
  loadedRate?: number,
  supplementalPay: SupplementalPayInput[] = [],
): TechHourlyWeek[] {
  const today = mountainDateKey(now)
  const issues = buildTechLaborIssues(timesheets, now)
  const inputs = timesheets.map((entry) => timesheetInputAt(entry, now))
  return recentWorkweekStarts(today).map((startDate) => {
    const { endDate } = getSundayWorkweek(startDate)
    const inWeek = (date: string) =>
      date >= startDate && date <= endDate && date <= today
    const jobs = appointments.filter((job) => inWeek(job.appointment_date))
    const shifts = inputs.filter((shift) => inWeek(shift.work_date))
    const revenue = jobs.reduce((total, job) => total + job.revenue, 0)
    const paidHours =
      shifts.reduce((total, shift) => total + shift.payable_minutes, 0) / 60
    const baseLabor = shifts.reduce(
      (total, shift) => total + shiftLaborCost(shift, loadedRate),
      0,
    )
    const extraLabor = supplementalPay
      .filter((entry) => inWeek(entry.work_date))
      .reduce((total, entry) => total + entry.pay, 0)
    const laborCost = round2(baseLabor + extraLabor)
    return {
      startDate,
      revenue: round2(revenue),
      paidHours: round2(paidHours),
      laborCost,
      profitPerHour:
        paidHours > 0 ? round2((revenue - laborCost) / paidHours) : null,
      provisional:
        shifts.some((shift) => shift.isLive) ||
        issues.some(({ date }) => inWeek(date)),
    }
  })
}

export async function loadDavidHourlyWeeks(
  supabase: SupabaseClient,
  now = new Date(),
) {
  const { data: staff, error } = await supabase
    .from('staff_users')
    .select('id, display_name')
    .eq('id', DAVID_PAYROLL_STAFF_ID)
    .eq('is_active', true)
    .eq('role', 'tech')
    .maybeSingle()
  if (error) throw error
  if (!staff) return []

  const today = mountainDateKey(now)
  const since = recentWorkweekStarts(today)[0]
  const [{ apptInputs, timesheets }, supplementalPay] = await Promise.all([
    loadStaffActivity(supabase, staff, since),
    loadStaffSupplementalPay(supabase, staff.id, since, today),
  ])
  return buildTechHourlyWeeks(
    apptInputs,
    timesheets,
    now,
    FULLY_LOADED_HOURLY_COST_BY_STAFF_ID[staff.id],
    supplementalPay,
  )
}
