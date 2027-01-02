'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

export function CodexProgressRefresh() {
  const router = useRouter()

  useEffect(() => {
    function refresh() {
      if (!document.hidden) router.refresh()
    }
    const interval = window.setInterval(refresh, 12_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [router])

  return null
}
