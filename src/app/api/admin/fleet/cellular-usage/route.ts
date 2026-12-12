import { NextRequest, NextResponse } from 'next/server'
import { requireAnyRole } from '@/lib/auth'
import { readCellularUsage, listCellularDevices } from '@/lib/hologram-usage'
import { createAdminClient } from '@/supabase/server'

export async function GET(request?: NextRequest) {
  try {
    await requireAnyRole(['admin', 'owner', 'dispatcher'])
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    if (request?.nextUrl.searchParams.get('scope') === 'vehicles') {
      const { data, error } = await createAdminClient()
        .from('fleet_trackers')
        .select('id,name,hologram_device_id')
        .eq('enabled', true)
        .order('name')
      if (error) throw error
      const devices = await listCellularDevices()
      const vehicles = await Promise.all(
        (data ?? []).map(async (vehicle) => {
          if (!vehicle.hologram_device_id)
            return {
              trackerId: vehicle.id,
              name: vehicle.name,
              percentUsed: null,
              status: 'not_linked',
            }
          try {
            const usage = await readCellularUsage(vehicle.hologram_device_id)
            return {
              trackerId: vehicle.id,
              name: vehicle.name,
              percentUsed: usage.percentUsed,
              status: usage.status,
              updatedAt: usage.updatedAt,
            }
          } catch {
            return {
              trackerId: vehicle.id,
              name: vehicle.name,
              percentUsed: null,
              status: 'unavailable',
            }
          }
        }),
      )
      return NextResponse.json(
        {
          vehicles,
          unlinkedDevices: devices.filter(
            (d) => !data?.some((v) => v.hologram_device_id === d.id),
          ),
        },
        { headers: { 'Cache-Control': 'private, no-store' } },
      )
    }
    return NextResponse.json(await readCellularUsage(), {
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (error) {
    console.error(
      '[cellular-usage] Unable to load carrier usage:',
      error instanceof Error ? error.message : 'Unknown error',
    )
    return NextResponse.json(
      { error: 'Cellular usage is unavailable' },
      { status: 503 },
    )
  }
}
