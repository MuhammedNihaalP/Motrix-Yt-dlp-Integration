import { stripHopByHopHeaders } from '@core/bridge-receiver/header-replay'
import {
  type AdaptedMux,
  sanitizeFilename,
} from '@core/bridge-receiver/submit-download-adapter'
import { newTaskId } from '@core/lib/ids'
import { admitHttpSource } from '@core/task/source-admission'
import type { YtdlpRestartInfo } from '@shared/types/ytdlp-restart'
import { fetchPlaylistText } from './ytdlp-playlist'
import type { StoredSearch } from './ytdlp-session-store'

export interface YtdlpAudioJob {
  taskId: string
  saveDir: string
  finalName: string
  url: string
  headers: Record<string, string>
  durationSec?: number
  ytdlpRestart?: YtdlpRestartInfo
}

/** A small download that yt-dlp runs by itself. */
export interface YtdlpDirectRequest {
  taskId: string
  saveDir: string
  finalName: string
  pageUrl: string
  formatSpec: string
  audioOnly: boolean
  mode: 'mp4' | 'webm'
  expectedBytes: number
  /** Parallel pieces for chunked (HLS/DASH) streams: yt-dlp -N. */
  fragments?: number
  /** Audio rows: what yt-dlp converts to. Default opus. */
  audioFormat?: 'opus' | 'mp3'
  /** The table row this download came from (used by Redownload). */
  rowId?: string
}

/** An HLS download for the engine: the text of the playlists yt-dlp found. */
export interface YtdlpHlsJob {
  taskId: string
  saveDir: string
  finalName: string
  video: { url: string; text: string }
  audio?: { url: string; text: string }
  headers: Record<string, string>
  durationSec?: number
  ytdlpRestart?: YtdlpRestartInfo
}

export interface YtdlpDownloadDeps {
  saveDir: string
  pickName: (saveDir: string, desired: string) => Promise<string>
  dispatch: (adapted: AdaptedMux) => Promise<{ taskId: string }>
  dispatchAudio?: (job: YtdlpAudioJob) => Promise<{ taskId: string }>
  dispatchDirect?: (job: YtdlpDirectRequest) => Promise<{ taskId: string }>
  /** HLS rows (other sites): the engine, with many connections. */
  dispatchHls?: (job: YtdlpHlsJob) => Promise<{ taskId: string }>
  /** Fetch the text of a playlist. Default: fetchPlaylistText. */
  fetchPlaylist?: (
    url: string,
    headers: Record<string, string>
  ) => Promise<string>
  /** Resume folder of the task being restarted, so its pieces are reused. */
  resumeTmpDirName?: string
  /** The yt-dlp cookies setting is on: other sites go through yt-dlp.exe only. */
  cookiesSet?: boolean
  /** Motrix's download proxy is on: every row goes through yt-dlp.exe. */
  proxySet?: boolean
}

export interface YtdlpDownloadOutcome {
  started: number
  failed: number
  firstTaskId: string | null
  firstError: unknown
}

const MAX_TITLE_CHARS = 60
// Rows smaller than this go straight through yt-dlp (the engine is slow on tiny files).
// Other sites: bigger plain files go to the engine (many connections); chunked
// streams (HLS/DASH) and mp3 always go through yt-dlp.
export const DIRECT_MAX_BYTES = 50 * 1024 * 1024

function isSmall(size: number | null | undefined): size is number {
  return typeof size === 'number' && size > 0 && size < DIRECT_MAX_BYTES
}

export async function startYtdlpDownloads(
  search: StoredSearch,
  mode: 'mp4' | 'webm',
  rowIds: string[],
  deps: YtdlpDownloadDeps
): Promise<YtdlpDownloadOutcome> {
  const list = mode === 'webm' ? search.webm : search.mp4
  const base = sanitizeFilename(
    [...search.title].slice(0, MAX_TITLE_CHARS).join('')
  ).trim()
  const resumeExtra = deps.resumeTmpDirName
    ? { tmpDirName: deps.resumeTmpDirName }
    : {}
  const outcome: YtdlpDownloadOutcome = {
    started: 0,
    failed: 0,
    firstTaskId: null,
    firstError: undefined,
  }
  for (const id of new Set(rowIds)) {
    try {
      if (id.startsWith('a-')) {
        const audioChoice = (search.audio ?? []).find((c) => c.row.id === id)
        const audioPlan = audioChoice?.direct
        if (audioPlan) {
          // Other sites (mp3): yt-dlp.exe downloads and ffmpeg converts.
          if (!deps.dispatchDirect || !search.url) {
            throw new Error('This row cannot be downloaded.')
          }
          const mp3Name = await deps.pickName(
            deps.saveDir,
            `${base} [${audioPlan.audioFormat ?? 'audio'}].${audioPlan.ext}`
          )
          const mp3Job = await deps.dispatchDirect({
            taskId: newTaskId(),
            saveDir: deps.saveDir,
            finalName: mp3Name,
            pageUrl: search.url,
            formatSpec: audioPlan.formatSpec,
            audioOnly: true,
            mode,
            expectedBytes: audioChoice?.row.size ?? 0,
            rowId: id,
            ...(audioPlan.audioFormat
              ? { audioFormat: audioPlan.audioFormat }
              : {}),
            ...(audioPlan.fragments ? { fragments: audioPlan.fragments } : {}),
          })
          outcome.started += 1
          outcome.firstTaskId ??= mp3Job.taskId
          continue
        }
        const stream = audioChoice?.streams?.[0]
        if (!stream?.url || !deps.dispatchAudio) {
          throw new Error('This row cannot be downloaded.')
        }
        const audioName = await deps.pickName(
          deps.saveDir,
          `${base} [opus].opus`
        )
        if (
          deps.dispatchDirect &&
          search.url &&
          stream.format_id &&
          (deps.proxySet || isSmall(audioChoice?.row.size))
        ) {
          const direct = await deps.dispatchDirect({
            taskId: newTaskId(),
            saveDir: deps.saveDir,
            finalName: audioName,
            pageUrl: search.url,
            formatSpec: stream.format_id,
            audioOnly: true,
            mode,
            expectedBytes: audioChoice?.row.size ?? 0,
            rowId: id,
          })
          outcome.started += 1
          outcome.firstTaskId ??= direct.taskId
          continue
        }
        const audioJob = await deps.dispatchAudio({
          taskId: newTaskId(),
          saveDir: deps.saveDir,
          finalName: audioName,
          url: admitHttpSource(stream.url),
          headers: stripHopByHopHeaders(stream.http_headers ?? {}),
          ...(search.url
            ? {
                ytdlpRestart: {
                  pageUrl: search.url,
                  mode,
                  rowId: id,
                  ...resumeExtra,
                },
              }
            : {}),
          ...(search.durationSec !== undefined
            ? { durationSec: search.durationSec }
            : {}),
        })
        outcome.started += 1
        outcome.firstTaskId ??= audioJob.taskId
        continue
      }
      const choice = list.find((c) => c.row.id === id)
      if (!choice) throw new Error('This row cannot be downloaded.')
      const plan = choice.direct
      const streams = choice.streams ?? []
      const [video, audio] = streams
      const size = choice.row.size
      const quality = choice.row.height ? ` [${choice.row.height}p]` : ''
      // Other sites keep the container of the stream (mp4, avi, ogv ...).
      const ext = plan?.ext ?? (mode === 'webm' ? 'webm' : 'mp4')
      const finalName = await deps.pickName(
        deps.saveDir,
        `${base}${quality}.${ext}`
      )
      // HLS (other sites): the engine downloads the pieces with many connections
      // and knows the real progress. If it cannot take the playlist (live, an
      // unsupported encryption, a fetch problem), yt-dlp.exe does it below.
      const hlsRow = choice.hls
      if (
        hlsRow?.video.url &&
        deps.dispatchHls &&
        search.url &&
        !deps.cookiesSet &&
        !deps.proxySet
      ) {
        try {
          const fetchPlaylist = deps.fetchPlaylist ?? fetchPlaylistText
          const videoHeaders = stripHopByHopHeaders(
            hlsRow.video.http_headers ?? {}
          )
          const audioUrl = hlsRow.audio?.url
          const [videoText, audioText] = await Promise.all([
            fetchPlaylist(hlsRow.video.url, videoHeaders),
            audioUrl
              ? fetchPlaylist(
                  audioUrl,
                  stripHopByHopHeaders(hlsRow.audio?.http_headers ?? {})
                )
              : Promise.resolve(undefined),
          ])
          const hlsJob = await deps.dispatchHls({
            taskId: newTaskId(),
            saveDir: deps.saveDir,
            finalName,
            video: { url: hlsRow.video.url, text: videoText },
            ...(audioUrl && audioText !== undefined
              ? { audio: { url: audioUrl, text: audioText } }
              : {}),
            headers: videoHeaders,
            ...(search.durationSec !== undefined
              ? { durationSec: search.durationSec }
              : {}),
            ytdlpRestart: {
              pageUrl: search.url,
              mode,
              rowId: id,
              ...resumeExtra,
            },
          })
          outcome.started += 1
          outcome.firstTaskId ??= hlsJob.taskId
          continue
        } catch {
          // Fall through to yt-dlp.exe.
        }
      }
      const formatSpec =
        plan?.formatSpec ??
        (video?.format_id && audio?.format_id
          ? `${video.format_id}+${audio.format_id}`
          : '')
      // Other sites: yt-dlp.exe, unless it is a big plain file (engine).
      // YouTube: yt-dlp.exe only for small rows.
      const engineReady = streams.length > 0 && streams.every((s) => s.url)
      const bigPlain =
        !deps.cookiesSet &&
        !deps.proxySet &&
        engineReady &&
        typeof size === 'number' &&
        size >= DIRECT_MAX_BYTES
      const { dispatchDirect } = deps
      const pageUrl = search.url
      if (
        dispatchDirect &&
        pageUrl &&
        formatSpec &&
        (plan ? !bigPlain : deps.proxySet || isSmall(size))
      ) {
        const direct = await dispatchDirect({
          taskId: newTaskId(),
          saveDir: deps.saveDir,
          finalName,
          pageUrl,
          formatSpec,
          audioOnly: false,
          mode: plan ? 'mp4' : mode,
          expectedBytes: size ?? 0,
          rowId: id,
          ...(plan?.fragments ? { fragments: plan.fragments } : {}),
        })
        outcome.started += 1
        outcome.firstTaskId ??= direct.taskId
        continue
      }
      if (streams.length === 1) {
        // One plain file (other sites): the engine downloads it with many connections.
        const only = streams[0]
        if (!only?.url || !deps.dispatchAudio) {
          throw new Error('This row cannot be downloaded.')
        }
        const single = await deps.dispatchAudio({
          taskId: newTaskId(),
          saveDir: deps.saveDir,
          finalName,
          url: admitHttpSource(only.url),
          headers: stripHopByHopHeaders(only.http_headers ?? {}),
          ...(search.url
            ? {
                ytdlpRestart: {
                  pageUrl: search.url,
                  mode,
                  rowId: id,
                  ...resumeExtra,
                },
              }
            : {}),
          ...(search.durationSec !== undefined
            ? { durationSec: search.durationSec }
            : {}),
        })
        outcome.started += 1
        outcome.firstTaskId ??= single.taskId
        continue
      }
      if (!video?.url || !audio?.url) {
        throw new Error('This row cannot be downloaded.')
      }
      const adapted: AdaptedMux = {
        kind: 'mux',
        taskId: newTaskId(),
        saveDir: deps.saveDir,
        finalName,
        videoUrl: admitHttpSource(video.url),
        audioUrl: admitHttpSource(audio.url),
        sanitizedHeaders: stripHopByHopHeaders(video.http_headers ?? {}),
        // The name already ends in .webm or .mp4, so this value is not used for the name.
        container: mode === 'webm' ? 'mkv' : 'mp4',
        ...(search.url
          ? {
              ytdlpRestart: {
                pageUrl: search.url,
                mode,
                rowId: id,
                ...resumeExtra,
              },
            }
          : {}),
        sourceMeta: null,
        ...(search.durationSec !== undefined
          ? { durationSec: search.durationSec }
          : {}),
      }
      const { taskId } = await deps.dispatch(adapted)
      outcome.started += 1
      outcome.firstTaskId ??= taskId
    } catch (error) {
      outcome.failed += 1
      outcome.firstError ??= error
    }
  }
  return outcome
}
