import { Events } from '@shared/protocol/events'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listeners: new Map<string, Set<() => void>>(),
}))

vi.mock('@renderer/lib/transport', () => ({
  transport: {
    invoke: mocks.invoke,
    on: (channel: string, listener: () => void) => {
      const set = mocks.listeners.get(channel) ?? new Set()
      mocks.listeners.set(channel, set.add(listener))
    },
    off: (channel: string, listener: () => void) => {
      mocks.listeners.get(channel)?.delete(listener)
    },
  },
}))

const emitToolsChanged = () => {
  for (const listener of mocks.listeners.get(Events.MediaToolsChanged) ?? [])
    listener()
}

// The saved result lives in the module, so each test loads a fresh copy.
async function loadHook() {
  vi.resetModules()
  mocks.listeners.clear()
  return (await import('./use-video-tool-status')).useVideoToolStatus
}

async function visit(
  useHook: Awaited<ReturnType<typeof loadHook>>,
  expected: string
) {
  const view = renderHook(() => useHook(true, true))
  await waitFor(() => expect(view.result.current.status).toBe(expected))
  view.unmount()
}

const ready = { available: true, enabled: true }
const missing = { available: false, enabled: true }

describe('useVideoToolStatus', () => {
  beforeEach(() => mocks.invoke.mockReset())

  it('shows a saved ready result at once without checking again', async () => {
    const useHook = await loadHook()
    mocks.invoke.mockResolvedValue(ready)
    await visit(useHook, 'ready')

    const view = renderHook(() => useHook(true, true))
    expect(view.result.current.status).toBe('ready')
    await act(async () => {})
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
  })

  it('checks again after a change made while no page was open', async () => {
    const useHook = await loadHook()
    mocks.invoke.mockResolvedValue(ready)
    await visit(useHook, 'ready')

    emitToolsChanged()
    mocks.invoke.mockResolvedValue(missing)
    const view = renderHook(() => useHook(true, true))
    expect(view.result.current.status).toBe('checking')
    await waitFor(() => expect(view.result.current.status).toBe('missing'))
  })

  it('shows a saved problem at once and checks it again', async () => {
    const useHook = await loadHook()
    mocks.invoke.mockResolvedValue(missing)
    await visit(useHook, 'missing')

    mocks.invoke.mockResolvedValue(ready)
    const view = renderHook(() => useHook(true, true))
    expect(view.result.current.status).toBe('missing')
    await waitFor(() => expect(view.result.current.status).toBe('ready'))
  })

  it('does not save a check that a change overtook', async () => {
    const useHook = await loadHook()
    let finish: (value: unknown) => void = () => {}
    mocks.invoke.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const first = renderHook(() => useHook(true, true))
    first.unmount()
    emitToolsChanged()
    await act(async () => finish(ready))

    mocks.invoke.mockResolvedValue(missing)
    const view = renderHook(() => useHook(true, true))
    expect(view.result.current.status).toBe('checking')
  })

  it('forces detection when Refresh is clicked after a ready result', async () => {
    const useHook = await loadHook()
    mocks.invoke.mockResolvedValueOnce(ready).mockResolvedValueOnce(missing)
    const view = renderHook(() => useHook(true, true))
    await waitFor(() => expect(view.result.current.status).toBe('ready'))
    await act(async () => view.result.current.refresh())
    expect(view.result.current.status).toBe('missing')
  })

  it('rechecks a ready result when settings are saved while away', async () => {
    const useHook = await loadHook()
    const { refreshRendererSettings } =
      await import('@renderer/lib/settings-refresh')
    mocks.invoke.mockResolvedValueOnce(ready).mockResolvedValueOnce({
      available: true,
      enabled: false,
    })
    await visit(useHook, 'ready')
    await refreshRendererSettings()
    await visit(useHook, 'disabled')
  })

  it('keeps a newer result when an earlier visit finishes last', async () => {
    const useHook = await loadHook()
    const pending = Promise.withResolvers<unknown>()
    mocks.invoke.mockReturnValueOnce(pending.promise).mockResolvedValue(missing)
    const first = renderHook(() => useHook(true, true))
    first.unmount()
    await visit(useHook, 'missing')
    await act(async () => pending.resolve(ready))
    const view = renderHook(() => useHook(true, true))
    expect(view.result.current.status).toBe('missing')
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(3))
  })

  it('always checks again for callers that do not reuse the result', async () => {
    const useHook = await loadHook()
    mocks.invoke.mockResolvedValue(ready)
    await visit(useHook, 'ready')

    const view = renderHook(() => useHook(true))
    expect(view.result.current.status).toBe('checking')
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2))
  })
})
