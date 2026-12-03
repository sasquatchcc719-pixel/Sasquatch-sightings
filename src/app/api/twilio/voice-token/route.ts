import { NextResponse } from 'next/server'
import { getUserWithRole } from '@/lib/auth'
import { voiceConfig } from '@/lib/twilio/voice-config'
import twilio from 'twilio'

const { AccessToken } = twilio.jwt

export async function POST() {
  try {
    const { user, role } = await getUserWithRole()
    if (!user || (role !== 'admin' && role !== 'owner')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const config = voiceConfig()
    if (!config) {
      return NextResponse.json(
        {
          error:
            'Voice calling not configured. Set TWILIO_API_KEY_SID, TWILIO_API_KEY_SECRET, and TWILIO_TWIML_APP_SID.',
        },
        { status: 500 },
      )
    }
    const { accountSid, apiKeySid, apiKeySecret, twimlAppSid } = config

    const identity = 'admin_charles'

    const token = new AccessToken(accountSid, apiKeySid, apiKeySecret, {
      identity,
      ttl: 3600,
    })

    const voiceGrant = new AccessToken.VoiceGrant({
      outgoingApplicationSid: twimlAppSid,
      incomingAllow: true,
    })
    token.addGrant(voiceGrant)

    return NextResponse.json({ token: token.toJwt(), identity })
  } catch (error) {
    console.error('[voice-token] Error:', error)
    return NextResponse.json(
      { error: 'Failed to generate voice token' },
      { status: 500 },
    )
  }
}
