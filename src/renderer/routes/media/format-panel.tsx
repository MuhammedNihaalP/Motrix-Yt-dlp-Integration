import { ResizeIcon } from '@renderer/components/icons'
import { Switch } from '@renderer/components/ui/switch'
import { toast } from '@renderer/components/ui/toast'
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'

const key = 'motrix.media.formatSize.v1'
const sizeSchema = z.object({
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
})
type Size = z.infer<typeof sizeSchema>
type Bounds = { width: number; height: number; available: number; rtl: boolean }

function readSize(): Size | null {
  try {
    return (
      sizeSchema.safeParse(JSON.parse(localStorage.getItem(key) ?? 'null'))
        .data ?? null
    )
  } catch {
    // Storage can be unavailable in private browsing.
    return null
  }
}

export function useFormatSize() {
  const { t } = useTranslation()
  const [saved, setSaved] = useState(readSize)
  const [size, setSize] = useState<Size>(saved ?? {})
  function commit(next: Size, remember = saved !== null) {
    setSize(next)
    if (!remember && !saved) return
    try {
      if (remember) localStorage.setItem(key, JSON.stringify(next))
      else localStorage.removeItem(key)
      setSaved(remember ? next : null)
    } catch {
      toast.add({
        type: 'error',
        title: t('panel.dashboard.configure.saveFailed'),
      })
    }
  }
  return { size, remember: saved !== null, commit }
}

export function FormatPanel({
  children,
  actions,
  layout: { size, remember, commit },
}: {
  children: ReactNode
  actions: (handle: ReactNode) => ReactNode
  layout: ReturnType<typeof useFormatSize>
}) {
  const { t } = useTranslation()
  const rememberId = useId()
  const table = useRef<HTMLDivElement>(null)
  const actionRow = useRef<HTMLDivElement>(null)
  const [minWidth, setMinWidth] = useState(320)

  // Measure the status and buttons separately so wrapping never hides their combined width.
  useLayoutEffect(() => {
    const row = actionRow.current
    if (!row) return
    const parts = Array.from(row.children)
    const update = () => {
      const gap = Number.parseFloat(getComputedStyle(row).columnGap) || 0
      const width = parts.reduce(
        (sum, part) => sum + part.getBoundingClientRect().width,
        gap
      )
      setMinWidth(Math.max(320, Math.ceil(width)))
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    for (const part of parts) observer.observe(part)
    return () => observer.disconnect()
  }, [])

  const [preview, setPreview] = useState<Size>()
  const drag = useRef<{
    id: number
    x: number
    y: number
    next: Size
    bounds: Bounds
  } | null>(null)

  function measure(): Bounds {
    const el = table.current
    if (!el?.parentElement) throw new Error('Format table is not mounted')
    return {
      width: el.offsetWidth,
      height: el.offsetHeight,
      available: el.parentElement.clientWidth,
      rtl: getComputedStyle(el).direction === 'rtl',
    }
  }

  function resize(start: Bounds, dx: number, dy: number): Size {
    const width = start.width + (start.rtl ? -dx : dx)
    return {
      width:
        dx === 0
          ? size.width
          : width >= start.available
            ? undefined
            : Math.max(minWidth, width),
      height: dy === 0 ? size.height : Math.max(120, start.height + dy),
    }
  }

  const current = preview ?? size
  const width =
    current.width === undefined ? undefined : Math.max(minWidth, current.width)
  const label = t('mediaDownloads.resizeTable')
  return (
    <div className="flex min-h-0 flex-initial flex-col gap-3 pb-3">
      <div
        ref={table}
        className="@container flex min-h-0 max-w-full flex-initial flex-col"
        style={{ width, maxHeight: current.height }}
      >
        {children}
      </div>
      {/* The divider sits in the column gap, outside the clip when actions wrap. */}
      <footer
        className="flex max-w-full shrink-0 flex-wrap items-center gap-x-4 gap-y-2 overflow-x-clip [overflow-clip-margin:4px]"
        style={{ width }}
      >
        <label
          htmlFor={rememberId}
          className="flex items-center gap-1.5 text-xs text-muted-foreground"
        >
          <Switch
            id={rememberId}
            size="sm"
            checked={remember}
            onCheckedChange={(checked) => commit(size, checked)}
          />
          {t('mediaDownloads.rememberSize')}
        </label>
        <div
          ref={actionRow}
          className="relative flex min-w-0 flex-auto flex-wrap items-center justify-between gap-2 before:absolute before:-start-2 before:top-1/2 before:h-3.5 before:w-px before:-translate-y-1/2 before:bg-muted-foreground/60"
        >
          {actions(
            <button
              type="button"
              title={label}
              aria-label={label}
              className="group/resize absolute end-0 bottom-0 z-10 grid size-5 touch-none cursor-none place-items-center rounded-full text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring peer-disabled:text-neutral-800 dark:peer-disabled:text-neutral-950 peer-disabled:[&_svg]:text-white"
              onPointerDown={(event) => {
                if (event.button !== 0 || drag.current) return
                event.currentTarget.setPointerCapture(event.pointerId)
                drag.current = {
                  id: event.pointerId,
                  x: event.clientX,
                  y: event.clientY,
                  next: size,
                  bounds: measure(),
                }
              }}
              onPointerMove={(event) => {
                const start = drag.current
                if (!start || start.id !== event.pointerId) return
                const dx = Math.round(event.clientX - start.x)
                const dy = Math.round(event.clientY - start.y)
                start.next = resize(start.bounds, dx, dy)
                setPreview(start.next)
              }}
              onPointerUp={(event) => {
                const start = drag.current
                if (!start || start.id !== event.pointerId) return
                drag.current = null
                setPreview(undefined)
                commit(start.next)
              }}
              onPointerCancel={() => {
                drag.current = null
                setPreview(undefined)
              }}
              onLostPointerCapture={(event) => {
                if (drag.current?.id !== event.pointerId) return
                drag.current = null
                setPreview(undefined)
              }}
              onDoubleClick={() => commit({})}
              onKeyDown={(event) => {
                const dx =
                  event.key === 'ArrowRight'
                    ? 16
                    : event.key === 'ArrowLeft'
                      ? -16
                      : 0
                const dy =
                  event.key === 'ArrowDown'
                    ? 16
                    : event.key === 'ArrowUp'
                      ? -16
                      : 0
                if (!dx && !dy && event.key !== 'Enter' && event.key !== ' ')
                  return
                event.preventDefault()
                commit(dx || dy ? resize(measure(), dx, dy) : {})
              }}
            >
              <span
                aria-hidden
                className="pointer-events-none grid size-4 scale-[0.375] place-items-center rounded-full bg-current transition-transform group-hover/resize:scale-100 group-focus-visible/resize:scale-100 group-active/resize:scale-100 motion-reduce:transition-none"
              >
                <ResizeIcon
                  aria-hidden
                  className="size-3.5 text-primary opacity-0 group-hover/resize:opacity-100 group-focus-visible/resize:opacity-100 group-active/resize:opacity-100 rtl:-scale-x-100"
                />
              </span>
            </button>
          )}
        </div>
      </footer>
    </div>
  )
}
