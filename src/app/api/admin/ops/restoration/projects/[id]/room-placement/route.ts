import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAnyRole } from '@/lib/auth'
import { buildRoomPlacement } from '@/lib/ops/restoration-room-placement'
import { createAdminClient } from '@/supabase/server'

const coordinates = z.object({
  id: z.uuid().nullable(),
  x: z.number(),
  y: z.number(),
})
const requestSchema = z.object({
  areaId: z.uuid(),
  wallId: z.uuid(),
  offsetFt: z.number().min(0),
  rotate: z.boolean(),
  lengthFt: z.number().min(0.1).max(1000).optional(),
  widthFt: z.number().min(0.1).max(1000).optional(),
  preview: z.array(coordinates).length(4),
})

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireAnyRole(['admin', 'owner', 'dispatcher', 'tech'])
  } catch {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }
  const { id } = await params
  const parsed = requestSchema.safeParse(await request.json().catch(() => null))
  if (!z.uuid().safeParse(id).success || !parsed.success) {
    return NextResponse.json(
      { error: 'Choose a wall and preview the room before saving.' },
      { status: 400 },
    )
  }

  const input = parsed.data
  const supabase = createAdminClient()
  const [area, nodes, walls] = await Promise.all([
    supabase
      .from('restoration_areas')
      .select('geometry')
      .eq('project_id', id)
      .eq('id', input.areaId)
      .maybeSingle(),
    supabase
      .from('restoration_plan_nodes')
      .select('id, x, y')
      .eq('project_id', id),
    supabase
      .from('restoration_plan_walls')
      .select('id, area_id, start_node_id, end_node_id, is_partial_height')
      .eq('project_id', id),
  ])
  if (area.error || nodes.error || walls.error) {
    return NextResponse.json(
      { error: 'Could not read the current plan. Try again.' },
      { status: 500 },
    )
  }
  if (!area.data) {
    return NextResponse.json(
      { error: 'That affected area is no longer on this job.' },
      { status: 404 },
    )
  }

  const stale = () =>
    NextResponse.json(
      { error: 'The plan changed. Check the refreshed preview and try again.' },
      { status: 409 },
    )
  let placement: ReturnType<typeof buildRoomPlacement>
  try {
    placement = buildRoomPlacement(
      nodes.data.map((node) => ({
        id: node.id,
        x: Number(node.x),
        y: Number(node.y),
      })),
      walls.data.map((wall) => ({
        id: wall.id,
        areaId: wall.area_id,
        startNodeId: wall.start_node_id,
        endNodeId: wall.end_node_id,
        isPartialHeight: wall.is_partial_height,
      })),
      area.data.geometry,
      input,
    )
  } catch {
    return stale()
  }
  if (
    placement.corners.some(
      (corner, i) =>
        corner.id !== input.preview[i].id ||
        corner.x !== input.preview[i].x ||
        corner.y !== input.preview[i].y,
    )
  )
    return stale()

  const { error } = await supabase.rpc('attach_restoration_room', {
    target_project: id,
    target_area: input.areaId,
    expected_nodes: nodes.data,
    expected_walls: walls.data,
    expected_geometry: area.data.geometry,
    corners: placement.corners,
  })
  if (error?.code === '40001') return stale()
  if (error) {
    console.error('Failed to save restoration room placement', error.code)
    return NextResponse.json(
      { error: 'Could not save room placement. Try again.' },
      { status: 500 },
    )
  }
  return NextResponse.json({ saved: true })
}
