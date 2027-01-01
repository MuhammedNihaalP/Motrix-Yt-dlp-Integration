import type { MediaFormat } from '@shared/schemas/media-format'

export type VideoView = 'recommended' | 'mp4' | 'webm' | 'all'

function compatibility(row: MediaFormat) {
  const codec = row.videoCodec?.split('.')[0].toLowerCase()
  if (codec === 'avc1' || codec === 'h264') return 3
  if (codec === 'vp9' || codec === 'vp09') return 2
  return codec ? 1 : 0
}

function compare(a: MediaFormat, b: MediaFormat) {
  return (
    Number(!!a.videoOnly) - Number(!!b.videoOnly) ||
    (b.fps ?? 0) - (a.fps ?? 0) ||
    Number(!!b.hdr) - Number(!!a.hdr) ||
    compatibility(b) - compatibility(a) ||
    (b.bitrate ?? 0) - (a.bitrate ?? 0) ||
    Number(!!a.requiresFfmpeg) - Number(!!b.requiresFfmpeg)
  )
}

export function videoRows(
  rows: MediaFormat[],
  view: VideoView,
  selected: string[]
) {
  if (view === 'all') return rows
  const best = new Map<string, MediaFormat>()
  for (const row of rows) {
    if (view !== 'recommended' && (row.sourceExt ?? row.ext) !== view) continue
    const group = row.height
      ? `${row.entry?.index ?? 0}:${row.height}`
      : row.key
    const current = best.get(group)
    if (!current || compare(row, current) < 0) best.set(group, row)
  }
  // Never hide a checked output or replace its exact format key when switching views.
  const visible = new Set([
    ...selected,
    ...Array.from(best.values(), (row) => row.key),
  ])
  return rows.filter((row) => visible.has(row.key))
}

export function nextVideoView(
  sources: Set<string>,
  active: string | undefined,
  allowAll: boolean
): VideoView | undefined {
  const cycle: VideoView[] = []
  if (sources.has('mp4')) cycle.push('mp4')
  if (sources.has('webm')) cycle.push('webm')
  if (!cycle.length) cycle.push('recommended')
  if (allowAll) cycle.push('all')
  if (cycle.length < 2) return
  const index = cycle.findIndex((view) => view === active)
  return cycle[(index + 1) % cycle.length]
}
