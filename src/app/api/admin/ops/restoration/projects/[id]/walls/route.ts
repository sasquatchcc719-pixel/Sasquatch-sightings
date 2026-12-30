import { z } from 'zod'
import { applyPlanEdit, planAction, type PlanSnapshot } from '@/lib/ops/restoration-plan-edits'
import { NextRequest, NextResponse } from 'next/server'
import { requireAnyRole } from '@/lib/auth'
import { createAdminClient } from '@/supabase/server'
import { findNodeNear, snapToGrid, type PlanNode } from '@/lib/ops/restoration-walls'

/** Nodes, walls and their openings for a project. */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireAnyRole(['admin', 'owner', 'dispatcher', 'tech'])
    const { id } = await params
    const supabase = createAdminClient()

    const { data, error } = await supabase.rpc('read_restoration_plan', { target_project: id })
    if (error) throw error
    return NextResponse.json(data)
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Failed to load plan'
    return NextResponse.json({ error: message }, { status: message === 'Not authorized' ? 403 : 500 })
  }
}

const edit = z.object({ version: z.string().length(32), action: planAction })

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAnyRole(['admin', 'owner', 'dispatcher', 'tech'])
  } catch {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }
  const { id } = await params
  const input = edit.safeParse(await request.json().catch(() => null)).data
  if (!input || !z.uuid().safeParse(id).success)
    return NextResponse.json({ error: 'Check the map selection and dimensions.' }, { status: 400 })
  const stale = () => NextResponse.json({ error: 'The plan changed. Check the refreshed map and try again.' }, { status: 409 })
  const supabase = createAdminClient()
  const { data, error } = await supabase.rpc('read_restoration_plan', { target_project: id })
  if (error) return NextResponse.json({ error: 'Could not load this plan.' }, { status: 500 })
  const plan = data as PlanSnapshot
  if (plan.version !== input.version) return stale()
  let next
  try {
    next = applyPlanEdit(plan, input.action)
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Invalid plan edit.' }, { status: 400 })
  }
  const saved = await supabase.rpc('edit_restoration_plan', {
    target_project: id, expected_version: input.version, next_plan: next,
  })
  if (saved.error?.code === '40001') return stale()
  if (saved.error) return NextResponse.json({ error: 'Could not save this plan.' }, { status: 500 })
  return NextResponse.json({ saved: true })
}

/**
 * Draw a wall between two points.
 *
 * Each end reuses a nearby existing node when there is one, so walls drawn to
 * an existing corner actually join it instead of leaving two nodes an inch
 * apart — which is what keeps a room closed when a corner is later dragged.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireAnyRole(['admin', 'owner', 'dispatcher', 'tech'])
    const { id } = await params
    const supabase = createAdminClient()
    const body = await request.json()

    let segments: Array<{
      x1: number
      y1: number
      x2: number
      y2: number
      areaId?: string | null
    }>

    if (body.from_areas) {
      // Rooms measured as length x width predate the wall model, and rooms are
      // still entered that way on the phone. Lay them out as rectangles side by
      // side so an existing measurement appears on the plan instead of a blank
      // canvas, then drag them into the real shape of the house.
      const { data: areas } = await supabase
        .from('restoration_areas')
        .select('id, name, geometry, affected_sqft')
        .eq('project_id', id)
        .order('created_at')

      segments = []
      let cursorX = 0
      for (const area of areas ?? []) {
        const geometry = area.geometry as { length_ft?: number; width_ft?: number } | null
        const length = Number(geometry?.length_ft ?? 0)
        const width = Number(geometry?.width_ft ?? 0)
        if (!(length > 0 && width > 0)) continue

        const x0 = cursorX
        const y0 = 0
        segments.push(
          { x1: x0, y1: y0, x2: x0 + length, y2: y0, areaId: area.id },
          { x1: x0 + length, y1: y0, x2: x0 + length, y2: y0 + width, areaId: area.id },
          { x1: x0 + length, y1: y0 + width, x2: x0, y2: y0 + width, areaId: area.id },
          { x1: x0, y1: y0 + width, x2: x0, y2: y0, areaId: area.id },
        )
        // A gap between rooms, so they are separate until dragged together.
        cursorX += length + 3
      }

      // Re-drawing replaces a room's walls rather than stacking a second copy.
      const areaIds = (areas ?? []).map((a) => a.id)
      if (areaIds.length > 0) {
        await supabase.from('restoration_plan_walls').delete().in('area_id', areaIds)
      }

      if (segments.length === 0) {
        return NextResponse.json(
          { error: 'no measured rooms to draw' },
          { status: 400 },
        )
      }
    } else {
      segments = Array.isArray(body.segments)
        ? body.segments
        : [{ x1: body.x1, y1: body.y1, x2: body.x2, y2: body.y2 }]
    }

    const { data: existing } = await supabase
      .from('restoration_plan_nodes')
      .select('id, x, y')
      .eq('project_id', id)

    const nodes: PlanNode[] = (existing ?? []).map((n) => ({
      id: n.id,
      x: Number(n.x),
      y: Number(n.y),
    }))

    async function nodeAt(rawX: number, rawY: number): Promise<string | null> {
      const x = snapToGrid(Number(rawX))
      const y = snapToGrid(Number(rawY))
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null

      const near = findNodeNear(nodes, x, y)
      if (near) return near.id

      const { data: created, error } = await supabase
        .from('restoration_plan_nodes')
        .insert({ project_id: id, x, y })
        .select('id, x, y')
        .single()
      if (error || !created) return null
      nodes.push({ id: created.id, x: Number(created.x), y: Number(created.y) })
      return created.id
    }

    const createdWalls = []
    for (const segment of segments) {
      const startId = await nodeAt(segment.x1, segment.y1)
      const endId = await nodeAt(segment.x2, segment.y2)
      // A zero-length wall is a mis-tap, not a wall.
      if (!startId || !endId || startId === endId) continue

      const { data: wall, error } = await supabase
        .from('restoration_plan_walls')
        .insert({
          project_id: id,
          start_node_id: startId,
          end_node_id: endId,
          area_id: segment.areaId ?? null,
          is_partial_height: Boolean(body.is_partial_height),
          label: body.label ?? null,
        })
        .select('id, start_node_id, end_node_id, area_id, is_partial_height, label')
        .single()
      if (error) throw error
      createdWalls.push(wall)
    }

    return NextResponse.json({ walls: createdWalls })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Failed to draw wall'
    return NextResponse.json({ error: message }, { status: message === 'Not authorized' ? 403 : 500 })
  }
}

/** Clear the whole plan — the manual escape hatch when it gets tangled. */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireAnyRole(['admin', 'owner', 'dispatcher', 'tech'])
    const { id } = await params
    const supabase = createAdminClient()

    // Walls first: the orphan-node trigger clears the corners behind them.
    const { error } = await supabase
      .from('restoration_plan_walls')
      .delete()
      .eq('project_id', id)
    if (error) throw error

    // Anything left had no wall attached to begin with.
    await supabase.from('restoration_plan_nodes').delete().eq('project_id', id)

    return NextResponse.json({ ok: true })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Failed to clear the plan'
    return NextResponse.json({ error: message }, { status: message === 'Not authorized' ? 403 : 500 })
  }
}
