import { cookies } from 'next/headers'
import { requireAnyRole } from '@/lib/auth'
import {
  acceptProviderAuthorization,
  oauthPath,
  oauthProviders,
  type OAuthProvider,
} from '@/lib/publishing/authorization'
import { publishingPage } from '@/lib/publishing/shared'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ provider: string }> },
) {
  const back = new URL(publishingPage, 'https://sightings.sasquatchcarpet.com')
  const owner = await requireAnyRole(['owner']).catch(() => null)
  const { provider } = await params
  if (
    !owner ||
    owner.role !== 'owner' ||
    !oauthProviders.includes(provider as OAuthProvider)
  ) {
    return Response.json({ error: 'Owner access required.' }, { status: 403 })
  }
  const query = new URL(request.url).searchParams
  const jar = await cookies()
  const cookie = `sightings_publish_${provider}`
  const expected = jar.get(cookie)?.value
  jar.set(cookie, '', {
    maxAge: 0,
    path: `${oauthPath}/${provider}`,
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
  })
  const code = query.get('code'),
    state = query.get('state')
  try {
    if (!code || !state || !expected || expected !== `${owner.id}.${state}`)
      throw new Error('Authorization expired.')
    await acceptProviderAuthorization(provider as OAuthProvider, code, owner.id)
    back.searchParams.set('connection', 'authorized')
  } catch {
    back.searchParams.set('connection', 'failed')
  }
  return Response.redirect(back, 303)
}
