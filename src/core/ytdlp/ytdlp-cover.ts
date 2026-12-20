import { fetchCover } from '@core/media/media-draft-previews'
import type { YtdlpInfo } from './ytdlp-choices'
import { detectPlatformLabel } from './ytdlp-details'

// Sites with tall or square pictures. Nothing is fetched for them.
const BLOCKED_SITES = new Set([
  'Instagram',
  'TikTok',
  'Threads',
  'Pinterest',
  'Douyin',
  'Xiaohongshu',
])

// Longest wait for the picture. The search table never waits longer.
const COVER_WAIT_MS = 3000

// A wide picture: 16:9 is 1.78, 4:3 is 1.33.
const MIN_RATIO = 1.3
const MAX_RATIO = 2.5
// Wide enough to look sharp, small enough to stay a small file.
const GOOD_WIDTH = 320

interface Thumb {
  url: string
  width: number
  height: number
}

function isSized(value: unknown): value is Thumb {
  if (!value || typeof value !== 'object') return false
  const t = value as Record<string, unknown>
  return (
    typeof t.url === 'string' &&
    typeof t.width === 'number' &&
    typeof t.height === 'number' &&
    t.height > 0
  )
}

function isWide(t: Thumb): boolean {
  const ratio = t.width / t.height
  return ratio >= MIN_RATIO && ratio <= MAX_RATIO
}

// yt-dlp sent sizes: use a wide picture only, and fetch nothing if none is
// wide. yt-dlp sent no sizes: use its default thumbnail. The window checks
// the shape of that one after it loads.
function chooseLink(info: YtdlpInfo): string | undefined {
  const list: unknown[] = Array.isArray(info.thumbnails) ? info.thumbnails : []
  const sized = list.filter(isSized)
  if (sized.length > 0) {
    const wide = sized.filter(isWide).sort((a, b) => a.width - b.width)
    const pick = wide.find((t) => t.width >= GOOD_WIDTH) ?? wide.at(-1)
    return pick?.url
  }
  return typeof info.thumbnail === 'string' ? info.thumbnail : undefined
}

/**
 * A picture as a data: link, or undefined. It never throws.
 * The link comes from the website, so upstream's fetchCover does the safe part:
 * https only, public servers only, no redirects, no cookies, 256 KB at most,
 * and the bytes must be a real jpeg, png or webp.
 */
export async function pickCover(
  info: YtdlpInfo,
  pageUrl: string,
  proxy: string
): Promise<string | undefined> {
  try {
    if (BLOCKED_SITES.has(detectPlatformLabel(pageUrl))) return undefined
    const link = chooseLink(info)
    if (!link) return undefined
    const picture = await fetchCover(
      new URL(link),
      proxy.trim() || undefined,
      AbortSignal.timeout(COVER_WAIT_MS)
    )
    return picture ?? undefined
  } catch (error) {
    return undefined
  }
}
