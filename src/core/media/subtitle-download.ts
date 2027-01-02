import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import {
  type SegmentAria2,
  SegmentDownloader,
} from '@core/download/segment-downloader'
import type { PublishSubtitle } from './subtitle-files'
import type { ShellYtdlpResolver } from './ytdlp/host-resolver'
import type { Track } from './ytdlp/page-options'

const MAX_BYTES = 16 * 1024 * 1024

export function subtitleFilename(videoName: string, track: Track) {
  return `${path.parse(videoName).name}.${track.language}${track.automatic ? '.auto' : ''}.${track.ext}`
}

export function createSubtitleDownloader(
  resolve: ShellYtdlpResolver['resolveSubtitle'],
  aria2: SegmentAria2,
  tmpRoot: string
) {
  return async (
    page: string,
    proxy: string | undefined,
    videoPath: string,
    track: Track,
    signal: AbortSignal,
    publish: PublishSubtitle,
    reserved = false
  ) => {
    // A newly admitted video has a reserved name but no final file yet.
    const video = reserved ? undefined : await stat(videoPath)
    const limit = AbortSignal.any([signal, AbortSignal.timeout(90_000)])
    const source = await resolve(page, proxy, track, limit)
    await mkdir(tmpRoot, { recursive: true })
    const tmpDir = await mkdtemp(path.join(tmpRoot, 'motrix-media-'))
    try {
      const bytes = await transfer(aria2, tmpDir, source, proxy, limit)
      if (
        track.ext === 'vtt' &&
        !bytes
          .toString('utf8', 0, 24)
          .replace(/^\uFEFF/, '')
          .startsWith('WEBVTT')
      )
        throw new Error('Invalid WebVTT')
      if (!bytes.includes(Buffer.from('-->')))
        throw new Error('Empty subtitle track')
      const dir = path.dirname(videoPath)
      const target = path.join(dir, subtitleFilename(videoPath, track))
      // Publish from the destination volume so the existing hard-link claim works.
      const stage = await mkdtemp(path.join(dir, '.motrix-captions-'))
      try {
        const file = path.join(stage, 'caption')
        await writeFile(file, bytes, { flag: 'wx', mode: 0o600, signal: limit })
        if (video) {
          const current = await stat(videoPath)
          if (
            current.dev !== video.dev ||
            current.ino !== video.ino ||
            current.size !== video.size
          )
            throw new Error('Video changed')
        }
        limit.throwIfAborted()
        await publish(file, target, bytes)
      } finally {
        await rm(stage, { recursive: true, force: true })
      }
    } finally {
      await rm(tmpDir, { recursive: true, force: true })
    }
  }
}

async function transfer(
  aria2: SegmentAria2,
  tmpDir: string,
  source: { url: string; headers: Record<string, string> },
  proxy: string | undefined,
  signal: AbortSignal
) {
  signal.throwIfAborted()
  const downloader = new SegmentDownloader({
    aria2,
    tmpDir,
    stopOnRateLimit: true,
    queueFirst: true,
  })
  let stopping: Promise<void> | undefined
  const stop = () => {
    stopping ??= downloader.cancel()
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    const { partPaths } = await downloader.run(
      {
        container: 'single',
        isComplete: true,
        connections: 1,
        segments: [{ url: source.url, index: 0 }],
      },
      source.headers,
      ({ downloadedBytes, totalBytes }) => {
        if (Math.max(downloadedBytes, totalBytes) > MAX_BYTES) stop()
      },
      undefined,
      proxy
    )
    signal.throwIfAborted()
    const file = partPaths[0]
    const info = await lstat(file)
    if (!info.isFile() || !info.size || info.size > MAX_BYTES)
      throw new Error('Invalid subtitle file')
    return await readFile(file, { signal })
  } catch (error) {
    stop()
    throw error
  } finally {
    signal.removeEventListener('abort', stop)
    await stopping
  }
}
