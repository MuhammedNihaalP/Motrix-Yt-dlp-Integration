import { stripHopByHopHeaders } from '@core/bridge-receiver/header-replay'
import {
  type AdaptedMux,
  sanitizeFilename,
} from '@core/bridge-receiver/submit-download-adapter'
import { newTaskId } from '@core/lib/ids'
import { admitHttpSource } from '@core/task/source-admission'
import type { StoredSearch } from './ytdlp-session-store'

export interface YtdlpAudioJob {
  taskId: string
  saveDir: string
  finalName: string
  url: string
  headers: Record<string, string>
  durationSec?: number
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
}

export interface YtdlpDownloadDeps {
  saveDir: string
  pickName: (saveDir: string, desired: string) => Promise<string>
  dispatch: (adapted: AdaptedMux) => Promise<{ taskId: string }>
  dispatchAudio?: (job: YtdlpAudioJob) => Promise<{ taskId: string }>
  dispatchDirect?: (job: YtdlpDirectRequest) => Promise<{ taskId: string }>
}

export interface YtdlpDownloadOutcome {
  started: number
  failed: number
  firstTaskId: string | null
  firstError: unknown
}

const MAX_TITLE_CHARS = 60
// Rows smaller than this go straight through yt-dlp (the engine is slow on tiny files).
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
  const ext = mode === 'webm' ? 'webm' : 'mp4'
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
          isSmall(audioChoice?.row.size)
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
          ...(search.durationSec !== undefined
            ? { durationSec: search.durationSec }
            : {}),
        })
        outcome.started += 1
        outcome.firstTaskId ??= audioJob.taskId
        continue
      }
      const choice = list.find((c) => c.row.id === id)
      const [video, audio] = choice?.streams ?? []
      if (!choice || !video?.url || !audio?.url) {
        throw new Error('This row cannot be downloaded.')
      }
      const quality = choice.row.height ? ` [${choice.row.height}p]` : ''
      const finalName = await deps.pickName(
        deps.saveDir,
        `${base}${quality}.${ext}`
      )
      if (
        deps.dispatchDirect &&
        search.url &&
        video.format_id &&
        audio.format_id &&
        isSmall(choice.row.size)
      ) {
        const direct = await deps.dispatchDirect({
          taskId: newTaskId(),
          saveDir: deps.saveDir,
          finalName,
          pageUrl: search.url,
          formatSpec: `${video.format_id}+${audio.format_id}`,
          audioOnly: false,
          mode,
          expectedBytes: choice.row.size,
        })
        outcome.started += 1
        outcome.firstTaskId ??= direct.taskId
        continue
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