import type { MediaFormat } from '@shared/schemas/media-format'
import { expect, it } from 'vitest'
import { formatRows, nextFormatView } from './format-views'

const base: MediaFormat = {
  key: 'a',
  kind: 'video',
  ext: 'mp4',
  height: 720,
  fps: 30,
  bitrate: 2000,
  videoCodec: 'avc1',
}
it.each([
  { fps: 60, bitrate: 1000 },
  { hdr: true },
  { bitrate: 3000 },
] as const)(
  'compares quality before preferring a direct file (%o)',
  (change) => {
    const other = {
      ...base,
      ...change,
      key: 'b',
      requiresFfmpeg: true as const,
    }
    expect(formatRows([base, other], 'recommended', [])).toEqual([other])
  }
)
it('uses codec compatibility and breaks equal quality ties with direct delivery', () => {
  const other = { ...base, key: 'b', requiresFfmpeg: true as const }
  expect(formatRows([other, base], 'recommended', [])).toEqual([base])
  expect(
    formatRows([{ ...base, videoCodec: 'av01' }, other], 'recommended', [])
  ).toEqual([other])
})
it('keeps separate entries and unknown resolutions', () => {
  const rows = [
    base,
    { ...base, key: 'b', entry: { index: 2, title: 'Two' } },
    { ...base, key: 'c', height: undefined },
    { ...base, key: 'd', height: undefined },
  ]
  expect(formatRows(rows, 'recommended', [])).toEqual(rows)
})

it.each(['mp4', 'webm'])(
  'cycles a single %s source only when enabled',
  (source) => {
    const sources = new Set([source])
    expect(nextFormatView('video', sources, source, false)).toBeUndefined()
    expect(nextFormatView('video', sources, source, true)).toBe('all')
    expect(nextFormatView('video', sources, 'all', true)).toBe(source)
  }
)

it('adds All after WebM and wraps to MP4', () => {
  const sources = new Set(['webm', 'mp4'])
  expect(nextFormatView('video', sources, 'mp4', true)).toBe('webm')
  expect(nextFormatView('video', sources, 'webm', true)).toBe('all')
  expect(nextFormatView('video', sources, 'all', true)).toBe('mp4')
  expect(nextFormatView('video', sources, 'webm', false)).toBe('mp4')
})

it.each(['mp4', 'recommended'] as const)(
  'prefers direct HTTPS MP4 after fps and HDR in %s without ranking by size',
  (view) => {
    const direct = {
      ...base,
      directHttps: true as const,
      requiresFfmpeg: true as const,
    }
    const hls = { ...base, key: 'b', bitrate: 5252, size: 5000 }
    const av1 = { ...direct, videoCodec: 'av01' }
    const vp9 = { ...hls, videoCodec: 'vp09' }
    expect(formatRows([hls, direct], view, [])).toEqual([direct])
    expect(formatRows([av1, vp9], view, [])).toEqual([av1])
    for (const better of [
      { ...hls, fps: 60 },
      { ...hls, hdr: true as const },
    ])
      expect(formatRows([direct, better], view, [])).toEqual([better])
    expect(formatRows([hls, direct], view, ['b'])).toEqual([hls, direct])
    expect(formatRows([hls, direct], 'all', [])).toEqual([hls, direct])
  }
)
