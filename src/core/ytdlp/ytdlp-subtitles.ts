import { type ChildProcess, spawn } from 'node:child_process'
import path from 'node:path'
import { getLogger } from '@core/logger'
import type { YtdlpDownloadDeps } from './ytdlp-download'
import {
  cleanText,
  cleanYtDlpError,
  cookieArgs,
  killTree,
  proxyArgs,
} from './ytdlp-runner'

const log = getLogger('ytdlp-subtitles')
const TIMEOUT_MS = 90_000

export interface SubtitleJob {
  exe: string
  pageUrl: string
  saveDir: string
  /** The video file name. The subtitle gets the same name, without the extension. */
  finalName: string
  tracks: Array<{ language: string; automatic: boolean }>
  cookies?: string
  proxy?: string
}

function buildSubtitleArgs(job: SubtitleJob): string[] {
  const stem = job.finalName.replace(/\.[^.]+$/, '')
  const langs = [...new Set(job.tracks.map((t) => t.language))]
  const args = [
    '--ignore-config',
    '--no-plugin-dirs',
    '--no-playlist',
    '--skip-download',
  ]
  if (job.tracks.some((t) => !t.automatic)) args.push('--write-subs')
  if (job.tracks.some((t) => t.automatic)) args.push('--write-auto-subs')
  args.push(
    `--sub-langs=${langs.join(',')}`,
    '--sub-format',
    'vtt/best',
    ...cookieArgs(job.cookies),
    ...proxyArgs(job.proxy),
    '-o',
    `${path.join(job.saveDir, stem).replace(/%/g, '%%')}.%(ext)s`,
    '--',
    job.pageUrl
  )
  return args
}

/** Runs yt-dlp.exe for the subtitle files. Never rejects: a problem is only logged. */
export function downloadSubtitles(job: SubtitleJob): Promise<void> {
  return new Promise((resolve) => {
    let stderr = ''
    let child: ChildProcess
    try {
      child = spawn(job.exe, buildSubtitleArgs(job), { windowsHide: true })
    } catch (error) {
      log.warn({ err: error }, 'subtitle download could not start')
      resolve()
      return
    }
    const timer = setTimeout(() => killTree(child), TIMEOUT_MS)
    child.stdout?.resume()
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-4096)
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      log.warn({ err: error }, 'subtitle download failed to run')
      resolve()
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) {
        log.info({ finalName: job.finalName }, 'subtitle download finished')
      } else {
        log.warn(
          { code, reason: cleanText(cleanYtDlpError(stderr)) },
          'subtitle download failed'
        )
      }
      resolve()
    })
  })
}

/**
 * Wraps the start functions so that, after the first row has started, the
 * subtitles are fetched once, named like that row.
 */
export function withSubtitles(
  deps: YtdlpDownloadDeps,
  onFirstStart: (finalName: string) => void
): YtdlpDownloadDeps {
  let fired = false
  const wrap =
    <J extends { finalName: string }>(
      fn: (job: J) => Promise<{ taskId: string }>
    ) =>
    async (job: J) => {
      const started = await fn(job)
      if (!fired) {
        fired = true
        onFirstStart(job.finalName)
      }
      return started
    }
  const out: YtdlpDownloadDeps = { ...deps, dispatch: wrap(deps.dispatch) }
  if (deps.dispatchAudio) out.dispatchAudio = wrap(deps.dispatchAudio)
  if (deps.dispatchDirect) out.dispatchDirect = wrap(deps.dispatchDirect)
  if (deps.dispatchHls) out.dispatchHls = wrap(deps.dispatchHls)
  return out
}