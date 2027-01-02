import type { MediaFormat } from '@shared/schemas/media-format'

const containers = {
  video: ['mp4', 'webm'],
  audio: ['m4a', 'webm', 'mp3'],
} as const

type Kind = MediaFormat['kind']
export type FormatView =
  'recommended' | 'all' | (typeof containers)[Kind][number]

function groupKey(row: MediaFormat) {
  const entry = row.entry?.index ?? 0
  if (row.kind === 'audio')
    return `${entry}:${row.language?.toLowerCase() ?? ''}`
  return row.height ? `${entry}:${row.height}` : row.key
}

function compatibility(row: MediaFormat) {
  const codec = row.videoCodec?.split('.')[0].toLowerCase()
  if (codec === 'avc1' || codec === 'h264') return 3
  if (codec === 'vp9' || codec === 'vp09') return 2
  return codec ? 1 : 0
}

function directMp4(row: MediaFormat) {
  return row.directHttps && (row.sourceExt ?? row.ext) === 'mp4' ? 1 : 0
}

function compare(a: MediaFormat, b: MediaFormat) {
  if (a.kind === 'audio')
    return (
      (b.bitrate ?? 0) - (a.bitrate ?? 0) ||
      Number(!!a.requiresFfmpeg) - Number(!!b.requiresFfmpeg)
    )
  return (
    Number(!!a.videoOnly) - Number(!!b.videoOnly) ||
    (b.fps ?? 0) - (a.fps ?? 0) ||
    Number(!!b.hdr) - Number(!!a.hdr) ||
    directMp4(b) - directMp4(a) ||
    compatibility(b) - compatibility(a) ||
    (b.bitrate ?? 0) - (a.bitrate ?? 0) ||
    Number(!!a.requiresFfmpeg) - Number(!!b.requiresFfmpeg)
  )
}

export function formatRows(
  rows: MediaFormat[],
  view: FormatView,
  selected: string[]
) {
  if (view === 'all') return rows
  const best = new Map<string, MediaFormat>()
  for (const row of rows) {
    if (view !== 'recommended' && (row.sourceExt ?? row.ext) !== view) continue
    const group = groupKey(row)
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

export function nextFormatView(
  kind: Kind,
  sources: Set<string>,
  active: string | undefined,
  allowAll: boolean
): FormatView | undefined {
  const cycle: FormatView[] = containers[kind].filter((ext) => sources.has(ext))
  if (
    kind === 'audio' &&
    (!cycle.length ||
      (cycle.length === 1 && cycle[0] === 'mp3' && sources.size > 1))
  )
    cycle.unshift('recommended')
  if (!cycle.length || (cycle.length === 1 && !allowAll)) return
  if (allowAll) cycle.push('all')
  const index = cycle.findIndex((view) => view === (active ?? 'recommended'))
  return cycle[(index + 1) % cycle.length]
}
