import { cancelResponseBody, fetchSource } from '../fetch-source'
import type { PageFormatPlan } from './page-formats'
import type { PageStream } from './page-stream'

const MAX_CONCURRENT = 4
const SIZE_BUDGET_MS = 5000

// Apply the same restriction to every redirect, including cross-origin hops.
const fetchYouTubeStream: typeof fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  if (
    url.protocol !== 'https:' ||
    !url.hostname.endsWith('.googlevideo.com') ||
    url.port ||
    url.username ||
    url.password ||
    url.searchParams.has('range')
  )
    throw new Error('Unsupported size source')
  return fetch(url, init)
}

async function probeSize(stream: PageStream, signal: AbortSignal) {
  const agent = stream.http_headers?.['User-Agent']
  const response = await fetchSource(stream.url, {
    fetchImpl: fetchYouTubeStream,
    signal,
    headers: {
      Range: 'bytes=0-0',
      'Accept-Encoding': 'identity',
      ...(agent ? { 'User-Agent': agent } : {}),
    },
  })
  await cancelResponseBody(response)
  const encoding = response.headers.get('content-encoding')
  if (encoding && encoding !== 'identity') return
  const range = response.headers.get('content-range')
  const length = response.headers.get('content-length')
  let total: string | undefined
  if (response.status === 206 && (!length || length === '1'))
    total = /^bytes 0-0\/(\d+)$/i.exec(range ?? '')?.[1]
  if (response.status === 200 && !range && length && /^\d+$/.test(length))
    total = length
  const bytes = Number(total)
  if (Number.isSafeInteger(bytes) && bytes > 0) return bytes
}

export async function populateTransferSizes(
  plans: PageFormatPlan[],
  verifyMissing: boolean,
  signal: AbortSignal
) {
  const verified = new Map<string, number>()
  if (verifyMissing) {
    const pending = new Map<string, PageStream>()
    for (const { streams } of plans) {
      for (const stream of streams) {
        if (!stream.filesize && stream.delivery === 'direct')
          pending.set(stream.url, stream)
      }
    }
    const queue = pending.values()
    const deadline = AbortSignal.any([
      signal,
      AbortSignal.timeout(SIZE_BUDGET_MS),
    ])
    async function worker() {
      while (!deadline.aborted) {
        const stream = queue.next().value
        if (!stream) return
        try {
          const size = await probeSize(stream, deadline)
          if (size) verified.set(stream.url, size)
        } catch {
          // A failed size check leaves the format available for download.
          signal.throwIfAborted()
        }
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(MAX_CONCURRENT, pending.size) }, worker)
    )
  }
  signal.throwIfAborted()
  // Count the bytes of every selected input, before FFmpeg remuxes them.
  for (const { format, streams } of plans) {
    let total = 0
    for (const stream of streams) {
      const bytes =
        stream.filesize ??
        (stream.delivery === 'direct' ? verified.get(stream.url) : undefined)
      if (!bytes) {
        total = 0
        break
      }
      total += bytes
    }
    if (total > 0 && Number.isSafeInteger(total)) {
      format.size = total
      format.approximate = false
    }
  }
}
