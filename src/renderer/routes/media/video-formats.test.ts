import type { MediaFormat } from '@shared/schemas/media-format'
import { expect, it } from 'vitest'
import { videoRows } from './video-formats'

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
    expect(videoRows([base, other], 'recommended', [])).toEqual([other])
  }
)
it('uses codec compatibility and breaks equal quality ties with direct delivery', () => {
  const other = { ...base, key: 'b', requiresFfmpeg: true as const }
  expect(videoRows([other, base], 'recommended', [])).toEqual([base])
  expect(
    videoRows([{ ...base, videoCodec: 'av01' }, other], 'recommended', [])
  ).toEqual([other])
})
it('keeps separate entries and unknown resolutions', () => {
  const rows = [
    base,
    { ...base, key: 'b', entry: { index: 2, title: 'Two' } },
    { ...base, key: 'c', height: undefined },
    { ...base, key: 'd', height: undefined },
  ]
  expect(videoRows(rows, 'recommended', [])).toEqual(rows)
})
