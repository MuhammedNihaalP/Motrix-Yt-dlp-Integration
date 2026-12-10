// ready: false = listed, but the Yt-dlp tab cannot download it yet (5c).
const YTDLP_SOURCES = [
  { host: 'youtube.com', ready: true },
  { host: 'youtu.be', ready: true },
  { host: 'youtube-nocookie.com', ready: true },
  { host: 'x.com', ready: false },
  { host: 'twitter.com', ready: false },
  { host: 'instagram.com', ready: true },
  { host: 'threads.net', ready: false },
  { host: 'threads.com', ready: false },
  { host: 'tiktok.com', ready: false },
  // 5c: ready is true only after the site is tested.
  { host: 'dailymotion.com', ready: true },
  { host: 'dai.ly', ready: true },
  { host: 'ted.com', ready: true },
]

/** A link the Yt-dlp tab can really download. */
export function isYtdlpSourceLink(link: string): boolean {
  try {
    const u = new URL(link.trim())
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
    const host = u.hostname.toLowerCase()
    return YTDLP_SOURCES.some(
      (s) => s.ready && (host === s.host || host.endsWith(`.${s.host}`))
    )
  } catch {
    return false
  }
}

export function hasYtdlpSourceLink(text: string): boolean {
  return text.split('\n').some((line) => isYtdlpSourceLink(line))
}
