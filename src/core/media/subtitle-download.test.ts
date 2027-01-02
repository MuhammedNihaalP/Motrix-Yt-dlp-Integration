import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { SegmentAria2 } from '@core/download/segment-downloader'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSubtitleDownloader } from './subtitle-download'

const page = 'https://example.com/watch'
const proxy = 'http://proxy.test:8080'
const source = { url: 'https://cdn.test/track', headers: { referer: page } }
const track = {
  name: 'English',
  language: 'en',
  automatic: false,
  key: 'manual:en',
  ext: 'vtt' as const,
}
const cue = '00:00:00.000 --> 00:00:01.000\nHello'
let dir: string
let video: string
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'motrix-subtitles-'))
  video = path.join(dir, 'movie.mp4')
  await writeFile(video, 'video')
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

function fixture(body: string, beforeComplete?: () => Promise<void>) {
  let complete: (gid: string) => void
  const controller = new AbortController()
  const engine: SegmentAria2 = {
    onComplete(cb) {
      complete = cb
    },
    onError() {},
    addUri: vi.fn<SegmentAria2['addUri']>(async (_, options) => {
      await writeFile(path.join(options.dir, options.out), body)
      await beforeComplete?.()
      if (!controller.signal.aborted) setImmediate(() => complete('gid'))
      return 'gid'
    }),
    forceRemove: vi.fn(async () => {}),
    removeDownloadResult: vi.fn(async () => {}),
    tellStatus: async () => null,
  }
  const resolve = vi.fn(async () => source)
  const download = createSubtitleDownloader(resolve, engine, dir)
  const publish = vi.fn(async (file: string, target: string, bytes: Buffer) => {
    expect(await readFile(file)).toEqual(bytes)
    return writeFile(target, bytes, { flag: 'wx' })
  })
  return {
    engine,
    controller,
    publish,
    run: (selected: Parameters<typeof download>[3] = track) =>
      download(page, proxy, video, selected, controller.signal, publish),
  }
}

it.each([false, true])(
  'uses the engine and cleans up staging (automatic %s)',
  async (automatic) => {
    const body = automatic
      ? `1\n${cue.replaceAll('.', ',')}`
      : `WEBVTT\n\n${cue}`
    const f = fixture(body)
    await f.run(
      automatic ? { ...track, automatic, key: 'auto:en', ext: 'srt' } : track
    )
    expect(f.engine.addUri).toHaveBeenCalledWith(
      [source.url],
      expect.objectContaining({
        taskProxy: proxy,
        header: [`referer: ${page}`],
        connections: 1,
        queueFirst: true,
      })
    )
    expect(f.engine.removeDownloadResult).toHaveBeenCalledWith('gid')
    const name = automatic ? 'movie.en.auto.srt' : 'movie.en.vtt'
    expect(await readFile(path.join(dir, name), 'utf8')).toBe(body)
    expect((await readdir(dir)).sort()).toEqual([name, 'movie.mp4'])
  }
)

it.each(['', 'WEBVTT\n\n', '<html>--></html>'])(
  'rejects invalid VTT %j',
  async (body) => {
    const f = fixture(body)
    await expect(f.run()).rejects.toThrow()
    expect(f.publish).not.toHaveBeenCalled()
    expect(await readdir(dir)).toEqual(['movie.mp4'])
  }
)

it('drains an in-flight engine submission when cancelled', async () => {
  const f = fixture(`WEBVTT\n\n${cue}`, async () => {
    f.controller.abort()
  })
  await expect(f.run()).rejects.toThrow()
  expect(f.engine.forceRemove).toHaveBeenCalledWith('gid')
  expect(f.publish).not.toHaveBeenCalled()
  expect(await readdir(dir)).toEqual(['movie.mp4'])
})

it('does not publish next to a changed video', async () => {
  const f = fixture(`WEBVTT\n\n${cue}`, () => writeFile(video, 'different'))
  await expect(f.run()).rejects.toThrow('Video changed')
  expect(f.publish).not.toHaveBeenCalled()
  expect(await readdir(dir)).toEqual(['movie.mp4'])
})

it('rejects a finished caption above the size limit even without engine progress', async () => {
  const f = fixture(`WEBVTT\n\n${cue}${'x'.repeat(16 * 1024 * 1024)}`)
  await expect(f.run()).rejects.toThrow('Invalid subtitle file')
  expect(f.publish).not.toHaveBeenCalled()
  expect(await readdir(dir)).toEqual(['movie.mp4'])
})

it('stops after the first rate limit response and exposes only its HTTP status', async () => {
  const f = fixture('unavailable')
  let fail: (gid: string) => void
  f.engine.onError = (cb) => {
    fail = cb
  }
  f.engine.failureReason = async () => 'HTTP 429'
  vi.mocked(f.engine.addUri).mockImplementation(async () => {
    setImmediate(() => fail('gid'))
    return 'gid'
  })
  await expect(
    f.run({ ...track, automatic: true, key: 'auto:ar', language: 'ar' })
  ).rejects.toMatchObject({ reason: 'HTTP 429' })
  expect(f.engine.addUri).toHaveBeenCalledOnce()
  expect(f.engine.removeDownloadResult).toHaveBeenCalledWith('gid')
  expect(f.publish).not.toHaveBeenCalled()
})
