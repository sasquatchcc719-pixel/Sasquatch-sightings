import { NextRequest, NextResponse } from 'next/server'
import { requireAnyRole } from '@/lib/auth'
import {
  getTechAppointmentForAccess,
  getTechStatusTransitionError,
  isActiveTechJobStatus,
} from '@/lib/tech/appointments'
import { createAdminClient } from '@/supabase/server'
import { suppressPostJobReviewRequest } from '@/lib/ops/review-requests'
import { enrollCustomerInDrip } from '@/lib/ops/drip-campaign'
import { sendOpsLifecycleCommunications } from '@/lib/ops/communications'
import { promoteInvoiceOnJobCompletion } from '@/lib/ops/invoice-on-completion'
import { emailInvoiceOnJobCompletion } from '@/lib/ops/invoice-email-delivery'
import { captureAddOnBonusBaseline } from '@/lib/ops/add-on-bonuses'

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const access = await requireAnyRole(['admin', 'owner', 'tech'])
    const supabase = createAdminClient()
    const { id } = await params
    const appointment = await getTechAppointmentForAccess(supabase, {
      role: access.role,
      staffId: access.staff?.id ?? null,
      appointmentId: id,
    })

    if (!appointment) {
      return NextResponse.json({ error: 'Job not found' }, { status: 404 })
    }

    return NextResponse.json({ appointment })
  } catch (error) {
    console.error('[tech/appointments/:id][GET]', error)
    const status =
      error instanceof Error && error.message === 'Not authorized' ? 401 : 500
    return NextResponse.json(
      { error: status === 401 ? 'Unauthorized' : 'Failed to load job' },
      { status },
    )
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const access = await requireAnyRole(['admin', 'owner', 'tech'])
    const supabase = createAdminClient()
    const { id } = await params
    const body = await request.json()
    const current = await getTechAppointmentForAccess(supabase, {
      role: access.role,
      staffId: access.staff?.id ?? null,
      appointmentId: id,
    })

    if (!current) {
      return NextResponse.json({ error: 'Job not found' }, { status: 404 })
    }

    const allowedStatuses = new Set([
      'booked',
      'confirmed',
      'on_my_way',
      'in_progress',
      'completed',
    ])
    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    }

    if (body.status !== undefined) {
      const status = String(body.status)
      if (!allowedStatuses.has(status)) {
        return NextResponse.json({ error: 'Invalid status' }, { status: 400 })
      }
      // Fallback fiber-check gate. The primary gate is the customer signature,
      // but jobs with pricing hidden (Recovery Village, batch-monthly) have no
      // signature step at all — so completion is the backstop for those.
      if (status === 'completed' && current.status !== 'completed') {
        const unchecked = current.lineItems.filter(
          (line) =>
            line.requiresFiberCheck &&
            !line.excludedAt &&
            !current.fiberChecks.some(
              (check) => check.appointmentLineItemId === line.id,
            ),
        )
        if (unchecked.length > 0) {
          return NextResponse.json(
            {
              error: `Fiber check required before closing this job: ${unchecked
                .map((l) => l.name)
                .join(', ')}`,
            },
            { status: 400 },
          )
        }
      }

      const transitionError = getTechStatusTransitionError(
        current.status,
        status,
      )
      if (transitionError) {
        return NextResponse.json({ error: transitionError }, { status: 409 })
      }
      if (
        status !== current.status &&
        isActiveTechJobStatus(status) &&
        current.assignedStaffUserId
      ) {
        const { data: conflictingJob, error: conflictError } = await supabase
          .from('ops_appointments')
          .select('id, status')
          .eq('assigned_staff_user_id', current.assignedStaffUserId)
          .in('status', ['on_my_way', 'in_progress'])
          .neq('id', id)
          .limit(1)
          .maybeSingle()
        if (conflictError) throw conflictError
        if (conflictingJob) {
          return NextResponse.json(
            {
              error: 'Finish the other active job before starting this one',
            },
            { status: 409 },
          )
        }
      }
      if (
        status !== current.status &&
        (status === 'on_my_way' || status === 'in_progress')
      ) {
        await captureAddOnBonusBaseline(supabase, id)
      }
      updates.status = status
      if (status === 'on_my_way')
        updates.on_my_way_at = new Date().toISOString()
      if (
        current.status === 'on_my_way' &&
        (status === 'booked' || status === 'confirmed')
      )
        updates.on_my_way_at = null
      // "Start Job" tap — records the real worked-window start (used for the
      // Recovery Village after-hours premium). Stamp on each entry into
      // in_progress so the most recent start wins.
      if (status === 'in_progress')
        updates.job_started_at = new Date().toISOString()
      if (status === 'completed' && current.status !== 'completed')
        updates.completed_at = new Date().toISOString()
    }

    const skipCustomerCommunications =
      body.skip_customer_communications === true

    if (body.internal_notes !== undefined) {
      updates.internal_notes = String(body.internal_notes || '').trim() || null
    }

    let updateQuery = supabase
      .from('ops_appointments')
      .update(updates)
      .eq('id', id)
    if (access.role === 'tech' && access.staff?.id) {
      updateQuery = updateQuery.eq('assigned_staff_user_id', access.staff.id)
    }
    const { data: saved, error: updateError } = await updateQuery
      .eq('status', current.status)
      .select('id')
      .maybeSingle()

    if (updateError) throw updateError
    if (!saved) {
      return NextResponse.json(
        { error: 'This job changed. Reload it and try again.' },
        { status: 409 },
      )
    }

    if (body.status === 'completed' && current.status !== 'completed') {
      await enrollCustomerInDrip(id)

      /**
       * Bill the job. The admin route has always done this; the tech portal
       * did not, so a job finished on a phone left its invoice in draft
       * forever — never sent, never in QuickBooks. Recovery Village's 8 July
       * job went unbilled for two months that way.
       *
       * Never fatal: the tech has finished the job either way, and failing
       * their request over a billing step would be worse than a late invoice.
       */
      try {
        await promoteInvoiceOnJobCompletion(supabase, {
          appointmentId: id,
          userId: access.id,
          note: 'Job completed from tech portal',
        })
      } catch (e) {
        console.error('[tech/appointments/:id] invoice promotion failed', e)
      }
      await emailInvoiceOnJobCompletion(supabase, {
        appointmentId: id,
        previousStatus: current.status,
        skipCustomerCommunications,
        allowImmediateBilling: true,
      })
    }

    const statusChanged =
      body.status !== undefined && String(body.status) !== current.status

    if (body.status !== undefined) {
      await supabase.from('ops_appointment_status_events').insert({
        appointment_id: id,
        from_status: current.status,
        to_status: String(body.status),
        changed_by: access.id,
        notes: 'Updated from tech portal',
      })

      if (String(body.status) === 'completed' && skipCustomerCommunications) {
        await suppressPostJobReviewRequest(
          supabase,
          id,
          'manual quiet close - post-job communications skipped',
        )
      }
    }

    if (
      statusChanged &&
      String(body.status) === 'on_my_way' &&
      !skipCustomerCommunications
    ) {
      await sendOpsLifecycleCommunications({
        event: 'on_my_way',
        appointmentId: id,
      })
    }

    const appointment = await getTechAppointmentForAccess(supabase, {
      role: access.role,
      staffId: access.staff?.id ?? null,
      appointmentId: id,
    })
    return NextResponse.json({ appointment })
  } catch (error) {
    console.error('[tech/appointments/:id][PATCH]', error)
    const status =
      error instanceof Error && error.message === 'Not authorized' ? 401 : 500
    return NextResponse.json(
      { error: status === 401 ? 'Unauthorized' : 'Failed to update job' },
      { status },
    )
  }
}
