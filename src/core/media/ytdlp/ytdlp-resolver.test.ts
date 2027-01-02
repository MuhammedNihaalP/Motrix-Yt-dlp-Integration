import { describe, expect, it, vi } from 'vitest'
import { pageFormatPlans } from './page-formats'
import { inspectPage, resolvePageSubtitle } from './page-options'
import type { SpawnLike } from './ytdlp-locator'
import {
  containerForFormats,
  createYtdlpMediaResolver,
  looksUnsupported,
  mapYtdlpInfo,
  parseYtdlpStdout,
  resolveWithYtdlp,
} from './ytdlp-resolver'

it('accepts a single JSON document with noisy diagnostics, not multiple responses', () => {
  expect(
    parseYtdlpStdout(
      '\uFEFFWARNING: {site} format list\r\n{"title":"Video {1}"}\r\n[done]'
    )
  ).toEqual({ title: 'Video {1}' })
  expect(() => parseYtdlpStdout('{"id":"1"}\n{"id":"2"}')).toThrow()
  expect(() => parseYtdlpStdout('no metadata')).toThrow()
})

function fakeChild(
  chunks: { stdout?: string; stderr?: string },
  code: number | null = 0
) {
  const stdoutListeners: Array<(chunk: string) => void> = []
  const stderrListeners: Array<(chunk: string) => void> = []
  const closeListeners: Array<(code: number | null) => void> = []
  const errorListeners: Array<(error: Error) => void> = []
  const kill = vi.fn()
  return {
    stdin: { end: vi.fn(), on: vi.fn() },
    kill,
    stdout: {
      on: (_event: string, listener: (chunk: string) => void) =>
        void stdoutListeners.push(listener),
    },
    stderr: {
      on: (_event: string, listener: (chunk: string) => void) =>
        void stderrListeners.push(listener),
    },
    on: (event: string, listener: (arg: never) => void) => {
      if (event === 'close') closeListeners.push(listener as never)
      if (event === 'error') errorListeners.push(listener as never)
    },
    emitStdout() {
      for (const listener of stdoutListeners) listener(chunks.stdout ?? '')
    },
    emitStderr() {
      for (const listener of stderrListeners) listener(chunks.stderr ?? '')
    },
    emitClose() {
      for (const listener of closeListeners) listener(code)
    },
    emitError(error: Error) {
      for (const listener of errorListeners) listener(error)
    },
  }
}

function spawnWith(child: ReturnType<typeof fakeChild>): SpawnLike {
  return (() => {
    // Defer emissions to the caller so the resolver has attached listeners.
    setTimeout(() => {
      child.emitStdout()
      child.emitStderr()
      child.emitClose()
    }, 0)
    return child as never
  }) as SpawnLike
}

describe('containerForFormats', () => {
  it('picks mp4 for an mp4/m4a pair', () => {
    expect(containerForFormats('mp4', 'm4a')).toBe('mp4')
  })

  it('keeps compatible WebM pairs and falls back for conflicting codecs', () => {
    expect(containerForFormats('webm', 'webm')).toBe('webm')
    expect(containerForFormats('webm', 'webm', 'vp09.00', 'opus')).toBe('webm')
    expect(containerForFormats('webm', 'webm', 'av01.0', 'vorbis')).toBe('webm')
    expect(containerForFormats('webm', 'webm', 'vp9', 'aac')).toBe('mkv')
    expect(containerForFormats('webm', 'webm', 'avc1', 'opus')).toBe('mkv')
    expect(containerForFormats('webm', 'm4a')).toBe('mkv')
    expect(containerForFormats('mp4', 'webm')).toBe('mkv')
  })

  it('picks mkv when a stream reports no extension', () => {
    expect(containerForFormats(undefined, 'webm')).toBe('mkv')
  })
})

describe('renewable YouTube downloads', () => {
  const url = 'https://www.youtube.com/watch?v=Fixture'
  const format = {
    format_id: '251-drc',
    ext: 'webm',
    protocol: 'https',
    url: 'https://cdn.googlevideo.com/videoplayback?source=youtube&clen=16&itag=251&xtags=drc%3D1&sig=initial',
    vcodec: 'none',
    acodec: 'opus',
    filesize: 16,
    downloader_options: { http_chunk_size: 8 },
  }
  const info = { title: 'Media', id: 'Fixture', formats: [format] }
  const key = pageFormatPlans(info, url, false)[0].format.key
  it('keeps the WebM container when both selected tracks use YouTube chunks', async () => {
    const video = {
      ...format,
      format_id: '248',
      url: format.url.replace('itag=251', 'itag=248'),
      height: 1080,
      vcodec: 'vp9',
      acodec: 'none',
    }
    const pair = { ...info, formats: [video, format] }
    const [plan] = pageFormatPlans(pair, url, true)
    expect(plan.format).toMatchObject({ kind: 'video', ext: 'webm' })
    const result = await resolveWithYtdlp(url, {
      binaryPath: 'fixture',
      selection: { key: plan.format.key, mux: true },
      spawnImpl: spawnWith(fakeChild({ stdout: JSON.stringify(pair) })),
    })
    expect(result).toMatchObject({
      status: 'resolved',
      resolution: {
        kind: 'segments',
        container: 'webm',
        video: { httpChunks: expect.anything() },
        audio: { httpChunks: expect.anything() },
      },
    })
  })

  it('renews only the exact format with the same proxy and limits parallel refreshes', async () => {
    const calls: string[][] = []
    const spawnImpl: SpawnLike = (binary, args, opts) => {
      calls.push([...args])
      const candidate = {
        ...format,
        url: format.url.replace('initial', String(calls.length)),
      }
      return spawnWith(
        fakeChild({ stdout: JSON.stringify({ ...info, formats: [candidate] }) })
      )(binary, args, opts)
    }
    const result = await resolveWithYtdlp(url, {
      binaryPath: 'fixture',
      proxy: 'http://proxy.test:8080',
      selection: { key, mux: false },
      spawnImpl,
    })
    expect(result.status).toBe('resolved')
    if (result.status !== 'resolved' || result.resolution.kind !== 'segments')
      throw Error('expected chunks')
    const track = result.resolution.video.httpChunks
    if (!track) throw Error('missing renewal')
    const signal = new AbortController().signal
    const [fresh] = await Promise.all([
      track.refresh(signal),
      track.refresh(signal),
    ])
    expect(fresh?.segments[0].url).toContain('sig=2&range=0-7')
    expect(calls).toHaveLength(2)
    await track.refresh(signal)
    expect(await track.refresh(signal)).toBeUndefined()
    expect(calls).toHaveLength(3)
    for (const args of calls) {
      expect(args).toContain('http://proxy.test:8080')
      expect(args).toContain('--no-cookies')
    }
  })
  it('does not run a new process after the media settings changed', async () => {
    const spawnImpl = vi.fn(
      spawnWith(fakeChild({ stdout: JSON.stringify(info) }))
    )
    const result = await resolveWithYtdlp(url, {
      binaryPath: 'fixture',
      selection: { key, mux: false },
      spawnImpl,
      canRefresh: () => false,
    })
    if (result.status !== 'resolved' || result.resolution.kind !== 'segments')
      throw Error('expected chunks')
    expect(
      await result.resolution.video.httpChunks?.refresh(
        new AbortController().signal
      )
    ).toBeUndefined()
    expect(spawnImpl).toHaveBeenCalledOnce()
  })
})

describe('mapYtdlpInfo', () => {
  it('maps separate video and audio streams to a mux resolution', () => {
    const resolution = mapYtdlpInfo({
      title: 'Big Buck Bunny',
      duration: 596,
      http_headers: { 'User-Agent': 'Motrix' },
      requested_formats: [
        {
          url: 'https://video.example/137.mp4',
          filesize: 6291456,
          ext: 'mp4',
          vcodec: 'avc1',
          acodec: 'none',
          http_headers: { Referer: 'https://example/watch' },
        },
        {
          url: 'https://audio.example/140.m4a',
          filesize: 2097152,
          ext: 'm4a',
          vcodec: 'none',
          acodec: 'mp4a',
        },
      ],
    })
    expect(resolution).toMatchObject({
      kind: 'mux',
      videoUrl: 'https://video.example/137.mp4',
      videoBytes: 6291456,
      audioBytes: 2097152,
      audioUrl: 'https://audio.example/140.m4a',
      container: 'mp4',
      title: 'Big Buck Bunny',
      durationSec: 596,
      headers: {
        Referer: 'https://example/watch',
        'User-Agent': 'Motrix',
      },
    })
  })

  it('maps a progressive single stream to a direct resolution', () => {
    const resolution = mapYtdlpInfo({
      title: 'Clip',
      ext: 'mp4',
      url: 'https://cdn.example/clip.mp4',
      vcodec: 'avc1',
      acodec: 'mp4a',
    })
    expect(resolution).toEqual({
      kind: 'direct',
      url: 'https://cdn.example/clip.mp4',
      filename: 'Clip.mp4',
      title: 'Clip',
      headers: undefined,
      durationSec: undefined,
    })
  })

  it('returns null for a manifest protocol that no direct pipeline can fetch', () => {
    expect(
      mapYtdlpInfo({
        title: 'Stream',
        url: 'https://cdn.example/live.m3u8',
        requested_formats: [
          {
            url: 'https://cdn.example/live.m3u8',
            protocol: 'm3u8_native',
            vcodec: 'avc1',
            acodec: 'mp4a',
          },
        ],
      })
    ).toBeNull()
  })

  it('returns null for top-level m3u8_native protocol without requested_formats', () => {
    expect(
      mapYtdlpInfo({
        title: 'HLS clip',
        ext: 'mp4',
        url: 'https://cdn.example/video.m3u8',
        protocol: 'm3u8_native',
      })
    ).toBeNull()
  })

  it('declines multi-stream result when one stream has an unsupported protocol (does not drop audio)', () => {
    expect(
      mapYtdlpInfo({
        title: 'Multi clip',
        requested_formats: [
          {
            url: 'https://video.example/137.mp4',
            ext: 'mp4',
            vcodec: 'avc1',
            acodec: 'none',
            protocol: 'https',
          },
          {
            url: 'https://audio.example/140.m3u8',
            ext: 'm4a',
            vcodec: 'none',
            acodec: 'mp4a',
            protocol: 'm3u8_native',
          },
        ],
      })
    ).toBeNull()
  })
})

describe('looksUnsupported', () => {
  it('recognises extractor and DRM refusals', () => {
    expect(looksUnsupported('ERROR: Unsupported URL: https://x')).toBe(true)
    expect(looksUnsupported('ERROR: This video is DRM protected')).toBe(true)
  })

  it('treats transient network errors as retryable failures', () => {
    expect(looksUnsupported('ERROR: timed out')).toBe(false)
  })
})

describe('resolveWithYtdlp', () => {
  it('canonicalizes parser-ambiguous URLs before passing them to the extractor', async () => {
    const child = fakeChild({ stdout: '{}' })
    await resolveWithYtdlp('http://youtube.com\\@127.0.0.1:1234/clip.mp4', {
      binaryPath: 'yt-dlp',
      spawnImpl: spawnWith(child),
    })
    expect(child.stdin.end).toHaveBeenCalledWith(
      'http://youtube.com/@127.0.0.1:1234/clip.mp4\n'
    )
  })

  it('keeps URLs out of argv and writes exactly one URL to private stdin', async () => {
    const child = fakeChild({ stdout: '{}', stderr: '' })
    const spawn = vi.fn((() => {
      setTimeout(() => {
        child.emitStdout()
        child.emitClose()
      }, 0)
      return child as never
    }) as SpawnLike)
    await resolveWithYtdlp('https://youtube.com/watch?v=--proxy', {
      binaryPath: 'yt-dlp',
      spawnImpl: spawn,
    })
    const [, args] = spawn.mock.calls[0] as unknown as [string, string[]]
    expect(args).toContain('--batch-file')
    expect(args).not.toContain('https://youtube.com/watch?v=--proxy')
    expect(args).not.toContain('--add-header')
    expect(child.stdin.end).toHaveBeenCalledWith(
      'https://youtube.com/watch?v=--proxy\n'
    )
    expect(args).toContain('--no-playlist')
  })

  it('resolves a mux pair and reports the container', async () => {
    const payload = JSON.stringify({
      title: 'Video',
      duration: 12,
      requested_formats: [
        {
          url: 'https://v.example/v.mp4',
          ext: 'mp4',
          vcodec: 'avc1',
          acodec: 'none',
        },
        {
          url: 'https://a.example/a.m4a',
          ext: 'm4a',
          vcodec: 'none',
          acodec: 'mp4a',
        },
      ],
    })
    const child = fakeChild({ stdout: payload, stderr: '' })
    const outcome = await resolveWithYtdlp('https://youtube.com/watch?v=x', {
      binaryPath: 'yt-dlp',
      spawnImpl: spawnWith(child),
    })
    expect(outcome).toMatchObject({
      status: 'resolved',
      resolution: {
        kind: 'mux',
        container: 'mp4',
        videoUrl: 'https://v.example/v.mp4',
        audioUrl: 'https://a.example/a.m4a',
        durationSec: 12,
      },
    })
  })

  it('reports unsupported when the extractor refuses the URL', async () => {
    const child = fakeChild(
      {
        stdout: '',
        stderr: 'ERROR: Unsupported URL: https://example.com/x',
      },
      1
    )
    const outcome = await resolveWithYtdlp('https://example.com/x', {
      binaryPath: 'yt-dlp',
      spawnImpl: spawnWith(child),
    })
    expect(outcome).toEqual({
      status: 'unsupported',
      reason: 'unsupported-url',
    })
  })

  it('reports failed on a non-zero exit that is not a refusal', async () => {
    const child = fakeChild(
      { stdout: '', stderr: 'ERROR: could not solve DNS' },
      1
    )
    const outcome = await resolveWithYtdlp('https://youtube.com/watch?v=x', {
      binaryPath: 'yt-dlp',
      spawnImpl: spawnWith(child),
    })
    expect(outcome.status).toBe('failed')
  })
})

describe('createYtdlpMediaResolver', () => {
  const isMediaSite = (url: string) => url.includes('youtube.com')

  it('skips non-media URLs under the default policy', async () => {
    const resolveBinaryPath = vi.fn(async () => '/usr/bin/yt-dlp')
    const resolver = createYtdlpMediaResolver(
      { resolveBinaryPath },
      isMediaSite
    )
    expect(await resolver('https://example.com/file.zip')).toBeNull()
    expect(resolveBinaryPath).not.toHaveBeenCalled()
  })

  it('resolves media URLs when enabled and configured', async () => {
    const child = fakeChild({
      stdout: JSON.stringify({
        title: 'T',
        url: 'https://cdn.example/t.mp4',
        ext: 'mp4',
      }),
      stderr: '',
    })
    const resolver = createYtdlpMediaResolver(
      {
        resolveBinaryPath: async () => '/usr/bin/yt-dlp',
        readOptions: () => ({ enabled: true }),
        spawnImpl: spawnWith(child),
      },
      isMediaSite
    )
    const resolution = await resolver('https://youtube.com/watch?v=x')
    expect(resolution?.kind).toBe('direct')
  })

  it('declines browser credentials before probing and never retries anonymously', async () => {
    const resolveBinaryPath = vi.fn(async () => '/usr/bin/yt-dlp')
    const spawnImpl = vi.fn() as unknown as SpawnLike
    const resolver = createYtdlpMediaResolver(
      { resolveBinaryPath, readOptions: () => ({ enabled: true }), spawnImpl },
      isMediaSite
    )
    expect(
      await resolver('https://youtube.com/watch?v=x', 'SID=secret')
    ).toEqual({ kind: 'unavailable', reason: 'credentials-unsupported' })
    expect(resolveBinaryPath).not.toHaveBeenCalled()
    expect(spawnImpl).not.toHaveBeenCalled()
  })

  it('does not retry when the submission carried no cookies', async () => {
    const child = fakeChild({ stderr: 'ERROR: nope' }, 1)
    let calls = 0
    const spawnImpl = ((): never => {
      calls += 1
      setTimeout(() => {
        child.emitStdout()
        child.emitStderr()
        child.emitClose()
      }, 0)
      return child as never
    }) as SpawnLike
    const resolver = createYtdlpMediaResolver(
      {
        resolveBinaryPath: async () => '/usr/bin/yt-dlp',
        readOptions: () => ({ enabled: true }),
        spawnImpl,
      },
      isMediaSite
    )
    expect(await resolver('https://youtube.com/watch?v=x')).toEqual({
      kind: 'unavailable',
      reason: 'extraction-failed',
    })
    expect(calls).toBe(1)
  })

  it('reports a missing extractor for enabled media pages', async () => {
    const resolver = createYtdlpMediaResolver({
      resolveBinaryPath: async () => null,
      readOptions: () => ({ enabled: true }),
    })
    expect(await resolver('https://youtu.be/clip')).toEqual({
      kind: 'unavailable',
      reason: 'binary-missing',
    })
    expect(await resolver('https://youtube.com/shorts/clip')).toEqual({
      kind: 'unavailable',
      reason: 'binary-missing',
    })
    expect(await resolver('https://youtube.com/assets/file.zip')).toBeNull()
  })

  it('only starts an unknown page when the user explicitly requests extraction for this task', async () => {
    const probe = vi.fn(async () => '/fixture/yt-dlp')
    const spawn = spawnWith(
      fakeChild({ stderr: 'ERROR: [generic] Unsupported URL' }, 1)
    )
    // Persisted settings from an earlier version can still contain the removed flag.
    const oldOptions = { enabled: true, allUrls: true }
    const resolve = createYtdlpMediaResolver({
      resolveBinaryPath: probe,
      readOptions: () => oldOptions,
      spawnImpl: spawn,
    })
    const url = 'https://media.example/article'
    expect(await resolve(url)).toBeNull()
    expect(await resolve('https://www.youtube.com/')).toBeNull()
    expect(
      await resolve('https://www.youtube.com/assets/video.mp4', undefined, {
        forcePageExtraction: true,
      })
    ).toBeNull()
    expect(probe).not.toHaveBeenCalled()
    expect(
      await resolve(url, undefined, { forcePageExtraction: true })
    ).toMatchObject({ kind: 'unavailable' })
    expect(probe).toHaveBeenCalledOnce()
    expect(await resolve(url)).toBeNull()
    expect(probe).toHaveBeenCalledOnce()
  })

  it('makes disabled and missing tools explicit for user-requested page extraction', async () => {
    let enabled = false
    const resolve = createYtdlpMediaResolver({
      resolveBinaryPath: async () => null,
      readOptions: () => ({ enabled }),
    })
    const url = 'https://example.com/show'
    const intent = { forcePageExtraction: true }
    expect(await resolve(url, undefined, intent)).toEqual({
      kind: 'unavailable',
      reason: 'disabled',
    })
    enabled = true
    expect(await resolve(url, undefined, intent)).toEqual({
      kind: 'unavailable',
      reason: 'binary-missing',
    })
    expect(await resolve('https://www.vimeo.com/123')).toEqual({
      kind: 'unavailable',
      reason: 'binary-missing',
    })
  })

  it('fails a forced parse when the setting is disabled while the binary is being located', async () => {
    let enabled = true
    const spawnImpl = vi.fn() as unknown as SpawnLike
    const resolve = createYtdlpMediaResolver({
      readOptions: () => ({ enabled }),
      resolveBinaryPath: async () => {
        enabled = false
        return '/fixture/yt-dlp'
      },
      spawnImpl,
    })
    expect(
      await resolve('https://example.com/show', undefined, {
        forcePageExtraction: true,
      })
    ).toEqual({
      kind: 'unavailable',
      reason: 'settings-changed',
    })
    expect(spawnImpl).not.toHaveBeenCalled()
  })

  it('stops an identified watch page with only unsupported streams', async () => {
    const resolver = createYtdlpMediaResolver(
      {
        resolveBinaryPath: async () => 'yt-dlp',
        readOptions: () => ({ enabled: true }),
        spawnImpl: spawnWith(
          fakeChild({
            stdout: JSON.stringify({
              url: 'https://cdn.example/playlist.m3u8',
              protocol: 'm3u8_native',
            }),
          })
        ),
      },
      isMediaSite
    )
    expect(await resolver('https://youtube.com/watch?v=x')).toEqual({
      kind: 'unavailable',
      reason: 'no-direct-stream',
    })
  })

  it('stays silent when disabled in Settings', async () => {
    const resolver = createYtdlpMediaResolver(
      {
        resolveBinaryPath: async () => '/usr/bin/yt-dlp',
        readOptions: () => ({ enabled: false }),
      },
      isMediaSite
    )
    expect(await resolver('https://youtube.com/watch?v=x')).toBeNull()
  })
})

it('keeps WebM and HDR metadata through selection and resolution', async () => {
  const info = {
    id: 'm',
    title: 'Movie',
    formats: [
      {
        format_id: '1',
        url: 'https://example.org/v.webm',
        ext: 'webm',
        vcodec: 'vp9',
        acodec: 'none',
        height: 720,
        dynamic_range: 'HDR10',
      },
      {
        format_id: '2',
        url: 'https://example.org/a.webm',
        ext: 'webm',
        vcodec: 'none',
        acodec: 'opus',
      },
    ],
  }
  const plans = pageFormatPlans(info, 'https://example.org/watch', true)
  const [plan] = plans
  expect(plan.format).toMatchObject({
    kind: 'video',
    sourceExt: 'webm',
    hdr: true,
    ext: 'webm',
  })
  const result = await resolveWithYtdlp('https://example.org/watch', {
    binaryPath: 'fixture',
    selection: { key: plan.format.key, mux: true },
    spawnImpl: spawnWith(fakeChild({ stdout: JSON.stringify(info) })),
  })
  expect(result).toMatchObject({
    status: 'resolved',
    resolution: { kind: 'mux', container: 'webm' },
  })
})

it.each([
  ['avc1', 'aac', 1200, 128, 1328, 1200],
  ['avc1', 'aac', undefined, 128, 1328, undefined],
  ['avc1', 'none', undefined, undefined, 1200, 1200],
  ['none', 'opus', undefined, 128, 140, 128],
  ['none', 'opus', undefined, undefined, 140, 140],
] as const)(
  'uses only per-track bitrate for %s + %s (%s, %s, %s)',
  (vcodec, acodec, vbr, abr, tbr, expected) => {
    const format = {
      format_id: 'v',
      url: 'https://example.org/v.mp4',
      ext: 'mp4',
      vcodec,
      acodec,
      vbr,
      abr,
      tbr,
      height: 720,
    }
    const info = {
      id: 'm',
      title: 'Movie',
      formats:
        acodec === 'none'
          ? [
              format,
              {
                ...format,
                format_id: 'a',
                url: 'https://example.org/a.m4a',
                ext: 'm4a',
                vcodec: 'none',
                acodec: 'aac',
              },
            ]
          : [format],
    }
    const plans = pageFormatPlans(info, 'https://example.org/watch', true)
    expect(plans[0].format.bitrate).toBe(expected)
  }
)

it('resolves the exact caption from fresh metadata without giving yt-dlp any file output', async () => {
  const url = 'https://cdn.test/en.vtt?token=fresh'
  const child = fakeChild({
    stdout: JSON.stringify({
      http_headers: { 'User-Agent': 'test', Cookie: 'private' },
      subtitles: { en: [{ ext: 'vtt', url: 'https://cdn.test/manual.vtt' }] },
      automatic_captions: {
        en: [
          {
            ext: 'vtt',
            url: 'https://cdn.test/list.m3u8',
            protocol: 'm3u8_native',
          },
          { ext: 'srt', url: 'https://cdn.test/en.srt' },
          {
            ext: 'vtt',
            url,
            http_headers: { 'User-Agent': 'caption', Authorization: 'private' },
          },
        ],
      },
    }),
  })
  const spawn = vi.fn(spawnWith(child))
  const track = {
    language: 'en',
    automatic: true,
    key: 'auto:en',
    name: 'English',
    ext: 'vtt' as const,
  }
  const result = await resolvePageSubtitle(
    'https://example.com/movie',
    track,
    { binary: 'yt-dlp', spawn, mux: false },
    new AbortController().signal
  )
  expect(result).toEqual({ url, headers: { 'user-agent': 'caption' } })
  const args = spawn.mock.calls[0][1]
  expect(args).toEqual(
    expect.arrayContaining(['--skip-download', '--dump-single-json'])
  )
  expect(args).not.toContain('--write-subs')
  expect(args).not.toContain('--write-auto-subs')
})

it('never substitutes automatic captions for missing manual subtitles', async () => {
  const spawn = spawnWith(
    fakeChild({
      stdout: JSON.stringify({
        automatic_captions: {
          en: [{ ext: 'vtt', url: 'https://cdn.test/auto.vtt' }],
        },
      }),
    })
  )
  await expect(
    resolvePageSubtitle(
      'https://example.com/movie',
      {
        language: 'en',
        automatic: false,
        key: 'manual:en',
        name: 'English',
        ext: 'vtt',
      },
      { binary: 'yt-dlp', spawn, mux: false },
      new AbortController().signal
    )
  ).rejects.toThrow('Subtitle track unavailable')
})

it('prefers the native YouTube automatic caption over a translated alternative', async () => {
  const translated =
    'https://www.youtube.com/api/timedtext?lang=ar&tlang=en&fmt=vtt'
  const original = 'https://www.youtube.com/api/timedtext?lang=en&fmt=vtt'
  const spawn = spawnWith(
    fakeChild({
      stdout: JSON.stringify({
        automatic_captions: {
          en: [
            { ext: 'vtt', url: translated },
            {
              ext: 'srt',
              url: 'https://www.youtube.com/api/timedtext?lang=en&fmt=srt',
            },
            { ext: 'vtt', url: original },
          ],
        },
      }),
    })
  )
  const result = await resolvePageSubtitle(
    'https://youtu.be/example',
    {
      language: 'en',
      automatic: true,
      key: 'auto:en',
      name: 'English',
      ext: 'vtt',
    },
    { binary: 'yt-dlp', spawn, mux: false },
    new AbortController().signal
  )
  expect(result.url).toBe(original)
})

it('keeps the signed Arabic translation URL and safe request defaults for split YouTube streams', async () => {
  const url =
    'https://www.youtube.com/api/timedtext?lang=en&kind=asr&tlang=ar&fmt=vtt&sig=a%2Bb'
  const spawn = spawnWith(
    fakeChild({
      stdout: JSON.stringify({
        requested_formats: [
          {
            http_headers: {
              'User-Agent': 'extractor',
              Accept: '*/*',
              Cookie: 'private',
              Referer: 'https://cdn.test/private',
            },
          },
        ],
        automatic_captions: {
          ar: [{ ext: 'vtt', url, http_headers: { Accept: 'text/vtt' } }],
        },
      }),
    })
  )
  const result = await resolvePageSubtitle(
    'https://youtu.be/UuPoIBXOttw',
    {
      language: 'ar',
      automatic: true,
      key: 'auto:ar',
      name: 'Arabic',
      ext: 'vtt',
    },
    { binary: 'yt-dlp', spawn, mux: true },
    new AbortController().signal
  )
  expect(result).toEqual({
    url,
    headers: { 'user-agent': 'extractor', accept: 'text/vtt' },
  })
})

it.each([false, true])(
  'uses a recent caption once without exposing the link and refreshes on retry (automatic %s)',
  async (automatic) => {
    const page = 'https://youtu.be/UuPoIBXOttw'
    const url =
      'https://www.youtube.com/api/timedtext?lang=en&tlang=ar&fmt=vtt&sig=private'
    const manual =
      'https://www.youtube.com/api/timedtext?lang=ar&fmt=vtt&sig=private'
    const metadata = {
      subtitles: { ar: [{ ext: 'vtt', url: manual }] },
      formats: [
        {
          format_id: '18',
          url: 'https://cdn.test/movie.mp4',
          height: 720,
          ext: 'mp4',
          vcodec: 'h264',
          acodec: 'aac',
          protocol: 'https',
        },
      ],
      automatic_captions: { ar: [{ ext: 'vtt', url }] },
    }
    const spawn = vi.fn(
      spawnWith(fakeChild({ stdout: JSON.stringify(metadata) }))
    )
    const tool = { binary: 'yt-dlp', spawn, mux: true }
    const signal = new AbortController().signal
    const catalog = await inspectPage(page, tool, signal)
    expect(JSON.stringify(catalog)).not.toContain('private')
    const track = catalog.subtitles.find((t) => t.automatic === automatic)!
    expect((await resolvePageSubtitle(page, track, tool, signal)).url).toBe(
      automatic ? url : manual
    )
    expect(spawn).toHaveBeenCalledTimes(1)
    const refresh = vi.fn(
      spawnWith(fakeChild({ stderr: 'HTTP Error 429: Too Many Requests' }, 1))
    )
    await expect(
      resolvePageSubtitle(page, track, { ...tool, spawn: refresh }, signal)
    ).rejects.toMatchObject({ failure: 'rateLimited' })
    expect(refresh).toHaveBeenCalledOnce()
  }
)
