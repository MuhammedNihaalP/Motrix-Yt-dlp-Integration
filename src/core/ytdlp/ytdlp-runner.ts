import { type ChildProcess, execFile, spawn } from 'node:child_process'
import path from 'node:path'
import {
  type MediaCatalog,
  mediaLanguageSchema,
} from '@shared/schemas/media-selection'
import type { YtdlpSearchResult } from '@shared/schemas/ytdlp'
import {
  buildAudioChoices,
  buildOtherChoices,
  buildVideoChoices,
  type Choice,
  type YtdlpInfo,
} from './ytdlp-choices'
import { pickCover } from './ytdlp-cover'
import { buildDetails, formatDuration } from './ytdlp-details'
import { saveYtdlpSearch } from './ytdlp-session-store'
import { refineSizes } from './ytdlp-sizes'

const SEARCH_TIMEOUT_MS = 30_000
const MAX_OUTPUT_CHARS = 64 * 1024 * 1024

// Text from outside (titles, errors) must not carry control characters.
export function cleanText(value: unknown): string {
  if (value === null || value === undefined) return ''
  let out = ''
  let lastWasBreak = false
  for (const ch of String(value)) {
    const c = ch.codePointAt(0) ?? 0
    if (c === 0x0a || c === 0x0d || c === 0x09) {
      if (!lastWasBreak) out += ' '
      lastWasBreak = true
      continue
    }
    lastWasBreak = false
    const bad =
      c <= 0x1f ||
      (c >= 0x7f && c <= 0x9f) ||
      c === 0x2028 ||
      c === 0x2029 ||
      c === 0x200e ||
      c === 0x200f ||
      (c >= 0x202a && c <= 0x202e) ||
      (c >= 0x2066 && c <= 0x2069)
    out += bad ? '?' : ch
  }
  return out
}

export function cleanYtDlpError(stderr: string): string {
  const lines = stderr.split('\n').map((l) => l.trim())
  const last = lines.filter((l) => l.startsWith('ERROR:')).at(-1)
  if (last) return last.replace(/^ERROR:\s*(\[[^\]]+\]\s*)?/, '')
  // Option mistakes (for example an unknown browser name) are printed as
  // "yt-dlp: error: ...", without the ERROR: prefix.
  const usage = lines.filter((l) => /^\S+: error: /.test(l)).at(-1)
  return usage ? usage.replace(/^\S+: error:\s*/, '') : ''
}

export function isProbablyUrl(input: string): boolean {
  try {
    const u = new URL(input.trim())
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

// Cookies setting: a path ending in .txt is a cookies file; anything else is a
// browser name (firefox, chrome, edge...). Empty means off. The "=" form keeps
// the value as one argument, so it can never be read as another option.
export function cookieArgs(raw: string | undefined): string[] {
  const value = (raw ?? '').trim().replace(/^"(.*)"$/, '$1')
  if (!value || value.includes('\0')) return []
  return /\.txt$/i.test(value)
    ? [`--cookies=${value}`]
    : [`--cookies-from-browser=${value}`]
}

// Proxy URL for yt-dlp. Same "=" form as the cookies: always one argument.
export function proxyArgs(raw: string | undefined): string[] {
  const value = (raw ?? '').trim()
  return value && !value.includes('\0') ? [`--proxy=${value}`] : []
}

// yt-dlp.exe starts helper processes on Windows, so end the whole tree.
export function killTree(child: ChildProcess): void {
  if (!child.pid) return
  try {
    if (process.platform === 'win32') {
      const taskkill = path.join(
        process.env.SystemRoot ?? 'C:\\Windows',
        'System32',
        'taskkill.exe'
      )
      execFile(
        taskkill,
        ['/PID', String(child.pid), '/T', '/F'],
        { windowsHide: true },
        () => {}
      )
    } else {
      child.kill('SIGTERM')
    }
  } catch {
    // process already gone
  }
}

const READ_FAILED: YtdlpSearchResult = {
  ok: false,
  reason: 'failed',
  message: 'Could not read video info from yt-dlp.',
}

// A video row is shown when the engine can download it (a video stream and an
// audio stream, YouTube) or when yt-dlp.exe can download it itself (5c).
const isDownloadable = (c: Choice): boolean =>
  c.streams?.length === 2 || Boolean(c.direct)

// YouTube: only opus (one stream). Other sites: mp3 through yt-dlp.exe.
const isDownloadableAudio = (c: Choice): boolean =>
  c.streams?.length === 1 || Boolean(c.direct)

const MAX_SUBTITLE_TRACKS = 300

// yt-dlp lists tracks as { "en": [{ ext, url, name }] }.
function subtitleTracks(
  raw: unknown,
  automatic: boolean
): MediaCatalog['subtitles'] {
  if (!raw || typeof raw !== 'object') return []
  const out: MediaCatalog['subtitles'] = []
  for (const [language, entries] of Object.entries(
    raw as Record<string, unknown>
  )) {
    // live_chat is not a subtitle. Odd ids would not pass the schema.
    if (
      language === 'live_chat' ||
      language === 'all' ||
      !mediaLanguageSchema.safeParse(language).success ||
      !Array.isArray(entries) ||
      entries.length === 0
    )
      continue
    const rawName = (entries[0] as { name?: unknown } | undefined)?.name
    const name = cleanText(rawName).trim().slice(0, 160) || language
    out.push({
      key: `${automatic ? 'a' : 'm'}:${language}`,
      language,
      name,
      automatic,
      ext: 'vtt',
    })
  }
  return out
    .sort((a, b) => a.language.localeCompare(b.language))
    .slice(0, MAX_SUBTITLE_TRACKS)
}

async function buildResult(
  stdout: string,
  url: string,
  proxy = ''
): Promise<YtdlpSearchResult> {
  let info: YtdlpInfo
  try {
    info = JSON.parse(stdout) as YtdlpInfo
  } catch {
    return READ_FAILED
  }
  if (!info || typeof info !== 'object') return READ_FAILED

  const youtube =
    typeof info.extractor_key === 'string' &&
    info.extractor_key.toLowerCase().startsWith('youtube')
  const other = youtube ? null : buildOtherChoices(info)
  const mp4 = (
    other ? other.video : buildVideoChoices(info, 'mp4', true)
  ).filter(isDownloadable)
  const webm = youtube
    ? buildVideoChoices(info, 'webm', youtube).filter(isDownloadable)
    : []
  const audio = (other ? other.audio : buildAudioChoices(info, true)).filter(
    isDownloadableAudio
  )
  const all: Choice[] = [...mp4, ...webm, ...audio]
  // The size check and the picture run at the same time.
  const [refined, thumbnail] = await Promise.all([
    youtube && !proxy ? refineSizes(all) : Promise.resolve(all),
    pickCover(info, url, proxy),
  ])
  // Keep our own stream list and direct plan. Only the size comes from the size check.
  const merged: Choice[] = all.map((c, i) => ({
    ...c,
    row: refined[i]?.row ?? c.row,
  }))
  const mp4Rows = merged.slice(0, mp4.length)
  const webmRows = merged.slice(mp4.length, mp4.length + webm.length)
  const audioRows = merged.slice(mp4.length + webm.length)
  const title = cleanText(info.title) || '(no title)'
  const durationSec =
    typeof info.duration === 'number' ? info.duration : undefined
  // `uploader` may not be in the YtdlpInfo type (not confirmed), so read it loosely.
  const uploader = cleanText(
    (info as unknown as { uploader?: unknown }).uploader
  ).trim()
  const subtitles = [
    ...subtitleTracks(info.subtitles, false),
    ...subtitleTracks(info.automatic_captions, true),
  ]
  const searchId = saveYtdlpSearch({
    title,
    url,
    durationSec,
    mp4: mp4Rows,
    webm: webmRows,
    audio: audioRows,
    ...(subtitles.length > 0 ? { subtitles } : {}),
  })
  return {
    ok: true,
    searchId,
    title,
    details: buildDetails({ url, durationSec, uploader }),
    ...(thumbnail
      ? {
          thumbnail,
          duration: formatDuration(durationSec),
          shortDetails: buildDetails({ url, uploader }),
        }
      : {}),
    ...(subtitles.length > 0 ? { subtitles } : {}),
    youtube,
    mp4: mp4Rows.map((c) => c.row),
    webm: webmRows.map((c) => c.row),
    audio: audioRows.map((c) => c.row),
  }
}

export function searchYtdlp(
  binaryPath: string,
  rawUrl: string,
  cookies = '',
  proxy = ''
): Promise<YtdlpSearchResult> {
  const exe = binaryPath.trim().replace(/^"(.*)"$/, '$1')
  if (!exe) return Promise.resolve({ ok: false, reason: 'no-path' })
  const url = rawUrl.trim()
  if (!isProbablyUrl(url))
    return Promise.resolve({ ok: false, reason: 'bad-url' })

  return new Promise((resolve) => {
    let settled = false
    let timer: NodeJS.Timeout | undefined
    let out = ''
    let stderr = ''

    const finish = (result: YtdlpSearchResult) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve(result)
    }

    let child: ChildProcess
    try {
      // No shell: the program comes only from the setting, the link is one argument.
      child = spawn(
        exe,
        [
          '--ignore-config',
          '--no-plugin-dirs',
          '-J',
          '--no-playlist',
          '--no-warnings',
          ...cookieArgs(cookies),
          ...proxyArgs(proxy),
          url,
        ],
        { windowsHide: true }
      )
    } catch (error) {
      finish({
        ok: false,
        reason: 'failed',
        message: cleanText((error as Error).message),
      })
      return
    }

    timer = setTimeout(() => {
      killTree(child)
      finish({ ok: false, reason: 'timeout' })
    }, SEARCH_TIMEOUT_MS)

    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      out += chunk
      if (out.length > MAX_OUTPUT_CHARS) {
        killTree(child)
        finish({ ok: false, reason: 'failed', message: 'Output too large.' })
      }
    })
    child.stderr?.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-65536)
    })
    child.on('error', (error: NodeJS.ErrnoException) => {
      finish(
        error.code === 'ENOENT'
          ? { ok: false, reason: 'not-found' }
          : { ok: false, reason: 'failed', message: cleanText(error.message) }
      )
    })
    child.on('close', (code) => {
      // yt-dlp is finished: stop its timer so it can never hit a reused process id.
      if (timer) clearTimeout(timer)
      if (settled) return
      if (code !== 0) {
        finish({
          ok: false,
          reason: 'failed',
          message:
            cleanText(cleanYtDlpError(stderr)) ||
            `yt-dlp exited with code ${code}`,
        })
        return
      }
      void buildResult(out, url, proxy).then(finish, () => finish(READ_FAILED))
    })
  })
}
