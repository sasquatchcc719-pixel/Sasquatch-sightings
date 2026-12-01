/**
 * David's self-serve maintenance view (tech-accessible).
 * GET   - open maintenance tasks (unassigned/scheduled), with asset names.
 * POST  - record a truckmount oil change at its actual hour-meter reading.
 * PATCH - { taskId, action: 'complete' | 'dismiss' } mark it done, which
 *         restarts the underlying rule's interval clock.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAnyRole } from '@/lib/auth'
import { createAdminClient } from '@/supabase/server'
import {
  setMaintenanceTaskStatus,
  TRUCKMOUNT_OIL_RULE_PREFIX,
  type TruckmountOilSchedule,
} from '@/lib/ops/fleet-maintenance'
import { z } from 'zod'

const oilChangeInput = z.object({
  ruleId: z.uuid(),
  reading: z.number().finite().nonnegative(),
})

export async function GET() {
  try {
    await requireAnyRole(['admin', 'owner', 'tech'])
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const supabase = createAdminClient()
  const [{ data: tasks, error }, { data: oilRules, error: oilError }] =
    await Promise.all([
      supabase
        .from('maintenance_tasks')
        .select(
          'id, rule_id, asset_id, title, status, meter_at_trigger, triggered_at',
        )
        .in('status', ['unassigned', 'scheduled'])
        .order('triggered_at', { ascending: true }),
      supabase
        .from('maintenance_rules')
        .select(
          'id, last_done_meter, interval_value, asset:fleet_assets!inner(name, current_meter)',
        )
        .eq('active', true)
        .eq('interval_unit', 'hours')
        .gt('interval_value', 0)
        .ilike('task_name', `${TRUCKMOUNT_OIL_RULE_PREFIX}%`)
        .eq('asset.active', true)
        .eq('asset.asset_type', 'truckmount')
        .eq('asset.meter_type', 'hours')
        .order('created_at')
        .returns<
          Array<{
            id: string
            last_done_meter: number | null
            interval_value: number
            asset: { name: string; current_meter: number | null }
          }>
        >(),
    ])
  if (error || oilError) {
    return NextResponse.json(
      { error: 'Unable to load maintenance.' },
      { status: 500 },
    )
  }

  const assetIds = [...new Set((tasks ?? []).map((t) => t.asset_id))]
  const { data: assets } = assetIds.length
    ? await supabase
        .from('fleet_assets')
        .select('id, name, meter_type')
        .in('id', assetIds)
    : { data: [] }
  const assetById = new Map((assets ?? []).map((a) => [a.id, a]))

  const enriched = (tasks ?? []).map((t) => ({
    ...t,
    asset_name: assetById.get(t.asset_id)?.name ?? 'Unknown asset',
    meter_type: assetById.get(t.asset_id)?.meter_type ?? 'miles',
  }))

  const oilSchedules: TruckmountOilSchedule[] = (oilRules ?? []).map(
    (rule) => ({
      ruleId: rule.id,
      assetName: rule.asset.name,
      currentMeter: rule.asset.current_meter,
      lastMeter: rule.last_done_meter,
      nextMeter:
        rule.last_done_meter == null
          ? null
          : Number(rule.last_done_meter) + Number(rule.interval_value),
    }),
  )

  return NextResponse.json({ tasks: enriched, oilSchedules })
}

export async function POST(request: NextRequest) {
  let user
  try {
    user = await requireAnyRole(['admin', 'owner', 'tech'])
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const input = oilChangeInput.safeParse(await request.json().catch(() => null))
  if (!input.success) {
    return NextResponse.json(
      { error: 'Enter a valid hour-meter reading.' },
      { status: 400 },
    )
  }

  const { data, error } = await createAdminClient().rpc(
    'record_truckmount_oil_change',
    {
      p_rule_id: input.data.ruleId,
      p_reading: input.data.reading,
      p_user_id: user.id,
    },
  )
  if (error) {
    if (error.code === '22023' || error.code === 'P0002') {
      return NextResponse.json(
        { error: error.message },
        { status: error.code === 'P0002' ? 404 : 400 },
      )
    }
    console.error('[field/maintenance] oil change failed:', error)
    return NextResponse.json(
      { error: 'Unable to save the oil change.' },
      { status: 500 },
    )
  }

  return NextResponse.json(data)
}

export async function PATCH(request: NextRequest) {
  try {
    await requireAnyRole(['admin', 'owner', 'tech'])
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const supabase = createAdminClient()
  const body = await request.json()
  const taskId = String(body.taskId ?? '')
  const action = String(body.action ?? '')
  if (!taskId || !['complete', 'dismiss'].includes(action)) {
    return NextResponse.json(
      { error: 'taskId and a valid action are required' },
      { status: 400 },
    )
  }
  const status = action === 'complete' ? 'completed' : 'dismissed'
  try {
    const task = await setMaintenanceTaskStatus(supabase, taskId, status)
    return NextResponse.json({ task })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Update failed' },
      { status: 500 },
    )
  }
}
