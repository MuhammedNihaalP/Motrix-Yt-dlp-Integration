import { onSettingsRefresh } from '@renderer/lib/settings-refresh'
import { transport } from '@renderer/lib/transport'
import { Events } from '@shared/protocol/events'
import { Queries } from '@shared/protocol/queries'
import { useEffect, useRef, useState } from 'react'
import { useTransportMirror } from './use-transport-mirror'

type Detection = 'ready' | 'missing' | 'failed' | 'incompatible'
interface ToolResults {
  ytdlp: Detection | 'disabled'
  ffmpeg: Detection | 'blocked'
}
type Tool = keyof ToolResults

const saved: Partial<ToolResults> = {}
const generation = { ytdlp: 0, ffmpeg: 0 }
let watching = false

function forget(tool: Tool) {
  delete saved[tool]
  generation[tool] += 1
}

export function forgetVideoToolStatus() {
  forget('ytdlp')
  forget('ffmpeg')
}

// Keep listening between visits, including while Settings is open.
function watchToolChanges() {
  if (watching) return
  watching = true
  transport.on(Events.MediaToolsChanged, forgetVideoToolStatus)
  transport.on(Events.FfmpegInstallStatusChanged, (status) => {
    if ((status as { phase?: string } | null)?.phase === 'installed')
      forget('ffmpeg')
  })
  transport.onConnectionChange?.((event) => {
    if (event.state === 'connected') forgetVideoToolStatus()
  })
  onSettingsRefresh(async () => forgetVideoToolStatus())
}

export function useMediaToolStatus<T extends Tool>(
  tool: T,
  detect: () => Promise<ToolResults[T]>,
  active = true,
  reuse = true
) {
  useEffect(watchToolChanges, [])
  const [status, setStatus] = useState<ToolResults[T] | 'checking' | 'failed'>(
    () => (active && reuse ? (saved[tool] ?? 'checking') : 'checking')
  )
  const { refresh } = useTransportMirror({
    events: [Events.MediaToolsChanged],
    refreshOnSettingsSave: true,
    refetchOnVisibility: true,
    load: async (stale) => {
      if (!active) {
        setStatus('checking')
        return
      }
      const previous = saved[tool]
      if (reuse && previous) {
        setStatus(previous)
        if (previous === 'ready') return
      }
      const request = ++generation[tool]
      try {
        const next = await detect()
        if (stale()) return
        if (request === generation[tool]) saved[tool] = next
        setStatus(next)
      } catch (error) {
        if (!stale()) {
          if (request === generation[tool]) forget(tool)
          setStatus('failed')
        }
        throw error
      }
    },
  })
  const wasActive = useRef(active)
  useEffect(() => {
    if (active !== wasActive.current) void refresh()
    wasActive.current = active
  }, [active, refresh])
  return {
    status,
    refresh: () => {
      forget(tool)
      return refresh()
    },
  }
}

async function detectYtdlp(): Promise<ToolResults['ytdlp']> {
  const result = (await transport.invoke(Queries.GetYtdlpDetection)) as {
    available: boolean
    failureReason?: 'unsupported' | 'failed'
    enabled: boolean
  }
  if (
    typeof result?.available !== 'boolean' ||
    typeof result.enabled !== 'boolean'
  )
    throw new Error('Tool status unavailable')
  if (result.available) return result.enabled ? 'ready' : 'disabled'
  if (result.failureReason === 'unsupported') return 'incompatible'
  return result.failureReason === 'failed' ? 'failed' : 'missing'
}

export function useVideoToolStatus(active: boolean, reuse = false) {
  return useMediaToolStatus('ytdlp', detectYtdlp, active, reuse)
}
