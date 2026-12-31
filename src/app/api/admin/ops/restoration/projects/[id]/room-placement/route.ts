import {
  planWalls,
  placementMeasurements,
  type PlanSnapshot,
} from '@/lib/ops/restoration-plan-edits'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAnyRole } from '@/lib/auth'
import {
  buildRoomPlacement,
  firstRoomCorners,
  resizeRoomOutline,
  roomDimensions,
} from '@/lib/ops/restoration-room-placement'
import { createAdminClient } from '@/supabase/server'

const coordinate = z.object({
  id: z.uuid().nullable(),
  x: z.number(),
  y: z.number(),
})
const dimension = z.number().min(0.1).max(1000)
const dimensions = z.object({ lengthFt: dimension, widthFt: dimension })
const newRoom = z.object({
  name: z.string().trim().min(1).max(200),
  ceilingFt: dimension,
})
const roomFields = z.object({
  name: z.string().trim().min(1).max(200),
  ceiling_height_ft: dimension.nullable(),
  affected_sqft: z.number().min(0).nullable(),
  wall_linear_ft: z.number().min(0).nullable(),
  affected_wall_ceiling_sqft: z.number().min(0).nullable(),
  insets_offsets: z.number().int().min(0).nullable(),
})
const roomTarget = z.object({
  areaId: z.uuid(),
  newRoom: newRoom.optional(),
  lengthFt: dimension.optional(),
  widthFt: dimension.optional(),
})
const placeInput = z.union([
  roomTarget.extend({ first: z.literal(true) }),
  roomTarget.extend({
    wallId: z.uuid(),
    offsetFt: z.number().min(0),
    rotate: z.boolean(),
    preview: z.array(coordinate).length(4),
  }),
])
const editInput = z.object({
  areaId: z.uuid(),
  updatedAt: z.iso.datetime({ offset: true }),
  fields: roomFields,
  dimensions: dimensions.optional(),
})

const reply = (error: string, status: number) =>
  NextResponse.json({ error }, { status })
const stale = () =>
  reply('The room or plan changed. Review the current plan and try again.', 409)

async function readRoomPlan(
  supabase: ReturnType<typeof createAdminClient>,
  projectId: string,
  areaId: string,
) {
  const { data, error } = await supabase.rpc('read_restoration_plan', {
    target_project: projectId,
  })
  if (error) throw new Error('Could not read the current plan.')
  const snapshot = data as PlanSnapshot
  return {
    snapshot,
    area: snapshot.areas.find((a) => a.id === areaId),
    nodeRows: snapshot.nodes.map(({ id, x, y }) => ({ id, x, y })),
    wallRows: snapshot.walls.map(
      ({ id, area_id, start_node_id, end_node_id, is_partial_height }) => ({
        id,
        area_id,
        start_node_id,
        end_node_id,
        is_partial_height,
      }),
    ),
    nodes: snapshot.nodes,
    walls: planWalls(snapshot),
  }
}

const toGeometry = (size: z.infer<typeof dimensions>) => ({
  length_ft: size.lengthFt,
  width_ft: size.widthFt,
})

async function saveRoom(request: NextRequest, params: Promise<{ id: string }>) {
  try {
    await requireAnyRole(['admin', 'owner', 'dispatcher', 'tech'])
  } catch {
    return reply('Not authorized', 403)
  }

  const { id } = await params
  const raw = await request.json().catch(() => null)
  const editing = request.method === 'PATCH'
  const edit = editing ? editInput.safeParse(raw).data : undefined
  const placement = editing ? undefined : placeInput.safeParse(raw).data
  const input = edit ?? placement
  if (!z.uuid().safeParse(id).success || !input)
    return reply('Check the room measurements and try again.', 400)

  const supabase = createAdminClient()
  try {
    const plan = await readRoomPlan(supabase, id, input.areaId)
    if (placement?.newRoom && plan.area)
      return NextResponse.json({ saved: true })
    if (!placement?.newRoom && !plan.area)
      return reply('That affected area is no longer on this job.', 404)

    const geometry = plan.area?.geometry ?? null
    let corners: z.infer<typeof coordinate>[] | null = null
    let nextGeometry: ReturnType<typeof toGeometry> | null = null
    if (placement) {
      const entered = dimensions.safeParse(placement).data
      if ('first' in placement) {
        // A few freehand lines are not a measured room. Keep them intact
        // and start the new rectangle beside them.
        if (plan.walls.some((wall) => wall.areaId && !wall.isPartialHeight)) return stale()
        const size = entered ?? roomDimensions(geometry)
        if (!size)
          return reply('Enter the room’s length and width in feet.', 400)
        corners = firstRoomCorners(plan.nodes, size)
      } else {
        try {
          corners = buildRoomPlacement(
            plan.nodes,
            plan.walls,
            geometry,
            placement,
          ).corners
        } catch {
          return stale()
        }
        if (
          corners.some((corner, i) => {
            const preview = placement.preview[i]
            return (
              corner.id !== preview.id ||
              corner.x !== preview.x ||
              corner.y !== preview.y
            )
          })
        )
          return stale()
      }
      if (entered && ('first' in placement || !roomDimensions(geometry)))
        nextGeometry = toGeometry(entered)
    } else if (edit?.dimensions) {
      try {
        corners = resizeRoomOutline(
          plan.nodes,
          plan.walls,
          edit.areaId,
          geometry,
          edit.dimensions,
        )
      } catch (error) {
        return reply(
          error instanceof Error
            ? error.message
            : 'Could not resize this outline.',
          400,
        )
      }
      nextGeometry = toGeometry(edit.dimensions)
    }
    if (placement?.newRoom && !nextGeometry)
      return reply('Enter the room’s length and width in feet.', 400)

    if (raw.version && raw.version !== plan.snapshot.version) return stale()
    const args = {
      target_project: id,
      target_area: input.areaId,
      expected_nodes: plan.nodeRows,
      expected_walls: plan.wallRows,
      expected_geometry: geometry,
      corners,
      new_room: placement?.newRoom ?? null,
      area_fields: edit?.fields ?? null,
      new_geometry: nextGeometry,
      expected_updated_at: edit?.updatedAt ?? null,
    }
    let metrics
    if (corners) {
      try {
        metrics = placementMeasurements(
          plan.snapshot,
          input.areaId,
          corners,
          editing,
        )
      } catch (e) {
        return reply(
          e instanceof Error ? e.message : 'Check the room outline.',
          400,
        )
      }
    }
    const { error } = corners
      ? await supabase.rpc('edit_restoration_plan', {
          target_project: id,
          expected_version: plan.snapshot.version,
          next_plan: metrics,
          room_save: args,
        })
      : await supabase.rpc('save_restoration_room', args)
    if (error?.code === '40001') return stale()
    if (error?.code === '22023') return reply(error.message, 400)
    if (error) throw error
    return NextResponse.json({ saved: true })
  } catch (error) {
    console.error('Failed to save restoration room', error)
    return reply('Could not save this room. Try again.', 500)
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return saveRoom(request, params)
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return saveRoom(request, params)
}
