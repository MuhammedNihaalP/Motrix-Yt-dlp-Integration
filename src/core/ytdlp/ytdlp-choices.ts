import type { YtdlpRow } from '@shared/schemas/ytdlp'

export interface YtdlpFormat {
  format_id?: string
  ext?: string
  vcodec?: string
  acodec?: string
  height?: number | null
  tbr?: number | null
  abr?: number | null
  filesize?: number | null
  filesize_approx?: number | null
  protocol?: string
  url?: string
  http_headers?: Record<string, string>
}

export interface YtdlpInfo {
  title?: unknown
  duration?: number | null
  extractor_key?: unknown
  formats?: unknown
}

export interface Choice {
  row: YtdlpRow
  /** Streams whose exact size can be checked. Set only when the plan is pinned. */
  streams?: YtdlpFormat[]
}

const MAX_VIDEO_CHOICES = 8

export function isDirectStream(f: YtdlpFormat): boolean {
  return !/m3u8|dash|f4m|ism/i.test(`${f.protocol ?? ''} ${f.url ?? ''}`)
}

function scoreVideo(f: YtdlpFormat): number {
  let score = f.tbr ?? 0
  if (f.ext === 'mp4') score += 1e4
  if (f.vcodec?.startsWith('avc')) score += 5e3
  return score
}

export function codecName(vcodec: string | undefined): string {
  const c = (vcodec ?? '').toLowerCase()
  if (c.startsWith('avc')) return 'H.264'
  if (c.startsWith('hev') || c.startsWith('hvc')) return 'H.265'
  if (c.startsWith('vp09') || c.startsWith('vp9')) return 'VP9'
  if (c.startsWith('vp8')) return 'VP8'
  if (c.startsWith('av01') || c === 'av1') return 'AV1'
  return ''
}

function codecLabel(container: string, vcodec: string | undefined): string {
  const name = codecName(vcodec)
  return name ? `${container} · ${name}` : container
}

function getFormats(info: YtdlpInfo): YtdlpFormat[] {
  return Array.isArray(info.formats)
    ? (info.formats as unknown[]).filter(
        (f): f is YtdlpFormat => Boolean(f) && typeof f === 'object'
      )
    : []
}

function makeBytesOf(info: YtdlpInfo) {
  return (f: YtdlpFormat | undefined): number => {
    if (!f) return 0
    const direct = f.filesize ?? f.filesize_approx
    if (direct) return direct
    return f.tbr && info.duration ? Math.round(f.tbr * 125 * info.duration) : 0
  }
}

const byAbr = (a: YtdlpFormat, b: YtdlpFormat) =>
  (b.abr ?? b.tbr ?? 0) - (a.abr ?? a.tbr ?? 0)

function audioOnlyOf(formats: YtdlpFormat[]): YtdlpFormat[] {
  return formats.filter(
    (f) =>
      Boolean(f.acodec) &&
      f.acodec !== 'none' &&
      (!f.vcodec || f.vcodec === 'none')
  )
}

/** Video rows for one mode. The webm list is empty when YouTube has no webm pair. */
export function buildVideoChoices(
  info: YtdlpInfo,
  mode: 'mp4' | 'webm',
  youtube: boolean
): Choice[] {
  const formats = getFormats(info)
  const bytesOf = makeBytesOf(info)
  const audioOnly = audioOnlyOf(formats)
  const bestAudio = [...audioOnly].sort(byAbr)[0]
  const audioSize = bytesOf(bestAudio) || undefined
  const webmAudio = audioOnly.filter((f) => f.ext === 'webm')
  const bestWebmAudio = [...webmAudio].sort(byAbr)[0]
  const bestM4a = [...audioOnly.filter((f) => f.ext === 'm4a')].sort(byAbr)[0]
  const videos = formats.filter(
    (f) => Boolean(f.vcodec) && f.vcodec !== 'none' && Boolean(f.height)
  )
  const webmVideos =
    youtube && mode === 'webm' ? videos.filter((f) => f.ext === 'webm') : []
  const useWebm = webmVideos.length > 0 && webmAudio.length > 0
  if (mode === 'webm' && !useWebm) return []

  const pool = useWebm ? webmVideos : videos
  const heights = [...new Set(pool.map((f) => f.height as number))].sort(
    (a, b) => b - a
  )
  const choices: Choice[] = []
  for (const height of heights.slice(0, MAX_VIDEO_CHOICES)) {
    const all = pool.filter((f) => f.height === height)
    const mp4s =
      youtube && !useWebm && bestM4a ? all.filter((f) => f.ext === 'mp4') : []
    const directMp4s = mp4s.filter(isDirectStream)
    const candidates =
      directMp4s.length > 0 ? directMp4s : mp4s.length > 0 ? mp4s : all
    const best = [...candidates].sort((a, b) =>
      useWebm ? (b.tbr ?? 0) - (a.tbr ?? 0) : scoreVideo(b) - scoreVideo(a)
    )[0]
    if (!best) continue
    const muxed = Boolean(best.acodec) && best.acodec !== 'none'
    const audioStream = useWebm
      ? bestWebmAudio
      : mp4s.length > 0
        ? bestM4a
        : undefined
    const pinned =
      Boolean(best.format_id) &&
      (muxed || Boolean(audioStream?.format_id)) &&
      (useWebm || mp4s.length > 0)
    const audioBytes = audioStream ? bytesOf(audioStream) : audioSize
    const size =
      (bytesOf(best) || Math.max(0, ...candidates.map(bytesOf))) +
      (muxed ? 0 : (audioBytes ?? 0))
    const container = useWebm ? 'webm' : 'mp4'
    choices.push({
      row: {
        id: `v-${height}`,
        kind: 'video',
        height,
        codec: codecLabel(container, best.vcodec),
        size: size > 0 ? size : null,
        sizeExact: false,
      },
      streams: pinned
        ? muxed || !audioStream
          ? [best]
          : [best, audioStream]
        : undefined,
    })
  }
  if (choices.length === 0 && mode === 'mp4') {
    choices.push({
      row: {
        id: 'v-best',
        kind: 'video',
        height: null,
        codec: 'mp4',
        size: null,
        sizeExact: false,
      },
    })
  }
  return choices
}

/** Opus first (YouTube only), then mp3. Same rows in mp4 and webm mode. */
export function buildAudioChoices(info: YtdlpInfo, youtube: boolean): Choice[] {
  const formats = getFormats(info)
  const bytesOf = makeBytesOf(info)
  const audioOnly = audioOnlyOf(formats)
  const bestAudio = [...audioOnly].sort(byAbr)[0]
  const audioSize = bytesOf(bestAudio)
  const bestWebmAudio = [...audioOnly.filter((f) => f.ext === 'webm')].sort(
    byAbr
  )[0]
  const choices: Choice[] = []
  if (youtube) {
    const bestOpus =
      [...audioOnly.filter((f) => f.acodec === 'opus')].sort(byAbr)[0] ??
      bestWebmAudio
    if (bestOpus) {
      const bytes = bytesOf(bestOpus)
      choices.push({
        row: {
          id: 'a-opus',
          kind: 'audio',
          height: null,
          codec: 'opus',
          size: bytes > 0 ? bytes : null,
          sizeExact: false,
        },
        streams: bestOpus.format_id ? [bestOpus] : undefined,
      })
    }
  }
  choices.push({
    row: {
      id: 'a-mp3',
      kind: 'audio',
      height: null,
      codec: 'mp3',
      size: audioSize > 0 ? audioSize : null,
      sizeExact: false,
    },
  })
  return choices
}
