import { NextRequest, NextResponse } from 'next/server'
import { generatePublicJobDescription } from '@/lib/job-description'
import { createClient } from '@/supabase/server'

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { serviceType, neighborhood, city, rooms, notes, month, hours } =
      await request.json()

    if (typeof serviceType !== 'string' || !serviceType.trim() ||
        typeof city !== 'string' || !city.trim()) {
      return NextResponse.json(
        { error: 'Service type and city are required' },
        { status: 400 },
      )
    }

    if (notes != null && (typeof notes !== 'string' || notes.length > 8000)) {
      return NextResponse.json({ error: 'Invalid field notes' }, { status: 400 })
    }

    const description = await generatePublicJobDescription({
      serviceType, city, neighborhood, rooms, notes, month, hours,
    })
    return NextResponse.json({ description })
  } catch (error) {
    console.error('AI description generation failed:', error instanceof Error ? error.name : 'unknown')
    return NextResponse.json(
      { error: 'Failed to generate description' },
      { status: 500 },
    )
  }
}
