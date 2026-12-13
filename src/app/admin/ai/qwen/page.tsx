import { redirect } from 'next/navigation'
import { getUserWithRole } from '@/lib/auth'
import { QwenWorkspace } from './qwen-workspace'

export default async function QwenPage() {
  const { user, role } = await getUserWithRole()
  if (!user || role !== 'owner') redirect('/admin')
  return <QwenWorkspace key={user.id} ownerId={user.id} />
}
