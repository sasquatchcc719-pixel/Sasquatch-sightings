import { randomBytes } from 'node:crypto'
import { cookies } from 'next/headers'
import { requireAnyRole } from '@/lib/auth'
import {
  canAuthorize,
  oauthPath,
  oauthProviders,
  providerConsentUrl,
  type OAuthProvider,
} from '@/lib/publishing/authorization'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ provider: string }> },
) {
  const owner = await requireAnyRole(['owner']).catch(() => null)
  if (
    !owner ||
    owner.role !== 'owner' ||
    request.headers.get('origin') !== 'https://sightings.sasquatchcarpet.com'
  ) {
    return Response.json({ error: 'Owner access required.' }, { status: 403 })
  }
  const { provider } = await params
  if (
    !oauthProviders.includes(provider as OAuthProvider) ||
    !canAuthorize(provider as OAuthProvider)
  ) {
    return Response.json(
      { error: 'The provider app is unavailable.' },
      { status: 503 },
    )
  }
  const state = randomBytes(32).toString('base64url')
  const jar = await cookies()
  jar.set(`sightings_publish_${provider}`, `${owner.id}.${state}`, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    maxAge: 600,
    path: `${oauthPath}/${provider}`,
  })
  return Response.redirect(
    providerConsentUrl(provider as OAuthProvider, state),
    303,
  )
}
