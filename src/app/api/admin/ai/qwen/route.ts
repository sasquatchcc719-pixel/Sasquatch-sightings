import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAnyRole } from '@/lib/auth'
import { createAdminClient } from '@/supabase/server'

const job = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('queue'),
    id: z.uuid(),
    ciphertext: z
      .string()
      .min(40)
      .max(115000)
      .regex(/^[A-Za-z0-9+/=]+$/),
  }),
  z.object({ action: z.literal('read'), id: z.uuid() }),
  z.object({ action: z.literal('cancel'), id: z.uuid() }),
])

const reply = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

export async function POST(request: NextRequest) {
  if (
    request.headers.get('origin') !== request.nextUrl.origin ||
    request.headers.get('content-type')?.split(';')[0] !== 'application/json'
  )
    return reply({ error: 'Open the Qwen page in Sightings.' }, 403)
  const access = await requireAnyRole(['owner']).catch(() => null)
  if (access?.role !== 'owner' || !access.staff?.is_active)
    return reply({ error: 'Owner access is required.' }, 403)
  const action = job.safeParse(await request.json().catch(() => null))
  if (!action.success) return reply({ error: 'Invalid Qwen request.' }, 400)

  try {
    const db = createAdminClient()
    const data = action.data
    if (data.action === 'queue') {
      const { data: device, error } = await db
        .from('ops_qwen_devices')
        .select('id,last_seen_at')
        .eq('owner_id', access.id)
        .is('revoked_at', null)
        .maybeSingle()
      if (error) throw error
      if (
        !device ||
        !device.last_seen_at ||
        Date.parse(device.last_seen_at) < Date.now() - 60_000
      )
        return reply(
          {
            error:
              'The Qwen companion is offline. Keep your Mac awake with Ollama running.',
          },
          503,
        )
      const { error: insertError } = await db.from('ops_qwen_jobs').insert({
        id: data.id,
        owner_id: access.id,
        device_id: device.id,
        request_ciphertext: data.ciphertext,
      })
      if (insertError) throw insertError
      return reply({ state: 'queued' }, 202)
    }
    const scopedJob = db.from('ops_qwen_jobs')
    if (data.action === 'cancel') {
      const { error } = await scopedJob
        .update({ state: 'cancelled', request_ciphertext: null })
        .eq('id', data.id)
        .eq('owner_id', access.id)
        .in('state', ['queued', 'running'])
      if (error) throw error
      return reply({ state: 'cancelled' })
    }
    const { data: result, error } = await scopedJob
      .select('state,response_ciphertext')
      .eq('id', data.id)
      .eq('owner_id', access.id)
      .gt('expires_at', new Date().toISOString())
      .maybeSingle()
    if (error) throw error
    return result
      ? reply({ state: result.state, ciphertext: result.response_ciphertext })
      : reply({ error: 'The local request expired. Please try again.' }, 404)
  } catch {
    return reply(
      { error: 'Sightings could not reach the Qwen companion right now.' },
      503,
    )
  }
}
