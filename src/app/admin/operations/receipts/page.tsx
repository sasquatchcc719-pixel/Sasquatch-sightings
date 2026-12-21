import { connection } from '@/lib/accounting/books'
import { recentFuel } from '@/lib/accounting/fuel-review'
import { requireAnyRole } from '@/lib/auth'
import { createAdminClient } from '@/supabase/server'
import { getQuickbooksReceiptEmail } from '@/lib/ops/tech-receipts'
import {
  ReceiptsAdmin,
  type AdminReceipt,
} from '@/components/admin/ops/receipts-admin'

export default async function OperationsReceiptsPage() {
  await requireAnyRole(['admin', 'owner'])
  const supabase = createAdminClient()

  // Keep inbox access available if the independent QuickBooks check fails.
  const review = connection()
    .then((ctx) => recentFuel(ctx))
    .catch(() => null)
  const qbEmail = await getQuickbooksReceiptEmail(supabase)
  const fromEmail =
    process.env.OPS_EMAIL_FROM ||
    'Sasquatch Carpet Cleaning <onboarding@resend.dev>'

  const { data } = await supabase
    .from('ops_tech_receipts')
    .select(
      'id, public_url, submitted_by_name, amount, note, category, status, error_message, created_at',
    )
    .order('created_at', { ascending: false })
    .limit(100)

  return (
    <ReceiptsAdmin
      fuel={await review}
      initialEmail={qbEmail ?? ''}
      fromEmail={fromEmail}
      receipts={(data as AdminReceipt[] | null) ?? []}
    />
  )
}
