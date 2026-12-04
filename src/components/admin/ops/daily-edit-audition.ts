import { useEffect, useRef, useState, type RefObject } from 'react'
import { EDIT_FPS } from '@/lib/daily-edit/framing'
import type { cutPlaybackRanges } from '@/lib/daily-edit/shot-timeline'

type Ranges = ReturnType<typeof cutPlaybackRanges>

export function useCutAudition(
  player: RefObject<HTMLVideoElement | null>,
  setPlayerTime: (time: number) => void,
) {
  const session = useRef<{
    ranges: Ranges
    index: number
    frame?: number
  } | null>(null)
  const [active, setActive] = useState(false)

  function stop() {
    const current = session.current
    if (!current) return
    session.current = null
    const video = player.current
    if (current.frame !== undefined)
      video?.cancelVideoFrameCallback(current.frame)
    video?.pause()
    setActive(false)
  }

  function advance(time: number) {
    const current = session.current
    const video = player.current
    if (!current || !video || video.seeking) return
    const range = current.ranges[current.index]!
    if (time + 0.5 / EDIT_FPS < range.end) return
    const next = current.ranges[current.index + 1]
    if (!next) {
      stop()
      return
    }
    current.index++
    setPlayerTime(next.start)
  }

  function start(ranges: Ranges) {
    const video = player.current
    if (!video || !ranges.length) return
    stop()
    const current: NonNullable<typeof session.current> = { ranges, index: 0 }
    session.current = current
    setPlayerTime(ranges[0]!.start)
    setActive(true)
    if (typeof video.requestVideoFrameCallback === 'function') {
      const frame: VideoFrameRequestCallback = (_, { mediaTime }) => {
        if (session.current !== current) return
        advance(mediaTime)
        if (session.current === current)
          current.frame = video.requestVideoFrameCallback(frame)
      }
      current.frame = video.requestVideoFrameCallback(frame)
    }
    void video.play().catch(() => {
      if (session.current === current) stop()
    })
  }

  useEffect(() => {
    const video = player.current
    return () => {
      const frame = session.current?.frame
      if (frame !== undefined) video?.cancelVideoFrameCallback(frame)
      session.current = null
    }
  }, [player])

  return { active, start, stop, advance }
}
