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
  const [area, nodes, walls] = await Promise.all([
    supabase
      .from('restoration_areas')
      .select('geometry')
      .eq('project_id', projectId)
      .eq('id', areaId)
      .maybeSingle(),
    supabase
      .from('restoration_plan_nodes')
      .select('id, x, y')
      .eq('project_id', projectId),
    supabase
      .from('restoration_plan_walls')
      .select('id, area_id, start_node_id, end_node_id, is_partial_height')
      .eq('project_id', projectId),
  ])
  if (area.error || nodes.error || walls.error)
    throw new Error('Could not read the current plan.')
  return {
    area: area.data,
    nodeRows: nodes.data,
    wallRows: walls.data,
    nodes: nodes.data.map((node) => ({
      id: node.id,
      x: Number(node.x),
      y: Number(node.y),
    })),
    walls: walls.data.map((wall) => ({
      id: wall.id,
      areaId: wall.area_id,
      startNodeId: wall.start_node_id,
      endNodeId: wall.end_node_id,
      isPartialHeight: wall.is_partial_height,
    })),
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
      const size = roomDimensions(geometry) ?? entered
      if ('first' in placement) {
        if (plan.walls.some((wall) => !wall.isPartialHeight)) return stale()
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
      if (!roomDimensions(geometry) && entered)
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

    const { error } = await supabase.rpc('save_restoration_room', {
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
    })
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
