import type { MediaFormat } from '@shared/schemas/media-format'
import { expect, it } from 'vitest'
import { formatRows, nextFormatView } from './format-views'

const base: MediaFormat = {
  key: 'a',
  kind: 'audio',
  ext: 'm4a',
  language: 'en-US',
  bitrate: 128,
}

it('prefers higher bitrate, then direct delivery, within each language and entry', () => {
  const lower = { ...base, key: 'b', bitrate: 96, language: 'en-us' }
  const segmented = { ...base, key: 'c', requiresFfmpeg: true as const }
  const regional = { ...base, key: 'd', language: 'en-GB' }
  const other = { ...base, key: 'e', entry: { index: 2, title: 'Second' } }
  const rows = [lower, segmented, base, regional, other]
  expect(formatRows(rows, 'recommended', [])).toEqual([base, regional, other])
  expect(formatRows(rows, 'all', [])).toEqual(rows)
})

it('keeps selected tracks and groups unlabelled audio per entry', () => {
  const unknown = { ...base, language: undefined, bitrate: undefined }
  const known = { ...base, key: 'b', language: undefined }
  const rows = [unknown, known]
  expect(formatRows(rows, 'm4a', [])).toEqual([known])
  expect(formatRows(rows, 'm4a', [unknown.key])).toEqual(rows)
})

it('limits the audio cycle to available containers and the enabled All option', () => {
  const sources = new Set(['m4a'])
  expect(nextFormatView('audio', sources, 'm4a', false)).toBeUndefined()
  expect(nextFormatView('audio', sources, 'm4a', true)).toBe('all')
  sources.add('webm')
  expect(nextFormatView('audio', sources, 'webm', false)).toBe('m4a')
  expect(nextFormatView('audio', sources, 'webm', true)).toBe('all')
  expect(nextFormatView('audio', sources, 'all', true)).toBe('m4a')
})
