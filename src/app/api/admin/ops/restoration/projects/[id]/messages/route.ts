import { NextResponse } from 'next/server'
import { requireAnyRole } from '@/lib/auth'
import { createAdminClient } from '@/supabase/server'
import { loadCustomerTextHistory } from '@/lib/ops/customer-text-history'

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const access = await requireAnyRole(['admin', 'owner', 'dispatcher', 'tech'])
    const { id } = await params
    const supabase = createAdminClient()

    if (access.role === 'tech') {
      if (!access.staff?.id) throw new Error('Not authorized')
      const { data, error } = await supabase
        .from('ops_appointments')
        .select('id')
        .eq('restoration_project_id', id)
        .eq('assigned_staff_user_id', access.staff.id)
        .neq('status', 'cancelled')
        .limit(1)
        .maybeSingle()
      if (error) throw error
      if (!data) throw new Error('Not authorized')
    }

    const { data: project, error } = await supabase
      .from('restoration_projects')
      .select('customer_id, invoice_id')
      .eq('id', id)
      .maybeSingle()
    if (error) throw error
    if (!project) return NextResponse.json({ error: 'Project not found' }, { status: 404 })
    const messages = project.customer_id
      ? await loadCustomerTextHistory(supabase, project.customer_id, {
        includeSentTexts: true,
        invoiceId: project.invoice_id,
      })
      : []

    return NextResponse.json({ messages }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    if (error instanceof Error && error.message === 'Not authorized') {
      return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
    }
    console.error('[restoration/messages] Could not load customer texts', error)
    return NextResponse.json({ error: 'Could not load text messages' }, { status: 500 })
  }
}
