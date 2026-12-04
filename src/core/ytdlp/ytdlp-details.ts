// Ported from cli.js: site name from the link, and the duration text.
const PLATFORMS: Array<{ hosts: string[]; label: string }> = [
  { hosts: ['youtube.com', 'youtu.be', 'music.youtube.com'], label: 'YouTube' },
  { hosts: ['x.com', 'twitter.com'], label: 'X / Twitter' },
  { hosts: ['instagram.com'], label: 'Instagram' },
  { hosts: ['threads.net', 'threads.com'], label: 'Threads' },
  { hosts: ['tiktok.com'], label: 'TikTok' },
  { hosts: ['vimeo.com'], label: 'Vimeo' },
  { hosts: ['twitch.tv'], label: 'Twitch' },
  { hosts: ['reddit.com'], label: 'Reddit' },
  { hosts: ['facebook.com', 'fb.watch'], label: 'Facebook' },
]

export function detectPlatformLabel(url: string): string {
  let hostname: string
  try {
    hostname = new URL(url).hostname.toLowerCase()
  } catch {
    return ''
  }
  for (const { hosts, label } of PLATFORMS) {
    if (hosts.some((h) => hostname === h || hostname.endsWith(`.${h}`))) {
      return label
    }
  }
  return hostname
}

export function formatDuration(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) {
    return ''
  }
  const s = Math.round(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m)
  const ss = String(sec).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

/** "YouTube · 37:09 · Channel name". Parts that are missing are left out. */
export function buildDetails(input: {
  url: string
  durationSec?: number
  uploader: string
}): string {
  return [
    detectPlatformLabel(input.url),
    formatDuration(input.durationSec),
    input.uploader,
  ]
    .filter(Boolean)
    .join('\u00A0\u00A0·\u00A0\u00A0')
}
