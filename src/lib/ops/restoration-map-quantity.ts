export type MapArea = {
  id: string
  name: string
  floor_sqft: number | null
  plan_perimeter_ft: number | null
  geometry: { length_ft?: number; width_ft?: number } | null
}

export type MeasuredRoom = { id: string; name: string; quantity: number }
export type RoomSelection = { map_room_ids?: string[] | null }

// A preview of price_restoration_map_line. PostgreSQL always resolves the IDs
// against the current project and recalculates the quantity at save time.
export function measuredRooms(
  areas: MapArea[],
  unit: string | null,
): MeasuredRoom[] {
  if (unit !== 'SF' && unit !== 'LF') return []
  return areas.flatMap((area) => {
    const l = Number(area.geometry?.length_ft)
    const w = Number(area.geometry?.width_ft)
    const q = Number(
      unit === 'SF'
        ? (area.floor_sqft ?? l * w)
        : (area.plan_perimeter_ft ?? 2 * (l + w)),
    )
    return Number.isFinite(q) && q > 0
      ? [{ id: area.id, name: area.name, quantity: Math.round(q * 100) / 100 }]
      : []
  })
}

export function roomQuantity(rooms: MeasuredRoom[], ids: string[]) {
  const chosen = rooms.filter((room) => ids.includes(room.id))
  if (chosen.length !== ids.length) return 0
  return (
    Math.round(chosen.reduce((sum, room) => sum + room.quantity, 0) * 100) / 100
  )
}

export function roomLabel(rooms: MeasuredRoom[], ids: string[] | null) {
  if (!ids?.length) return 'Manual'
  return (
    'Map · ' +
    ids
      .map((id) => rooms.find((r) => r.id === id)?.name ?? 'Missing room')
      .join(', ')
  )
}
