import { createHash } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/supabase/server'

const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('claim') }),
  z.object({ action: z.literal('check'), id: z.uuid() }),
  z.object({
    action: z.literal('finish'),
    id: z.uuid(),
    ciphertext: z
      .string()
      .min(40)
      .max(550000)
      .regex(/^[A-Za-z0-9+/=]+$/),
  }),
])

const reply = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

export async function POST(request: NextRequest) {
  const token = request.headers
    .get('authorization')
    ?.match(/^Bearer ([0-9a-f]{64})$/)?.[1]
  if (!token) return reply({ error: 'Device authorization required.' }, 401)
  try {
    const db = createAdminClient()
    const { data: device, error } = await db
      .from('ops_qwen_devices')
      .select('id,owner_id')
      .eq('token_digest', createHash('sha256').update(token).digest('hex'))
      .is('revoked_at', null)
      .maybeSingle()
    if (error) throw error
    if (!device) return reply({ error: 'Device authorization required.' }, 401)
    const { data: owner, error: ownerError } = await db
      .from('staff_users')
      .select('user_id')
      .eq('user_id', device.owner_id)
      .eq('role', 'owner')
      .eq('is_active', true)
      .maybeSingle()
    if (ownerError) throw ownerError
    if (!owner) return reply({ error: 'Device authorization required.' }, 401)

    const action = command.safeParse(await request.json().catch(() => null))
    if (!action.success) return reply({ error: 'Invalid device request.' }, 400)
    const data = action.data
    if (data.action === 'claim') {
      const { data: claimed, error: claimError } = await db.rpc(
        'claim_qwen_job',
        { p_device: device.id },
      )
      if (claimError) throw claimError
      return reply({ job: claimed?.[0] ?? null })
    }

    if (data.action === 'check') {
      const { data: result, error: jobError } = await db
        .from('ops_qwen_jobs')
        .select('id')
        .eq('id', data.id)
        .eq('device_id', device.id)
        .eq('state', 'running')
        .gt('expires_at', new Date().toISOString())
        .maybeSingle()
      if (jobError) throw jobError
      return reply({ running: Boolean(result) })
    }
    const { error: updateError } = await db
      .from('ops_qwen_jobs')
      .update({
        state: 'done',
        request_ciphertext: null,
        response_ciphertext: data.ciphertext,
      })
      .eq('id', data.id)
      .eq('device_id', device.id)
      .eq('state', 'running')
      .gt('expires_at', new Date().toISOString())
    if (updateError) throw updateError
    return reply({ accepted: true })
  } catch {
    return reply(
      { error: 'Sightings could not process the device request.' },
      503,
    )
  }
}
