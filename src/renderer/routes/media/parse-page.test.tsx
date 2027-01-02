import '@testing-library/jest-dom/vitest'
import '@renderer/lib/i18n'
import { AddTaskForm } from '@renderer/components/add-task/add-task-form'
import { toast } from '@renderer/components/ui/toast'
import { forgetVideoToolStatus } from '@renderer/hooks/use-video-tool-status'
import { openAddTaskDialog } from '@renderer/lib/open-add-task-dialog'
import { refreshRendererSettings } from '@renderer/lib/settings-refresh'
import { transport } from '@renderer/lib/transport'
import {
  type PlatformServices,
  PlatformServicesProvider,
} from '@renderer/platform/services'
import { Commands } from '@shared/protocol/commands'
import { Queries } from '@shared/protocol/queries'
import { addTaskPrefillSchema } from '@shared/schemas/add-task'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MediaParsePage } from './parse-page'
import { openMediaReplay, resetMediaPage, useMediaPage } from './store'

vi.mock('@renderer/components/ui/toast', () => ({
  toast: { add: vi.fn(), close: vi.fn() },
}))
vi.mock('@renderer/lib/open-add-task-dialog', () => ({
  openAddTaskDialog: vi.fn(async () => {}),
}))
vi.mock('@renderer/lib/transport', () => ({
  transport: { invoke: vi.fn(), on: vi.fn(), off: vi.fn() },
}))
vi.mock('@renderer/hooks/use-task-list', () => ({
  invalidateTaskList: vi.fn(),
}))
const services = {
  kind: 'electron',
  readClipboard: vi.fn(async () => ''),
  pickSaveDir: vi.fn(),
  closeHost: vi.fn(),
  openExternal: vi.fn(),
  notify: vi.fn(),
} satisfies PlatformServices
const invoke = vi.mocked(transport.invoke)
const page = 'https://example.com/watch/movie'
const video = {
  key: 'a'.repeat(64),
  kind: 'video',
  height: 720,
  ext: 'mp4',
  language: 'fr',
  videoCodec: 'avc1',
  audioCodec: 'aac',
}
const audio = {
  key: 'b'.repeat(64),
  kind: 'audio',
  ext: 'm4a',
  language: 'de',
  bitrate: 160,
}
const catalog = {
  title: 'Movie',
  heights: [720],
  defaultHeight: 720,
  formats: [video, audio],
  subtitles: [],
}
const submit = vi.fn()
function CurrentPath() {
  return <span>{useLocation().pathname}</span>
}

const mount = () =>
  render(
    <PlatformServicesProvider services={services}>
      <MemoryRouter>
        <CurrentPath />
        <MediaParsePage />
      </MemoryRouter>
    </PlatformServicesProvider>
  )
beforeEach(() => {
  vi.clearAllMocks()
  forgetVideoToolStatus()
  submit.mockResolvedValue([])
  invoke.mockImplementation(async (key, ...args) => {
    if (key === Queries.GetYtdlpDetection)
      return { enabled: true, available: true }
    if (key === Queries.GetFfmpegDetection)
      return { active: { version: '7.1' }, candidates: [] }
    if (key === Queries.GetSettings)
      return {
        app: { defaultSaveDir: '/files' },
        media: { ytdlpEnabled: true, selectBeforeDownload: true },
      }
    if (key === Commands.MediaPreview)
      return (args[0] as { action: string }).action === 'inspect'
        ? catalog
        : null
    if (key === Commands.PreviewBatchRename)
      return { names: ['Clip01.mp4', 'Clip02.mp4'] }
    if (key === Commands.MediaSelection) return submit(args[0])
    return null
  })
})
afterEach(() => {
  act(() => resetMediaPage())
})
it('restores the original page, exact audio row and destination, then waits for a new submission', async () => {
  const original = invoke.getMockImplementation()!
  invoke.mockImplementation(async (key, ...args) => {
    if (
      key === Commands.MediaPreview &&
      (args[0] as { action: string }).action === 'reopen'
    )
      return {
        url: page,
        formatKey: audio.key,
        subtitles: [],
        saveDir: '/original',
        filename: 'song.m4a',
      }
    return original(key, ...args)
  })
  await openMediaReplay('00000000-0000-4000-8000-000000000001')
  mount()
  await waitFor(() =>
    expect(useMediaPage.getState().selected).toEqual([audio.key])
  )
  expect(useMediaPage.getState().kind).toBe('audio')
  expect(submit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: /Download now/i }))
  await waitFor(() => expect(submit).toHaveBeenCalledOnce())
  expect(submit.mock.calls[0][0].requests[0]).toMatchObject({
    uris: [page],
    mediaFormatKey: audio.key,
    saveDir: '/original',
    filename: 'song.m4a',
  })
})

it.each([
  [false, 'Task added'],
  [true, '2 tasks added'],
] as const)(
  'opens Downloads only from the success action (batch %s)',
  async (batch, title) => {
    mount()
    await inspect()
    fireEvent.click(await screen.findByText('720p'))
    if (batch) {
      fireEvent.click(screen.getByRole('tab', { name: /Audio/ }))
      fireEvent.click(await screen.findByText('160 kbps'))
    }
    fireEvent.click(screen.getByText('Download now'))
    await waitFor(() => expect(toast.add).toHaveBeenCalledOnce())
    const notice = vi.mocked(toast.add).mock.calls[0][0]
    expect(notice.title).toBe(title)
    expect(screen.queryByText('/downloads/all')).toBeNull()
    render(<button type="button" {...notice.actionProps} />)
    fireEvent.click(screen.getByRole('button', { name: 'Downloads' }))
    expect(await screen.findByText('/downloads/all')).toBeVisible()
  }
)

async function inspect() {
  const box = await screen.findByRole('textbox', { name: 'Page URL' })
  fireEvent.change(box, { target: { value: page } })
  fireEvent.click(screen.getByRole('button', { name: 'Analyze' }))
  return box
}
it.each([
  ['music.youtube.com', 'YouTube'],
  ['player.vimeo.com', 'Vimeo'],
  ['hotstar.com', 'JioHotstar'],
  ['jiosaavn.com', 'JioSaavn'],
  ['sonyliv.com', 'SonyLIV'],
  ['mxplayer.in', 'Amazon MX Player'],
  ['douyin.com', 'Douyin'],
  ['weibo.com', 'Weibo'],
  ['m.weibo.cn', 'Weibo'],
  ['xiaohongshu.com', 'Xiaohongshu'],
  ['youku.com', 'Youku'],
  ['music.163.com', 'NetEase Cloud Music'],
  ['bsky.app', 'Bluesky'],
  ['tumblr.com', 'Tumblr'],
  ['kick.com', 'Kick'],
  ['vidio.com', 'Vidio'],
  ['v.douyin.com', 'Douyin'],
  ['douyin.com.example.org', 'douyin.com.example.org'],
  ['www.example.org', 'www.example.org'],
  ['notyoutube.com', 'notyoutube.com'],
  ['youtube.com.example.org', 'youtube.com.example.org'],
])('shows the source for %s and keeps the original URL', async (host, name) => {
  mount()
  const url = `https://${host}/watch?v=clip`
  const box = await screen.findByRole('textbox', { name: 'Page URL' })
  fireEvent.change(box, { target: { value: url } })
  fireEvent.click(screen.getByRole('button', { name: 'Analyze' }))
  expect(await screen.findByText(name)).toHaveAttribute('title', url)
})

it.each([
  { creator: undefined, duration: 325, title: 'Movie', separators: 1 },
  { creator: '创作者', duration: 325, title: 'Movie', separators: 2 },
  {
    creator: 'A very long creator name '.repeat(12).trim(),
    duration: 325,
    title: 'Movie',
    separators: 2,
  },
  { creator: 'Artist', duration: undefined, title: 'Movie', separators: 1 },
  { creator: 'Artist', duration: 0, title: '', separators: 0 },
])(
  'renders the optional creator in the summary (%j)',
  async ({ creator, duration, title, separators }) => {
    const original = invoke.getMockImplementation()!
    invoke.mockImplementation(async (key, ...args) =>
      key === Commands.MediaPreview &&
      (args[0] as { action: string }).action === 'inspect'
        ? { ...catalog, duration, title, creator }
        : original(key, ...args)
    )
    mount()
    await inspect()
    await screen.findByRole('heading', { name: title || 'example.com' })
    const metadata = title
      ? screen.getByText('example.com').parentElement!
      : screen.getByText(creator!).parentElement!
    if (duration) expect(metadata).toHaveTextContent('05:25')
    if (creator) {
      const name = screen.getByText(creator)
      expect(name.parentElement).toBe(metadata)
      expect(name).toHaveAttribute('title', creator)
      expect(name).toHaveClass('truncate')
      if (!title && !duration) expect(metadata).toHaveTextContent(/^Artist$/)
    }
    expect(metadata.querySelectorAll('[aria-hidden="true"]')).toHaveLength(
      separators
    )
  }
)

it('reclaims the cover space when the thumbnail request returns no image', async () => {
  const pending = Promise.withResolvers<unknown>()
  const original = invoke.getMockImplementation()!
  invoke.mockImplementation(async (key, ...args) =>
    key === Commands.MediaPreview &&
    (args[0] as { action: string }).action === 'cover'
      ? pending.promise
      : original(key, ...args)
  )
  const view = mount()
  await inspect()
  expect(await screen.findByText('Movie')).toBeVisible()
  const slot = () => view.container.querySelector('[data-slot="media-cover"]')
  expect(slot()).toHaveAttribute('data-loading')
  await act(async () => pending.resolve(null))
  expect(slot()).toBeNull()
  expect(screen.getByText('Movie')).toBeVisible()
  expect(screen.getByText('720p')).toBeVisible()
})

it('keeps choices across navigation and hands off exact formats for confirmation without creating tasks', async () => {
  const view = mount()
  await inspect()
  fireEvent.click(await screen.findByText('720p'))
  fireEvent.click(screen.getByRole('tab', { name: /Audio/ }))
  fireEvent.click(await screen.findByText('160 kbps'))
  view.unmount()
  const again = mount()
  expect(await screen.findByText('Selected: 2')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Download to…' }))
  await waitFor(() => expect(openAddTaskDialog).toHaveBeenCalledOnce())
  expect(submit).not.toHaveBeenCalled()
  const prefill = addTaskPrefillSchema.parse(
    vi.mocked(openAddTaskDialog).mock.calls[0][0]
  )
  expect(prefill).toMatchObject({
    tab: 'links',
    urls: page,
    mediaBatch: { formats: [video, audio] },
  })
  again.unmount()
  const done = vi.fn()
  render(
    <PlatformServicesProvider services={services}>
      <AddTaskForm
        defaultValues={prefill}
        onCancel={vi.fn()}
        onSubmitSuccess={done}
      />
    </PlatformServicesProvider>
  )
  expect(screen.queryByRole('tab')).toBeNull()
  expect(screen.getByText('Movie')).toBeVisible()
  const download = screen.getByRole('button', { name: 'Download' })
  await waitFor(() => expect(download).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: 'Batch rename' }))
  fireEvent.change(screen.getByLabelText('Filename'), {
    target: { value: 'Clip(01+).mp4' },
  })
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith(Commands.PreviewBatchRename, {
      rule: 'Clip(01+).mp4',
      count: 2,
    })
  )
  await waitFor(() => expect(download).toBeEnabled())
  fireEvent.click(download)
  await waitFor(() => expect(done).toHaveBeenCalledOnce())
  const body = submit.mock.calls[0][0]
  expect(body.requests[0].filename).toBe('Clip01.mp4')
  expect(body.requests[1].filename).toBe('Clip02.m4a')
  expect(
    body.requests.map((r: { mediaFormatKey: string }) => r.mediaFormatKey)
  ).toEqual([video.key, audio.key])
  expect(body.requests[0].requestId).not.toBe(body.requests[1].requestId)
  expect(body.requests[0]).toMatchObject({
    uris: [page],
    parseAsVideo: true,
    saveDir: '/files',
  })
  expect(body.options[body.requests[0].requestId]).toMatchObject({
    mode: 'download',
    choice: { height: null },
  })
  expect(
    invoke.mock.calls.filter(
      ([key, arg]) =>
        key === Commands.MediaPreview &&
        (arg as { action: string }).action === 'inspect'
    )
  ).toHaveLength(1)
})
it.each([false, true])(
  'allows a subtitle-only download (confirmation %s)',
  async (confirm) => {
    const subtitles = [
      {
        key: 'manual:en',
        language: 'en',
        name: 'English',
        automatic: false,
        ext: 'vtt',
      },
      {
        key: 'manual:fr',
        language: 'fr',
        name: 'French',
        automatic: false,
        ext: 'vtt',
      },
    ]
    const original = invoke.getMockImplementation()!
    invoke.mockImplementation(async (key, ...args) => {
      if (
        key === Commands.MediaPreview &&
        (args[0] as { action: string }).action === 'inspect'
      )
        return { ...catalog, subtitles }
      return original(key, ...args)
    })
    const view = mount()
    await inspect()
    await screen.findByText('720p')
    expect(screen.getByRole('button', { name: 'Download now' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Download to…' })).toBeDisabled()
    fireEvent.click(screen.getByTestId('media-subtitle-select'))
    fireEvent.click(await screen.findByRole('option', { name: /English/ }))
    expect(screen.getByRole('button', { name: 'Download now' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Download to…' })).toBeEnabled()
    fireEvent.click(await screen.findByRole('option', { name: /French/ }))
    fireEvent.keyDown(screen.getByLabelText('Find a language'), {
      key: 'Escape',
    })
    expect(screen.getByText('Selected: 2')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Download now' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Download to…' })).toBeEnabled()
    expect(useMediaPage.getState().selected).toEqual([])
    fireEvent.click(
      screen.getByRole('button', {
        name: confirm ? 'Download to…' : 'Download now',
      })
    )
    if (confirm) {
      await waitFor(() => expect(openAddTaskDialog).toHaveBeenCalledOnce())
      const prefill = addTaskPrefillSchema.parse(
        vi.mocked(openAddTaskDialog).mock.calls[0][0]
      )
      expect(prefill).toMatchObject({
        tab: 'links',
        mediaBatch: { formats: [], subtitles: ['manual:en', 'manual:fr'] },
      })
      expect(submit).not.toHaveBeenCalled()
      view.unmount()
      const done = vi.fn()
      render(
        <PlatformServicesProvider services={services}>
          <AddTaskForm
            defaultValues={prefill}
            onCancel={vi.fn()}
            onSubmitSuccess={done}
          />
        </PlatformServicesProvider>
      )
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled()
      )
      fireEvent.change(screen.getByLabelText('Filename'), {
        target: { value: 'Holiday' },
      })
      services.pickSaveDir.mockResolvedValueOnce('/chosen')
      const directory = screen.getByRole('button', {
        name: /Change directory/i,
      })
      fireEvent.click(directory)
      await waitFor(() => expect(directory).toHaveAttribute('title', '/chosen'))
      fireEvent.click(screen.getByRole('button', { name: 'Download' }))
      await waitFor(() => expect(done).toHaveBeenCalledOnce())
    }
    await waitFor(() => expect(submit).toHaveBeenCalledOnce())
    const body = submit.mock.calls[0][0]
    expect(body.requests).toHaveLength(2)
    expect(
      new Set(body.requests.map((r: { requestId: string }) => r.requestId)).size
    ).toBe(2)
    for (const [index, request] of body.requests.entries()) {
      expect(request.mediaFormatKey).toBeUndefined()
      expect(request.filename).toBe(confirm ? 'Holiday' : undefined)
      expect(request.saveDir).toBe(confirm ? '/chosen' : '/files')
      expect(body.options[request.requestId]).toMatchObject({
        subtitleOnly: true,
        mode: 'download',
        choice: { height: null, subtitles: [subtitles[index].key] },
      })
    }
    expect(
      invoke.mock.calls.filter(([key]) => key === Commands.CreateTask)
    ).toHaveLength(0)
  }
)
it('will not submit a stale result or join separate clipboard URLs', async () => {
  mount()
  const box = await inspect()
  fireEvent.click(await screen.findByText('720p'))
  fireEvent.paste(box, {
    clipboardData: { getData: () => [page, page].join('\n') },
  })
  expect(screen.getByRole('alert')).toBeVisible()
  expect(screen.queryByText('720p')).toBeNull()
  await inspect()
  fireEvent.click(await screen.findByText('720p'))
  fireEvent.change(box, {
    target: { value: 'https://elsewhere.example/watch/b' },
  })
  expect(screen.getByText('720p')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Download now' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Download to…' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Download now' }))
  fireEvent.click(screen.getByRole('button', { name: 'Download to…' }))
  expect(submit).not.toHaveBeenCalled()
  expect(openAddTaskDialog).not.toHaveBeenCalled()
})
it('retries only the chosen audio with its original ID after a lost mixed-batch reply', async () => {
  mount()
  await inspect()
  fireEvent.click(await screen.findByText('720p'))
  fireEvent.click(screen.getByRole('tab', { name: /Audio/ }))
  fireEvent.click(await screen.findByText('160 kbps'))
  act(() => useMediaPage.setState({ subtitles: ['manual:en'] }))
  submit.mockRejectedValueOnce(new Error('disconnected'))
  fireEvent.click(screen.getByText('Download now'))
  await screen.findByRole('alert')
  expect(toast.add).not.toHaveBeenCalled()
  const initial = submit.mock.calls[0][0]
  const id = initial.requests[1].requestId
  expect(initial.options[id].choice.subtitles).toEqual([])
  fireEvent.click(screen.getByRole('tab', { name: /Video/ }))
  fireEvent.click(await screen.findByText('720p'))
  fireEvent.click(screen.getByText('Download now'))
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(2))
  expect(submit.mock.calls[1][0].requests).toEqual([initial.requests[1]])
  expect(screen.getByText('Download now').closest('button')).toBeDisabled()
})
it('keeps entries with identical quality distinguishable through Add Task', async () => {
  mount()
  await screen.findByRole('textbox', { name: 'Page URL' })
  invoke.mockResolvedValueOnce({
    ...catalog,
    formats: [
      { ...video, entry: { index: 1, title: 'Part One' } },
      { ...video, key: 'c'.repeat(64), entry: { index: 2, title: 'Part Two' } },
    ],
  })
  await inspect()
  fireEvent.click(await screen.findByRole('checkbox', { name: /Part Two/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Download to…' }))
  await waitFor(() => expect(openAddTaskDialog).toHaveBeenCalledOnce())
  const prefill = addTaskPrefillSchema.parse(
    vi.mocked(openAddTaskDialog).mock.calls[0][0]
  )
  if (prefill.tab !== 'links') throw new Error('Expected links prefill')
  expect(prefill.mediaBatch?.formats).toMatchObject([
    { key: 'c'.repeat(64), entry: { index: 2, title: 'Part Two' } },
  ])
})

it('keeps analysis and cancellation in the input without losing the link', async () => {
  mount()
  await screen.findByRole('textbox', { name: 'Page URL' })
  const pending = Promise.withResolvers<unknown>()
  invoke.mockImplementationOnce(() => pending.promise)
  const input = await inspect()
  const cancel = screen.getByRole('button', { name: 'Cancel' })
  expect(cancel).toHaveTextContent('Analyzing…')
  expect(input.closest('[data-slot=input-group]')).toContainElement(cancel)
  expect(screen.getAllByText('Analyzing…')).toHaveLength(1)
  fireEvent.click(cancel)
  expect(input).toHaveValue(page)
  expect(input).toHaveFocus()
  expect(invoke).toHaveBeenCalledWith(
    Commands.MediaPreview,
    expect.objectContaining({ action: 'cancel' })
  )
  await act(async () => pending.resolve(catalog))
  expect(screen.queryByText('Movie')).toBeNull()
  expect(screen.getByRole('button', { name: 'Analyze' })).toBeEnabled()
})

it('offers Refresh for selected media and reruns analysis to clear the selections', async () => {
  mount()
  const input = await inspect()
  const videoRow = await screen.findByText('720p')
  const button = (name: string) => screen.getByRole('button', { name })
  expect(button('Analyze')).toBeEnabled()
  fireEvent.click(videoRow)
  expect(button('Refresh')).toBeEnabled()
  fireEvent.click(videoRow)
  expect(button('Analyze')).toBeEnabled()
  fireEvent.click(videoRow)
  await switchFormatTab(/Audio/)
  fireEvent.click(await screen.findByText('160 kbps'))
  expect(useMediaPage.getState().selected).toEqual([video.key, audio.key])
  fireEvent.click(button('Refresh'))
  await screen.findByText('720p')
  expect(button('Analyze')).toBeEnabled()
  expect(useMediaPage.getState().selected).toEqual([])
  expect(input).toHaveValue(page)
  expect(submit).not.toHaveBeenCalled()
  expect(
    invoke.mock.calls.filter(
      ([key, payload]) =>
        key === Commands.MediaPreview &&
        (payload as { action: string }).action === 'inspect'
    )
  ).toHaveLength(2)

  fireEvent.click(screen.getByText('720p'))
  expect(button('Refresh')).toBeEnabled()
  fireEvent.change(input, {
    target: { value: 'https://example.com/watch/edited' },
  })
  expect(button('Analyze')).toBeEnabled()
  expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull()
  expect(screen.getByText('720p')).toBeVisible()
  expect(useMediaPage.getState().selected).toEqual([video.key])
  expect(button('Download now')).toBeDisabled()
  fireEvent.change(input, { target: { value: page } })
  expect(button('Refresh')).toBeEnabled()
  expect(button('Download now')).toBeEnabled()
  expect(useMediaPage.getState().selected).toEqual([video.key])
  expect(
    invoke.mock.calls.filter(
      ([key, payload]) =>
        key === Commands.MediaPreview &&
        (payload as { action: string }).action === 'inspect'
    )
  ).toHaveLength(2)
})

it('keeps an unselected catalog while editing, restores it without reanalysis, and clears it explicitly', async () => {
  mount()
  const input = await inspect()
  await screen.findByText('720p')
  const previous = useMediaPage.getState().previewId
  invoke.mockClear()
  fireEvent.change(input, { target: { value: `${page}a` } })
  expect(screen.getByText('Movie')).toBeVisible()
  expect(screen.getByText('720p')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Analyze' })).toBeEnabled()
  fireEvent.change(input, { target: { value: '' } })
  expect(screen.getByText('Movie')).toBeVisible()
  fireEvent.change(input, { target: { value: page } })
  expect(screen.getByText('720p')).toBeVisible()
  expect(useMediaPage.getState().previewId).toBe(previous)
  expect(
    invoke.mock.calls.filter(([key]) => key === Commands.MediaPreview)
  ).toHaveLength(0)
  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
  expect(input).toHaveValue('')
  expect(screen.queryByText('720p')).toBeNull()
  expect(invoke).toHaveBeenCalledWith(Commands.MediaPreview, {
    action: 'cancel',
    id: previous,
  })
})

it('replaces the old catalog only when the edited link is analyzed', async () => {
  mount()
  const input = await inspect()
  fireEvent.click(await screen.findByText('720p'))
  const next = 'https://example.com/watch/new'
  fireEvent.change(input, { target: { value: next } })
  expect(screen.getByText('Movie')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Download now' })).toBeDisabled()
  const original = invoke.getMockImplementation()!
  invoke.mockImplementation(async (key, ...args) =>
    key === Commands.MediaPreview &&
    (args[0] as { action: string }).action === 'inspect'
      ? { ...catalog, title: 'New movie' }
      : original(key, ...args)
  )
  fireEvent.click(screen.getByRole('button', { name: 'Analyze' }))
  await screen.findByText('New movie')
  expect(screen.queryByText('Movie')).toBeNull()
  expect(useMediaPage.getState().selected).toEqual([])
  expect(useMediaPage.getState().url).toBe(next)
  fireEvent.click(screen.getByText('720p'))
  fireEvent.click(screen.getByRole('button', { name: 'Download now' }))
  await waitFor(() => expect(submit).toHaveBeenCalledOnce())
  expect(submit.mock.calls[0][0].requests[0]).toMatchObject({
    uris: [next],
    mediaFormatKey: video.key,
  })
})

it('offers Refresh for subtitle-only selections and clears them on reanalysis', async () => {
  const subtitle = {
    key: 'manual:en',
    language: 'en',
    name: 'English',
    automatic: false,
    ext: 'vtt',
  }
  const original = invoke.getMockImplementation()!
  invoke.mockImplementation(async (key, ...args) =>
    key === Commands.MediaPreview &&
    (args[0] as { action: string }).action === 'inspect'
      ? { ...catalog, subtitles: [subtitle] }
      : original(key, ...args)
  )
  mount()
  await inspect()
  await screen.findByText('720p')
  fireEvent.click(screen.getByTestId('media-subtitle-select'))
  fireEvent.click(await screen.findByRole('option', { name: /English/ }))
  fireEvent.keyDown(screen.getByLabelText('Find a language'), { key: 'Escape' })
  expect(useMediaPage.getState().selected).toEqual([])
  expect(useMediaPage.getState().subtitles).toEqual([subtitle.key])
  const input = screen.getByRole('textbox', { name: 'Page URL' })
  fireEvent.change(input, { target: { value: `${page}a` } })
  expect(screen.getByRole('button', { name: 'Analyze' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Download now' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Download to…' })).toBeDisabled()
  fireEvent.change(input, { target: { value: page } })
  expect(screen.getByRole('button', { name: 'Download now' })).toBeEnabled()
  fireEvent.click(await screen.findByRole('button', { name: 'Refresh' }))
  await screen.findByText('720p')
  expect(screen.getByRole('button', { name: 'Analyze' })).toBeEnabled()
  expect(useMediaPage.getState().subtitles).toEqual([])
  expect(submit).not.toHaveBeenCalled()
})

it('ignores a late response when a newer link has replaced the page', async () => {
  mount()
  await screen.findByRole('textbox', { name: 'Page URL' })
  const old = Promise.withResolvers<unknown>()
  invoke.mockImplementationOnce(() => old.promise)
  const box = await inspect()
  fireEvent.change(box, { target: { value: 'https://new.example/movie' } })
  fireEvent.click(screen.getByRole('button', { name: 'Analyze' }))
  await screen.findByText('Movie')
  await act(async () => old.resolve({ ...catalog, title: 'Old title' }))
  expect(screen.queryByText('Old title')).toBeNull()
  expect(invoke).toHaveBeenCalledWith(
    Commands.MediaPreview,
    expect.objectContaining({ action: 'cancel' })
  )
})

it('reuses both ready tools when returning to Media', async () => {
  const first = mount()
  await screen.findByRole('textbox', { name: 'Page URL' })
  first.unmount()
  mount()
  expect(screen.getByRole('textbox', { name: 'Page URL' })).toBeVisible()
  for (const query of [Queries.GetYtdlpDetection, Queries.GetFfmpegDetection]) {
    expect(invoke.mock.calls.filter(([key]) => key === query)).toHaveLength(1)
  }
})

it('directs users to media tools when extraction is disabled, with no inspection', async () => {
  invoke.mockImplementationOnce(async () => ({
    enabled: false,
    available: true,
  }))
  mount()
  const link = await screen.findByRole('link', { name: 'Open settings' })
  expect(link).toHaveAttribute(
    'href',
    '/settings/integration#integration-media'
  )
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(
    invoke.mock.calls.some(([channel]) => channel === Commands.MediaPreview)
  ).toBe(false)
})

it('offers FFmpeg setup when only segmented formats are available', async () => {
  mount()
  await screen.findByRole('textbox', { name: 'Page URL' })
  invoke.mockResolvedValueOnce({ failure: 'ffmpeg' })
  await inspect()
  expect(await screen.findByRole('alert')).toHaveTextContent('requires FFmpeg')
  expect(screen.getByRole('link', { name: 'Open settings' })).toHaveAttribute(
    'href',
    '/settings/integration#integration-ffmpeg'
  )
  expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
})

it('does not offer downloads when the host has no executable choices', async () => {
  mount()
  await screen.findByRole('textbox', { name: 'Page URL' })
  invoke.mockImplementationOnce(async () => ({ ...catalog, formats: [] }))
  await inspect()
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'No downloadable formats'
  )
  expect(screen.queryByRole('button', { name: 'Download now' })).toBeNull()
})

it.each([
  [{ available: false, enabled: true }, 'install and enable yt-dlp'],
  [
    { available: false, enabled: true, failureReason: 'unsupported' },
    'version of yt-dlp is incompatible',
  ],
  [
    { available: false, enabled: true, failureReason: 'failed' },
    'check yt-dlp',
  ],
])(
  'provides a settings link and rechecks a blocked extractor: %j',
  async (status, description) => {
    invoke.mockResolvedValueOnce(status)
    mount()
    expect(await screen.findByRole('alert')).toHaveTextContent(description)
    expect(screen.getByRole('link', { name: 'Open settings' })).toHaveAttribute(
      'href',
      '/settings/integration#integration-media'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(
      await screen.findByRole('textbox', { name: 'Page URL' })
    ).toBeVisible()
  }
)

it.each([
  ['missing', 'Not found'],
  ['untrusted', 'Blocked'],
  ['version_mismatch', 'version of FFmpeg is incompatible'],
  ['verification_unavailable', 'check FFmpeg'],
])(
  'keeps audio available without offering a merge for FFmpeg state %s',
  async (state, text) => {
    invoke
      .mockResolvedValueOnce({ available: true, enabled: true })
      .mockResolvedValueOnce({ active: null, candidates: [{ state }] })
    mount()
    await screen.findByRole('textbox', { name: 'Page URL' })
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(text)
    )
    expect(screen.getByRole('link', { name: 'Open settings' })).toHaveAttribute(
      'href',
      '/settings/integration#integration-ffmpeg'
    )
    invoke.mockResolvedValueOnce({
      ...catalog,
      formats: [{ ...video, requiresFfmpeg: true }, audio],
    })
    await inspect()
    fireEvent.click(await screen.findByText('160 kbps'))
    expect(screen.queryByText('720p')).toBeNull()
    fireEvent.click(screen.getByText('Download now'))
    await waitFor(() => expect(submit).toHaveBeenCalledOnce())
    expect(submit.mock.calls[0][0].requests).toMatchObject([
      { mediaFormatKey: audio.key },
    ])
  }
)

it.each([
  ['rateLimited', 'limiting requests'],
  ['jsRuntime', 'JavaScript runtime'],
  ['restricted', 'sign-in or verification'],
])(
  'shows a contextual %s message and clears it on retry',
  async (failure, heading) => {
    mount()
    await screen.findByRole('textbox', { name: 'Page URL' })
    invoke.mockResolvedValueOnce({ failure })
    const input = await inspect()
    const notice = await screen.findByRole('alert')
    expect(notice).toHaveTextContent(heading)
    expect(notice).not.toHaveTextContent('No downloadable formats')
    expect(input).toHaveAttribute('aria-describedby', notice.id)
    if (failure === 'jsRuntime')
      expect(screen.getByRole('link', { name: /Deno/ })).toHaveAttribute(
        'href',
        'https://github.com/yt-dlp/yt-dlp/wiki/EJS#deno'
      )
    expect(input).toHaveValue(page)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('720p')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
  }
)

it('retries a timed-out page with the URL intact and links to network settings', async () => {
  mount()
  await screen.findByRole('textbox', { name: 'Page URL' })
  invoke.mockResolvedValueOnce({ failure: 'timeout' })
  const input = await inspect()
  expect(await screen.findByRole('alert')).toHaveTextContent('timed out')
  expect(input).toHaveValue(page)
  expect(
    screen.getByRole('link', { name: 'Network settings' })
  ).toHaveAttribute('href', '/settings/network')
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('720p')).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
})
it('offers New Task for a direct file and never sends it to the extractor', async () => {
  mount()
  const input = await screen.findByRole('textbox', { name: 'Page URL' })
  const url = 'https://example.com/clip.mp4'
  fireEvent.change(input, { target: { value: url } })
  fireEvent.click(screen.getByRole('button', { name: 'Analyze' }))
  fireEvent.click(await screen.findByRole('button', { name: 'New task' }))
  expect(openAddTaskDialog).toHaveBeenCalledWith({ tab: 'links', urls: url })
  expect(
    invoke.mock.calls.some(([channel]) => channel === Commands.MediaPreview)
  ).toBe(false)
})

it('reports unsupported pages only once by toast and keeps the link editable', async () => {
  mount()
  await screen.findByRole('textbox', { name: 'Page URL' })
  invoke.mockResolvedValueOnce({ failure: 'unsupportedPage' })
  const box = await inspect()
  await waitFor(() => expect(toast.add).toHaveBeenCalledOnce())
  expect(toast.add).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'error',
      title: expect.stringContaining('yt-dlp doesn’t support this page'),
      actionProps: expect.objectContaining({ children: 'Open settings' }),
    })
  )
  expect(screen.queryByRole('alert')).toBeNull()
  expect(box).toHaveValue(page)
  expect(box).toHaveFocus()
  vi.mocked(toast.close).mockClear()
  fireEvent.change(box, { target: { value: 'https://example.com/other' } })
  expect(toast.close).toHaveBeenCalledWith('media-unsupported-page')
})

it('only reads the clipboard on request and leaves analysis to the user', async () => {
  services.readClipboard.mockResolvedValueOnce(page)
  mount()
  const box = await screen.findByRole('textbox', { name: 'Page URL' })
  expect(services.readClipboard).not.toHaveBeenCalled()
  expect(box).toHaveAccessibleDescription('Drop a link here')
  expect(screen.queryByRole('button', { name: 'Analyze' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Paste' }))
  await waitFor(() => expect(box).toHaveValue(page))
  expect(box).not.toHaveAccessibleDescription()
  expect(screen.queryByRole('button', { name: 'Paste' })).toBeNull()
  expect(box).toHaveFocus()
  expect(
    invoke.mock.calls.some(([channel]) => channel === Commands.MediaPreview)
  ).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Analyze' }))
  expect(await screen.findByText('Movie')).toBeVisible()
  expect(screen.getByRole('textbox', { name: 'Page URL' })).toBe(box)
})

it('does not overwrite an edited link after a delayed clipboard permission prompt', async () => {
  const clipboard = Promise.withResolvers<string>()
  services.readClipboard.mockReturnValueOnce(clipboard.promise)
  mount()
  const box = await screen.findByRole('textbox', { name: 'Page URL' })
  fireEvent.click(screen.getByRole('button', { name: 'Paste' }))
  fireEvent.change(box, { target: { value: page } })
  await act(async () => clipboard.resolve('https://old.example/media'))
  expect(box).toHaveValue(page)
})

it('offers manual paste when the clipboard is unavailable', async () => {
  services.readClipboard.mockResolvedValueOnce('')
  mount()
  const box = await screen.findByRole('textbox', { name: 'Page URL' })
  fireEvent.click(screen.getByRole('button', { name: 'Paste' }))
  await waitFor(() =>
    expect(services.notify).toHaveBeenCalledWith(
      'warn',
      'mediaDownloads.pasteManually'
    )
  )
  expect(box).toHaveFocus()
})

it('takes a single dropped page link, discards stale formats and leaves file drops alone', async () => {
  mount()
  const box = await inspect()
  fireEvent.click(await screen.findByText('720p'))
  const area = screen.getByRole('group', { name: 'Page URL' })
  const drop = (types: string[], data: string) =>
    fireEvent.drop(area, {
      dataTransfer: {
        types,
        getData: (type: string) => (types.includes(type) ? data : ''),
      },
    })
  expect(drop(['Files', 'text/uri-list'], 'file:///a.torrent')).toBe(true)
  expect(box).toHaveValue(page)
  const next = 'https://different.example/watch'
  expect(
    drop(['text/uri-list'], ['# A browser link', next, ''].join('\r\n'))
  ).toBe(false)
  expect(box).toHaveValue(next)
  expect(box).toHaveFocus()
  expect(screen.queryByText('720p')).toBeNull()
  drop(['text/plain'], [page, next].join('\n'))
  expect(box).toHaveValue('')
  expect(screen.getByRole('alert')).toBeVisible()
  expect(submit).not.toHaveBeenCalled()
})

async function switchFormatTab(name: RegExp) {
  // The newly mounted scroll area measures its scrollbar in a microtask.
  await act(async () => {
    fireEvent.click(screen.getByRole('tab', { name }))
  })
}

it('shows Size only when the current view has a known size', async () => {
  mount()
  await screen.findByRole('textbox', { name: 'Page URL' })
  const webm = {
    ...video,
    fps: 30,
    key: 'c'.repeat(64),
    ext: 'webm',
    size: 1024,
  }
  const hd = {
    ...video,
    fps: 30,
    key: 'd'.repeat(64),
    ext: 'webm',
    height: 1080,
  }
  invoke.mockResolvedValueOnce({
    ...catalog,
    formats: [{ ...video, height: 1440, fps: 60 }, webm, hd, audio],
  })
  await inspect()
  fireEvent.click(await screen.findByRole('button', { name: 'Next: WebM' }))
  expect(screen.getByText('Size')).toBeVisible()
  expect(screen.getByText('—')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Next: MP4' }))
  expect(screen.queryByText('Size')).toBeNull()
  expect(screen.queryByText('—')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Next: WebM' }))
  expect(screen.getByText('Size')).toBeVisible()
  await switchFormatTab(/Audio/)
  expect(screen.queryByText('Size')).toBeNull()
})

it('groups by height and preserves exact selections across source filters', async () => {
  mount()
  await screen.findByRole('textbox', { name: 'Page URL' })
  const original = invoke.getMockImplementation()!
  invoke.mockImplementation(async (key, ...args) =>
    key === Queries.GetSettings
      ? {
          app: { defaultSaveDir: '/files' },
          media: { showAllFormats: true, ytdlpEnabled: true },
        }
      : original(key, ...args)
  )
  const webm = {
    ...video,
    key: 'c'.repeat(64),
    sourceExt: 'webm',
    ext: 'mkv',
    videoCodec: 'vp9',
    fps: 60,
    hdr: true,
    requiresFfmpeg: true,
  }
  invoke.mockResolvedValueOnce({ ...catalog, formats: [video, webm, audio] })
  await inspect()
  expect(await screen.findAllByText('720p')).toHaveLength(1)
  expect(screen.getByText('MKV')).toBeVisible()
  const choose = (name: string) =>
    fireEvent.click(screen.getByRole('button', { name }))
  const toggle = await screen.findByRole('button', {
    name: 'Next: All formats',
  })
  expect(toggle).toHaveAttribute('title', 'Next: All formats')
  expect(screen.queryByText('All formats')).toBeNull()
  fireEvent.click(toggle)
  expect(screen.getByText('(All)')).toBeVisible()
  expect(toggle).toHaveAttribute('title', 'Next: MP4')
  choose('Next: MP4')
  expect(screen.queryByText('(All)')).toBeNull()
  expect(screen.getByText('MP4', { selector: 'span' })).toBeVisible()
  expect(toggle).toHaveAttribute('title', 'Next: WebM')
  choose('Next: WebM')
  fireEvent.click(screen.getByText('720p'))
  choose('Next: All formats')
  expect(screen.getAllByText('720p')).toHaveLength(2)
  expect(screen.getByText('(All)')).toBeVisible()
  choose('Download now')
  await waitFor(() => expect(submit).toHaveBeenCalledOnce())
  expect(
    submit.mock.calls[0][0].requests.map(
      (r: { mediaFormatKey: string }) => r.mediaFormatKey
    )
  ).toEqual([webm.key])
})

it('offers MP3 conversion explicitly and submits the exact conversion key', async () => {
  mount()
  await screen.findByRole('textbox', { name: 'Page URL' })
  const mp3 = {
    key: 'e'.repeat(64),
    kind: 'audio',
    ext: 'mp3',
    audioCodec: 'mp3',
    requiresFfmpeg: true,
    language: 'de',
  }
  invoke.mockResolvedValueOnce({ ...catalog, formats: [video, audio, mp3] })
  await inspect()
  await screen.findByRole('tab', { name: /Audio/ })
  await switchFormatTab(/Audio/)
  expect(screen.queryByText('FFmpeg → MP3')).toBeNull()
  fireEvent.click(await screen.findByRole('button', { name: 'Next: MP3' }))
  fireEvent.click(screen.getByText('FFmpeg → MP3'))
  expect(useMediaPage.getState().selected).toEqual([mp3.key])
  fireEvent.click(screen.getByRole('button', { name: 'Download now' }))
  await waitFor(() => expect(submit).toHaveBeenCalledOnce())
  expect(submit.mock.calls[0][0].requests).toMatchObject([
    { mediaFormatKey: mp3.key },
  ])
})

it('groups audio by language and switches formats independently of video', async () => {
  mount()
  await screen.findByRole('textbox', { name: 'Page URL' })
  const original = invoke.getMockImplementation()!
  invoke.mockImplementation(async (key, ...args) =>
    key === Queries.GetSettings
      ? { media: { showAllFormats: true, ytdlpEnabled: true } }
      : original(key, ...args)
  )
  const webm = { ...audio, key: 'c'.repeat(64), ext: 'webm', bitrate: 120 }
  const french = { ...audio, key: 'd'.repeat(64), language: 'fr', bitrate: 96 }
  invoke.mockResolvedValueOnce({
    ...catalog,
    formats: [video, audio, webm, french],
  })
  await inspect()
  fireEvent.click(await screen.findByText('720p'))
  await switchFormatTab(/Audio/)
  expect(screen.getAllByRole('checkbox')).toHaveLength(2)
  expect(screen.queryByText('120 kbps')).toBeNull()
  const next = (name: string) =>
    fireEvent.click(screen.getByRole('button', { name: `Next: ${name}` }))
  await screen.findByRole('button', { name: 'Next: WebM' })
  next('WebM')
  expect(screen.getAllByRole('checkbox')).toHaveLength(1)
  fireEvent.click(screen.getByText('120 kbps'))
  next('All formats')
  expect(screen.getAllByRole('checkbox')).toHaveLength(3)
  expect(useMediaPage.getState().selected).toEqual([video.key, webm.key])
  await switchFormatTab(/Video/)
  expect(screen.queryByText('(All)')).toBeNull()
  await switchFormatTab(/Audio/)
  next('M4A')
  expect(screen.getAllByRole('checkbox')).toHaveLength(2)
  expect(useMediaPage.getState().selected).toEqual([video.key])
})

it('hides advanced controls by default and filters unavailable resolutions', async () => {
  mount()
  await screen.findByRole('textbox', { name: 'Page URL' })
  invoke.mockResolvedValueOnce({
    ...catalog,
    formats: [
      {
        ...video,
        key: 'd'.repeat(64),
        height: 2160,
        ext: 'webm',
        bitrate: 8000,
      },
      video,
    ],
  })
  await inspect()
  expect(await screen.findByText('2160p')).toBeVisible()
  expect(screen.getByRole('checkbox', { name: /8000 kbps/ })).toBeVisible()
  expect(screen.queryByText('All formats')).toBeNull()
  expect(screen.queryByText('Recommended')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Next: MP4' }))
  expect(screen.queryByText('2160p')).toBeNull()
  expect(screen.getByText('720p')).toBeVisible()
})

it('collapses All formats on disable and ignores an older enabled response', async () => {
  mount()
  await screen.findByRole('textbox', { name: 'Page URL' })
  const original = invoke.getMockImplementation()!
  let enabled = true
  const delayed = Promise.withResolvers<unknown>()
  let delay = false
  invoke.mockImplementation(async (key, ...args) => {
    if (key !== Queries.GetSettings) return original(key, ...args)
    if (delay) return delayed.promise
    return { media: { showAllFormats: enabled } }
  })
  invoke.mockResolvedValueOnce({
    ...catalog,
    formats: [video, { ...video, key: 'e'.repeat(64) }],
  })
  await inspect()
  fireEvent.click(
    await screen.findByRole('button', { name: 'Next: All formats' })
  )
  expect(screen.getAllByText('720p')).toHaveLength(2)
  expect(screen.getByText('(All)')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Next: MP4' }))
  expect(screen.getAllByText('720p')).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'Next: All formats' }))
  delay = true
  const older = refreshRendererSettings()
  delay = false
  enabled = false
  await act(async () => {
    await refreshRendererSettings()
    delayed.resolve({ media: { showAllFormats: true } })
    await older
  })
  expect(screen.queryByRole('button', { name: 'Next: All formats' })).toBeNull()
  expect(screen.queryByText('(All)')).toBeNull()
  expect(screen.getAllByText('720p')).toHaveLength(1)
  enabled = true
  await act(refreshRendererSettings)
  expect(
    await screen.findByRole('button', { name: 'Next: All formats' })
  ).toBeVisible()
  expect(screen.queryByText('(All)')).toBeNull()
  invoke.mockRejectedValueOnce(new Error('settings unavailable'))
  await act(async () => {
    await expect(refreshRendererSettings()).rejects.toThrow(
      'settings unavailable'
    )
  })
  expect(screen.queryByRole('button', { name: 'Next: All formats' })).toBeNull()
  expect(screen.queryByText('(All)')).toBeNull()
})

it('keeps the format size across tabs and persists it only on request', async () => {
  const key = 'motrix.media.formatSize.v1'
  localStorage.removeItem(key)
  const view = mount()
  await screen.findByRole('textbox', { name: 'Page URL' })
  await inspect()
  const handle = await screen.findByRole('button', { name: /Drag to resize/ })
  const download = screen.getByRole('button', { name: 'Download now' })
  expect(download).toBeDisabled()
  expect(handle).toBeEnabled()
  expect(handle).toHaveAttribute(
    'title',
    'Drag to resize. Double-click to restore the default size.'
  )
  expect(handle.parentElement).toBe(download.parentElement)
  expect(download).not.toContainElement(handle)
  const panel = screen.getByRole('tabpanel').parentElement!
  Object.defineProperties(panel, {
    offsetWidth: { value: 750 },
    offsetHeight: { value: 340 },
  })
  Object.defineProperty(panel.parentElement!, 'clientWidth', { value: 750 })
  Object.defineProperty(handle, 'setPointerCapture', { value: vi.fn() })
  fireEvent.pointerDown(handle, {
    pointerId: 1,
    button: 0,
    clientX: 700,
    clientY: 400,
  })
  fireEvent.pointerMove(handle, { pointerId: 1, clientX: 600, clientY: 360 })
  fireEvent.pointerMove(handle, { pointerId: 1, clientX: 450, clientY: 280 })
  fireEvent.pointerUp(handle, { pointerId: 1 })
  fireEvent.click(screen.getByText('720p'))
  expect(download).toBeEnabled()
  fireEvent.click(handle)
  expect(submit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('tab', { name: /Audio/ }))
  expect(screen.getByRole('tabpanel').parentElement).toHaveStyle({
    width: '500px',
    maxHeight: '220px',
  })
  expect(localStorage.getItem(key)).toBeNull()
  const remember = () =>
    screen.getByRole('switch', { name: 'Remember Table size' })
  fireEvent.click(remember())
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual({
    width: 500,
    height: 220,
  })
  view.unmount()
  mount()
  await screen.findByRole('button', { name: /Drag to resize/ })
  expect(remember()).toBeChecked()
  expect(screen.getByRole('tabpanel').parentElement).toHaveStyle({
    width: '500px',
    maxHeight: '220px',
  })
  fireEvent.click(remember())
  expect(localStorage.getItem(key)).toBeNull()
  fireEvent.doubleClick(screen.getByRole('button', { name: /Drag to resize/ }))
  expect(screen.getByRole('tabpanel').parentElement!.style.width).toBe('')
  expect(screen.getByRole('tabpanel').parentElement!.style.maxHeight).toBe('')
})

it('fits the status and buttons when restoring a narrow table without changing its height', async () => {
  const key = 'motrix.media.formatSize.v1'
  localStorage.setItem(key, JSON.stringify({ width: 320, height: 175 }))
  const original = HTMLElement.prototype.getBoundingClientRect
  const bounds = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      if (this.matches('footer [aria-live]')) return new DOMRect(0, 0, 185, 20)
      if (this.previousElementSibling?.matches('footer [aria-live]'))
        return new DOMRect(0, 0, 280, 32)
      return original.call(this)
    })
  try {
    mount()
    await screen.findByRole('textbox', { name: 'Page URL' })
    await inspect()
    const handle = await screen.findByRole('button', { name: /Drag to resize/ })
    const panel = screen.getByRole('tabpanel').parentElement!
    const footer = handle.closest('footer')!
    expect(Number.parseFloat(panel.style.width)).toBeGreaterThanOrEqual(465)
    expect(footer.style.width).toBe(panel.style.width)
    expect(panel.style.maxHeight).toBe('175px')
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(Number.parseFloat(panel.style.width)).toBeGreaterThanOrEqual(465)
    expect(panel.style.maxHeight).toBe('175px')
  } finally {
    bounds.mockRestore()
    localStorage.removeItem(key)
  }
})
